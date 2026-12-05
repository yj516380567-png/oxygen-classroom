"""Publish reviewed, redacted snapshots to one explicitly bound school AI Table."""
from collections import Counter
from datetime import timedelta, timezone
from functools import lru_cache
from pathlib import Path
from tempfile import TemporaryDirectory
import json
import re
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy import Boolean, DateTime, String, and_, case, or_, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Mapped, Session, mapped_column

from . import care, care_media, daily, demo_sync_rehearsal, dingtalk_sync_data
from .config import original_media_allowed, settings
from .db import Base, SessionLocal, get_db
from .dingtalk_bridge import BridgeError, dictionaries, inspect_identity, run_dws
from .models import Child, Observation, SupportAction, Teacher, now
from .security import audit, current_teacher, redact, require_class, require_editor

router = APIRouter(prefix='/api/table-sync')
SHANGHAI = ZoneInfo('Asia/Shanghai')
FIELDS = {
    'observation': ('key','revision','state','child','day','title','context','notice','recognize','respond','clues'),
    'action': ('key','revision','state','child','day','title','observation','suggestion','question','response','completed'),
}


class SyncEntry(Base):
    __tablename__ = 'compass_table_sync'
    kind: Mapped[str] = mapped_column(String(20), primary_key=True)
    identifier: Mapped[str] = mapped_column(String(64), primary_key=True)
    class_id: Mapped[str] = mapped_column(String(64), index=True)
    scope_owner: Mapped[str | None] = mapped_column(String(64), nullable=True)
    status: Mapped[str] = mapped_column(String(20), default='pending', index=True)
    revision: Mapped[int] = mapped_column(default=1)
    withdrawn: Mapped[bool] = mapped_column(Boolean, default=False)
    uncertain_revision: Mapped[int | None]
    allow_retry: Mapped[bool] = mapped_column(default=False)
    updated_at: Mapped[object] = mapped_column(DateTime(timezone=True), default=now)
    error: Mapped[str] = mapped_column(default='')


def _iso(value):
    return value.replace(tzinfo=value.tzinfo or timezone.utc).isoformat() if value else None


def target_class(class_id):
    if demo_sync_rehearsal.is_active(class_id):
        return True
    config = settings()
    return (config.app_mode != 'demo' and class_id != 'demo-class'
            and bool(config.aitable_class_id) and class_id == config.aitable_class_id)


@lru_cache(maxsize=4)
def read_targets(raw):
    value = json.loads(raw)
    if not isinstance(value, dict) or set(value) != set(FIELDS):
        raise ValueError('需要配置观察档案和支持回访两张表')
    for kind,target in value.items():
        if not isinstance(target, dict):
            raise ValueError('表格字段映射不完整')
        table_id, fields = target.get('table_id'), target.get('fields')
        if not isinstance(table_id, str) or not table_id.strip() or not isinstance(fields, dict) or set(fields) != set(FIELDS[kind]):
            raise ValueError('表格字段映射不完整')
        ids = list(fields.values())
        if not all(isinstance(key, str) and key.strip() for key in ids) or len(set(ids)) != len(ids):
            raise ValueError('字段 ID 重复或为空')
    if value['observation']['table_id'] == value['action']['table_id']:
        raise ValueError('观察与回访需绑定独立数据表')
    return value


def targets():
    return read_targets(settings().aitable_tables)


def observation_targets(class_id):
    if demo_sync_rehearsal.is_active(class_id):
        return demo_sync_rehearsal.simulated_observation_targets()
    return targets()


def observation_table_url(class_id, kind='observation'):
    try:
        target = observation_targets(class_id).get(kind) or {}
        return target.get('table_url') or target.get('url') or ''
    except (ValueError, TypeError, KeyError):
        return ''


def setup_state(class_id):
    if demo_sync_rehearsal.is_active(class_id):
        return 'ready'
    config = settings()
    if config.app_mode == 'demo' or class_id == 'demo-class':
        return 'demo'
    if not target_class(class_id) or not config.aitable_base_id or not config.aitable_teacher_id:
        return 'unbound'
    try:
        targets()
    except (ValueError, TypeError, KeyError):
        return 'invalid'
    return 'ready' if config.aitable_sync_enabled else 'paused'


@lru_cache(maxsize=4)
def care_target(raw):
    value=json.loads(raw)
    if not isinstance(value,dict):
        raise ValueError('照护表字段映射不完整')
    fields=value.get('fields')
    if not isinstance(value.get('table_id'),str) or not value['table_id'].strip():
        raise ValueError('照护数据表 ID 为空')
    if not isinstance(fields,dict) or not set(care.SYNC_FIELDS)<=set(fields)<=set(care.SYNC_FIELDS+care.SYNC_EXTENSIONS):
        raise ValueError('照护表字段映射不完整')
    ids=list(fields.values())
    if not all(isinstance(field,str) and field.strip() for field in ids) or len(set(ids))!=len(ids):
        raise ValueError('照护表字段 ID 重复或为空')
    return value


def care_bindings():
    config=settings()
    if config.app_mode=='demo':
        return {}
    raw=json.loads(config.care_aitable_bindings)
    if not isinstance(raw,dict):
        raise ValueError('班级照护绑定需为对象')
    bindings={}
    if config.care_aitable_class_id and config.care_aitable_base_id and config.care_aitable_teacher_id:
        bindings[config.care_aitable_class_id]={
            **care_target(config.care_aitable_table),'base_id':config.care_aitable_base_id,
            'teacher_id':config.care_aitable_teacher_id,'enabled':config.care_aitable_enabled}
    for class_id,target in raw.items():
        if (not isinstance(target,dict) or not target.get('base_id') or not target.get('teacher_id')
                or not isinstance(target.get('enabled'),bool)):
            raise ValueError('班级照护绑定不完整')
        bindings[class_id]=care_target(json.dumps(target))
    used=set()
    for class_id,target in bindings.items():
        if class_id=='demo-class' or target['base_id'] in used:
            raise ValueError('不同班级应使用独立的钉钉空间')
        used.add(target['base_id'])
        if (target['base_id']==config.aitable_base_id and config.aitable_class_id
                and (config.aitable_class_id!=class_id or any(
                    t['table_id']==target['table_id'] for t in targets().values()))):
            raise ValueError('照护表与观察、回访的绑定范围冲突')
    return bindings


def care_binding(class_id):
    if demo_sync_rehearsal.is_active(class_id):
        return demo_sync_rehearsal.simulated_care_binding()
    try:
        return care_bindings().get(class_id)
    except (ValueError,TypeError,KeyError):
        return None


def care_setup_state(class_id):
    if demo_sync_rehearsal.is_active(class_id):
        return 'ready'
    if settings().app_mode=='demo' or class_id=='demo-class':
        return 'demo'
    try:
        bound=care_bindings().get(class_id)
    except (ValueError,TypeError,KeyError):
        return 'invalid'
    if not bound:
        return 'unbound'
    return 'ready' if bound['enabled'] else 'paused'


def observation_state(db, row, *, entry=None, setup=None):
    setup = setup or setup_state(row.class_id)
    if setup != 'ready':
        return setup
    if entry is None:
        entry = db.get(SyncEntry, ('observation', row.id))
    return entry.status if entry else 'not_queued'


def observation_sync_detail(db, row, teacher=None, *, entry=None, setup=None, child=None):
    setup = setup or setup_state(row.class_id)
    simulated = demo_sync_rehearsal.is_active(row.class_id)
    is_admin = bool(teacher and teacher.role == 'admin')
    key = f'observation:{row.id}'
    table_url = observation_table_url(row.class_id, 'observation') if setup in {'ready', 'paused'} else ''
    if row.stage != 'confirmed':
        return {
            'saved_local': True, 'stage': row.stage, 'status': 'draft_stage', 'setup': setup,
            'simulated': simulated, 'in_table': 'no', 'key': key, 'revision': None,
            'uncertain_revision': None, 'updated_at': None, 'error': '',
            'allow_retry': False, 'table_url': table_url,
            'next_action': 'review_first', 'can_trigger': True,
        }
    child = child or db.get(Child, row.child_id)
    if not child or not child.consent or child.withdrawn_at:
        return {
            'saved_local': True, 'stage': row.stage, 'status': 'consent_required', 'setup': setup,
            'simulated': simulated, 'in_table': 'no', 'key': key, 'revision': None,
            'uncertain_revision': None, 'updated_at': None,
            'error': '该幼儿采集授权未生效或已撤回，不会写入钉钉表',
            'allow_retry': False, 'table_url': '',
            'next_action': 'none', 'can_trigger': False,
        }
    if entry is None:
        entry = db.get(SyncEntry, ('observation', row.id))
    if setup != 'ready':
        in_table = 'no'
        if entry and entry.status == 'synced':
            in_table = 'yes'
        elif entry and entry.status == 'unknown':
            in_table = 'uncertain'
        next_action = 'enable_demo_rehearsal' if (setup == 'demo' and is_admin) else ('open_sync_panel' if is_admin and setup != 'demo' else 'none')
        return {
            'saved_local': True, 'stage': row.stage, 'status': setup, 'setup': setup,
            'simulated': simulated, 'in_table': in_table, 'key': key,
            'revision': entry.revision if entry else None,
            'uncertain_revision': entry.uncertain_revision if entry else None,
            'updated_at': _iso(entry.updated_at) if entry else None,
            'error': entry.error if entry else '',
            'allow_retry': bool(entry and entry.allow_retry), 'table_url': table_url,
            'next_action': next_action, 'can_trigger': is_admin,
        }
    status = entry.status if entry else 'not_queued'
    if status == 'not_queued':
        in_table, next_action, can_trigger = 'no', 'queue', is_admin
    elif status in {'pending', 'sending', 'check'}:
        in_table, next_action, can_trigger = 'pending', ('run_demo_sync' if simulated else 'refresh'), True
    elif status == 'unknown':
        in_table = 'uncertain'
        next_action = 'retry_after_check' if (entry and entry.allow_retry) else 'check'
        can_trigger = is_admin
    elif status == 'failed':
        in_table, next_action, can_trigger = 'no', 'retry', is_admin
    else:
        in_table, next_action, can_trigger = 'yes', ('open_table' if table_url else 'none'), True
    return {
        'saved_local': True, 'stage': row.stage, 'status': status, 'setup': setup,
        'simulated': simulated, 'in_table': in_table, 'key': key,
        'revision': entry.revision if entry else None,
        'uncertain_revision': entry.uncertain_revision if entry else None,
        'updated_at': _iso(entry.updated_at) if entry else None,
        'error': entry.error if entry else '',
        'allow_retry': bool(entry and entry.allow_retry), 'table_url': table_url,
        'next_action': next_action, 'can_trigger': can_trigger,
    }


def care_sync_detail(db, row, teacher=None, *, entry=None, setup=None):
    setup = setup or care_setup_state(row.class_id)
    simulated = demo_sync_rehearsal.is_active(row.class_id)
    is_admin = bool(teacher and teacher.role == 'admin')
    editable = bool(teacher and (teacher.role == 'admin' or (teacher.role in {'teacher', 'reviewer'} and row.teacher_id == teacher.id)))
    if entry is None:
        entry = db.get(SyncEntry, ('care', row.id))
    key = f'care:{row.id}'
    table_url = (care_binding(row.class_id) or {}).get('table_url', '')
    sync_state = entry.status if entry else 'not_requested'
    if entry and not row.wants_sync and entry.status == 'synced':
        sync_state = 'withdrawn'
    elif entry and setup != 'ready':
        sync_state = setup

    if setup == 'demo':
        return {
            'saved_local': True, 'status': 'demo', 'setup': setup, 'simulated': False,
            'in_table': 'no', 'key': key, 'revision': None, 'uncertain_revision': None,
            'updated_at': None, 'error': '', 'allow_retry': False, 'table_url': '',
            'next_action': 'enable_demo_rehearsal' if is_admin else 'none', 'can_trigger': is_admin,
        }
    if setup != 'ready':
        in_table = 'withdrawn' if sync_state == 'withdrawn' else ('uncertain' if entry and entry.status == 'unknown' else ('yes' if entry and entry.status == 'synced' else 'no'))
        return {
            'saved_local': True, 'status': sync_state, 'setup': setup, 'simulated': simulated,
            'in_table': in_table, 'key': key,
            'revision': entry.revision if entry else None,
            'uncertain_revision': entry.uncertain_revision if entry else None,
            'updated_at': _iso(entry.updated_at) if entry else None,
            'error': entry.error if entry else '',
            'allow_retry': bool(entry and entry.allow_retry), 'table_url': table_url,
            'next_action': 'open_sync_panel' if is_admin else 'none', 'can_trigger': is_admin,
        }
    if sync_state in {'not_requested', 'withdrawn'}:
        in_table = 'withdrawn' if sync_state == 'withdrawn' else 'no'
        next_action, can_trigger = 'queue', editable
    elif sync_state in {'pending', 'sending', 'check'}:
        in_table, next_action, can_trigger = 'pending', ('run_demo_sync' if simulated else 'refresh'), True
    elif sync_state == 'unknown':
        in_table = 'uncertain'
        next_action = 'retry_after_check' if (entry and entry.allow_retry) else 'check'
        can_trigger = is_admin
    elif sync_state == 'failed':
        in_table, next_action, can_trigger = 'no', 'retry', is_admin
    else:
        in_table, next_action, can_trigger = 'yes', ('open_table' if table_url else 'none'), True
    return {
        'saved_local': True, 'status': sync_state, 'setup': setup, 'simulated': simulated,
        'in_table': in_table, 'key': key,
        'revision': entry.revision if entry else None,
        'uncertain_revision': entry.uncertain_revision if entry else None,
        'updated_at': _iso(entry.updated_at) if entry else None,
        'error': entry.error if entry else '',
        'allow_retry': bool(entry and entry.allow_retry), 'table_url': table_url,
        'next_action': next_action, 'can_trigger': can_trigger,
    }


def unscheduled_observations(db, class_id):
    queued = select(SyncEntry.identifier).where(
        SyncEntry.kind == 'observation', SyncEntry.identifier == Observation.id
    ).exists()
    return db.query(Observation).join(Child, Child.id == Observation.child_id).filter(
        Observation.class_id == class_id, Observation.stage == 'confirmed', Observation.deleted_at.is_(None),
        Child.class_id == class_id, Child.consent.is_(True), Child.withdrawn_at.is_(None), ~queued,
    )


def unscheduled_care_records(db, class_id):
    queued_active = select(SyncEntry.identifier).where(
        SyncEntry.kind == 'care',
        SyncEntry.identifier == care.CareRecord.id,
        SyncEntry.withdrawn.is_(False),
    ).exists()
    return (
        db.query(care.CareRecord)
        .outerjoin(care.CareDetail, care.CareDetail.record_id == care.CareRecord.id)
        .outerjoin(Child, Child.id == care.CareDetail.child_id)
        .filter(
            care.CareRecord.class_id == class_id,
            care.CareRecord.deleted_at.is_(None),
            or_(care.CareDetail.child_id.is_(None), and_(Child.consent.is_(True), Child.withdrawn_at.is_(None))),
            ~queued_active,
        )
    )


def enqueue(db, kind, row, *, withdrawn=False, class_id=None, owner_id=None):
    class_id = class_id or row.class_id
    current = db.get(SyncEntry, (kind, row.id))
    if kind in dingtalk_sync_data.SCHEMA:
        if not dingtalk_sync_data.target_for(class_id, kind, owner_id):
            return
    elif kind == 'care':
        if not care_binding(class_id) and not current:
            return
    elif not target_class(class_id):
        return
    if current and (current.scope_owner != owner_id or (withdrawn and current.withdrawn)):
        return
    if current:
        db.execute(update(SyncEntry).where(SyncEntry.kind == kind, SyncEntry.identifier == row.id).values(
            revision=SyncEntry.revision + 1, withdrawn=withdrawn,
            status=case((SyncEntry.status.in_(('sending', 'check', 'unknown')), SyncEntry.status), else_='pending'),
            updated_at=now(), error=''))
    elif not withdrawn:
        db.add(SyncEntry(kind=kind, identifier=row.id, class_id=class_id, scope_owner=owner_id))


def enqueue_chat(db, thread, messages=(), *, withdrawn=False):
    queue_records(db, 'chat', 'chat_message', thread, messages, thread.teacher_id, withdrawn)


def enqueue_discussion(db, session, turns=(), *, withdrawn=False):
    queue_records(db, 'discussion', 'discussion_turn', session, turns,
                  dingtalk_sync_data.owner_for_discussion(session), withdrawn)


def queue_records(db, parent_kind, child_kind, parent, children, owner, withdrawn):
    if dingtalk_sync_data.target_for(parent.class_id, parent_kind, owner):
        enqueue(db, parent_kind, parent, owner_id=owner, withdrawn=withdrawn)
    if dingtalk_sync_data.target_for(parent.class_id, child_kind, owner):
        for child in children:
            enqueue(db, child_kind, child, class_id=parent.class_id, owner_id=owner, withdrawn=withdrawn)


def withdraw_observation(db,row):
    enqueue(db,'observation',row,withdrawn=True)
    if target_class(row.class_id):
        for action in db.query(SupportAction).filter_by(observation_id=row.id):
            enqueue(db,'action',action,withdrawn=True)


def day(value):
    return (value.replace(tzinfo=value.tzinfo or timezone.utc).astimezone(SHANGHAI).date().isoformat() if value else '')


def safe_text(value,db,class_id):
    from .identity import mentions
    value=str(value or '')
    for match, _ in reversed(mentions(db,class_id,value)):
        value=value[:match.start()]+'幼儿'+value[match.end():]
    value=redact(value,db)
    return re.sub(r'https?://[^\s，。]+','[链接已隐去]',value)[:12000]


def payload(db, entry):
    if entry.kind in dingtalk_sync_data.SCHEMA:
        return dingtalk_sync_data.snapshot(db, entry)
    fields = dict.fromkeys(care.SYNC_FIELDS+care.SYNC_EXTENSIONS[:-1] if entry.kind=='care' else FIELDS[entry.kind],'')
    fields.update(key=f'{entry.kind}:{entry.identifier}',revision=str(entry.revision),state='已撤回')
    if entry.withdrawn:
        return fields
    if entry.kind=='care':
        row=db.get(care.CareRecord,entry.identifier)
        if row and row.class_id==entry.class_id and row.wants_sync and not row.deleted_at:
            detail=db.get(care.CareDetail,row.id)
            child=db.get(Child,detail.child_id) if detail and detail.child_id else None
            if detail and detail.child_id and (not child or not child.consent or child.withdrawn_at):
                return fields
            fields['state']='已记录' if row.reaction else '待补幼儿回应'
            originals=original_media_allowed(entry.class_id)
            for name in set(care.SYNC_FIELDS)-{'key','revision','state'}:
                value=getattr(row,name)
                fields[name]=value if originals else safe_text(value,db,entry.class_id)
            if detail:
                for name in ('interpretation','action','phrase'):
                    value=getattr(detail,name)
                    fields[name]=value if originals else safe_text(value,db,entry.class_id)
                if child:
                    fields['child']=child.code
        return fields
    row = db.get(Observation if entry.kind=='observation' else SupportAction,entry.identifier)
    observation = row if entry.kind=='observation' else db.get(Observation,row.observation_id) if row else None
    child = db.get(Child,observation.child_id) if observation else None
    if (not row or not observation or observation.deleted_at or observation.stage!='confirmed'
        or not child or child.withdrawn_at or not child.consent or not target_class(observation.class_id)):
        return fields
    if entry.kind=='observation':
        story = observation.analysis.get('story') or {}
        fields.update(state='已确认',child=child.code,day=day(observation.observed_at),
            title=observation.title,context=observation.activity,notice=story.get('notice',''),
            recognize=story.get('recognize',''),respond=story.get('respond',''),
            clues='、'.join(dict.fromkeys(item['clue'] for item in observation.analysis.get('interpretations',[]) if item.get('clue'))))
    else:
        fields.update(state={'completed':'已回访','planned':'待回访','cancelled':'已取消'}.get(row.status,'待回访'),
            child=child.code,day=day(row.due_at),title=row.title,observation=f'observation:{observation.id}',
            suggestion=row.suggestion,question=row.question,response=row.response,completed=day(row.completed_at))
    return {name:safe_text(value,db,entry.class_id) if name not in {'key','revision','observation'} else value
            for name,value in fields.items()}


def verified(data):
    return (isinstance(data,dict) and not data.get('error') and data.get('success') is not False
            and data.get('ok') is not False and data.get('outcome') not in
            {'error','failure','partial_failure','partial_success','confirmation_required'})


def records(data, *, bounded=False):
    if not verified(data):
        raise BridgeError('钉钉查询失败')
    results = [value['records'] for value in dictionaries(data) if isinstance(value.get('records'),list)]
    if len(results)!=1 or (not bounded and any(value.get('hasMore') or value.get('nextCursor') for value in dictionaries(data))):
        raise BridgeError('钉钉查询未返回完整对账结果')
    return results[0]


def verify_class_scope(db, admin, profile, base_id, class_id, *, owner=None, dws=None):
    caller = dws or run_dws
    authorized = {owner.ding_user_id} if owner else {
        teacher.ding_user_id for teacher in db.query(Teacher).filter_by(active=True)
        if teacher.ding_user_id and class_id in teacher.class_ids
    }
    share=caller(admin.id,['drive','permission','get-setting','--node',base_id],profile=profile,timeout=12)
    acl=caller(admin.id,['drive','permission','list','--node',base_id,'--limit','50'],profile=profile,timeout=12)
    permissions=acl.get('permissions')
    if (not verified(share) or not verified(acl)
            or share.get('shareScope',{}).get('visibility')!='PRIVATE'
            or acl.get('hasMore') or acl.get('nextCursor') or acl.get('truncated') or not permissions
            or any(item.get('type')!='USER' or item.get('id') not in authorized or item.get('outer') for item in permissions)):
        raise BridgeError('个人对话表必须仅向本人开放' if owner else '请核对钉钉空间的班级访问范围')


def verify_fields(admin, base_args, profile, field_ids, attachment=None, *, dws=None):
    caller = dws or run_dws
    value=caller(admin.id,['aitable','field','get',*base_args],profile=profile)
    if not verified(value):
        raise BridgeError('目标表字段无法核对')
    known={item.get('fieldId',item.get('id')):item.get('type') for item in dictionaries(value)}
    if any(str(known.get(field,'')).lower()!='text' for field in field_ids):
        raise BridgeError('请核对已绑定的文本字段')
    if attachment and str(known.get(attachment,'')).lower()!='attachment':
        raise BridgeError('请核对照护附件字段')


def query_row(admin, args, profile, key_field, key, read_fields, *, dws=None):
    caller = dws or run_dws
    filter_value={'operator':'and','operands':[{'operator':'eq','operands':[key_field,key]}]}
    result=caller(admin.id,['aitable','+record-query',*args,'--filters',json.dumps(filter_value),
                             '--field-ids',','.join(dict.fromkeys([key_field,*read_fields])),
                             '--limit','3'],profile=profile)
    found=records(result)
    if len(found)>1:
        raise BridgeError('目标表存在重复业务编号')
    if not found:
        return None
    if not isinstance(found[0].get('cells'),dict):
        raise BridgeError('表格回读内容格式无法核实')
    return found[0]


def attachment_names(record, field):
    value=record['cells'].get(field) if record else None
    if not value:
        return set()
    if isinstance(value,dict):
        value=value.get('value')
    if not isinstance(value,list):
        raise BridgeError('附件回读结构需要核对')
    names={item.get('fileName') or item.get('name') for item in value if isinstance(item,dict)}
    if len(names)!=len(value) or not all(names):
        raise BridgeError('附件回读缺少有效文件名称')
    return names


def sync_attachments(admin, args, profile, record, field, desired, *, dws=None):
    caller = dws or run_dws
    ident=record.get('recordId')
    if not ident:
        raise BridgeError('附件尚不能取得对应的真实行编号')
    if not desired:
        result=caller(admin.id,['aitable','+attachment-remove',*args,'--record-id',ident,
            '--field-id',field,'--clear-all','--yes'],profile=profile,timeout=120)
    else:
        from .media import Storage
        storage=Storage()
        with TemporaryDirectory(prefix='care-table-copy-') as folder:
            files=[]
            for filename,key in desired.items():
                path=Path(folder)/filename
                path.write_bytes(storage.read(key))
                files.append(str(path))
            more=['--additional-files',','.join(files[1:])] if len(files)>1 else []
            result=caller(admin.id,['aitable','+attachment-put',*args,'--record-id',ident,
                '--field-id',field,'--mode','replace','--file',files[0],*more,'--yes'],
                profile=profile,timeout=180)
    if not verified(result):
        raise BridgeError('钉钉附件更新尚待核对')


def process_next():
    config=settings()
    bindings={}
    if config.aitable_class_id and setup_state(config.aitable_class_id)=='ready':
        bindings[config.aitable_class_id]=list(FIELDS)
    try:
        for class_id,binding in care_bindings().items():
            if binding['enabled']:
                bindings.setdefault(class_id,[]).append('care')
    except (ValueError,TypeError,KeyError):
        pass
    if demo_sync_rehearsal.auto_process_enabled(demo_sync_rehearsal.DEMO_CLASS_ID):
        bindings[demo_sync_rehearsal.DEMO_CLASS_ID] = [*FIELDS, 'care']
    extra = dingtalk_sync_data.bindings()
    if extra:
        with SessionLocal() as db:
            for class_id, kind, owner in db.query(
                SyncEntry.class_id, SyncEntry.kind, SyncEntry.scope_owner,
            ).filter(SyncEntry.kind.in_(dingtalk_sync_data.SCHEMA)).distinct():
                if dingtalk_sync_data.target_for(class_id, kind, owner):
                    bindings.setdefault(class_id, []).append(kind)
    return any(process_class(class_id,kinds) for class_id,kinds in bindings.items())


def process_class(class_id, kinds, *, target_key=None, simulated_outcome=None):
    config=settings()
    simulated = demo_sync_rehearsal.is_active(class_id)
    active_outcome = simulated_outcome or (demo_sync_rehearsal.read_state(class_id)['next_outcome'] if simulated else 'success')
    dws_caller = (
        (lambda admin_id, args, **kw: demo_sync_rehearsal.run_simulated_dws(admin_id, args, outcome=active_outcome, **kw))
        if simulated else run_dws
    )
    # The class row provides a shared writer lease for all enabled queues in that class.
    with SessionLocal() as db:
        daily.lock_class(db,class_id)
        queue=db.query(SyncEntry).filter(SyncEntry.class_id==class_id,SyncEntry.kind.in_(kinds))
        available = [item for item in queue.with_entities(SyncEntry.kind, SyncEntry.scope_owner).distinct()
                     if item.kind not in dingtalk_sync_data.SCHEMA
                     or dingtalk_sync_data.target_for(class_id, item.kind, item.scope_owner)]
        if not available:
            return False
        queue = queue.filter(or_(*(and_(SyncEntry.kind == kind, SyncEntry.scope_owner == owner)
                                   for kind, owner in available)))
        active=queue.filter_by(status='sending').first()
        if active:
            if active.updated_at.replace(tzinfo=active.updated_at.tzinfo or timezone.utc)>now()-timedelta(minutes=5):
                return False
            active.status='check'
            active.error='上次同步中断，正在核对表格'
        candidates = queue.filter(SyncEntry.status.in_(['pending','check']))
        if target_key:
            candidates = candidates.filter(SyncEntry.kind == target_key[0], SyncEntry.identifier == target_key[1])
        row=candidates.order_by(SyncEntry.updated_at).first()
        if not row:
            return False
        checking=row.status=='check'
        key=(row.kind,row.identifier)
        revision=row.revision
        values=payload(db,row)
        desired = {}
        if row.kind=='care' and values['state']!='已撤回':
            desired=care_media.sync_files(db,row.identifier,original_media_allowed(class_id))
        if not checking:
            row.uncertain_revision=revision
        row.status='sending';row.updated_at=now()
        expected=row.uncertain_revision
        db.commit()
        status='failed'; error='钉钉表配置或账号需要核对'
        attempted=False
        allow_retry=False
        try:
            is_care = row.kind == 'care'
            extended = row.kind in dingtalk_sync_data.SCHEMA
            owner_id = row.scope_owner
            if extended:
                target = dingtalk_sync_data.target_for(class_id, row.kind, owner_id)
            elif is_care:
                target = care_binding(class_id)
            else:
                target = observation_targets(class_id)[row.kind]
            if not target:
                raise BridgeError('钉钉同步绑定已停用')
            admin = db.get(Teacher, target.get('teacher_id', config.aitable_teacher_id))
            if (not admin or not admin.active
                    or (not owner_id and (class_id not in admin.class_ids or admin.role != 'admin'))):
                raise BridgeError('同步账号没有当前班级的访问权限')
            fields = target['fields']
            base_id = target.get('base_id', config.aitable_base_id)
            args = ['--base-id', base_id, '--table-id', target['table_id']]
            profile = 'demo-rehearsal' if simulated else inspect_identity(admin)['profile']
            care_scope = care_binding(class_id)
            if (simulated or extended or (is_care and original_media_allowed(class_id))
                    or (care_scope and care_scope['base_id'] == base_id and care_scope.get('form_id'))):
                if owner_id:
                    verify_class_scope(db, admin, profile, base_id, class_id, owner=admin, dws=dws_caller)
                else:
                    verify_class_scope(db, admin, profile, base_id, class_id, dws=dws_caller)
            db.commit()
            attachment=fields.get('attachments') if is_care else None
            if is_care and desired and not attachment:
                raise BridgeError('本班照护表尚未绑定附件字段')
            verify_fields(admin,args,profile,[f for f in fields.values() if f!=attachment],attachment,dws=dws_caller)
            key_field,revision_field=fields['key'],fields['revision']
            read_fields=[revision_field]+([attachment] if attachment else [])
            if checking:
                found=query_row(admin,args,profile,key_field,values['key'],read_fields,dws=dws_caller)
                found_revision=found['cells'].get(revision_field) if found else None
                if str(found_revision)!=str(expected):
                    status='unknown'
                    allow_retry=found is None
                    if found is None:
                        error=f'按业务编号 {values["key"]} 回读钉钉表为空，尚未写入第 {expected} 版，可点击「确认未入表，重新写入」'
                    else:
                        error=f'钉钉表当前为第 {found_revision or "未知"} 版，尚未确认第 {expected} 版写入，请先核对实际行内容'
                elif expected!=revision:
                    status='pending';error=''
                elif attachment and attachment_names(found,attachment)!=set(desired):
                    status='unknown'
                    error='文字已入表，附件实际结果待核对。请先检查该行附件'
                else:
                    status='synced';error=''
            else:
                cells={field:values[name] for name,field in fields.items() if name in values}
                attempted=True
                result=dws_caller(admin.id,['aitable','+record-upsert-by-key',*args,
                    '--key-field-id',key_field,'--key-value',values['key'],
                    '--cells',json.dumps(cells,ensure_ascii=False),'--yes'],profile=profile,timeout=65)
                if not verified(result):
                    raise BridgeError('钉钉写入回执需要核对')
                found=query_row(admin,args,profile,key_field,values['key'],read_fields,dws=dws_caller)
                if not found or str(found['cells'].get(revision_field))!=str(revision):
                    raise BridgeError('钉钉尚未读回刚写入的版本')
                if attachment and attachment_names(found,attachment)!=set(desired):
                    # Permission or teacher review may change while text was being sent.
                    db.refresh(row)
                    if row.revision!=revision:
                        status='pending';error=''
                    else:
                        db.commit()
                        sync_attachments(admin,args,profile,found,attachment,desired,dws=dws_caller)
                        found=query_row(admin,args,profile,key_field,values['key'],read_fields,dws=dws_caller)
                        if (not found or str(found['cells'].get(revision_field))!=str(revision)
                                or attachment_names(found,attachment)!=set(desired)):
                            raise BridgeError('附件版本尚未读回')
                        status='synced';error=''
                elif desired and not attachment:
                    status='failed';error='文字已同步，班级表尚未配置附件字段'
                else:
                    status='synced';error=''
        except (BridgeError, ValueError, OSError, TypeError, KeyError) as exc:
            detail_msg = str(exc).strip() if isinstance(exc, BridgeError) else ''
            if attempted:
                status='check'
                error=f'写入结果待回读核实（{detail_msg}）' if detail_msg else '写入结果待回读核实'
            elif checking:
                status='unknown'
                error=detail_msg or '本次回读失败，请核对账号和表格权限'
            else:
                status='failed'
                error=detail_msg or '钉钉表配置或账号需要核对'
        row=db.get(SyncEntry,key)
        db.refresh(row)
        row.status='pending' if status=='synced' and row.revision!=revision else status
        if row.status in {'synced','pending','failed'}:
            row.uncertain_revision=None
        row.allow_retry=allow_retry
        row.error=error
        row.updated_at=now()
        db.commit()
        return True


def run_demo_rehearsal_step(class_id: str, *, kind: str | None = None, identifier: str | None = None, outcome: str | None = None) -> dict:
    if not demo_sync_rehearsal.is_active(class_id):
        raise HTTPException(409, '请先开启体验班模拟钉钉回执演练')
    active_outcome = outcome or demo_sync_rehearsal.read_state(class_id)['next_outcome']
    if active_outcome not in demo_sync_rehearsal.VALID_OUTCOMES:
        raise HTTPException(422, '不支持的模拟回执情景')
    target_key = (kind, identifier) if (kind and identifier) else None
    kinds = [kind] if kind else [*FIELDS, 'care']
    processed = process_class(class_id, kinds, target_key=target_key, simulated_outcome=active_outcome)
    if not processed:
        return {'processed': False, 'status': '', 'error': ''}
    # For uncertain-outcome simulations, immediately run one simulated check-timeout / duplicate check
    # so the teacher sees the realistic `unknown` state and can click 「回读核对钉钉」 next.
    if target_key and active_outcome in {'unknown_written', 'unknown_unwritten', 'duplicate_key'}:
        with SessionLocal() as db:
            entry = db.get(SyncEntry, target_key)
            needs_second = bool(entry and entry.status == 'check')
        if needs_second:
            second_outcome = 'duplicate_key' if active_outcome == 'duplicate_key' else 'readback_timeout'
            process_class(class_id, [target_key[0]], target_key=target_key, simulated_outcome=second_outcome)
            if active_outcome == 'unknown_written':
                with SessionLocal() as db:
                    entry = db.get(SyncEntry, target_key)
                    if entry and entry.status == 'unknown':
                        entry.error = f'写入回执丢失，钉钉表可能已写入第 {entry.uncertain_revision or entry.revision} 版，请先点「回读核对钉钉」按业务编号和版本核实'
                        db.commit()
            elif active_outcome == 'unknown_unwritten':
                with SessionLocal() as db:
                    entry = db.get(SyncEntry, target_key)
                    if entry and entry.status == 'unknown':
                        entry.error = '写入中断且回读暂未响应，结果未知，请先点「回读核对钉钉」确认是否已入表'
                        db.commit()
    with SessionLocal() as db:
        entry = db.get(SyncEntry, target_key) if target_key else None
        return {
            'processed': True,
            'kind': entry.kind if entry else (kind or ''),
            'id': entry.identifier if entry else (identifier or ''),
            'status': entry.status if entry else '',
            'error': entry.error if entry else '',
            'allow_retry': bool(entry and entry.allow_retry),
            'revision': entry.revision if entry else None,
            'uncertain_revision': entry.uncertain_revision if entry else None,
        }


def _enrich_sync_entries(db, class_id, rows):
    obs_ids = [r.identifier for r in rows if r.kind == 'observation']
    act_ids = [r.identifier for r in rows if r.kind == 'action']
    care_ids = [r.identifier for r in rows if r.kind == 'care']
    obs_map = {o.id: o for o in db.query(Observation).filter(Observation.id.in_(obs_ids)).all()} if obs_ids else {}
    act_map = {a.id: a for a in db.query(SupportAction).filter(SupportAction.id.in_(act_ids)).all()} if act_ids else {}
    care_map = {c.id: c for c in db.query(care.CareRecord).filter(care.CareRecord.id.in_(care_ids)).all()} if care_ids else {}
    care_details = {d.record_id: d for d in db.query(care.CareDetail).filter(care.CareDetail.record_id.in_(care_ids)).all()} if care_ids else {}
    child_ids = set()
    for o in obs_map.values():
        child_ids.add(o.child_id)
    for a in act_map.values():
        child_ids.add(a.child_id)
    for d in care_details.values():
        if d.child_id:
            child_ids.add(d.child_id)
    children = {c.id: c for c in db.query(Child).filter(Child.id.in_(child_ids)).all()} if child_ids else {}
    obs_url = observation_table_url(class_id, 'observation')
    care_url = (care_binding(class_id) or {}).get('table_url', '')
    output = []
    for row in rows:
        title = ''
        child_name = ''
        day_label = ''
        if row.kind == 'observation' and row.identifier in obs_map:
            o = obs_map[row.identifier]
            title = o.title
            child_name = children.get(o.child_id).name if o.child_id in children else ''
            day_label = day(o.observed_at)
        elif row.kind == 'action' and row.identifier in act_map:
            a = act_map[row.identifier]
            title = a.title
            child_name = children.get(a.child_id).name if a.child_id in children else ''
            day_label = day(a.due_at)
        elif row.kind == 'care' and row.identifier in care_map:
            c = care_map[row.identifier]
            det = care_details.get(c.id)
            title = f'{c.scene} · {(c.question or "素材记录")[:32]}'
            child_name = children.get(det.child_id).name if (det and det.child_id in children) else ''
            day_label = c.day
        output.append({
            'kind': row.kind,
            'id': row.identifier,
            'key': f'{row.kind}:{row.identifier}',
            'title': title,
            'child_name': child_name,
            'day': day_label,
            'status': 'withdrawn' if (row.kind == 'care' and row.withdrawn and row.status == 'synced') else row.status,
            'revision': row.revision,
            'uncertain_revision': row.uncertain_revision,
            'updated_at': _iso(row.updated_at),
            'error': row.error,
            'allow_retry': row.allow_retry,
            'personal': bool(row.scope_owner),
            'table_url': care_url if row.kind == 'care' else (obs_url if row.kind == 'observation' else ''),
        })
    return output


@router.get('')
def status(class_id:str,teacher=Depends(current_teacher),db:Session=Depends(get_db)):
    require_class(teacher,class_id)
    setup = setup_state(class_id)
    care_setup = care_setup_state(class_id)
    query = db.query(SyncEntry).filter(
        SyncEntry.class_id == class_id,
        SyncEntry.kind.in_((*FIELDS, *dingtalk_sync_data.SCHEMA)),
        (SyncEntry.scope_owner.is_(None)) | (SyncEntry.scope_owner == teacher.id),
    )
    counts=Counter(state for (state,) in query.with_entities(SyncEntry.status))
    rows=query.order_by(SyncEntry.updated_at.desc()).limit(30).all()
    missing = []
    if setup == 'ready' and teacher.role == 'admin':
        missing_rows = (
            unscheduled_observations(db, class_id)
            .with_entities(Observation.id, Observation.title, Observation.observed_at, Child.name)
            .order_by(Observation.reviewed_at.desc())
            .limit(30)
            .all()
        )
        missing = [
            {'id': identifier, 'title': title, 'child_name': child_name, 'day': day(observed_at), 'key': f'observation:{identifier}'}
            for identifier, title, observed_at, child_name in missing_rows
        ]
    care_query = db.query(SyncEntry).filter(SyncEntry.class_id == class_id, SyncEntry.kind == 'care')
    care_counts = Counter(
        'withdrawn' if (w and st == 'synced') else st
        for st, w in care_query.with_entities(SyncEntry.status, SyncEntry.withdrawn)
    )
    care_rows = care_query.order_by(SyncEntry.updated_at.desc()).limit(30).all()
    care_missing = []
    if care_setup == 'ready' and teacher.role in {'admin', 'teacher', 'reviewer'}:
        care_unsched_query = unscheduled_care_records(db, class_id)
        if teacher.role != 'admin':
            care_unsched_query = care_unsched_query.filter(care.CareRecord.teacher_id == teacher.id)
        for rec, child_name in (
            care_unsched_query.with_entities(care.CareRecord, Child.name)
            .order_by(care.CareRecord.day.desc(), care.CareRecord.created_at.desc())
            .limit(30)
            .all()
        ):
            care_missing.append({
                'id': rec.id,
                'key': f'care:{rec.id}',
                'day': rec.day,
                'scene': rec.scene,
                'child_name': child_name or '',
                'title': f'{rec.scene} · {(rec.question or "素材记录")[:32]}',
                'waiting_reaction': not bool(rec.reaction),
            })
    return {
        'configured': setup in {'ready', 'paused'},
        'enabled': setup == 'ready',
        'setup': setup,
        'admin': teacher.role == 'admin',
        'counts': dict(counts),
        'unscheduled': missing,
        'observation_table_url': observation_table_url(class_id, 'observation'),
        'care_setup': care_setup,
        'care_enabled': care_setup == 'ready',
        'care_counts': dict(care_counts),
        'care_unscheduled': care_missing,
        'care_entries': _enrich_sync_entries(db, class_id, care_rows),
        'care_table_url': (care_binding(class_id) or {}).get('table_url', ''),
        'personal_available': teacher.role in {'teacher', 'reviewer', 'admin'},
        'class_data_bound': class_id in dingtalk_sync_data.bindings().get('classes', {}),
        'private_data_bound': teacher.id in dingtalk_sync_data.bindings().get('private', {}),
        'demo_rehearsal': demo_sync_rehearsal.public_state(class_id),
        'entries': _enrich_sync_entries(db, class_id, rows),
    }


class DemoRunInput(BaseModel):
    kind: str | None = None
    identifier: str | None = None
    outcome: str | None = None


class DemoModeInput(BaseModel):
    outcome: str


def _require_demo_rehearsal_admin(class_id: str, teacher):
    require_class(teacher, class_id)
    if not demo_sync_rehearsal.allowed(class_id):
        raise HTTPException(404, '模拟钉钉回执演练仅在体验班可用')
    if teacher.role != 'admin':
        raise HTTPException(403, '请由体验班管理员操作模拟回执演练')


@router.post('/demo-rehearsal/enable')
def enable_demo_rehearsal(class_id: str, teacher=Depends(current_teacher), db: Session = Depends(get_db)):
    _require_demo_rehearsal_admin(class_id, teacher)
    demo_sync_rehearsal.seed_rehearsal(db, reset=False)
    return {'ok': True, 'demo_rehearsal': demo_sync_rehearsal.public_state(class_id)}


@router.post('/demo-rehearsal/reset')
def reset_demo_rehearsal(class_id: str, teacher=Depends(current_teacher), db: Session = Depends(get_db)):
    _require_demo_rehearsal_admin(class_id, teacher)
    demo_sync_rehearsal.seed_rehearsal(db, reset=True)
    return {'ok': True, 'demo_rehearsal': demo_sync_rehearsal.public_state(class_id)}


@router.post('/demo-rehearsal/disable')
def disable_demo_rehearsal(class_id: str, teacher=Depends(current_teacher)):
    _require_demo_rehearsal_admin(class_id, teacher)
    demo_sync_rehearsal.disable()
    return {'ok': True, 'demo_rehearsal': demo_sync_rehearsal.public_state(class_id)}


@router.post('/demo-rehearsal/mode')
def set_demo_rehearsal_mode(body: DemoModeInput, class_id: str, teacher=Depends(current_teacher)):
    _require_demo_rehearsal_admin(class_id, teacher)
    try:
        demo_sync_rehearsal.set_outcome(body.outcome)
    except ValueError as err:
        raise HTTPException(422, str(err)) from None
    return {'ok': True, 'demo_rehearsal': demo_sync_rehearsal.public_state(class_id)}


@router.post('/demo-rehearsal/run')
def run_demo_rehearsal(body: DemoRunInput, class_id: str, teacher=Depends(current_teacher)):
    _require_demo_rehearsal_admin(class_id, teacher)
    if body.kind and body.kind not in {'care', 'observation', 'action'}:
        raise HTTPException(422, '仅支持照护记录、观察档案与支持回访模拟同步')
    result = run_demo_rehearsal_step(
        class_id, kind=body.kind, identifier=body.identifier, outcome=body.outcome
    )
    return {**result, 'demo_rehearsal': demo_sync_rehearsal.public_state(class_id)}


@router.post('/class-data/queue')
def queue_class_data(class_id: str, teacher=Depends(current_teacher), db: Session = Depends(get_db)):
    return queue_history(class_id, teacher, db, personal=False)


@router.post('/private-data/queue')
def queue_private_data(class_id: str, teacher=Depends(current_teacher), db: Session = Depends(get_db)):
    require_editor(teacher)
    return queue_history(class_id, teacher, db, personal=True)


@router.post('/{scope}/setup')
def setup_extended_sync(scope: str, class_id: str, teacher=Depends(current_teacher), db: Session = Depends(get_db)):
    from .dingtalk_sync_setup import provision

    require_class(teacher, class_id)
    require_editor(teacher)
    if scope not in {'class-data', 'private-data'}:
        raise HTTPException(404, '找不到同步范围')
    personal = scope == 'private-data'
    if not personal and teacher.role != 'admin':
        raise HTTPException(403, '请由管理员绑定班级表格')
    try:
        result = provision(db, teacher, class_id, personal=personal)
    except BridgeError as error:
        raise HTTPException(409, str(error)) from None
    audit(db, teacher, 'dingtalk_tables_bound', class_id, personal=personal, tables=result['tables'])
    db.commit()
    return {**result, **queue_history(class_id, teacher, db, personal=personal)}


def queue_history(class_id, teacher, db, *, personal):
    from .agent_models import AgentChatMessage, AgentChatThread, DiscussionSession, DiscussionTurn

    require_class(teacher, class_id)
    if not personal and teacher.role != 'admin':
        raise HTTPException(403, '请由管理员补同步班级资料')
    owner = teacher.id if personal else None
    kinds = dingtalk_sync_data.PRIVATE_KINDS if personal else dingtalk_sync_data.CLASS_KINDS
    enabled = {kind for kind in kinds if dingtalk_sync_data.target_for(class_id, kind, owner)}
    if not enabled:
        raise HTTPException(409, '请先完成对应钉钉私有表的绑定')

    daily.lock_class(db, class_id)
    queued = set(db.query(SyncEntry.kind, SyncEntry.identifier).filter_by(
        class_id=class_id, scope_owner=owner,
    ).all())
    inserted = 0

    def add(kind, rows):
        nonlocal inserted
        if kind not in enabled:
            return
        for row in rows:
            if (kind, row.id) not in queued:
                enqueue(db, kind, row, class_id=class_id, owner_id=owner)
                inserted += 1

    if personal:
        chats = db.query(AgentChatThread).filter_by(class_id=class_id, teacher_id=owner)
        add('chat', chats)
        add('chat_message', db.query(AgentChatMessage).filter(AgentChatMessage.thread_id.in_(
            chats.with_entities(AgentChatThread.id).statement,
        )))
    else:
        add('child', db.query(Child).filter_by(class_id=class_id, consent=True, withdrawn_at=None))

    for session in db.query(DiscussionSession).filter_by(class_id=class_id):
        if dingtalk_sync_data.owner_for_discussion(session) == owner:
            add('discussion', [session])
            add('discussion_turn', db.query(DiscussionTurn).filter_by(session_id=session.id))
    audit(db, teacher, 'dingtalk_history_queued', class_id, personal=personal, count=inserted)
    db.commit()
    return {'queued': inserted}


@router.post('/care/{identifier}/queue')
def queue_care(identifier: str, teacher=Depends(current_teacher), db: Session = Depends(get_db)):
    row = db.get(care.CareRecord, identifier)
    if not row or row.deleted_at:
        raise HTTPException(404, '找不到照护记录')
    require_class(teacher, row.class_id)
    require_editor(teacher)
    if row.teacher_id != teacher.id and teacher.role != 'admin':
        raise HTTPException(403, '请由原记录教师或管理员开启本条钉钉同步')
    if care_setup_state(row.class_id) != 'ready':
        raise HTTPException(409, '本班钉钉照护表尚未启用同步')
    daily.lock_class(db, row.class_id)
    db.refresh(row)
    if row.deleted_at:
        raise HTTPException(404, '找不到照护记录')
    detail = db.get(care.CareDetail, row.id)
    if detail and detail.child_id:
        care_media.child_for(db, row.class_id, detail.child_id)
    entry = db.get(SyncEntry, ('care', identifier))
    if entry and not entry.withdrawn and row.wants_sync:
        return {'ok': True, 'already_queued': True, 'sync_detail': care_sync_detail(db, row, teacher, entry=entry)}
    row.wants_sync = True
    enqueue(db, 'care', row, withdrawn=False)
    audit(db, teacher, 'aitable_queue_care', identifier)
    db.commit()
    return {'ok': True, 'already_queued': False, 'sync_detail': care_sync_detail(db, row, teacher)}


@router.post('/care/{identifier}/resync')
def resync_care(identifier:str,teacher=Depends(current_teacher),db:Session=Depends(get_db)):
    row=db.get(care.CareRecord,identifier)
    if not row or row.deleted_at:
        raise HTTPException(404,'找不到照护记录')
    require_class(teacher,row.class_id)
    if teacher.role != 'admin':
        raise HTTPException(403, '请由管理员处理钉钉同步')
    if not original_media_allowed(row.class_id) or care_setup_state(row.class_id)!='ready':
        raise HTTPException(409,'本班钉钉表尚未启用原片同步')
    daily.lock_class(db,row.class_id)
    db.refresh(row)
    if row.deleted_at:
        raise HTTPException(404,'找不到照护记录')
    detail=db.get(care.CareDetail,row.id)
    if detail and detail.child_id:
        care_media.child_for(db,row.class_id,detail.child_id)
    entry=db.get(SyncEntry,('care',identifier))
    if entry and entry.status!='synced':
        raise HTTPException(409,'请先处理当前同步任务')
    row.wants_sync=True
    enqueue(db,'care',row)
    audit(db,teacher,'aitable_resync_care',identifier)
    db.commit()
    return {'ok':True}


@router.post('/{kind}/{identifier}/check')
def check(kind:str,identifier:str,retry:bool=False,teacher=Depends(current_teacher),db:Session=Depends(get_db)):
    row=db.get(SyncEntry,(kind,identifier))
    if not row and kind == 'observation' and not retry:
        observation = db.get(Observation, identifier)
        if not observation:
            raise HTTPException(404,'找不到同步记录')
        require_class(teacher, observation.class_id)
        if teacher.role != 'admin':
            raise HTTPException(403, '请由管理员处理钉钉同步')
        if setup_state(observation.class_id) != 'ready':
            raise HTTPException(409, '请先完成正式班级的钉钉表格绑定并启用同步')
        candidate = unscheduled_observations(db, observation.class_id).filter(Observation.id == identifier).first()
        if not candidate:
            raise HTTPException(409,'仅可补同步已归档、仍有授权且未入队的观察')
        try:
            with db.begin_nested():
                db.add(SyncEntry(kind=kind, identifier=identifier, class_id=candidate.class_id))
        except IntegrityError:
            if not db.get(SyncEntry, (kind, identifier)):
                raise
        audit(db,teacher,'aitable_backfill_observation',identifier)
        db.commit()
        return {'ok':True, 'status': 'pending'}
    if not row:
        raise HTTPException(404,'找不到同步记录')
    require_class(teacher,row.class_id)
    if row.scope_owner:
        if row.scope_owner != teacher.id:
            raise HTTPException(404, '找不到同步记录')
    elif teacher.role != 'admin':
        raise HTTPException(403, '请由管理员处理钉钉同步')
    if row.status not in {'unknown','failed'}:
        raise HTTPException(409,'同步状态已变化，请刷新')
    if retry and not (row.status=='unknown' and row.allow_retry):
        raise HTTPException(409,'请先回读并确认上次写入尚未生效')
    was_unknown_check = row.status == 'unknown' and not retry
    row.status='check' if was_unknown_check else 'pending'
    row.allow_retry=False
    audit(db,teacher,'aitable_retry_check',identifier)
    class_id = row.class_id
    db.commit()
    if was_unknown_check and demo_sync_rehearsal.is_active(class_id):
        current_mode = demo_sync_rehearsal.read_state(class_id)['next_outcome']
        check_outcome = 'duplicate_key' if current_mode == 'duplicate_key' else 'success'
        process_class(class_id, [kind], target_key=(kind, identifier), simulated_outcome=check_outcome)
        db.expire_all()
        updated = db.get(SyncEntry, (kind, identifier))
        return {
            'ok': True,
            'status': updated.status if updated else 'check',
            'error': updated.error if updated else '',
            'allow_retry': bool(updated and updated.allow_retry),
        }
    return {'ok':True, 'status': row.status}
