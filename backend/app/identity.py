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
                votes[containing[0]['id']].append((index,child_id if acceptable else None))
        minimum = 1 if media.kind=='image' else 2
        for person in people:
            track_votes = votes[person['id']]
            counts=Counter(child_id for _,child_id in track_votes)
            if len(counts)==1 and not person['ambiguous']:
                child_id = next(iter(counts))
                if child_id and len({index for index,_ in track_votes})>=minimum:
                    person['suggested_child_id']=child_id
    except Exception:
        # Local matching is optional. Existing anonymous detection and manual mapping remain usable.
        return


def eligible_child(db,teacher,child_id):
    if teacher.role != 'admin':
        raise HTTPException(403,'请由园方管理员管理姓名与人脸建档')
    child = db.get(Child,child_id)
    if not child or child.withdrawn_at or not child.consent:
        raise HTTPException(404,'幼儿采集授权不可用')
    require_class(teacher,child.class_id)
    return child


@router.get('')
def status(class_id:str, teacher=Depends(current_teacher), db:Session=Depends(get_db)):
    require_class(teacher,class_id)
    rows = db.query(Identity).filter_by(class_id=class_id).all()
    return {'configured':configured() and settings().app_mode!='demo', 'enabled':matching_enabled(),
            'admin':teacher.role=='admin','entries':{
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
def enroll(child_id:str, consent_reference:str=Form(min_length=2,max_length=200),
           photos:list[UploadFile]=File(), teacher=Depends(current_teacher), db:Session=Depends(get_db)):
    child=eligible_child(db,teacher,child_id)
    if not consent_reference.strip():
        raise HTTPException(422,'请输入监护人专项同意记录编号')
    if settings().app_mode=='demo' or not configured():
        raise HTTPException(409,'请在园方环境配置加密密钥及已校验的人脸匹配模型')
    if len(photos)!=3:
        raise HTTPException(422,'请上传三张清晰的同一幼儿单人照片')
    templates=[]
    hashes=set()
    try:
        for photo in photos:
            data=photo.file.read(10*1024*1024+1)
            hashed=hashlib.sha256(data).digest()
            if len(data)>10*1024*1024 or hashed in hashes:
                raise ValueError()
            hashes.add(hashed)
            with Image.open(io.BytesIO(data)) as image:
                found=features(image)
            if len(found)!=1:
                raise ValueError()
            templates.append(found[0][1])
        sealed=cipher().encrypt(json.dumps(templates).encode()).decode()
    except Exception:
        raise HTTPException(422,'建档图片需各有一张清晰正脸，请更换照片或检查本地模型配置') from None
    from .daily import lock_class
    lock_class(db,child.class_id)
    db.refresh(child)
    if child.withdrawn_at or not child.consent:
        raise HTTPException(409,'观察授权已撤回，建档未保存')
    row=db.get(Identity,child.id) or Identity(child_id=child.id,class_id=child.class_id)
    row.consent_reference=consent_reference.strip()
    row.consent_at=now()
    row.template=sealed
    row.model_hash=settings().face_model_sha256
    db.add(row)
    audit(db,teacher,'biometric_enrollment',child.id)
    db.commit()
    return {'ok':True}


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
