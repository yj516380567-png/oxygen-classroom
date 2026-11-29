"""Scoped telemetry and Codex thread-binding context shared by all classroom agents."""
from contextlib import contextmanager
from contextvars import ContextVar
from .db import SessionLocal
from .models import now
from .agent_models import AgentCall, CodexThreadBinding

context = ContextVar('agent_context', default=None)


@contextmanager
def scope(
    class_id,
    business_id,
    role='coordinator',
    phase='整理任务',
    kb_hits=None,
    *,
    thread_key: str = '',
    thread_title: str = '',
    thread_category: str = '',
    ephemeral_override: bool | None = None,
    resume_latest_only: bool = False,
):
    token = context.set(dict(
        class_id=class_id,
        business_id=business_id,
        role=role,
        phase=phase,
        kb_hits=list(kb_hits or []),
        thread_key=(thread_key or '')[:160],
        thread_title=(thread_title or '')[:180],
        thread_category=(thread_category or '')[:32],
        ephemeral_override=ephemeral_override,
        resume_latest_only=bool(resume_latest_only),
    ))
    try:
        yield
    finally:
        context.reset(token)


def set_kb_hits(kb_hits):
    value = context.get()
    if value is not None:
        value['kb_hits'] = list(kb_hits or [])


def get_thread_binding(scope_key: str) -> dict | None:
    if not scope_key:
        return None
    try:
        with SessionLocal() as db:
            row = db.get(CodexThreadBinding, scope_key[:160])
            if not row:
                return None
            return {
                'scope_key': row.scope_key,
                'class_id': row.class_id,
                'category': row.category,
                'title': row.title,
                'codex_thread_id': row.codex_thread_id,
                'turn_count': int(row.turn_count or 0),
                'rollover_seq': int(row.rollover_seq or 1),
                'model': row.model,
            }
    except Exception:
        return None


def save_thread_binding(
    scope_key: str,
    *,
    class_id: str = '',
    category: str = 'chat',
    title: str = '',
    codex_thread_id: str,
    model: str = '',
    turn_count: int = 1,
    rollover_seq: int = 1,
) -> None:
    if not scope_key or not codex_thread_id:
        return
    try:
        with SessionLocal() as db:
            row = db.get(CodexThreadBinding, scope_key[:160])
            if not row:
                row = CodexThreadBinding(
                    scope_key=scope_key[:160],
                    class_id=(class_id or '')[:64],
                    category=(category or 'chat')[:32],
                    title=(title or '')[:180],
                    codex_thread_id=codex_thread_id[:96],
                    turn_count=max(1, int(turn_count)),
                    rollover_seq=max(1, int(rollover_seq)),
                    model=(model or '')[:100],
                )
                db.add(row)
            else:
                row.codex_thread_id = codex_thread_id[:96]
                row.turn_count = max(1, int(turn_count))
                row.rollover_seq = max(1, int(rollover_seq))
                if title:
                    row.title = title[:180]
                if model:
                    row.model = model[:100]
                row.updated_at = now()
            db.commit()
    except Exception:
        pass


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
