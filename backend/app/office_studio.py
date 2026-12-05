"""Class-scoped Custom Model APIs, Dynamic Classroom Agents, Editable Prompts,
Multi-Agent Collaboration, and Knowledge Base CRUD."""
from __future__ import annotations

import base64
import hashlib
import ipaddress
import json
import os
import re
import socket
import time
from pathlib import Path
from urllib.parse import urlparse, urlunparse

import httpcore
import httpx
from cryptography.fernet import Fernet, InvalidToken
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field, field_validator
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from . import ai, learning_methods, teacher_guidance
from .agent_models import (
    AgentCall,
    CustomAgent,
    CustomKnowledgeEntry,
    CustomModelProvider,
    HiddenKnowledgeEntry,
    TeacherModelPreference,
)
from .agent_prompts import REGISTRY, role_prompt as builtin_role_prompt
from .config import original_media_allowed, settings
from .db import SessionLocal, get_db
from .models import Knowledge, now, uid
from .security import audit, current_teacher, redact, require_class, require_editor

router = APIRouter(prefix='/api/office')

MAX_CUSTOM_PROVIDERS = 12
MAX_CUSTOM_AGENTS = 8
MAX_CUSTOM_KNOWLEDGE = 200
MAX_PROMPT_CHARS = 12000
MAX_PROVIDER_RESPONSE_BYTES = 512 * 1024
ENC_PREFIX = 'enc:v1:'

VALID_KNOWLEDGE_CATEGORIES = {'compass', 'guidance', 'methods', 'books'}
VALID_KNOWLEDGE_STAGES = {'media', 'notice', 'recognize', 'respond', 'assemble', 'daily', 'research', 'coordinator'}
VALID_AVATAR_STYLES = {'neat', 'curly', 'bob', 'glasses', 'pony', 'clip', 'streak'}
HEX_COLOR_RE = re.compile(r'^#[0-9a-fA-F]{6}$')

BUILTIN_MAP = {r['id']: r for r in REGISTRY['roles']}
BUILTIN_DEFAULT_HANDOFFS: dict[str, list[str]] = {
    'media': ['notice'],
    'notice': ['recognize'],
    'recognize': ['respond'],
    'respond': ['assemble'],
    'assemble': ['coordinator'],
    'daily': [],
    'research': [],
    'coordinator': [],
}
BUILTIN_VISUALS: dict[str, dict] = {
    'media': {'color': '#cab8a0', 'style': 'curly', 'x': -3.15, 'z': 0.35},
    'notice': {'color': '#c29378', 'style': 'bob', 'x': -1.15, 'z': -0.65},
    'recognize': {'color': '#95a898', 'style': 'glasses', 'x': 4.35, 'z': 1.95},
    'respond': {'color': '#d3b58c', 'style': 'pony', 'x': 4.15, 'z': 4.25},
    'assemble': {'color': '#8ea298', 'style': 'glasses', 'x': 2.65, 'z': -3.35},
    'daily': {'color': '#cfb4a5', 'style': 'clip', 'x': -4.25, 'z': -2.95},
    'research': {'color': '#aab2a5', 'style': 'streak', 'x': 3.95, 'z': -1.45},
    'coordinator': {'color': '#869e87', 'style': 'neat', 'x': -0.65, 'z': 1.35},
}
CUSTOM_SEAT_POOL: list[tuple[float, float]] = [
    (-1.95, 3.35),
    (2.15, 3.65),
    (-2.05, -2.55),
    (1.25, -2.75),
    (2.65, 0.25),
    (-4.55, 0.95),
    (0.35, 4.35),
    (4.35, -2.65),
]
DEFAULT_CUSTOM_SWATCHES = ['#9ab0a1', '#d6b48c', '#c79b89', '#99a8ba', '#b7a6b9', '#8da393']

# 4 curated kindergarten multi-perspective role presets (can join Roundtables directly or be added to 3D classroom)
KINDERGARTEN_ROLE_PRESETS: list[dict] = [
    {
        'id': 'preset_child_voice',
        'name': '芽宝视角',
        'title': '儿童兴趣与自主体验视角',
        'stance_label': '儿童主体与自主体验',
        'avatar_color': '#d6b48c',
        'avatar_style': 'pony',
        'prompt_text': (
            '【核心立场】始终站在幼儿当下的感官体验、兴趣动机、游戏控制感与情绪安全感出发，检验成人预设的规则、材料与节奏是否真的好玩、可操作、有自主空间。\n'
            '【重点追问】\n'
            '1. 孩子在这个情境下真正在探索或尝试解决什么？\n'
            '2. 成人规则、等待时间或材料摆放是否在无意中打断了孩子的专注与自主？\n'
            '3. 如果把选择权还给孩子，哪一个微小的材料或流程改动最能激发自然参与？\n'
            '【表达底线】禁止揣测心理障碍或贴标签，所有推断必须落回具体可见动作、语言或情境条件。'
        ),
    },
    {
        'id': 'preset_life_teacher',
        'name': '班组协同顾问',
        'title': '配班、保育与一日生活衔接视角',
        'stance_label': '保教协同与动线落地',
        'avatar_color': '#8da393',
        'avatar_style': 'clip',
        'prompt_text': (
            '【核心立场】代表主班、配班与保育老师的真实现场协同需求，关注一日生活过渡、动线拥堵、材料整理负担、照护衔接与多岗位配合可行性。\n'
            '【重点追问】\n'
            '1. 这个方案在进餐、午睡、如厕、饮水、户外转换的高峰时段会不会增加拥堵或安全盲区？\n'
            '2. 主班、配班、生活老师各自在这个环节具体做什么，交接点在哪里？\n'
            '3. 有没有更省力、不折腾老师、每天都能稳定跑通的实操做法？\n'
            '【表达底线】不空谈理想化理念，优先给出低摩擦、可落地的岗位分工与过渡流程微调。'
        ),
    },
    {
        'id': 'preset_safety_policy',
        'name': '合规与安全官',
        'title': '园所安全底线与反小学化守门人',
        'stance_label': '安全底线与去小学化',
        'avatar_color': '#99a8ba',
        'avatar_style': 'glasses',
        'prompt_text': (
            '【核心立场】依据《3—6岁儿童学习与发展指南》《幼儿园保育教育质量评估指南》与园所安全常规，守住物理安全、隐私边界与反对小学化/量化排名的红线。\n'
            '【重点追问】\n'
            '1. 活动材料、空间动线或户外环节是否存在磕碰、吞咽、过敏或视线死角隐患？\n'
            '2. 方案或家长回应中是否潜藏提前识字算数训练、横向比较、打分排名或贴标签倾向？\n'
            '3. 涉及照片/成长展示时是否满足家长知情同意与脱敏要求？\n'
            '【表达底线】只对真实存在的风险点提出具体可替代方案，不为了挑刺而制造焦虑。'
        ),
    },
    {
        'id': 'preset_parent_view',
        'name': '家长视角',
        'title': '家庭真实关切与沟通理解视角',
        'stance_label': '家庭关切与家园互信',
        'avatar_color': '#c79b89',
        'avatar_style': 'bob',
        'prompt_text': (
            '【核心立场】站在普通家长的真实担忧、生活经验与信息差角度审视方案与沟通话术，提前发现容易引起误解、焦虑或觉得“被敷衍”的表达。\n'
            '【重点追问】\n'
            '1. 家长听到这句话或看到这项安排时，最先担心的具体问题是什么（安全、吃亏、适应还是学不到东西）？\n'
            '2. 哪些专业术语会让家长听不懂，怎么换成生活化且有观察事实支撑的表达？\n'
            '3. 家庭在家里可以顺手配合哪一件零负担的小事？\n'
            '【表达底线】不把家长预设为对立面，帮助老师看见焦虑背后的爱与关切，促成专业且温和的互信。'
        ),
    },
]
KINDERGARTEN_PRESET_MAP = {p['id']: p for p in KINDERGARTEN_ROLE_PRESETS}


# =============================================================================
# Secret Encryption at Rest (Fernet AES-128-CBC + HMAC-SHA256)
# =============================================================================


def _secret_fernet() -> Fernet:
    cfg = settings()
    seed = (cfg.session_secret or '').strip()
    if not seed:
        key_file = Path('.runtime/.studio_secret.key')
        try:
            if key_file.exists():
                seed = key_file.read_text(encoding='utf-8').strip()
            else:
                key_file.parent.mkdir(parents=True, exist_ok=True)
                seed = base64.urlsafe_b64encode(os.urandom(32)).decode('ascii')
                key_file.write_text(seed, encoding='utf-8')
                os.chmod(key_file, 0o600)
        except OSError:
            # Read-only or ephemeral test environments
            seed = 'jianya-opc-ephemeral-studio-key'
    digest = hashlib.sha256(f'jianya-studio-v1:{seed}'.encode('utf-8')).digest()
    return Fernet(base64.urlsafe_b64encode(digest))


def encrypt_api_key(raw: str) -> str:
    clean = (raw or '').strip()
    if not clean:
        return ''
    if clean.startswith(ENC_PREFIX):
        return clean
    token = _secret_fernet().encrypt(clean.encode('utf-8')).decode('ascii')
    return f'{ENC_PREFIX}{token}'


def decrypt_api_key(stored: str) -> str:
    raw = (stored or '').strip()
    if not raw:
        return ''
    if not raw.startswith(ENC_PREFIX):
        # Legacy plaintext compatibility
        return raw
    token = raw.removeprefix(ENC_PREFIX)
    try:
        return _secret_fernet().decrypt(token.encode('ascii')).decode('utf-8')
    except InvalidToken:
        return ''


def mask_api_key(stored: str) -> str:
    clean = decrypt_api_key(stored)
    if not clean:
        return ''
    if len(clean) <= 8:
        return '••••'
    return f'{clean[:4]}••••{clean[-4:]}'


# =============================================================================
# SSRF-Hardened URL Canonicalization & Pinned-IP Transport
# =============================================================================


def _normalize_ip(ip_str: str) -> ipaddress.IPv4Address | ipaddress.IPv6Address | None:
    try:
        ip = ipaddress.ip_address(ip_str)
    except ValueError:
        return None
    if isinstance(ip, ipaddress.IPv6Address) and ip.ipv4_mapped is not None:
        return ip.ipv4_mapped
    return ip


def _is_blocked_ip(ip_str: str, *, allow_loopback: bool) -> bool:
    ip = _normalize_ip(ip_str)
    if ip is None:
        return True
    # Always block link-local / cloud metadata, multicast, unspecified, reserved
    if ip.is_link_local or ip.is_multicast or ip.is_unspecified or ip.is_reserved:
        return True
    if ip.is_loopback:
        return not allow_loopback
    # Block RFC1918 / ULA / CGNAT / non-globally-routable unicast everywhere!
    if ip.is_private or not ip.is_global:
        return True
    return False


def _canonical_origin(raw_url: str) -> tuple[str, str, int]:
    parsed = urlparse((raw_url or '').strip())
    scheme = (parsed.scheme or '').lower()
    host = (parsed.hostname or '').lower()
    port = parsed.port or (443 if scheme == 'https' else 80)
    return scheme, host, port


def _validate_and_resolve_url(raw_url: str, *, resolve_dns: bool = False) -> tuple[str, str, str | None]:
    """Validate and canonicalize provider URL. Returns (canonical_url, hostname, pinned_ip_or_None)."""
    url = (raw_url or '').strip()
    parsed = urlparse(url)
    scheme = (parsed.scheme or '').lower()
    if scheme not in {'http', 'https'} or not parsed.hostname:
        raise HTTPException(422, '请输入有效的 https:// API 地址（本机 Ollama 可使用 http://localhost）')
    if parsed.username or parsed.password:
        raise HTTPException(422, 'API 地址中不能包含用户名或密码')
    if parsed.query or parsed.fragment:
        raise HTTPException(422, 'API Base URL 不能包含查询参数或锚点片段')
    path_segments = [seg for seg in (parsed.path or '').split('/') if seg]
    if any(seg in {'.', '..'} for seg in path_segments):
        raise HTTPException(422, 'API 地址路径包含非法目录跳转')

    host = parsed.hostname.lower().rstrip('.')
    if not host or host in {'metadata.google.internal', 'metadata'}:
        raise HTTPException(422, '不允许访问元数据或保留主机名')

    allow_loopback = settings().app_mode in {'local', 'demo'}
    is_loopback_host = host in {'localhost', 'localhost.localdomain'}
    literal_ip = _normalize_ip(host)
    if literal_ip is not None:
        is_loopback_host = literal_ip.is_loopback
        if _is_blocked_ip(host, allow_loopback=allow_loopback):
            raise HTTPException(422, '当前运行环境不允许连接该内网或保留地址')
    elif is_loopback_host and not allow_loopback:
        raise HTTPException(422, '生产环境不允许连接本地回环地址')

    # Require HTTPS for all remote destinations; allow plain HTTP only for local loopback (e.g. Ollama)
    if scheme == 'http' and not (allow_loopback and is_loopback_host):
        raise HTTPException(422, '远程自定义 API 必须使用 https:// 加密协议以保护密钥安全')

    port = parsed.port or (443 if scheme == 'https' else 80)
    netloc = f'[{host}]' if ':' in host else host
    if (scheme == 'https' and port != 443) or (scheme == 'http' and port != 80):
        netloc = f'{netloc}:{port}'
    clean_path = '/' + '/'.join(path_segments) if path_segments else ''
    canonical = urlunparse((scheme, netloc, clean_path.rstrip('/'), '', '', ''))

    pinned_ip: str | None = None
    if resolve_dns:
        try:
            infos = socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)
        except OSError:
            raise HTTPException(422, '无法解析该 API 域名，请检查地址和网络连接') from None
        if not infos:
            raise HTTPException(422, '无法解析该 API 域名，请检查地址和网络连接')
        for info in infos:
            addr = info[4][0]
            if _is_blocked_ip(addr, allow_loopback=allow_loopback):
                raise HTTPException(422, '目标地址解析到了受限制的保留或内网 IP')
            if pinned_ip is None:
                norm = _normalize_ip(addr)
                pinned_ip = str(norm) if norm else addr
    return canonical, host, pinned_ip


def validate_provider_url(raw_url: str, *, resolve_dns: bool = False) -> str:
    canonical, _, _ = _validate_and_resolve_url(raw_url, resolve_dns=resolve_dns)
    return canonical


class _PinnedSyncBackend(httpcore.SyncBackend):
    """Connects TCP directly to the vetted IP while preserving TLS SNI/certificate hostname."""

    def __init__(self, expected_host: str, pinned_ip: str) -> None:
        super().__init__()
        self._expected_host = expected_host.lower().rstrip('.')
        self._pinned_ip = pinned_ip

    def connect_tcp(self, host, port, timeout=None, local_address=None, socket_options=None):
        if (host or '').lower().rstrip('.') != self._expected_host:
            raise httpcore.ConnectError('Target host mismatch against vetted destination')
        return super().connect_tcp(
            self._pinned_ip,
            port,
            timeout=timeout,
            local_address=local_address,
            socket_options=socket_options,
        )


def _pinned_http_client(expected_host: str, pinned_ip: str | None, *, timeout: float) -> httpx.Client:
    transport = httpx.HTTPTransport(trust_env=False)
    if pinned_ip:
        transport._pool._network_backend = _PinnedSyncBackend(expected_host, pinned_ip)
    return httpx.Client(
        transport=transport,
        trust_env=False,
        follow_redirects=False,
        timeout=httpx.Timeout(timeout, connect=15.0),
    )


def _chat_completions_url(canonical_base: str) -> str:
    parsed = urlparse(canonical_base)
    path = parsed.path.rstrip('/')
    if not path.endswith('/chat/completions'):
        path = f'{path}/chat/completions'
    return urlunparse((parsed.scheme, parsed.netloc, path, '', '', ''))


def _extract_json_text(raw: str) -> str:
    text = (raw or '').strip()
    if text.startswith('```'):
        text = re.sub(r'^```[a-zA-Z0-9_-]*\s*', '', text)
        text = re.sub(r'\s*```$', '', text)
    return text.strip()


def _messages_have_images(messages: list[dict]) -> bool:
    for msg in messages:
        content = msg.get('content')
        if isinstance(content, list):
            for part in content:
                if isinstance(part, dict) and part.get('type') in {'image_url', 'input_image', 'image'}:
                    return True
    return False


def _read_bounded_json(resp: httpx.Response) -> dict:
    chunks: list[bytes] = []
    total = 0
    for chunk in resp.iter_bytes():
        total += len(chunk)
        if total > MAX_PROVIDER_RESPONSE_BYTES:
            raise ValueError('自定义模型返回数据过大，已中止读取')
        chunks.append(chunk)
    try:
        data = json.loads(b''.join(chunks).decode('utf-8'))
    except (UnicodeDecodeError, ValueError):
        raise ValueError('自定义模型返回了非 JSON 响应') from None
    if not isinstance(data, dict):
        raise ValueError('自定义模型响应格式异常')
    return data


def call_custom_provider(
    provider: CustomModelProvider,
    messages: list[dict],
    *,
    json_mode: bool = False,
    max_tokens: int = 4096,
    timeout: float = 90.0,
) -> tuple[str, dict, str]:
    """Invoke an OpenAI-compatible /chat/completions endpoint safely (pinned IP, no proxy, no redirects)."""
    try:
        canonical, host, pinned_ip = _validate_and_resolve_url(provider.base_url, resolve_dns=True)
    except HTTPException as exc:
        raise ValueError(str(exc.detail)) from None

    endpoint = _chat_completions_url(canonical)
    headers = {'Content-Type': 'application/json'}
    raw_key = decrypt_api_key(provider.api_key)
    if raw_key:
        headers['Authorization'] = f'Bearer {raw_key}'
    payload: dict = {
        'model': provider.model_id,
        'messages': messages,
        'temperature': 0.3,
        'max_tokens': max_tokens,
    }
    if json_mode:
        payload['response_format'] = {'type': 'json_object'}

    def _send(client: httpx.Client, body: dict) -> tuple[int, dict | None]:
        with client.stream('POST', endpoint, headers=headers, json=body) as resp:
            status = resp.status_code
            if 300 <= status < 400:
                raise ValueError('自定义 API 返回了重定向，请直接填写最终的接口地址')
            if status >= 400:
                return status, None
            return status, _read_bounded_json(resp)

    try:
        with _pinned_http_client(host, pinned_ip, timeout=timeout) as client:
            status, data = _send(client, payload)
            # Some OpenAI-compatible gateways reject response_format; retry once without it
            if status == 400 and json_mode:
                payload.pop('response_format', None)
                status, data = _send(client, payload)
            if status in {401, 403}:
                raise ValueError('自定义 API 鉴权未通过，请检查 API Key 权限或余额')
            if status == 404:
                raise ValueError('自定义 API 地址或 Model ID 未找到（HTTP 404）')
            if status == 429:
                raise ValueError('自定义 API 请求频率受限（HTTP 429），请稍后重试')
            if status >= 400 or data is None:
                raise ValueError(f'自定义 API 请求失败（HTTP {status}），请检查接口配置')

            choices = data.get('choices')
            if not isinstance(choices, list) or not choices or not isinstance(choices[0], dict):
                raise ValueError('自定义模型响应缺少 choices 字段')
            msg = choices[0].get('message')
            if not isinstance(msg, dict):
                raise ValueError('自定义模型响应缺少 message 字段')
            content = msg.get('content', '')
            if isinstance(content, list):
                content = ''.join(
                    str(part.get('text', '')) for part in content if isinstance(part, dict)
                )
            if not isinstance(content, str) or not content.strip():
                raise ValueError('自定义模型返回内容为空')
            usage = data.get('usage') if isinstance(data.get('usage'), dict) else {}
            actual_model = str(data.get('model') or provider.model_id)[:100]
            return content.strip(), usage, actual_model
    except httpx.TimeoutException:
        raise ValueError('自定义 API 响应超时，请稍后重试') from None
    except httpx.HTTPError:
        raise ValueError('无法连接自定义 API，请检查域名、证书与网络连通性') from None
    except ValueError:
        raise
    except Exception:
        raise ValueError('自定义模型调用异常，请检查接口配置后重试') from None


def _redact_messages(messages: list[dict], db: Session) -> list[dict]:
    out: list[dict] = []
    for msg in messages:
        content = msg.get('content')
        if isinstance(content, str):
            out.append({**msg, 'content': redact(content, db)})
        elif isinstance(content, list):
            parts = []
            for part in content:
                if isinstance(part, dict) and isinstance(part.get('text'), str):
                    parts.append({**part, 'text': redact(part['text'], db)})
                else:
                    parts.append(part)
            out.append({**msg, 'content': parts})
        else:
            out.append(msg)
    return out


def call_custom_provider_by_ref(
    model_ref: str,
    messages: list[dict],
    *,
    class_id: str | None = None,
    json_mode: bool = True,
) -> dict:
    """Resolve `custom:<provider_id>` scoped strictly to class_id and invoke it safely."""
    provider_id = model_ref.removeprefix('custom:').strip()
    clean_class = (class_id or '').strip()
    if not provider_id or not clean_class:
        raise ai.AnalysisError('自定义模型缺少有效班级上下文，已拒绝调用')
    with SessionLocal() as db:
        provider = (
            db.query(CustomModelProvider)
            .filter_by(id=provider_id, class_id=clean_class, enabled=True)
            .first()
        )
        if not provider:
            raise ai.AnalysisError('所选自定义模型 API 已停用、已删除或不属于当前班级，请在「模型与 API」重新配置')
        if _messages_have_images(messages) and not provider.supports_vision:
            raise ai.AnalysisError('所选自定义模型未开启识图支持，无法处理图片素材')
        # Custom third-party APIs ALWAYS receive de-identified text by default to protect child PII.
        safe_messages = _redact_messages(messages, db)
        try:
            content, usage, actual_model = call_custom_provider(provider, safe_messages, json_mode=json_mode)
        except ValueError as err:
            raise ai.AnalysisError(str(err)) from None
    if not json_mode:
        return {
            'text': content,
            '_provider': {'provider': f'custom:{provider.name}', 'model': actual_model, 'usage': usage},
        }
    try:
        parsed = json.loads(_extract_json_text(content))
        if not isinstance(parsed, dict):
            raise ValueError('模型未返回 JSON 对象')
    except ValueError:
        raise ai.AnalysisError('自定义模型未返回规范 JSON 结构，请确认模型支持结构化输出或换用其他模型') from None
    parsed['_provider'] = {'provider': f'custom:{provider.name}', 'model': actual_model, 'usage': usage}
    return parsed


def provider_view(row: CustomModelProvider) -> dict:
    has_key = bool(decrypt_api_key(row.api_key))
    return {
        'id': row.id,
        'class_id': row.class_id,
        'name': row.name,
        'base_url': row.base_url,
        'api_key_masked': mask_api_key(row.api_key),
        'has_key': has_key,
        'model_id': row.model_id,
        'supports_vision': bool(row.supports_vision),
        'enabled': bool(row.enabled),
        'choice_id': f'custom:{row.id}',
        'created_at': row.created_at.isoformat() if hasattr(row.created_at, 'isoformat') else '',
    }


def list_enabled_custom_choices(db: Session, class_id: str) -> list[dict]:
    rows = (
        db.query(CustomModelProvider)
        .filter_by(class_id=class_id, enabled=True)
        .order_by(CustomModelProvider.created_at.desc())
        .all()
    )
    return [
        {
            'id': f'custom:{row.id}',
            'title': f'{row.name} ({row.model_id}) · 自定义 API',
            'default': False,
            'modalities': ['text', 'image'] if row.supports_vision else ['text'],
            'efforts': [],
            'custom': True,
        }
        for row in rows
    ]


def _cleanup_provider_references(db: Session, class_id: str, provider_id: str) -> None:
    """Clear stale `custom:<provider_id>` references in class agents and teacher preferences."""
    ref = f'custom:{provider_id}'
    for agent in db.query(CustomAgent).filter_by(class_id=class_id, model_id=ref).all():
        agent.model_id = ''
        agent.updated_at = now()
    for pref in db.query(TeacherModelPreference).filter_by(class_id=class_id).all():
        sel = dict(pref.selection or {})
        changed = False
        for key in list(sel.keys()):
            if key != '_efforts' and sel.get(key) == ref:
                sel.pop(key, None)
                changed = True
        if changed:
            pref.selection = sel
            pref.updated_at = now()


# =============================================================================
# 1. Custom OpenAI-Compatible Model Provider Endpoints
# =============================================================================


def _strip_str(value):
    return value.strip() if isinstance(value, str) else value


class CustomProviderCreate(BaseModel):
    class_id: str
    name: str = Field(min_length=1, max_length=100)
    base_url: str = Field(min_length=8, max_length=400)
    api_key: str = Field(default='', max_length=600)
    model_id: str = Field(min_length=1, max_length=160)
    supports_vision: bool = False
    enabled: bool = True

    @field_validator('class_id', 'name', 'base_url', 'api_key', 'model_id', mode='before')
    @classmethod
    def strip_fields(cls, v):
        return _strip_str(v)


class CustomProviderUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=100)
    base_url: str | None = Field(default=None, min_length=8, max_length=400)
    api_key: str | None = Field(default=None, max_length=600)
    clear_api_key: bool = False
    model_id: str | None = Field(default=None, min_length=1, max_length=160)
    supports_vision: bool | None = None
    enabled: bool | None = None

    @field_validator('name', 'base_url', 'api_key', 'model_id', mode='before')
    @classmethod
    def strip_fields(cls, v):
        return _strip_str(v)


@router.get('/custom-models')
def list_custom_models(class_id: str, teacher=Depends(current_teacher), db: Session = Depends(get_db)):
    require_class(teacher, class_id)
    rows = (
        db.query(CustomModelProvider)
        .filter_by(class_id=class_id)
        .order_by(CustomModelProvider.created_at.desc())
        .all()
    )
    return {'providers': [provider_view(r) for r in rows]}


@router.post('/custom-models')
def create_custom_model(body: CustomProviderCreate, teacher=Depends(current_teacher), db: Session = Depends(get_db)):
    require_class(teacher, body.class_id)
    require_editor(teacher)
    count = db.query(CustomModelProvider).filter_by(class_id=body.class_id).count()
    if count >= MAX_CUSTOM_PROVIDERS:
        raise HTTPException(422, f'每个班级最多配置 {MAX_CUSTOM_PROVIDERS} 个自定义模型接口')
    clean_url = validate_provider_url(body.base_url, resolve_dns=False)
    row = CustomModelProvider(
        id=uid(),
        class_id=body.class_id,
        teacher_id=teacher.id,
        name=body.name,
        base_url=clean_url,
        api_key=encrypt_api_key(body.api_key),
        model_id=body.model_id,
        supports_vision=body.supports_vision,
        enabled=body.enabled,
    )
    db.add(row)
    audit(db, teacher, 'custom_model_created', row.id, class_id=body.class_id, name=row.name)
    db.commit()
    db.refresh(row)
    return provider_view(row)


@router.patch('/custom-models/{provider_id}')
def update_custom_model(
    provider_id: str,
    body: CustomProviderUpdate,
    teacher=Depends(current_teacher),
    db: Session = Depends(get_db),
):
    require_editor(teacher)
    row = db.get(CustomModelProvider, provider_id)
    if not row:
        raise HTTPException(404, '找不到该自定义模型接口')
    require_class(teacher, row.class_id)
    if body.base_url is not None:
        new_url = validate_provider_url(body.base_url, resolve_dns=False)
        origin_changed = _canonical_origin(new_url) != _canonical_origin(row.base_url)
        has_existing_key = bool(decrypt_api_key(row.api_key))
        supplying_new_key = bool(body.api_key)
        if origin_changed and has_existing_key and not body.clear_api_key and not supplying_new_key:
            raise HTTPException(422, '更换 API 域名或协议时，请重新填写 API Key 或勾选清除旧密钥')
        row.base_url = new_url
    if body.name is not None:
        row.name = body.name
    if body.clear_api_key:
        row.api_key = ''
    elif body.api_key:
        row.api_key = encrypt_api_key(body.api_key)
    if body.model_id is not None:
        row.model_id = body.model_id
    if body.supports_vision is not None:
        row.supports_vision = body.supports_vision
    if body.enabled is not None:
        row.enabled = body.enabled
        if not body.enabled:
            _cleanup_provider_references(db, row.class_id, row.id)
    row.updated_at = now()
    audit(db, teacher, 'custom_model_updated', row.id, class_id=row.class_id)
    db.commit()
    db.refresh(row)
    return provider_view(row)


@router.delete('/custom-models/{provider_id}')
def delete_custom_model(provider_id: str, teacher=Depends(current_teacher), db: Session = Depends(get_db)):
    require_editor(teacher)
    row = db.get(CustomModelProvider, provider_id)
    if not row:
        raise HTTPException(404, '找不到该自定义模型接口')
    require_class(teacher, row.class_id)
    cid = row.class_id
    _cleanup_provider_references(db, cid, provider_id)
    db.delete(row)
    audit(db, teacher, 'custom_model_deleted', provider_id, class_id=cid)
    db.commit()
    return {'ok': True}


@router.post('/custom-models/{provider_id}/test')
def test_custom_model(provider_id: str, teacher=Depends(current_teacher), db: Session = Depends(get_db)):
    require_editor(teacher)
    row = db.get(CustomModelProvider, provider_id)
    if not row:
        raise HTTPException(404, '找不到该自定义模型接口')
    require_class(teacher, row.class_id)
    t0 = time.monotonic()
    try:
        call_custom_provider(
            row,
            [
                {'role': 'system', 'content': '你是幼儿园教师工作台连通性测试助手，只用简短一句话回复“连通正常”。'},
                {'role': 'user', 'content': '请回复连通正常'},
            ],
            json_mode=False,
            max_tokens=32,
            timeout=15.0,
        )
        return {
            'ok': True,
            'latency_ms': int((time.monotonic() - t0) * 1000),
            'model': row.model_id,
            'reply': '连通测试通过',
        }
    except ValueError as err:
        return {
            'ok': False,
            'latency_ms': int((time.monotonic() - t0) * 1000),
            'model': row.model_id,
            'error': str(err),
        }


# =============================================================================
# 2. Dynamic Classroom Agents, Editable Prompts & Multi-Agent Collaboration
# =============================================================================


def custom_role_prompt_override(db: Session, class_id: str, role_id: str) -> str:
    """Return ONLY the teacher's custom prompt override (empty string if using system default)."""
    override = db.query(CustomAgent).filter_by(class_id=class_id, slug=role_id).first()
    if override and (override.prompt_text or '').strip():
        return override.prompt_text.strip()
    return ''


def effective_role_prompt(db: Session, class_id: str, role_id: str) -> str:
    """Return full prompt for a role: Layer 1 immutable contract + Layer 2/3 bound Skill & class override."""
    from . import skills_center

    override = skills_center.effective_skill_override_for_role(db, class_id, role_id)
    if role_id in BUILTIN_MAP:
        base = builtin_role_prompt(role_id)
        if override:
            return (
                f'{base}\n\n'
                f'【绑定 Skill 与本班教研规范（须在保持上述专业规范、证据依据与输出格式的前提下遵循）】：\n'
                f'{override}'
            )
        return base
    return override


def effective_class_agents(db: Session, class_id: str, *, include_disabled: bool = False) -> list[dict]:
    overrides = db.query(CustomAgent).filter_by(class_id=class_id).order_by(CustomAgent.created_at.asc()).all()
    by_slug = {row.slug: row for row in overrides}
    result: list[dict] = []

    for base in REGISTRY['roles']:
        slug = base['id']
        ov = by_slug.get(slug)
        vis = BUILTIN_VISUALS.get(slug, {'color': '#9ab0a1', 'style': 'neat', 'x': 0.0, 'z': 0.0})
        enabled = ov.enabled if ov is not None else True
        if not include_disabled and not enabled:
            continue
        custom_prompt = (ov.prompt_text or '').strip() if ov else ''
        result.append({
            'id': slug,
            'name': (ov.name if ov and ov.name else base['name']),
            'title': (ov.title if ov and ov.title else base['title']),
            'engine': base['engine'],
            'depends_on': base.get('depends_on', []),
            'is_builtin': True,
            'enabled': enabled,
            'prompt_text': custom_prompt or builtin_role_prompt(slug),
            'has_custom_prompt': bool(custom_prompt),
            'handoff_to': ov.handoff_to if (ov and isinstance(ov.handoff_to, list) and ov.handoff_to is not None) else list(BUILTIN_DEFAULT_HANDOFFS.get(slug, [])),
            'model_id': ov.model_id if ov else '',
            'avatar_color': ov.avatar_color if (ov and ov.avatar_color) else vis['color'],
            'avatar_style': ov.avatar_style if (ov and ov.avatar_style) else vis['style'],
            'seat_x': ov.seat_x if ov else vis['x'],
            'seat_z': ov.seat_z if ov else vis['z'],
        })

    for row in overrides:
        if row.is_builtin or row.slug in BUILTIN_MAP:
            continue
        if not include_disabled and not row.enabled:
            continue
        result.append({
            'id': row.slug,
            'name': row.name,
            'title': row.title,
            'engine': 'custom',
            'depends_on': [],
            'is_builtin': False,
            'enabled': bool(row.enabled),
            'prompt_text': row.prompt_text or '',
            'has_custom_prompt': True,
            'handoff_to': row.handoff_to if isinstance(row.handoff_to, list) else [],
            'model_id': row.model_id or '',
            'avatar_color': row.avatar_color or '#9ab0a1',
            'avatar_style': row.avatar_style or 'neat',
            'seat_x': row.seat_x,
            'seat_z': row.seat_z,
        })
    return result


class AgentCreate(BaseModel):
    class_id: str
    name: str = Field(min_length=1, max_length=40)
    title: str = Field(default='自定义 AI 伙伴', max_length=100)
    prompt_text: str = Field(min_length=4, max_length=MAX_PROMPT_CHARS)
    handoff_to: list[str] = Field(default_factory=list, max_length=6)
    model_id: str = Field(default='', max_length=160)
    avatar_color: str = Field(default='#9ab0a1', max_length=24)
    avatar_style: str = Field(default='neat', max_length=24)

    @field_validator('class_id', 'name', 'title', 'prompt_text', 'model_id', 'avatar_color', 'avatar_style', mode='before')
    @classmethod
    def strip_fields(cls, v):
        return _strip_str(v)


class AgentUpdate(BaseModel):
    class_id: str
    name: str | None = Field(default=None, min_length=1, max_length=40)
    title: str | None = Field(default=None, max_length=100)
    prompt_text: str | None = Field(default=None, max_length=MAX_PROMPT_CHARS)
    handoff_to: list[str] | None = Field(default=None, max_length=6)
    model_id: str | None = Field(default=None, max_length=160)
    avatar_color: str | None = Field(default=None, max_length=24)
    avatar_style: str | None = Field(default=None, max_length=24)
    enabled: bool | None = None

    @field_validator('class_id', 'name', 'title', 'prompt_text', 'model_id', 'avatar_color', 'avatar_style', mode='before')
    @classmethod
    def strip_fields(cls, v):
        return _strip_str(v)


class PromptSave(BaseModel):
    class_id: str
    prompt_text: str = Field(min_length=4, max_length=MAX_PROMPT_CHARS)

    @field_validator('class_id', 'prompt_text', mode='before')
    @classmethod
    def strip_fields(cls, v):
        return _strip_str(v)


class CollaborateRequest(BaseModel):
    class_id: str
    agent_ids: list[str] = Field(min_length=1, max_length=5)
    instruction: str = Field(min_length=2, max_length=8000)
    include_knowledge: bool = True

    @field_validator('class_id', 'instruction', mode='before')
    @classmethod
    def strip_fields(cls, v):
        return _strip_str(v)


def _validate_agent_model_ref(db: Session, class_id: str, model_id: str) -> str:
    clean = (model_id or '').strip()
    if not clean:
        return ''
    if clean.startswith('custom:'):
        pid = clean.removeprefix('custom:').strip()
        prov = db.query(CustomModelProvider).filter_by(id=pid, class_id=class_id, enabled=True).first()
        if not prov:
            raise HTTPException(422, '指定的自定义 API 模型不存在、已停用或不属于当前班级')
    return clean


def _pick_free_seat(existing: list[CustomAgent]) -> tuple[float, float]:
    used = [(row.seat_x, row.seat_z) for row in existing if not row.is_builtin]
    for sx, sz in CUSTOM_SEAT_POOL:
        if all(abs(sx - ux) + abs(sz - uz) > 0.6 for ux, uz in used):
            return sx, sz
    idx = len(used) % len(CUSTOM_SEAT_POOL)
    return CUSTOM_SEAT_POOL[idx]


@router.get('/agent-presets')
def list_agent_presets(class_id: str, teacher=Depends(current_teacher)):
    require_class(teacher, class_id)
    return {'presets': KINDERGARTEN_ROLE_PRESETS}


@router.get('/agents')
def list_agents(class_id: str, teacher=Depends(current_teacher), db: Session = Depends(get_db)):
    require_class(teacher, class_id)
    return {'agents': effective_class_agents(db, class_id, include_disabled=True)}


@router.post('/agents')
def create_agent(body: AgentCreate, teacher=Depends(current_teacher), db: Session = Depends(get_db)):
    require_class(teacher, body.class_id)
    require_editor(teacher)
    existing_custom = (
        db.query(CustomAgent).filter_by(class_id=body.class_id, is_builtin=False).all()
    )
    if len(existing_custom) >= MAX_CUSTOM_AGENTS:
        raise HTTPException(422, f'教室里最多添加 {MAX_CUSTOM_AGENTS} 位自定义 AI 伙伴')
    model_id = _validate_agent_model_ref(db, body.class_id, body.model_id)
    color = body.avatar_color if HEX_COLOR_RE.match(body.avatar_color or '') else DEFAULT_CUSTOM_SWATCHES[len(existing_custom) % len(DEFAULT_CUSTOM_SWATCHES)]
    style = body.avatar_style if body.avatar_style in VALID_AVATAR_STYLES else 'neat'
    seat_x, seat_z = _pick_free_seat(existing_custom)
    slug = f'agent_{uid()[:8]}'
    handoffs = list(dict.fromkeys(str(x).strip() for x in body.handoff_to if str(x).strip() and str(x).strip() != slug))[:6]
    row = CustomAgent(
        id=uid(),
        class_id=body.class_id,
        teacher_id=teacher.id,
        slug=slug,
        is_builtin=False,
        enabled=True,
        name=body.name,
        title=body.title or '自定义 AI 伙伴',
        prompt_text=body.prompt_text,
        handoff_to=handoffs,
        model_id=model_id,
        avatar_color=color,
        avatar_style=style,
        seat_x=seat_x,
        seat_z=seat_z,
    )
    db.add(row)
    audit(db, teacher, 'custom_agent_created', slug, class_id=body.class_id, name=row.name)
    db.commit()
    return next(a for a in effective_class_agents(db, body.class_id, include_disabled=True) if a['id'] == slug)


def _apply_agent_update(row: CustomAgent, agent_slug: str, body: AgentUpdate, db: Session) -> None:
    if body.name is not None:
        row.name = body.name
    if body.title is not None:
        row.title = body.title
    if body.prompt_text is not None:
        row.prompt_text = body.prompt_text
    if body.handoff_to is not None:
        row.handoff_to = list(dict.fromkeys(
            str(x).strip() for x in body.handoff_to if str(x).strip() and str(x).strip() != agent_slug
        ))[:6]
    if body.model_id is not None:
        row.model_id = _validate_agent_model_ref(db, body.class_id, body.model_id)
    if body.avatar_color is not None and HEX_COLOR_RE.match(body.avatar_color):
        row.avatar_color = body.avatar_color
    if body.avatar_style is not None and body.avatar_style in VALID_AVATAR_STYLES:
        row.avatar_style = body.avatar_style
    if body.enabled is not None:
        row.enabled = body.enabled
    row.updated_at = now()


@router.patch('/agents/{agent_slug}')
def update_agent(
    agent_slug: str,
    body: AgentUpdate,
    teacher=Depends(current_teacher),
    db: Session = Depends(get_db),
):
    require_class(teacher, body.class_id)
    require_editor(teacher)
    is_builtin = agent_slug in BUILTIN_MAP
    for attempt in range(2):
        row = db.query(CustomAgent).filter_by(class_id=body.class_id, slug=agent_slug).first()
        if not row:
            if not is_builtin:
                raise HTTPException(404, '找不到该教室伙伴')
            base = BUILTIN_MAP[agent_slug]
            vis = BUILTIN_VISUALS.get(agent_slug, {'color': '#9ab0a1', 'style': 'neat', 'x': 0.0, 'z': 0.0})
            row = CustomAgent(
                id=uid(),
                class_id=body.class_id,
                teacher_id=teacher.id,
                slug=agent_slug,
                is_builtin=True,
                enabled=True,
                name=base['name'],
                title=base['title'],
                prompt_text='',
                handoff_to=list(BUILTIN_DEFAULT_HANDOFFS.get(agent_slug, [])),
                model_id='',
                avatar_color=vis['color'],
                avatar_style=vis['style'],
                seat_x=vis['x'],
                seat_z=vis['z'],
            )
            db.add(row)
        _apply_agent_update(row, agent_slug, body, db)
        audit(db, teacher, 'agent_updated', agent_slug, class_id=body.class_id)
        try:
            db.commit()
            break
        except IntegrityError:
            db.rollback()
            if attempt == 1:
                raise HTTPException(409, '伙伴配置发生并发更新，请重试') from None
    return next(a for a in effective_class_agents(db, body.class_id, include_disabled=True) if a['id'] == agent_slug)


@router.delete('/agents/{agent_slug}')
def delete_agent(agent_slug: str, class_id: str, teacher=Depends(current_teacher), db: Session = Depends(get_db)):
    require_class(teacher, class_id)
    require_editor(teacher)
    if agent_slug in BUILTIN_MAP:
        for attempt in range(2):
            row = db.query(CustomAgent).filter_by(class_id=class_id, slug=agent_slug).first()
            base = BUILTIN_MAP[agent_slug]
            vis = BUILTIN_VISUALS.get(agent_slug, {'color': '#9ab0a1', 'style': 'neat', 'x': 0.0, 'z': 0.0})
            if not row:
                row = CustomAgent(
                    id=uid(),
                    class_id=class_id,
                    teacher_id=teacher.id,
                    slug=agent_slug,
                    is_builtin=True,
                    enabled=False,
                    name=base['name'],
                    title=base['title'],
                    prompt_text='',
                    handoff_to=list(BUILTIN_DEFAULT_HANDOFFS.get(agent_slug, [])),
                    model_id='',
                    avatar_color=vis['color'],
                    avatar_style=vis['style'],
                    seat_x=vis['x'],
                    seat_z=vis['z'],
                )
                db.add(row)
            else:
                row.enabled = False
                row.updated_at = now()
            audit(db, teacher, 'builtin_agent_hidden', agent_slug, class_id=class_id)
            try:
                db.commit()
                break
            except IntegrityError:
                db.rollback()
                if attempt == 1:
                    raise HTTPException(409, '请稍后重试') from None
        return {'ok': True, 'hidden_builtin': True}

    row = db.query(CustomAgent).filter_by(class_id=class_id, slug=agent_slug, is_builtin=False).first()
    if not row:
        raise HTTPException(404, '找不到该自定义伙伴')
    db.delete(row)
    others = db.query(CustomAgent).filter_by(class_id=class_id).all()
    for other in others:
        if isinstance(other.handoff_to, list) and agent_slug in other.handoff_to:
            other.handoff_to = [x for x in other.handoff_to if x != agent_slug]
    audit(db, teacher, 'custom_agent_deleted', agent_slug, class_id=class_id)
    db.commit()
    return {'ok': True, 'hidden_builtin': False}


@router.put('/prompts/{role_id}')
def save_role_prompt(role_id: str, body: PromptSave, teacher=Depends(current_teacher), db: Session = Depends(get_db)):
    require_class(teacher, body.class_id)
    require_editor(teacher)
    updated = update_agent(
        role_id,
        AgentUpdate(class_id=body.class_id, prompt_text=body.prompt_text),
        teacher=teacher,
        db=db,
    )
    return {'id': role_id, 'prompt_text': updated['prompt_text'], 'has_custom_prompt': True}


@router.post('/prompts/{role_id}/reset')
def reset_role_prompt(role_id: str, class_id: str, teacher=Depends(current_teacher), db: Session = Depends(get_db)):
    require_class(teacher, class_id)
    require_editor(teacher)
    if role_id not in BUILTIN_MAP:
        raise HTTPException(422, '仅系统内置岗位支持恢复系统原版提示词')
    row = db.query(CustomAgent).filter_by(class_id=class_id, slug=role_id).first()
    if row:
        row.prompt_text = ''
        row.updated_at = now()
        audit(db, teacher, 'role_prompt_reset', role_id, class_id=class_id)
        db.commit()
    return {'id': role_id, 'prompt_text': builtin_role_prompt(role_id), 'has_custom_prompt': False}


# =============================================================================
# Shared Class Knowledge Policy Helpers
# =============================================================================


def hidden_knowledge_ids(db: Session, class_id: str) -> set[str]:
    return {r.entry_id for r in db.query(HiddenKnowledgeEntry).filter_by(class_id=class_id).all()}


def valid_builtin_knowledge_ids(db: Session) -> set[str]:
    ids = {row[0] for row in db.query(Knowledge.id).filter(Knowledge.verified.is_(True)).all()}
    ids.update(entry['id'] for entry in teacher_guidance.ENTRIES)
    raw_methods, raw_books = learning_methods.library()
    ids.update(item['id'] for item in raw_methods)
    ids.update(item['id'] for item in raw_books)
    return ids


def class_custom_knowledge(db: Session, class_id: str, query_text: str, *, stage: str | None = None, limit: int = 4) -> list[dict]:
    """Retrieve relevant, stage-matched custom knowledge entries for a class."""
    customs = db.query(CustomKnowledgeEntry).filter_by(class_id=class_id).all()
    if not customs:
        return []
    q = (query_text or '').lower()
    tokens = [tok for tok in re.split(r'[\s，。、；：！？,.;:!?]+', q) if len(tok) >= 2]
    scored: list[tuple[int, dict]] = []
    for c in customs:
        c_stages = c.stages if isinstance(c.stages, list) else []
        if stage and c_stages and stage not in c_stages:
            continue
        score = 0
        title_l = c.title.lower()
        body_l = c.body.lower()
        group_l = (c.group_name or '').lower()
        if title_l and title_l in q:
            score += 6
        if group_l and group_l in q:
            score += 3
        for tok in tokens:
            if tok in title_l:
                score += 3
            elif tok in body_l:
                score += 1
        # Also match 2-char Chinese n-grams from entry title against query
        for idx in range(max(0, len(title_l) - 1)):
            bi = title_l[idx:idx + 2]
            if bi.strip() and len(bi) == 2 and bi in q:
                score += 2
        if score > 0:
            scored.append((score, {
                'id': c.id,
                'title': c.title,
                'body': c.body[:360],
                'source': c.source,
                'custom': True,
            }))
    scored.sort(key=lambda pair: pair[0], reverse=True)
    return [item for _, item in scored[:limit]]


def _collect_class_knowledge_snippets(db: Session, class_id: str, query_text: str, *, stage: str | None = None) -> list[dict]:
    hidden = hidden_knowledge_ids(db, class_id)
    results = class_custom_knowledge(db, class_id, query_text, stage=stage, limit=4)
    q_raw = query_text or ''
    scored_builtin: list[tuple[int, dict]] = []
    for k in db.query(Knowledge).filter(Knowledge.verified.is_(True)).limit(60).all():
        if k.id in hidden:
            continue
        score = 0
        if k.clue and k.clue in q_raw:
            score += 4
        if k.title and k.title in q_raw:
            score += 3
        if score > 0:
            scored_builtin.append((score, {'title': k.title, 'body': k.quote[:280], 'source': k.source, 'custom': False}))
    scored_builtin.sort(key=lambda pair: pair[0], reverse=True)
    return (results + [item for _, item in scored_builtin])[:6]


COLLAB_SCHEMA = {
    'type': 'object',
    'properties': {
        'reply': {'type': 'string'},
        'handoff_note': {'type': 'string'},
    },
    'required': ['reply', 'handoff_note'],
    'additionalProperties': False,
}


def _run_single_agent_step(
    db: Session,
    class_id: str,
    agent: dict,
    messages: list[dict],
) -> tuple[str, str, str, dict]:
    model_id = (agent.get('model_id') or '').strip()
    if model_id.startswith('custom:'):
        res = call_custom_provider_by_ref(model_id, messages, class_id=class_id, json_mode=False)
        text = res.get('text', '')
        prov = res.get('_provider', {})
        return text, text[:300], str(prov.get('model') or model_id)[:100], prov.get('usage') or {}

    try:
        out = ai.chat(
            settings().text_model,
            messages,
            schema=COLLAB_SCHEMA,
            effort='medium',
            codex_model=model_id or None,
        )
        reply = str(out.get('reply') or '').strip()
        handoff = str(out.get('handoff_note') or reply[:260]).strip()
        prov = out.get('_provider') or {}
        actual = str(prov.get('model') or model_id or settings().text_model)[:100]
        return reply, handoff, actual, prov.get('usage') or {}
    except ai.AnalysisError as err:
        # Never silently exfiltrate payloads to an unrequested custom provider on failure!
        raise ValueError(str(err)) from None


@router.post('/agents/collaborate')
def collaborate_agents(
    body: CollaborateRequest,
    teacher=Depends(current_teacher),
    db: Session = Depends(get_db),
):
    require_class(teacher, body.class_id)
    require_editor(teacher)
    if len(set(body.agent_ids)) != len(body.agent_ids):
        raise HTTPException(422, '协作链路中不能包含重复的教室伙伴')
    agents = effective_class_agents(db, body.class_id, include_disabled=False)
    by_id = {a['id']: a for a in agents}
    invalid = [aid for aid in body.agent_ids if aid not in by_id]
    if invalid:
        raise HTTPException(422, f'所选伙伴不存在或已移出教室：{", ".join(invalid)}')
    chain = [by_id[aid] for aid in body.agent_ids]

    run_id = uid()
    redact_default = not original_media_allowed(body.class_id)
    raw_instruction = body.instruction
    safe_instruction = redact(raw_instruction, db) if redact_default else raw_instruction

    steps: list[dict] = []
    used_kb_titles: list[str] = []
    prev_handoff = ''

    for idx, agent in enumerate(chain):
        next_agent = chain[idx + 1] if idx + 1 < len(chain) else None
        is_custom_model = (agent.get('model_id') or '').startswith('custom:')
        must_redact = redact_default or is_custom_model

        step_instruction = redact(raw_instruction, db) if must_redact else safe_instruction
        step_stage = agent['id'] if agent['is_builtin'] else None
        kb_snippets = (
            _collect_class_knowledge_snippets(db, body.class_id, step_instruction, stage=step_stage)
            if body.include_knowledge
            else []
        )
        for k in kb_snippets:
            if k['title'] not in used_kb_titles:
                used_kb_titles.append(k['title'])
        kb_block = (
            '\n'.join(f'- 【{k["title"]}】{k["body"]}（出处：{k["source"]}）' for k in kb_snippets)
            if kb_snippets
            else ''
        )

        phase_label = f'协作第 {idx + 1}/{len(chain)} 棒：{agent["title"]}'[:100]
        call_row = AgentCall(
            id=uid(),
            class_id=body.class_id,
            business_id=run_id,
            role=agent['id'][:40],
            phase=phase_label,
            status='running',
            provider='workflow',
            model=(agent.get('model_id') or '')[:100],
        )
        db.add(call_row)
        db.commit()

        t0 = time.monotonic()
        sys_parts = [
            f'你是见芽 OPC 一人教室中的「{agent["name"]}」（岗位：{agent["title"]}）。',
            agent['prompt_text'] or '请结合学前教育专业视角，提供温和、具体、可执行的带班支持建议。',
            '严格遵循学前教育伦理红线：不做儿童横向排名与打分，不给孩子贴负面标签。',
        ]
        if kb_block:
            sys_parts.append(f'以下是本班知识库参考资料，请自然吸收并在相关处引用：\n{kb_block}')
        if next_agent:
            sys_parts.append(f'你完成后将把结果交接给下一位伙伴「{next_agent["name"]}（{next_agent["title"]}）」。')
        if not is_custom_model:
            sys_parts.append('请返回 JSON 对象：{"reply": "你的完整专业回复（中文，条理清晰）", "handoff_note": "交给下一位伙伴的核心交接要点"}。')

        user_parts = [f'教师交办任务：\n{step_instruction}']
        if prev_handoff:
            user_parts.append(f'前序伙伴交接内容：\n{prev_handoff}')

        sys_text = '\n\n'.join(sys_parts)
        user_text = '\n\n'.join(user_parts)
        if must_redact:
            sys_text = redact(sys_text, db)
            user_text = redact(user_text, db)

        messages = [
            {'role': 'system', 'content': sys_text},
            {'role': 'user', 'content': user_text},
        ]
        try:
            reply, handoff_note, actual_model, usage = _run_single_agent_step(
                db, body.class_id, agent, messages
            )
            call_row.status = 'succeeded'
            call_row.model = actual_model[:100]
            call_row.usage = usage
            call_row.updated_at = now()
            db.commit()
            steps.append({
                'agent_id': agent['id'],
                'agent_name': agent['name'],
                'title': agent['title'],
                'model': actual_model,
                'output': reply,
                'handoff_note': handoff_note[:400],
                'handoff_to': next_agent['id'] if next_agent else None,
                'handoff_to_name': next_agent['name'] if next_agent else None,
                'duration_ms': int((time.monotonic() - t0) * 1000),
            })
            # Bound downstream context cleanly using handoff note + bounded excerpt
            excerpt = reply if len(reply) <= 1000 else f'{handoff_note[:300]}\n{reply[:900]}…'
            prev_handoff = f'【{agent["name"]}（{agent["title"]}）】：\n{excerpt}'
        except Exception as err:
            db.rollback()
            safe_err = str(err) if isinstance(err, ValueError) else getattr(err, 'detail', '执行未完成，请检查模型配置后重试')
            failed_row = db.get(AgentCall, call_row.id)
            if failed_row:
                failed_row.status = 'failed'
                failed_row.error = str(safe_err)[:300]
                failed_row.updated_at = now()
                db.commit()
            return {
                'run_id': run_id,
                'ok': False,
                'error': f'{agent["name"]}执行未完成：{safe_err}',
                'steps': steps,
                'knowledge_used': used_kb_titles,
            }

    audit(db, teacher, 'agents_collaborated', run_id, class_id=body.class_id, agents=[a['id'] for a in chain])
    db.commit()
    return {
        'run_id': run_id,
        'ok': True,
        'steps': steps,
        'final_output': steps[-1]['output'] if steps else '',
        'knowledge_used': used_kb_titles,
    }


# =============================================================================
# 3. Knowledge Base Create / Edit / Delete / Restore Endpoints
# =============================================================================


class KnowledgeCreate(BaseModel):
    class_id: str
    category: str = Field(default='guidance')
    title: str = Field(min_length=1, max_length=200)
    group: str = Field(default='班本资料', max_length=100)
    body: str = Field(min_length=2, max_length=8000)
    source: str = Field(default='本班教研积累', max_length=300)
    locator: str = Field(default='', max_length=160)
    stages: list[str] = Field(default_factory=lambda: ['respond', 'research'], max_length=10)

    @field_validator('class_id', 'category', 'title', 'group', 'body', 'source', 'locator', mode='before')
    @classmethod
    def strip_fields(cls, v):
        return _strip_str(v)


class KnowledgeUpdate(BaseModel):
    category: str | None = None
    title: str | None = Field(default=None, min_length=1, max_length=200)
    group: str | None = Field(default=None, max_length=100)
    body: str | None = Field(default=None, min_length=2, max_length=8000)
    source: str | None = Field(default=None, max_length=300)
    locator: str | None = Field(default=None, max_length=160)
    stages: list[str] | None = Field(default=None, max_length=10)

    @field_validator('category', 'title', 'group', 'body', 'source', 'locator', mode='before')
    @classmethod
    def strip_fields(cls, v):
        return _strip_str(v)


def _validate_stages(stages: list[str]) -> list[str]:
    cleaned = list(dict.fromkeys(str(s).strip() for s in stages if str(s).strip()))
    invalid = [s for s in cleaned if s not in VALID_KNOWLEDGE_STAGES]
    if invalid:
        raise HTTPException(422, f'不支持的适用岗位标识：{", ".join(invalid)}')
    return cleaned[:10]


def custom_knowledge_view(row: CustomKnowledgeEntry) -> dict:
    return {
        'id': row.id,
        'category': row.category,
        'title': row.title,
        'body': row.body,
        'source': row.source,
        'locator': row.locator,
        'version': '班本自定义',
        'group': row.group_name,
        'stages': row.stages if isinstance(row.stages, list) else [],
        'custom': True,
        'editable': True,
    }


@router.post('/knowledge')
def create_knowledge(body: KnowledgeCreate, teacher=Depends(current_teacher), db: Session = Depends(get_db)):
    require_class(teacher, body.class_id)
    require_editor(teacher)
    if body.category not in VALID_KNOWLEDGE_CATEGORIES:
        raise HTTPException(422, '不支持的知识库分类')
    stages = _validate_stages(body.stages)
    count = db.query(CustomKnowledgeEntry).filter_by(class_id=body.class_id).count()
    if count >= MAX_CUSTOM_KNOWLEDGE:
        raise HTTPException(422, f'每个班级最多添加 {MAX_CUSTOM_KNOWLEDGE} 条自定义知识条目')
    row = CustomKnowledgeEntry(
        id=f'kb_{uid()[:10]}',
        class_id=body.class_id,
        teacher_id=teacher.id,
        category=body.category,
        title=body.title,
        group_name=body.group or '班本资料',
        body=body.body,
        source=body.source or '本班教研积累',
        locator=body.locator,
        stages=stages,
    )
    db.add(row)
    audit(db, teacher, 'knowledge_created', row.id, class_id=body.class_id, title=row.title)
    db.commit()
    db.refresh(row)
    return custom_knowledge_view(row)


@router.patch('/knowledge/{entry_id}')
def update_knowledge(
    entry_id: str,
    body: KnowledgeUpdate,
    teacher=Depends(current_teacher),
    db: Session = Depends(get_db),
):
    require_editor(teacher)
    row = db.get(CustomKnowledgeEntry, entry_id)
    if not row:
        raise HTTPException(404, '找不到该自定义知识条目')
    require_class(teacher, row.class_id)
    if body.category is not None:
        if body.category not in VALID_KNOWLEDGE_CATEGORIES:
            raise HTTPException(422, '不支持的知识库分类')
        row.category = body.category
    if body.title is not None:
        row.title = body.title
    if body.group is not None:
        row.group_name = body.group
    if body.body is not None:
        row.body = body.body
    if body.source is not None:
        row.source = body.source
    if body.locator is not None:
        row.locator = body.locator
    if body.stages is not None:
        row.stages = _validate_stages(body.stages)
    row.updated_at = now()
    audit(db, teacher, 'knowledge_updated', row.id, class_id=row.class_id)
    db.commit()
    db.refresh(row)
    return custom_knowledge_view(row)


@router.delete('/knowledge/{entry_id}')
def delete_knowledge(entry_id: str, class_id: str, teacher=Depends(current_teacher), db: Session = Depends(get_db)):
    require_class(teacher, class_id)
    require_editor(teacher)
    custom = db.get(CustomKnowledgeEntry, entry_id)
    if custom:
        if custom.class_id != class_id:
            raise HTTPException(403, '无权删除其他班级的知识条目')
        db.delete(custom)
        audit(db, teacher, 'knowledge_deleted', entry_id, class_id=class_id)
        db.commit()
        return {'ok': True, 'hidden_builtin': False}

    # Verify entry actually exists in the built-in knowledge library before persisting a hide marker!
    if entry_id not in valid_builtin_knowledge_ids(db):
        raise HTTPException(404, '找不到对应的知识库条目')
    if not db.get(HiddenKnowledgeEntry, (class_id, entry_id)):
        db.add(HiddenKnowledgeEntry(class_id=class_id, entry_id=entry_id, teacher_id=teacher.id))
        audit(db, teacher, 'builtin_knowledge_hidden', entry_id, class_id=class_id)
        db.commit()
    return {'ok': True, 'hidden_builtin': True}


@router.post('/knowledge/restore-hidden')
def restore_hidden_knowledge(class_id: str, teacher=Depends(current_teacher), db: Session = Depends(get_db)):
    require_class(teacher, class_id)
    require_editor(teacher)
    removed = db.query(HiddenKnowledgeEntry).filter_by(class_id=class_id).delete()
    audit(db, teacher, 'builtin_knowledge_restored', class_id, count=removed)
    db.commit()
    return {'ok': True, 'restored': removed}
