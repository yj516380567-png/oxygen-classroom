"""Durable per-recipient delivery ledger and cross-teacher duplicate protection."""

import hashlib
import tempfile
from datetime import timedelta
from pathlib import Path

from fastapi import HTTPException
from sqlalchemy import update

from .daily import digest, lock_class, validate_snapshot
from .db import SessionLocal
from .dingtalk_bridge import BridgeError, dictionaries, inspect_identity, run_dws
from .media import Storage
from .models import (
    DailyBatch,
    DeliverySlot,
    LogDelivery,
    Teacher,
    TeacherConnection,
    now,
)


def queue_batch(db, teacher, batch):
    lock_class(db, batch.class_id)
    db.refresh(batch)
    if batch.status in {"queued", "sending", "sent", "partial"}:
        return
    if batch.status != "approved" or batch.approved_by != teacher.id:
        raise HTTPException(409, "请先核对并确认本批内容、附件版式和收件人")
    validate_snapshot(db, batch, teacher)
    for document in batch.snapshot["documents"]:
        for recipient in document["recipients"]:
            slot_key = digest(
                [
                    batch.class_id,
                    batch.day,
                    document["child_id"],
                    recipient["recipient_id"],
                ]
            )
            slot = db.get(DeliverySlot, slot_key)
            prior = db.get(LogDelivery, slot.delivery_id) if slot else None
            if prior and prior.status in {"inflight", "submitted", "unknown"}:
                raise HTTPException(409, "同日已有这位家长的投递待核实，请先核实原回执")
            duplicate = bool(
                prior and prior.status in {"pending", "sent"} and not batch.resend
            )
            if batch.resend and prior and prior.status == "pending":
                raise HTTPException(409, "原发送任务仍在排队，请等待完成")
            delivery = LogDelivery(
                batch_id=batch.id,
                child_id=document["child_id"],
                recipient_id=recipient["recipient_id"],
                sender_id=teacher.id,
                slot_key=slot_key,
                status="duplicate" if duplicate else "pending",
            )
            db.add(delivery)
            db.flush()
            if not duplicate:
                if slot:
                    slot.delivery_id = delivery.id
                else:
                    db.add(DeliverySlot(key=slot_key, delivery_id=delivery.id))
    batch.status = "queued"
    batch.version += 1
    db.flush()


def receipt_result(data):
    if any(item.get("success") is False for item in dictionaries(data)) or data.get(
        "error"
    ):
        errors = [item for item in dictionaries(data) if item.get("retryable") is True]
        # Only an explicit non-execution signal makes a write safe to retry.
        not_executed = any(item.get("executed") is False for item in dictionaries(data))
        return (
            "failed" if not_executed else "unknown",
            {},
            bool(errors and not_executed),
            "钉钉返回发送异常，请核对权限及原回执",
        )
    for item in dictionaries(data):
        if item.get("openMessageId"):
            return (
                "sent",
                {
                    key: item[key]
                    for key in ["openMessageId", "openConversationId", "openTaskId"]
                    if item.get(key)
                },
                False,
                "",
            )
    for item in dictionaries(data):
        if item.get("openTaskId"):
            return (
                "submitted",
                {"openTaskId": item["openTaskId"]},
                False,
                "等待钉钉最终回执",
            )
    return "unknown", {}, False, "返回内容未包含可核实的投递回执"


def refresh_batch_status(db, batch):
    statuses = {
        row.status for row in db.query(LogDelivery).filter_by(batch_id=batch.id)
    }
    if statuses & {"inflight", "pending"}:
        batch.status = "sending"
    elif statuses <= {"sent", "duplicate"}:
        batch.status = "sent"
    else:
        batch.status = "partial"


def process_next():
    with SessionLocal() as db:
        expired = (
            db.query(LogDelivery)
            .filter(LogDelivery.status == "inflight", LogDelivery.lease_until < now())
            .all()
        )
        for delivery in expired:
            delivery.status = "unknown"
            delivery.error = "发送过程中服务中断，请先核实钉钉回执"
            refresh_batch_status(db, db.get(DailyBatch, delivery.batch_id))
        db.commit()
        candidate = (
            db.query(LogDelivery)
            .filter_by(status="pending")
            .order_by(LogDelivery.updated_at)
            .first()
        )
        if not candidate:
            return False
        batch = db.get(DailyBatch, candidate.batch_id)
        lock_class(db, batch.class_id)
        # A class has at most one external file send in flight, across all workers.
        active = (
            db.query(LogDelivery)
            .join(DailyBatch, DailyBatch.id == LogDelivery.batch_id)
            .filter(
                DailyBatch.class_id == batch.class_id, LogDelivery.status == "inflight"
            )
            .first()
        )
        if active:
            db.rollback()
            return False
        claimed = db.execute(
            update(LogDelivery)
            .where(LogDelivery.id == candidate.id, LogDelivery.status == "pending")
            .values(
                status="inflight",
                attempts=LogDelivery.attempts + 1,
                lease_until=now() + timedelta(minutes=5),
                updated_at=now(),
            )
        )
        if claimed.rowcount != 1:
            db.rollback()
            return False
        teacher = db.get(Teacher, candidate.sender_id)
        connection = db.get(TeacherConnection, teacher.id)
        try:
            validate_snapshot(db, batch, teacher)
            document = next(
                item
                for item in batch.snapshot["documents"]
                if item["child_id"] == candidate.child_id
            )
            if not any(
                item["recipient_id"] == candidate.recipient_id
                for item in document["recipients"]
            ):
                raise ValueError("收件人核对失败")
            profile = connection.profile
            content = Storage().read(document["key"])
            if hashlib.sha256(content).hexdigest() != document["sha256"]:
                raise ValueError("附件校验失败，请重新生成并审核")
            delivery_id, request_id = candidate.id, candidate.request_id
            batch.status = "sending"
            db.commit()
        except Exception as error:
            candidate.status = "failed"
            candidate.error = (
                str(error.detail)
                if isinstance(error, HTTPException)
                else "批次或附件核验失败，请重新生成并审核"
            )
            refresh_batch_status(db, batch)
            db.commit()
            return True
    with SessionLocal() as db:
        batch = db.get(DailyBatch, batch.id)
        if not batch:
            return True
        lock_class(db, batch.class_id)
        delivery = db.get(LogDelivery, delivery_id)
        if not delivery or delivery.status != "inflight":
            return True
        teacher = db.get(Teacher, delivery.sender_id)
        state, receipt, retryable, message = "unknown", {}, False, "发送状态待核实"
        write_started = False
        try:
            if not teacher or not teacher.active:
                raise BridgeError("教师账号已停用")
            validate_snapshot(db, batch, teacher)
            inspect_identity(teacher)
            with tempfile.TemporaryDirectory(prefix="miya-delivery-") as directory:
                filename = "生活观察日志.docx"
                target = Path(directory) / filename
                target.write_bytes(content)
                target.chmod(0o600)
                write_started = True
                data = run_dws(
                    teacher.id,
                    [
                        "chat",
                        "+messages-send",
                        "--as",
                        "user",
                        "--open-dingtalk-id",
                        delivery.recipient_id,
                        "--msg-type",
                        "file",
                        "--file",
                        filename,
                        "--idempotency-key",
                        request_id,
                        "--yes",
                    ],
                    profile=profile,
                    cwd=directory,
                    timeout=180,
                )
                state, receipt, retryable, message = receipt_result(data)
        except Exception as error:
            state = "unknown" if write_started else "failed"
            if isinstance(error, HTTPException):
                message = str(error.detail)
            elif isinstance(error, BridgeError):
                message = str(error)
            else:
                message = (
                    "发送状态待核实"
                    if write_started
                    else "发送前核验失败，请检查本批及本人连接"
                )
        delivery.status = state
        delivery.receipt = receipt
        delivery.retryable = retryable
        delivery.error = message
        delivery.updated_at = now()
        delivery.lease_until = None
        refresh_batch_status(db, batch)
        db.commit()
    return True
