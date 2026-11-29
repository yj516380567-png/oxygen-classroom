"""Additive batch APIs. Legacy observations remain readable and independently editable."""
import copy
import hashlib
import json
import tempfile
from datetime import datetime
from pathlib import Path

from fastapi import APIRouter, Depends, File, HTTPException, Request, UploadFile
from pydantic import BaseModel, Field, model_validator
from sqlalchemy import update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from . import ai, learning_methods, task_models
from .agent_models import ObservationTaskOptions
from .compass_rules import RULES, RULE_VERSION
from .config import original_media_allowed, settings
from .db import get_db
from .media import ALLOWED_EXTENSIONS, Storage, inspect_media, delete_asset
from .models import (BatchItem, BatchJob, BatchMedia, Child, Observation,
                     ObservationBatch, as_utc, now, uid)
from .security import audit, current_teacher, require_class, require_editor
from .identity import enrolled_ids, text_matches

router=APIRouter(prefix='/api/observation-batches')


class BatchCreate(BaseModel):
    request_key: str=Field(min_length=8,max_length=100)
    class_id: str
    child_ids: list[str]=Field(default_factory=list,max_length=100)
    notes: str=Field(default='',max_length=20000)
    observed_at: datetime | None=None
    model_selection: task_models.Selection | None = None


class Version(BaseModel):
    version: int=Field(ge=1)


class BatchGenerate(Version):
    model_selection: task_models.Selection | None = None
    reconfigure: bool = False


class FullVideoInput(Version):
    model_selection: task_models.Selection | None = None


class Box(BaseModel):
    x: float=Field(ge=0,le=1)
    y: float=Field(ge=0,le=1)
    width: float=Field(gt=0,le=1)
    height: float=Field(gt=0,le=1)
    @model_validator(mode='after')
    def bounds(self):
        if self.x+self.width>1.001 or self.y+self.height>1.001: raise ValueError('框选范围超出画面')
        return self


class PersonAssignment(BaseModel):
    media_id: str
    person_id: str
    child_id: str | None=None


class Assignments(Version):
    child_ids: list[str]=Field(max_length=100)
    people: list[PersonAssignment]=Field(default_factory=list,max_length=2000)
    work_only_media_ids: list[str]=Field(default_factory=list,max_length=10)
    whole_video_media_ids: list[str] | None=Field(default=None,max_length=10)
    notes: str | None = Field(default=None,max_length=20000)


class ManualPerson(Version):
    media_id: str
    frame: int=Field(ge=0,le=1000)
    box: Box
    child_id: str | None=None


class ManualPrivacy(Version):
    media_id: str
    masks: list[list[Box]]=Field(max_length=24)
    notes: str=Field(default='',max_length=10000)


class ReviewEntry(BaseModel):
    observation_id: str
    version: int
    analysis: dict


class BatchReview(Version):
    items: list[ReviewEntry]=Field(min_length=1,max_length=100)
    review_seconds: int=Field(default=0,ge=0,le=86400)
    request_key: str=Field(min_length=8,max_length=100)


def get_batch(db,teacher,batch_id):
    row=db.get(ObservationBatch,batch_id)
    if not row or row.deleted_at: raise HTTPException(404,'观察批次不存在')
    require_class(teacher,row.class_id)
    return row


def children_for(db,teacher,class_id,ids):
    require_class(teacher,class_id)
    if len(ids)!=len(set(ids)): raise HTTPException(422,'请勿重复选择同一幼儿')
    result=[]
    for child_id in ids:
        child=db.get(Child,child_id)
        if not child or child.class_id!=class_id: raise HTTPException(403,'观察对象不属于当前班级')
        if not child.consent or child.withdrawn_at: raise HTTPException(403,'观察对象的采集授权尚未生效或已撤回')
        result.append(child)
    return result


def bump(db,batch,version):
    result=db.execute(update(ObservationBatch).where(ObservationBatch.id==batch.id,
        ObservationBatch.version==version,ObservationBatch.deleted_at.is_(None)).values(version=version+1),
        execution_options={'synchronize_session':False})
    if not result.rowcount: raise HTTPException(409,'本批内容已更新，请刷新后继续')
    db.refresh(batch)


def require_idle(db, batch):
    if db.query(BatchJob).filter(BatchJob.batch_id==batch.id,BatchJob.status.in_(['queued','running'])).first():
        raise HTTPException(409,'本批正在处理，请等待完成')


def ensure_editable(db,batch):
    require_idle(db, batch)
    if db.query(Observation).join(BatchItem,BatchItem.observation_id==Observation.id).filter(
        BatchItem.batch_id==batch.id,Observation.stage=='confirmed',Observation.deleted_at.is_(None)).first():
        raise HTTPException(409,'本批已有归档记录，修改观察对象请新建一批')


def batch_data(db,batch):
    from .batch_ai import evidence_diagnostic
    from .full_video import public_report
    from .routes import asset_data, observation_data
    from .models import RegenerationLink
    link=db.query(RegenerationLink).filter_by(batch_id=batch.id).first()
    media=[]
    active_templates=enrolled_ids(db,batch.class_id)
    media_rows=db.query(BatchMedia).filter(BatchMedia.batch_id==batch.id, BatchMedia.status!='removed').all()
    for m in media_rows:
        people=[{key:value for key,value in person.items()
                 if key!='suggested_child_id' or value in active_templates} for person in m.people]
        asset=asset_data(m)
        asset['frames']=[dict(frame, analysis_usable=original.get('analysis_usable',True),
                             supplemental=bool(original.get('supplemental')))
                         for frame, original in zip(asset['frames'],m.frames)]
        media.append({**asset,'people':people,
                      'privacy_method':m.frames[0].get('privacy_method','') if m.frames else 'local-transcript',
                      'work_only':bool(m.events.get('work_only')),
                      'whole_video_subject':bool(m.events.get('whole_subject_id')),
                      'full_video':public_report(m)})
    items=[]
    for item in db.query(BatchItem).filter_by(batch_id=batch.id).all():
        child=db.get(Child,item.child_id)
        observation=db.get(Observation,item.observation_id) if item.observation_id else None
        diagnostic=item.evidence.get('diagnostic')
        if diagnostic is None and item.status=='insufficient':
            diagnostic=evidence_diagnostic(media_rows,item.child_id,len(item.evidence.get('sources',[])))
        items.append({'id':item.id,'child_id':item.child_id,'child_name':child.name if child else '已移除',
                      'status':item.status,'error':item.error,
                      'diagnostic':diagnostic,
                      'observation':observation_data(db,observation,True) if observation and not observation.deleted_at and item.status!='insufficient' else None})
    jobs=[{'id':j.id,'kind':j.kind,'status':j.status,'progress':j.progress,'phase':j.phase,'error':j.error}
          for j in db.query(BatchJob).filter_by(batch_id=batch.id).order_by(BatchJob.created_at.desc()).all()]
    options=db.get(ObservationTaskOptions,batch.id)
    return {'id':batch.id,'class_id':batch.class_id,'version':batch.version,'stage':batch.stage,
            'original_media':original_media_allowed(batch.class_id),
            'source_observation_id':link.source_observation_id if link else None,
            'source_version':link.source_version if link else None,
            'notes':batch.notes,'child_ids':batch.child_ids,'observed_at':batch.observed_at.isoformat(),
            'created_at':batch.created_at.isoformat(),'media':media,'items':items,'jobs':jobs,
            'model_selection':options.model_selection if options else {},
            'model_snapshot':options.model_snapshot if options else {},
            'media_provider':next((m.events['providers'] for m in media_rows if m.events.get('providers')),{}),
            'text_child_ids':text_matches(db,batch.class_id,batch.notes)}


def shared_media_for(db,observation):
    item=db.query(BatchItem).filter_by(observation_id=observation.id).first()
    if not item: return []
    ids=item.evidence.get('media_ids',[])
    return db.query(BatchMedia).filter(BatchMedia.id.in_(ids),BatchMedia.status=='ready').all() if ids else []


def enqueue(db,batch,kind):
    key=f'{batch.id}:{kind}:{batch.version}'
    job=db.query(BatchJob).filter_by(request_key=key).first()
    if job:
        if job.status=='failed':
            job.status='queued'; job.error=''; job.attempts=0
        return job
    phases={'prepare':'本地处理素材','full_video':'等待分析完整视频'}
    job=BatchJob(batch_id=batch.id,kind=kind,request_key=key,input_version=batch.version,
                 phase=phases.get(kind,'分别整理学习故事'))
    db.add(job); db.flush()
    return job


@router.get('')
def list_batches(class_id: str,teacher=Depends(current_teacher),db:Session=Depends(get_db)):
    require_class(teacher,class_id)
    hidden=db.query(ObservationTaskOptions.batch_id).filter_by(hidden=True)
    rows=db.query(ObservationBatch).filter_by(class_id=class_id,deleted_at=None).filter(
        ObservationBatch.id.not_in(hidden.statement)).order_by(ObservationBatch.created_at.desc()).limit(30).all()
    return [{'id':b.id,'stage':b.stage,'version':b.version,'created_at':b.created_at.isoformat(),
             'count':len(b.child_ids),'title':b.notes[:35] or '观察素材'} for b in rows]


@router.post('')
def create(body:BatchCreate,teacher=Depends(current_teacher),db:Session=Depends(get_db)):
    require_editor(teacher); children_for(db,teacher,body.class_id,body.child_ids)
    excluded={'request_key'} if body.model_selection is not None else {'request_key','model_selection'}
    fingerprint=hashlib.sha256(body.model_dump_json(exclude=excluded).encode()).hexdigest()
    existing=db.query(ObservationBatch).filter_by(teacher_id=teacher.id,request_key=body.request_key).first()
    if existing:
        require_class(teacher,existing.class_id)
        if existing.deleted_at: raise HTTPException(410,'本批已删除，请重新创建')
        if existing.input_hash!=fingerprint: raise HTTPException(409,'本次请求内容已改变，请重新创建')
        return batch_data(db,existing)
    selected=task_models.task_selection('observation',body.model_selection)
    row=ObservationBatch(teacher_id=teacher.id,request_key=body.request_key,class_id=body.class_id,
        child_ids=body.child_ids,notes=body.notes,input_hash=fingerprint,
        observed_at=as_utc(body.observed_at) if body.observed_at else now())
    db.add(row)
    try:
        db.flush()
        if selected:
            db.add(ObservationTaskOptions(batch_id=row.id,model_selection=selected))
        audit(db,teacher,'create_observation_batch',row.id); db.commit()
    except IntegrityError:
        db.rollback(); return create(body,teacher,db)
    return batch_data(db,row)


@router.get('/{batch_id}')
def get(batch_id:str,teacher=Depends(current_teacher),db:Session=Depends(get_db)):
    return batch_data(db,get_batch(db,teacher,batch_id))


@router.delete('/{batch_id}')
def delete_batch(batch_id:str, version:int, teacher=Depends(current_teacher), db:Session=Depends(get_db)):
    from .routes import purge_observation
    require_editor(teacher)
    batch=get_batch(db,teacher,batch_id)
    observations = remove_batch_task(db,teacher,batch,version,hide=False)
    db.commit()
    purge_batch(db,batch)
    for row in observations:
        purge_observation(db,row)
    return {'ok':True}


def remove_batch_task(db,teacher,batch,version,*,hide):
    bump(db,batch,version)
    require_idle(db,batch)
    observations=db.query(Observation).join(BatchItem,BatchItem.observation_id==Observation.id).filter(
        BatchItem.batch_id==batch.id,Observation.deleted_at.is_(None)).all()
    archived = any(row.stage=='confirmed' for row in observations)
    if hide:
        if not archived:
            raise HTTPException(409,'未归档批次可以删除')
        options=db.get(ObservationTaskOptions,batch.id)
        if not options:
            options=ObservationTaskOptions(batch_id=batch.id)
            db.add(options)
        options.hidden=True
        audit(db,teacher,'hide_observation_task',batch.id)
        return []
    if archived:
        raise HTTPException(409,'本批有已归档的故事，请移除看板任务或逐条管理')
    batch.deleted_at=now()
    for row in observations:
        row.deleted_at=batch.deleted_at
        row.version+=1
    audit(db,teacher,'delete_observation_batch',batch.id,count=len(observations))
    return observations


@router.post('/{batch_id}/hide')
def hide_batch(batch_id:str, body:Version, teacher=Depends(current_teacher), db:Session=Depends(get_db)):
    require_editor(teacher)
    batch=get_batch(db,teacher,batch_id)
    remove_batch_task(db,teacher,batch,body.version,hide=True)
    db.commit()
    return {'ok':True}


@router.post('/{batch_id}/media')
async def upload(batch_id:str,version:int,file:UploadFile=File(...),teacher=Depends(current_teacher),db:Session=Depends(get_db)):
    require_editor(teacher); batch=get_batch(db,teacher,batch_id); ensure_editable(db,batch)
    filename=Path(file.filename or 'material').name
    if '\x00' in filename or len(filename)>255 or Path(filename).suffix.lower() not in ALLOWED_EXTENSIONS:
        raise HTTPException(422,'请选择常见的照片、录音或短视频格式')
    with tempfile.TemporaryDirectory(prefix='compass-batch-upload-') as directory:
        path=Path(directory)/filename; size=0; digest=hashlib.sha256()
        with path.open('wb') as stream:
            while chunk:=await file.read(1024*1024):
                size+=len(chunk)
                if size>settings().max_media_mb*1024*1024: raise HTTPException(413,'单份文件不能超过100MB')
                stream.write(chunk); digest.update(chunk)
        existing=db.query(BatchMedia).filter_by(batch_id=batch.id,sha256=digest.hexdigest()).first()
        if existing: return batch_data(db,batch)
        if db.query(BatchMedia).filter_by(batch_id=batch.id).count()>=10: raise HTTPException(422,'每批最多10份素材')
        try: kind,mime,duration=inspect_media(path)
        except (ValueError,OSError): raise HTTPException(422,'素材无法读取或音视频超过3分钟') from None
        bump(db,batch,version)
        identifier=uid(); key=f'{identifier}/original{path.suffix.lower()}'
        Storage().put_file(key,path,mime)
        db.add(BatchMedia(id=identifier,batch_id=batch.id,filename=filename,kind=kind,mime=mime,
                         duration=duration,key=key,sha256=digest.hexdigest()))
        batch.stage='draft'
        audit(db,teacher,'upload_batch_media',batch.id,kind=kind,bytes=size)
        try: db.commit()
        except Exception:
            db.rollback(); Storage().delete(key); raise
    return batch_data(db,batch)


@router.post('/{batch_id}/prepare')
def prepare(batch_id:str,body:Version,teacher=Depends(current_teacher),db:Session=Depends(get_db)):
    require_editor(teacher); batch=get_batch(db,teacher,batch_id)
    if batch.version!=body.version: raise HTTPException(409,'本批内容已更新，请刷新')
    active=db.query(BatchJob).filter(BatchJob.batch_id==batch.id,BatchJob.status.in_(['queued','running'])).first()
    if active: return batch_data(db,batch)
    ensure_editable(db,batch)
    if not batch.notes.strip() and not db.query(BatchMedia).filter_by(batch_id=batch.id).count():
        raise HTTPException(422,'请添加观察素材或实际情况说明')
    children_for(db,teacher,batch.class_id,batch.child_ids)
    enqueue(db,batch,'prepare'); batch.stage='processing'
    db.commit(); return batch_data(db,batch)


@router.patch('/{batch_id}/subjects')
def subjects(batch_id:str,body:Assignments,teacher=Depends(current_teacher),db:Session=Depends(get_db)):
    require_editor(teacher); batch=get_batch(db,teacher,batch_id); ensure_editable(db,batch)
    children_for(db,teacher,batch.class_id,body.child_ids)
    if not body.child_ids: raise HTTPException(422,'请至少指定一名观察幼儿')
    media=db.query(BatchMedia).filter_by(batch_id=batch.id).all(); by_id={m.id:m for m in media}
    assignments={}
    for item in body.people:
        m=by_id.get(item.media_id)
        if not m or item.person_id not in {p['id'] for p in m.people}: raise HTTPException(422,'画面人物不属于本批')
        if (item.media_id,item.person_id) in assignments: raise HTTPException(422,'同一人物不能重复对应')
        if item.child_id and item.child_id not in body.child_ids: raise HTTPException(422,'人物对应姓名不在本批对象中')
        assignments[item.media_id,item.person_id]=item.child_id
    if len(set(body.work_only_media_ids))!=len(body.work_only_media_ids): raise HTTPException(422,'作品素材重复')
    for identifier in body.work_only_media_ids:
        m=by_id.get(identifier)
        if not m or m.kind!='image' or m.people or len(body.child_ids)!=1:
            raise HTTPException(422,'无人物作品照片需明确对应一名幼儿')
    whole_ids=set(body.whole_video_media_ids or [])
    if whole_ids and (len(body.child_ids)!=1 or any(
            identifier not in by_id or by_id[identifier].kind!='video' for identifier in whole_ids)):
        raise HTTPException(422,'全片观察对象须对应一名幼儿和本批视频')
    bump(db,batch,body.version)
    batch.child_ids=body.child_ids
    if body.notes is not None:
        batch.notes=body.notes.strip()
    for m in media:
        people=copy.deepcopy(m.people)
        for person in people:
            chosen=assignments.get((m.id,person['id']))
            if choices := person.get('suggested_child_id'):
                if chosen!=choices:
                    person.pop('suggested_child_id')
            person['child_id']=chosen
        m.people=people
        m.events={**m.events,'work_only':m.id in body.work_only_media_ids}
        if m.id in whole_ids:
            m.events={**m.events,'whole_subject_id':body.child_ids[0]}
        elif (body.whole_video_media_ids is not None or
              m.events.get('whole_subject_id') not in body.child_ids):
            m.events={key:value for key,value in m.events.items() if key!='whole_subject_id'}
    # Regenerated records must be reviewed again. Archived batches cannot reach this branch.
    for item in db.query(BatchItem).filter_by(batch_id=batch.id).all():
        if item.status == 'removed':
            continue
        item.steps={}; item.evidence={}; item.status='pending'; item.error=''
        if item.observation_id:
            obs=db.get(Observation,item.observation_id)
            if obs and not obs.deleted_at:
                obs.stage='draft'; obs.reviewed_at=None; obs.analysis={}; obs.version+=1
    batch.stage='mapping'
    audit(db,teacher,'map_batch_subjects',batch.id,count=len(body.child_ids))
    db.commit(); return batch_data(db,batch)


@router.post('/{batch_id}/auto-match-faces')
def auto_match_faces(batch_id: str, teacher=Depends(current_teacher), db: Session = Depends(get_db)):
    from .identity import matching_enabled, suggest_faces

    require_editor(teacher)
    batch = get_batch(db, teacher, batch_id)
    if not matching_enabled():
        raise HTTPException(409, '本地人脸识别服务尚未启用，请检查本地 SFace 模型配置')
    active_ids = enrolled_ids(db, batch.class_id)
    media_rows = db.query(BatchMedia).filter(
        BatchMedia.batch_id == batch.id,
        BatchMedia.status == 'ready',
        BatchMedia.kind.in_(['image', 'video']),
    ).all()
    matched = 0
    for m in media_rows:
        people = copy.deepcopy(m.people or [])
        if not people or not m.frames:
            continue
        suggest_faces(db, batch, m, m.frames, people)
        for p in people:
            if p.get('suggested_child_id'):
                matched += 1
        m.people = people
    audit(db, teacher, 'batch_face_auto_match', batch.id, matched=matched)
    db.commit()
    return {'matched': matched, 'enrolled_count': len(active_ids), 'batch': batch_data(db, batch)}


@router.post('/{batch_id}/full-video')
def request_full_video(batch_id:str, body:FullVideoInput, teacher=Depends(current_teacher), db:Session=Depends(get_db)):
    from .full_video import VERSION

    require_editor(teacher)
    batch=get_batch(db,teacher,batch_id)
    lock=db.execute(update(ObservationBatch).where(
        ObservationBatch.id==batch.id, ObservationBatch.version==body.version,
        ObservationBatch.deleted_at.is_(None)).values(version=ObservationBatch.version),
        execution_options={'synchronize_session':False})
    if not lock.rowcount:
        raise HTTPException(409,'本批内容已更新，请刷新')
    active=db.query(BatchJob).filter(BatchJob.batch_id==batch.id,BatchJob.status.in_(['queued','running'])).first()
    if active:
        if active.kind=='full_video':
            return batch_data(db,batch)
        raise HTTPException(409,'本批正在处理，请稍后再试')
    videos=db.query(BatchMedia).filter(BatchMedia.batch_id==batch.id,BatchMedia.kind=='video',
                                       BatchMedia.status!='removed').all()
    if not videos:
        raise HTTPException(422,'请先上传视频')
    if all(media.events.get('full_video',{}).get('complete') and
           media.events['full_video'].get('version')==VERSION and
           bool(media.events['full_video'].get('original_media'))==original_media_allowed(batch.class_id) for media in videos):
        return batch_data(db,batch)
    children_for(db,teacher,batch.class_id,batch.child_ids)
    requested=body.model_selection if body.model_selection is not None else task_models.batch_models(db,batch.id)
    requested=task_models.task_selection('observation',requested)
    chosen={'media':requested['media']} if 'media' in requested else {}
    if 'media' in requested.get('_efforts',{}):
        chosen['_efforts']={'media':requested['_efforts']['media']}
    settings_snapshot=None
    for media in videos:
        report=media.events.get('full_video')
        if report and report.get('version')==VERSION:
            continue
        if settings_snapshot is None:
            settings_snapshot=task_models.resolve(db,teacher,batch.class_id,'full_video',chosen,visual=True)
        media.events={**media.events,'full_video':{
            'version':VERSION,'selection':settings_snapshot,'segments':[],'complete':False}}
    enqueue(db,batch,'full_video')
    batch.stage='processing'
    audit(db,teacher,'analyze_full_video',batch.id,video_count=len(videos))
    db.commit()
    return batch_data(db,batch)


@router.post('/{batch_id}/reopen-subjects')
def reopen_subjects(batch_id:str,body:Version,teacher=Depends(current_teacher),db:Session=Depends(get_db)):
    require_editor(teacher); batch=get_batch(db,teacher,batch_id); ensure_editable(db,batch)
    bump(db,batch,body.version); batch.stage='mapping'
    audit(db,teacher,'reopen_batch_subjects',batch.id)
    db.commit(); return batch_data(db,batch)


@router.post('/{batch_id}/manual-prepare')
def manual_prepare(batch_id:str,body:Version,teacher=Depends(current_teacher),db:Session=Depends(get_db)):
    require_editor(teacher); batch=get_batch(db,teacher,batch_id); ensure_editable(db,batch)
    if batch.version!=body.version: raise HTTPException(409,'本批已更新，请刷新')
    enqueue(db,batch,'manual_prepare'); batch.stage='processing'
    audit(db,teacher,'manual_batch_preparation',batch.id)
    db.commit(); return batch_data(db,batch)


@router.post('/{batch_id}/manual-privacy')
def manual_privacy(batch_id:str,body:ManualPrivacy,teacher=Depends(current_teacher),db:Session=Depends(get_db)):
    require_editor(teacher); batch=get_batch(db,teacher,batch_id); ensure_editable(db,batch)
    media=db.get(BatchMedia,body.media_id)
    if not media or media.batch_id!=batch.id or media.status!='manual': raise HTTPException(422,'请先提取人工处理画面')
    originals=original_media_allowed(batch.class_id)
    if not originals and len(body.masks)!=len(media.frames): raise HTTPException(422,'请为全部画面保留去标识结果')
    bump(db,batch,body.version)
    from .batch_vision import label_safe_frame
    frames=copy.deepcopy(media.frames)
    for index,frame in enumerate(frames):
        if not originals:
            frame['masks']=[m.model_dump() for m in body.masks[index]]
            frame['privacy_method']='teacher_manual_material'
            label_safe_frame(frame,[])
    media.frames=frames; media.status='ready'; media.privacy_reviewed=True
    if body.notes.strip(): batch.notes=(batch.notes+'\n'+body.notes.strip()).strip()[:20000]
    db.flush()
    if all(m.status=='ready' for m in db.query(BatchMedia).filter_by(batch_id=batch.id).all()): batch.stage='mapping'
    audit(db,teacher,'manual_batch_privacy',batch.id,media_id=media.id,scope='whole_material')
    db.commit(); return batch_data(db,batch)


@router.post('/{batch_id}/people')
def manual_person(batch_id:str,body:ManualPerson,teacher=Depends(current_teacher),db:Session=Depends(get_db)):
    require_editor(teacher); batch=get_batch(db,teacher,batch_id); ensure_editable(db,batch)
    m=db.get(BatchMedia,body.media_id)
    if not m or m.batch_id!=batch.id or m.status!='ready' or body.frame>=len(m.frames): raise HTTPException(422,'请等待素材处理完成并选择有效画面')
    if body.child_id: children_for(db,teacher,batch.class_id,[body.child_id])
    bump(db,batch,body.version)
    from .batch_vision import label_safe_frame,head_mask
    people=copy.deepcopy(m.people); identifier=f'{m.id}-P{len(people)+1}'
    box=body.box.model_dump()
    people.append({'id':identifier,'child_id':body.child_id,'boxes':[{'frame':body.frame,'box':box}],
                   'manual':True,'ambiguous':False})
    frames=copy.deepcopy(m.frames); frame=frames[body.frame]
    import io
    from PIL import Image
    with Image.open(io.BytesIO(Storage().read(frame['raw_key']))) as image:
        frame['masks'].append(head_mask(box,image.width,image.height))
    label_safe_frame(frame,[(p,b['box']) for p in people for b in p['boxes'] if b['frame']==body.frame])
    m.people=people; m.frames=frames
    m.events={key:value for key,value in m.events.items() if key in {'full_video','whole_subject_id'}}
    for item in db.query(BatchItem).filter_by(batch_id=batch.id).all():
        item.steps={}; item.evidence={}; item.status='pending'; item.error=''
        if item.observation_id:
            obs=db.get(Observation,item.observation_id)
            if obs: obs.stage='draft'; obs.analysis={}; obs.version+=1
    audit(db,teacher,'add_batch_subject',batch.id,media_id=m.id)
    db.commit(); return batch_data(db,batch)


@router.post('/{batch_id}/generate')
def generate(batch_id:str,body:BatchGenerate,teacher=Depends(current_teacher),db:Session=Depends(get_db)):
    require_editor(teacher); batch=get_batch(db,teacher,batch_id)
    lock=db.execute(update(ObservationBatch).where(ObservationBatch.id==batch.id,
        ObservationBatch.version==body.version,ObservationBatch.deleted_at.is_(None)).values(
        version=ObservationBatch.version),execution_options={'synchronize_session':False})
    if not lock.rowcount: raise HTTPException(409,'本批内容已更新，请刷新')
    active=db.query(BatchJob).filter(BatchJob.batch_id==batch.id,BatchJob.status.in_(['queued','running'])).first()
    if active: return batch_data(db,batch)
    children_for(db,teacher,batch.class_id,batch.child_ids)
    if not batch.child_ids: raise HTTPException(422,'请先对应观察幼儿姓名')
    media=db.query(BatchMedia).filter(BatchMedia.batch_id==batch.id,BatchMedia.status!='removed').all()
    if any(m.status!='ready' or not m.privacy_reviewed for m in media): raise HTTPException(422,'请先完成素材自动处理')
    current=task_models.batch_models(db,batch.id)
    requested=body.model_selection if body.model_selection is not None else current
    prior=db.query(BatchJob).filter_by(batch_id=batch.id,kind='analyze').first()
    if body.reconfigure:
        ensure_editable(db,batch)
        if batch.stage!='mapping':
            raise HTTPException(409,'请返回人物对应页后调整本次配置')
    if prior and requested!=current and not body.reconfigure:
        raise HTTPException(409,'本次任务的模型已保存，更换模型请新建观察任务')
    if not prior or body.reconfigure:
        selected=task_models.task_selection('observation',requested)
        options=db.get(ObservationTaskOptions,batch.id)
        if not options:
            options=ObservationTaskOptions(batch_id=batch.id)
            db.add(options)
        options.model_selection=selected
        options.model_snapshot=task_models.resolve(db,teacher,batch.class_id,'observation',selected,
            visual=any(m.kind in {'image','video'} for m in media))
    from .identity import missing_subjects
    if missing_subjects(batch,media):
        raise HTTPException(422,'所选幼儿尚未对应到画面人物，请在关键帧点选人物；需要时可框选或补充文字行为记录')
    for m in media:
        if (m.kind in {'image','video'} and not m.people and not m.events.get('work_only')
            and not m.events.get('whole_subject_id')
            and not batch.notes.strip()):
            raise HTTPException(422,'画面未识别到人物，请框选对象；作品照片可选择无人物作品')
    for child_id in batch.child_ids:
        item=db.query(BatchItem).filter_by(batch_id=batch.id,child_id=child_id).first()
        if not item: db.add(BatchItem(batch_id=batch.id,child_id=child_id))
    enqueue(db,batch,'analyze'); batch.stage='processing'
    audit(db,teacher,'generate_observation_batch',batch.id)
    db.commit(); return batch_data(db,batch)


def validate_review(db,observation,analysis):
    sources,_=ai.evidence_input(db,observation,[])
    knowledge=db.query(ai.Knowledge).filter(ai.Knowledge.verified.is_(True)).all()
    try: ai.validate_analysis(analysis,sources,knowledge)
    except (ValueError,TypeError,KeyError) as error: raise HTTPException(422,str(error)) from None
    if not analysis.get('record'): raise HTTPException(422,'请保留完整的标题和观察描述')
    return sources


@router.patch('/{batch_id}/drafts')
def save_drafts(batch_id:str,body:BatchReview,teacher=Depends(current_teacher),db:Session=Depends(get_db)):
    return apply_review(batch_id,body,teacher,db,archive=False)


@router.post('/{batch_id}/review')
def review(batch_id:str,body:BatchReview,teacher=Depends(current_teacher),db:Session=Depends(get_db)):
    return apply_review(batch_id,body,teacher,db,archive=True)


def sync_review_stage(db, batch):
    db.flush()
    remaining = db.query(BatchItem).filter(
        BatchItem.batch_id == batch.id,
        BatchItem.status.not_in(['confirmed', 'removed']),
        BatchItem.child_id.in_(batch.child_ids),
    ).first()
    batch.stage = 'review' if remaining else 'confirmed'


def apply_review(batch_id,body,teacher,db,archive):
    from .models import AuditEvent
    require_editor(teacher); batch=get_batch(db,teacher,batch_id)
    action='confirm_observation_batch' if archive else 'save_batch_drafts'
    fingerprint=hashlib.sha256(json.dumps(body.model_dump(exclude={'request_key'}),sort_keys=True).encode()).hexdigest()
    prior=db.query(AuditEvent).filter_by(object_id=batch.id,action=action).all()
    for event in prior:
        if event.details.get('request_key')==body.request_key:
            if event.teacher_id!=teacher.id or event.details.get('input_hash')!=fingerprint:
                raise HTTPException(409,'重复审核请求的内容已改变')
            return batch_data(db,batch)
    if batch.version!=body.version: raise HTTPException(409,'本批内容已更新，请刷新后审核')
    if len({e.observation_id for e in body.items})!=len(body.items): raise HTTPException(422,'请勿重复提交同一记录')
    rows=[]
    # Validate the whole selection before changing any record.
    for entry in body.items:
        item=db.query(BatchItem).filter_by(batch_id=batch.id,observation_id=entry.observation_id).first()
        obs=db.get(Observation,entry.observation_id)
        if not item or not obs or obs.deleted_at or obs.child_id not in batch.child_ids: raise HTTPException(422,'记录不属于当前批次')
        children_for(db,teacher,batch.class_id,[obs.child_id])
        if obs.version!=entry.version: raise HTTPException(409,'有记录已被其他教师修改，请刷新后审核')
        if item.status not in {'review','confirmed'} or obs.stage not in {'review','confirmed'}:
            raise HTTPException(409,'请等待选中的记录生成完成')
        analysis=copy.deepcopy(entry.analysis)
        sources=validate_review(db,obs,analysis)
        analysis['sources']=sources
        # Source metadata is server-owned, never accepted from the browser.
        rule_ids={r for i in analysis['interpretations'] for r in i.get('rule_ids',[])}
        knowledge_ids={r for i in analysis['interpretations'] for r in i.get('knowledge_ids',[])}
        analysis['references']=[{'id':r['id'],'title':r['clue'],'clue':r['clue'],'quote':r['text'],
            'source':r['source'],'version':r['version'],'kind':'workflow_rule','verified':False,
            'locator':'原工作流内置规则'} for r in RULES if r['id'] in rule_ids]
        analysis['references'] += [ai.research.reference(k)
            for k in db.query(ai.Knowledge).filter(ai.Knowledge.verified.is_(True)).all() if k.id in knowledge_ids]
        learning_methods.preserve_references(analysis, obs.analysis)
        rows.append((item,obs,entry,analysis))
    bump(db,batch,body.version)
    require_idle(db,batch)
    seconds_each=body.review_seconds//max(1,len(rows))
    for index,(item,obs,entry,analysis) in enumerate(rows):
        changed=db.execute(update(Observation).where(Observation.id==obs.id,Observation.version==entry.version,
             Observation.deleted_at.is_(None)).values(version=entry.version+1),execution_options={'synchronize_session':False})
        if not changed.rowcount:
            db.rollback(); raise HTTPException(409,'有记录已更新，请刷新后审核')
        db.refresh(obs)
        if analysis!=obs.analysis: obs.revision_count+=1
        obs.analysis=analysis; obs.title=analysis['record']['title'].strip(); obs.activity=analysis['record']['activity']
        if archive:
            obs.stage='confirmed'; obs.reviewed_by=teacher.id; obs.reviewed_at=now()
            obs.review_seconds+=seconds_each+(body.review_seconds%len(rows) if index==0 else 0)
            item.status='confirmed'
            audit(db,teacher,'confirm_observation',obs.id,batch_id=batch.id,scope='final_result')
            from .table_sync import enqueue as enqueue_sync
            enqueue_sync(db,'observation',obs)
        else:
            obs.stage='review'; obs.reviewed_at=None; item.status='review'
    sync_review_stage(db,batch)
    audit(db,teacher,action,batch.id,count=len(rows),request_key=body.request_key,input_hash=fingerprint,
          scope='final_result')
    db.commit(); return batch_data(db,batch)


def detach_observation(db,observation):
    """Keep a shared source while any other live personal record still uses it."""
    item=db.query(BatchItem).filter_by(observation_id=observation.id).first()
    if not item: return
    media_ids=item.evidence.get('media_ids',[])
    item.status='removed'; item.evidence={}; item.steps={}; item.error=''
    db.flush()
    batch=db.get(ObservationBatch,item.batch_id)
    live=db.query(BatchItem).filter_by(batch_id=item.batch_id).filter(BatchItem.status!='removed').count()
    if batch and not live:
        batch.notes=''
    for identifier in media_ids:
        media=db.get(BatchMedia,identifier)
        if not media: continue
        siblings=db.query(BatchItem).filter(BatchItem.batch_id==item.batch_id,BatchItem.id!=item.id).all()
        in_use=any(identifier in s.evidence.get('media_ids',[]) and s.status!='removed' for s in siblings)
        if not in_use:
            delete_asset(media); media.status='removed'; media.frames=[]; media.transcript=[]; media.people=[]; media.events={}


def withdraw_child(db,child_id):
    """A shared original containing a withdrawn child cannot remain silently available."""
    affected=[]
    child=db.get(Child,child_id)
    for batch in db.query(ObservationBatch).filter(ObservationBatch.deleted_at.is_(None)).all():
        if not child or batch.class_id!=child.class_id: continue
        media=db.query(BatchMedia).filter_by(batch_id=batch.id).all()
        relevant=[m for m in media if any(p.get('child_id')==child_id or not p.get('child_id') for p in m.people)
                  or not m.people
                  or (child_id in batch.child_ids and (not m.people or m.kind=='audio'))]
        if child_id not in batch.child_ids and not relevant: continue
        affected.append(batch.id); batch.version+=1
        batch.child_ids=[v for v in batch.child_ids if v!=child_id]
        # Free text can include the withdrawn child's name and speech.
        batch.notes=''; batch.stage='review'
        db.query(BatchJob).filter(BatchJob.batch_id==batch.id,BatchJob.status.in_(['queued','running'])).update(
            {'status':'cancelled','phase':'相关幼儿授权已撤回'})
        removed={m.id for m in relevant}
        for m in relevant:
            delete_asset(m); m.status='removed'; m.frames=[]; m.transcript=[]; m.people=[]; m.events={}
        for item in db.query(BatchItem).filter_by(batch_id=batch.id).all():
            if item.child_id==child_id:
                item.status='removed'; item.evidence={}; item.steps={}; item.error=''
            elif removed.intersection(item.evidence.get('media_ids',[])) or item.evidence.get('sources'):
                item.evidence={}; item.steps={}; item.status='insufficient'
                item.error='关联素材涉及授权撤回，已移除；请补充新的独立观察证据'
                if item.observation_id:
                    obs=db.get(Observation,item.observation_id)
                    if obs and not obs.deleted_at:
                        obs.analysis={}; obs.notes=''; obs.stage='draft'; obs.privacy_confirmed=False
                        obs.reviewed_at=None; obs.version+=1
                        db.query(__import__('app.models',fromlist=['DisplayMaterial']).DisplayMaterial).filter_by(observation_id=obs.id).delete()
                        db.query(__import__('app.models',fromlist=['SupportAction']).SupportAction).filter_by(observation_id=obs.id).delete()
    return affected


def purge_batch(db,batch):
    """Retention cleanup includes uploads that never produced a personal observation."""
    batch.deleted_at=now();batch.notes='';batch.child_ids=[]
    db.query(BatchJob).filter_by(batch_id=batch.id).update(
        {'status':'cancelled','phase':'材料已按保管期限清理','error':''})
    for media in db.query(BatchMedia).filter_by(batch_id=batch.id).all():
        delete_asset(media);media.status='removed';media.frames=[];media.transcript=[]
        media.people=[];media.events={};media.error=''
    for item in db.query(BatchItem).filter_by(batch_id=batch.id).all():
        item.status='removed';item.evidence={};item.steps={};item.error=''
    db.commit()
