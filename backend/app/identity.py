"""Class-local subject suggestions. Face templates and face vectors stay server-side."""
from collections import Counter, defaultdict
from functools import lru_cache
import hashlib
import io
import json
import re
import threading
from pathlib import Path

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from PIL import Image
from pydantic import BaseModel, Field
from sqlalchemy import DateTime, JSON, Text
from sqlalchemy.orm import Mapped, Session, mapped_column

from .config import settings
from .db import Base, get_db
from .media import Storage
from .models import Child, now
from .security import audit, current_teacher, require_class

router = APIRouter(prefix='/api/identities')
_model_lock = threading.Lock()


class Identity(Base):
    __tablename__ = 'class_child_identities'
    child_id: Mapped[str] = mapped_column(primary_key=True)
    class_id: Mapped[str] = mapped_column(index=True)
    aliases: Mapped[list] = mapped_column(JSON, default=list)
    consent_reference: Mapped[str] = mapped_column(default='')
    consent_at: Mapped[object | None] = mapped_column(DateTime(timezone=True))
    template: Mapped[str] = mapped_column(Text, default='')
    model_hash: Mapped[str] = mapped_column(default='')


def roster_names(db, class_id):
    result = defaultdict(set)
    rows = db.query(Child).filter_by(class_id=class_id, consent=True, withdrawn_at=None).all()
    aliases = {row.child_id: row.aliases for row in db.query(Identity).filter_by(class_id=class_id)}
    for child in rows:
        for label in [child.name, *aliases.get(child.id, [])]:
            if label.strip():
                result[label].add(child.id)
    return result


def mentions(db, class_id, text):
    names = roster_names(db,class_id)
    if not text or not names:
        return []
    pattern = '|'.join(re.escape(name) for name in sorted(names, key=len, reverse=True))
    return [(match, names[match[0]]) for match in re.finditer(pattern,text)]


def text_matches(db,class_id,text):
    return sorted({next(iter(ids)) for _, ids in mentions(db,class_id,text) if len(ids)==1})


def missing_subjects(batch, media):
    visual = [m for m in media if m.kind in {'image','video'}]
    if not visual or any(m.kind=='audio' for m in media):
        return set()
    visual_ids = {p['child_id'] for m in visual for p in m.people if p.get('child_id')}
    visual_ids.update(m.events['whole_subject_id'] for m in visual if m.events.get('whole_subject_id'))
    if len(batch.child_ids)==1 and (any(m.events.get('work_only') for m in visual) or batch.notes.strip()):
        return set()
    return set(batch.child_ids) - visual_ids


def model_path():
    return settings().face_model_path or settings().vision_models_path / 'face_recognition_sface_2021dec.onnx'


def configured():
    config = settings()
    return bool(config.face_template_key and config.face_model_sha256 and model_path().is_file())


def matching_enabled():
    config = settings()
    return (config.app_mode != 'demo' and config.face_matching_enabled and configured()
            and 0 < config.face_match_threshold < 1 and 0 < config.face_min_margin < 1)


def enrolled_ids(db,class_id):
    if not matching_enabled():
        return set()
    return {identifier for (identifier,) in db.query(Identity.child_id).join(Child, Child.id==Identity.child_id).filter(
        Identity.class_id==class_id, Child.class_id==class_id, Child.consent.is_(True), Child.withdrawn_at.is_(None),
        Identity.consent_at.is_not(None), Identity.template!='',
        Identity.model_hash==settings().face_model_sha256)}


def cipher():
    from cryptography.fernet import Fernet
    return Fernet(settings().face_template_key.encode())


@lru_cache(maxsize=1)
def face_model(path, model_hash):
    import cv2
    if hashlib.sha256(Path(path).read_bytes()).hexdigest() != model_hash:
        raise ValueError('人脸模型校验失败')
    return cv2.FaceRecognizerSF.create(str(path), '')


def features(image):
    import cv2
    import numpy as np
    from .batch_vision import engines
    config = settings()
    image = image.convert('RGB')
    image.thumbnail((1280,1280))
    pixels = cv2.cvtColor(np.asarray(image), cv2.COLOR_RGB2BGR)
    width,height = image.size
    with _model_lock:
        detector = engines()[1]
        model = face_model(model_path(),config.face_model_sha256)
        detector.setInputSize((width,height))
        _, faces = detector.detect(pixels)
        result=[]
        for face in faces if faces is not None else ():
            x,y,w,h = face[:4]
            if min(w,h)<40 or float(face[-1])<0.85:
                continue
            value = model.feature(model.alignCrop(pixels, face)).flatten()
            length = np.linalg.norm(value)
            if length:
                result.append(((float(x+w/2)/width,float(y+h/2)/height), (value/length).tolist()))
        return result


def suggest_faces(db, batch, media, frames, people):
    if not (matching_enabled() and frames and people):
        return
    import numpy as np
    templates = {}
    try:
        encryption = cipher()
        rows = db.query(Identity).join(Child, Child.id==Identity.child_id).filter(
            Identity.class_id==batch.class_id, Child.class_id==batch.class_id,
            Child.consent.is_(True), Child.withdrawn_at.is_(None),
            Identity.consent_at.is_not(None), Identity.template!='',
            Identity.model_hash==settings().face_model_sha256).all()
        for row in rows:
            templates[row.child_id] = np.asarray(json.loads(encryption.decrypt(row.template.encode())))
        if not templates:
            return
        storage = Storage()
        votes = defaultdict(list)
        for index,frame in enumerate(frames):
            with Image.open(io.BytesIO(storage.read(frame['raw_key']))) as image:
                detections = features(image)
            boxes = [(person, b['box']) for person in people for b in person['boxes'] if b['frame']==index]
            for (x,y), vector in detections:
                containing = [p for p,b in boxes if b['x']<=x<=b['x']+b['width']
                              and b['y']<=y<=b['y']+b['height']*.7]
                if len(containing)!=1:
                    continue
                ranked = sorted(((float(max(v @ vector)), child_id) for child_id,v in templates.items()), reverse=True)
                best,child_id = ranked[0]
                # Also enforce a calibrated acceptance threshold when the class has just one template.
                acceptable = best >= settings().face_match_threshold
                if len(ranked)>1:
                    acceptable = acceptable and best-ranked[1][0]>=settings().face_min_margin
                votes[containing[0]['id']].append((index, child_id if acceptable else None, best if acceptable else 0.0))
        minimum = 1 if media.kind=='image' else 2
        for person in people:
            track_votes = votes[person['id']]
            valid_votes = [(idx, cid, score) for idx, cid, score in track_votes if cid]
            counts = Counter(cid for _, cid, _ in valid_votes)
            if len(counts)==1 and not person.get('ambiguous'):
                child_id = next(iter(counts))
                best_score = max(score for _, _, score in valid_votes)
                unique_frames = len({idx for idx, _, _ in valid_votes})
                strong_single = best_score >= min(0.95, settings().face_match_threshold + 0.08)
                if child_id and (unique_frames >= minimum or strong_single):
                    person['suggested_child_id'] = child_id
                    person['suggested_confidence'] = round(best_score, 3)
    except Exception:
        # Local matching is optional. Existing anonymous detection and manual mapping remain usable.
        return


def eligible_child(db,teacher,child_id):
    if teacher.role not in {'admin', 'teacher', 'reviewer'}:
        raise HTTPException(403,'当前账号无权管理本班人脸建档')
    child = db.get(Child,child_id)
    if not child or child.withdrawn_at or not child.consent:
        raise HTTPException(404,'幼儿采集授权不可用')
    require_class(teacher,child.class_id)
    return child


def _save_encrypted_vectors(db, teacher, child, new_vectors: list[list[float]], consent_reference: str, merge: bool = False):
    from .daily import lock_class
    lock_class(db, child.class_id)
    db.refresh(child)
    if child.withdrawn_at or not child.consent:
        raise HTTPException(409, '观察授权已撤回，建档未保存')
    row = db.get(Identity, child.id) or Identity(child_id=child.id, class_id=child.class_id)
    vectors = list(new_vectors)
    if merge and row.template and row.model_hash == settings().face_model_sha256:
        try:
            prev = json.loads(cipher().decrypt(row.template.encode()))
            if isinstance(prev, list):
                vectors = (prev + vectors)[-8:]
        except Exception:
            pass
    sealed = cipher().encrypt(json.dumps(vectors).encode()).decode()
    row.consent_reference = consent_reference.strip() or row.consent_reference or '班内监护人采集授权已生效'
    row.consent_at = now()
    row.template = sealed
    row.model_hash = settings().face_model_sha256
    db.add(row)
    audit(db, teacher, 'biometric_enrollment', child.id)
    db.commit()
    return len(vectors)


@router.get('')
def status(class_id:str, teacher=Depends(current_teacher), db:Session=Depends(get_db)):
    require_class(teacher,class_id)
    rows = db.query(Identity).filter_by(class_id=class_id).all()
    return {'configured':configured() and settings().app_mode!='demo', 'enabled':matching_enabled(),
            'admin':teacher.role in {'admin', 'teacher', 'reviewer'},'entries':{
        row.child_id: {'aliases':row.aliases,'enrolled':bool(row.template and row.consent_at)} for row in rows}}


class Aliases(BaseModel):
    aliases: list[str] = Field(max_length=8)


@router.put('/{child_id}/aliases')
def save_aliases(child_id:str, body:Aliases, teacher=Depends(current_teacher), db:Session=Depends(get_db)):
    child=eligible_child(db,teacher,child_id)
    aliases=list(dict.fromkeys(v.strip() for v in body.aliases if v.strip()))
    if any(not 2<=len(alias)<=30 for alias in aliases):
        raise HTTPException(422,'别名需为 2 至 30 个字符')
    row=db.get(Identity,child.id) or Identity(child_id=child.id,class_id=child.class_id)
    row.aliases=aliases
    db.add(row)
    audit(db,teacher,'identity_aliases_updated',child.id)
    db.commit()
    return {'ok':True}


@router.post('/{child_id}/enrollment')
def enroll(child_id:str, consent_reference:str=Form(default='班内监护人采集授权已生效',max_length=200),
           photos:list[UploadFile]=File(), teacher=Depends(current_teacher), db:Session=Depends(get_db)):
    child=eligible_child(db,teacher,child_id)
    if settings().app_mode=='demo' or not configured():
        raise HTTPException(409,'请在园方环境配置加密密钥及已校验的人脸匹配模型')
    if not (1 <= len(photos) <= 5):
        raise HTTPException(422,'请上传 1 至 5 张清晰的该幼儿单人正面照片')
    templates=[]
    hashes=set()
    try:
        for photo in photos:
            data=photo.file.read(10*1024*1024+1)
            hashed=hashlib.sha256(data).digest()
            if len(data)>10*1024*1024 or hashed in hashes:
                continue
            hashes.add(hashed)
            with Image.open(io.BytesIO(data)) as image:
                found=features(image)
            if len(found)!=1:
                raise ValueError('not-single-face')
            templates.append(found[0][1])
        if not templates:
            raise ValueError('no-valid-photos')
    except Exception:
        raise HTTPException(422,'每张建档照片需包含清晰可辨的单人正脸，请更换照片后重试') from None
    count = _save_encrypted_vectors(db, teacher, child, templates, consent_reference, merge=False)
    return {'ok':True, 'samples': count}


class EnrollFromBatchInput(BaseModel):
    batch_id: str
    media_id: str
    person_id: str


@router.post('/{child_id}/enroll-from-batch')
def enroll_from_batch(child_id: str, body: EnrollFromBatchInput, teacher=Depends(current_teacher), db: Session = Depends(get_db)):
    child = eligible_child(db, teacher, child_id)
    if settings().app_mode == 'demo' or not configured():
        raise HTTPException(409, '本地人脸识别模型尚未配置')
    from .models import BatchMedia, ObservationBatch
    batch = db.get(ObservationBatch, body.batch_id)
    if not batch or batch.deleted_at or batch.class_id != child.class_id:
        raise HTTPException(404, '观察批次不存在')
    media = db.get(BatchMedia, body.media_id)
    if not media or media.batch_id != batch.id:
        raise HTTPException(404, '素材不存在')
    person = next((p for p in (media.people or []) if p.get('id') == body.person_id), None)
    if not person:
        raise HTTPException(404, '画面中未找到对应人物')
    storage = Storage()
    vectors: list[list[float]] = []
    for box_ref in (person.get('boxes') or [])[:6]:
        idx = box_ref.get('frame', 0)
        if not (0 <= idx < len(media.frames or [])):
            continue
        b = box_ref.get('box') or {}
        try:
            with Image.open(io.BytesIO(storage.read(media.frames[idx]['raw_key']))) as image:
                detections = features(image)
            matched_vecs = [
                vec for (fx, fy), vec in detections
                if b.get('x', 0) <= fx <= b.get('x', 0) + b.get('width', 0)
                and b.get('y', 0) <= fy <= b.get('y', 0) + b.get('height', 0) * 0.78
            ]
            if len(matched_vecs) == 1:
                vectors.append(matched_vecs[0])
                if len(vectors) >= 3:
                    break
        except Exception:
            continue
    if not vectors:
        raise HTTPException(422, '当前人物画面未检测到足够清晰的正脸，请换一张正面照片建档')
    count = _save_encrypted_vectors(db, teacher, child, vectors, '班内观察画面确认建档', merge=True)
    return {'ok': True, 'child_id': child.id, 'child_name': child.name, 'samples': count}


class BootstrapInput(BaseModel):
    class_id: str


@router.post('/bootstrap-from-confirmed')
def bootstrap_from_confirmed(body: BootstrapInput, teacher=Depends(current_teacher), db: Session = Depends(get_db)):
    require_class(teacher, body.class_id)
    if teacher.role not in {'admin', 'teacher', 'reviewer'}:
        raise HTTPException(403, '当前账号无权执行人脸学习')
    if settings().app_mode == 'demo' or not configured():
        raise HTTPException(409, '本地人脸识别模型尚未配置')
    from .models import Asset, BatchItem, BatchMedia, Observation
    already = enrolled_ids(db, body.class_id)
    children = db.query(Child).filter_by(class_id=body.class_id, consent=True, withdrawn_at=None).all()
    storage = Storage()
    learned: list[str] = []
    skipped: list[str] = []
    for child in children:
        if child.id in already:
            continue
        obs_list = (
            db.query(Observation)
            .filter(
                Observation.class_id == body.class_id,
                Observation.child_id == child.id,
                Observation.stage == 'confirmed',
                Observation.deleted_at.is_(None),
            )
            .order_by(Observation.observed_at.desc())
            .limit(6)
            .all()
        )
        vectors: list[list[float]] = []
        for obs in obs_list:
            assets = db.query(Asset).filter_by(observation_id=obs.id).all()
            for asset in assets:
                if asset.kind not in {'image', 'video'}:
                    continue
                keys = [f.get('raw_key') for f in (asset.frames or []) if f.get('raw_key')]
                if not keys and asset.kind == 'image' and asset.key:
                    keys = [asset.key]
                for key in keys[:4]:
                    try:
                        with Image.open(io.BytesIO(storage.read(key))) as image:
                            found = features(image)
                        if len(found) == 1:
                            vectors.append(found[0][1])
                            if len(vectors) >= 3:
                                break
                    except Exception:
                        continue
                if len(vectors) >= 3:
                    break
            if len(vectors) < 3:
                batch_item = db.query(BatchItem).filter_by(observation_id=obs.id).first()
                if batch_item:
                    b_media = db.query(BatchMedia).filter_by(batch_id=batch_item.batch_id, status='ready').all()
                    for bm in b_media:
                        for person in (bm.people or []):
                            if person.get('child_id') != child.id:
                                continue
                            for box_ref in (person.get('boxes') or [])[:4]:
                                idx = box_ref.get('frame', 0)
                                if not (0 <= idx < len(bm.frames or [])):
                                    continue
                                b = box_ref.get('box') or {}
                                raw_k = bm.frames[idx].get('raw_key')
                                if not raw_k:
                                    continue
                                try:
                                    with Image.open(io.BytesIO(storage.read(raw_k))) as image:
                                        detections = features(image)
                                    matched_vecs = [
                                        vec for (fx, fy), vec in detections
                                        if b.get('x', 0) <= fx <= b.get('x', 0) + b.get('width', 0)
                                        and b.get('y', 0) <= fy <= b.get('y', 0) + b.get('height', 0) * 0.78
                                    ]
                                    if len(matched_vecs) == 1:
                                        vectors.append(matched_vecs[0])
                                        if len(vectors) >= 3:
                                            break
                                except Exception:
                                    continue
                            if len(vectors) >= 3:
                                break
                        if len(vectors) >= 3:
                            break
            if len(vectors) >= 3:
                break
        if vectors:
            _save_encrypted_vectors(db, teacher, child, vectors, '从本班已确认观察自动学习', merge=False)
            learned.append(child.name)
        elif obs_list:
            skipped.append(child.name)
    return {'ok': True, 'learned': learned, 'skipped': skipped, 'total_enrolled': len(enrolled_ids(db, body.class_id))}


def clear_template(db,child_id):
    row=db.get(Identity,child_id)
    if row:
        row.template=''
        row.model_hash=''
        row.consent_reference=''
        row.consent_at=None
    from .models import BatchMedia, ObservationBatch
    child=db.get(Child,child_id)
    media=db.query(BatchMedia).join(ObservationBatch,ObservationBatch.id==BatchMedia.batch_id).filter(
        ObservationBatch.class_id==child.class_id)
    for item in media:
        if any(person.get('suggested_child_id')==child_id for person in item.people):
            item.people=[{k:v for k,v in person.items() if k!='suggested_child_id' or v!=child_id} for person in item.people]


@router.delete('/{child_id}/enrollment')
def revoke(child_id:str,teacher=Depends(current_teacher),db:Session=Depends(get_db)):
    child=eligible_child(db,teacher,child_id)
    from .daily import lock_class
    lock_class(db,child.class_id)
    clear_template(db,child.id)
    audit(db,teacher,'biometric_enrollment_revoked',child.id)
    db.commit()
    return {'ok':True}
