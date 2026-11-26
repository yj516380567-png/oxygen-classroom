"""Create an independent, linked batch without overwriting the original record."""
import copy
import hashlib
from pathlib import Path

from fastapi import HTTPException
from sqlalchemy import update
from sqlalchemy.exc import IntegrityError

from .models import Asset, BatchItem, BatchMedia, Observation, ObservationBatch, RegenerationLink, uid
from .media import Storage
from .security import audit
from .batches import children_for, enqueue, shared_media_for


def regenerate(db, teacher, source, version, request_key, *, configure=False):
    children_for(db, teacher, source.class_id, [source.child_id])
    def prior():
        link=db.query(RegenerationLink).filter_by(teacher_id=teacher.id, request_key=request_key).first()
        if not link: return None
        if link.source_observation_id!=source.id or link.source_version!=version:
            raise HTTPException(409, '重复请求的原记录已改变')
        batch=db.get(ObservationBatch, link.batch_id)
        if not batch or batch.deleted_at: raise HTTPException(409, '关联草稿已移除，请重新发起')
        return {'batch_id':batch.id,'source_observation_id':source.id}
    found=prior()
    if found: return found
    changed=db.execute(update(Observation).where(Observation.id==source.id,
        Observation.version==version,Observation.deleted_at.is_(None)).values(version=Observation.version))
    if not changed.rowcount: raise HTTPException(409, '原记录已更新，请刷新后重新生成')
    db.refresh(source)
    found=prior()
    if found: return found
    if source.stage=='processing': raise HTTPException(409, '原记录仍在处理中，请稍后再试')
    old_batch=db.get(ObservationBatch, source.provenance.get('batch_id')) if source.provenance.get('batch_id') else None
    notes=old_batch.notes if old_batch else source.notes
    hint=source.provenance.get('subject_hint','')
    if hint: notes+='\n教师原对象说明：'+hint
    batch=ObservationBatch(class_id=source.class_id, teacher_id=teacher.id,
        request_key='regenerate:'+request_key, child_ids=[source.child_id],notes=notes,observed_at=source.observed_at,
        input_hash=hashlib.sha256(f'{source.id}:{version}:{request_key}'.encode()).hexdigest())
    db.add(batch); db.flush()
    db.add(RegenerationLink(source_observation_id=source.id,source_version=version,
        batch_id=batch.id,teacher_id=teacher.id,request_key=request_key))
    storage=Storage(); prefixes=[]
    try:
        originals=shared_media_for(db,source) if old_batch else db.query(Asset).filter_by(observation_id=source.id).all()
        for old in originals:
            identifier=uid(); prefixes.append(identifier+'/')
            key=identifier+'/original'+Path(old.key).suffix
            storage.put(key,storage.read(old.key),old.mime)
            new=BatchMedia(id=identifier,batch_id=batch.id,kind=old.kind,mime=old.mime,
                filename=old.filename,key=key,sha256=old.sha256,duration=old.duration)
            if old_batch and old.status=='ready' and old.privacy_reviewed:
                frames=copy.deepcopy(old.frames)
                for index, frame in enumerate(frames):
                    for name in ('raw_key','safe_key'):
                        cloned=f'{identifier}/frame-{index}-{name}.jpg'
                        storage.put(cloned,storage.read(frame[name]),'image/jpeg'); frame[name]=cloned
                new.frames=frames; new.transcript=copy.deepcopy(old.transcript)
                new.people=copy.deepcopy(old.people)
                for person in new.people:
                    person['id']=person['id'].replace(old.id,identifier)
                    if person.get('child_id')!=source.child_id:
                        person['child_id']=None
                    person.pop('suggested_child_id',None)
                new.status='ready'; new.privacy_reviewed=True
                new.events={'work_only':bool(old.events.get('work_only'))}
                if old.events.get('whole_subject_id')==source.child_id:
                    new.events={**new.events,'whole_subject_id':source.child_id}
            db.add(new)
        db.flush()
        media=db.query(BatchMedia).filter_by(batch_id=batch.id).all()
        if any(m.status!='ready' for m in media):
            enqueue(db,batch,'prepare');batch.stage='processing'
        elif media and not configure:
            db.add(BatchItem(batch_id=batch.id,child_id=source.child_id))
            enqueue(db,batch,'analyze');batch.stage='processing'
        else:
            batch.stage='mapping'
        audit(db,teacher,'regenerate_learning_story',source.id,batch_id=batch.id,
              source_version=version,request_key=request_key)
        db.commit()
        return {'batch_id':batch.id,'source_observation_id':source.id}
    except BaseException as error:
        db.rollback()
        for prefix in prefixes: storage.delete_prefix(prefix)
        if isinstance(error,IntegrityError):
            found=prior()
            if found:return found
        raise
