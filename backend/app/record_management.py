"""Versioned bulk actions use the same mutations as individual record management."""
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from . import batches, daily, daily_routes, office, routes
from .db import get_db
from .security import current_teacher, require_class, require_editor

router = APIRouter(prefix='/api/record-management')


class Entry(BaseModel):
    id: str
    version: int = Field(ge=1)
    kind: Literal['observation', 'task', 'batch', 'archive-batch', 'daily']


class Request(BaseModel):
    class_id: str
    entries: list[Entry] = Field(min_length=1, max_length=100)
    day: str | None = None


@router.post('/remove')
def remove(body: Request, teacher=Depends(current_teacher), db: Session=Depends(get_db)):
    require_editor(teacher)
    require_class(teacher, body.class_id)
    types = {entry.kind for entry in body.entries}
    task_types = {'task','batch','archive-batch'}
    if types not in ({'daily'}, {'observation'}) and not types.issubset(task_types):
        raise HTTPException(422, '请在同一个列表内选择要处理的记录')
    if len({entry.id for entry in body.entries}) != len(body.entries):
        raise HTTPException(422, '选中的记录有重复')
    day = daily.check_day(body.day) if types == {'daily'} else None
    observations = []
    removed_batches = []
    for entry in sorted(body.entries, key=lambda item: item.id):
        if entry.kind == 'observation':
            row = routes.get_observation(db, teacher, entry.id)
            if row.class_id != body.class_id:
                raise HTTPException(403, '所选观察不属于当前班级')
            routes.remove_observation(db, teacher, row, entry.version)
            observations.append(row)
        elif entry.kind == 'daily':
            child = daily_routes.get_child(db, teacher, entry.id)
            if child.class_id != body.class_id:
                raise HTTPException(403, '所选实录不属于当前班级')
            daily_routes.reset_daily_record(db, teacher, child, day, entry.version)
        elif entry.kind == 'task':
            row = office.own_task(db, teacher, entry.id)
            if row.class_id != body.class_id:
                raise HTTPException(403, '所选任务不属于当前班级')
            office.remove_task(db, teacher, row, entry.version)
        else:
            row = batches.get_batch(db, teacher, entry.id)
            if row.class_id != body.class_id:
                raise HTTPException(403, '所选批次不属于当前班级')
            hide = entry.kind == 'archive-batch'
            observations.extend(batches.remove_batch_task(db, teacher, row, entry.version, hide=hide))
            if not hide:
                removed_batches.append(row)
    db.commit()
    for row in removed_batches:
        batches.purge_batch(db,row)
    for row in observations:
        routes.purge_observation(db,row)
    return {'count': len(body.entries)}
