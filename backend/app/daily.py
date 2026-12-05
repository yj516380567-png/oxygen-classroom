"""Daily classroom records, immutable document batches, and review invariants."""

import copy
import hashlib
import json
import tempfile
from datetime import date
from pathlib import Path

from fastapi import HTTPException
from sqlalchemy import update

from .config import settings
from .log_template import deep_merge, read_json, render_one, validate_fields
from .media import Storage
from .models import (
    Child,
    Classroom,
    DailyBatch,
    DailyRecord,
    GuardianBinding,
    GuardianVerification,
    LogDelivery,
    TeacherConnection,
    now,
    uid,
)

MEASUREMENTS = ("temperature_morning", "temperature_noon", "stool_count")
MEASUREMENT_LABELS = {
    "temperature_morning": "晨检体温",
    "temperature_noon": "午检体温",
    "stool_count": "大便次数",
}
ACTIVE_DELIVERIES = {"pending", "inflight", "submitted", "unknown"}
DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"


def digest(value):
    return hashlib.sha256(
        json.dumps(
            value, ensure_ascii=False, sort_keys=True, separators=(",", ":")
        ).encode()
    ).hexdigest()


def check_day(value):
    try:
        if date.fromisoformat(value).isoformat() != value:
            raise ValueError()
    except (ValueError, TypeError):
        raise HTTPException(422, "日期须为YYYY-MM-DD") from None
    return value


def defaults():
    result = read_json(settings().classroom_assets_path / "defaults.json")
    result["temperature_morning"] = ""
    result["temperature_noon"] = ""
    result["stool_count"] = None
    return result


def merge_observed_fields(fields, changes):
    deep_merge(fields, changes)
    for category in ('health', 'emotion'):
        if category in changes and '其他' not in fields[category]:
            fields[f'{category}_other'] = ''
    return fields


def validate_record(fields, measurements):
    if set(measurements) != set(MEASUREMENTS):
        raise HTTPException(422, "请核对晨检、午检及大便次数的记录来源")
    for field in MEASUREMENTS:
        state = measurements[field]
        if state not in {"pending", "measured", "unmeasured"}:
            raise HTTPException(422, "记录来源无效")
        empty = None if field == "stool_count" else ""
        if state == "measured" and fields[field] in {None, ""}:
            raise HTTPException(422, "实录项目需要填写实际数值")
        if state != "measured" and fields[field] != empty:
            raise HTTPException(422, "待补或未测项目应留空")
    try:
        validate_fields(fields)
    except (ValueError, KeyError, TypeError) as error:
        raise HTTPException(
            422, str(error) if isinstance(error, ValueError) else "记录字段不完整"
        ) from None


def lock_class(db, class_id):
    db.execute(
        update(Classroom).where(Classroom.id == class_id).values(name=Classroom.name)
    )


def ensure_editable(db, class_id, day=None):
    query = (
        db.query(LogDelivery)
        .join(DailyBatch, DailyBatch.id == LogDelivery.batch_id)
        .filter(
            DailyBatch.class_id == class_id, LogDelivery.status.in_(ACTIVE_DELIVERIES)
        )
    )
    if day:
        query = query.filter(DailyBatch.day == day)
    if query.first():
        raise HTTPException(409, "本批仍有发送任务或待核实回执，请先完成处理")


def invalidate(db, class_id, day=None):
    query = db.query(DailyBatch).filter(
        DailyBatch.class_id == class_id,
        DailyBatch.status.in_(["review", "approved", "partial"]),
    )
    if day:
        query = query.filter(DailyBatch.day == day)
    for batch in query.all():
        batch.status = "superseded"
        batch.version += 1


def roster(db, class_id):
    return (
        db.query(Child)
        .filter_by(class_id=class_id)
        .filter(Child.withdrawn_at.is_(None))
        .order_by(Child.code)
        .all()
    )


def record_view(child, row):
    return {
        "id": row.id if row else None,
        "child_id": child.id,
        "name": child.name,
        "code": child.code,
        "version": row.version if row else 0,
        "attendance": row.attendance if row else "unconfirmed",
        "fields": row.fields if row else defaults(),
        "measurements": row.measurements
        if row
        else dict.fromkeys(MEASUREMENTS, "pending"),
        "notes": row.notes if row else "",
    }


def records_for_day(db, class_id, day):
    by_child = {
        row.child_id: row
        for row in db.query(DailyRecord).filter_by(class_id=class_id, day=day)
    }
    return [
        record_view(child, by_child.get(child.id)) for child in roster(db, class_id)
    ]


def save_record(db, teacher, child, day, body):
    lock_class(db, child.class_id)
    ensure_editable(db, child.class_id, day)
    row = db.query(DailyRecord).filter_by(child_id=child.id, day=day).first()
    version = row.version if row else 0
    if body.version != version:
        raise HTTPException(409, "记录已被其他教师修改，请刷新后核对")
    if body.attendance not in {"present", "absent", "unconfirmed"}:
        raise HTTPException(422, "出勤状态无效")
    fields = defaults()
    try:
        deep_merge(fields, body.fields)
    except ValueError as error:
        raise HTTPException(422, str(error)) from None
    validate_record(fields, body.measurements)
    if row is None:
        row = DailyRecord(class_id=child.class_id, child_id=child.id, day=day)
        db.add(row)
    row.fields = fields
    row.measurements = body.measurements
    row.attendance = body.attendance
    row.notes = body.notes
    row.edited_by = teacher.id
    row.updated_at = now()
    row.version = version + 1
    invalidate(db, child.class_id, day)
    db.flush()
    return row


def guardian_views(db, teacher, class_id):
    connection = db.get(TeacherConnection, teacher.id)
    verifications = {
        item.binding_id: item
        for item in db.query(GuardianVerification).filter_by(teacher_id=teacher.id)
    }
    result = []
    for child in roster(db, class_id):
        guardians = []
        for binding in (
            db.query(GuardianBinding)
            .filter_by(child_id=child.id)
            .order_by(GuardianBinding.name)
        ):
            verified = verifications.get(binding.id)
            ready = bool(
                connection
                and connection.status == "ready"
                and verified
                and verified.generation == connection.generation
                and verified.binding_version == binding.version
            )
            guardians.append(
                {
                    "id": binding.id,
                    "name": binding.name,
                    "relationship": binding.relationship,
                    "enabled": binding.enabled,
                    "version": binding.version,
                    "verified": ready,
                    "source": binding.source,
                }
            )
        result.append(
            {
                "child_id": child.id,
                "name": child.name,
                "code": child.code,
                "guardians": guardians,
            }
        )
    return result


def batch_snapshot(db, teacher, class_id, day, batch_id, child_ids=None):
    records = records_for_day(db, class_id, day)
    if child_ids is not None:
        known = {record["child_id"] for record in records}
        if (
            not child_ids
            or len(set(child_ids)) != len(child_ids)
            or not set(child_ids) <= known
        ):
            raise HTTPException(422, "请选择本班需要生成的幼儿")
        records = [record for record in records if record["child_id"] in child_ids]
    guardian_map = {
        item["child_id"]: item["guardians"]
        for item in guardian_views(db, teacher, class_id)
    }
    documents, blockers, absent = [], [], []
    for record in records:
        if record["attendance"] == "absent":
            absent.append(record["name"])
            continue
        if record["attendance"] != "present":
            blockers.append(f"{record['name']}的出勤待确认")
            continue
        recipients = []
        issues = []
        for guardian in guardian_map[record["child_id"]]:
            if guardian["enabled"]:
                binding = db.get(GuardianBinding, guardian["id"])
                recipients.append({**guardian, "recipient_id": binding.recipient_id})
                if not guardian["verified"]:
                    issues.append(f"{guardian['name']}待当前教师账号核验")
        if not recipients:
            issues.append("家长关系待绑定或启用")
        for field, state in record["measurements"].items():
            if state == "pending":
                issues.append(f"{MEASUREMENT_LABELS[field]}待补")
        documents.append(
            {
                **record,
                "recipients": recipients,
                "issues": issues,
                "key": f"daily/{batch_id}/{record['child_id']}.docx",
            }
        )
    return {
        "documents": documents,
        "absent": absent,
        "blockers": blockers,
        "selected_child_ids": child_ids,
        "record_versions": {
            record["child_id"]: record["version"] for record in records
        },
        "template_sha256": hashlib.sha256(
            (settings().classroom_assets_path / "single-form.docx").read_bytes()
        ).hexdigest(),
        "teacher_name": teacher.name,
        "source": "米芽班教师工作台",
    }


def create_batch(
    db, teacher, class_id, day, request_key, resend=False, reason="", child_ids=None
):
    lock_class(db, class_id)
    previous = (
        db.query(DailyBatch)
        .filter_by(teacher_id=teacher.id, request_key=request_key)
        .first()
    )
    if previous:
        if (
            previous.day != day
            or previous.class_id != class_id
            or previous.resend != resend
            or previous.snapshot.get("selected_child_ids") != child_ids
        ):
            raise HTTPException(409, "重复请求的内容不一致")
        return previous
    ensure_editable(db, class_id, day)
    if resend and len(reason.strip()) < 4:
        raise HTTPException(422, "请填写本批修订重发原因")
    batch_id = uid()
    snapshot = batch_snapshot(db, teacher, class_id, day, batch_id, child_ids)
    if not snapshot["documents"]:
        raise HTTPException(422, "请先确认到园幼儿并保存记录")
    snapshot["resend_reason"] = reason
    storage = Storage()
    written = []
    try:
        with tempfile.TemporaryDirectory() as directory:
            for document in snapshot["documents"]:
                target = Path(directory) / f"{document['code']}.docx"
                render_one(
                    target, document["name"], teacher.name, day, document["fields"]
                )
                content = target.read_bytes()
                document["sha256"] = hashlib.sha256(content).hexdigest()
                storage.put(document["key"], content, DOCX_MIME)
                written.append(document["key"])
        connection = db.get(TeacherConnection, teacher.id)
        row = DailyBatch(
            id=batch_id,
            class_id=class_id,
            teacher_id=teacher.id,
            day=day,
            request_key=request_key,
            snapshot=snapshot,
            review_hash=digest(snapshot),
            connection_generation=connection.generation if connection else "",
            resend=resend,
        )
        db.add(row)
        db.flush()
        return row
    except Exception:
        for key in written:
            storage.delete(key)
        raise


def validate_snapshot(db, batch, teacher, *, require_connection=True):
    if batch.teacher_id != teacher.id:
        raise HTTPException(403, "请由生成本批的教师审核并发送")
    if (
        batch.status in {"history", "superseded"}
        or digest(batch.snapshot) != batch.review_hash
    ):
        raise HTTPException(409, "本批已失效，请重新生成预览")
    current = records_for_day(db, batch.class_id, batch.day)
    if batch.snapshot.get("selected_child_ids") is not None:
        current = [
            record
            for record in current
            if record["child_id"] in batch.snapshot["selected_child_ids"]
        ]
    if {row["child_id"]: row["version"] for row in current} != batch.snapshot[
        "record_versions"
    ]:
        raise HTTPException(409, "生活记录已有变更，请重新生成预览")
    if batch.snapshot["blockers"] or any(
        document["issues"] for document in batch.snapshot["documents"]
    ):
        raise HTTPException(409, "请先处理本批待补、出勤及家长核验事项，再重新生成")
    if require_connection:
        connection = db.get(TeacherConnection, teacher.id)
        if (
            not connection
            or connection.status != "ready"
            or connection.generation != batch.connection_generation
        ):
            raise HTTPException(409, "请完成本人钉钉授权并重新生成本批预览")
    for document in batch.snapshot["documents"]:
        child = db.get(Child, document["child_id"])
        if not child or child.withdrawn_at:
            raise HTTPException(409, "本批幼儿信息已有变更")
        for recipient in document["recipients"]:
            binding = db.get(GuardianBinding, recipient["id"])
            if (
                not binding
                or not binding.enabled
                or binding.version != recipient["version"]
            ):
                raise HTTPException(409, "家长关系已有变更，请重新生成预览")


def batch_view(db, batch):
    snapshot = copy.deepcopy(batch.snapshot)
    for document in snapshot.get("documents", []):
        document["url"] = (
            f"/api/daily/batches/{batch.id}/documents/{document['child_id']}"
        )
        document.pop("key", None)
        for recipient in document.get("recipients", []):
            recipient.pop("recipient_id", None)
    deliveries = [
        {
            "id": item.id,
            "child_id": item.child_id,
            "status": item.status,
            "error": item.error,
            "retryable": item.retryable,
            "attempts": item.attempts,
            "recipient_name": next(
                (
                    r["name"]
                    for doc in batch.snapshot.get("documents", [])
                    for r in doc.get("recipients", [])
                    if r.get("recipient_id") == item.recipient_id
                ),
                "家长",
            ),
            "receipt": item.receipt,
        }
        for item in db.query(LogDelivery)
        .filter_by(batch_id=batch.id)
        .order_by(LogDelivery.id)
    ]
    return {
        "id": batch.id,
        "class_id": batch.class_id,
        "day": batch.day,
        "teacher_id": batch.teacher_id,
        "status": batch.status,
        "version": batch.version,
        "review_hash": batch.review_hash,
        "snapshot": snapshot,
        "resend": batch.resend,
        "deliveries": deliveries,
        "created_at": batch.created_at.isoformat(),
        "approved_at": batch.approved_at.isoformat() if batch.approved_at else None,
    }


def purge_child_daily(db, child):
    """Remove the child's records and files while preserving other children's documents."""
    lock_class(db, child.class_id)
    storage = Storage()
    batches = db.query(DailyBatch).filter_by(class_id=child.class_id).all()
    for batch in batches:
        snapshot = copy.deepcopy(batch.snapshot)
        removed = [
            document
            for document in snapshot.get("documents", [])
            if document["child_id"] == child.id
        ]
        if not removed:
            continue
        for document in removed:
            storage.delete(document["key"])
            storage.delete(f"daily-previews/{document['sha256']}.pdf")
            storage.delete_prefix(f"daily-previews/{document['sha256']}/")
        snapshot["documents"] = [
            document
            for document in snapshot["documents"]
            if document["child_id"] != child.id
        ]
        snapshot["record_versions"].pop(child.id, None)
        snapshot.pop("legacy", None)
        snapshot["absent"] = [
            name for name in snapshot.get("absent", []) if name != child.name
        ]
        snapshot["blockers"] = [
            issue.replace(child.name, "已退出幼儿")
            for issue in snapshot.get("blockers", [])
        ]
        batch.snapshot = snapshot
        batch.review_hash = digest(snapshot)
        batch.status = "superseded"
        batch.version += 1
    from .models import DailyExtraction, DailyVoice, DeliverySlot

    for item in db.query(LogDelivery).filter_by(child_id=child.id):
        db.query(DeliverySlot).filter_by(delivery_id=item.id).delete()
        db.delete(item)
    binding_ids = [
        item.id for item in db.query(GuardianBinding).filter_by(child_id=child.id)
    ]
    db.query(GuardianVerification).filter(
        GuardianVerification.binding_id.in_(binding_ids)
    ).delete(synchronize_session=False)
    db.query(GuardianBinding).filter_by(child_id=child.id).delete()
    db.query(DailyRecord).filter_by(child_id=child.id).delete()
    for extraction in db.query(DailyExtraction).filter_by(class_id=child.class_id):
        extraction.original = extraction.original.replace(child.name, "已退出幼儿")
        output = copy.deepcopy(extraction.result)
        output["updates"] = [
            item for item in output.get("updates", []) if item["child_id"] != child.id
        ]
        extraction.result = output
    # A whole-class spoken report is shared evidence for all children in that class.
    for voice in db.query(DailyVoice).filter_by(class_id=child.class_id):
        storage.delete(voice.key)
        db.delete(voice)
    db.flush()
