import hashlib
import hmac
import re
import secrets
from datetime import timedelta, timezone

import httpx
from fastapi import Depends, HTTPException, Request, Response
from sqlalchemy.orm import Session

from .config import settings
from .db import get_db
from .models import AuditEvent, Child, LoginSession, Teacher, now


def audit(db, teacher, action, object_id, **details):
    db.add(
        AuditEvent(
            teacher_id=teacher.id, action=action, object_id=object_id, details=details
        )
    )


def session_hash(token):
    return hmac.new(
        settings().session_secret.encode(), token.encode(), hashlib.sha256
    ).hexdigest()


def issue_session(db: Session, teacher: Teacher, response: Response):
    token = secrets.token_urlsafe(48)
    csrf = secrets.token_urlsafe(32)
    db.add(
        LoginSession(
            token_hash=session_hash(token),
            teacher_id=teacher.id,
            csrf_token=csrf,
            expires_at=now() + timedelta(hours=10),
        )
    )
    db.commit()
    response.set_cookie(
        settings().session_cookie_name,
        token,
        httponly=True,
        secure=settings().cookie_secure,
        samesite="lax",
        max_age=36000,
        path="/",
    )
    return csrf


def current_teacher(request: Request, db: Session = Depends(get_db)):
    raw = request.cookies.get(settings().session_cookie_name, "")
    record = db.get(LoginSession, session_hash(raw))
    if not record or record.expires_at.replace(tzinfo=timezone.utc) < now():
        if settings().app_mode in {"demo", "local"}:
            raise HTTPException(401, "本机工作台登录已过期，请重新连接")
        raise HTTPException(401, "请从钉钉工作台重新进入")
    teacher = db.get(Teacher, record.teacher_id)
    if not teacher or not teacher.active:
        raise HTTPException(403, "账号已停用")
    if request.method not in {"GET", "HEAD", "OPTIONS"}:
        origin = request.headers.get("origin")
        allowed = {value.strip() for value in settings().allowed_origins.split(",")}
        allowed.add(settings().public_base_url.rstrip("/"))
        if origin and origin not in allowed:
            raise HTTPException(403, "请求来源未获授权")
        if not secrets.compare_digest(
            request.headers.get("x-csrf-token", ""), record.csrf_token
        ):
            raise HTTPException(
                403, "安全校验已过期，请刷新页面",
                headers={"X-Compass-Session": "csrf"},
            )
    request.state.login_session = record
    return teacher


def require_class(teacher: Teacher, class_id: str):
    if class_id not in teacher.class_ids:
        raise HTTPException(403, "当前账号没有这个班级的访问权限")


def require_editor(teacher):
    if teacher.role not in {"teacher", "reviewer", "admin"}:
        raise HTTPException(403, "当前账号为只读权限")


def redact(text: str, db: Session):
    result = text
    for child in db.query(Child).all():
        if child.name and len(child.name) >= 2:
            result = result.replace(child.name, f"幼儿{child.code}")
    result = re.sub(r"(?<!\d)1[3-9]\d{9}(?!\d)", "[手机号已隐去]", result)
    result = re.sub(r"(?<!\d)\d{17}[\dXx](?!\d)", "[证件号已隐去]", result)
    result = re.sub(r"[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}", "[邮箱已隐去]", result)
    return result


def dingtalk_user(auth_code: str):
    config = settings()
    if not all(
        [config.dingtalk_corp_id, config.dingtalk_app_key, config.dingtalk_app_secret]
    ):
        raise HTTPException(503, "钉钉应用凭证尚待配置")
    try:
        with httpx.Client(timeout=20) as client:
            token_response = client.post(
                "https://api.dingtalk.com/v1.0/oauth2/accessToken",
                json={
                    "appKey": config.dingtalk_app_key,
                    "appSecret": config.dingtalk_app_secret,
                },
            )
            token_response.raise_for_status()
            token = token_response.json().get("accessToken")
            if not token:
                raise ValueError("access token missing")
            user_response = client.post(
                "https://oapi.dingtalk.com/topapi/v2/user/getuserinfo",
                params={"access_token": token},
                json={"code": auth_code},
            )
            user_response.raise_for_status()
            data = user_response.json()
            if data.get("errcode") != 0 or not data.get("result", {}).get("userid"):
                raise ValueError("authorization code rejected")
            return data["result"]["userid"]
    except (httpx.HTTPError, ValueError, KeyError):
        raise HTTPException(502, "钉钉身份验证失败，请从工作台重新进入") from None
