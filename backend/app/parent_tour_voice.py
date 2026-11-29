"""One local voice worker per application process, loaded on the first narration."""
import base64
import binascii
import json
import os
from pathlib import Path
import queue
import re
import subprocess
from threading import Lock, Thread

from .config import settings

WORKER = Path(__file__).resolve().parents[1] / "parent_tour_voice_worker.py"
_lock = Lock()
_process = None
_replies = None


class VoiceError(ValueError):
    pass


def voice_files(teacher_id):
    if not re.fullmatch(r"[A-Za-z0-9_-]{1,64}", teacher_id):
        raise VoiceError("这个老师的音色暂不可用")
    root = settings().parent_tour_voice_path.resolve()
    speaker = root / "voices" / teacher_id
    return root, speaker / "reference.wav", speaker / "reference.txt"


def ready(teacher_id):
    root, audio, transcript = voice_files(teacher_id)
    return all(path.is_file() and path.stat().st_size > 0 for path in (
        root / ".venv/bin/python", root / "model/config.json", audio, transcript,
    ))


def _collect(process, replies):
    try:
        for line in process.stdout:
            replies.put(line)
    finally:
        replies.put(None)


def _close_worker():
    global _process, _replies
    process, _process, _replies = _process, None, None
    if process is not None:
        if process.poll() is None:
            process.kill()
        process.wait()
        process.stdin.close()
        process.stdout.close()


def close():
    with _lock:
        _close_worker()


def synthesize(teacher_id, text):
    global _process, _replies
    if not ready(teacher_id):
        raise VoiceError("老师音色尚未配置，可先阅读本次伴游内容")
    root, audio, transcript = voice_files(teacher_id)
    if not _lock.acquire(timeout=20):
        raise VoiceError("正在生成另一段讲解，请稍等片刻再试")
    try:
        if _process is None or _process.poll() is not None:
            _close_worker()
            env = {key: os.environ[key] for key in ("PATH", "TMPDIR", "LANG") if key in os.environ}
            env["HF_HUB_OFFLINE"] = "1"
            _process = subprocess.Popen(
                [str(root / ".venv/bin/python"), "-u", str(WORKER), str(root / "model")],
                stdin=subprocess.PIPE, stdout=subprocess.PIPE, encoding="utf-8",
                stderr=subprocess.DEVNULL, cwd=root, env=env,
            )
            _replies = queue.Queue()
            Thread(target=_collect, args=(_process, _replies), daemon=True).start()
        message = {"text": text, "reference": str(audio), "transcript": str(transcript)}
        _process.stdin.write(json.dumps(message, ensure_ascii=False) + "\n")
        _process.stdin.flush()
        raw = _replies.get(timeout=90)
        reply = json.loads(raw) if raw else {}
        data = base64.b64decode(reply.get("audio", ""), validate=True)
        if len(data) < 44 or len(data) > 8_000_000 or not data.startswith(b"RIFF"):
            raise VoiceError("本段老师语音生成失败，请重试")
        return data
    except (OSError, ValueError, TypeError, binascii.Error, queue.Empty):
        _close_worker()
        raise VoiceError("老师语音暂未生成，请稍后重试") from None
    finally:
        _lock.release()
