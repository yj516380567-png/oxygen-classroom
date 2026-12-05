"""Receive teacher-authorized local-agent observations via a dedicated DingTalk table."""
from base64 import urlsafe_b64decode, urlsafe_b64encode
import hmac
import json
from pathlib import Path
import time

from fastapi import APIRouter, Depends, HTTPException
from pydantic import Field, ValidationError
from sqlalchemy import JSON, String, UniqueConstraint
from sqlalchemy.orm import Mapped, Session, mapped_column

from . import care, care_media, daily, dingtalk_bridge, table_sync
from .config import settings
from .db import Base, get_db
from .models import Teacher, uid
from .security import audit, current_teacher, require_class, require_editor

router = APIRouter(prefix='/api/care/agent-submissions')
INBOX = Path(__file__).resolve().parents[2] / '.runtime' / 'oxygen-care-inbox.json'


class Submission(Base):
    __tablename__ = 'care_agent_submissions'
    __table_args__ = (UniqueConstraint('class_id', 'remote_id'),)
    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    class_id: Mapped[str] = mapped_column(String(64), index=True)
    teacher_id: Mapped[str] = mapped_column(String(64))
    remote_id: Mapped[str] = mapped_column(String(100))
    data: Mapped[dict] = mapped_column(JSON)
    record_id: Mapped[str | None] = mapped_column(String(64), nullable=True)


class TicketInput(care.Question):
    child_id: str = Field(min_length=1, max_length=64)
    day: str


def binding(class_id):
    if class_id != settings().aitable_class_id or settings().app_mode == 'demo':
        return None
    try:
        bound = json.loads(INBOX.read_text())
        return bound if bound['class_id'] == class_id else None
    except (OSError, ValueError, KeyError):
        return None


def signature(encoded):
    return hmac.digest(settings().session_secret.encode(), b'care-agent-v1\0' + encoded.encode(), 'sha256').hex()


def complete_ticket(ident, teacher_id, body, *, issued_at=None):
    claims = {'id': ident, 'teacher': teacher_id, 'issued': int(time.time() if issued_at is None else issued_at),
              'body': body.model_dump(exclude={'media_ids'})}
    token = urlsafe_b64encode(json.dumps(claims, ensure_ascii=False).encode()).decode()
    return token + '.' + signature(token)


def decode_ticket(ticket, request_id, class_id):
    if not isinstance(ticket, str) or len(ticket) > 16000:
        raise ValueError('无效的照护提交凭证')
    encoded, digest = ticket.split('.', 1)
    if not hmac.compare_digest(digest, signature(encoded)):
        raise ValueError('无效的照护提交凭证')
    claims = json.loads(urlsafe_b64decode(encoded))
    body = TicketInput.model_validate(claims['body'])
    if claims['id'] != request_id or body.class_id != class_id or not 0 <= time.time() - claims['issued'] <= 86400:
        raise ValueError('照护提交凭证不匹配或已过期')
    return claims['teacher'], body


def validate_body(body, db):
    care.method(body.scene)
    daily.check_day(body.day)
    care.validate_question(body)
    care_media.child_for(db, body.class_id, body.child_id)
    if body.media_ids:
        raise HTTPException(422, '此提交入口接收文字观察')


@router.post('/ticket')
def ticket(body: TicketInput, teacher=Depends(current_teacher), db: Session = Depends(get_db)):
    require_class(teacher, body.class_id)
    require_editor(teacher)
    validate_body(body, db)
    target = binding(body.class_id)
    if target is None:
        raise HTTPException(409, '米芽班照护收件表尚未配置')
    ident = uid()
    return {
        'base_id': target['base_id'], 'table_id': target['table_id'],
        'cells': {target['fields']['request']: ident,
                  target['fields']['ticket']: complete_ticket(ident, teacher.id, body)},
    }


def inbox_rows(db, target):
    config = settings()
    actor = db.get(Teacher, config.aitable_teacher_id)
    if not actor or not actor.active or actor.role != 'admin' or target['class_id'] not in actor.class_ids:
        raise dingtalk_bridge.BridgeError('缺少班级同步授权')
    profile = dingtalk_bridge.inspect_identity(actor)['profile']
    remote = ['--base-id', target['base_id'], '--table-id', target['table_id']]
    fields = target['fields']
    payload = dingtalk_bridge.run_dws(
        actor.id, ['aitable', '+record-query', *remote, '--field-ids', ','.join(fields.values()),
                   '--all'], profile=profile, timeout=35,
    )
    return actor, profile, remote, table_sync.records(payload)


def accept_row(db, class_id, fields, row):
    cells = row['cells']
    ident = cells.get(fields['request'])
    if not isinstance(ident, str) or not ident or len(ident) > 64:
        return None
    current = db.get(Submission, ident)
    if current:
        return current if current.class_id == class_id and current.remote_id == row['recordId'] else None
    try:
        teacher_id, data = decode_ticket(cells.get(fields['ticket']), ident, class_id)
        teacher = db.get(Teacher, teacher_id)
        if not teacher or not teacher.active:
            return None
        require_class(teacher, class_id)
        require_editor(teacher)
        validate_body(data, db)
    except (HTTPException, KeyError, TypeError, ValueError, ValidationError):
        return None
    daily.lock_class(db, class_id)
    existing = db.get(Submission, ident)
    if existing:
        return existing if existing.class_id == class_id and existing.remote_id == row['recordId'] else None
    if db.query(Submission).filter_by(class_id=class_id, remote_id=row['recordId']).first():
        return None
    accepted = Submission(id=ident, class_id=class_id, teacher_id=teacher_id, remote_id=row['recordId'],
                          data=data.model_dump())
    db.add(accepted)
    db.commit()
    return accepted


@router.post('/pull')
def pull(class_id: str, teacher=Depends(current_teacher), db: Session = Depends(get_db)):
    require_class(teacher, class_id)
    if teacher.role != 'admin':
        raise HTTPException(403, '请由班级管理员读取钉钉收件表')
    target = binding(class_id)
    if target is None:
        raise HTTPException(409, '收件表尚未配置')
    fields = target['fields']
    try:
        actor, profile, remote, rows = inbox_rows(db, target)
        pending = []
        for row in rows:
            accepted = accept_row(db, class_id, fields, row)
            desired = {fields['state']: '已归档' if accepted and accepted.record_id else '待教师确认' if accepted else '未受理',
                       fields['note']: '' if accepted else '凭证无法核验、过期或重复',
                       fields['record']: (accepted.record_id or '') if accepted else ''}
            if any((row['cells'].get(key) or '') != value for key, value in desired.items()):
                pending.append({'recordId': row['recordId'], 'cells': desired})
        if pending:
            try:
                dingtalk_bridge.run_dws(
                    actor.id, ['aitable', '+record-update', *remote, '--records',
                               json.dumps(pending, ensure_ascii=False), '--yes'], profile=profile, timeout=60,
                )
            except dingtalk_bridge.BridgeError:
                # A committed write can lose its response. Verify by reading the same rows.
                pass
            try:
                _, _, _, confirmed = inbox_rows(db, target)
            except dingtalk_bridge.BridgeError:
                return {'receipt': 'pending'}
            remote_cells = {row['recordId']: row['cells'] for row in confirmed}
            if any(any((remote_cells.get(row['recordId'], {}).get(key) or '') != value
                       for key, value in row['cells'].items()) for row in pending):
                return {'receipt': 'pending'}
    except dingtalk_bridge.BridgeError as error:
        raise HTTPException(503, str(error)) from None
    return {'receipt': 'verified'}


@router.get('')
def list_submissions(class_id: str, teacher=Depends(current_teacher), db: Session = Depends(get_db)):
    require_class(teacher, class_id)
    require_editor(teacher)
    target = binding(class_id)
    rows = db.query(Submission).filter_by(class_id=class_id, record_id=None)
    if teacher.role != 'admin':
        rows = rows.filter_by(teacher_id=teacher.id)
    return {'url': target.get('url') if target else None, 'admin': teacher.role == 'admin',
            'items': [{'id': row.id, 'scene': row.data['scene'], 'question': row.data['question'], 'day': row.data['day']}
                      for row in rows.limit(100)]}


@router.post('/{ident}/confirm')
def confirm(ident: str, class_id: str, teacher=Depends(current_teacher), db: Session = Depends(get_db)):
    require_class(teacher, class_id)
    require_editor(teacher)
    daily.lock_class(db, class_id)
    item = db.get(Submission, ident)
    if not item or item.class_id != class_id or (teacher.role != 'admin' and teacher.id != item.teacher_id):
        raise HTTPException(404, '找不到待确认的照护提交')
    if not item.record_id:
        body = care.Create.model_validate({**item.data, 'sync': False, 'request_key': f'agent:{ident}'})
        row = care.CareRecord(id=uid(), class_id=class_id, teacher_id=teacher.id, request_key=body.request_key)
        db.add(row)
        care.apply_record(db, row, body, teacher)
        item.record_id = row.id
        audit(db, teacher, 'care_agent_submission_confirmed', row.id)
        db.commit()
    return {'record_id': item.record_id}
