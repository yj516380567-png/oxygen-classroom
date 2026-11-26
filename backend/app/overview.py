"""Declared practice totals and current system records have separate provenance."""
from datetime import date

from fastapi import APIRouter,Depends,HTTPException
from pydantic import BaseModel,Field
from sqlalchemy import update
from sqlalchemy.orm import Session

from .db import get_db
from .models import Asset,BatchMedia,Child,Classroom,Observation,ObservationBatch,PracticeSummary,Teacher,now
from .security import audit,current_teacher,require_class

router=APIRouter(prefix='/api/application-overview')


class SummaryInput(BaseModel):
    version:int=Field(ge=0)
    started_on:date
    teacher_count:int=Field(ge=1,le=10000)
    material_count:int=Field(ge=0,le=10000000)
    material_scope:str=Field(default='观察记录与家园日志合计',min_length=1,max_length=200)
    source_note:str=Field(default='负责人填报累计',min_length=1,max_length=400)


@router.get('')
def overview(class_id:str,teacher=Depends(current_teacher),db:Session=Depends(get_db)):
    require_class(teacher,class_id)
    room=db.get(Classroom,class_id)
    summary=db.get(PracticeSummary,class_id)
    records=db.query(Observation).filter_by(class_id=class_id,deleted_at=None)
    recent=records.order_by(Observation.observed_at.desc()).limit(3).all()
    actual_media=db.query(Asset).join(Observation,Observation.id==Asset.observation_id).filter(
        Observation.class_id==class_id,Observation.deleted_at.is_(None)).count()
    shared_media=db.query(BatchMedia).join(ObservationBatch,BatchMedia.batch_id==ObservationBatch.id).filter(
        ObservationBatch.class_id==class_id,ObservationBatch.deleted_at.is_(None),BatchMedia.status!='removed').count()
    author=db.get(Teacher,summary.reported_by) if summary else None
    return {'class_id':class_id,'class_name':room.name if room else '',
        'class_children':db.query(Child).filter_by(class_id=class_id,withdrawn_at=None).count(),
        'declared':{'started_on':summary.started_on,'teacher_count':summary.teacher_count,
            'material_count':summary.material_count,'material_scope':summary.material_scope,
            'source_note':summary.source_note,'source_kind':'responsible_person_declaration',
            'reported_by':author.name if author else '负责人','reported_at':summary.reported_at.isoformat(),
            'version':summary.version} if summary else None,
        'current_system':{'record_count':records.count(),'archived_count':records.filter_by(stage='confirmed').count(),
                          'media_count':actual_media+shared_media,'source_kind':'current_database'},
        'recent':[{'id':row.id,'title':row.title,'stage':row.stage,'observed_at':row.observed_at.isoformat(),
                   'child_code':db.get(Child,row.child_id).code} for row in recent]}


@router.patch('/{class_id}')
def save_summary(class_id:str,body:SummaryInput,teacher=Depends(current_teacher),db:Session=Depends(get_db)):
    require_class(teacher,class_id)
    if teacher.role!='admin':raise HTTPException(403,'请由管理员维护申报统计口径')
    if not db.get(Classroom,class_id):raise HTTPException(404,'班级不存在')
    row=db.get(PracticeSummary,class_id)
    if row:
        changed=db.execute(update(PracticeSummary).where(PracticeSummary.class_id==class_id,
            PracticeSummary.version==body.version).values(version=body.version+1),execution_options={'synchronize_session':False})
        if not changed.rowcount:raise HTTPException(409,'填报统计已更新，请刷新')
        db.refresh(row)
    else:
        if body.version!=0:raise HTTPException(409,'请刷新统计口径后填写')
        row=PracticeSummary(class_id=class_id);db.add(row)
    row.started_on=body.started_on.isoformat();row.teacher_count=body.teacher_count
    row.material_count=body.material_count;row.material_scope=body.material_scope
    row.source_note=body.source_note;row.reported_by=teacher.id;row.reported_at=now()
    audit(db,teacher,'declare_practice_summary',class_id,material_count=body.material_count,
          source_kind='responsible_person_declaration')
    db.commit()
    return overview(class_id,teacher,db)
