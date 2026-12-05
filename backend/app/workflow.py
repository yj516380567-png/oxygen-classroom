import logging
import time
import threading
from datetime import timedelta

from sqlalchemy import or_, update
from sqlalchemy.exc import IntegrityError

from .ai import analyze
from .config import original_media_allowed, settings
from .db import SessionLocal, init_database
from .media import delete_derivatives, prepare_asset
from .models import Asset, Child, Job, Observation, now, uid

logger = logging.getLogger("compass.worker")


def enqueue(db, observation, kind):
    key = f"{observation.id}:{kind}:{observation.version}"
    existing = db.query(Job).filter_by(request_key=key).first()
    if existing:
        if existing.status == "failed":
            existing.status = "queued"
            existing.error = ""
            existing.attempts = 0
            existing.phase = "等待重试"
            existing.updated_at = now()
        return existing
    job = Job(
        observation_id=observation.id,
        kind=kind,
        request_key=key,
        input_version=observation.version,
        phase="等待预处理" if kind == "prepare" else "等待解读",
    )
    try:
        with db.begin_nested():
            db.add(job)
            db.flush()
    except IntegrityError:
        return db.query(Job).filter_by(request_key=key).one()
    return job


def claim_job():
    with SessionLocal() as db:
        eligible = or_(
            Job.status == "queued",
            (Job.status == "running") & (Job.lease_until < now()),
        )
        candidates = (
            db.query(Job.id)
            .filter(eligible, Job.attempts < 3)
            .order_by(Job.created_at)
            .limit(10)
            .all()
        )
        for (job_id,) in candidates:
            token = uid()
            result = db.execute(
                update(Job)
                .where(Job.id == job_id, eligible, Job.attempts < 3)
                .values(
                    status="running",
                    lease_token=token,
                    lease_until=now() + timedelta(seconds=settings().job_lease_seconds),
                    attempts=Job.attempts + 1,
                    updated_at=now(),
                    phase="开始处理",
                )
            )
            db.commit()
            if result.rowcount == 1:
                return job_id, token
        db.execute(
            update(Job)
            .where(Job.status == "running", Job.lease_until < now(), Job.attempts >= 3)
            .values(
                status="failed",
                error="任务多次中断，请检查服务后手动重试",
                phase="需要重试",
            )
        )
        db.commit()
    return None


def still_valid(db, job, token):
    # Lock the observation before the job, matching the order used by teacher edits.
    locked = db.execute(
        update(Observation)
        .where(
            Observation.id == job.observation_id,
            Observation.version == job.input_version,
            Observation.deleted_at.is_(None),
        )
        .values(version=Observation.version)
    )
    if locked.rowcount != 1:
        return False
    db.refresh(job, with_for_update=True)
    observation = db.get(Observation, job.observation_id)
    child = db.get(Child, observation.child_id) if observation else None
    return bool(
        job.status == "running"
        and job.lease_token == token
        and observation
        and not observation.deleted_at
        and child
        and child.consent
        and not child.withdrawn_at
        and observation.version == job.input_version
    )


def cancel_owned_job(db, job_id, token):
    db.execute(
        update(Job)
        .where(Job.id == job_id, Job.lease_token == token, Job.status == "running")
        .values(status="cancelled")
    )
    db.commit()


def progress(db, job, amount, label):
    job.progress = amount
    job.phase = label
    job.updated_at = now()
    db.commit()


def renew_lease(job_id, token, stopped):
    interval = max(1, min(20, settings().job_lease_seconds // 3))
    while not stopped.wait(interval):
        try:
            with SessionLocal() as db:
                changed = db.execute(
                    update(Job)
                    .where(
                        Job.id == job_id,
                        Job.status == "running",
                        Job.lease_token == token,
                    )
                    .values(
                        lease_until=now()
                        + timedelta(seconds=settings().job_lease_seconds)
                    )
                )
                db.commit()
                if changed.rowcount != 1:
                    return
        except Exception:
            logger.warning("Job lease refresh will retry for %s", job_id)


def run_job(job_id, token):
    with SessionLocal() as db:
        job = db.get(Job, job_id)
        if not job or not still_valid(db, job, token):
            if job and job.lease_token == token:
                job.status = "cancelled"
                db.commit()
            return
        observation = db.get(Observation, job.observation_id)
        stopped = threading.Event()
        heartbeat = threading.Thread(
            target=renew_lease, args=(job_id, token, stopped), daemon=True
        )
        heartbeat.start()
        try:
            if job.kind == "prepare":
                assets = db.query(Asset).filter_by(observation_id=observation.id).all()
                for index, asset in enumerate(assets):
                    needs_transcription = (
                        settings().local_asr_enabled
                        and asset.kind in {"audio", "video"}
                        and not asset.transcript
                    )
                    if asset.status == "ready" and not needs_transcription:
                        continue
                    progress(
                        db,
                        job,
                        int(index / max(len(assets), 1) * 80) + 10,
                        "提取画面与本地语音转写",
                    )
                    frames, transcript = prepare_asset(asset)
                    if not still_valid(db, job, token):
                        delete_derivatives(asset.id, frames)
                        cancel_owned_job(db, job.id, token)
                        return
                    asset.frames = frames
                    asset.transcript = transcript
                    asset.privacy_reviewed = False
                    asset.status = "ready"
                    asset.error = ""
                    db.commit()
                observation.stage = "privacy_review"
                observation.privacy_confirmed = False
                observation.version += 1
            else:
                progress(db, job, 20, "检索专业依据与核对材料")
                result, provenance = analyze(db, observation)
                if not still_valid(db, job, token):
                    cancel_owned_job(db, job.id, token)
                    return
                observation.analysis = result
                observation.provenance = {**observation.provenance, **provenance}
                if observation.provenance.get("auto_draft") and result.get("record"):
                    observation.title = result["record"]["title"].strip()
                    observation.activity = result["record"]["activity"]
                observation.stage = "review"
                observation.version += 1
            job.status = "succeeded"
            job.progress = 100
            job.phase = ("材料已准备" if original_media_allowed(observation.class_id) else "材料待隐私校对") if job.kind == "prepare" else "草稿待教师审核"
            job.updated_at = now()
            job.lease_until = None
            db.commit()
        except Exception as error:
            db.rollback()
            job = db.get(Job, job_id)
            if not job or job.status == "cancelled" or job.lease_token != token:
                return
            job.status = "failed"
            job.phase = "需要重试"
            job.error = (
                str(error)
                if isinstance(error, ValueError)
                else "后台处理未完成，请检查服务配置后重试"
            )
            job.updated_at = now()
            db.commit()
            logger.warning("Job %s failed (%s)", job_id, type(error).__name__)
        finally:
            stopped.set()
            heartbeat.join(timeout=1)


def worker_loop():
    settings().validate_production()
    init_database()
    from .office import worker_heartbeat, worker_loop as office_worker
    threading.Thread(target=worker_heartbeat, daemon=True, name='office-heartbeat').start()
    stop_office=threading.Event()
    threading.Thread(target=office_worker,args=(stop_office,),daemon=True,name='office-coordinator').start()
    while True:
        try:
            claimed = claim_job()
            if claimed:
                run_job(*claimed)
            from .daily_delivery import process_next
            from .daily_voice import process_voice

            delivered = process_next()
            transcribed = process_voice()
            from .batch_worker import process_next as process_batch
            batch_processed = process_batch()
            from .table_sync import process_next as process_sync
            synced = process_sync()
            from .growth_books import process_next as process_growth_book
            book_processed = process_growth_book()
            if not claimed and not delivered and not transcribed and not batch_processed and not synced and not book_processed:
                time.sleep(1)
        except Exception:
            logger.exception("Worker polling failed")
            time.sleep(5)


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO)
    worker_loop()
