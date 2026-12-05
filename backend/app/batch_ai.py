"""Shared event extraction, followed by checkpointed individual learning stories."""
import base64
import copy
import hashlib
import json
import re

from . import ai, learning_methods, research, skills_center, task_models, teacher_guidance
from .compass_rules import RULES, RULE_VERSION
from .config import original_media_allowed, settings
from .media import Storage
from .models import Child, now
from .security import redact
from .agent_prompts import OUTPUT_SCHEMAS
from .story_pipeline import (VERSION as PROMPT_VERSION, execution_prompt, joint_prompt,
                             JOINT_SCHEMA, VIDEO_WRITING, model_for, response_prompt, revision)
from .agent_runtime import scope
from .video_evidence import MAX_ADDED_PER_VIDEO, MIN_VIDEO_FRAMES, find_anchors, usable_boxes


def anonymous_text(value, db, children):
    from .models import Child
    # Match longest class aliases before global redaction.
    if children:
        from .identity import mentions
        active={child.id for child in children}
        for match, ids in reversed(mentions(db,children[0].class_id,value)):
            child_id=next(iter(ids)) if len(ids)==1 else None
            replacement=f'C{child_id}' if child_id in active else '其他幼儿'
            value=value[:match.start()]+replacement+value[match.end():]
    # Names are replaced locally before any model payload is constructed.
    for child in sorted(db.query(Child).all(),key=lambda row:len(row.name),reverse=True):
        if child.name:
            alias=f'C{child.id}' if child.id in {c.id for c in children} else '其他幼儿'
            value=value.replace(child.name,alias)
    return redact(value,db)


def digest(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True, ensure_ascii=False).encode()).hexdigest()


def _media_input(media, children, db, originals=False):
    sources = []
    images = []
    permitted = {}
    focus = {p['id'] for p in media.people if p.get('child_id') in {child.id for child in children}}
    work_only = not media.people and len(children) == 1 and media.events.get('work_only')
    for index, frame in sorted(enumerate(media.frames), key=lambda pair: pair[1]['time']):
        if not originals and not frame.get('analysis_usable', True):
            continue
        visible = {p['id'] for p in media.people if any(b['frame'] == index for b in p['boxes'])}
        subjects = visible & focus
        if work_only:
            subjects = {f'C{children[0].id}'}
        if not subjects:
            continue
        source_id = f'{media.id}:f{index}'
        permitted[source_id] = subjects
        sources.append({'id': source_id, 'time': frame['time'], 'person_ids': sorted(subjects),
                        'text': '观察画面' if originals else '去标识画面', 'visible_fraction': frame.get('visible_fraction')})
        images.append((source_id, frame, [(person, box["box"]) for person in media.people
                       for box in person["boxes"] if box["frame"] == index] if originals else []))
    for index, segment in enumerate(media.transcript):
        source_id = f'{media.id}:t{index}'
        text = anonymous_text(segment['text'], db, children)
        sources.append({'id': source_id, 'time': segment['start'], 'text': text,
                        'speaker': '未确定', 'origin': 'machine'})
        if media.kind == 'audio':
            permitted[source_id] = {f'C{c.id}' for c in children if len(children) == 1 or f'C{c.id}' in text}
    return sources, images, permitted


def extract_shared_events(db, batch, media_list, children, note_cache, commit, selection=None):
    """Call the media model once per batch, then index its facts by source for existing readers."""
    originals = original_media_allowed(batch.class_id)
    notes = anonymous_text(batch.notes, db, children)
    media_override = skills_center.effective_skill_override_for_role(db, batch.class_id, 'media')
    key = digest({
        "originals": originals,
        'notes': notes, 'children': batch.child_ids, 'prompt': revision('media', selection=selection),
        'media_override': media_override,
        'media': [{'id': m.id, 'sha': m.sha256, 'frames': m.frames, 'people': m.people,
                   'transcript': m.transcript, 'work_only': bool(m.events.get('work_only')),
                   'video': m.events.get('full_video',{}).get('input_key')} for m in media_list],
    })
    if note_cache and note_cache.get('input_hash') == key and all(m.events.get('input_hash') == key for m in media_list):
        if all(individual_evidence(batch, child, media_list, note_cache)['sources'] for child in children):
            return note_cache

    sources = []
    images = []
    permitted = {}
    video_sources = []
    video_events = []
    video_provider = {}
    for media in media_list:
        if media.status != 'ready' or not media.privacy_reviewed:
            raise ai.AnalysisError('素材尚未完成本地处理')
        timeline=media.events.get('full_video',{})
        if media.kind=='video' and timeline.get('complete'):
            from .full_video import story_inputs
            video_input, findings=story_inputs(media)
            video_sources.extend(video_input)
            video_events.extend(findings)
            video_provider=video_provider or next(
                (s['provider'] for s in timeline['segments'] if s['provider']),{})
            continue
        media_sources, frames, subjects = _media_input(media, children, db, originals)
        sources.extend(media_sources)
        images.extend(frames)
        permitted.update(subjects)
    if notes.strip():
        uniquely_assigned = len(children) == 1 and '其他幼儿' not in notes
        permitted['note'] = {f'C{c.id}' for c in children if uniquely_assigned or f'C{c.id}' in notes}
        sources.append({'id': 'note', 'time': None, 'text': notes, 'origin': 'teacher',
                        'person_ids': sorted(permitted['note'])})

    direct = not media_list and len(children) == 1 and '其他幼儿' not in notes
    allowed = set().union(*permitted.values())
    live = settings().ai_mode == 'live'
    provider = {}
    events = []
    methods = []
    if direct or not live:
        if images:
            raise ai.AnalysisError('照片与视频整理需要已配置的 AI 服务，材料已保留')
        if len(children) == 1:
            for i, source in enumerate(sources):
                subjects = permitted.get(source['id'], set())
                if subjects and source['text'].strip():
                    events.append({'id': f'{batch.id}:e{i + 1}', 'text': source['text'],
                                   'person_ids': sorted(subjects), 'source_ids': [source['id']],
                                   'origin': 'teacher_record' if source['id'] == 'note' else 'machine_event'})
    elif allowed:
        topic = notes + ('\n作品照片' if any(m.events.get('work_only') for m in media_list) else '')
        methods = learning_methods.context('media', topic)
        payload = {'sources': sources, 'teacher_notes': notes, 'allowed_person_ids': sorted(allowed),
                   'focus_person_ids': sorted(allowed), 'source_person_ids': {sid: sorted(ids) for sid, ids in permitted.items()},
                   'single_subject': f'C{children[0].id}' if len(children) == 1 else None,
                   'method_notes': {'media': methods}}
        if originals:
            payload["original_teacher_notes"] = batch.notes
            payload["original_transcripts"] = {f"{m.id}:t{i}": s["text"] for m in media_list
                                               for i, s in enumerate(m.transcript)}
        content = [{'type': 'text', 'text': json.dumps(payload, ensure_ascii=False)}]
        if images:
            storage = Storage()
            from .batch_vision import labelled_image
            for source_id, frame, marks in images:
                picture = storage.read(frame['raw_key' if originals else 'safe_key'])
                if originals:
                    picture = labelled_image(picture, marks)
                content.extend([{'type': 'text', 'text': f'source_id={source_id}'},
                                {'type': 'image_url', 'image_url': {'url': 'data:image/jpeg;base64,' +
                                    base64.b64encode(picture).decode()}}])
        media_kb_hits = skills_center.hybrid_retrieve_knowledge(
            db,
            batch.class_id,
            topic or '观察取证',
            mounted_groups=skills_center.mounted_kb_groups_for_role(db, batch.class_id, 'media'),
            limit=4,
        )
        media_sys = execution_prompt('media')
        if media_override:
            media_sys += '\n\n【本班「观察记录员」自定义补充要求（须严格遵守上述证据与 JSON 格式规范）】：\n' + media_override
        obs_dt = batch.observed_at
        batch_day = obs_dt.strftime('%Y-%m-%d') if hasattr(obs_dt, 'strftime') else (str(obs_dt)[:10] if obs_dt else now().strftime('%Y-%m-%d'))
        single_child_id = batch.child_ids[0] if len(batch.child_ids or []) == 1 else ''
        single_child = next((c for c in children if c.id == single_child_id), None) if single_child_id else None
        media_thread_key = f'obs:{batch.id}:{single_child_id}' if single_child_id else f'obs:{batch.id}:shared'
        media_thread_title = (
            f'【观察 · 幼儿{single_child.code} · {batch_day[5:]}】'
            if single_child
            else f'【观察素材 · {batch_day[5:]} · {len(batch.child_ids or [])}人】'
        )
        commit()  # Release the read transaction before telemetry and model I/O.
        with scope(
            batch.class_id,
            batch.id,
            'media',
            '提取共享素材的事实与证据',
            kb_hits=media_kb_hits,
            thread_key=media_thread_key,
            thread_category='observation',
            thread_title=media_thread_title,
        ):
            result = ai.chat(settings().vision_model if images else settings().text_model,
                             [{'role': 'system', 'content': media_sys},
                              {'role': 'user', 'content': content if images else content[0]['text']}],
                             purpose='vision' if images else 'text', effort=task_models.effort_for('media',selection,'medium'),
                             strict_effort=bool((selection or {}).get('_efforts',{}).get('media')),
                             schema=OUTPUT_SCHEMAS['media'], codex_model=model_for('media', selection))
        events = _validate_events(result.get('events'), sources, permitted, batch, db, children)
        provider = result.get('_provider', {})

    sources.extend(video_sources)
    events.extend(video_events)
    shared = {'input_hash': key, 'prompt_version': PROMPT_VERSION,
              'providers': video_provider or provider, 'methods': methods}
    for media in media_list:
        own_sources = [source for source in sources if source['id'].startswith(f'{media.id}:')]
        own_ids = {source['id'] for source in own_sources}
        video_fields={k:media.events[k] for k in ('full_video','whole_subject_id') if k in media.events}
        media.events = {**shared, 'work_only': bool(media.events.get('work_only')), 'sources': own_sources,
                        'events': [e for e in events if own_ids.intersection(e['source_ids'])],**video_fields}
    return {**shared, 'events': [e for e in events if 'note' in e['source_ids']],
            'sources': [s for s in sources if s['id'] == 'note']}


def _validate_events(values, sources, permitted, batch, db, children):
    if not isinstance(values, list) or len(values) > 60:
        raise ai.AnalysisError('公共事件提取不完整，请重试')
    source_ids = {source['id'] for source in sources}
    seen = set()
    events = []
    for event in values:
        if not isinstance(event, dict):
            raise ai.AnalysisError('事件格式无效，请重试')
        text, identifier = event.get('text'), event.get('id')
        persons, refs = event.get('person_ids'), event.get('source_ids')
        if (not isinstance(text, str) or not text.strip() or len(text) > 3000
            or not isinstance(identifier, str) or not identifier or identifier in seen
            or not isinstance(persons, list) or not persons or not all(isinstance(p, str) for p in persons)
            or not isinstance(refs, list) or not refs or not all(isinstance(ref, str) for ref in refs)
            or not set(refs).issubset(source_ids)):
            raise ai.AnalysisError('公共事件引用的对象或素材无效，请重试')
        visible = set().union(*(permitted.get(ref, set()) for ref in refs))
        if not set(persons).issubset(visible):
            raise ai.AnalysisError('事件中的人物没有对应来源证据，请重试')
        seen.add(identifier)
        events.append({**event, 'id': f'{batch.id}:{identifier}', 'text': anonymous_text(text.strip(), db, children),
                       'origin': 'machine_event'})
    return events


def individual_evidence(batch,child,media_list,note_events):
    events=[]; references={}; media_ids=[]
    child_alias = f'C{child.id}'
    subject_ids = {child_alias}
    for media in media_list:
        persons={p['id'] for p in media.people if p.get('child_id')==child.id}
        if media.events.get('whole_subject_id')==child.id:
            persons.add(child_alias)
        subject_ids.update(persons)
        if not media.people and len(batch.child_ids)==1:
            persons.add(f'C{child.id}')
        if media.kind=='audio': persons.add(f'C{child.id}')
        selected=[e for e in media.events.get('events',[]) if persons.intersection(e['person_ids'])]
        if selected: media_ids.append(media.id)
        events.extend(selected)
        references.update({s['id']:s for s in media.events.get('sources',[])})
    events.extend(e for e in note_events.get('events',[]) if f'C{child.id}' in e['person_ids'])
    references.update({s['id']:s for s in note_events.get('sources',[])})
    events = list({event['id']: event for event in events}.values())
    # Only child-scoped events become available to the personal generation pipeline.
    sources=[]
    for event in events:
        ref=next((references[s] for s in event['source_ids'] if s in references),{})
        source={'id':event['id'],'text':event['text'],'time':ref.get('time'),'evidence_ids':event['source_ids'],
                'person_ids':event['person_ids'],'origin':event.get('origin','machine_event')}
        if event.get('origin')=='video_event':
            source.update({k:ref[k] for k in ('media_id','frame_times','speech_context') if k in ref})
        sources.append(source)
    sources.sort(key=lambda source:(source.get('media_id',''),source['time'] if source['time'] is not None else -1))
    # Only explicit child-attributed words in a teacher's written observation are
    # eligible here. Machine transcripts with unknown speakers stay excluded.
    text=references.get('note',{}).get('text','')
    subject=re.escape(f'C{child.id}')
    if len(batch.child_ids)==1: subject=f'(?:{subject}|你|幼儿|孩子)'
    speech_prefix = r'(?:大声|轻声|小声|笑着|接着|又|兴奋地|随后|认真地){0,3}'
    gesture = r'(?:指着[^，。！？；：:“”「」\"]{1,12})?'
    # Read a continued action only immediately after an explicit act by the same subject.
    continuation = r'(?:(?:在一旁)?递给[^，。！？；：:“”「」\"]{1,36}[，,](?:随后|接着|又))?'
    pattern = subject + continuation + speech_prefix + gesture + r'(?:说|问|回答|喊|表示)[：:]?[“「\"]([^”」\"]+)[”」\"]'
    quote_sources=[{'id':f'{batch.id}:q{i}','text':m.group(1),'time':None,'speaker':'幼儿',
                   'origin':'teacher_record','evidence_ids':['note']}
                  for i,m in enumerate(re.finditer(pattern,text))]
    from .full_video import scene_context
    video_ids = {source['media_id'] for source in sources if source.get('origin') == 'video_event'}
    video_context = [scene for media in media_list if media.id in video_ids for scene in scene_context(media)]
    return {'sources':sources,'quote_sources':quote_sources,'media_ids':media_ids,'events':events,
            'subject_ids':sorted(subject_ids), 'video_context': video_context}


def evidence_diagnostic(media_list, child_id, event_count):
    """Show which marked frames were available and which reached evidence extraction."""
    tracks = 0
    available = 0
    submitted = 0
    supplemental = 0
    video_frames = 0
    has_visual = False
    has_video = False
    can_supplement = False
    main_subject = False
    for media in media_list:
        if media.kind not in {'video', 'image'}:
            continue
        has_visual = True
        has_video |= media.kind == 'video'
        owned = [person for person in media.people if person.get('child_id') == child_id]
        tracks += len(owned)
        frames = {entry['frame'] for person in owned for entry in usable_boxes(person, media.frames)}
        person_ids = {person['id'] for person in owned}
        if media.events.get('work_only'):
            frames = {index for index, frame in enumerate(media.frames) if frame.get('analysis_usable', True)}
            person_ids.add(f'C{child_id}')
        available += len(frames)
        if media.kind == 'video':
            video_frames += len(frames)
            if sum(bool(frame.get('supplemental')) for frame in media.frames) < MAX_ADDED_PER_VIDEO:
                can_supplement |= bool(find_anchors(owned, media.frames, [child_id]))
        report=media.events.get('full_video',{})
        if media.kind=='video' and report.get('complete'):
            main=media.events.get('whole_subject_id')==child_id
            main_subject |= main
            labels={person_id.rsplit('-',1)[-1] for person_id in person_ids}
            submitted += len({frame['time'] for segment in report['segments']
                              for frame in segment.get('frame_actors',[])
                              if main or not labels.isdisjoint(frame['person_ids'])})
        else:
            submitted += sum(bool(source.get('person_ids')) and not person_ids.isdisjoint(source['person_ids'])
                             for source in media.events.get('sources', []) if ':f' in source['id'])
        supplemental += sum(bool(media.frames[index].get('supplemental')) for index in frames)
    if event_count:
        reason = 'ready'
    elif has_visual and not tracks and not available and not main_subject:
        reason = 'unmapped'
    elif has_video and video_frames < MIN_VIDEO_FRAMES and not (main_subject and submitted>=MIN_VIDEO_FRAMES):
        reason = 'short_video'
    else:
        reason = 'no_events'
    return {'reason': reason, 'tracks': tracks, 'usable_frames': available,
            'submitted_frames': submitted, 'supplemental_frames': supplemental,
            'event_count': event_count, 'can_supplement': can_supplement}


def generate_item(db, batch, item, save_checkpoint, selection=None):
    sources = item.evidence['sources']
    quote_sources = item.evidence.get('quote_sources', [])
    validation_sources = [*sources, *quote_sources]
    if not sources:
        raise ai.AnalysisError('素材不足，未发现该幼儿可核对的行为证据')
    facts = [{'id': f'fact-{i + 1}', 'text': source['text'], 'source_ids': [source['id']]}
             for i, source in enumerate(sources)]
    video_evidence = [
        {'fact_id': fact['id'], 'media_id': source['media_id'], 'second': source['time'],
         'frame_times':source['frame_times'], 'unattributed_speech':source.get('speech_context',[])}
        for fact, source in zip(facts, sources) if source.get('origin')=='video_event' and source.get('media_id')
    ]
    video_context = item.evidence.get('video_context', [])
    moments = [(entry['second'], entry['fact_id']) for entry in video_evidence]
    spans_video = len(moments) >= 3 and max(t for t, _ in moments) - min(t for t, _ in moments) >= 20
    steps = copy.deepcopy(item.steps)
    live = settings().ai_mode == 'live'
    observation_text = '\n'.join([*(source['text'] for source in sources),
        *(event['text'] for scene in video_context for event in scene['events'])])
    from . import office_studio
    hidden_kb = office_studio.hidden_knowledge_ids(db, batch.class_id)
    knowledge = ai.retrieve(db, observation_text, live, allow_empty=True)
    knowledge = list({k.id: k for k in [*knowledge, *research.knowledge_context(db)] if k.verified and k.id not in hidden_kb}.values())
    sources_of_quotes = [{'text': s['text'], 'source_id': s['id']} for s in quote_sources]
    input_data = {
        'facts': facts, 'allowed_quotes': sources_of_quotes,
        'subject': {'description': '当前匿名观察对象', 'person_ids': item.evidence['subject_ids']},
    }
    if video_evidence:
        input_data['video_evidence'] = video_evidence
        input_data['video_context'] = video_context
    guidance = [g for g in (teacher_guidance.context(observation_text) if live else []) if g.get('id') not in hidden_kb]
    mounted_interp = skills_center.mounted_kb_groups_for_role(db, batch.class_id, 'respond')
    hybrid_hits = skills_center.hybrid_retrieve_knowledge(db, batch.class_id, observation_text, mounted_groups=mounted_interp, limit=5) if live else []
    class_kb = (
        [{'id': h['id'], 'title': h['title'], 'body': h['excerpt'], 'source': h['source'], 'custom': h['custom']} for h in hybrid_hits]
        or (office_studio.class_custom_knowledge(db, batch.class_id, observation_text, stage='respond', limit=4) if live else [])
    )
    methods = {}
    if live:
        # Media events can omit quotes while the original note still contains
        # separately verified, child-attributed words.
        notice_topic = observation_text + ('\n原话' if quote_sources else '')
        methods = {
            'notice': [m for m in learning_methods.context('notice', notice_topic) if m.get('id') not in hidden_kb],
            'recognize': [m for m in learning_methods.context('recognize', observation_text) if m.get('id') not in hidden_kb],
            'respond': [m for m in learning_methods.context('respond', observation_text) if m.get('id') not in hidden_kb],
        }
    guide_data = {**input_data, 'research_version': research.VERSION, 'rules': RULES, 'teacher_guidance': guidance,
                  'knowledge': [{'id': k.id, 'clue': k.clue, 'quote': k.quote, 'source': k.source}
                                for k in knowledge]}
    if class_kb:
        guide_data['class_knowledge'] = class_kb
    custom_prompts = {
        role_key: skills_center.effective_skill_override_for_role(db, batch.class_id, role_key)
        for role_key in ('notice', 'recognize', 'respond')
    }
    from .child_memory import public_source, retrieve as child_history
    from .table_sync import day as local_day
    history = child_history(db,batch.class_id,item.child_id,observation_text,
        exclude=item.observation_id,before=local_day(batch.observed_at)) if live else {'status':'disabled','items':[]}
    if history['items']:
        guide_data['historical_context'] = [{key:entry[key] for key in ('id','day','kind','text')} for entry in history['items']]
    notice_key = digest([revision('notice', selection=selection), custom_prompts['notice'], input_data, settings().ai_mode])

    def validate_part(name, value, recognition=None):
        probe = {'facts': facts, 'interpretations': [], 'supports': [], 'quotes': [],
                 'workflow_rule_version': RULE_VERSION}
        if not isinstance(value, dict):
            raise ai.AnalysisError('草稿格式无效')
        if name == 'notice':
            notice = value.get('notice')
            if not isinstance(notice, str) or not notice.strip() or (live and len(notice) > 400) or not value.get('record'):
                raise ai.AnalysisError('注意需要完整的标题、情境及 400 字以内正文')
            probe.update(record=value['record'], quotes=value.get('quotes', []))
            if live:
                declared = {q.get('text') for q in probe['quotes'] if isinstance(q, dict)}
                rendered = set(re.findall(r'[“「"]([^”」"]+)[”」"]', notice))
                if not declared.issubset(rendered):
                    raise ai.AnalysisError('注意正文未逐字保留已引用的儿童原话')
                # Titles and emphasized words can use quotes; reject undeclared attributed speech.
                spoken = set(re.findall(r'(?:说|问|喊|答)[：:]?\s*[“「"]([^”」"]+)[”」"]', notice))
                if not spoken.issubset(declared):
                    raise ai.AnalysisError('注意正文包含缺少出处的引语')
        elif name == 'recognize':
            interpretations = value.get('interpretations')
            if not isinstance(value.get('recognize'), str) or not isinstance(interpretations, list) or len(interpretations) > 3:
                raise ai.AnalysisError('识别需要正文和至多 3 条线索')
            if interpretations and not value['recognize'].strip():
                raise ai.AnalysisError('识别线索缺少面向儿童的正文')
            probe['interpretations'] = interpretations
        else:
            supports = value.get('supports')
            if not isinstance(value.get('respond'), str) or not isinstance(supports, list) or len(supports) > 2:
                raise ai.AnalysisError('回应需要正文和至多 2 项支持行动')
            probe.update(supports=supports, interpretations=(recognition or {}).get('interpretations', []),
                         teacher_notes=value.get('teacher_notes', []))
            clues = {i['clue'] for i in probe['interpretations']}
            if any(isinstance(s, dict) and s.get('target_clues') and not set(s['target_clues']).issubset(clues) for s in supports):
                raise ai.AnalysisError('支持计划需要承接本次识别出的发展线索')
        ai.validate_analysis(probe, validation_sources, knowledge)

    def cached(name, key, recognition=None):
        entry = steps.get(name, {})
        if entry.get('prompt_version') != PROMPT_VERSION or entry.get('input_hash') != key:
            return None
        try:
            validate_part(name, entry['result'], recognition)
        except (ValueError, KeyError, TypeError):
            steps.pop(name, None)
            save_checkpoint(steps)
            return None
        return entry['result']

    def keep(name, key, body, provider, recognition=None, completed=None, *, method_refs=()):
        if name == 'notice' and live and len(sources_of_quotes) == 1:
            _retain_short_child_quote(body, sources_of_quotes[0])
        if (name == 'respond' and recognition['interpretations'] == []
                and isinstance(body, dict) and isinstance(body.get('supports'), list)):
            # An invitation to explain the work can stand on its own. A targeted plan
            # requires a supported developmental clue.
            body['supports'] = []
            if not body.get('teacher_notes'):
                body['teacher_notes'] = ['可补充幼儿的尝试过程或原话，再研判罗盘线索和支持方向。']
        validate_part(name, body, recognition)
        steps[name] = {'result': body, 'provider': provider, 'prompt_version': PROMPT_VERSION,
                       'input_hash': key, 'method_refs': list(method_refs)}
        save_checkpoint(steps, completed)

    def call(role, prompt, payload, schema, effort):
        labels = {'notice': '撰写注意与发现', 'guidance': '研判罗盘线索与支持计划',
                  'recognize': '补齐识别与罗盘依据', 'respond': '补齐回应与支持行动'}
        # Retrieval may have opened a read snapshot. Checkpoint and release it before model I/O.
        save_checkpoint(steps)
        method_roles = ('recognize', 'respond') if role == 'guidance' else (role,)
        if 'historical_context' in payload:
            prompt += '\n历史参考仅用于提供建议背景。本次行为、对白和发展判断须由本次证据支持。'
        extra_notes = list(dict.fromkeys(custom_prompts[m] for m in method_roles if custom_prompts.get(m)))
        if extra_notes:
            skill_block = '【绑定 Skill 规范与本班教研要求（须严格遵守证据、罗盘1-3条真实映射与 JSON 格式规范）】：\n' + '\n'.join(extra_notes)
            prompt = skill_block + '\n\n' + prompt
        payload = {**payload, 'method_notes': {name: methods[name] for name in method_roles}}
        if video_evidence:
            prompt += '\n\n' + VIDEO_WRITING[role]
        child_row = db.get(Child, item.child_id)
        child_tag = f'幼儿{child_row.code}' if child_row and child_row.code else item.child_id[:8]
        obs_dt = batch.observed_at
        obs_day = obs_dt.strftime('%Y-%m-%d') if hasattr(obs_dt, 'strftime') else (str(obs_dt)[:10] if obs_dt else now().strftime('%Y-%m-%d'))
        save_checkpoint(steps)  # Release read snapshot before telemetry and model I/O.
        with scope(
            batch.class_id,
            batch.id,
            role,
            labels[role],
            kb_hits=hybrid_hits,
            thread_key=f'obs:{batch.id}:{item.child_id}',
            thread_category='observation',
            thread_title=f'【观察 · {child_tag} · {obs_day[5:]}】',
        ):
            value = ai.chat(settings().text_model,
                            [{'role': 'system', 'content': prompt},
                             {'role': 'user', 'content': json.dumps(payload, ensure_ascii=False)}],
                            schema=schema, effort=task_models.effort_for(role,selection,effort),
                            strict_effort=bool((selection or {}).get('_efforts',{}).get('guidance' if role in {'recognize','respond'} else role)), codex_model=model_for(role, selection))
        return value, value.pop('_provider', {})

    notice = cached('notice', notice_key)
    if notice is None:
        if live:
            notice_input={**input_data, 'activities':ai.ACTIVITIES,
                          'writing_examples':research.DATA['examples']}
            notice_prompt=execution_prompt('notice')
            notice, provider = call('notice', notice_prompt, notice_input, OUTPUT_SCHEMAS['notice'],
                                    'medium' if video_evidence else 'low')
            if spans_video:
                selected = set(notice.get('record', {}).get('fact_ids', []))
                used = [second for second, fact_id in moments if fact_id in selected]
                enough_span = used and max(used) - min(used) >= (max(moments)[0] - min(moments)[0]) * .45
                if len(notice.get('notice', '')) < 160 or not enough_span:
                    notice,provider=call('notice', notice_prompt+
                        '\n重看首稿与整段音画证据。补入有依据的活动起点、比较提示、材料变化和不同时间的个人行为。'
                        '把按、托等重复动作合成一句，重新核对标题是否指向这次活动中有据可查的问题或办法。'
                        '未找到新证据则保持简洁。场景变化或未归属语音只能交代背景。',
                        {**notice_input,'previous_draft':notice},OUTPUT_SCHEMAS['notice'],'medium')
        else:
            summary = '\n'.join(f['text'] for f in facts)
            notice = {'record': {'title': facts[0]['text'][:40], 'activity': '待教师核对',
                                 'summary': summary, 'fact_ids': [f['id'] for f in facts]}, 'notice': summary}
            provider = {}
        keep('notice', notice_key, notice, provider, completed='notice', method_refs=methods.get('notice', ()))

    guide_data['attention'] = notice
    guide_key = digest([revision('recognize', 'respond', selection=selection), custom_prompts['recognize'], custom_prompts['respond'], guide_data, settings().ai_mode])
    recognition = cached('recognize', guide_key)
    response = cached('respond', digest([guide_key, recognition]), recognition) if recognition is not None else None
    if not live:
        recognition = {'interpretations': [], 'recognize': ''}
        response = {'supports': [], 'respond': ''}
    elif recognition is None:
        retained_response = steps.get('_response_candidate', {})
        if retained_response.get('input_hash') == guide_key:
            recognition, provider = call('recognize', execution_prompt('recognize'), guide_data,
                                         OUTPUT_SCHEMAS['recognize'], 'high')
            keep('recognize', guide_key, recognition, provider, method_refs=methods['recognize'])
            if retained_response['anchors'] == _recognition_anchors(recognition):
                response = retained_response['result']
                keep('respond', digest([guide_key, recognition]), response,
                     retained_response['provider'], recognition, completed='guidance',
                     method_refs=retained_response.get('method_refs', ()))
            steps.pop('_response_candidate', None)
            save_checkpoint(steps)
        else:
            joint, provider = call('guidance', joint_prompt(), guide_data, JOINT_SCHEMA, 'high')
            recognition, response = joint.get('recognition'), joint.get('response')
            try:
                keep('recognize', guide_key, recognition, provider, method_refs=methods['recognize'])
            except (ValueError, KeyError, TypeError):
                # A response dependent on an invalid reading can be kept as a candidate.
                # Reuse it only if the repaired reading has the same facts and target clues.
                try:
                    anchors = _recognition_anchors(recognition)
                    validate_part('respond', response, {'interpretations': []} if not anchors else {
                        'interpretations': _repairable_interpretations(recognition, knowledge)})
                except (ValueError, KeyError, TypeError):
                    pass
                else:
                    steps['_response_candidate'] = {'input_hash': guide_key, 'result': response,
                                                   'provider': provider, 'anchors': anchors, 'method_refs': methods['respond']}
                    save_checkpoint(steps)
                raise
            keep('respond', digest([guide_key, recognition]), response, provider, recognition, completed='guidance',
                 method_refs=methods['respond'])
    if live and response is None:
        response, provider = call('respond', response_prompt(),
                                  {**input_data, 'attention': notice, 'recognition': recognition,
                                   'teacher_guidance': guidance},
                                  OUTPUT_SCHEMAS['respond'], 'medium')
        keep('respond', digest([guide_key, recognition]), response, provider, recognition, completed='guidance',
             method_refs=methods['respond'])

    result = {'facts': facts, 'record': notice['record'], 'interpretations': recognition['interpretations'],
              'supports': response['supports'], 'quotes': notice.get('quotes', []),
              'story': {'notice': notice['notice'], 'recognize': recognition['recognize'], 'respond': response['respond']},
              'workflow_rule_version': RULE_VERSION, 'teacher_notes': response.get('teacher_notes', []),
              'research_version': research.VERSION, 'sources': validation_sources, 'mode': settings().ai_mode}
    ai.validate_analysis(result, validation_sources, knowledge)
    if video_context:
        result['video_context'] = video_context
    used_rules = {identifier for item in result['interpretations'] for identifier in item.get('rule_ids', [])}
    used_knowledge = {identifier for item in result['interpretations'] for identifier in item.get('knowledge_ids', [])}
    result['references'] = [{'id': r['id'], 'title': r['clue'], 'quote': r['text'], 'clue': r['clue'],
                             'source': r['source'], 'version': r['version'], 'kind': 'workflow_rule',
                             'verified': False, 'locator': '原工作流内置规则'} for r in RULES if r['id'] in used_rules]
    result['references'].extend(research.reference(entry) for entry in knowledge if entry.id in used_knowledge)
    if guidance:
        result['guidance_references'] = guidance
    used_methods = {'media': steps.get('_notes', {}).get('methods', [])}
    used_methods.update({role: steps.get(role, {}).get('method_refs', []) for role in ('notice', 'recognize', 'respond')})
    if any(used_methods.values()):
        result['method_references'] = {role: refs for role, refs in used_methods.items() if refs}
    result['historical_context'] = [public_source(entry) for entry in history['items']]
    result['history_status'] = history['status']
    return result, {'prompt_version': PROMPT_VERSION, 'rule_version': RULE_VERSION, 'research_version': research.VERSION,
                    'provider_responses': {name: step['provider'] for name, step in steps.items()
                                           if name in {'notice', 'recognize', 'respond'}},
                    'knowledge_versions': {k.id: k.version for k in knowledge},
                    'teacher_guidance_version': teacher_guidance.VERSION if guidance else None,
                    'mode': settings().ai_mode}


def _retain_short_child_quote(notice, quote):
    """Keep a single unambiguous, short child quote available in the story."""
    if (not isinstance(notice, dict) or notice.get('quotes') or not isinstance(notice.get('notice'), str)
            or not isinstance(notice.get('record'), dict) or len(quote['text']) > 60):
        return
    paragraph = notice['notice']
    rendered = f'“{quote["text"]}”'
    if rendered not in paragraph:
        paragraph += f'我也记下了你说过的这句话：{rendered}'
    if len(paragraph) <= 400:
        notice.update(notice=paragraph, quotes=[quote])
        notice['record']['summary'] = paragraph


def _recognition_anchors(recognition):
    return sorted([item['clue'], sorted(item['fact_ids'])] for item in recognition['interpretations'])


def _repairable_interpretations(recognition, knowledge):
    by_clue = {}
    for entry in knowledge:
        by_clue.setdefault(entry.clue, entry.id)
    return [{**item, 'knowledge_ids': [by_clue[item['clue']]], 'rule_ids': []}
            for item in recognition['interpretations']]
