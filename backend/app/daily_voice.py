import tempfile
from datetime import timedelta
from pathlib import Path

from sqlalchemy import or_, update

from .config import settings
from .db import SessionLocal
from .media import MediaError, Storage, local_transcribe, run_media
from .models import DailyVoice, now, uid


def process_voice():
    with SessionLocal() as db:
        eligible = or_(
            DailyVoice.status == "queued",
            (DailyVoice.status == "processing") & (DailyVoice.lease_until < now()),
        )
        row = (
            db.query(DailyVoice)
            .filter(eligible)
            .order_by(DailyVoice.created_at)
            .first()
        )
        if not row:
            return False
        token = uid()
        claimed = db.execute(
            update(DailyVoice)
            .where(DailyVoice.id == row.id, eligible)
            .values(
                status="processing",
                lease_token=token,
                lease_until=now() + timedelta(minutes=30),
            )
        )
        db.commit()
        if claimed.rowcount != 1:
            return False
        voice_id, key, filename = row.id, row.key, row.filename
    segments, error = [], ""
    try:
        if not settings().local_asr_enabled:
            raise MediaError("本地语音服务待配置，录音已保存，可稍后重试或手动填写")
        with tempfile.TemporaryDirectory(prefix="miya-voice-") as directory:
            source = Path(directory) / filename
            source.write_bytes(Storage().read(key))
            wav = Path(directory) / "audio.wav"
            run_media(
                [
                    "ffmpeg",
                    "-v",
                    "error",
                    "-nostdin",
                    "-protocol_whitelist",
                    "file,pipe",
                    "-i",
                    str(source),
                    "-vn",
                    "-ar",
                    "16000",
                    "-ac",
                    "1",
                    str(wav),
                ]
            )
            segments = local_transcribe(wav)
            if not segments:
                raise MediaError("本次未辨认出语音，请回听后重试或人工补录")
    except Exception as problem:
        error = (
            str(problem)
            if isinstance(problem, MediaError)
            else "转写未完成，原录音已保存，可重试"
        )
    with SessionLocal() as db:
        db.execute(
            update(DailyVoice)
            .where(DailyVoice.id == voice_id, DailyVoice.lease_token == token)
            .values(
                status="failed" if error else "ready",
                segments=segments,
                error=error,
                lease_until=None,
            )
        )
        db.commit()
    return True
