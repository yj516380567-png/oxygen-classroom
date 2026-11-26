"""Private responsive-care media, reviewed derivatives, and model frame evidence."""

import base64
import hashlib
import io
from mimetypes import guess_extension
from pathlib import Path
import secrets
import tempfile

from fastapi import APIRouter, Depends, File, HTTPException, Request, UploadFile
from PIL import Image, ImageOps
from pydantic import BaseModel, Field
from sqlalchemy import DateTime, String
from sqlalchemy.orm import Mapped, Session, mapped_column
from starlette.concurrency import run_in_threadpool

from . import daily
from .config import settings
from .db import Base, get_db
from .media import MediaError, Storage, inspect_media, jpeg, local_transcribe, masked_image, read_video_frame, run_media
from .models import Child, now, uid
from .security import audit, current_teacher, require_class, require_editor

router = APIRouter(prefix='/api/care-media')
MAX_FILES = 6


class CareMedia(Base):
    __tablename__ = 'responsive_care_media'
    id: Mapped[str] = mapped_column(String(64), primary_key=True, default=uid)
    class_id: Mapped[str] = mapped_column(String(64), index=True)
    child_id: Mapped[str] = mapped_column(String(64), index=True)
    teacher_id: Mapped[str] = mapped_column(String(64))
    record_id: Mapped[str | None] = mapped_column(String(64), index=True)
    kind: Mapped[str] = mapped_column(String(10))
    mime: Mapped[str] = mapped_column(String(80))
    sha256: Mapped[str] = mapped_column(String(64))
    duration: Mapped[float]
    source_key: Mapped[str] = mapped_column(String(400))
    copy_key: Mapped[str] = mapped_column(String(400), default='')
    copy_revision: Mapped[str] = mapped_column(String(48), default='')
    reviewed_by: Mapped[str | None] = mapped_column(String(64))
    deleted_at: Mapped[object | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[object] = mapped_column(DateTime(timezone=True), default=now)


def child_for(db, class_id, child_id):
    child = db.get(Child, child_id) if child_id else None
    if not child or child.class_id != class_id:
        raise HTTPException(404, '请选择当前班级的幼儿')
    if child.withdrawn_at or not child.consent:
        raise HTTPException(403, '当前幼儿的采集授权尚未生效或已撤回')
    return child


def view(media):
    prefix = f'/api/care-media/{media.id}/content'
    return {
        'id': media.id, 'kind': media.kind, 'duration': media.duration,
        'url': prefix, 'copy_url': f'{prefix}?copy=true&revision={media.copy_revision}' if media.copy_key else '',
        'copy_revision': media.copy_revision, 'reviewed': bool(media.reviewed_by),
    }


def checked_media(db, teacher, class_id, child_id, ids, record_id=None):
    if len(ids) > MAX_FILES or len(set(ids)) != len(ids):
        raise HTTPException(422, '请选择不重复的照片或视频，每条最多6份')
    if not ids:
        return []
    child_for(db,class_id,child_id)
    rows = []
    for ident in ids:
        row = db.get(CareMedia, ident)
        if (not row or row.class_id != class_id or row.child_id != child_id or row.deleted_at
                or (row.record_id and row.record_id != record_id)
                or (not row.record_id and row.teacher_id != teacher.id)):
            raise HTTPException(422, '素材与当前幼儿或记录不匹配')
        rows.append(row)
    return rows


@router.post('')
async def upload(class_id: str, child_id: str, file: UploadFile = File(...),
                 teacher=Depends(current_teacher), db:Session=Depends(get_db)):
    require_class(teacher, class_id)
    require_editor(teacher)
    child_for(db, class_id, child_id)
    cfg = settings()
    with tempfile.TemporaryDirectory(prefix='care-upload-') as folder:
        path = Path(folder) / 'source'
        size = 0
        digest = hashlib.sha256()
        with path.open('wb') as target:
            while chunk := await file.read(1024 * 1024):
                size += len(chunk)
                if size > cfg.max_media_mb * 1024 * 1024:
                    raise HTTPException(413, f'单份素材须在 {cfg.max_media_mb} MB 以内')
                digest.update(chunk)
                target.write(chunk)
        try:
            kind, mime, duration = await run_in_threadpool(inspect_media, path)
        except (MediaError, OSError, ValueError) as error:
            raise HTTPException(422, str(error)) from None
        if kind not in {'image', 'video'}:
            raise HTTPException(422, '请选择照片或视频')
        daily.lock_class(db, class_id)
        db.expire_all()
        child_for(db, class_id, child_id)
        same = db.query(CareMedia).filter_by(class_id=class_id, child_id=child_id,
            teacher_id=teacher.id, sha256=digest.hexdigest(), record_id=None, deleted_at=None).first()
        if same:
            return view(same)
        ident = uid()
        key = f'care/{ident}/original'
        store = Storage()
        await run_in_threadpool(store.put_file, key, path, mime)
        row = CareMedia(id=ident, class_id=class_id, child_id=child_id, teacher_id=teacher.id,
            kind=kind, mime=mime, duration=duration, sha256=digest.hexdigest(), source_key=key)
        db.add(row)
        audit(db, teacher, 'care_media_uploaded', ident, kind=kind)
        try:
            db.commit()
        except Exception:
            store.delete(key)
            raise
        return view(row)


def accessible(db, teacher, ident, *, edit=False):
    row = db.get(CareMedia, ident)
    if not row or row.deleted_at:
        raise HTTPException(404, '素材不存在')
    require_class(teacher, row.class_id)
    child_for(db, row.class_id, row.child_id)
    if not row.record_id and row.teacher_id != teacher.id:
        raise HTTPException(404, '素材不存在')
    if edit:
        require_editor(teacher)
    return row


@router.get('/{ident}/content')
def content(ident:str, request:Request, copy:bool=False, revision:str='', teacher=Depends(current_teacher),
            db:Session=Depends(get_db)):
    from .routes import private_content
    row = accessible(db, teacher, ident)
    if copy and (not row.copy_key or revision != row.copy_revision):
        raise HTTPException(404, '审核副本已更新')
    key = row.copy_key if copy else row.source_key
    mime = ('video/mp4' if row.kind=='video' else 'image/jpeg') if copy else row.mime
    if not Storage().exists(key):
        raise HTTPException(404, '媒体文件不存在')
    return private_content(key,mime,request)


class Mask(BaseModel):
    x: float = Field(ge=0, le=1)
    y: float = Field(ge=0, le=1)
    width: float = Field(gt=0, le=1)
    height: float = Field(gt=0, le=1)


class CopyInput(BaseModel):
    masks: list[Mask] = Field(default_factory=list, max_length=20)


class Approval(BaseModel):
    revision: str
    reviewed: bool


def copy_media(row, masks, key):
    storage = Storage()
    raw = storage.read(row.source_key)
    if row.kind == 'image':
        with Image.open(io.BytesIO(raw)) as image:
            normalized = ImageOps.exif_transpose(image).convert('RGB')
            normalized.thumbnail((1600, 1600))
            raw = jpeg(normalized)
        storage.put(key, masked_image(raw, masks), 'image/jpeg')
        return
    with tempfile.TemporaryDirectory(prefix='care-copy-') as folder:
        original, output = Path(folder)/'original', Path(folder)/'copy.mp4'
        original.write_bytes(raw)
        filters = ['scale=trunc(min(960\\,iw)/2)*2:-2']
        for rect in masks:
            x, y, width, height = (rect[s] for s in ('x','y','width','height'))
            filters.append(f'drawbox=x=iw*{x:.6f}:y=ih*{y:.6f}:w=iw*{width:.6f}:h=ih*{height:.6f}:color=0xc3cfc6:t=fill')
        run_media(['ffmpeg','-v','error','-protocol_whitelist','file,pipe','-i',str(original),
                   '-map','0:v:0','-vf',','.join(filters),'-map_metadata','-1','-map_chapters','-1',
                   '-an','-c:v','libx264','-preset','veryfast','-pix_fmt','yuv420p','-movflags','+faststart',
                   '-y',str(output)],timeout=180)
        storage.put_file(key, output, 'video/mp4')


def advance_sync(db, row):
    if row.record_id:
        from .care import CareRecord
        from .table_sync import enqueue
        parent = db.get(CareRecord, row.record_id)
        if parent and parent.wants_sync and not parent.deleted_at:
            enqueue(db, 'care', parent)


@router.post('/{ident}/copy')
def prepare_copy(ident:str, body:CopyInput, teacher=Depends(current_teacher), db:Session=Depends(get_db)):
    row = accessible(db,teacher,ident,edit=True)
    # A submitted approval refers to these exact bytes. Do not replace the
    # already approved version while the background worker might be using it.
    if row.reviewed_by:
        raise HTTPException(409, '请先在本条素材撤回审核，再制作新副本')
    revision = secrets.token_hex(8)
    key = f'care/{row.id}/copy-{revision}' + ('.mp4' if row.kind=='video' else '.jpg')
    masks = [{**r.model_dump(), 'width':min(r.width,1-r.x), 'height':min(r.height,1-r.y)} for r in body.masks]
    db.rollback()
    try:
        copy_media(row, masks, key)
    except (MediaError, OSError, ValueError) as error:
        raise HTTPException(422, str(error)) from None
    daily.lock_class(db,row.class_id)
    db.expire_all()
    try:
        row = accessible(db,teacher,ident,edit=True)
        if row.reviewed_by:
            raise HTTPException(409,'另一位老师已审核当前副本，请刷新')
        previous = row.copy_key
        row.copy_key, row.copy_revision = key, revision
        db.commit()
    except Exception:
        Storage().delete(key)
        raise
    if previous:
        Storage().delete(previous)
    return view(row)


@router.post('/{ident}/review')
def review(ident:str, body:Approval, teacher=Depends(current_teacher), db:Session=Depends(get_db)):
    row = accessible(db,teacher,ident,edit=True)
    daily.lock_class(db,row.class_id)
    db.expire_all()
    row = accessible(db,teacher,ident,edit=True)
    if not row.copy_key or body.revision != row.copy_revision:
        raise HTTPException(409,'副本已有更新，请重新预览并审核')
    row.reviewed_by = teacher.id if body.reviewed else None
    advance_sync(db,row)
    audit(db,teacher,'care_media_reviewed' if body.reviewed else 'care_media_review_withdrawn',ident)
    db.commit()
    return view(row)


def attachment_filename(row):
    extension = '.mp4' if row.kind=='video' else '.jpg'
    return f'照护-{row.id[:12]}-{row.copy_revision}{extension}'


def approved_for(db, record_id):
    return db.query(CareMedia).filter(CareMedia.record_id==record_id,
        CareMedia.reviewed_by.is_not(None), CareMedia.deleted_at.is_(None)).order_by(CareMedia.id).all()


def sync_files(db, record_id, originals):
    if originals:
        rows = db.query(CareMedia).filter_by(record_id=record_id,deleted_at=None).order_by(CareMedia.id).all()
        return {f'照护-{row.id[:12]}-原片{guess_extension(row.mime) or ".bin"}':row.source_key for row in rows}
    return {attachment_filename(row):row.copy_key for row in approved_for(db,record_id)}


def model_frames(rows, originals=False):
    """Prepare images and bounded video samples with stable source references."""
    storage = Storage()
    parts = []
    evidence = []
    for row in rows:
        if not originals and (not row.reviewed_by or not row.copy_key):
            continue
        data = storage.read(row.source_key if originals else row.copy_key)
        if row.kind=='image':
            with Image.open(io.BytesIO(data)) as image:
                normalized = ImageOps.exif_transpose(image).convert('RGB')
                normalized.thumbnail((1600,1600))
                frames = [(0.0,jpeg(normalized))]
        else:
            with tempfile.TemporaryDirectory(prefix='care-frames-') as folder:
                source = Path(folder)/'reviewed.mp4'
                source.write_bytes(data)
                if originals and settings().local_asr_enabled:
                    wav=Path(folder)/'speech.wav'
                    try:
                        run_media(['ffmpeg','-v','error','-protocol_whitelist','file,pipe','-i',str(source),
                                   '-vn','-ar','16000','-ac','1','-y',str(wav)])
                        segments=local_transcribe(wav)
                        if segments:
                            speech='\n'.join(f"{segment['start']:g} 秒 · {segment['text']}" for segment in segments)
                            parts.append({'type':'text','text':'机器转写（说话人待核对）\n'+speech[:6000]})
                    except (MediaError,OSError,ValueError):
                        pass
                times = [round(row.duration*fraction,1) for fraction in (.1,.35,.6,.85)]
                frames = []
                for second in sorted(set(times)):
                    try:
                        frames.append((second,jpeg(read_video_frame(source,second))))
                    except MediaError:
                        continue
        for second, content in frames:
            ref = f'M{len(evidence)+1}'
            evidence.append({'id':ref,'media_id':row.id,'second':second,'kind':row.kind,'revision':'' if originals else row.copy_revision})
            parts.extend([{'type':'text','text':f'{ref}，时间 {second:g} 秒'},
                          {'type':'image_url','image_url':{'url':'data:image/jpeg;base64,'+
                            base64.b64encode(content).decode('ascii')}}])
    return parts, evidence


def withdraw_child(db,child):
    from .care import CareDetail, CareRecord, CareSuggestion
    from .table_sync import enqueue
    rows = db.query(CareRecord).join(CareDetail,CareDetail.record_id==CareRecord.id).filter(
        CareDetail.child_id==child.id,CareRecord.class_id==child.class_id,CareRecord.deleted_at.is_(None)).all()
    for row in rows:
        enqueue(db,'care',row,withdrawn=True)
        row.deleted_at=now()
        row.wants_sync=False
        row.question=row.signals=row.guidance=row.response=row.reaction=row.followup=''
        detail=db.get(CareDetail,row.id)
        detail.interpretation=detail.action=detail.phrase=''
        detail.sources={}
    from .growth import GrowthSection
    db.query(GrowthSection).filter_by(class_id=child.class_id,child_id=child.id).delete()
    db.query(CareSuggestion).filter_by(child_id=child.id).delete()
    media = db.query(CareMedia).filter_by(child_id=child.id).all()
    for row in media:
        row.deleted_at=now()
    return [f'care/{row.id}/' for row in media]
