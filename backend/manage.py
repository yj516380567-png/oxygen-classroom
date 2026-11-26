import argparse
import calendar
import json
from datetime import date
from pathlib import Path

from sqlalchemy import text

from app.ai import CLUES, CLUE_SECTOR, embed
from app.db import SessionLocal, init_database
from app.models import Child, Classroom, Knowledge, Observation, Teacher, as_utc, now
from app.routes import purge_observation


def import_data(db, data):
    counts = {
        "classes": 0,
        "teachers": 0,
        "children": 0,
        "knowledge": 0,
        "observations": 0,
    }
    for entry in data.get("classes", []):
        row = db.get(Classroom, entry["id"])
        if row is None:
            row = Classroom(id=entry["id"], name=entry["name"])
            db.add(row)
        else:
            row.name = entry["name"]
        counts["classes"] += 1
    db.flush()
    for entry in data.get("teachers", []):
        if entry["role"] not in {"teacher", "reviewer", "admin", "viewer"}:
            raise ValueError("教师角色无效")
        if any(not db.get(Classroom, class_id) for class_id in entry["class_ids"]):
            raise ValueError("请先导入教师对应的班级")
        row = db.get(Teacher, entry["id"])
        if row is None:
            row = Teacher(id=entry["id"])
            db.add(row)
        for key in ["name", "ding_user_id", "role", "class_ids"]:
            setattr(row, key, entry[key])
        counts["teachers"] += 1
    for entry in data.get("children", []):
        if not db.get(Classroom, entry["class_id"]):
            raise ValueError("请先导入幼儿对应的班级")
        row = db.get(Child, entry["id"])
        if row and row.withdrawn_at:
            raise ValueError("已退出幼儿须重新办理知情同意后使用新的入组记录")
        if row is None:
            row = Child(id=entry["id"])
            db.add(row)
        for key in ["class_id", "code", "name"]:
            setattr(row, key, entry[key])
        row.consent = entry.get("consent") is True
        row.display_consent = entry.get("display_consent") is True
        counts["children"] += 1
    for entry in data.get("knowledge", []):
        if entry["clue"] not in CLUES or CLUE_SECTOR[entry["clue"]] != entry["sector"]:
            raise ValueError("知识条目须匹配罗盘线索和扇区")
        if not all(entry.get(key) for key in ["quote", "source", "version"]):
            raise ValueError("知识条目需要原文、出处和版本")
        row = db.get(Knowledge, entry["id"])
        if row is None:
            row = Knowledge(id=entry["id"])
            db.add(row)
        for key in ["title", "sector", "clue", "quote", "source", "version"]:
            setattr(row, key, entry[key])
        row.locator = entry.get("locator", "")
        row.verified = entry.get("verified") is True
        row.embedding = []
        db.flush()
        if db.bind.dialect.name == "postgresql":
            db.execute(
                text("UPDATE knowledge SET embedding_vector=NULL WHERE id=:id"),
                {"id": row.id},
            )
        counts["knowledge"] += 1
    db.flush()
    for entry in data.get("observations", []):
        child = db.get(Child, entry["child_id"])
        teacher = db.get(Teacher, entry["teacher_id"])
        if (
            not child
            or not child.consent
            or child.withdrawn_at
            or not teacher
            or child.class_id not in teacher.class_ids
        ):
            raise ValueError("历史记录须关联有采集授权的幼儿和对应教师")
        if not entry.get("source") or not entry.get("observed_at"):
            raise ValueError("历史记录须保留原始日期和来源")
        if db.get(Observation, entry["id"]):
            continue
        from datetime import datetime

        db.add(
            Observation(
                id=entry["id"],
                request_key="import-" + entry["id"],
                class_id=child.class_id,
                child_id=child.id,
                teacher_id=teacher.id,
                title=entry["title"],
                notes=entry.get("notes", ""),
                observed_at=as_utc(datetime.fromisoformat(entry["observed_at"])),
                activity=entry.get("activity", "历史导入"),
                stage="draft",
                source=entry["source"],
                analysis=entry.get("analysis", {}),
                provenance={
                    "imported": True,
                    "original_review_status": entry.get("review_status", "unknown"),
                },
            )
        )
        counts["observations"] += 1
    db.commit()
    return counts


def main():
    parser = argparse.ArgumentParser(description="智能罗盘部署与迁移工具")
    parser.add_argument(
        "command", choices=["init", "import", "index", "purge", "retention"]
    )
    parser.add_argument("--file")
    args = parser.parse_args()
    init_database()
    with SessionLocal() as db:
        if args.command == "import":
            if not args.file:
                parser.error("import requires --file")
            counts = import_data(db, json.loads(Path(args.file).read_text()))
            print(json.dumps(counts, ensure_ascii=False))
        elif args.command == "index":
            for entry in db.query(Knowledge).filter_by(verified=True).all():
                entry.embedding = embed(entry.quote)
                if db.bind.dialect.name == "postgresql":
                    db.execute(
                        text(
                            "UPDATE knowledge SET embedding_vector=CAST(:value AS vector) WHERE id=:id"
                        ),
                        {"value": json.dumps(entry.embedding), "id": entry.id},
                    )
                db.commit()
            print("专业知识索引已更新")
        elif args.command in {"purge", "retention"}:
            from app.config import settings

            if args.command == "retention":
                end = date.fromisoformat(settings().research_end_date)
                month = end.month - 1 + settings().retention_months
                year = end.year + month // 12
                month = month % 12 + 1
                expiry = date(
                    year, month, min(end.day, calendar.monthrange(year, month)[1])
                )
                if now().date() <= expiry:
                    print(f"保存期限至 {expiry}，本次无需到期销毁")
                    return
                for row in (
                    db.query(Observation).filter(Observation.deleted_at.is_(None)).all()
                ):
                    row.deleted_at = now()
                db.commit()
            for row in (
                db.query(Observation).filter(Observation.deleted_at.is_not(None)).all()
            ):
                purge_observation(db, row)
            from app.batches import purge_batch
            from app.models import ObservationBatch
            batches = db.query(ObservationBatch)
            if args.command == "purge":
                batches = batches.filter(ObservationBatch.deleted_at.is_not(None))
            for batch in batches.all():
                purge_batch(db, batch)
            from app.daily import purge_child_daily

            children = db.query(Child)
            if args.command == "purge":
                children = children.filter(Child.withdrawn_at.is_not(None))
            for child in children.all():
                purge_child_daily(db, child)
            db.commit()
            print("关联资料清理完成，备份恢复后须再次执行 purge")
        else:
            print("数据库已初始化")


if __name__ == "__main__":
    main()
