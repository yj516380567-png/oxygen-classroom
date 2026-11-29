"""Scoped telemetry shared by observations, daily logs and new office skills."""
from contextlib import contextmanager
from contextvars import ContextVar
from .db import SessionLocal
from .models import now
from .agent_models import AgentCall

context = ContextVar('agent_context', default=None)


@contextmanager
def scope(class_id, business_id, role='coordinator', phase='整理任务', kb_hits=None):
    token = context.set(dict(
        class_id=class_id,
        business_id=business_id,
        role=role,
        phase=phase,
        kb_hits=list(kb_hits or []),
    ))
    try:
        yield
    finally:
        context.reset(token)


def set_kb_hits(kb_hits):
    value = context.get()
    if value is not None:
        value['kb_hits'] = list(kb_hits or [])


def begin():
    value = context.get()
    if not value:
        return None
    with SessionLocal() as db:
        row = AgentCall(
            class_id=value['class_id'],
            business_id=value['business_id'],
            role=value['role'],
            phase=value['phase'],
            kb_hits=value.get('kb_hits') or [],
        )
        db.add(row); db.commit()
        return row.id


def update(identifier, status, **values):
    if not identifier:
        return
    with SessionLocal() as db:
        row = db.get(AgentCall, identifier)
        if row:
            row.status = status
            row.updated_at = now()
            for key, value in values.items():
                setattr(row, key, value)
            db.commit()


def milestone(db, batch, role, phase, status='succeeded'):
    """Commit a handoff in the same transaction as its checked output."""
    row = AgentCall(class_id=batch.class_id, business_id=batch.id, role=role,
                    phase=phase, status=status, provider='workflow')
    db.add(row)
    return row
