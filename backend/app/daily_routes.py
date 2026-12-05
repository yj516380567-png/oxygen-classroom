import copy
import hashlib
import json
import os
import re
import tempfile
import subprocess
from datetime import datetime
from pathlib import Path
from random import SystemRandom
from typing import Literal
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, File, HTTPException, Response, UploadFile
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from . import daily, task_models
from .ai import AnalysisError, chat
from .config import settings
from .daily_delivery import queue_batch, refresh_batch_status
from .db import get_db
from .dingtalk_bridge import (
    BridgeError,
    connection_view,
    start_authorization,
    verify_guardians,
    run_dws,
    dictionaries,
)
from .media import Storage, inspect_media, MediaError
from .models import (
    Child,
    DailyBatch,
    DailyExtraction,
    DailyRecord,
    DailyVoice,
    GuardianBinding,
    LogDelivery,
    Observation,
    TeacherConnection,
    now,
    uid,
)
from .security import audit, current_teacher, redact, require_class, require_editor

router = APIRouter(prefix="/api/daily")


class RecordInput(BaseModel):
    version: int = Field(ge=0)
    attendance: Literal["present", "absent", "unconfirmed"]
    fields: dict
    measurements: dict
    notes: str = Field(default="", max_length=10000)


class BatchInput(BaseModel):
    class_id: str
    day: str
    request_key: str = Field(min_length=8, max_length=100)
    resend: bool = False
    reason: str = Field(default="", max_length=1000)
    child_ids: list[str] | None = None


class ReviewInput(BaseModel):
    version: int
    review_hash: str
    confirmed: bool


class ExtractInput(BaseModel):
    class_id: str
    day: str
    text: str = Field(min_length=1, max_length=12000)
    model_selection: task_models.Selection | None=None
    class_log: bool = False


class ResolveInput(BaseModel):
    status: Literal["sent", "failed"]
    evidence: str = Field(min_length=8, max_length=1000)


class BindingInput(BaseModel):
    version: int
    enabled: bool


def get_child(db, teacher, child_id):
    child = db.get(Child, child_id)
    if not child or child.withdrawn_at:
        raise HTTPException(404, "幼儿记录不可用")
    require_class(teacher, child.class_id)
    return child


def get_batch(db, teacher, batch_id):
    batch = db.get(DailyBatch, batch_id)
    if not batch:
        raise HTTPException(404)
    require_class(teacher, batch.class_id)
    return batch


@router.get("/records")
def records(
    class_id: str,
    day: str,
    teacher=Depends(current_teacher),
    db: Session = Depends(get_db),
):
    require_class(teacher, class_id)
    return daily.records_for_day(db, class_id, daily.check_day(day))


@router.put("/records/{child_id}")
def edit_record(
    child_id: str,
    day: str,
    body: RecordInput,
    teacher=Depends(current_teacher),
    db: Session = Depends(get_db),
):
    require_editor(teacher)
    child = get_child(db, teacher, child_id)
    row = daily.save_record(db, teacher, child, daily.check_day(day), body)
    audit(db, teacher, "daily_edit", row.id, version=row.version)
    db.commit()
    return daily.record_view(child, row)


@router.delete("/records/{child_id}")
def clear_record(
    child_id: str, day: str, version: int, teacher=Depends(current_teacher), db: Session=Depends(get_db)
):
    require_editor(teacher)
    child = get_child(db, teacher, child_id)
    row = reset_daily_record(db,teacher,child,daily.check_day(day),version)
    db.commit()
    return daily.record_view(child,row)


def reset_daily_record(db,teacher,child,day,version):
    row = daily.save_record(db, teacher, child, day, RecordInput(
        version=version, attendance='unconfirmed', fields={},
        measurements={field:'pending' for field in daily.MEASUREMENTS}, notes=''))
    audit(db,teacher,'daily_record_cleared',row.id,version=row.version)
    return row


@router.post("/attendance")
def attendance(
    body: dict, teacher=Depends(current_teacher), db: Session = Depends(get_db)
):
    require_editor(teacher)
    class_id = body.get("class_id", "")
    require_class(teacher, class_id)
    day = daily.check_day(body.get("day"))
    daily.lock_class(db, class_id)
    expected = body.get("versions", {})
    records = daily.records_for_day(db, class_id, day)
    if expected != {record["child_id"]: record["version"] for record in records}:
        raise HTTPException(409, "出勤记录已有变更，请刷新核对")
    for record in records:
        if record["attendance"] != "unconfirmed":
            continue
        daily.save_record(
            db,
            teacher,
            db.get(Child, record["child_id"]),
            day,
            RecordInput(**{**record, "attendance": "present"}),
        )
    audit(db, teacher, "daily_attendance_confirm", class_id, day=day)
    db.commit()
    return daily.records_for_day(db, class_id, day)


@router.get("/guardians")
def guardians(
    class_id: str, teacher=Depends(current_teacher), db: Session = Depends(get_db)
):
    require_class(teacher, class_id)
    return daily.guardian_views(db, teacher, class_id)


@router.patch("/guardians/{binding_id}")
def edit_guardian(
    binding_id: str,
    body: BindingInput,
    teacher=Depends(current_teacher),
    db: Session = Depends(get_db),
):
    if teacher.role != "admin":
        raise HTTPException(403, "请由管理员调整家长绑定")
    binding = db.get(GuardianBinding, binding_id)
    if not binding:
        raise HTTPException(404)
    require_class(teacher, binding.class_id)
    daily.lock_class(db, binding.class_id)
    db.refresh(binding)
    daily.ensure_editable(db, binding.class_id)
    if binding.version != body.version:
        raise HTTPException(409, "绑定已有变更，请刷新核对")
    binding.enabled = body.enabled
    binding.version += 1
    daily.invalidate(db, binding.class_id)
    audit(db, teacher, "guardian_update", binding.id, enabled=binding.enabled)
    db.commit()
    return {"ok": True}


@router.get("/connection")
def connection(teacher=Depends(current_teacher), db: Session = Depends(get_db)):
    return connection_view(db, teacher)


@router.post("/connection/authorize")
def authorize(teacher=Depends(current_teacher), db: Session = Depends(get_db)):
    require_editor(teacher)
    for class_id in sorted(teacher.class_ids):
        daily.lock_class(db, class_id)
        daily.ensure_editable(db, class_id)
    audit(db, teacher, "dingtalk_authorization_start", teacher.id)
    return start_authorization(db, teacher)


@router.post("/connection/verify")
def verify(body: dict, teacher=Depends(current_teacher), db: Session = Depends(get_db)):
    require_editor(teacher)
    class_id = body.get("class_id", "")
    require_class(teacher, class_id)
    daily.lock_class(db, class_id)
    daily.ensure_editable(db, class_id)
    try:
        count = verify_guardians(db, teacher, class_id)
    except BridgeError as error:
        raise HTTPException(409, str(error)) from None
    daily.invalidate(db, class_id)
    audit(db, teacher, "guardian_verification", class_id, verified=count)
    db.commit()
    return {"verified": count}


@router.get("/batches")
def batches(
    class_id: str, teacher=Depends(current_teacher), db: Session = Depends(get_db)
):
    require_class(teacher, class_id)
    return [
        daily.batch_view(db, batch)
        for batch in db.query(DailyBatch)
        .filter_by(class_id=class_id)
        .order_by(DailyBatch.created_at.desc())
        .limit(60)
    ]


@router.post("/batches")
def generate(
    body: BatchInput, teacher=Depends(current_teacher), db: Session = Depends(get_db)
):
    require_editor(teacher)
    require_class(teacher, body.class_id)
    batch = daily.create_batch(
        db,
        teacher,
        body.class_id,
        daily.check_day(body.day),
        body.request_key,
        body.resend,
        body.reason,
        body.child_ids,
    )
    audit(db, teacher, "daily_batch_generated", batch.id)
    db.commit()
    return daily.batch_view(db, batch)


@router.get("/batches/{batch_id}")
def batch_detail(
    batch_id: str, teacher=Depends(current_teacher), db: Session = Depends(get_db)
):
    return daily.batch_view(db, get_batch(db, teacher, batch_id))


@router.get("/batches/{batch_id}/documents/{child_id}")
def document(
    batch_id: str,
    child_id: str,
    teacher=Depends(current_teacher),
    db: Session = Depends(get_db),
):
    batch = get_batch(db, teacher, batch_id)
    get_child(db, teacher, child_id)
    item = next(
        (
            item
            for item in batch.snapshot.get("documents", [])
            if item["child_id"] == child_id
        ),
        None,
    )
    if not item or not item.get("key"):
        raise HTTPException(404, "附件不可用")
    content = Storage().read(item["key"])
    if hashlib.sha256(content).hexdigest() != item["sha256"]:
        raise HTTPException(409, "附件校验失败，请联系管理员")
    audit(db, teacher, "daily_document_download", batch.id, child_id=child_id)
    db.commit()
    return Response(
        content,
        media_type=daily.DOCX_MIME,
        headers={
            "Content-Disposition": f'attachment; filename="daily-log-{batch.day}-{item["code"]}.docx"'
        },
    )


@router.post("/batches/{batch_id}/approve")
def approve(
    batch_id: str,
    body: ReviewInput,
    teacher=Depends(current_teacher),
    db: Session = Depends(get_db),
):
    require_editor(teacher)
    batch = get_batch(db, teacher, batch_id)
    daily.lock_class(db, batch.class_id)
    db.refresh(batch)
    if batch.status not in {"review", "approved"}:
        raise HTTPException(409, "本批状态已更新，请刷新预览")
    if (
        not body.confirmed
        or body.version != batch.version
        or body.review_hash != batch.review_hash
    ):
        raise HTTPException(409, "请核对本批完整内容、附件版式与收件人后确认")
    daily.validate_snapshot(db, batch, teacher)
    batch.approved_by = teacher.id
    batch.approved_at = now()
    batch.approval = "教师在预览页确认本批完整内容、附件版式和收件人"
    batch.status = "approved"
    batch.version += 1
    audit(db, teacher, "daily_batch_approved", batch.id, review_hash=batch.review_hash)
    db.commit()
    return daily.batch_view(db, batch)


@router.post("/batches/{batch_id}/send")
def send(
    batch_id: str,
    body: ReviewInput,
    teacher=Depends(current_teacher),
    db: Session = Depends(get_db),
):
    require_editor(teacher)
    batch = get_batch(db, teacher, batch_id)
    if batch.teacher_id != teacher.id:
        raise HTTPException(403, "请由本批教师本人发送")
    if not body.confirmed or body.review_hash != batch.review_hash:
        raise HTTPException(409, "本批确认信息已过期")
    if batch.status == "approved" and body.version != batch.version:
        raise HTTPException(409, "本批已有变更，请刷新预览")
    queue_batch(db, teacher, batch)
    audit(db, teacher, "daily_send_queued", batch.id)
    db.commit()
    return daily.batch_view(db, batch)


@router.post("/deliveries/{delivery_id}/resolve")
def resolve(
    delivery_id: str,
    body: ResolveInput,
    teacher=Depends(current_teacher),
    db: Session = Depends(get_db),
):
    require_editor(teacher)
    item = db.get(LogDelivery, delivery_id)
    if not item:
        raise HTTPException(404)
    batch = get_batch(db, teacher, item.batch_id)
    if item.sender_id != teacher.id:
        raise HTTPException(403, "请由实际发送教师核对回执")
    daily.lock_class(db, batch.class_id)
    db.refresh(item)
    if item.status not in {"unknown", "submitted"}:
        raise HTTPException(409, "本项已更新，请刷新")
    item.status = body.status
    item.retryable = False
    item.receipt = {**item.receipt, "teacher_verified": True, "evidence": body.evidence}
    item.error = "教师已核对钉钉投递结果"
    refresh_batch_status(db, batch)
    audit(db, teacher, "daily_receipt_resolved", item.id, status=item.status)
    db.commit()
    return daily.batch_view(db, batch)


@router.post("/deliveries/{delivery_id}/retry")
def retry(
    delivery_id: str, teacher=Depends(current_teacher), db: Session = Depends(get_db)
):
    require_editor(teacher)
    from .models import DeliverySlot

    item = db.get(LogDelivery, delivery_id)
    if not item:
        raise HTTPException(404)
    batch = get_batch(db, teacher, item.batch_id)
    daily.lock_class(db, batch.class_id)
    db.refresh(item)
    if (
        item.sender_id != teacher.id
        or item.status != "failed"
        or not item.retryable
        or item.attempts >= 2
    ):
        raise HTTPException(409, "本项暂不符合安全重试条件")
    slot = db.get(DeliverySlot, item.slot_key)
    if not slot or slot.delivery_id != item.id:
        raise HTTPException(409, "同日已有新批次接管本项，请核对最新批次")
    daily.validate_snapshot(db, batch, teacher)
    item.status = "pending"
    item.error = ""
    batch.status = "queued"
    db.commit()
    return daily.batch_view(db, batch)


@router.post("/records/{child_id}/observation")
def to_observation(
    child_id: str,
    day: str,
    body: dict,
    teacher=Depends(current_teacher),
    db: Session = Depends(get_db),
):
    require_editor(teacher)
    child = get_child(db, teacher, child_id)
    daily.check_day(day)
    if not child.consent:
        raise HTTPException(409, "请先核对这位幼儿的观察采集授权")
    row = db.query(DailyRecord).filter_by(child_id=child.id, day=day).first()
    if not row or not row.notes.strip():
        raise HTTPException(422, "请先保存有教育意义的生活片段")
    key = f"daily-{row.id}-{row.version}"
    observation = (
        db.query(Observation).filter_by(teacher_id=teacher.id, request_key=key).first()
    )
    if not observation:
        observation = Observation(
            class_id=child.class_id,
            child_id=child.id,
            teacher_id=teacher.id,
            request_key=key,
            title="生活中的成长片段",
            activity="一日生活",
            notes=row.notes,
            observed_at=datetime.fromisoformat(day).replace(
                hour=12, tzinfo=ZoneInfo("Asia/Shanghai")
            ),
            source="米芽班生活记录",
            provenance={"daily_record_id": row.id, "daily_version": row.version},
        )
        db.add(observation)
        db.flush()
    audit(db, teacher, "daily_to_observation", observation.id)
    db.commit()
    return {"observation_id": observation.id}


EXTRACTION_FIELDS = [
    "health",
    "health_other",
    "temperature_morning",
    "temperature_noon",
    "emotion",
    "emotion_other",
    "sleep_duration",
    "sleep_state",
    "sleep_other",
    "toilet",
    "stool_count",
    "activities",
    *[
        f"meals.{meal}.{field}"
        for meal in ["上午点心", "午餐", "下午点心"]
        for field in ["amount", "service", "note"]
    ],
]
EXTRACTION_SCHEMA = {
    "type": "object",
    "additionalProperties": False,
    "properties": {
        "updates": {
            "type": "array",
            "items": {
                "type": "object",
                "additionalProperties": False,
                "properties": {
                    "code": {"type": "string"},
                    "evidence": {"type": "string"},
                    "attendance": {
                        "type": ["string", "null"],
                        "enum": ["present", "absent", None],
                    },
                    "changes": {
                        "type": "array",
                        "items": {
                            "type": "object",
                            "additionalProperties": False,
                            "properties": {
                                "field": {"type": "string", "enum": EXTRACTION_FIELDS},
                                "evidence": {"type": "string"},
                                "value": {
                                    "anyOf": [
                                        {"type": "string"},
                                        {"type": "number"},
                                        {"type": "array", "items": {"type": "string"}},
                                        {"type": "null"},
                                    ]
                                },
                            },
                            "required": ["field", "evidence", "value"],
                        },
                    },
                    "notes": {"type": "string"},
                },
                "required": ["code", "evidence", "attendance", "changes", "notes"],
            },
        },
        "questions": {"type": "array", "items": {"type": "string"}},
    },
    "required": ["updates", "questions"],
}
_individual_fields = EXTRACTION_SCHEMA['properties']['updates']['items']['properties']
_group_fields = {key: _individual_fields[key] for key in ('evidence', 'attendance', 'changes')}
_group_fields.update(scope={'type': 'string', 'enum': ['all', 'others']},
                     except_codes={'type': 'array', 'items': {'type': 'string'}})
EXTRACTION_SCHEMA['properties']['group_updates'] = {
    'type': 'array', 'items': {'type': 'object', 'additionalProperties': False,
                              'properties': _group_fields, 'required': list(_group_fields)},
}
EXTRACTION_SCHEMA['required'].append('group_updates')

CLASS_WORDS = re.compile(r'全班|全体|所有(?:的)?(?:小朋友|孩子|幼儿)|每个(?:小朋友|孩子|幼儿)|大家|都正常|都到齐|都到园|全勤')
OTHER_CHILDREN = re.compile(r'其他(?:的)?(?:小朋友|孩子|幼儿|人|都)|其余|剩下的(?:小朋友|孩子|幼儿)|除(?:了|去)')
PERIODS = {'temperature_morning': ('晨检', '晨测', '早上', '上午', '早晨', '早测', '早检'),
           'temperature_noon': ('午检', '午测', '中午', '下午', '午间')}


def extraction_patch(changes, safe_text):
    patch = {}
    states = {}
    seen = set()
    for change in changes:
        field, value, evidence = change["field"], change["value"], change["evidence"]
        if (
            field not in EXTRACTION_FIELDS
            or field in seen
            or not evidence
            or evidence not in safe_text
        ):
            raise ValueError("AI字段或原话依据不一致，请重新核对")
        seen.add(field)
        if field in daily.MEASUREMENTS:
            if value is None or value == "":
                if not any(
                    word in evidence
                    for word in ["未测", "没测", "未量", "未观察", "没有记录", "留空"]
                ):
                    raise ValueError("未测或未观察项目需要教师的明确原话")
                value = None if field == "stool_count" else ""
                states[field] = "unmeasured"
            else:
                if field == "stool_count":
                    if (
                        isinstance(value, bool)
                        or not isinstance(value, (int, float))
                        or int(value) != value
                    ):
                        raise ValueError("大便次数需要实际整数")
                    value = int(value)
                    numerals = {
                        0: ["零次", "没大便", "没有大便", "未排便", "没拉", "没有拉", "没排便", "未大便"],
                        1: ["一次"],
                        2: ["两次", "二次"],
                        3: ["三次"],
                        4: ["四次"], 5: ["五次"], 6: ["六次"], 7: ["七次"],
                        8: ["八次"], 9: ["九次"], 10: ["十次"],
                    }
                    if not re.search(rf'(?<![\d.]){value}\s*次', evidence) and not any(
                        word in evidence for word in numerals.get(value, [])
                    ):
                        raise ValueError("大便次数与原话不一致")
                else:
                    value = str(value).removesuffix("℃").removesuffix("度")
                    if not re.search(rf'(?<![\d.]){re.escape(value)}(?![\d.])', evidence):
                        raise ValueError("体温数值与原话不一致")
                states[field] = "measured"
        path = field.split(".")
        target = patch
        for part in path[:-1]:
            target = target.setdefault(part, {})
        target[path[-1]] = value
    if patch.get("sleep_duration") == "未午睡":
        patch.setdefault("sleep_state", [])
    return patch, states


def extraction_attendance(item):
    evidence = item['evidence']
    attendance = item['attendance']
    absent = any(word in evidence for word in ['缺勤', '请假', '病假', '事假', '没来', '未到园', '没到园', '未入园'])
    if attendance == 'present' and (absent or not any(word in evidence for word in [
        '到园', '来园', '到齐', '全勤', '出勤', '在园', '到班', '入园',
    ])):
        return None
    if attendance == 'absent' and not absent:
        raise ValueError('缺勤标记需要教师的明确原话')
    return attendance


def scoped_changes(item, safe_text, token, questions, child=None):
    evidence = item['evidence']
    if not evidence or evidence not in safe_text:
        raise ValueError('AI提取的原话依据需要核对，请分段描述后重试')
    changes = []
    for change in item['changes']:
        quote, field = change['evidence'], change['field']
        if not quote or quote not in safe_text:
            raise ValueError('AI字段或原话依据不一致，请重新核对')
        if child is None:
            if quote not in evidence:
                raise ValueError('班级项目需要引用相同范围的原话，请核对对象')
        else:
            codes = token.findall(quote)
            if any(code != child.code for code in codes) or (not codes and OTHER_CHILDREN.search(quote)):
                raise ValueError('项目原话与幼儿编号不一致，请重新核对')
            if not codes:
                # An unlabelled clause can follow its named child, including “他／她” after a group remark.
                start = safe_text.index(evidence) + evidence.index(quote) if quote in evidence else safe_text.index(quote)
                prior = list(token.finditer(safe_text[:start]))
                tail = safe_text[prior[-1].end():start] if prior else ''
                pronoun = bool(re.search(r'[他她](?!们)', quote))
                if (not prior or prior[-1].group(1) != child.code
                        or ((OTHER_CHILDREN.search(tail) or CLASS_WORDS.search(tail)) and not pronoun)):
                    raise ValueError('项目原话的幼儿对象需要核对')
        if field in PERIODS and not any(word in quote for word in PERIODS[field]):
            name = child.name if child else '该组幼儿'
            questions.append(f'{name}的体温记录「{quote}」属于晨检还是午检？请注明后再整理。')
            continue
        changes.append(change)
    return extraction_patch(changes, safe_text)


def merge_extraction_patch(fields, changes):
    for key, value in changes.items():
        if key == 'meals':
            for meal, patch in value.items():
                fields.setdefault('meals', {}).setdefault(meal, {}).update(patch)
        else:
            fields[key] = value


def daily_draft_plan(result, children, safe_text, records, *, class_log, roster_questions=()):
    known = {child.code: child for child in children}
    token = re.compile(r'幼儿(' + '|'.join(re.escape(code) for code in sorted(known, key=len, reverse=True))
                       + r')(?![a-zA-Z0-9])')
    def display(line):
        return token.sub(lambda match: known[match.group(1)].name, line)

    questions = [*roster_questions, *result['questions']]
    groups = []
    for item in result.get('group_updates', []):
        evidence = item['evidence']
        excluded = set(item['except_codes'])
        if not evidence or evidence not in safe_text:
            raise ValueError('班级范围需要引用教师原话')
        if item['scope'] == 'all' and CLASS_WORDS.search(evidence) and not excluded:
            pass
        elif item['scope'] == 'others' and OTHER_CHILDREN.search(evidence):
            context_codes = set(token.findall(safe_text[:safe_text.index(evidence) + len(evidence)]))
            if not excluded or not excluded <= context_codes:
                questions.append('“其他小朋友”需要明确排除哪几名幼儿，请补充姓名。')
                continue
        else:
            raise ValueError('班级范围与原话不一致，请核对全班或其余幼儿的表述')
        fields, states = scoped_changes(item, safe_text, token, questions)
        groups.append((excluded, fields, states, extraction_attendance(item), evidence))

    individual = {}
    for item in result['updates']:
        child = known.get(item['code'])
        if not child or child.code in individual or child.code not in token.findall(item['evidence']):
            raise ValueError('原话依据与幼儿编号不一致，请重新核对')
        fields, states = scoped_changes(item, safe_text, token, questions, child)
        notes = item['notes']
        if notes and (notes not in safe_text or OTHER_CHILDREN.search(notes)
                      or any(code != child.code for code in token.findall(notes))):
            raise ValueError('生活片段需要保留对应幼儿的原话')
        individual[child.code] = (fields, states, extraction_attendance(item), item['evidence'], notes)

    actionable = (any(fields or status or notes for fields, _, status, _, notes in individual.values())
                  or any(fields or status for _, fields, _, status, _ in groups)
                  or bool(re.search(r'按默认|一切正常|今天照常|没有异常|无异常|都正常', safe_text)))
    full_class = bool(class_log and actionable)
    updates = []
    rng = SystemRandom()
    for child in children:
        fields, states, evidence = {}, {}, []
        attendance, notes = None, ''
        for excluded, change, sources, status, quote in groups:
            if child.code not in excluded:
                merge_extraction_patch(fields, change)
                states.update(sources)
                attendance = status or attendance
                evidence.append(quote)
        if child.code in individual:
            change, sources, status, quote, notes = individual[child.code]
            merge_extraction_patch(fields, change)
            states.update(sources)
            attendance = status or attendance
            evidence.append(quote)
        if not (full_class or fields or states or attendance or notes):
            continue
        current = records[child.id]
        proposed = attendance or current['attendance']
        attendance_source = 'teacher' if attendance else 'saved'
        if full_class and proposed == 'unconfirmed':
            proposed, attendance_source = 'present', 'default'
        if proposed == 'absent':
            fields, states, notes = {}, {}, ''
        preview = daily.merge_observed_fields(copy.deepcopy(current['fields']), fields)
        measurements = {**current['measurements'], **states}
        daily.validate_record(preview, measurements)
        update = {'child_id': child.id, 'name': child.name, 'code': child.code,
                  'evidence': display('；'.join(dict.fromkeys(evidence))), 'fields': fields, 'measurements': states,
                  'attendance': proposed if full_class else attendance, 'notes': notes}
        if full_class:
            prefills = {}
            if proposed == 'present' and not questions:
                for key, state in measurements.items():
                    if state == 'pending':
                        prefills[key] = rng.choice((1, 2)) if key == 'stool_count' else f'{rng.randint(363, 368) / 10:.1f}'
            update.update(attendance_source=attendance_source, preview_fields=preview, prefills=prefills)
        updates.append(update)
    output = {'updates': updates, 'questions': list(dict.fromkeys(display(line) for line in questions)), 'class_log': class_log}
    if full_class:
        output['summary'] = {status: sum(item['attendance'] == status for item in updates)
                             for status in ('present', 'absent')}
        output['versions'] = {child_id: row['version'] for child_id, row in records.items()}
    return output


@router.post("/extract")
def extract(
    body: ExtractInput, teacher=Depends(current_teacher), db: Session = Depends(get_db)
):
    require_editor(teacher)
    require_class(teacher, body.class_id)
    selection = task_models.task_selection('daily', body.model_selection)
    snapshot = task_models.resolve(db, teacher, body.class_id, 'daily', selection)
    output = extract_draft(body, teacher, db, selected_model=snapshot['daily'],
                           effort=task_models.effort_for('daily',snapshot,'low'),
                           strict_effort=bool(snapshot.get('_efforts',{}).get('daily')))
    extraction = db.get(DailyExtraction, output['extraction_id'])
    return {**output, 'model_selection': selection, 'model_snapshot': snapshot,
            'model_used': extraction.provenance.get('provider', {}).get('model', ''),
            'effort_used': extraction.provenance.get('provider', {}).get('reasoning_effort', '')}


def extract_draft(body,teacher,db,*,selected_model=None,business_id=None,effort='low',strict_effort=False):
    require_editor(teacher)
    require_class(teacher, body.class_id)
    daily.check_day(body.day)
    children = daily.roster(db, body.class_id)
    if not children:
        raise HTTPException(422, '本班还没有可整理日志的幼儿')
    from . import identity, office_studio
    known = {child.id: child.code for child in children}
    names = identity.roster_names(db, body.class_id)
    for child in children:
        if child.name.strip():
            names[child.name].add(child.id)
    roster_questions = []

    def anonymize(match):
        label = match[0]
        candidates = names[label]
        if len(candidates) == 1:
            return f'幼儿{known[next(iter(candidates))]}'
        roster_questions.append(f'“{label}”在本班名册中有多个匹配，请明确是哪位幼儿。')
        return '【同名幼儿待核对】'

    pattern = '|'.join(re.escape(name) for name in sorted(names, key=len, reverse=True))
    safe_text = redact(re.sub(pattern, anonymize, body.text) if pattern else body.text, db)
    prompt = office_studio.effective_role_prompt(db, body.class_id, 'daily')
    extraction_id = uid()
    try:
        from .agent_runtime import scope
        with scope(
            body.class_id,
            business_id or extraction_id,
            "daily",
            "整理生活观察日志的班级说明与个别覆盖项",
            thread_category="daily",
            thread_title=f"生活观察日志 · {body.day}",
            ephemeral_override=True,
        ):
            result = chat(
                settings().text_model,
                [
                    {"role": "system", "content": prompt},
                    {"role": "user", "content": json.dumps(
                        {"day": body.day, "original": safe_text, "codes": [child.code for child in children],
                         "allowed_fields": EXTRACTION_FIELDS}, ensure_ascii=False)},
                ], schema=EXTRACTION_SCHEMA, effort=effort, codex_model=selected_model, strict_effort=strict_effort,
            )
        provider = result.pop("_provider", {})
        records = {record['child_id']: record for record in daily.records_for_day(db, body.class_id, body.day)}
        output = daily_draft_plan(result, children, safe_text, records, class_log=body.class_log,
                                  roster_questions=roster_questions)
    except AnalysisError as error:
        raise HTTPException(502, str(error)) from None
    except (ValueError, KeyError, TypeError) as error:
        raise HTTPException(
            422, str(error) if isinstance(error, ValueError) else "AI草稿需要重新核对"
        ) from None
    extraction = DailyExtraction(
        id=extraction_id,
        class_id=body.class_id,
        teacher_id=teacher.id,
        day=body.day,
        original=body.text,
        result=output,
        provenance={"provider": provider, "prompt_version": "miya-daily-log-1.1"},
    )
    db.add(extraction)
    db.flush()
    audit(db, teacher, "daily_extracted", extraction.id)
    db.commit()
    return {**output, "extraction_id": extraction.id, "day": body.day}


@router.post("/voice")
def voice(
    class_id: str,
    file: UploadFile = File(...),
    teacher=Depends(current_teacher),
    db: Session = Depends(get_db),
):
    require_editor(teacher)
    require_class(teacher, class_id)
    extension = Path(file.filename or "").suffix.lower()
    if extension not in {".wav", ".mp3", ".m4a", ".webm", ".ogg"}:
        raise HTTPException(422, "请选择录音文件")
    limit = settings().max_media_mb * 1024 * 1024
    content = file.file.read(limit + 1)
    if len(content) > limit:
        raise HTTPException(413, f"录音文件最大{settings().max_media_mb}MB")
    try:
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / ("voice" + extension)
            path.write_bytes(content)
            kind, _, duration = inspect_media(path)
            if kind != "audio" or duration > settings().max_media_seconds:
                raise HTTPException(422, "请选择3分钟以内的录音")
    except MediaError as error:
        raise HTTPException(422, str(error)) from None
    row = DailyVoice(
        id=uid(), teacher_id=teacher.id, class_id=class_id, filename="voice" + extension
    )
    row.key = f"daily-voice/{teacher.id}/{row.id}{extension}"
    Storage().put(row.key, content)
    db.add(row)
    db.commit()
    return {"id": row.id, "status": row.status}


@router.get("/voice/{voice_id}")
def voice_status(
    voice_id: str, teacher=Depends(current_teacher), db: Session = Depends(get_db)
):
    row = db.get(DailyVoice, voice_id)
    if not row or row.teacher_id != teacher.id:
        raise HTTPException(404)
    require_class(teacher, row.class_id)
    return {
        "id": row.id,
        "status": row.status,
        "segments": row.segments,
        "error": row.error,
        "url": f"/api/daily/voice/{row.id}/content",
    }


@router.get("/voice/{voice_id}/content")
def voice_content(
    voice_id: str, teacher=Depends(current_teacher), db: Session = Depends(get_db)
):
    row = db.get(DailyVoice, voice_id)
    if not row or row.teacher_id != teacher.id:
        raise HTTPException(404)
    require_class(teacher, row.class_id)
    return Response(
        Storage().read(row.key),
        media_type={
            ".webm": "audio/webm",
            ".m4a": "audio/mp4",
            ".wav": "audio/wav",
            ".mp3": "audio/mpeg",
            ".ogg": "audio/ogg",
        }[Path(row.filename).suffix],
    )


@router.post("/voice/{voice_id}/retry")
def voice_retry(
    voice_id: str, teacher=Depends(current_teacher), db: Session = Depends(get_db)
):
    require_editor(teacher)
    row = db.get(DailyVoice, voice_id)
    if not row or row.teacher_id != teacher.id:
        raise HTTPException(404)
    require_class(teacher, row.class_id)
    if row.status == "failed":
        row.status = "queued"
        row.error = ""
        db.commit()
    return {"ok": True}


@router.post("/extractions/{extraction_id}/apply")
def apply_extraction(
    extraction_id: str,
    body: dict,
    teacher=Depends(current_teacher),
    db: Session = Depends(get_db),
):
    require_editor(teacher)
    extraction = db.get(DailyExtraction, extraction_id)
    if not extraction or extraction.teacher_id != teacher.id:
        raise HTTPException(404)
    require_class(teacher, extraction.class_id)
    if extraction.result.get('class_log') and extraction.result.get('questions'):
        raise HTTPException(422, '请先补充草稿中待核对的问题，再采纳全班日志')
    daily.lock_class(db, extraction.class_id)
    records = {
        row["child_id"]: row
        for row in daily.records_for_day(db, extraction.class_id, extraction.day)
    }
    versions = body.get("versions", {})
    snapshot_versions = extraction.result.get('versions')
    if snapshot_versions is not None and snapshot_versions != {key: row['version'] for key, row in records.items()}:
        raise HTTPException(409, '班级名册或记录已更新，请重新整理草稿')
    for item in extraction.result["updates"]:
        record = records.get(item["child_id"])
        if not record or versions.get(item["child_id"]) != record["version"]:
            raise HTTPException(409, "记录已有变更，请刷新并重新核对草稿")
        fields = daily.merge_observed_fields(copy.deepcopy(record["fields"]), item["fields"])
        attendance = item["attendance"] or record["attendance"]
        measurements = {**record["measurements"], **item["measurements"]}
        notes = item["notes"] or record["notes"]
        if (snapshot_versions is not None and attendance == record['attendance'] and fields == record['fields']
                and measurements == record['measurements'] and notes == record['notes']):
            continue
        row = RecordInput(
            version=record["version"],
            attendance=attendance,
            fields=fields,
            measurements=measurements,
            notes=notes,
        )
        daily.save_record(
            db, teacher, db.get(Child, item["child_id"]), extraction.day, row
        )
    audit(db, teacher, "daily_extraction_applied", extraction.id)
    db.commit()
    return daily.records_for_day(db, extraction.class_id, extraction.day)


@router.get("/batches/{batch_id}/documents/{child_id}/preview")
def preview_document(
    batch_id: str,
    child_id: str,
    teacher=Depends(current_teacher),
    db: Session = Depends(get_db),
):
    batch = get_batch(db, teacher, batch_id)
    get_child(db, teacher, child_id)
    item = next(
        (
            item
            for item in batch.snapshot.get("documents", [])
            if item["child_id"] == child_id
        ),
        None,
    )
    if not item:
        raise HTTPException(404)
    storage = Storage()
    content = storage.read(item["key"])
    if hashlib.sha256(content).hexdigest() != item["sha256"]:
        raise HTTPException(409, "附件校验失败")
    fontconfig = settings().doc_fontconfig
    font_version = (
        hashlib.sha256(Path(fontconfig).read_bytes()).hexdigest()[:16]
        if fontconfig
        else "default"
    )
    preview_key = f"daily-previews/{item['sha256']}/{font_version}.pdf"
    if not storage.exists(preview_key):
        binary = settings().doc_converter
        if not binary or not Path(binary).is_file():
            raise HTTPException(503, "页面预览组件待配置，请下载Word核对原版式")
        try:
            with tempfile.TemporaryDirectory(prefix="miya-preview-") as directory:
                source = Path(directory) / "log.docx"
                source.write_bytes(content)
                environment = dict(os.environ)
                if fontconfig:
                    environment["FONTCONFIG_FILE"] = fontconfig
                subprocess.run(
                    [
                        binary,
                        "-env:UserInstallation="
                        + (Path(directory) / "profile").as_uri(),
                        "--headless",
                        "--convert-to",
                        "pdf",
                        "--outdir",
                        directory,
                        str(source),
                    ],
                    capture_output=True,
                    timeout=75,
                    check=True,
                    env=environment,
                )
                pdf = Path(directory) / "log.pdf"
                if not pdf.exists():
                    raise ValueError()
                storage.put(preview_key, pdf.read_bytes(), "application/pdf")
        except (subprocess.SubprocessError, ValueError, OSError):
            raise HTTPException(503, "页面预览暂未完成，请下载Word核对版式") from None
    from urllib.parse import quote

    return Response(
        storage.read(preview_key),
        media_type="application/pdf",
        headers={"X-Preview-Notice": quote(settings().doc_preview_notice)},
    )


@router.get("/voices")
def recent_voices(
    class_id: str, teacher=Depends(current_teacher), db: Session = Depends(get_db)
):
    require_class(teacher, class_id)
    rows = (
        db.query(DailyVoice)
        .filter_by(class_id=class_id, teacher_id=teacher.id)
        .order_by(DailyVoice.created_at.desc())
        .limit(10)
    )
    return [
        {
            "id": row.id,
            "status": row.status,
            "segments": row.segments,
            "error": row.error,
            "created_at": row.created_at.isoformat(),
            "url": f"/api/daily/voice/{row.id}/content",
        }
        for row in rows
    ]


@router.post("/deliveries/{delivery_id}/check")
def check_delivery(
    delivery_id: str, teacher=Depends(current_teacher), db: Session = Depends(get_db)
):
    require_editor(teacher)
    item = db.get(LogDelivery, delivery_id)
    if not item or item.sender_id != teacher.id:
        raise HTTPException(404)
    batch = get_batch(db, teacher, item.batch_id)
    daily.lock_class(db, batch.class_id)
    db.refresh(item)
    if item.status not in {"submitted", "unknown"}:
        return daily.batch_view(db, batch)
    task_id = item.receipt.get("openTaskId")
    connection = db.get(TeacherConnection, teacher.id)
    if not task_id or not connection or connection.status != "ready":
        raise HTTPException(409, "请使用本人钉钉核对后，登记实际投递结果")
    try:
        data = run_dws(
            teacher.id,
            ["chat", "+messages-query-send-status", "--open-task-id", task_id],
            profile=connection.profile,
        )
    except BridgeError as error:
        raise HTTPException(502, str(error)) from None
    confirmed = next(
        (
            value
            for value in dictionaries(data)
            if value.get("openMessageId")
            and str(value.get("sendStatus", "")).lower()
            in {"success", "succeeded", "sent", "delivered"}
        ),
        None,
    )
    if confirmed:
        item.status = "sent"
        item.receipt = {
            **item.receipt,
            "openMessageId": confirmed["openMessageId"],
            "query_confirmed": True,
        }
        item.error = ""
    else:
        item.error = "已查询钉钉回执，当前结果仍需核对"
    refresh_batch_status(db, batch)
    audit(db, teacher, "daily_receipt_checked", item.id, status=item.status)
    db.commit()
    return daily.batch_view(db, batch)


@router.get("/batches/{batch_id}/documents/{child_id}/preview-image")
def preview_image(
    batch_id: str,
    child_id: str,
    teacher=Depends(current_teacher),
    db: Session = Depends(get_db),
):
    batch = get_batch(db, teacher, batch_id)
    document = next(
        (
            item
            for item in batch.snapshot.get("documents", [])
            if item["child_id"] == child_id
        ),
        None,
    )
    if not document:
        raise HTTPException(404)
    pdf = preview_document(batch_id, child_id, teacher, db)
    image_key = f"daily-previews/{document['sha256']}/{hashlib.sha256(pdf.body).hexdigest()}.png"
    storage = Storage()
    if not storage.exists(image_key):
        try:
            with tempfile.TemporaryDirectory(prefix="miya-page-") as directory:
                source = Path(directory) / "log.pdf"
                source.write_bytes(pdf.body)
                subprocess.run(
                    [
                        settings().pdf_renderer,
                        "-f",
                        "1",
                        "-l",
                        "2",
                        "-scale-to",
                        "1800",
                        "-png",
                        str(source),
                        str(Path(directory) / "page"),
                    ],
                    check=True,
                    capture_output=True,
                    timeout=45,
                )
                pages = sorted(Path(directory).glob("page-*.png"))
                if len(pages) != 1:
                    raise HTTPException(409, "版式出现额外分页，请先下载Word核对")
                storage.put(image_key, pages[0].read_bytes(), "image/png")
        except (subprocess.SubprocessError, OSError):
            raise HTTPException(
                503, "页面图像预览暂未完成，请下载Word核对版式"
            ) from None
    return Response(
        storage.read(image_key),
        media_type="image/png",
        headers={"X-Preview-Notice": pdf.headers.get("X-Preview-Notice", "")},
    )
