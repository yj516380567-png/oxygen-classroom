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
from sqlalchemy import Boolean, DateTime, String, and_, case, or_, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Mapped, Session, mapped_column

from . import care, care_media, daily, dingtalk_sync_data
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


def target_class(class_id):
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


def setup_state(class_id):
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
    try:
        return care_bindings().get(class_id)
    except (ValueError,TypeError,KeyError):
        return None


def care_setup_state(class_id):
    if settings().app_mode=='demo' or class_id=='demo-class':
        return 'demo'
    try:
        bound=care_bindings().get(class_id)
    except (ValueError,TypeError,KeyError):
        return 'invalid'
    if not bound:
        return 'unbound'
    return 'ready' if bound['enabled'] else 'paused'


def observation_state(db, row):
    setup = setup_state(row.class_id)
    if setup != 'ready':
        return setup
    entry = db.get(SyncEntry, ('observation', row.id))
    return entry.status if entry else 'not_queued'


def unscheduled_observations(db, class_id):
    queued = select(SyncEntry.identifier).where(
        SyncEntry.kind == 'observation', SyncEntry.identifier == Observation.id
    ).exists()
    return db.query(Observation).join(Child, Child.id == Observation.child_id).filter(
        Observation.class_id == class_id, Observation.stage == 'confirmed', Observation.deleted_at.is_(None),
        Child.class_id == class_id, Child.consent.is_(True), Child.withdrawn_at.is_(None), ~queued,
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


def verify_class_scope(db, admin, profile, base_id, class_id, *, owner=None):
    authorized = {owner.ding_user_id} if owner else {
        teacher.ding_user_id for teacher in db.query(Teacher).filter_by(active=True)
        if teacher.ding_user_id and class_id in teacher.class_ids
    }
    share=run_dws(admin.id,['drive','permission','get-setting','--node',base_id],profile=profile,timeout=12)
    acl=run_dws(admin.id,['drive','permission','list','--node',base_id,'--limit','50'],profile=profile,timeout=12)
    permissions=acl.get('permissions')
    if (not verified(share) or not verified(acl)
            or share.get('shareScope',{}).get('visibility')!='PRIVATE'
            or acl.get('hasMore') or acl.get('nextCursor') or acl.get('truncated') or not permissions
            or any(item.get('type')!='USER' or item.get('id') not in authorized or item.get('outer') for item in permissions)):
        raise BridgeError('个人对话表必须仅向本人开放' if owner else '请核对钉钉空间的班级访问范围')


def verify_fields(admin, base_args, profile, field_ids, attachment=None):
    value=run_dws(admin.id,['aitable','field','get',*base_args],profile=profile)
    if not verified(value):
        raise BridgeError('目标表字段无法核对')
    known={item.get('fieldId',item.get('id')):item.get('type') for item in dictionaries(value)}
    if any(str(known.get(field,'')).lower()!='text' for field in field_ids):
        raise BridgeError('请核对已绑定的文本字段')
    if attachment and str(known.get(attachment,'')).lower()!='attachment':
        raise BridgeError('请核对照护附件字段')


def query_row(admin, args, profile, key_field, key, read_fields):
    filter_value={'operator':'and','operands':[{'operator':'eq','operands':[key_field,key]}]}
    result=run_dws(admin.id,['aitable','+record-query',*args,'--filters',json.dumps(filter_value),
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


def sync_attachments(admin, args, profile, record, field, desired):
    ident=record.get('recordId')
    if not ident:
        raise BridgeError('附件尚不能取得对应的真实行编号')
    if not desired:
        result=run_dws(admin.id,['aitable','+attachment-remove',*args,'--record-id',ident,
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
            result=run_dws(admin.id,['aitable','+attachment-put',*args,'--record-id',ident,
                '--field-id',field,'--mode','replace','--file',files[0],*more,'--yes'],
                profile=profile,timeout=180)
    if not verified(result):
        raise BridgeError('钉钉附件更新尚待核对')


def process_next():
    config=settings()
    bindings={}
    if setup_state(config.aitable_class_id)=='ready':
        bindings[config.aitable_class_id]=list(FIELDS)
    try:
        for class_id,binding in care_bindings().items():
            if binding['enabled']:
                bindings.setdefault(class_id,[]).append('care')
    except (ValueError,TypeError,KeyError):
        pass
    extra = dingtalk_sync_data.bindings()
    if extra:
        with SessionLocal() as db:
            for class_id, kind, owner in db.query(
                SyncEntry.class_id, SyncEntry.kind, SyncEntry.scope_owner,
            ).filter(SyncEntry.kind.in_(dingtalk_sync_data.SCHEMA)).distinct():
                if dingtalk_sync_data.target_for(class_id, kind, owner):
                    bindings.setdefault(class_id, []).append(kind)
    return any(process_class(class_id,kinds) for class_id,kinds in bindings.items())


def process_class(class_id,kinds):
    config=settings()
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
        row=queue.filter(SyncEntry.status.in_(['pending','check'])).order_by(SyncEntry.updated_at).first()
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
                target = targets()[row.kind]
            if not target:
                raise BridgeError('钉钉同步绑定已停用')
            admin = db.get(Teacher, target.get('teacher_id', config.aitable_teacher_id))
            if (not admin or not admin.active
                    or (not owner_id and (class_id not in admin.class_ids or admin.role != 'admin'))):
                raise BridgeError('同步账号没有当前班级的访问权限')
            fields = target['fields']
            base_id = target.get('base_id', config.aitable_base_id)
            args = ['--base-id', base_id, '--table-id', target['table_id']]
            profile = inspect_identity(admin)['profile']
            care_scope = care_binding(class_id)
            if (extended or (is_care and original_media_allowed(class_id))
                    or (care_scope and care_scope['base_id'] == base_id and care_scope.get('form_id'))):
                if owner_id:
                    verify_class_scope(db, admin, profile, base_id, class_id, owner=admin)
                else:
                    verify_class_scope(db, admin, profile, base_id, class_id)
            db.commit()
            attachment=fields.get('attachments') if is_care else None
            if is_care and desired and not attachment:
                raise BridgeError('本班照护表尚未绑定附件字段')
            verify_fields(admin,args,profile,[f for f in fields.values() if f!=attachment],attachment)
            key_field,revision_field=fields['key'],fields['revision']
            read_fields=[revision_field]+([attachment] if attachment else [])
            if checking:
                found=query_row(admin,args,profile,key_field,values['key'],read_fields)
                found_revision=found['cells'].get(revision_field) if found else None
                if str(found_revision)!=str(expected):
                    status='unknown'
                    allow_retry=found is None
                    error='表格尚未确认上一笔写入，请核对实际行内容'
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
                result=run_dws(admin.id,['aitable','+record-upsert-by-key',*args,
                    '--key-field-id',key_field,'--key-value',values['key'],
                    '--cells',json.dumps(cells,ensure_ascii=False),'--yes'],profile=profile,timeout=65)
                if not verified(result):
                    raise BridgeError('钉钉写入回执需要核对')
                found=query_row(admin,args,profile,key_field,values['key'],read_fields)
                if not found or str(found['cells'].get(revision_field))!=str(revision):
                    raise BridgeError('钉钉尚未读回刚写入的版本')
                if attachment and attachment_names(found,attachment)!=set(desired):
                    # Permission or teacher review may change while text was being sent.
                    db.refresh(row)
                    if row.revision!=revision:
                        status='pending';error=''
                    else:
                        db.commit()
                        sync_attachments(admin,args,profile,found,attachment,desired)
                        found=query_row(admin,args,profile,key_field,values['key'],read_fields)
                        if (not found or str(found['cells'].get(revision_field))!=str(revision)
                                or attachment_names(found,attachment)!=set(desired)):
                            raise BridgeError('附件版本尚未读回')
                        status='synced';error=''
                elif desired and not attachment:
                    status='failed';error='文字已同步，班级表尚未配置附件字段'
                else:
                    status='synced';error=''
        except (BridgeError, ValueError, OSError, TypeError, KeyError):
            if attempted:
                status='check'; error='写入结果待回读核实'
            elif checking:
                status='unknown'; error='本次回读失败，请核对账号和表格权限'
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


@router.get('')
def status(class_id:str,teacher=Depends(current_teacher),db:Session=Depends(get_db)):
    require_class(teacher,class_id)
    setup = setup_state(class_id)
    query = db.query(SyncEntry).filter(
        SyncEntry.class_id == class_id,
        SyncEntry.kind.in_((*FIELDS, *dingtalk_sync_data.SCHEMA)),
        (SyncEntry.scope_owner.is_(None)) | (SyncEntry.scope_owner == teacher.id),
    )
    counts=Counter(state for (state,) in query.with_entities(SyncEntry.status))
    rows=query.order_by(SyncEntry.updated_at.desc()).limit(30).all()
    missing = []
    if setup == 'ready' and teacher.role == 'admin':
        missing = [{'id': identifier, 'title': title}
                   for identifier, title in unscheduled_observations(db, class_id)
                   .with_entities(Observation.id, Observation.title).order_by(Observation.reviewed_at.desc()).limit(30)]
    return {'configured':setup in {'ready','paused'}, 'enabled':setup=='ready', 'setup':setup,
            'admin':teacher.role=='admin','counts':dict(counts), 'unscheduled':missing,
            'personal_available': teacher.role in {'teacher', 'reviewer', 'admin'},
            'class_data_bound': class_id in dingtalk_sync_data.bindings().get('classes', {}),
            'private_data_bound': teacher.id in dingtalk_sync_data.bindings().get('private', {}),
            'entries':[
        {'kind':row.kind,'id':row.identifier,'status':row.status,'error':row.error,'allow_retry':row.allow_retry, 'personal':bool(row.scope_owner)} for row in rows]}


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
        return {'ok':True}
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
    row.status='check' if row.status=='unknown' and not retry else 'pending'
    row.allow_retry=False
    audit(db,teacher,'aitable_retry_check',identifier)
    db.commit()
    return {'ok':True}
