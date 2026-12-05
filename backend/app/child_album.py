"""Teacher-only album of observation materials, with independent corrections."""
from collections import OrderedDict
from dataclasses import dataclass, replace
from datetime import datetime, timezone
from hashlib import sha256
from io import BytesIO
from threading import Lock
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from PIL import Image, ImageOps
from pydantic import BaseModel, Field
from sqlalchemy import JSON, String
from sqlalchemy.orm import Mapped, Session, mapped_column

from . import batch_vision, identity
from .daily import lock_class
from .db import Base, get_db
from .media import MediaError, Storage, jpeg
from .models import Asset, BatchMedia, Child, Observation, ObservationBatch
from .security import audit, current_teacher, require_class, require_editor

router = APIRouter(prefix='/api/child-album')
Source = Literal['batch', 'observation']
ImageKind = Literal['photo', 'frame', 'face']
PAGE_SIZE = 36
AVATAR_CACHE_LIMIT = 256
_avatar_cache: OrderedDict[tuple, bytes | None] = OrderedDict()
_avatar_cache_lock = Lock()


class AlbumReview(Base):
    __tablename__ = 'child_album_reviews'

    id: Mapped[str] = mapped_column(String(32), primary_key=True)
    class_id: Mapped[str] = mapped_column(String(64), index=True)
    media_id: Mapped[str] = mapped_column(String(64), index=True)
    child_id: Mapped[str | None] = mapped_column(String(64))
    hidden_images: Mapped[list[str]] = mapped_column(JSON, default=list)
    removed: Mapped[bool] = mapped_column(default=False)
    version: Mapped[int] = mapped_column(default=0)


@dataclass
class AlbumImage:
    id: str
    kind: ImageKind
    key: str
    time: float | None
    box: dict | None = None
    other_boxes: tuple = ()
    alternatives: tuple['AlbumImage', ...] = ()


@dataclass
class AlbumEntry:
    id: str
    source: Source
    media_id: str
    parent_id: str
    filename: str
    observed_at: datetime
    child_id: str | None
    suggested_id: str | None
    images: list[AlbumImage]
    state: str
    is_video: bool = False
    revision: str = ''
    member_ids: tuple[str, ...] = ()


def identifier(*values):
    return sha256('\0'.join(values).encode()).hexdigest()[:32]


def album_images(media, track=None):
    frames = media.frames or []
    if track is None:
        if media.kind == 'image':
            key = next((f['raw_key'] for f in frames if f.get('raw_key')), media.key)
            return [AlbumImage(identifier('photo', key), 'photo', key, None)] if key else []
        return [AlbumImage(identifier('frame', f['raw_key']), 'frame', f['raw_key'], f.get('time'))
                for f in frames if f.get('raw_key')]

    images = []
    kind = 'photo' if media.kind == 'image' else 'frame'
    other_boxes = {}
    for person in media.people:
        if person['id'] != track['id']:
            for mark in person.get('boxes', []):
                other_boxes.setdefault(mark['frame'], []).append(mark['box'])
    for mark in track.get('boxes', []):
        index = mark['frame']
        if not 0 <= index < len(frames) or not (key := frames[index].get('raw_key')):
            continue
        time = None if kind == 'photo' else frames[index].get('time')
        images.append(AlbumImage(identifier(kind, key), kind, key, time, mark['box']))
        images.append(AlbumImage(identifier('face', key), 'face', key, time, mark['box'],
                                 tuple(other_boxes.get(index, ()))))
    return sorted(images, key=lambda image: image.time or 0)


def batch_entries(media, batch, allowed, enrolled):
    # A labeled but no-longer-authorized child can appear in the entire frame.
    if any(p.get('child_id') and p['child_id'] not in allowed for p in media.people):
        return
    for person in media.people:
        assigned = person.get('child_id') or None
        suggestion = person.get('suggested_child_id')
        suggested = suggestion if suggestion in enrolled and not person.get('ambiguous') else None
        yield AlbumEntry(identifier('batch', media.id, person['id']), 'batch', media.id,
                         batch.id, media.filename, batch.observed_at, assigned, suggested,
                         album_images(media, person), 'mapped' if assigned else 'pending',
                         is_video=media.kind == 'video')
    if not media.people:
        assigned = media.events.get('whole_subject_id') or None
        if media.kind == 'image' and media.events.get('work_only') and len(batch.child_ids) == 1:
            assigned = batch.child_ids[0]
        if not assigned or assigned in allowed:
            yield AlbumEntry(identifier('batch', media.id), 'batch', media.id, batch.id,
                             media.filename, batch.observed_at, assigned, None,
                             album_images(media), 'mapped' if assigned else 'pending',
                             is_video=media.kind == 'video')


def observation_entry(media, observation):
    return AlbumEntry(identifier('observation', media.id), 'observation', media.id, observation.id,
                      media.filename, observation.observed_at, observation.child_id, None,
                      album_images(media), 'observation', is_video=media.kind == 'video')


def reviewed(entry, review, allowed):
    entry.revision = identifier(entry.child_id or '', entry.suggested_id or '',
                                *(image.id for image in entry.images), str(review.version if review else 0))
    if review:
        if review.removed or (review.child_id is not None and review.child_id not in allowed):
            return None
        if review.child_id is not None:
            entry.child_id = review.child_id
            entry.suggested_id = None
            entry.state = 'reviewed'
        hidden = set(review.hidden_images)
        entry.images = [image for image in entry.images if image.id not in hidden
                        and (not entry.is_video or f'video:{image.kind}' not in hidden)]
    return entry if entry.images else None


def representative_video(group):
    members = sorted(group, key=lambda entry: entry.id)
    lead = members[0]

    def priority(image):
        area = image.box['width'] * image.box['height'] if image.box else 0
        return -area, image.time or 0, image.id

    frames = [image for member in members for image in member.images if image.kind == 'frame']
    faces = sorted((image for member in members for image in member.images if image.kind == 'face'), key=priority)
    images = [min(frames, key=priority)] if frames else []
    if faces:
        # The crop can fall back to a clearer frame without adding another portrait to the album.
        first, *alternatives = faces
        images.append(replace(first, time=None if alternatives else first.time, alternatives=tuple(alternatives)))
    return replace(lead, images=images, member_ids=tuple(member.id for member in members),
                   revision=identifier(*(member.revision for member in members)))


def visible_entries(entries, reviews, allowed):
    videos = {}
    for entry in entries:
        visible = reviewed(entry, reviews.get(entry.id), allowed)
        if not visible:
            continue
        if not visible.is_video:
            yield visible
            continue
        # Wait for a teacher-confirmed identity before joining disconnected tracks.
        key = (visible.source, visible.media_id, visible.child_id, visible.id if not visible.child_id else None)
        videos.setdefault(key, []).append(visible)
    for group in videos.values():
        yield representative_video(group)


def roster(db, class_id):
    return {child.id: child for child in db.query(Child).filter_by(
        class_id=class_id, consent=True, withdrawn_at=None).order_by(Child.code, Child.id)}


def batch_sources(db, class_id):
    return db.query(BatchMedia, ObservationBatch).join(ObservationBatch, ObservationBatch.id == BatchMedia.batch_id).filter(
        ObservationBatch.class_id == class_id, ObservationBatch.deleted_at.is_(None),
        BatchMedia.kind.in_(('image', 'video')), BatchMedia.status == 'ready')


def observation_sources(db, class_id, allowed):
    return db.query(Asset, Observation).join(Observation, Observation.id == Asset.observation_id).filter(
        Observation.class_id == class_id, Observation.child_id.in_(allowed),
        Observation.deleted_at.is_(None), Observation.stage == 'confirmed',
        Asset.kind.in_(('image', 'video')), Asset.status == 'ready')


def source_entries(db, class_id, allowed, enrolled):
    for media, batch in batch_sources(db, class_id):
        yield from batch_entries(media, batch, allowed, enrolled)
    for media, observation in observation_sources(db, class_id, allowed):
        yield observation_entry(media, observation)


def content_url(class_id, entry, image):
    return f'/api/child-album/{class_id}/{entry.source}/{entry.media_id}/{entry.id}/content/{image.id}'


def thumbnail_url(class_id, entry):
    image = next((image for image in entry.images if image.kind != 'face'), entry.images[0])
    return content_url(class_id, entry, image) + '?thumbnail=true'


def public_entry(class_id, entry):
    return {
        'id': entry.id, 'source': entry.source, 'media_id': entry.media_id, 'parent_id': entry.parent_id,
        'revision': entry.revision, 'filename': entry.filename,
        'observed_at': (entry.observed_at if entry.observed_at.tzinfo else entry.observed_at.replace(tzinfo=timezone.utc)).isoformat(),
        'child_id': entry.child_id, 'suggested_id': entry.suggested_id, 'state': entry.state,
        'thumbnail': thumbnail_url(class_id, entry),
        'images': [{'id': image.id, 'kind': image.kind, 'time': image.time,
                    'box': image.box if image.kind != 'face' else None,
                    'url': content_url(class_id, entry, image)} for image in entry.images],
    }


def check_access(teacher, class_id):
    require_class(teacher, class_id)
    require_editor(teacher)


def album_groups(db, class_id, allowed):
    enrolled = identity.enrolled_ids(db, class_id)
    reviews = {row.id: row for row in db.query(AlbumReview).filter_by(class_id=class_id)}
    blocked_media = {row.media_id for row in reviews.values() if row.child_id is not None and row.child_id not in allowed}
    groups = {key: [] for key in [None, *allowed]}
    entries = (entry for entry in source_entries(db, class_id, allowed, enrolled) if entry.media_id not in blocked_media)
    for visible in visible_entries(entries, reviews, allowed):
        groups[visible.child_id].append(visible)
    for group in groups.values():
        group.sort(key=lambda entry: (entry.observed_at.timestamp(), entry.id), reverse=True)
    return groups


def avatar_revision(entries):
    return identifier(*(entry.revision for entry in entries))[:16]


def avatar_url(class_id, child_id, entries):
    if not entries:
        return None
    return f'/api/child-album/{class_id}/avatar/{child_id}?v={avatar_revision(entries)}'


@router.get('/{class_id}')
def list_albums(class_id: str, child_id: str | None = None, kind: ImageKind | None = None,
                offset: int = Query(0, ge=0), teacher=Depends(current_teacher), db: Session = Depends(get_db)):
    check_access(teacher, class_id)
    allowed = roster(db, class_id)
    child_id = child_id or None
    if child_id and child_id not in allowed:
        raise HTTPException(404, '当前幼儿的相册不可用')
    templates = {key for (key,) in db.query(identity.Identity.child_id).filter(
        identity.Identity.class_id == class_id, identity.Identity.template != '', identity.Identity.consent_at.is_not(None),
        identity.Identity.model_hash == identity.settings().face_model_sha256)}
    groups = album_groups(db, class_id, allowed)
    current = [entry for entry in groups[child_id] if not kind or any(i.kind == kind for i in entry.images)]
    return {
        'matching_enabled': identity.matching_enabled(), 'pending': len(groups[None]),
        'albums': [{'child_id': key, 'name': child.name, 'code': child.code, 'enrolled': key in templates,
                    'count': len(groups[key]), 'cover': avatar_url(class_id, key, groups[key])}
                   for key, child in allowed.items()],
        'items': [public_entry(class_id, entry) for entry in current[offset:offset+PAGE_SIZE]],
        'total': len(current), 'page_size': PAGE_SIZE,
    }


def find_entry(db, class_id, source, media_id, entry_id):
    allowed = roster(db, class_id)
    reviews = {row.id: row for row in db.query(AlbumReview).filter_by(class_id=class_id, media_id=media_id)}
    if any(row.child_id is not None and row.child_id not in allowed for row in reviews.values()):
        return None
    if source == 'batch':
        pair = batch_sources(db, class_id).filter(BatchMedia.id == media_id).first()
        candidates = batch_entries(*pair, allowed, identity.enrolled_ids(db, class_id)) if pair else ()
    else:
        pair = observation_sources(db, class_id, allowed).filter(Asset.id == media_id).first()
        candidates = (observation_entry(*pair),) if pair else ()
    return next((entry for entry in visible_entries(candidates, reviews, allowed) if entry.id == entry_id), None)


def crop(image, box):
    left = round(box['x'] * image.width)
    top = round(box['y'] * image.height)
    right = round((box['x'] + box['width']) * image.width)
    bottom = round((box['y'] + box['height']) * image.height)
    if right <= left or bottom <= top:
        raise MediaError('画面范围无效')
    return image.crop((left, top, right, bottom))


def contains_face(box, x, y):
    return (box['x'] <= x <= box['x'] + box['width']
            and box['y'] <= y <= box['y'] + box['height'] * .7)


def face_crop(image, image_ref):
    candidates = []
    for face in batch_vision.face_regions(image):
        x = face['x'] + face['width'] / 2
        y = face['y'] + face['height'] / 2
        if contains_face(image_ref.box, x, y) and not any(contains_face(box, x, y) for box in image_ref.other_boxes):
            candidates.append(face)
    if len(candidates) == 1:
        return crop(image, candidates[0])
    raise MediaError('这张画面没有可单独截取的清晰人脸')


def square_head_crop(image, cx, cy, side):
    w, h = image.size
    side_px = max(16, min(round(side), w, h))
    left_px = max(0, min(round(cx - side_px / 2.0), w - side_px))
    top_px = max(0, min(round(cy - side_px / 2.0), h - side_px))
    return image.crop((left_px, top_px, left_px + side_px, top_px + side_px))


def head_avatar_crop(image, face, other_boxes=()):
    w, h = image.size
    fx, fy = face['x'] * w, face['y'] * h
    fw, fh = face['width'] * w, face['height'] * h
    cx = fx + fw / 2.0
    cy = fy + fh / 2.0
    # Expand tight face bbox to frame the child's full head (crown/hair + ears + chin).
    half = max(fw, fh) * 0.95
    head_cy = cy - fh * 0.12
    min_half = max(fw, fh) * 0.62
    for other in other_boxes:
        ox = (other['x'] + other['width'] / 2.0) * w
        oy = (other['y'] + other['height'] * 0.25) * h
        dist = max(abs(ox - cx), abs(oy - head_cy))
        if dist < half * 1.15:
            half = max(min_half, dist * 0.82)
    return square_head_crop(image, cx, head_cy, half * 2.0)


def person_head_avatar_crop(image, box):
    head = batch_vision.head_mask(box, image.width, image.height)
    w, h = image.size
    cx = (head['x'] + head['width'] / 2.0) * w
    side = max(head['width'] * w, head['height'] * h) * 0.96
    top_anchor_cy = head['y'] * h + side * 0.48
    return square_head_crop(image, cx, top_anchor_cy, side)


def _match_unique_face(faces, box, other_boxes):
    if box is None:
        return faces[0] if len(faces) == 1 else None
    candidates = []
    for face in faces:
        x = face['x'] + face['width'] / 2.0
        y = face['y'] + face['height'] / 2.0
        if contains_face(box, x, y) and not any(contains_face(other, x, y) for other in other_boxes):
            candidates.append(face)
    return candidates[0] if len(candidates) == 1 else None


def resolve_child_avatar(storage, entries):
    loaded: dict[str, Image.Image | None] = {}
    detected: dict[str, list[dict] | None] = {}

    def get_image(ref):
        if ref.key not in loaded:
            try:
                loaded[ref.key] = read_image(storage, ref)
            except (OSError, ValueError, Image.DecompressionBombError):
                loaded[ref.key] = None
        return loaded[ref.key]

    def get_faces(ref):
        if ref.key not in detected:
            im = get_image(ref)
            if im is None:
                detected[ref.key] = None
            else:
                try:
                    detected[ref.key] = list(batch_vision.face_regions(im))
                except (OSError, ValueError, MediaError):
                    detected[ref.key] = None
        return detected[ref.key]

    # Pass 1: explicit face tracks (including video alternatives) -> full-head padded avatar
    for entry in entries:
        for img in entry.images:
            if img.kind != 'face':
                continue
            for cand in (img, *img.alternatives):
                faces = get_faces(cand)
                if not faces:
                    continue
                face = _match_unique_face(faces, cand.box, cand.other_boxes)
                if face:
                    return head_avatar_crop(get_image(cand), face, cand.other_boxes)

    # Pass 2: observation/batch photo or frame with a single unambiguous child face
    for entry in entries:
        for img in entry.images:
            if img.kind == 'face':
                continue
            faces = get_faces(img)
            if not faces:
                continue
            face = _match_unique_face(faces, img.box, img.other_boxes)
            if face:
                return head_avatar_crop(get_image(img), face, img.other_boxes)

    # Pass 3: known person track box without front-facing detection -> upper head region
    for entry in entries:
        for img in entry.images:
            if img.box is None:
                continue
            im = get_image(img)
            if im is not None:
                try:
                    return person_head_avatar_crop(im, img.box)
                except MediaError:
                    continue

    return None


@router.get('/{class_id}/avatar/{child_id}')
def child_avatar(class_id: str, child_id: str, teacher=Depends(current_teacher), db: Session = Depends(get_db)):
    check_access(teacher, class_id)
    allowed = roster(db, class_id)
    if child_id not in allowed:
        raise HTTPException(404, '当前幼儿的相册不可用')
    entries = album_groups(db, class_id, allowed).get(child_id, [])
    if not entries:
        raise HTTPException(404, '暂无可用头像')
    cache_key = (class_id, child_id, avatar_revision(entries), id(batch_vision.face_regions))
    with _avatar_cache_lock:
        if cache_key in _avatar_cache:
            _avatar_cache.move_to_end(cache_key)
            cached = _avatar_cache[cache_key]
        else:
            cached = False
    if cached is False:
        avatar = resolve_child_avatar(Storage(), entries)
        if avatar is not None:
            avatar.thumbnail((256, 256))
            cached = jpeg(avatar)
        else:
            cached = None
        with _avatar_cache_lock:
            _avatar_cache[cache_key] = cached
            _avatar_cache.move_to_end(cache_key)
            while len(_avatar_cache) > AVATAR_CACHE_LIMIT:
                _avatar_cache.popitem(last=False)
    if not cached:
        raise HTTPException(404, '暂无可截取的幼儿头部头像')
    return Response(cached, media_type='image/jpeg', headers={'Cache-Control': 'no-store'})


def read_image(storage, image_ref):
    if not storage.exists(image_ref.key):
        raise MediaError('原始画面不可用')
    with Image.open(BytesIO(storage.read(image_ref.key))) as original:
        return ImageOps.exif_transpose(original).convert('RGB')


def read_portrait(storage, image_ref):
    for candidate in (image_ref, *image_ref.alternatives):
        try:
            return face_crop(read_image(storage, candidate), candidate)
        except (OSError, ValueError, Image.DecompressionBombError):
            continue
    raise MediaError('这段素材没有可单独截取的清晰人脸')


@router.get('/{class_id}/{source}/{media_id}/{entry_id}/content/{image_id}')
def image_content(class_id: str, source: Source, media_id: str, entry_id: str, image_id: str,
                  thumbnail: bool = False, teacher=Depends(current_teacher), db: Session = Depends(get_db)):
    check_access(teacher, class_id)
    entry = find_entry(db, class_id, source, media_id, entry_id)
    selected = next((image for image in entry.images if image.id == image_id), None) if entry else None
    if not selected:
        raise HTTPException(404, '素材已移出相册或不可访问')
    try:
        storage = Storage()
        image = read_portrait(storage, selected) if selected.kind == 'face' else read_image(storage, selected)
        if selected.kind != 'face' and thumbnail and selected.box:
            image = crop(image, selected.box)
        size = 480 if thumbnail else 1800
        image.thumbnail((size, size))
        return Response(jpeg(image), media_type='image/jpeg')
    except (OSError, ValueError, Image.DecompressionBombError):
        raise HTTPException(404, '此画面暂不可用') from None


class AlbumEdit(BaseModel):
    revision: str = Field(min_length=32, max_length=32)
    action: Literal['assign', 'remove_image', 'remove_entry']
    child_id: str | None = None
    image_id: str | None = None


@router.patch('/{class_id}/{source}/{media_id}/{entry_id}')
def edit_entry(class_id: str, source: Source, media_id: str, entry_id: str, body: AlbumEdit,
               teacher=Depends(current_teacher), db: Session = Depends(get_db)):
    check_access(teacher, class_id)
    lock_class(db, class_id)
    entry = find_entry(db, class_id, source, media_id, entry_id)
    if not entry or entry.revision != body.revision:
        raise HTTPException(409, '相册内容已变化，请刷新后重试')
    hidden = None
    if body.action == 'assign':
        child = db.get(Child, body.child_id) if body.child_id else None
        if not child or child.class_id != class_id or not child.consent or child.withdrawn_at:
            raise HTTPException(422, '请选择本班已取得采集授权的幼儿')
    elif body.action == 'remove_image':
        selected = next((image for image in entry.images if image.id == body.image_id), None)
        if not selected:
            raise HTTPException(404, '此画面不在当前相册中')
        hidden = f'video:{selected.kind}' if entry.is_video else selected.id
    for member_id in entry.member_ids or (entry.id,):
        row = db.get(AlbumReview, member_id) or AlbumReview(id=member_id, class_id=class_id, media_id=media_id,
                                                          hidden_images=[], version=0)
        if body.action == 'assign':
            row.child_id = child.id
        elif hidden:
            row.hidden_images = [*row.hidden_images, hidden]
        else:
            row.removed = True
        row.version += 1
        db.add(row)
    audit(db, teacher, f'child_album_{body.action}', entry.id, source=entry.source, media_id=entry.media_id)
    db.commit()
    return {'ok': True}
