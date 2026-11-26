"""Import retained Miya resources into the configured private database, idempotently."""

import argparse
import copy
import hashlib
import json
from pathlib import Path

from app.config import settings
from app.daily import DOCX_MIME, digest
from app.db import SessionLocal, init_database
from app.media import Storage
from app.models import (
    Child,
    Classroom,
    DailyBatch,
    GuardianBinding,
    Teacher,
    LogDelivery,
    DeliverySlot,
)

TEACHERS = [
    ("454415282520952484", "刘宇琳"),
    ("120163052436624824", "金姗霞"),
    ("4508095942851105", "杨眉"),
    ("106662652638207890", "陈雨露"),
]


def import_miya(db, state):
    state = Path(state)
    registry = json.loads((state / "guardians.json").read_text())
    if (
        registry.get("class_name") != "米芽班"
        or len(registry.get("students", [])) != 17
    ):
        raise ValueError("请核对米芽班原始名单")
    if not db.get(Classroom, "miya-class"):
        db.add(Classroom(id="miya-class", name="米芽班"))
    for user_id, name in TEACHERS:
        teacher_id = "miya-teacher-" + user_id
        if not db.get(Teacher, teacher_id):
            db.add(
                Teacher(
                    id=teacher_id,
                    name=name,
                    ding_user_id=user_id,
                    role="teacher",
                    class_ids=["miya-class"],
                )
            )
    if not db.get(Teacher, settings().local_admin_id):
        db.add(
            Teacher(
                id=settings().local_admin_id,
                name="俞坚",
                ding_user_id="5210244013656188",
                role="admin",
                class_ids=["miya-class"],
            )
        )
    db.flush()
    binding_count = 0
    for entry in registry["students"]:
        child_id = "miya-child-" + entry["student_id"]
        child = db.get(Child, child_id)
        if child and child.withdrawn_at:
            continue
        if not child:
            db.add(
                Child(
                    id=child_id,
                    class_id="miya-class",
                    code=entry["student_id"],
                    name=entry["name"],
                    consent=False,
                    display_consent=False,
                )
            )
        for guardian in entry["guardians"]:
            if guardian["recipient_type"] != "openDingTalkId":
                raise ValueError("家长标识类型需要重新核验")
            existing = (
                db.query(GuardianBinding)
                .filter_by(child_id=child_id, recipient_id=guardian["recipient_id"])
                .first()
            )
            if not existing:
                db.add(
                    GuardianBinding(
                        class_id="miya-class",
                        child_id=child_id,
                        name=guardian["name"],
                        relationship=guardian.get("relationship", "家长"),
                        recipient_id=guardian["recipient_id"],
                        source=guardian["source"],
                        scope=guardian["scope"],
                        enabled=guardian.get("enabled", True),
                    )
                )
            binding_count += 1
    db.flush()
    historical = 0
    storage = Storage()
    for manifest in (state / "batches").glob("*/manifest.json"):
        original = json.loads(manifest.read_text())
        batch_id = "legacy-" + original["batch_id"]
        previous = db.get(DailyBatch, batch_id)
        if previous and (
            previous.status != "history"
            or previous.snapshot.get("migration_version") == 2
        ):
            continue
        source_children = [
            db.get(Child, "miya-child-" + item["student_id"])
            for item in original["documents"]
        ]
        if any(child is None or child.withdrawn_at for child in source_children):
            continue
        documents = []
        for item in original["documents"]:
            source = (manifest.parent / item["file"]).resolve()
            if not source.is_relative_to(manifest.parent.resolve()):
                raise ValueError("历史附件路径无效")
            content = source.read_bytes()
            if hashlib.sha256(content).hexdigest() != item["sha256"]:
                raise ValueError("历史附件哈希不匹配")
            child_id = "miya-child-" + item["student_id"]
            key = f"daily/{batch_id}/{child_id}.docx"
            storage.put(key, content, DOCX_MIME)
            documents.append(
                {
                    "child_id": child_id,
                    "name": item["student_name"],
                    "code": item["student_id"],
                    "key": key,
                    "sha256": item["sha256"],
                    "fields": item["fields"],
                    "measurements": item.get(
                        "prefill_sources",
                        {"stool_count": item.get("stool_source", "legacy_unknown")},
                    ),
                    "issues": ["历史草稿，随机预填来源保留，待教师核对"],
                    "recipients": [],
                }
            )
        snapshot = {
            "migration_version": 2,
            "documents": documents,
            "absent": original.get("absent", []),
            "blockers": [],
            "record_versions": {},
            "teacher_name": original["teacher"],
            "legacy": original,
            "source": str(manifest),
        }
        batch = previous or DailyBatch(
            id=batch_id,
            class_id="miya-class",
            teacher_id=settings().local_admin_id,
            day=original["date"],
            request_key=batch_id,
            status="history",
        )
        batch.snapshot = snapshot
        batch.review_hash = digest(snapshot)
        batch.approval = json.dumps(original.get("approval"), ensure_ascii=False)
        db.add(batch)
        db.flush()
        import_historical_receipts(db, batch, original)
        historical += 1
    db.commit()
    return {
        "class": "米芽班",
        "children": 17,
        "teachers": 4,
        "guardian_bindings": binding_count,
        "historical_batches_imported": historical,
    }


def import_historical_receipts(db, batch, original):
    snapshot = copy.deepcopy(batch.snapshot)
    # The retained adapter identifies the administrator as the old sending account.
    # The form's teacher name is retained separately from that sending identity.
    sender = settings().local_admin_id
    for source in original["documents"]:
        child_id = "miya-child-" + source["student_id"]
        document = next(
            item for item in snapshot["documents"] if item["child_id"] == child_id
        )
        document["recipients"] = []
        for guardian in source.get("recipients", []):
            binding = (
                db.query(GuardianBinding)
                .filter_by(child_id=child_id, recipient_id=guardian["recipient_id"])
                .first()
            )
            document["recipients"].append(
                {
                    "id": binding.id if binding else "historical-binding",
                    "name": guardian["name"],
                    "relationship": guardian.get("relationship", "家长"),
                    "recipient_id": guardian["recipient_id"],
                    "version": binding.version if binding else 1,
                    "verified": False,
                    "enabled": guardian.get("enabled", True),
                }
            )
            identity = digest(
                [
                    guardian["scope"],
                    guardian["recipient_type"],
                    guardian["recipient_id"],
                ]
            )[:20]
            entry = original.get("delivery", {}).get(
                source["student_id"] + "-" + identity
            )
            if not entry or entry.get("status") not in {
                "sent",
                "failed",
                "unknown",
                "inflight",
                "submitted",
            }:
                continue
            existing = (
                db.query(LogDelivery)
                .filter_by(
                    batch_id=batch.id,
                    child_id=child_id,
                    recipient_id=guardian["recipient_id"],
                )
                .first()
            )
            if existing:
                continue
            slot_key = digest(
                [batch.class_id, batch.day, child_id, guardian["recipient_id"]]
            )
            delivery = LogDelivery(
                batch_id=batch.id,
                child_id=child_id,
                recipient_id=guardian["recipient_id"],
                sender_id=sender,
                slot_key=slot_key,
                status="unknown" if entry["status"] == "inflight" else entry["status"],
                attempts=entry.get("attempts", 0),
                receipt={
                    "historical": True,
                    "source_status": entry["status"],
                    "evidence": entry.get("evidence", ""),
                },
            )
            db.add(delivery)
            db.flush()
            slot = db.get(DeliverySlot, slot_key)
            if not slot:
                db.add(DeliverySlot(key=slot_key, delivery_id=delivery.id))
    batch.snapshot = snapshot
    batch.review_hash = digest(snapshot)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--state", required=True)
    args = parser.parse_args()
    if settings().app_mode == "demo":
        raise SystemExit("请先切换至独立的local或production数据库")
    init_database()
    with SessionLocal() as db:
        print(json.dumps(import_miya(db, args.state), ensure_ascii=False))
