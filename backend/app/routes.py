import copy
import hashlib
import tempfile
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Literal

from fastapi import (
    APIRouter,
    Depends,
    File,
    HTTPException,
    Request,
    Response,
    UploadFile,
)
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field
from sqlalchemy import update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from .ai import CLUES, SECTORS, evidence_input, validate_analysis
from .config import original_media_allowed, settings
from .db import get_db
from .learning_methods import preserve_references
from .media import (
    ALLOWED_EXTENSIONS,
    MediaError,
    Storage,
    delete_asset,
    inspect_media,
    masked_image,
)
from .models import (
    Asset,
    Child,
    Classroom,
    DisplayMaterial,
    Job,
    Knowledge,
    LoginSession,
    Observation,
    SupportAction,
    Teacher,
    as_utc,
    now,
    uid,
)
from .reporting import export_pdf, export_png
from .security import (
    audit,
    current_teacher,
    dingtalk_user,
    dingtalk_identity,
    dingtalk_class_mapping,
    issue_session,
    redact,
    require_class,
    require_editor,
)
from .workflow import enqueue

router = APIRouter(prefix="/api")


class LoginInput(BaseModel):
    code: str = Field(min_length=1, max_length=2048)


class ObservationInput(BaseModel):
    request_key: str = Field(min_length=8, max_length=100)
    child_id: str
    title: str | None = Field(default=None, min_length=1, max_length=200)
    activity: str = Field(default="区域游戏", max_length=100)
    observed_at: datetime | None = None
    notes: str = Field(default="", max_length=20000)
    auto_draft: bool = False
    subject_hint: str = Field(default="", max_length=1000)


class ObservationEdit(BaseModel):
    version: int
    title: str = Field(min_length=1, max_length=200)
    notes: str = Field(max_length=20000)
    display_opt_in: bool = False


class VersionInput(BaseModel):
    version: int


class PrivacyInput(BaseModel):
    version: int
    confirmed: bool


class Mask(BaseModel):
    x: float = Field(ge=0, le=1)
    y: float = Field(ge=0, le=1)
    width: float = Field(ge=0, le=1)
    height: float = Field(ge=0, le=1)


class Segment(BaseModel):
    start: float = Field(ge=0)
    end: float = Field(ge=0)
    text: str = Field(max_length=4000)
    speaker: str = Field(default="幼儿", max_length=50)
    confirmed: bool = False


class AssetPrivacyInput(BaseModel):
    version: int
    masks: list[list[Mask]]
    transcript: list[Segment] = Field(default_factory=list, max_length=300)
    confirmed: bool


class ReviewInput(BaseModel):
    version: int
    analysis: dict
    review_seconds: int = Field(default=0, ge=0, le=86400)
    display_opt_in: bool = False


class ActionInput(BaseModel):
    index: int = Field(ge=0)
    due_at: datetime


class FollowupInput(BaseModel):
    status: Literal["planned", "in_progress", "completed"]
    response: str = Field(default="", max_length=10000)
    followup_observation_id: str | None = None


class MaterialInput(BaseModel):
    observation_id: str
    kind: Literal["story", "bubble", "label"]
    title: str = Field(min_length=1, max_length=200)
    body: str = Field(min_length=1, max_length=6000)
    child_quote: str = Field(default="", max_length=1000)


class MaterialEdit(BaseModel):
    version: int
    title: str = Field(min_length=1, max_length=200)
    body: str = Field(min_length=1, max_length=6000)
    child_quote: str = Field(default="", max_length=1000)


def iso(value):
    return value.replace(tzinfo=timezone.utc).isoformat() if value else None


def child_data(child):
    return {
        "id": child.id,
        "class_id": child.class_id,
        "code": child.code,
        "name": child.name,
        "consent": child.consent,
        "display_consent": child.display_consent,
        "withdrawn": bool(child.withdrawn_at),
    }


def asset_data(asset):
    return {
        "id": asset.id,
        "kind": asset.kind,
        "filename": asset.filename,
        "duration": asset.duration,
        "status": asset.status,
        "error": asset.error,
        "privacy_reviewed": asset.privacy_reviewed,
        "url": f"/api/assets/{asset.id}/content",
        "transcript": asset.transcript,
        "frames": [
            {
                "time": frame["time"],
                "masks": frame["masks"],
                "raw_url": f"/api/assets/{asset.id}/frames/{index}?variant=raw",
                "safe_url": f"/api/assets/{asset.id}/frames/{index}?variant=safe",
            }
            for index, frame in enumerate(asset.frames)
        ],
    }


_UNSET = object()


def observation_data(db, row, detail=False, *, teacher=None, sync_entry=_UNSET, sync_setup=None):
    from .table_sync import SyncEntry, observation_state, observation_sync_detail, setup_state

    child = db.get(Child, row.child_id)
    resolved_setup = sync_setup or setup_state(row.class_id)
    resolved_entry = (
        db.get(SyncEntry, ('observation', row.id))
        if (sync_entry is _UNSET and row.stage == 'confirmed')
        else (None if sync_entry is _UNSET else sync_entry)
    )
    data = {
        "id": row.id,
        "class_id": row.class_id,
        "child_id": row.child_id,
        "child_name": child.name if child else "已移除",
        "child_code": child.code if child else "",
        "title": row.title,
        "activity": row.activity,
        "observed_at": iso(row.observed_at),
        "created_at": iso(row.created_at),
        "stage": row.stage,
        "version": row.version,
        "notes": row.notes,
        "privacy_confirmed": row.privacy_confirmed,
        "original_media": original_media_allowed(row.class_id),
        "display_opt_in": row.display_opt_in,
        "analysis": row.analysis,
        "provenance": row.provenance,
        "reviewed_at": iso(row.reviewed_at),
        "review_seconds": row.review_seconds,
        "revision_count": row.revision_count,
        "source": row.source,
        "assets": [
            asset_data(asset)
            for asset in observation_assets(db, row)
        ],
    }
    if row.stage == 'confirmed':
        data['table_sync'] = observation_state(db, row, entry=resolved_entry, setup=resolved_setup)
    data['table_sync_detail'] = observation_sync_detail(
        db, row, teacher, entry=resolved_entry, setup=resolved_setup, child=child
    )
    if detail:
        data["safe_notes"] = redact(row.notes, db)
        data["jobs"] = [
            {
                "id": job.id,
                "kind": job.kind,
                "status": job.status,
                "progress": job.progress,
                "phase": job.phase,
                "error": job.error,
                "attempts": job.attempts,
            }
            for job in db.query(Job)
            .filter_by(observation_id=row.id)
            .order_by(Job.created_at.desc())
            .all()
        ]
    return data


def observation_assets(db, row):
    if row.provenance.get("batch_id"):
        from .batches import shared_media_for
        return shared_media_for(db, row)
    return db.query(Asset).filter_by(observation_id=row.id).all()


def get_observation(db, teacher, observation_id):
    row = db.get(Observation, observation_id)
    if not row or row.deleted_at:
        raise HTTPException(404, "观察记录不存在")
    require_class(teacher, row.class_id)
    child = db.get(Child, row.child_id)
    if not child or child.withdrawn_at:
        raise HTTPException(410, "该幼儿已退出，关联资料已停止访问")
    return row


def bump_version(db, row, version):
    result = db.execute(
        update(Observation)
        .where(
            Observation.id == row.id,
            Observation.version == version,
            Observation.deleted_at.is_(None),
        )
        .values(version=version + 1)
    )
    if result.rowcount != 1:
        raise HTTPException(
            409, "记录已被更新，请刷新后继续，当前修改尚未覆盖他人的内容"
        )
    db.refresh(row)
    db.query(Job).filter(
        Job.observation_id == row.id, Job.status.in_(["queued", "running"])
    ).update(
        {"status": "cancelled", "phase": "材料已更新，原任务已取消"},
        synchronize_session=False,
    )


def assert_collection(db, child_id, teacher):
    child = db.get(Child, child_id)
    if not child:
        raise HTTPException(404, "幼儿不存在")
    require_class(teacher, child.class_id)
    if not child.consent or child.withdrawn_at:
        raise HTTPException(403, "请先落实家长采集授权")
    return child


def display_allowed(db, observation):
    child = db.get(Child, observation.child_id)
    if observation.stage != "confirmed":
        raise HTTPException(409, "请先完成教师审核")
    if (
        not child
        or not child.consent
        or not child.display_consent
        or child.withdrawn_at
        or not observation.display_opt_in
    ):
        raise HTTPException(403, "展示需要家长授权及本次幼儿自愿参与确认")
    return child


@router.get("/health")
def health():
    return {"status": "ok", "service": "smart-compass"}


@router.get("/config")
def config(db: Session = Depends(get_db)):
    value = settings()
    return {
        "mode": value.app_mode,
        "ui_notice": value.ui_notice,
        "ai_mode": value.ai_mode,
        "corp_id": value.dingtalk_corp_id,
        "agent_id": value.dingtalk_agent_id,
        "model_configured": (__import__('app.codex_engine', fromlist=['availability']).availability()['available'] if value.text_provider == 'codex' else bool(value.moonshot_api_key if value.text_provider == "moonshot" else value.dashscope_api_key)),
        "text_model": value.text_model,
        "text_provider": value.text_provider,
        "knowledge_verified_count": db.query(Knowledge).filter_by(verified=True).count(),
        "asr_enabled": value.local_asr_enabled,
        "max_media_mb": value.max_media_mb,
        "original_media_class_id": value.original_media_class_id,
        "max_media_seconds": value.max_media_seconds,
        "sectors": SECTORS,
    }


@router.post("/auth/demo")
def demo_login(response: Response, request: Request, db: Session = Depends(get_db)):
    if settings().app_mode != "demo":
        raise HTTPException(404)
    teacher = db.get(Teacher, "demo-teacher")
    if not teacher:
        raise HTTPException(503, "示例数据尚未初始化")
    csrf = issue_session(db, teacher, response)
    return {"csrf_token": csrf}


@router.post("/auth/dingtalk")
def login(body: LoginInput, response: Response, db: Session = Depends(get_db)):
    mapping = dingtalk_class_mapping()
    if mapping:
        user_id, departments = dingtalk_identity(body.code, with_departments=True)
    else:
        user_id, departments = dingtalk_user(body.code), []
    teacher = db.query(Teacher).filter_by(ding_user_id=user_id, active=True).first()
    if not teacher:
        raise HTTPException(403, "钉钉身份已验证，当前账号尚未开通工作台")
    scope = None
    if mapping:
        permitted = set(teacher.class_ids or mapping.values())
        scope = list(dict.fromkeys(
            mapping[department] for department in departments
            if department in mapping and mapping[department] in permitted
            and db.get(Classroom, mapping[department])
        ))
        if not scope:
            raise HTTPException(403, "钉钉部门没有匹配到可访问的班级，请管理员核对映射")
    elif not teacher.class_ids:
        raise HTTPException(403, "钉钉身份已验证，请管理员分配班级后使用")
    csrf = issue_session(db, teacher, response, class_scope=scope)
    audit(db, teacher, "login", teacher.id)
    db.commit()
    return {"csrf_token": csrf}


@router.post("/auth/local")
def local_login(request: Request, response: Response, db: Session = Depends(get_db)):
    value = settings()
    if value.app_mode != "local" or request.client.host not in {"127.0.0.1", "::1", "testclient"}:
        raise HTTPException(403, "本机入口仅供这台电脑使用")
    origin = request.headers.get("origin")
    if origin and origin not in {value.public_base_url.rstrip("/"), "http://127.0.0.1:5173", "http://localhost:5173"}:
        raise HTTPException(403, "请从本机工作台进入")
    teacher = db.get(Teacher, value.local_admin_id)
    if not teacher or not teacher.active:
        raise HTTPException(503, "请先导入米芽班资料")
    csrf = issue_session(db, teacher, response)
    return {"csrf_token": csrf}


@router.get("/auth/me")
def me(
    request: Request, teacher=Depends(current_teacher), db: Session = Depends(get_db)
):
    classrooms = db.query(Classroom).filter(Classroom.id.in_(teacher.class_ids)).all()
    return {
        "id": teacher.id,
        "name": teacher.name,
        "role": teacher.role,
        "classes": [{"id": room.id, "name": room.name} for room in classrooms],
        "csrf_token": request.state.login_session.csrf_token,
    }


@router.post("/auth/logout")
def logout(
    request: Request,
    response: Response,
    teacher=Depends(current_teacher),
    db: Session = Depends(get_db),
):
    db.delete(db.get(LoginSession, request.state.login_session.token_hash))
    db.commit()
    response.delete_cookie(settings().session_cookie_name, path="/")
    return {"ok": True}


@router.get("/children")
def children(
    class_id: str, teacher=Depends(current_teacher), db: Session = Depends(get_db)
):
    require_class(teacher, class_id)
    return [
        child_data(child)
        for child in db.query(Child)
        .filter_by(class_id=class_id)
        .order_by(Child.code)
        .all()
    ]


@router.get("/observations")
def observations(
    class_id: str,
    child_id: str | None = None,
    teacher=Depends(current_teacher),
    db: Session = Depends(get_db),
):
    from .table_sync import SyncEntry, setup_state

    require_class(teacher, class_id)
    query = db.query(Observation).filter(
        Observation.class_id == class_id, Observation.deleted_at.is_(None)
    )
    if child_id:
        query = query.filter(Observation.child_id == child_id)
    sync_setup = setup_state(class_id)
    sync_map = {
        entry.identifier: entry
        for entry in db.query(SyncEntry).filter_by(class_id=class_id, kind='observation').all()
    }
    return [
        observation_data(
            db, row, teacher=teacher, sync_entry=sync_map.get(row.id), sync_setup=sync_setup
        )
        for row in query.order_by(Observation.observed_at.desc(), Observation.created_at.desc()).all()
    ]


@router.post("/observations")
def create_observation(
    body: ObservationInput,
    teacher=Depends(current_teacher),
    db: Session = Depends(get_db),
):
    require_editor(teacher)
    child = assert_collection(db, body.child_id, teacher)
    if not body.auto_draft and body.title is None:
        raise HTTPException(422, "请填写观察标题，或选择由AI整理观察草稿")
    title = body.title or "观察草稿"
    activity = (
        "待AI识别"
        if body.auto_draft and "activity" not in body.model_fields_set
        else body.activity
    )
    input_hash = hashlib.sha256(
        body.model_dump_json(exclude={"request_key"}).encode()
    ).hexdigest()
    existing = (
        db.query(Observation)
        .filter_by(teacher_id=teacher.id, request_key=body.request_key)
        .first()
    )
    if existing:
        original_hash = existing.provenance.get("input_hash")
        same_input = (
            original_hash == input_hash
            if original_hash
            else existing.title == title and existing.notes == body.notes
        )
        if existing.child_id != body.child_id or not same_input:
            raise HTTPException(409, "重复请求的内容已改变，请使用新的记录标识")
        if existing.deleted_at:
            raise HTTPException(410, "原请求对应记录已删除，请重新创建")
        return observation_data(db, existing, True)
    row = Observation(
        request_key=body.request_key,
        child_id=child.id,
        class_id=child.class_id,
        teacher_id=teacher.id,
        title=title,
        notes=body.notes,
        activity=activity,
        provenance={
            "input_hash": input_hash,
            "auto_draft": body.auto_draft,
            "subject_hint": body.subject_hint,
        },
        observed_at=as_utc(body.observed_at) if body.observed_at else now(),
    )
    db.add(row)
    try:
        db.flush()
        audit(db, teacher, "create_observation", row.id)
        db.commit()
    except IntegrityError:
        db.rollback()
        return create_observation(body, teacher, db)
    return observation_data(db, row, True)


@router.get("/observations/{observation_id}")
def observation(
    observation_id: str, teacher=Depends(current_teacher), db: Session = Depends(get_db)
):
    return observation_data(db, get_observation(db, teacher, observation_id), True, teacher=teacher)


@router.patch("/observations/{observation_id}")
def edit_observation(
    observation_id: str,
    body: ObservationEdit,
    teacher=Depends(current_teacher),
    db: Session = Depends(get_db),
):
    require_editor(teacher)
    row = get_observation(db, teacher, observation_id)
    if row.provenance.get("batch_id"):
        raise HTTPException(409, "请从本批结果页修改，新的观察素材请另建一批")
    bump_version(db, row, body.version)
    row.title = body.title
    row.notes = body.notes
    row.display_opt_in = body.display_opt_in
    row.privacy_confirmed = False
    row.stage = "draft"
    row.reviewed_at = None
    audit(db, teacher, "edit_observation", row.id)
    db.commit()
    return observation_data(db, row, True)


@router.post("/observations/{observation_id}/assets")
async def upload_asset(
    observation_id: str,
    version: int,
    file: UploadFile = File(...),
    teacher=Depends(current_teacher),
    db: Session = Depends(get_db),
):
    require_editor(teacher)
    row = get_observation(db, teacher, observation_id)
    if row.provenance.get("batch_id"):
        raise HTTPException(409, "共享素材请从批量观察入口管理")
    assert_collection(db, row.child_id, teacher)
    filename = Path(file.filename or "material").name
    if "\x00" in filename or len(filename) > 255:
        raise HTTPException(422, "文件名无效，请使用简短的普通文件名")
    if Path(filename).suffix.lower() not in ALLOWED_EXTENSIONS:
        raise HTTPException(
            422, "请选择 JPEG、PNG、WEBP、MP4、MOV、MP3、M4A、WAV 或 WEBM 材料"
        )
    if db.query(Asset).filter_by(observation_id=row.id).count() >= 10:
        raise HTTPException(422, "每条观察最多添加10份材料")
    with tempfile.TemporaryDirectory(prefix="compass-upload-") as directory:
        path = Path(directory) / filename
        digest = hashlib.sha256()
        size = 0
        with path.open("wb") as output:
            while chunk := await file.read(1024 * 1024):
                size += len(chunk)
                if size > settings().max_media_mb * 1024 * 1024:
                    raise HTTPException(
                        413, f"单份文件须小于 {settings().max_media_mb}MB"
                    )
                output.write(chunk)
                digest.update(chunk)
        existing = (
            db.query(Asset)
            .filter_by(observation_id=row.id, sha256=digest.hexdigest())
            .first()
        )
        if existing:
            return observation_data(db, row, True)
        try:
            kind, mime, duration = inspect_media(path)
        except (ValueError, OSError):
            raise HTTPException(
                422, "文件无法读取、格式不支持或音视频超过3分钟"
            ) from None
        bump_version(db, row, version)
        asset_id = uid()
        key = f"{asset_id}/original{path.suffix.lower()}"
        storage = Storage()
        storage.put_file(key, path, mime)
        db.add(
            Asset(
                id=asset_id,
                observation_id=row.id,
                filename=filename,
                kind=kind,
                mime=mime,
                key=key,
                duration=duration,
                sha256=digest.hexdigest(),
            )
        )
        row.privacy_confirmed = False
        row.stage = "draft"
        row.reviewed_at = None
        audit(db, teacher, "upload_asset", row.id, kind=kind, bytes=size)
        try:
            db.commit()
        except Exception:
            db.rollback()
            storage.delete(key)
            raise
    return observation_data(db, row, True)


@router.post("/observations/{observation_id}/prepare")
def prepare(
    observation_id: str,
    body: VersionInput,
    teacher=Depends(current_teacher),
    db: Session = Depends(get_db),
):
    require_editor(teacher)
    row = get_observation(db, teacher, observation_id)
    if row.provenance.get("batch_id"):
        raise HTTPException(409, "请从批量观察入口处理本批素材")
    assert_collection(db, row.child_id, teacher)
    if row.version != body.version:
        raise HTTPException(409, "记录已更新，请刷新")
    if row.stage == "confirmed":
        raise HTTPException(409, "请先编辑记录，再重新处理材料")
    if (
        db.query(Job)
        .filter(
            Job.observation_id == row.id,
            Job.kind == "analyze",
            Job.status.in_(["queued", "running"]),
        )
        .first()
    ):
        raise HTTPException(409, "解读任务正在运行，请等待完成或先编辑记录")
    row.privacy_confirmed = False
    if not db.query(Asset).filter_by(observation_id=row.id).count():
        row.stage = "privacy_review"
    else:
        enqueue(db, row, "prepare")
        row.stage = "processing"
    db.commit()
    return observation_data(db, row, True)


def get_asset(db, teacher, asset_id):
    asset = db.get(Asset, asset_id)
    if not asset:
        from .models import BatchMedia
        from .batches import get_batch
        asset = db.get(BatchMedia, asset_id)
        if not asset or asset.status == "removed":
            raise HTTPException(404, "材料不存在")
        return asset, get_batch(db, teacher, asset.batch_id)
    return asset, get_observation(db, teacher, asset.observation_id)


def private_content(key, mime, request):
    storage = Storage()
    headers = {
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
    }
    if not storage.client:
        return FileResponse(storage.path(key), media_type=mime, headers=headers)
    data = storage.read(key)
    requested = request.headers.get("range")
    headers["Accept-Ranges"] = "bytes"
    if requested:
        try:
            if not requested.startswith("bytes=") or "," in requested:
                raise ValueError
            start, end = requested[6:].split("-")
            first = int(start) if start else max(0, len(data) - int(end))
            last = min(int(end), len(data) - 1) if end and start else len(data) - 1
            if first < 0 or first > last:
                raise ValueError
            headers["Content-Range"] = f"bytes {first}-{last}/{len(data)}"
            return Response(
                data[first : last + 1],
                status_code=206,
                media_type=mime,
                headers=headers,
            )
        except ValueError:
            raise HTTPException(416, "片段范围无效") from None
    return Response(data, media_type=mime, headers=headers)


@router.get("/assets/{asset_id}/content")
def asset_content(
    asset_id: str,
    request: Request,
    teacher=Depends(current_teacher),
    db: Session = Depends(get_db),
):
    asset, _ = get_asset(db, teacher, asset_id)
    if asset.status == "ready" and asset.kind in {"audio", "video"}:
        suffix = "wav" if asset.kind == "audio" else "mp4"
        key = f"{asset.id}/playback.{suffix}"
        if Storage().exists(key):
            return private_content(
                key, "audio/wav" if asset.kind == "audio" else "video/mp4", request
            )
    return private_content(asset.key, asset.mime, request)


@router.get("/assets/{asset_id}/frames/{index}")
def asset_frame(
    asset_id: str,
    index: int,
    request: Request,
    variant: Literal["raw", "safe"] = "safe",
    teacher=Depends(current_teacher),
    db: Session = Depends(get_db),
):
    asset, _ = get_asset(db, teacher, asset_id)
    if not 0 <= index < len(asset.frames):
        raise HTTPException(404, "画面不存在")
    return private_content(asset.frames[index][variant + "_key"], "image/jpeg", request)


@router.post("/assets/{asset_id}/privacy")
def asset_privacy(
    asset_id: str,
    body: AssetPrivacyInput,
    teacher=Depends(current_teacher),
    db: Session = Depends(get_db),
):
    require_editor(teacher)
    asset, row = get_asset(db, teacher, asset_id)
    if hasattr(asset, "batch_id"):
        raise HTTPException(409, "批量素材已由本地服务处理，请在本批结果页修改")
    if asset.status != "ready" or not body.confirmed:
        raise HTTPException(422, "请等待材料处理完成，并确认隐私预览")
    if len(body.masks) != len(asset.frames):
        raise HTTPException(422, "请为每张画面保存隐私处理结果")
    for segment in body.transcript:
        if segment.end < segment.start or (
            asset.duration and segment.end > asset.duration + 1
        ):
            raise HTTPException(422, "原话时间点超出材料范围")
        if segment.text.strip() and not segment.confirmed:
            raise HTTPException(422, "请逐句校对转写，或删除尚未听清的内容")
    bump_version(db, row, body.version)
    frames = copy.deepcopy(asset.frames)
    storage = Storage()
    for index, masks in enumerate(body.masks):
        frame = frames[index]
        frame["masks"] = [mask.model_dump() for mask in masks]
        storage.put(
            frame["safe_key"],
            masked_image(storage.read(frame["raw_key"]), frame["masks"]),
            "image/jpeg",
        )
    asset.frames = frames
    asset.transcript = [
        segment.model_dump() for segment in body.transcript if segment.text.strip()
    ]
    asset.privacy_reviewed = True
    row.privacy_confirmed = False
    row.stage = "privacy_review"
    audit(db, teacher, "privacy_review_asset", asset.id)
    db.commit()
    return observation_data(db, row, True)


@router.post("/observations/{observation_id}/privacy")
def privacy(
    observation_id: str,
    body: PrivacyInput,
    teacher=Depends(current_teacher),
    db: Session = Depends(get_db),
):
    require_editor(teacher)
    row = get_observation(db, teacher, observation_id)
    if not body.confirmed:
        raise HTTPException(422, "请确认发送内容已完成脱敏")
    if any(
        not asset.privacy_reviewed or asset.status != "ready"
        for asset in db.query(Asset).filter_by(observation_id=row.id).all()
    ):
        raise HTTPException(422, "请先完成每份材料的隐私校对")
    bump_version(db, row, body.version)
    row.privacy_confirmed = True
    row.stage = "privacy_review"
    audit(db, teacher, "privacy_review_observation", row.id)
    db.commit()
    return observation_data(db, row, True)


class RegenerateInput(BaseModel):
    version: int = Field(ge=1)
    request_key: str = Field(min_length=8, max_length=80)
    configure: bool = False


@router.post('/observations/{observation_id}/regenerate')
def regenerate_story(observation_id: str, body: RegenerateInput,
                     teacher=Depends(current_teacher), db: Session=Depends(get_db)):
    require_editor(teacher)
    source=get_observation(db,teacher,observation_id)
    from .regeneration import regenerate
    return regenerate(db,teacher,source,body.version,body.request_key,configure=body.configure)


@router.post("/observations/{observation_id}/analyze")
def start_analysis(
    observation_id: str,
    body: VersionInput,
    teacher=Depends(current_teacher),
    db: Session = Depends(get_db),
):
    require_editor(teacher)
    row = get_observation(db, teacher, observation_id)
    if row.provenance.get("batch_id"):
        raise HTTPException(409, "请从批量观察入口重试未完成记录")
    assert_collection(db, row.child_id, teacher)
    if row.version != body.version:
        raise HTTPException(409, "记录已更新，请刷新")
    originals = original_media_allowed(row.class_id)
    if not row.privacy_confirmed and not originals:
        raise HTTPException(422, "请先确认隐私校对结果")
    if row.stage == "confirmed":
        raise HTTPException(409, "请先编辑记录并重新完成隐私校对")
    if originals and db.query(Asset).filter(Asset.observation_id==row.id, Asset.status!="ready").first():
        raise HTTPException(422, "请先处理素材")
    row.privacy_confirmed = True
    enqueue(db, row, "analyze")
    row.stage = "processing"
    audit(db, teacher, "analyze_observation", row.id, mode=settings().ai_mode)
    db.commit()
    return observation_data(db, row, True)


@router.post("/observations/{observation_id}/review")
def review(
    observation_id: str,
    body: ReviewInput,
    teacher=Depends(current_teacher),
    db: Session = Depends(get_db),
):
    require_editor(teacher)
    row = get_observation(db, teacher, observation_id)
    assert_collection(db, row.child_id, teacher)
    batch = None
    if batch_id := row.provenance.get("batch_id"):
        from .batches import bump, get_batch, require_idle, sync_review_stage
        batch = get_batch(db, teacher, batch_id)
        bump(db, batch, batch.version)
        require_idle(db, batch)
    if not row.privacy_confirmed or row.stage not in {"review", "confirmed"}:
        raise HTTPException(409, "请先完成材料校对并生成草稿")
    assets = db.query(Asset).filter_by(observation_id=row.id).all()
    sources, _ = evidence_input(db, row, assets)
    knowledge = db.query(Knowledge).all()
    analysis = copy.deepcopy(body.analysis)
    try:
        validate_analysis(analysis, sources, knowledge)
    except ValueError as error:
        raise HTTPException(422, str(error)) from None
    references_used = {
        reference
        for item in analysis.get("interpretations", [])
        for reference in item["knowledge_ids"]
    }
    if settings().app_mode == "production" and any(
        entry.id in references_used and not entry.verified for entry in knowledge
    ):
        raise HTTPException(422, "请先核验本次引用的知识原件")
    analysis["sources"] = sources
    preserve_references(analysis, row.analysis)
    analysis["references"] = [
        {
            "id": entry.id,
            "title": entry.title,
            "quote": entry.quote,
            "source": entry.source,
            "locator": entry.locator,
            "version": entry.version,
            "verified": entry.verified,
            "clue": entry.clue,
        }
        for entry in knowledge
        if entry.id in references_used
    ]
    if row.provenance.get("batch_id"):
        from .compass_rules import RULES
        analysis["references"] += [
            {"id": r["id"], "title": r["clue"], "quote": r["text"], "clue": r["clue"],
             "source": r["source"], "version": r["version"], "locator": "原工作流内置规则",
             "kind": "workflow_rule", "verified": False}
            for r in RULES if any(r["id"] in i.get("rule_ids", []) for i in analysis["interpretations"])
        ]
    bump_version(db, row, body.version)
    if analysis != row.analysis:
        row.revision_count += 1
    from .skill_evolution import capture_observation_review_edits
    capture_observation_review_edits(db, teacher, row, row.analysis, analysis)
    row.analysis = analysis
    if analysis.get("record"):
        row.title = analysis["record"]["title"].strip()
        row.activity = analysis["record"]["activity"]
    row.stage = "confirmed"
    row.reviewed_by = teacher.id
    row.reviewed_at = now()
    row.review_seconds += body.review_seconds
    row.display_opt_in = body.display_opt_in
    if batch:
        from .models import BatchItem
        item = db.query(BatchItem).filter_by(batch_id=batch.id, observation_id=row.id).first()
        if item:
            item.status = "confirmed"
            sync_review_stage(db, batch)
    audit(db, teacher, "confirm_observation", row.id, seconds=body.review_seconds)
    from .table_sync import enqueue as enqueue_sync
    enqueue_sync(db,'observation',row)
    db.commit()
    return observation_data(db, row, True, teacher=teacher)


@router.get("/knowledge")
def knowledge(teacher=Depends(current_teacher), db: Session = Depends(get_db)):
    return [
        {
            "id": entry.id,
            "title": entry.title,
            "clue": entry.clue,
            "sector": entry.sector,
            "quote": entry.quote,
            "source": entry.source,
            "locator": entry.locator,
            "verified": entry.verified,
            "version": entry.version,
        }
        for entry in db.query(Knowledge).order_by(Knowledge.sector).all()
    ]


@router.get("/actions")
def actions(
    class_id: str, teacher=Depends(current_teacher), db: Session = Depends(get_db)
):
    require_class(teacher, class_id)
    result = []
    for action in (
        db.query(SupportAction)
        .filter_by(class_id=class_id)
        .order_by(SupportAction.due_at)
        .all()
    ):
        parent = db.get(Observation, action.observation_id)
        child = db.get(Child, action.child_id)
        if not parent or parent.deleted_at or not child or child.withdrawn_at:
            continue
        from .models import AuditEvent
        adoption=db.query(AuditEvent).filter_by(action='adopt_support',object_id=action.id).first()
        metadata=adoption.details if adoption else {}
        result.append(
            {
                "id": action.id,
                "observation_id": action.observation_id,
                "child_id": child.id,
                "child_name": child.name,
                "title": action.title,
                "suggestion": action.suggestion,
                "question": action.question,
                "strategy": metadata.get('strategy',''),
                "target_clues": metadata.get('target_clues',[]),
                "due_at": iso(action.due_at),
                "status": action.status,
                "response": action.response,
                "followup_observation_id": action.followup_observation_id,
            }
        )
    return result


@router.post("/observations/{observation_id}/actions")
def adopt_action(
    observation_id: str,
    body: ActionInput,
    teacher=Depends(current_teacher),
    db: Session = Depends(get_db),
):
    require_editor(teacher)
    row = get_observation(db, teacher, observation_id)
    if row.stage != "confirmed":
        raise HTTPException(409, "请先完成教师审核")
    suggestions = row.analysis.get("supports", [])
    if body.index >= len(suggestions):
        raise HTTPException(422, "支持建议不存在")
    item = suggestions[body.index]
    existing = (
        db.query(SupportAction)
        .filter_by(observation_id=row.id, title=item["title"])
        .first()
    )
    if existing:
        return {"id": existing.id}
    action = SupportAction(
        observation_id=row.id,
        class_id=row.class_id,
        child_id=row.child_id,
        title=item["title"],
        suggestion=item["suggestion"],
        question=item["question"],
        due_at=as_utc(body.due_at),
    )
    db.add(action)
    db.flush()
    audit(db, teacher, "adopt_support", action.id, strategy=item.get('strategy',''),target_clues=item.get('target_clues',[]))
    from .table_sync import enqueue as enqueue_sync
    enqueue_sync(db,'action',action)
    db.commit()
    return {"id": action.id}


@router.patch("/actions/{action_id}")
def followup(
    action_id: str,
    body: FollowupInput,
    teacher=Depends(current_teacher),
    db: Session = Depends(get_db),
):
    require_editor(teacher)
    action = db.get(SupportAction, action_id)
    if not action:
        raise HTTPException(404, "支持行动不存在")
    get_observation(db, teacher, action.observation_id)
    if body.status == "completed" and not body.response.strip():
        raise HTTPException(422, "请记录儿童回应或本次实施情况")
    if body.followup_observation_id:
        follow = get_observation(db, teacher, body.followup_observation_id)
        if follow.child_id != action.child_id:
            raise HTTPException(422, "后续观察须属于同一名幼儿")
    action.status = body.status
    action.response = body.response
    action.followup_observation_id = body.followup_observation_id
    action.completed_at = now() if body.status == "completed" else None
    audit(db, teacher, "record_followup", action.id, status=body.status)
    from .table_sync import enqueue as enqueue_sync
    enqueue_sync(db,'action',action)
    db.commit()
    return {"ok": True}


def check_quote(observation, quote):
    if quote and quote not in [
        entry["text"] for entry in observation.analysis.get("quotes", [])
    ]:
        raise HTTPException(422, "展示原话须选自已审核的儿童引语")


def material_data(material):
    return {
        "id": material.id,
        "observation_id": material.observation_id,
        "kind": material.kind,
        "title": material.title,
        "body": material.body,
        "child_quote": material.child_quote,
        "version": material.version,
        "created_at": iso(material.created_at),
    }


@router.get("/materials")
def materials(
    class_id: str, teacher=Depends(current_teacher), db: Session = Depends(get_db)
):
    require_class(teacher, class_id)
    ids = db.query(Observation.id).filter(
        Observation.class_id == class_id, Observation.deleted_at.is_(None)
    )
    return [
        material_data(material)
        for material in db.query(DisplayMaterial)
        .filter(DisplayMaterial.observation_id.in_(ids))
        .order_by(DisplayMaterial.created_at.desc())
        .all()
    ]


@router.post("/materials")
def create_material(
    body: MaterialInput, teacher=Depends(current_teacher), db: Session = Depends(get_db)
):
    require_editor(teacher)
    row = get_observation(db, teacher, body.observation_id)
    display_allowed(db, row)
    check_quote(row, body.child_quote)
    material = DisplayMaterial(**body.model_dump())
    db.add(material)
    db.flush()
    audit(db, teacher, "create_display", material.id, kind=body.kind)
    db.commit()
    return material_data(material)


@router.patch("/materials/{material_id}")
def edit_material(
    material_id: str,
    body: MaterialEdit,
    teacher=Depends(current_teacher),
    db: Session = Depends(get_db),
):
    require_editor(teacher)
    material = db.get(DisplayMaterial, material_id)
    if not material:
        raise HTTPException(404)
    row = get_observation(db, teacher, material.observation_id)
    display_allowed(db, row)
    check_quote(row, body.child_quote)
    changed = db.execute(
        update(DisplayMaterial)
        .where(
            DisplayMaterial.id == material.id, DisplayMaterial.version == body.version
        )
        .values(
            title=body.title,
            body=body.body,
            child_quote=body.child_quote,
            version=body.version + 1,
        )
    )
    if changed.rowcount != 1:
        raise HTTPException(409, "素材已更新，请刷新")
    audit(db, teacher, "edit_display", material.id)
    db.commit()
    db.refresh(material)
    return material_data(material)


@router.get("/materials/{material_id}/export")
def export_material(
    material_id: str,
    format: Literal["pdf", "png"] = "pdf",
    teacher=Depends(current_teacher),
    db: Session = Depends(get_db),
):
    material = db.get(DisplayMaterial, material_id)
    if not material:
        raise HTTPException(404)
    row = get_observation(db, teacher, material.observation_id)
    child = display_allowed(db, row)
    safe_material = copy.copy(material)
    safe_material.title = redact(material.title, db)
    safe_material.body = redact(material.body, db)
    safe_material.child_quote = redact(material.child_quote, db)
    photo = None
    for asset in observation_assets(db, row):
        if not asset.privacy_reviewed:
            continue
        if asset.frames:
            photo = Storage().read(asset.frames[0]["safe_key"])
            break
    try:
        content = (
            export_pdf(safe_material, child.code, photo)
            if format == "pdf"
            else export_png(safe_material, child.code, photo)
        )
    except ValueError as error:
        raise HTTPException(422, str(error)) from None
    audit(db, teacher, "export_display", material.id, format=format)
    db.commit()
    return Response(
        content,
        media_type="application/pdf" if format == "pdf" else "image/png",
        headers={
            "Content-Disposition": f'attachment; filename="compass-{material.id}.{format}"',
            "Cache-Control": "private, no-store",
        },
    )


@router.get("/dashboard")
def dashboard(
    class_id: str,
    days: int = 7,
    teacher=Depends(current_teacher),
    db: Session = Depends(get_db),
):
    require_class(teacher, class_id)
    if days not in {7, 30, 90, 365}:
        raise HTTPException(422, "请选择7、30、90或365天")
    rows = (
        db.query(Observation)
        .filter(Observation.class_id == class_id, Observation.deleted_at.is_(None))
        .all()
    )
    confirmed = [
        row
        for row in rows
        if row.stage == "confirmed"
        and row.observed_at.replace(tzinfo=timezone.utc) >= now() - timedelta(days=days)
    ]
    roster = (
        db.query(Child)
        .filter_by(class_id=class_id, consent=True)
        .filter(Child.withdrawn_at.is_(None))
        .order_by(Child.code)
        .all()
    )
    sector_counts = {sector["id"]: 0 for sector in SECTORS}
    clue_counts = {clue: 0 for clue in CLUES}
    coverage = []
    for child in roster:
        child_rows = [row for row in confirmed if row.child_id == child.id]
        values = {
            clue: sum(
                clue
                in {
                    item.get("clue") for item in row.analysis.get("interpretations", [])
                }
                for row in child_rows
            )
            for clue in CLUES
        }
        coverage.append(
            {
                "id": child.id,
                "name": child.name,
                "code": child.code,
                "count": len(child_rows),
                "clues": values,
                "last_seen": iso(
                    max((row.observed_at for row in child_rows), default=None)
                ),
            }
        )
    for row in confirmed:
        clues = {item.get("clue") for item in row.analysis.get("interpretations", [])}
        for sector in SECTORS:
            if clues.intersection(sector["clues"]):
                sector_counts[sector["id"]] += 1
        for clue in clues.intersection(CLUES):
            clue_counts[clue] += 1
    active_actions = actions(class_id, teacher, db)
    return {
        "total": len(confirmed),
        "pending": sum(row.stage != "confirmed" for row in rows),
        "covered": sum(entry["count"] > 0 for entry in coverage),
        "children_count": len(roster),
        "followups_due": sum(
            action["status"] != "completed" for action in active_actions
        ),
        "followups_completed": sum(
            action["status"] == "completed" for action in active_actions
        ),
        "review_seconds": sum(row.review_seconds for row in confirmed),
        "sectors": [
            {**sector, "count": sector_counts[sector["id"]]} for sector in SECTORS
        ],
        "clue_counts": clue_counts,
        "coverage": coverage,
        "activities": [
            {
                "name": activity,
                "count": sum(row.activity == activity for row in confirmed),
            }
            for activity in sorted({row.activity for row in confirmed})
        ],
    }


@router.get("/weekly-report")
def weekly_report(
    class_id: str, teacher=Depends(current_teacher), db: Session = Depends(get_db)
):
    data = dashboard(class_id, 7, teacher, db)
    active = [entry for entry in data["sectors"] if entry["count"]]
    uncovered = [entry["code"] for entry in data["coverage"] if not entry["count"]]
    return {
        "generated_at": iso(now()),
        "days": 7,
        "metrics": data,
        "summary": f"近7天已审核{data['total']}条观察，覆盖{data['covered']}名幼儿。已完成{data['followups_completed']}项支持回访。",
        "findings": [
            {
                "text": f"{entry['name']}有{entry['count']}条已审核观察。",
                "sector": entry["id"],
            }
            for entry in active
        ],
        "next_steps": [
            "结合具体观察复盘材料投放和师幼互动。",
            f"为近7天尚缺观察的幼儿安排自然情境中的关注机会，共{len(uncovered)}名。",
        ],
        "method": "统计基于已审核记录，图表呈现观察覆盖情况。",
        "source": "系统记录汇总",
    }


@router.delete("/observations/{observation_id}")
def delete_observation(
    observation_id: str, version:int | None=None, teacher=Depends(current_teacher), db: Session = Depends(get_db)
):
    require_editor(teacher)
    row = get_observation(db, teacher, observation_id)
    remove_observation(db,teacher,row,version if version is not None else row.version)
    db.commit()
    purge_observation(db, row)
    return {"ok": True}


def remove_observation(db,teacher,row,version):
    batch_id=row.provenance.get('batch_id')
    if batch_id:
        from .batches import bump, get_batch, require_idle
        batch=get_batch(db,teacher,batch_id)
        bump(db,batch,batch.version)
        require_idle(db,batch)
    if db.query(Job).filter(Job.observation_id==row.id,Job.status.in_(['queued','running'])).first():
        raise HTTPException(409,'这条记录正在处理，请稍后再删除')
    bump_version(db,row,version)
    row.deleted_at = now()
    db.query(Job).filter_by(observation_id=row.id).update(
        {"status": "cancelled", "phase": "记录已删除"}
    )
    audit(db, teacher, "delete_observation", row.id)
    from .table_sync import withdraw_observation
    withdraw_observation(db,row)


def purge_observation(db, row):
    from .table_sync import withdraw_observation
    withdraw_observation(db,row)
    if row.provenance.get("batch_id"):
        from .batches import detach_observation
        detach_observation(db, row)
    for asset in db.query(Asset).filter_by(observation_id=row.id).all():
        delete_asset(asset)
        db.delete(asset)
    db.query(SupportAction).filter_by(observation_id=row.id).delete()
    db.query(DisplayMaterial).filter_by(observation_id=row.id).delete()
    row.notes = ""
    row.title = "已删除的观察"
    row.analysis = {}
    row.provenance = {}
    row.privacy_confirmed = False
    row.display_opt_in = False
    db.commit()


@router.post("/children/{child_id}/withdraw")
def withdraw(
    child_id: str, teacher=Depends(current_teacher), db: Session = Depends(get_db)
):
    if teacher.role != "admin":
        raise HTTPException(403, "请由管理员办理退出及关联删除")
    child = db.get(Child, child_id)
    if not child:
        raise HTTPException(404)
    require_class(teacher, child.class_id)
    from .daily import lock_class, purge_child_daily

    lock_class(db, child.class_id)
    child.withdrawn_at = now()
    child.consent = False
    child.display_consent = False
    from .identity import clear_template
    clear_template(db,child.id)
    rows = db.query(Observation).filter_by(child_id=child.id).all()
    from .agent_models import DiscussionSession, DiscussionTurn
    from .table_sync import enqueue as enqueue_sync, enqueue_discussion, withdraw_observation
    enqueue_sync(db, "child", child, withdrawn=True)
    for discussion in db.query(DiscussionSession).filter_by(
        class_id=child.class_id, anchor_kind="child", anchor_id=child.id,
    ):
        turns = db.query(DiscussionTurn).filter_by(session_id=discussion.id).all()
        enqueue_discussion(db, discussion, turns, withdrawn=True)
    for row in rows:
        withdraw_observation(db,row)
        row.deleted_at = now()
        db.query(Job).filter_by(observation_id=row.id).update(
            {"status": "cancelled", "phase": "授权已撤回"}
        )
    audit(db, teacher, "withdraw_consent", child.id)
    from .batches import withdraw_child
    withdraw_child(db, child.id)
    db.commit()
    purge_child_daily(db, child)
    from .care_media import withdraw_child as withdraw_child_care
    care_prefixes = withdraw_child_care(db, child)
    from .growth import withdraw_media
    growth_files = withdraw_media(db,child)
    from .growth_illustrations import GrowthPortrait, child_prefix
    db.query(GrowthPortrait).filter_by(child_id=child.id, class_id=child.class_id).delete()
    growth_files.append(child_prefix(child.id))
    db.commit()
    for prefix in growth_files:
        Storage().delete_prefix(prefix)
    for prefix in care_prefixes:
        Storage().delete_prefix(prefix)
    for row in rows:
        purge_observation(db, row)
    return {"ok": True, "records_removed": len(rows)}
