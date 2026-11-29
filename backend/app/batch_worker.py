"""Durable, leased batch jobs with shared media and per-child checkpoints."""
import copy
import hashlib
import json
import logging
from pathlib import Path
import threading
from datetime import timedelta

from sqlalchemy import or_, update

from .config import settings
from .db import SessionLocal
from .models import BatchJob, BatchItem, BatchMedia, Child, Observation, ObservationBatch, now, uid
from . import batch_ai, batch_vision, full_video, task_models, video_evidence
from .media import Storage
from .agent_runtime import milestone

log=logging.getLogger(__name__)


class Superseded(Exception):
    pass


def claim():
    with SessionLocal() as db:
        eligible=or_(BatchJob.status=='queued',(BatchJob.status=='running') & (BatchJob.lease_until<now()))
        candidates=db.query(BatchJob.id).filter(eligible,BatchJob.attempts<3).order_by(BatchJob.created_at).limit(10).all()
        for (identifier,) in candidates:
            token=uid()
            result=db.execute(update(BatchJob).where(BatchJob.id==identifier,eligible,BatchJob.attempts<3).values(
                status='running',lease_token=token,lease_until=now()+timedelta(seconds=settings().job_lease_seconds),
                attempts=BatchJob.attempts+1,updated_at=now()))
            db.commit()
            if result.rowcount: return identifier,token
        db.execute(update(BatchJob).where(BatchJob.status=='running',BatchJob.lease_until<now(),BatchJob.attempts>=3).values(
            status='failed',phase='需要重试',error='处理多次中断，材料已保留，请重试'))
        db.commit()
    return None


def current(db,job,token):
    with db.no_autoflush:
        changed=db.execute(update(ObservationBatch).where(ObservationBatch.id==job.batch_id,
            ObservationBatch.version==job.input_version,ObservationBatch.deleted_at.is_(None)).values(
                version=ObservationBatch.version),execution_options={'synchronize_session':False})
        if not changed.rowcount: raise Superseded()
        db.refresh(job,with_for_update=True)
        if job.status!='running' or job.lease_token!=token: raise Superseded()
        batch=db.get(ObservationBatch,job.batch_id)
        children=db.query(Child).filter(Child.id.in_(batch.child_ids)).all() if batch.child_ids else []
        if len(children)!=len(batch.child_ids) or any(not c.consent or c.withdrawn_at for c in children): raise Superseded()
    return batch


def heartbeat(identifier,token,stopped):
    while not stopped.wait(max(1,min(20,settings().job_lease_seconds//3))):
        try:
            with SessionLocal() as db:
                changed=db.execute(update(BatchJob).where(BatchJob.id==identifier,BatchJob.lease_token==token,
                    BatchJob.status=='running').values(lease_until=now()+timedelta(seconds=settings().job_lease_seconds)))
                db.commit()
                if not changed.rowcount: return
        except Exception: log.warning('Batch lease refresh will retry')


def run(identifier,token):
    stopped=threading.Event(); beat=threading.Thread(target=heartbeat,args=(identifier,token,stopped),daemon=True)
    beat.start()
    with SessionLocal() as db:
        job=db.get(BatchJob,identifier)
        if not job:
            stopped.set(); return
        extracting=False
        supplementing=False
        try:
            batch=current(db,job,token); db.commit()
            def save(phase=None,progress=None):
                current(db,job,token)
                if phase is not None: job.phase=phase
                if progress is not None: job.progress=progress
                job.updated_at=now(); db.commit()
            media=db.query(BatchMedia).filter(BatchMedia.batch_id==batch.id, BatchMedia.status!='removed').order_by(BatchMedia.id).all()
            if job.kind in {'prepare','manual_prepare'}:
                pending_media = [m for m in media if not (m.status=='ready' and m.privacy_reviewed)]
                if len(pending_media) > 1 and job.kind == 'prepare':
                    save(f'3路并发本地转写、人物检测与去标识（共 {len(pending_media)} 份素材）', 10)
                    from concurrent.futures import ThreadPoolExecutor, as_completed
                    from .identity import suggest_faces
                    # Snapshot detached attributes for parallel CPU/vision prepare, commit on main DB session
                    def _prep_one(m_obj):
                        return m_obj.id, batch_vision.prepare(m_obj)
                    by_id = {m.id: m for m in pending_media}
                    done_cnt = 0
                    with ThreadPoolExecutor(max_workers=min(3, len(pending_media)), thread_name_prefix='media-prep') as pool:
                        futs = [pool.submit(_prep_one, m) for m in pending_media]
                        for fut in as_completed(futs):
                            mid, (frames, transcript, people) = fut.result()
                            m = by_id[mid]
                            suggest_faces(db, batch, m, frames, people)
                            try:
                                current(db, job, token)
                            except Superseded:
                                from .media import delete_derivatives
                                delete_derivatives(m.id, frames)
                                raise
                            m.frames=frames; m.transcript=transcript; m.people=people
                            m.status='ready'; m.privacy_reviewed=True; m.error=''; m.events={}
                            done_cnt += 1
                            save(f'本地转写与去标识 · 已完成 {done_cnt}/{len(pending_media)}', int(done_cnt/max(1,len(pending_media))*85)+5)
                else:
                    for index,m in enumerate(pending_media):
                        save('本地转写、人物检测与画面去标识',int(index/max(1,len(pending_media))*85)+5)
                        if job.kind=='manual_prepare':
                            from .media import prepare_asset
                            frames,transcript=prepare_asset(m,max_frames=24,interval=3,transcribe=False)
                            people=[]
                        else:
                            frames,transcript,people=batch_vision.prepare(m)
                            from .identity import suggest_faces
                            suggest_faces(db,batch,m,frames,people)
                        try: current(db,job,token)
                        except Superseded:
                            from .media import delete_derivatives
                            delete_derivatives(m.id,frames)
                            raise
                        m.frames=frames; m.transcript=transcript; m.people=people
                        m.status='manual' if job.kind=='manual_prepare' else 'ready'
                        m.privacy_reviewed=job.kind!='manual_prepare'; m.error=''; m.events={}
                        save()
                batch.stage='manual' if any(m.status=='manual' for m in media) else 'mapping'
                job.phase='请补充素材去标识结果' if batch.stage=='manual' else '请在画面上对应幼儿姓名'
            elif job.kind=='full_video':
                full_video.run(db,batch,media,save)
                existing=db.query(BatchItem).filter_by(batch_id=batch.id).all()
                if any(item.status=='confirmed' for item in existing) and all(item.status in {'confirmed','removed'} for item in existing):
                    batch.stage='confirmed'
                elif any(item.status in {'review','confirmed'} for item in existing):
                    batch.stage='review'
                else:
                    batch.stage='timeline'
                job.phase='全片分析已完成，可以查看时间线'
            else:
                children=db.query(Child).filter(Child.id.in_(batch.child_ids)).all()
                items=db.query(BatchItem).filter(BatchItem.batch_id==batch.id,BatchItem.child_id.in_(batch.child_ids)).all()
                note_cache=next((i.steps['_notes'] for i in items if i.steps.get('_notes')),None)
                pending_ids=[item.child_id for item in items if item.status not in {'review','confirmed','removed'}]
                if any(m.kind=='video' for m in media):
                    save('核对已对应人物的可用画面，必要时本地补采', 5)
                    supplementing=True
                    for m in media:
                        update_frames=video_evidence.supplement(m,pending_ids,token)
                        if update_frames is None:
                            continue
                        m.frames,m.people,prefix=update_frames
                        try:
                            save()
                        except Superseded:
                            Storage().delete_prefix(prefix)
                            raise
                    supplementing=False
                save('整理共享素材与观察证据',10)
                extracting=True
                selection=task_models.batch_models(db,batch.id,effective=True)
                if settings().ai_mode=='live' and any(m.kind=='video' for m in media):
                    full_video.run(db,batch,media,save,selection=selection,personal=True)
                note_events=batch_ai.extract_shared_events(db,batch,media,children,note_cache,save,selection)
                if note_events is not note_cache:
                    for item in items:
                        item.steps={**item.steps,'_notes':note_events}
                    if note_events.get('providers') and (note_events['events'] or any(m.events['events'] for m in media)):
                        milestone(db,batch,'media','共享事实已校验并保存')
                item_ids=[item.id for item in items]
                save('共享证据就绪，4路并发整理学习故事',30)
                extracting=False
                from concurrent.futures import ThreadPoolExecutor
                with ThreadPoolExecutor(max_workers=4,thread_name_prefix='child-story') as pool:
                    futures=[pool.submit(run_item,identifier,token,item_id,note_events,selection) for item_id in item_ids]
                    for future in futures: future.result()
                db.expire_all()
                job=db.get(BatchJob,identifier);batch=current(db,job,token)
                remaining=db.query(BatchItem).filter_by(batch_id=batch.id).all()
                batch.stage='review'
                if any(item.status=='failed' for item in remaining):
                    job.phase='已保存完成的环节，未完成内容可重试'
                elif any(item.status=='review' for item in remaining):
                    job.phase='完整结果待教师统一审核'
                else:
                    job.phase='取证结束，待补充可核对的行为'
            job.status='succeeded'; job.progress=100; job.updated_at=now(); job.lease_until=None
            batch.version+=1
            db.commit()
        except Superseded:
            db.rollback()
            db.execute(update(BatchJob).where(BatchJob.id==identifier,BatchJob.lease_token==token,
                BatchJob.status=='running').values(status='cancelled',phase='本批已更新或授权已撤回'))
            db.commit()
        except Exception as error:
            db.rollback(); job=db.get(BatchJob,identifier)
            if job and job.lease_token==token and job.status=='running':
                job.status='failed'
                job.phase='全片分析未完成' if job.kind=='full_video' else '模型取证未完成' if extracting else '本地补采未完成' if supplementing else '处理未完成，可重试'
                job.error=str(error) if isinstance(error,ValueError) else '本地处理未完成，材料已保留，请重试'
                if extracting:
                    event=milestone(db,db.get(ObservationBatch,job.batch_id),'media','共享证据未完成','failed')
                    event.error=job.error
                job.lease_until=None; db.commit()
            log.warning('Batch job failed (%s)',type(error).__name__)
        finally:
            stopped.set(); beat.join(timeout=1)



def run_item(identifier,token,item_id,note_events,selection=None):
    """Each child owns a DB session; validated checkpoints survive individual failures."""
    with SessionLocal() as db:
        job=db.get(BatchJob,identifier)
        batch=current(db,job,token)
        item=db.get(BatchItem,item_id)
        children=db.query(Child).filter(Child.id.in_(batch.child_ids)).all()
        media=db.query(BatchMedia).filter(BatchMedia.batch_id==batch.id, BatchMedia.status!='removed').all()
        db.commit()
        def save(phase=None,progress=None):
            current(db,job,token)
            if phase is not None: job.phase=phase
            if progress is not None: job.progress=progress
            job.updated_at=now(); db.commit()
        if item.status in {'review','confirmed','removed'}: return
        child=next(c for c in children if c.id==item.child_id)
        evidence=batch_ai.individual_evidence(batch,child,media,note_events)
        evidence_hash=hashlib.sha256(json.dumps({'evidence':evidence,'prompt':batch_ai.PROMPT_VERSION},sort_keys=True).encode()).hexdigest()
        if item.evidence.get('hash')!=evidence_hash: item.steps={}
        diagnostic=batch_ai.evidence_diagnostic(media,child.id,len(evidence['sources']))
        item.evidence={**evidence,'hash':evidence_hash,'diagnostic':diagnostic}
        item.steps={**item.steps,'_notes':note_events}
        if not evidence['sources']:
            item.status='insufficient'
            item.error={
                'unmapped':'还没有对应到这名幼儿的画面，请核对人物编号',
                'short_video':'能连续对应的画面较少，请选择动作更清楚的片段或补充教师观察',
                'no_events':'取证完成，未提取到可核对的行为，可重新取证或补充教师观察',
            }[diagnostic['reason']]
            if item.observation_id:
                previous=db.get(Observation,item.observation_id)
                if previous and not previous.deleted_at:
                    previous.stage='draft'; previous.reviewed_at=None
                    previous.privacy_confirmed=False; previous.version+=1
                    previous.analysis={**previous.analysis,'notice':'本批证据已变化，当前素材不足；之前草稿保留供参考，补充后请重新生成。'}
            save(); return
        item.status='processing'; item.error=''
        save('分别整理每名幼儿的学习故事',35)
        def checkpoint(steps, completed=None):
            item.steps={**steps,'_notes':note_events}
            if completed:
                message={'notice':'注意已校验并保存','guidance':'识别与回应已分别校验并保存'}[completed]
                milestone(db,batch,completed,message)
                save(message)
            else:
                save()
        assembly_id=None
        try:
            result,provenance=batch_ai.generate_item(db,batch,item,checkpoint,selection)
            assembly=milestone(db,batch,'assemble','校验并装配完整学习故事',status='running')
            save('校验并装配完整学习故事',85)
            assembly_id=assembly.id
            current(db,job,token)
            obs=db.get(Observation,item.observation_id) if item.observation_id else None
            if obs and obs.deleted_at:
                item.status='removed'; assembly.status='cancelled'; save(); return
            if not obs:
                obs=Observation(request_key=f'batch:{batch.id}:{child.id}',class_id=batch.class_id,
                    child_id=child.id,teacher_id=batch.teacher_id,title=result['record']['title'],
                    observed_at=batch.observed_at,notes=batch.notes if len(children)==1 else '',
                    privacy_confirmed=True,source='智能罗盘 · 批量观察')
                db.add(obs); db.flush(); item.observation_id=obs.id
            else: obs.version+=1
            obs.title=result['record']['title']; obs.activity=result['record']['activity']
            obs.analysis=result; obs.stage='review'; obs.privacy_confirmed=True
            obs.reviewed_at=None
            obs.provenance={**provenance,'batch_id':batch.id,'auto_draft':True,
                            'model_selection':task_models.batch_models(db,batch.id),'model_snapshot':selection or {},
                            'shared_evidence_provider':note_events.get('providers',{}),
                            'shared_provider_responses':{m.id:m.events.get('providers',{}) for m in media},
                            'video_evidence_versions':{m.id:m.events['full_video']['version'] for m in media
                                                       if m.events.get('full_video',{}).get('complete')},
                            'media_versions':{m.id:{'sha256':m.sha256,
                                'event_input_hash':m.events.get('input_hash',''),
                                'privacy_methods':sorted({f.get('privacy_method','') for f in m.frames})}
                                for m in media},
                            'local_model_manifest':json.loads((Path(__file__).parents[1]/'vision-models.json').read_text()),
                            'privacy_method':'automatic-local','transcript_review':'final_result_only'}
            from .models import RegenerationLink
            link=db.query(RegenerationLink).filter_by(batch_id=batch.id).first()
            if link:
                obs.provenance={**obs.provenance,'source_observation_id':link.source_observation_id,
                                'source_version':link.source_version}
            item.status='review'; item.error=''
            assembly.status='succeeded'; assembly.phase='学习故事已保存，等待教师确认'; assembly.updated_at=now()
            save()
        except Superseded: raise
        except Exception as error:
            db.rollback()
            job=db.get(BatchJob,identifier); current(db,job,token)
            batch=db.get(ObservationBatch,job.batch_id); item=db.get(BatchItem,item.id)
            item.status='failed'; item.error=str(error) if isinstance(error,ValueError) else '本条生成未完成，可重试'
            if assembly_id:
                from .agent_models import AgentCall
                assembly=db.get(AgentCall,assembly_id)
                if assembly:
                    assembly.status='failed';assembly.error=item.error;assembly.updated_at=now()
            else:
                phase='guidance' if item.steps.get('notice',{}).get('prompt_version')==batch_ai.PROMPT_VERSION else 'notice'
                event=milestone(db,batch,phase,'校验未通过或本阶段未完成','failed')
                event.error=item.error
            # A bad model step is not a useful checkpoint. Preserve preceding validated steps.
            bad=item.steps.get('_invalid_phase')
            if bad: item.steps={k:v for k,v in item.steps.items() if k not in {bad,'_invalid_phase'}}
            save()

def process_next():
    claimed=claim()
    if not claimed: return False
    run(*claimed)
    return True
