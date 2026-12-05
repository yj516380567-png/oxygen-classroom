"""Narrow DWS adapter with isolated authorization state for each teacher."""

import json
import os
import re
import shutil
import subprocess
import threading
from urllib.parse import urlsplit

from fastapi import HTTPException

from .config import settings
from .db import SessionLocal
from .models import (
    GuardianBinding,
    GuardianVerification,
    Teacher,
    TeacherConnection,
    now,
    uid,
)


class BridgeError(ValueError):
    pass


def connection_directory(teacher_id):
    if not re.fullmatch(r"[A-Za-z0-9_-]{1,64}", teacher_id):
        raise BridgeError("教师标识无效")
    root = settings().dws_state_path.resolve()
    root.mkdir(parents=True, exist_ok=True, mode=0o700)
    root.chmod(0o700)
    directory = root / teacher_id
    directory.mkdir(exist_ok=True, mode=0o700)
    directory.chmod(0o700)
    return directory


def command_environment(teacher_id):
    env = dict(os.environ)
    for key in ["DWS_CLIENT_ID", "DWS_CLIENT_SECRET", "DWS_CHANNEL"]:
        env.pop(key, None)
    env["DWS_CONFIG_DIR"] = str(connection_directory(teacher_id))
    return env


def run_dws(teacher_id, arguments, *, profile=None, cwd=None, timeout=45):
    binary = shutil.which(settings().dws_binary)
    if not binary:
        raise BridgeError("发送服务尚待安装钉钉连接组件")
    command = [binary, *arguments, "--format", "json"]
    if profile:
        command.extend(["--profile", profile])
    try:
        result = subprocess.run(
            command,
            env=command_environment(teacher_id),
            cwd=cwd,
            capture_output=True,
            text=True,
            timeout=timeout,
        )
    except subprocess.TimeoutExpired:
        raise BridgeError("钉钉调用超时，发送状态需要核实") from None
    try:
        data = json.loads(result.stdout)
    except (ValueError, TypeError):
        raise BridgeError("钉钉返回尚无法核实，请检查连接状态") from None
    return data


def dictionaries(value):
    if isinstance(value, dict):
        yield value
        for item in value.values():
            yield from dictionaries(item)
    elif isinstance(value, list):
        for item in value:
            yield from dictionaries(item)


def require_success(data):
    if data.get("success") is False or data.get("error"):
        raise BridgeError("当前钉钉账号的授权或接口权限需要核对")


def inspect_identity(teacher):
    data = run_dws(teacher.id, ["profile", "list"])
    expected = f"{settings().dingtalk_corp_id}:{teacher.ding_user_id}"
    matches = [
        item for item in data.get("profiles", []) if item.get("profile") == expected
    ]
    if len(matches) != 1:
        raise BridgeError("授权账号与当前教师或学校不一致，请使用本人学校账号重新授权")
    profile = matches[0]
    status = run_dws(teacher.id, ["auth", "status"], profile=expected)
    require_success(status)
    if any(item.get("authenticated") is False for item in dictionaries(status)):
        raise BridgeError("本人钉钉授权已过期，请重新授权")
    return profile


def connection_view(db, teacher):
    connection = db.get(TeacherConnection, teacher.id)
    if (
        connection
        and connection.status == "authorizing"
        and (now() - connection.updated_at.replace(tzinfo=now().tzinfo)).total_seconds()
        > 650
    ):
        connection.status = "expired"
        connection.error = "授权已过期，请重新发起"
        connection.authorization = {}
        db.commit()
    return {
        "status": connection.status if connection else "disconnected",
        "sender": teacher.name,
        "error": connection.error if connection else "",
        "authorization": connection.authorization
        if connection and connection.status == "authorizing"
        else {},
        "available": bool(shutil.which(settings().dws_binary)),
        "profile": connection.profile
        if connection and connection.status == "ready"
        else "",
    }


def parse_authorization(line):
    line = re.sub(r"\x1b\[[0-9;]*m", "", line)
    result = {}
    try:
        data = json.loads(line)
    except ValueError:
        data = {}
    for item in dictionaries(data):
        code = item.get("user_code")
        if isinstance(code, str) and re.fullmatch(r"[A-Z0-9-]{4,20}", code):
            result["user_code"] = code
    for url in re.findall(r'https://[^\s"<>]+', line):
        url = url.rstrip(".,，。)")
        parts = urlsplit(url)
        if parts.hostname and (
            parts.hostname == "dingtalk.com" or parts.hostname.endswith(".dingtalk.com")
        ):
            if not re.search(
                r"access_token|refresh_token|client_secret", parts.query, re.I
            ):
                result["verification_uri"] = url
    match = re.search(
        r"(?:user_code|用户码|授权码|设备码)\s*[:：=]\s*[\"']?([A-Z0-9-]{4,20})", line
    )
    if match:
        result["user_code"] = match.group(1)
    return result


def authorize_in_background(teacher_id, generation):
    process = None
    timer = None
    try:
        binary = shutil.which(settings().dws_binary)
        if not binary:
            raise BridgeError("发送服务尚待安装钉钉连接组件")
        process = subprocess.Popen(
            [binary, "auth", "login", "--device", "--no-browser", "--format", "json"],
            env=command_environment(teacher_id),
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            bufsize=1,
        )
        timer = threading.Timer(600, process.kill)
        timer.daemon = True
        timer.start()
        for line in process.stdout:
            public = parse_authorization(line)
            if public:
                with SessionLocal() as db:
                    connection = db.get(TeacherConnection, teacher_id)
                    if not connection or connection.generation != generation:
                        process.kill()
                        return
                    connection.authorization = {**connection.authorization, **public}
                    db.commit()
        process.wait()
        if process.returncode != 0:
            raise BridgeError("授权未完成或已过期，请重新发起本人授权")
        with SessionLocal() as db:
            teacher = db.get(Teacher, teacher_id)
            profile = inspect_identity(teacher)
            connection = db.get(TeacherConnection, teacher_id)
            if connection and connection.generation == generation:
                connection.status = "ready"
                connection.profile = profile["profile"]
                connection.error = ""
                connection.authorization = {}
                connection.updated_at = now()
                db.commit()
    except Exception as error:
        with SessionLocal() as db:
            connection = db.get(TeacherConnection, teacher_id)
            if connection and connection.generation == generation:
                connection.status = "error"
                connection.error = (
                    str(error)
                    if isinstance(error, BridgeError)
                    else "授权服务未完成，请重新发起"
                )
                connection.authorization = {}
                db.commit()
    finally:
        if timer:
            timer.cancel()
        if process and process.poll() is None:
            process.kill()


def start_authorization(db, teacher):
    if not teacher.ding_user_id:
        raise HTTPException(409, "请管理员先绑定教师的学校钉钉身份")
    if not shutil.which(settings().dws_binary):
        raise HTTPException(503, "发送服务尚待安装钉钉连接组件")
    connection = db.get(TeacherConnection, teacher.id)
    if connection and connection.status == "authorizing":
        return connection_view(db, teacher)
    if not connection:
        connection = TeacherConnection(teacher_id=teacher.id)
        db.add(connection)
    connection.status = "authorizing"
    connection.profile = ""
    connection.generation = uid()
    connection.error = ""
    connection.authorization = {}
    connection.updated_at = now()
    db.commit()
    threading.Thread(
        target=authorize_in_background,
        args=(teacher.id, connection.generation),
        daemon=True,
    ).start()
    return connection_view(db, teacher)


def roster_members(data):
    members = []
    for item in dictionaries(data):
        info = item.get("userInfo") if isinstance(item, dict) else None
        if isinstance(info, dict) and info.get("userId"):
            members.append({"userId": str(info["userId"]), "name": info.get("name", "")})
    return members


def resolve_guardian(teacher_id, name, profile):
    """Resolve a guardian's openDingTalkId through contact +search-user.

    The roster endpoint only returns userId/name, so the openDingTalkId
    recorded at import time is cross-checked against this per-name lookup.
    """
    data = run_dws(
        teacher_id,
        ["contact", "+search-user", "--query", name],
        profile=profile,
    )
    accounts = []
    for item in dictionaries(data):
        if not isinstance(item, dict):
            continue
        open_id = item.get("openDingTalkId")
        user_id = item.get("userId") or item.get("orgUserId")
        if open_id and item.get("name") == name:
            accounts.append({"openDingTalkId": open_id, "userId": str(user_id or "")})
    return accounts


def verify_guardians(db, teacher, class_id):
    connection = db.get(TeacherConnection, teacher.id)
    if not connection or connection.status != "ready":
        raise HTTPException(409, "请先完成本人钉钉授权")
    inspect_identity(teacher)
    # The department comes from the retained, verified class adapter.
    if class_id != "miya-class":
        raise HTTPException(409, "这个班级尚待配置家校通讯录来源")
    data = run_dws(
        teacher.id,
        ["contact", "dept", "list-members", "--depts", "1086467045"],
        profile=connection.profile,
    )
    require_success(data)
    if any(
        item.get("hasMore") is True or item.get("has_more") is True
        for item in dictionaries(data)
    ):
        raise BridgeError("家长名册返回尚不完整，请核对通讯录接口")
    roster = roster_members(data)
    roster_user_ids = {member["userId"] for member in roster}
    roster_names = {member["name"] for member in roster if member["name"]}
    from .family_books import remember_verified_guardian

    verified = 0
    for binding in db.query(GuardianBinding).filter_by(class_id=class_id, enabled=True):
        row = (
            db.query(GuardianVerification)
            .filter_by(teacher_id=teacher.id, binding_id=binding.id)
            .first()
        )
        if row:
            db.delete(row)
        matches = set()
        if binding.name in roster_names:
            accounts = resolve_guardian(teacher.id, binding.name, connection.profile)
            matches = {
                account["userId"] for account in accounts
                if account["openDingTalkId"] == binding.recipient_id and account["userId"] in roster_user_ids
            }
        account_id = next(iter(matches)) if len(matches) == 1 else ""
        remember_verified_guardian(db, binding, account_id)
        if account_id:
            db.add(
                GuardianVerification(
                    teacher_id=teacher.id,
                    binding_id=binding.id,
                    generation=connection.generation,
                    binding_version=binding.version,
                )
            )
            verified += 1
    db.flush()
    return verified
