"""Task-scoped Codex choices. The account catalog is never sent to the model."""
import threading
import time

from fastapi import HTTPException

from . import codex_engine
from .agent_models import ObservationTaskOptions, TeacherModelPreference
from .config import settings

TASK_ROLES = {
    'observation': ('media', 'notice', 'guidance'),
    'full_video': ('media',),
    'daily': ('daily',),
    'research': ('research',),
}
EFFORTS = {'media': 'medium', 'notice': 'low', 'guidance': 'high', 'daily': 'low', 'research': 'high'}
Selection = dict[str, str | dict[str, str]]
ALL_ROLES = tuple(dict.fromkeys(role for roles in TASK_ROLES.values() for role in roles))
_catalog_lock = threading.Lock()
_cached_until = 0.0
_cached_choices = []


def account_choices():
    global _cached_until, _cached_choices
    with _catalog_lock:
        if time.monotonic() < _cached_until:
            return _cached_choices
        rpc = codex_engine.RPC(timeout=5)
        try:
            rows = []
            cursor = None
            cursors = set()
            while True:
                page = rpc.request('model/list', {'cursor': cursor} if cursor else {})
                rows.extend(page['data'])
                cursor = page.get('nextCursor')
                if not cursor:
                    break
                if cursor in cursors:
                    raise ValueError('模型目录分页异常')
                cursors.add(cursor)
            _cached_choices = [
                {'id': row['model'], 'title': row.get('displayName') or row['model'],
                 'default': bool(row.get('isDefault')), 'modalities': row.get('inputModalities') or ['text'],
                 'efforts': [value['reasoningEffort'] for value in row.get('supportedReasoningEfforts', [])]}
                for row in rows if row.get('model') and not row.get('hidden')
            ]
            _cached_until = time.monotonic() + 60
            return _cached_choices
        finally:
            rpc.close()


def provider(role, visual=False):
    config = settings()
    return config.vision_provider if role == 'media' and visual else config.text_provider


def default_models():
    config = settings()
    return {'media': config.codex_media_model, 'notice': config.codex_notice_model,
            'guidance': config.codex_guidance_model, 'daily': config.codex_model,
            'research': config.codex_model}


def effort_for(role, selection, fallback):
    key = 'guidance' if role in {'recognize', 'respond'} else role
    config=selection or {}
    return config.get('_efforts', {}).get(key) or config.get('_default_efforts', {}).get(role, fallback)


def preferences(db, teacher_id, class_id):
    row = db.get(TeacherModelPreference, (teacher_id, class_id))
    return row.selection if row else {}


def snapshot(capability, selection):
    defaults = default_models()
    result = {role: selection.get(role) or defaults[role] for role in TASK_ROLES[capability]}
    result['_default_efforts'] = {role: EFFORTS[role] for role in TASK_ROLES[capability]}
    if capability=='observation':
        result['_default_efforts'].update(recognize=EFFORTS['guidance'],respond='medium')
    if selection.get('_efforts'):
        result['_efforts'] = selection['_efforts']
    return result


def catalog(db=None, class_id=None):
    config = settings()
    try:
        choices = list(account_choices()) if 'codex' in (config.text_provider, config.vision_provider) else []
        message = '' if choices else '当前连接没有返回可选模型'
    except (ValueError, OSError, KeyError, TypeError):
        choices, message = [], '暂时无法读取 Codex 账号的模型目录，可重试或改用自定义 API 模型'
    if db is not None and class_id:
        from .office_studio import list_enabled_custom_choices
        custom_choices = list_enabled_custom_choices(db, class_id)
        if custom_choices:
            choices = [*custom_choices, *choices]
            if not message or '没有返回' in message:
                message = ''
    return {'choices': choices, 'message': message, 'defaults': default_models(),
            'efforts': EFFORTS, 'providers': {'text': config.text_provider, 'vision': config.vision_provider}}


def clean_selection(roles, choices):
    selected = dict(choices or {})
    efforts = selected.get('_efforts', {})
    if not isinstance(efforts, dict) or not set(efforts).issubset(roles):
        raise HTTPException(422, '思考程度配置无效')
    for role, model in selected.items():
        if role != '_efforts' and (role not in roles or not isinstance(model, str) or len(model) > 120):
            raise HTTPException(422, '所选模型不属于本次任务')
    return selected


def task_selection(capability, choices):
    return clean_selection(TASK_ROLES[capability], choices)


def validate(roles, selected, *, visual=False, db=None, class_id=None):
    selected = clean_selection(roles, selected)
    explicit_efforts = {role:level for role,level in selected.get('_efforts', {}).items() if level}
    configured = [r for r in roles if selected.get(r) or r in explicit_efforts]
    if not configured:
        return selected
    custom_models = {}
    if db is not None and class_id:
        from .office_studio import list_enabled_custom_choices
        custom_models = {row['id']: row for row in list_enabled_custom_choices(db, class_id)}
    needs_codex = any(
        not (selected.get(r) or '').startswith('custom:')
        for r in configured
    )
    codex_models = {}
    default = None
    if needs_codex:
        try:
            codex_list = account_choices()
        except (ValueError, OSError, KeyError, TypeError):
            raise HTTPException(503, '无法核对所选模型，请保留默认或稍后重试') from None
        codex_models = {row['id']: row for row in codex_list}
        default = next((row for row in codex_list if row['default']), codex_list[0] if codex_list else None)
    defaults = default_models()
    for role in configured:
        name = selected.get(role) or defaults[role]
        modality = 'image' if role == 'media' and visual else 'text'
        if isinstance(name, str) and name.startswith('custom:'):
            custom = custom_models.get(name)
            if not custom or modality not in custom['modalities']:
                raise HTTPException(422, f'{role}所选自定义 API 模型不可用或未开启识图支持')
            if role in explicit_efforts:
                selected.get('_efforts', {}).pop(role, None)
            continue
        model = codex_models.get(name) if name else default
        if provider(role, visual) != 'codex' or not model or modality not in model['modalities']:
            raise HTTPException(422, f'{role}所选模型不可用或不支持当前素材')
        if role in explicit_efforts:
            if explicit_efforts[role] not in model['efforts']:
                raise HTTPException(422, f'{role}所选思考程度不受该模型支持')
            # Freeze the resolved account model when a particular effort is requested.
            selected[role] = model['id']
    return selected


def select(capability, choices, *, visual=False, db=None, class_id=None):
    return validate(TASK_ROLES[capability], choices, visual=visual, db=db, class_id=class_id)


def resolve(db, teacher, class_id, capability, choices, *, visual=False):
    roles = TASK_ROLES[capability]
    supplied = clean_selection(roles, choices)
    saved = dict(preferences(db, teacher.id, class_id))
    # Prune stale saved custom providers that were deleted/disabled so they never strand new tasks
    if db is not None and class_id:
        from .office_studio import list_enabled_custom_choices
        valid_customs = {row['id'] for row in list_enabled_custom_choices(db, class_id)}
        for role in roles:
            val = saved.get(role)
            if isinstance(val, str) and val.startswith('custom:') and val not in valid_customs:
                saved.pop(role, None)
    effective = {role: supplied.get(role, saved.get(role, '')) for role in roles
                 if role in supplied or role in saved}
    override = {**saved.get('_efforts', {}), **supplied.get('_efforts', {})}
    effective['_efforts'] = {role: override[role] for role in roles if role in override and override[role]}
    return snapshot(capability, select(capability, effective, visual=visual, db=db, class_id=class_id))


def batch_models(db, batch_id, *, effective=False):
    options = db.get(ObservationTaskOptions, batch_id)
    if not options:
        return {}
    if effective and options.model_snapshot:
        return options.model_snapshot
    return options.model_selection
