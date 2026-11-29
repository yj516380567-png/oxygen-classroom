import copy
import io
import json
from datetime import timedelta
from uuid import uuid4

import pytest
from PIL import Image

from app import ai, batch_vision
from app.batch_worker import claim,run
from app.config import settings
from app.db import SessionLocal
from app.media import Storage,jpeg
from app.models import BatchItem,BatchJob,BatchMedia,Child,Observation,ObservationBatch,Teacher,now


def run_next():
    claimed=claim(); assert claimed
    run(*claimed)


def create_batch(client,ids=None,notes=''):
    body={'class_id':'demo-class','request_key':uuid4().hex,'child_ids':ids or [],'notes':notes}
    response=client.post('/api/observation-batches',json=body)
    assert response.status_code==200,response.text
    return response.json(),body


def fetch(client,row):
    return client.get('/api/observation-batches/'+row['id']).json()


def picture(client,row):
    image=io.BytesIO();Image.new('RGB',(300,200),'#bcc8ca').save(image,'JPEG')
    response=client.post(f'/api/observation-batches/{row["id"]}/media?version={row["version"]}',
                         files={'file':('synthetic.jpg',image.getvalue(),'image/jpeg')})
    assert response.status_code==200,response.text
    return response.json()


def prepare(client,row):
    response=client.post(f'/api/observation-batches/{row["id"]}/prepare',json={'version':row['version']})
    assert response.status_code==200,response.text
    run_next();return fetch(client,row)


def generate(client,row,ids):
    people=[{'media_id':m['id'],'person_id':p['id'],'child_id':ids[min(i,len(ids)-1)]}
            for m in row['media'] for i,p in enumerate(m['people'])]
    response=client.patch(f'/api/observation-batches/{row["id"]}/subjects',json={
        'version':row['version'],'child_ids':ids,'people':people})
    assert response.status_code==200,response.text
    row=response.json()
    response=client.post(f'/api/observation-batches/{row["id"]}/generate',json={'version':row['version']})
    assert response.status_code==200,response.text
    run_next();return fetch(client,row)


@pytest.fixture
def batch_tools(monkeypatch):
    monkeypatch.setattr(settings(),'ai_mode','live')
    count={'vision':0,'notice':0,'recognize':0,'respond':0,'joint':0}
    def local(media):
        storage=Storage();raw=f'{media.id}/frame-0-raw.jpg';safe=f'{media.id}/frame-0-safe.jpg'
        storage.put(raw,jpeg(Image.new('RGB',(300,200),'red')),'image/jpeg')
        storage.put(safe,jpeg(Image.new('RGB',(300,200),'#c3cfc6')),'image/jpeg')
        frame={'time':.5,'raw_key':raw,'safe_key':safe,'masks':[{'x':0,'y':0,'width':1,'height':.3}],
               'privacy_method':'local-test'}
        people=[{'id':f'{media.id}-P{i+1}','child_id':None,'manual':False,'ambiguous':False,
                 'boxes':[{'frame':0,'box':{'x':i*.3,'y':0,'width':.25,'height':.95}}]} for i in range(3)]
        return [frame],[{'start':0,'end':1,'text':'听不清是谁说的','speaker':'未确定','confirmed':False,'origin':'machine'}],people
    monkeypatch.setattr(batch_vision,'prepare',local)
    def chat(model,messages,*,purpose='text',**kwargs):
        system=messages[0]['content'];content=messages[-1]['content']
        payload=json.loads(content[0]['text'] if isinstance(content,list) else content)
        assert '示例幼儿' not in json.dumps(messages,ensure_ascii=False)
        if 'events[{id' in system:
            count['vision']+=1
            persons=payload['allowed_person_ids']
            sid=payload['sources'][0]['id']
            return {'events':[{'id':f'e{i+1}','text':f'人物{i+1}尝试连接自己面前的积木',
                               'source_ids':[sid],'person_ids':[p]} for i,p in enumerate(persons)]}
        facts=payload['facts']
        if '现在写“注意”' in system:
            count['notice']+=1
            text=facts[0]['text']
            return {'record':{'title':text,'activity':'建构区','summary':text,'fact_ids':[f['id'] for f in facts]},'notice':'你'+text}
        recognition={'interpretations':[{'clue':'探究','text':'你在尝试连接材料','fact_ids':[facts[0]['id']],
                                        'knowledge_ids':[],'rule_ids':['workflow:探究']}],
                     'recognize':'你尝试连接材料，关注材料之间的关系。'}
        response={'supports':[{'title':'提供不同连接材料','suggestion':'投放长短不同的积木','question':'下一次会怎样连接？'}],
                  'respond':'我们下次可以试试不同长度的积木。'}
        from app.story_pipeline import JOINT_SCHEMA
        if kwargs.get('schema') == JOINT_SCHEMA:
            count['joint']+=1
            return {'recognition':recognition,'response':response}
        if '现在写“识别”' in system:
            count['recognize']+=1
            return recognition
        count['respond']+=1
        return response
    monkeypatch.setattr(ai,'chat',chat)
    return count,chat


def three_children(client,batch_tools):
    row,_=create_batch(client)
    row=picture(client,row);row=prepare(client,row)
    assert row['stage']=='mapping'
    return generate(client,row,['demo-child-1','demo-child-2','demo-child-3'])


def review_body(row,items=None):
    return {'version':row['version'],'request_key':uuid4().hex,'review_seconds':61,
            'items':[{'observation_id':i['observation']['id'],'version':i['observation']['version'],
                      'analysis':copy.deepcopy(i['observation']['analysis'])} for i in (items or row['items']) if i['observation']]}


def test_three_children_share_source_and_one_atomic_review(client,batch_tools):
    row=three_children(client,batch_tools)
    assert len(row['media'])==1
    assert [i['status'] for i in row['items']]==['review']*3
    assert batch_tools[0]=={'vision':1,'notice':3,'recognize':0,'respond':0,'joint':3}
    ids=set()
    for item in row['items']:
        obs=item['observation'];ids.add(obs['id'])
        assert obs['analysis']['quotes']==[]
        assert obs['analysis']['workflow_rule_version']=='compass-workflow-1.0'
        assert obs['analysis']['references'][0]['kind']=='workflow_rule'
        assert obs['privacy_confirmed']
        assert len(obs['analysis']['facts'])==1
        assert obs['assets'][0]['id']==row['media'][0]['id']
        # No per-line confirmation was ever performed.
        assert not row['media'][0]['transcript'][0]['confirmed']
    assert len(ids)==3
    body=review_body(row);body['items'][1]['analysis']['record']['title']='教师修改后的独立标题'
    response=client.post(f'/api/observation-batches/{row["id"]}/review',json=body)
    assert response.status_code==200,response.text
    reviewed=response.json();assert reviewed['stage']=='confirmed'
    assert all(i['observation']['stage']=='confirmed' for i in reviewed['items'])
    assert {i['observation']['table_sync'] for i in reviewed['items']} == {'demo'}
    assert reviewed['items'][1]['observation']['title']=='教师修改后的独立标题'
    repeated=client.post(f'/api/observation-batches/{row["id"]}/review',json=body)
    assert repeated.status_code==200
    assert repeated.json()['version']==reviewed['version']


def test_missing_sync_is_recoverable_after_binding_the_class(client, db, monkeypatch):
    from app import table_sync
    from app.models import Classroom

    admin = db.get(Teacher, 'demo-teacher')
    admin.class_ids = [*admin.class_ids, 'isolated-class']
    db.add(Classroom(id='isolated-class', name='隔离测试班'))
    db.add(Child(id='isolated-child', class_id='isolated-class', name='测试对象', code='X01', consent=True))
    db.add(Observation(id='archived-observation', request_key='archived', class_id='isolated-class',
                       child_id='isolated-child', teacher_id=admin.id, title='历史归档', stage='confirmed'))
    db.add(Observation(id='unreviewed-observation', request_key='unreviewed', class_id='isolated-class',
                       child_id='isolated-child', teacher_id=admin.id, title='待审核草稿', stage='review'))
    db.commit()
    archived = 'archived-observation'
    path = f'/api/table-sync/observation/{archived}/check'
    dashboard = '/api/table-sync?class_id=isolated-class'
    assert client.get(dashboard).json()['counts'] == {}
    assert client.post(path, json={}).status_code == 409

    config = settings()
    for name, value in {'app_mode': 'local', 'aitable_class_id': 'isolated-class',
                        'aitable_base_id': 'isolated-base', 'aitable_teacher_id': 'demo-teacher',
                        'aitable_sync_enabled': True}.items():
        monkeypatch.setattr(config, name, value)
    assert client.get(dashboard).json()['setup'] == 'invalid'
    monkeypatch.setattr(config, 'aitable_tables', json.dumps({
        kind: {'table_id': kind, 'fields': {field: field for field in fields}}
        for kind, fields in table_sync.FIELDS.items()
    }))
    missing = client.get(dashboard).json()['unscheduled']
    assert [entry['id'] for entry in missing] == [archived]
    assert client.post(path, json={}).status_code == 200
    result = client.get(dashboard).json()
    assert result['unscheduled'] == []
    assert result['counts'] == {'pending': 1}
    assert client.post(path, json={}).status_code == 409

    written = {}

    def call_dws(admin_id, args, **kwargs):
        if args[1:3] == ['field', 'get']:
            return {'success': True, 'data': {'fields': [
                {'fieldId': field, 'type': 'text'} for field in table_sync.FIELDS['observation']
            ]}}
        if args[1] == '+record-upsert-by-key':
            written.update(json.loads(args[args.index('--cells')+1]))
            return {'success': True}
        assert args[1] == '+record-query'
        return {'success': True, 'data': {'records': [{'cells': written}], 'hasMore': False}}

    monkeypatch.setattr(table_sync, 'inspect_identity', lambda admin: {'profile': 'isolated'})
    monkeypatch.setattr(table_sync, 'run_dws', call_dws)
    assert table_sync.process_next()
    assert written['key'] == f'observation:{archived}'
    assert written['state'] == '已确认'
    assert client.get(dashboard).json()['counts'] == {'synced': 1}


def test_worker_reclaims_preparation_after_an_interruption(client, batch_tools, db):
    batch, _ = create_batch(client)
    batch = picture(client, batch)
    request = client.post(f'/api/observation-batches/{batch["id"]}/prepare', json={'version': batch['version']})
    assert request.status_code == 200
    identifier, old_lease = claim()
    job = db.get(BatchJob, identifier)
    job.lease_until = now() - timedelta(seconds=1)
    db.commit()
    reclaimed, new_lease = claim()
    assert reclaimed == identifier and new_lease != old_lease
    run(reclaimed, new_lease)
    result = fetch(client, batch)
    assert result['stage'] == 'mapping'
    assert result['media'][0]['status'] == 'ready'
    assert len(result['jobs']) == 1
    assert result['jobs'][0]['status'] == 'succeeded'


def test_regenerate_batch_clones_media_and_keeps_original(client,batch_tools):
    row=three_children(client,batch_tools)
    obs=row['items'][0]['observation'];asset=row['media'][0]
    response=client.post(f'/api/observations/{obs["id"]}/regenerate',json={'version':obs['version'],'request_key':uuid4().hex})
    assert response.status_code==200,response.text
    new=client.get('/api/observation-batches/'+response.json()['batch_id']).json()
    assert new['id']!=row['id'] and len(new['media'])==1
    assert new['media'][0]['id']!=asset['id']
    with SessionLocal() as db:
        old_media=db.get(BatchMedia,asset['id']);new_media=db.get(BatchMedia,new['media'][0]['id'])
        assert old_media.key!=new_media.key
        assert Storage().read(old_media.key)==Storage().read(new_media.key)
        assert old_media.frames[0]['safe_key']!=new_media.frames[0]['safe_key']
    run_next();new=client.get('/api/observation-batches/'+new['id']).json()
    assert new['items'][0]['status']=='review'
    assert client.get('/api/observations/'+obs['id']).json()['version']==obs['version']
    assert client.delete('/api/observations/'+obs['id']).status_code==200
    assert client.get(new['media'][0]['url']).status_code==200


def test_old_prompt_checkpoints_are_not_reused(client,batch_tools):
    row=three_children(client,batch_tools)
    with SessionLocal() as db:
        item=db.query(BatchItem).filter_by(batch_id=row['id']).first()
        child_id=item.child_id;steps=copy.deepcopy(item.steps)
        for phase in ('notice','recognize','respond'):steps[phase]['prompt_version']='old-draft'
        steps['notice']['result']['record']['title']='过期缓存标题'
        item.steps=steps;item.status='failed';db.commit()
    response=client.post('/api/observation-batches/'+row['id']+'/generate',json={'version':row['version']})
    assert response.status_code==200,response.text
    run_next();next_row=fetch(client,row)
    item=next(i for i in next_row['items'] if i['child_id']==child_id)
    assert item['status']=='review' and item['observation']['title']!='过期缓存标题'
    assert batch_tools[0]['notice']==4 and batch_tools[0]['joint']==4


def test_partial_selection_stays_in_review(client,batch_tools):
    row=three_children(client,batch_tools)
    response=client.post(f'/api/observation-batches/{row["id"]}/review',json=review_body(row,row['items'][:2]))
    assert response.status_code==200
    next_row=response.json();assert next_row['stage']=='review'
    assert [i['status'] for i in next_row['items']].count('confirmed')==2
    assert [i['status'] for i in next_row['items']].count('review')==1
    response=client.post(f'/api/observation-batches/{row["id"]}/review',json=review_body(next_row,next_row['items'][2:]))
    assert response.status_code==200 and response.json()['stage']=='confirmed'


def test_stale_record_and_invalid_source_do_not_archive_anything(client,batch_tools):
    row=three_children(client,batch_tools)
    body=review_body(row);body['items'][1]['version']+=1
    response=client.post(f'/api/observation-batches/{row["id"]}/review',json=body)
    assert response.status_code==409
    assert all(i['status']=='review' for i in fetch(client,row)['items'])
    body=review_body(row)
    body['items'][1]['analysis']['facts'][0]['source_ids']=['another-child:e1']
    response=client.post(f'/api/observation-batches/{row["id"]}/review',json=body)
    assert response.status_code==422
    assert fetch(client,row)['version']==row['version']
    assert all(i['status']=='review' for i in fetch(client,row)['items'])


def test_manual_draft_saved_then_reviewed(client,batch_tools):
    row=three_children(client,batch_tools);body=review_body(row)
    body['items'][0]['analysis']['story']['notice']='你把两块积木并排放好。'
    result=client.patch(f'/api/observation-batches/{row["id"]}/drafts',json=body)
    assert result.status_code==200,result.text
    saved=result.json();assert saved['items'][0]['observation']['analysis']['story']['notice'].startswith('你把')
    assert saved['items'][0]['status']=='review'
    assert client.post(f'/api/observation-batches/{row["id"]}/review',json=review_body(saved)).status_code==200


def test_idempotent_create_upload_and_generate(client,batch_tools):
    row,body=create_batch(client)
    assert client.post('/api/observation-batches',json=body).json()['id']==row['id']
    body['notes']='不同内容'
    assert client.post('/api/observation-batches',json=body).status_code==409
    row=picture(client,row);duplicate=picture(client,row)
    assert duplicate['version']==row['version'] and len(duplicate['media'])==1
    row=prepare(client,row);row=generate(client,row,['demo-child-1','demo-child-2','demo-child-3'])
    count=copy.deepcopy(batch_tools[0])
    assert client.post(f'/api/observation-batches/{row["id"]}/generate',json={'version':row['version']}).status_code==200
    run_next();assert batch_tools[0]==count


def test_unmapped_child_stays_on_mapping_before_generation(client,batch_tools):
    row,_=create_batch(client);row=prepare(client,picture(client,row))
    media=row['media'][0]
    mapping=[{'media_id':media['id'],'person_id':p['id'],'child_id':'demo-child-1'} for p in media['people']]
    row=client.patch(f'/api/observation-batches/{row["id"]}/subjects',json={'version':row['version'],
        'child_ids':['demo-child-1','demo-child-2'],'people':mapping}).json()
    response=client.post(f'/api/observation-batches/{row["id"]}/generate',json={'version':row['version']})
    assert response.status_code==422
    current=fetch(client,row)
    assert current['stage']=='mapping' and not current['items']
    assert not any(job['kind']=='analyze' for job in current['jobs'])


def test_cross_class_and_revoked_consent_rejected(client,batch_tools,db):
    row=three_children(client,batch_tools)
    child=db.get(Child,'demo-child-2');child.consent=False;db.commit()
    assert client.post(f'/api/observation-batches/{row["id"]}/review',json=review_body(row)).status_code==403
    assert all(i['status']=='review' for i in fetch(client,row)['items'])
    teacher=db.get(Teacher,'demo-teacher');teacher.class_ids=[];db.commit()
    assert client.get(f'/api/observation-batches/{row["id"]}').status_code==403
    assert client.get(row['media'][0]['frames'][0]['raw_url']).status_code==403


def test_shared_media_survives_one_record_deletion(client,batch_tools):
    row=three_children(client,batch_tools)
    media=row['media'][0]
    response=client.delete('/api/observations/'+row['items'][0]['observation']['id'])
    assert response.status_code==200
    assert client.get(media['frames'][0]['safe_url']).status_code==200
    for item in row['items'][1:]:
        assert client.get('/api/observations/'+item['observation']['id']).json()['assets'][0]['id']==media['id']


def test_withdrawal_removes_shared_original_and_invalidates_affected_records(client,batch_tools):
    row=three_children(client,batch_tools)
    media_id=row['media'][0]['id']
    response=client.post('/api/children/demo-child-1/withdraw')
    assert response.status_code==200,response.text
    assert client.get(row['media'][0]['frames'][0]['raw_url']).status_code==404
    row=fetch(client,row)
    assert row['media']==[]
    with SessionLocal() as db:
        assert db.get(BatchMedia,media_id).status=='removed'
    assert all(i['status']=='insufficient' for i in row['items'] if i['child_id']!='demo-child-1')
    assert all(not i['observation']['analysis'] for i in row['items'] if i['observation'])


def test_text_only_one_final_review_and_private_names(client,batch_tools):
    row,_=create_batch(client,['demo-child-1'],'示例幼儿01尝试连接两块积木，调整了一次位置。')
    row=prepare(client,row)
    row=generate(client,row,['demo-child-1'])
    assert row['items'][0]['status']=='review',row
    assert batch_tools[0]['vision']==0 and batch_tools[0]['notice']==batch_tools[0]['joint']==1
    assert client.post(f'/api/observation-batches/{row["id"]}/review',json=review_body(row)).status_code==200


def test_partial_model_failure_reuses_completed_stages(client,batch_tools,monkeypatch):
    original=batch_tools[1]; failed=[False]
    def flaky(model,messages,**kw):
        result=original(model,messages,**kw)
        if 'recognition' in result and not failed[0]:
            failed[0]=True
            result['response']={'respond':'没有可用的支持结构'}
        return result
    monkeypatch.setattr(ai,'chat',flaky)
    row=three_children(client,batch_tools)
    assert [i['status'] for i in row['items']].count('failed')==1
    previous=copy.deepcopy(batch_tools[0])
    client.post(f'/api/observation-batches/{row["id"]}/generate',json={'version':row['version']});run_next()
    row=fetch(client,row)
    assert all(i['status']=='review' for i in row['items'])
    assert batch_tools[0]['vision']==previous['vision']
    assert batch_tools[0]['notice']==previous['notice']
    assert batch_tools[0]['joint']==previous['joint']
    assert batch_tools[0]['recognize']==previous['recognize']
    assert batch_tools[0]['respond']==previous['respond']+1


def test_two_photos_share_one_media_call_with_source_specific_people(client,batch_tools,monkeypatch):
    original = batch_tools[1]
    seen_media_calls = []
    seen_guidance = []
    seen_methods = []

    def extract(model, messages, **kwargs):
        if kwargs.get('purpose') != 'vision':
            if kwargs.get('codex_model') == settings().codex_guidance_model:
                payload = json.loads(messages[-1]['content'])
                if 'teacher_guidance' in payload:
                    seen_guidance.append(payload['teacher_guidance'])
                    seen_methods.append(payload['method_notes'])
            return original(model, messages, **kwargs)
        assert kwargs['effort'] == 'medium'
        content = messages[-1]['content']
        payload = json.loads(content[0]['text'])
        assert sum(part['type'] == 'image_url' for part in content) == 2
        seen_media_calls.append(payload)
        return {'events': [
            {'id': f'e{index}', 'text': f'在第{index}张照片里使用积木', 'source_ids': [sid],
             'person_ids': [persons[0]]}
            for index, (sid, persons) in enumerate(payload['source_person_ids'].items(), 1)
        ]}

    monkeypatch.setattr(ai, 'chat', extract)
    row, _ = create_batch(client)
    row = picture(client, row)
    image = io.BytesIO()
    Image.new('RGB', (300, 200), '#faf2d7').save(image, 'JPEG')
    path = f'/api/observation-batches/{row["id"]}'
    response = client.post(f'{path}/media?version={row["version"]}',
                           files={'file': ('second.jpg', image.getvalue(), 'image/jpeg')})
    assert response.status_code == 200, response.text
    row = prepare(client, response.json())
    children = ['demo-child-1', 'demo-child-2']
    mapping = [{'media_id': media['id'], 'person_id': media['people'][0]['id'], 'child_id': child}
               for media, child in zip(row['media'], children)]
    response = client.patch(path + '/subjects', json={'version': row['version'], 'child_ids': children, 'people': mapping})
    assert response.status_code == 200, response.text
    response = client.post(path + '/generate', json={'version': response.json()['version']})
    assert response.status_code == 200, response.text
    run_next()
    assert len(seen_media_calls) == 1
    assert [ref['id'] for ref in seen_media_calls[0]['method_notes']['media']] == ['observe-context']
    row = fetch(client, row)
    results = {item['child_id']: item['observation']['analysis'] for item in row['items']}
    assert len(seen_guidance) == 2
    for assignment in mapping:
        analysis = results[assignment['child_id']]
        assert len(analysis['facts']) == 1
        assert analysis['sources'][0]['evidence_ids'] == [f"{assignment['media_id']}:f0"]
        assert analysis['guidance_references'] in seen_guidance
        assert 'development:construction' in {ref['id'] for ref in analysis['guidance_references']}
        methods = analysis['method_references']
        assert {stage: methods[stage] for stage in ('recognize', 'respond')} in seen_methods
        assert set(methods) == {'media', 'notice', 'recognize', 'respond'}
        assert all(1 <= len(refs) <= 3 for refs in methods.values())
    body = review_body(row)
    body['items'][0]['analysis']['guidance_references'] = [{'id': 'unverified'}]
    body['items'][0]['analysis']['method_references'] = {'media': [{'id': 'unverified'}]}
    response = client.post(path + '/review', json=body)
    assert response.status_code == 200, response.text
    assert all(item['observation']['analysis']['guidance_references'] in seen_guidance
               for item in response.json()['items'])
    assert all(item['observation']['analysis']['method_references'] == results[item['child_id']]['method_references']
               for item in response.json()['items'])


def test_work_photo_without_a_development_clue_keeps_the_story(client, batch_tools, monkeypatch):
    from app.story_pipeline import JOINT_SCHEMA

    original = batch_tools[1]
    original_prepare = batch_vision.prepare

    def prepare_work_photo(media):
        frames, _, _ = original_prepare(media)
        return frames, [], []

    def reply(model, messages, **kwargs):
        if kwargs.get('schema') != JOINT_SCHEMA:
            return original(model, messages, **kwargs)
        return {
            'recognition': {'interpretations': [], 'recognize': ''},
            'response': {
                'respond': '愿意给我讲讲你是怎么搭的吗？',
                'supports': [{
                    'title': '一起看看作品', 'suggestion': '邀请幼儿讲述搭建过程',
                    'question': '你从哪里开始搭的？', 'target_clues': [],
                }],
                'teacher_notes': [],
            },
        }

    monkeypatch.setattr(batch_vision, 'prepare', prepare_work_photo)
    monkeypatch.setattr(ai, 'chat', reply)
    children = ['demo-child-1']
    row, _ = create_batch(client, children, '积木桥的作品照')
    row = prepare(client, picture(client, row))
    path = f'/api/observation-batches/{row["id"]}'
    response = client.patch(path + '/subjects', json={
        'version': row['version'], 'child_ids': children, 'people': [],
        'work_only_media_ids': [row['media'][0]['id']],
    })
    assert response.status_code == 200, response.text
    response = client.post(path + '/generate', json={'version': response.json()['version']})
    assert response.status_code == 200, response.text
    run_next()
    item, = fetch(client, row)['items']
    assert item['status'] == 'review', item['error']
    analysis = item['observation']['analysis']
    assert analysis['interpretations'] == analysis['supports'] == []
    assert analysis['teacher_notes']
    assert analysis['story']['respond'] == '愿意给我讲讲你是怎么搭的吗？'


def test_verified_child_quote_selects_dialogue_method_after_shared_extraction(client, batch_tools, monkeypatch):
    original = batch_tools[1]
    notices = []

    def reply(model, messages, **kwargs):
        payload = json.loads(messages[-1]['content'])
        if 'writing_examples' in payload:
            notices.append(payload)
        return original(model, messages, **kwargs)

    monkeypatch.setattr(ai, 'chat', reply)
    children = ['demo-child-1', 'demo-child-2']
    roster = {child['id']: child['name'] for child in client.get('/api/children?class_id=demo-class').json()}
    row, _ = create_batch(client, children, f'{roster[children[0]]}说：“我换一块。”{roster[children[1]]}拿起纸盒。')
    row = generate(client, row, children)
    assert all(item['status'] == 'review' for item in row['items'])
    known_quote, = [payload for payload in notices if payload['allowed_quotes']]
    assert known_quote['allowed_quotes'][0]['text'] == '我换一块。'
    assert 'observe-dialogue' in {ref['id'] for ref in known_quote['method_notes']['notice']}
    assert all('说' not in fact['text'] for fact in known_quote['facts'])
    analysis = next(item['observation']['analysis'] for item in row['items'] if item['child_id'] == children[0])
    assert analysis['quotes'] == known_quote['allowed_quotes']
    assert '“我换一块。”' in analysis['story']['notice']
    other = next(item['observation']['analysis'] for item in row['items'] if item['child_id'] == children[1])
    assert other['quotes'] == [] and '我换一块' not in other['story']['notice']


def test_local_privacy_failure_never_calls_cloud(client,batch_tools,monkeypatch):
    def bad(media):raise ValueError('本地模型校验未通过')
    monkeypatch.setattr(batch_vision,'prepare',bad)
    row,_=create_batch(client);row=prepare(client,picture(client,row))
    assert row['jobs'][0]['status']=='failed'
    assert batch_tools[0]['vision']==0
    assert row['media'][0]['status']=='uploaded'


def test_manual_missing_person_and_reentry_merge(client,batch_tools):
    row,_=create_batch(client);row=prepare(client,picture(client,row))
    media=row['media'][0]
    response=client.post(f'/api/observation-batches/{row["id"]}/people',json={
        'version':row['version'],'media_id':media['id'],'frame':0,
        'box':{'x':.05,'y':.05,'width':.2,'height':.8}})
    assert response.status_code==200,response.text
    row=generate(client,response.json(),['demo-child-1'])
    assert len(row['items'])==1
    assert len(row['items'][0]['observation']['analysis']['facts'])==4


def test_duplicate_subject_assignment_and_invalid_rule_rejected(client,batch_tools):
    row=three_children(client,batch_tools)
    body=review_body(row)
    body['items'][0]['analysis']['interpretations'][0]['rule_ids']=['workflow:动作']
    result=client.post(f'/api/observation-batches/{row["id"]}/review',json=body)
    assert result.status_code==422
    assert fetch(client,row)['stage']=='review'


def test_manual_fallback_keeps_frames_masked_until_saved(client,batch_tools,monkeypatch):
    def bad(media): raise ValueError('自动处理服务不可用')
    monkeypatch.setattr(batch_vision,'prepare',bad)
    row,_=create_batch(client,['demo-child-1']);row=prepare(client,picture(client,row))
    response=client.post(f'/api/observation-batches/{row["id"]}/manual-prepare',json={'version':row['version']})
    assert response.status_code==200;run_next();row=fetch(client,row)
    assert row['stage']=='manual' and row['media'][0]['status']=='manual'
    assert not row['media'][0]['privacy_reviewed']
    assert client.post(f'/api/observation-batches/{row["id"]}/generate',json={'version':row['version']}).status_code==422
    m=row['media'][0]
    response=client.post(f'/api/observation-batches/{row["id"]}/manual-privacy',json={
        'version':row['version'],'media_id':m['id'],'masks':[[{'x':0,'y':0,'width':1,'height':1}]]})
    assert response.status_code==200
    assert response.json()['stage']=='mapping'
    assert response.json()['media'][0]['privacy_reviewed']


def test_invalid_phase_can_retry_without_repeating_notice(client,batch_tools,monkeypatch):
    original=batch_tools[1];failed=[False]
    def malformed(model,messages,**kw):
        result=original(model,messages,**kw)
        if 'recognition' in result and not failed[0]:
            failed[0]=True
            result['recognition']['interpretations'][0].update(rule_ids=['workflow:动作'])
        return result
    monkeypatch.setattr(ai,'chat',malformed)
    row=three_children(client,batch_tools)
    assert [i['status'] for i in row['items']].count('failed')==1
    previous=copy.deepcopy(batch_tools[0])
    client.post(f'/api/observation-batches/{row["id"]}/generate',json={'version':row['version']});run_next()
    row=fetch(client,row)
    assert all(i['status']=='review' for i in row['items'])
    assert batch_tools[0]['notice']==previous['notice']
    assert batch_tools[0]['vision']==previous['vision']
    assert batch_tools[0]['joint']==previous['joint']
    assert batch_tools[0]['recognize']==previous['recognize']+1
    assert batch_tools[0]['respond']==previous['respond']


def test_changed_batch_cancels_old_job_without_archive(client,batch_tools,db):
    row,_=create_batch(client,['demo-child-1'],'连接积木')
    client.post(f'/api/observation-batches/{row["id"]}/prepare',json={'version':row['version']})
    claimed=claim();assert claimed
    entity=db.get(ObservationBatch,row['id']);entity.version+=1;db.commit()
    run(*claimed)
    assert fetch(client,row)['jobs'][0]['status']=='cancelled'
    assert batch_tools[0]['vision']==0


def test_subject_correction_invalidates_unreviewed_drafts(client,batch_tools):
    row=three_children(client,batch_tools)
    result=client.post(f'/api/observation-batches/{row["id"]}/reopen-subjects',json={'version':row['version']})
    assert result.status_code==200
    row=result.json();assert row['stage']=='mapping'
    ids=['demo-child-3','demo-child-2','demo-child-1']
    row=generate(client,row,ids)
    assert all(i['status']=='review' for i in row['items'])
    assert len({i['observation']['id'] for i in row['items']})==3
    saved=client.post(f'/api/observation-batches/{row["id"]}/review',json=review_body(row))
    assert saved.status_code==200
    row=saved.json()
    assert client.post(f'/api/observation-batches/{row["id"]}/reopen-subjects',json={'version':row['version']}).status_code==409


def test_teacher_clue_revision_rebuilds_rule_references(client,batch_tools):
    row=three_children(client,batch_tools);body=review_body(row)
    change=body['items'][0]['analysis']['interpretations'][0]
    change.update(clue='动作',rule_ids=['workflow:动作'])
    body['items'][0]['analysis']['references']=[{'id':'fabricated','source':'伪造来源'}]
    result=client.post(f'/api/observation-batches/{row["id"]}/review',json=body)
    assert result.status_code==200,result.text
    refs=result.json()['items'][0]['observation']['analysis']['references']
    assert [r['id'] for r in refs]==['workflow:动作']


def test_new_insufficient_evidence_invalidates_previous_draft(client,batch_tools,monkeypatch):
    row=three_children(client,batch_tools)
    first=row['items'][0]
    with SessionLocal() as db:
        item=db.get(BatchItem,first['id']);item.status='pending'
        media=db.query(BatchMedia).filter_by(batch_id=row['id']).one();media.events={}
        db.commit()
    original=batch_tools[1]
    def omit(model,messages,**kwargs):
        result=original(model,messages,**kwargs)
        if 'events' in result:
            result['events']=[e for e in result['events'] if not e['person_ids'][0].endswith('-P1')]
        return result
    monkeypatch.setattr(ai,'chat',omit)
    client.post(f'/api/observation-batches/{row["id"]}/generate',json={'version':row['version']});run_next()
    current=fetch(client,row)
    failed=next(i for i in current['items'] if i['id']==first['id'])
    assert failed['status']=='insufficient' and failed['observation'] is None
    previous=client.get('/api/observations/'+first['observation']['id']).json()
    assert previous['stage']=='draft' and '素材不足' in previous['analysis']['notice']


def test_waist_up_profile_is_covered_by_local_fallback_mask():
    from app.batch_vision import head_mask
    # A 210x280 waist-up detection in a 1280x720 frame, with a 160px-tall head.
    box={'x':.30,'y':.10,'width':210/1280,'height':280/720}
    mask=head_mask(box,1280,720)
    assert mask['x']<=box['x'] and mask['y']<=box['y']
    assert (mask['y']+mask['height'])*720 >= box['y']*720+160
    assert mask['width']*1280>=210


def test_overview_keeps_declared_total_separate_from_actual_records(client,db):
    before=db.query(Observation).count()
    response=client.patch('/api/application-overview/demo-class',json={
        'version':0,'started_on':'2026-11-01','teacher_count':4,'material_count':109})
    assert response.status_code==200,response.text
    value=response.json()
    assert value['declared']['material_count']==109
    assert value['declared']['source_kind']=='responsible_person_declaration'
    assert value['current_system']['record_count']==before
    assert db.query(Observation).count()==before
    assert value['declared']['started_on']=='2026-11-01'
    assert client.patch('/api/application-overview/demo-class',json={
        'version':0,'started_on':'2026-11-01','teacher_count':4,'material_count':109}).status_code==409


def test_overview_requires_class_access_and_admin_for_declaration(client,db):
    assert client.get('/api/application-overview?class_id=another-class').status_code==403
    teacher=db.get(Teacher,'demo-teacher');teacher.role='teacher';db.commit()
    assert client.patch('/api/application-overview/demo-class',json={
        'version':0,'started_on':'2026-11-01','teacher_count':4,'material_count':109}).status_code==403


def test_shared_batch_evidence_supports_followup_and_a4_export(client,batch_tools):
    row=three_children(client,batch_tools)
    result=client.post(f'/api/observation-batches/{row["id"]}/review',json=review_body(row))
    assert result.status_code==200
    observation=result.json()['items'][0]['observation']
    # The demo class has display consent. This is verification data, not a real child's consent.
    response=client.post(f'/api/observations/{observation["id"]}/review',json={
        'version':observation['version'],'analysis':observation['analysis'],'display_opt_in':True})
    assert response.status_code==200,response.text
    material=client.post('/api/materials',json={'observation_id':observation['id'],'kind':'story',
        'title':'共享素材导出验证','body':observation['analysis']['story']['notice'],'child_quote':''})
    assert material.status_code==200,material.text
    pdf=client.get('/api/materials/'+material.json()['id']+'/export?format=pdf')
    assert pdf.status_code==200 and pdf.content.startswith(b'%PDF')
    assert b'/Subtype /Image' in pdf.content
    action=client.post(f'/api/observations/{observation["id"]}/actions',json={
        'index':0,'due_at':'2026-11-12T09:00:00+08:00'})
    assert action.status_code==200,action.text
    dashboard=client.get('/api/dashboard?class_id=demo-class').json()
    assert dashboard['followups_due']>=1


def test_retention_cleans_shared_upload_without_generated_records(client,db):
    from app.batches import purge_batch
    row,_=create_batch(client);row=picture(client,row)
    media=db.query(BatchMedia).filter_by(batch_id=row['id']).one()
    key=media.key
    assert Storage().exists(key)
    entity=db.get(ObservationBatch,row['id'])
    purge_batch(db,entity)
    assert not Storage().exists(key)
    assert client.get('/api/observation-batches/'+row['id']).status_code==404


def test_video_recovers_neighboring_frames_from_one_teacher_mapping(client, batch_tools, monkeypatch, tmp_path):
    import shutil
    import subprocess

    if not shutil.which('ffmpeg'):
        pytest.skip('ffmpeg is required for the video fixture')
    video=tmp_path/'isolated-video.mp4'
    subprocess.run(['ffmpeg','-v','error','-f','lavfi','-i','color=red:size=320x240:rate=12',
                    '-t','6','-pix_fmt','yuv420p',str(video)],check=True)
    box={'x':.25,'y':.12,'width':.45,'height':.82}
    mask={'x':.2,'y':.1,'width':.55,'height':.4}
    prepare_fixture=batch_vision.prepare

    def local(media):
        frames,transcript,people=prepare_fixture(media)
        frames[0]['time']=2.5
        people[0]['boxes'][0]['box']=box
        return frames,transcript,people[:1]

    monkeypatch.setattr(batch_vision,'prepare',local)
    monkeypatch.setattr(batch_vision,'detect',lambda image:([box],[mask]))
    calls=[]
    default_chat=batch_tools[1]
    def chat(model,messages,**kwargs):
        if kwargs.get('purpose')=='vision':
            content=messages[-1]['content']
            calls.append(sum(part['type']=='image_url' for part in content))
            task=json.loads(content[0]['text'])
            frame=next(key for key, ids in task['visible_person_ids'].items() if 'P1' in ids)
            return {'context':'合成录像','events':[{'text':'P1操作面前的材料','frame_ids':[frame],
                                             'person_ids':['P1'],'speech_ids':['a1']}]}
        return default_chat(model,messages,**kwargs)

    monkeypatch.setattr(ai,'chat',chat)
    row,_=create_batch(client)
    upload=client.post(f'/api/observation-batches/{row["id"]}/media?version={row["version"]}',
                       files={'file':(video.name,video.read_bytes(),'video/mp4')})
    assert upload.status_code==200,upload.text
    row=generate(client,prepare(client,upload.json()),['demo-child-1'])
    item=row['items'][0]
    assert item['status']=='review'
    assert calls[0]>=5
    assert len(calls)==1
    assert row['media'][0]['frames'][0]['time']==2.5
    assert row['media'][0]['people'][0]['boxes'][0]['frame']==0
    assert item['diagnostic']['supplemental_frames']==4
    assert 5<=item['diagnostic']['submitted_frames']<=calls[0]
    story=item['observation']['analysis']
    assert story['sources'][0]['speech_context'][0]['text']=='听不清是谁说的'
    assert story['quotes']==[]
    assert item['diagnostic']['event_count']==1
    assert all(frame['masks'] for frame in row['media'][0]['frames'] if frame['supplemental'])


def test_video_tracking_ends_at_overlap_or_missing_detection():
    import numpy as np
    from app.video_evidence import around_anchor

    appearance=np.array([1.,0.])
    first={'x':.2,'y':.2,'width':.3,'height':.68}
    moving={'x':.23,'y':.2,'width':.3,'height':.68}
    crossing={'x':.44,'y':.2,'width':.3,'height':.68}

    for collision in ([(moving,appearance),(crossing,appearance)], []):
        inspected=[]
        def read(time):
            inspected.append(time)
            return (collision if time==1.5 else [(moving,appearance)],[])
        matches=around_anchor((0,(first,appearance),appearance),[0,.75,1.5,2.25],read,{},'example-child')
        assert matches=={.75:moving}
        assert inspected==[.75,1.5]


def test_empty_model_evidence_is_retried_without_changing_the_material(client, batch_tools, monkeypatch):
    calls=[]
    default_chat=batch_tools[1]
    def chat(model,messages,**kwargs):
        if kwargs.get('purpose')=='vision':
            calls.append('vision')
            if len(calls)==1:
                return {'events':[], '_provider': {'model':'isolated-vision'}}
        return default_chat(model,messages,**kwargs)

    monkeypatch.setattr(ai,'chat',chat)
    row,_=create_batch(client)
    row=generate(client,prepare(client,picture(client,row)),['demo-child-1'])
    assert row['items'][0]['diagnostic']['reason']=='no_events'
    assert row['items'][0]['diagnostic']['submitted_frames']==1
    response=client.post(f'/api/observation-batches/{row["id"]}/generate',json={'version':row['version']})
    assert response.status_code==200,response.text
    run_next()
    complete=fetch(client,row)
    assert complete['items'][0]['status']=='review'
    assert calls==['vision','vision']


def test_complete_video_runs_without_names_and_resumes_unfinished_windows(client, batch_tools, monkeypatch, tmp_path):
    import shutil
    import subprocess

    from app import full_video

    if not shutil.which('ffmpeg'):
        pytest.skip('ffmpeg is required for the video fixture')
    video=tmp_path/'isolated-full-video.mp4'
    subprocess.run(['ffmpeg','-v','error','-f','lavfi','-i','color=red:size=160x120:rate=4',
                    '-t','52','-pix_fmt','yuv420p',str(video)],check=True)
    monkeypatch.setenv('VIDEO_SHARD_WORKERS', '1')
    monkeypatch.setattr(batch_vision,'detect',lambda image:([],[]))
    calls=[]
    prepare_fixture=batch_vision.prepare

    def local(media):
        frame,transcript,people=prepare_fixture(media)
        frames=[{**frame[0],'time':second} for second in (5,30,49)]
        person={**people[0],'boxes':[{'frame':index,'box':people[0]['boxes'][0]['box']}
                                    for index in range(len(frames))]}
        transcript.append({'start': 47, 'end': 49.2, 'text': '图卡上的颜色一样吗',
                           'speaker':'未确定','confirmed':False,'origin':'machine'})
        return frames,transcript,[person]

    monkeypatch.setattr(batch_vision,'prepare',local)
    write=batch_tools[1]

    def chat(model,messages,**kwargs):
        if kwargs['schema']!=full_video.SCHEMA:
            payload = json.loads(messages[-1]['content'])
            assert [scene['start'] for scene in payload['video_context']] == [0,24,48]
            assert payload['video_context'][-1]['events'][0]['unattributed_speech'][0]['text'] == '图卡上的颜色一样吗'
            assert '桌边有彩色图卡' not in {fact['text'] for fact in payload['facts']}
            assert payload['allowed_quotes'] == []
            return write(model,messages,**kwargs)
        content=messages[-1]['content']
        task=json.loads(content[0]['text'])
        calls.append(task['start'])
        assert all(task['start']<=time<task['end'] for time in task['frame_time'].values())
        if calls==[0,24]:
            raise ai.AnalysisError('隔离测试模拟中断')
        anchor=next(key for key,ids in task['visible_person_ids'].items() if 'P1' in ids)
        events = [
            {'text':'测试画面有颜色可供核对','frame_ids':[anchor],
             'person_ids':['P1'],'speech_ids':[]}]
        if task['start'] == 48:
            assert task['unattributed_transcript'][0]['text'] == '图卡上的颜色一样吗'
            events.append({'text':'桌边有彩色图卡','frame_ids':[anchor],
                           'person_ids':[],'speech_ids':['a2']})
        return {'context':'画面显示测试场景','events':events,'_provider':{'model':'isolated-vision'}}

    monkeypatch.setattr(ai,'chat',chat)
    row,_=create_batch(client)
    upload=client.post(f'/api/observation-batches/{row["id"]}/media?version={row["version"]}',
                       files={'file':(video.name,video.read_bytes(),'video/mp4')})
    assert upload.status_code==200,upload.text
    row=upload.json()
    path=f'/api/observation-batches/{row["id"]}/full-video'
    response=client.post(path,json={'version':row['version']})
    assert response.status_code==200,response.text
    duplicate=client.post(path,json={'version':row['version']})
    assert duplicate.status_code==200 and len(duplicate.json()['jobs'])==1
    run_next()
    partial=fetch(client,row)
    assert partial['child_ids']==[] and partial['items']==[]
    assert partial['jobs'][0]['status']=='failed'
    assert [segment['start'] for segment in partial['media'][0]['full_video']['segments']]==[0]
    assert client.post(path,json={'version':partial['version']}).status_code==200
    run_next()
    row=fetch(client,row)
    assert row['stage']=='timeline'
    assert row['items']==[]
    report=row['media'][0]['full_video']
    assert report['complete'] and report['expected']==3
    assert [(segment['start'],segment['end']) for segment in report['segments']]==[(0,24),(24,48),(48,52)]
    assert calls==[0,24,24,48]
    assert all(segment['events'] for segment in report['segments'])
    assert client.post(path,json={'version':row['version']}).status_code==200
    assert claim() is None
    published=generate(client,row,['demo-child-1'])
    assert calls==[0,24,24,48]
    analysis = published['items'][0]['observation']['analysis']
    sources = analysis['sources']
    assert [source['time'] for source in sources]==[5,30,49]
    assert all(source['media_id']==published['media'][0]['id'] for source in sources)
    assert analysis['video_context'][-1]['events'][0]['text'] == '桌边有彩色图卡'
    body = review_body(published)
    body['items'][0]['analysis']['video_context'] = []
    response = client.post(f'/api/observation-batches/{row["id"]}/review',json=body)
    assert response.status_code == 200,response.text
    assert response.json()['items'][0]['observation']['analysis']['video_context'] == analysis['video_context']


def test_full_video_rejects_citations_from_outside_the_window(client, db):
    from app import full_video

    with pytest.raises(ai.AnalysisError,match='无法核对'):
        full_video.validate({'context':'活动','events':[{'text':'可见动作','frame_ids':['outside']}]},
                            {'f1':24.5},db)
    _, events = full_video.validate({'context':'活动','events':[
        {'text':'未归人的可见动作','frame_ids':['f1'],'person_ids':['P2'],'speech_ids':['a1']}]},
        {'f1':24.5},db,by_frame={'f1':['P1']},speech={'a1':{'start':45,'end':46,'text':'稍后才说的话'}})
    assert events[0]['person_ids'] == []
    assert events[0]['speech_context'] == []
