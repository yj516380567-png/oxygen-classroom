"""DingTalk-authenticated family reading, separate from teacher sessions."""

from datetime import datetime, timedelta, timezone
import secrets

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, Field
from sqlalchemy import DateTime, String, and_
from sqlalchemy.orm import Mapped, Session, mapped_column

from .config import settings
from .db import Base, get_db
from .growth_books import GrowthBook, book_view, edition_photo, edition_versions, eligible_child, evidence_is_current
from .models import Child, GuardianBinding, now
from .security import dingtalk_user, session_hash

router = APIRouter(prefix='/api/family')
COOKIE = 'miya_family_session'
SESSION_SECONDS = 14400


class GuardianIdentity(Base):
    __tablename__ = 'family_guardian_identities'
    binding_id: Mapped[str] = mapped_column(String(64), primary_key=True)
    binding_version: Mapped[int] = mapped_column()
    corp_id: Mapped[str] = mapped_column(String(100))
    recipient_id: Mapped[str] = mapped_column(String(200))
    account_id: Mapped[str] = mapped_column(String(200), index=True)


class FamilySession(Base):
    __tablename__ = 'family_sessions'
    token_hash: Mapped[str] = mapped_column(String(64), primary_key=True)
    corp_id: Mapped[str] = mapped_column(String(100))
    account_id: Mapped[str] = mapped_column(String(200))
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class Login(BaseModel):
    code: str = Field(min_length=1, max_length=300)


def remember_verified_guardian(db, binding, account_id):
    corp = settings().dingtalk_corp_id
    identity = db.get(GuardianIdentity, binding.id)
    if not account_id or not corp:
        if identity:
            db.delete(identity)
        return
    if not identity:
        identity = GuardianIdentity(binding_id=binding.id)
        db.add(identity)
    identity.corp_id = corp
    identity.account_id = account_id
    identity.binding_version = binding.version
    identity.recipient_id = binding.recipient_id


def family_enabled():
    value = settings()
    return bool(value.family_books_enabled and value.cookie_secure and value.public_base_url.startswith('https://')
                and value.dingtalk_corp_id and value.dingtalk_app_key and value.dingtalk_app_secret)


def check_origin(connection):
    if connection.headers.get('origin') != settings().public_base_url.rstrip('/'):
        raise HTTPException(403, '请从学校成长书入口进入')


def guardian_bindings(db, account_id, corp_id):
    return db.query(GuardianBinding).join(
        GuardianIdentity, and_(
            GuardianIdentity.binding_id == GuardianBinding.id,
            GuardianIdentity.binding_version == GuardianBinding.version,
            GuardianIdentity.recipient_id == GuardianBinding.recipient_id,
        ),
    ).filter(
        GuardianBinding.enabled.is_(True), GuardianIdentity.account_id == account_id,
        GuardianIdentity.corp_id == corp_id,
    )


def family_session(connection, db):
    if not family_enabled():
        raise HTTPException(404, '家长阅读入口尚未开放')
    raw = connection.cookies.get(COOKIE, '')
    row = db.get(FamilySession, session_hash(f'family:{raw}')) if raw else None
    if not row or row.corp_id != settings().dingtalk_corp_id or row.expires_at.replace(tzinfo=timezone.utc) <= now():
        raise HTTPException(401, '请先通过钉钉登录')
    return row


def current_family(request: Request, db: Session = Depends(get_db)):
    if request.method not in {'GET', 'HEAD', 'OPTIONS'}:
        check_origin(request)
    return family_session(request, db)


def family_book(db, session, book_id):
    book = db.get(GrowthBook, book_id)
    if not book or book.status != 'published' or not guardian_bindings(
        db, session.account_id, session.corp_id,
    ).filter(GuardianBinding.child_id == book.child_id, GuardianBinding.class_id == book.class_id).first():
        raise HTTPException(404, '成长书不可访问')
    child = eligible_child(db, book.child_id)
    if child.class_id != book.class_id or not evidence_is_current(db, child, edition_versions(book)):
        raise HTTPException(404, '成长书不可访问')
    return book, child


@router.get('/config')
def config():
    return {'enabled': family_enabled(), 'corp_id': settings().dingtalk_corp_id if family_enabled() else ''}


@router.post('/auth/dingtalk')
def login(body: Login, request: Request, response: Response, db: Session = Depends(get_db)):
    check_origin(request)
    if not family_enabled():
        raise HTTPException(404, '家长阅读入口尚未开放')
    account = dingtalk_user(body.code)
    corp = settings().dingtalk_corp_id
    if not guardian_bindings(db, account, corp).first():
        raise HTTPException(403, '请联系班级老师核验钉钉家长身份')
    token = secrets.token_urlsafe(48)
    db.add(FamilySession(token_hash=session_hash(f'family:{token}'), corp_id=corp, account_id=account,
                         expires_at=now() + timedelta(seconds=SESSION_SECONDS)))
    db.commit()
    response.set_cookie(COOKIE, token, httponly=True, secure=True, samesite='lax',
                        max_age=SESSION_SECONDS, path='/api/family')
    return {'ok': True}


@router.post('/auth/logout')
def logout(response: Response, session=Depends(current_family), db: Session = Depends(get_db)):
    db.delete(session)
    db.commit()
    response.delete_cookie(COOKIE, path='/api/family', secure=True, httponly=True, samesite='lax')
    return {'ok': True}


@router.get('/books')
def books(session=Depends(current_family), db: Session = Depends(get_db)):
    bindings = guardian_bindings(db, session.account_id, session.corp_id).all()
    allowed = {(row.class_id, row.child_id) for row in bindings}
    if not allowed:
        return []
    result = []
    for book in db.query(GrowthBook).filter(
        GrowthBook.status == 'published', GrowthBook.child_id.in_({child for _, child in allowed}),
    ).order_by(GrowthBook.published_at.desc()):
        if (book.class_id, book.child_id) not in allowed:
            continue
        child = db.get(Child, book.child_id)
        if child and child.consent and not child.withdrawn_at and child.class_id == book.class_id and evidence_is_current(db, child, edition_versions(book)):
            result.append({**book_view(db, child, book, family=True, content=False), 'child_name': child.name})
    return result


@router.get('/books/{book_id}')
def read_book(book_id: str, session=Depends(current_family), db: Session = Depends(get_db)):
    book, child = family_book(db, session, book_id)
    return {**book_view(db, child, book, family=True), 'child_name': child.name}


@router.get('/books/{book_id}/photos/{index}')
def photo(book_id: str, index: int, request: Request, session=Depends(current_family), db: Session = Depends(get_db)):
    book, child = family_book(db, session, book_id)
    return edition_photo(db, child, book, index, request, family=True)
