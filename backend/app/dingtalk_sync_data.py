"""Class- and teacher-scoped projections for DingTalk AI Tables."""
import json
from functools import lru_cache

from .agent_models import AgentChatMessage, AgentChatThread, DiscussionSession, DiscussionTurn
from .config import settings
from .models import Child

SCHEMA = {
    'child': ('幼儿名册', {'key': '记录编号', 'revision': '版本', 'state': '状态', 'child': '幼儿编号'}),
    'discussion': ('教研讨论', {'key': '记录编号', 'revision': '版本', 'state': '状态',
                               'day': '日期', 'title': '议题', 'rounds': '轮数', 'decision': '结论'}),
    'discussion_turn': ('教研发言', {'key': '记录编号', 'revision': '版本', 'state': '状态',
                                   'parent': '讨论编号', 'order': '发言顺序', 'round': '轮次',
                                   'speaker': '发言者', 'text': '发言内容'}),
    'chat': ('伙伴对话', {'key': '记录编号', 'revision': '版本', 'state': '状态',
                         'day': '日期', 'title': '标题', 'role': '岗位'}),
    'chat_message': ('伙伴对话消息', {'key': '记录编号', 'revision': '版本', 'state': '状态',
                                    'parent': '对话编号', 'day': '日期', 'speaker': '发言者', 'text': '消息内容'}),
}
CLASS_KINDS = frozenset({'child', 'discussion', 'discussion_turn'})
PRIVATE_KINDS = frozenset({'chat', 'chat_message', 'discussion', 'discussion_turn'})
MODELS = {'child': Child, 'discussion': DiscussionSession, 'discussion_turn': DiscussionTurn,
          'chat': AgentChatThread, 'chat_message': AgentChatMessage}
SKILL_NAMES = {
    'observer': '观察记录员', 'interpreter': '成长解读官',
    'care_aide': '照护与家园助手', 'curator': '教研与档案管家',
}


def owner_for_discussion(session):
    if session.visibility == 'private' or session.mode == 'parent_coach' or session.anchor_kind == 'reflection':
        return session.teacher_id
    return None


@lru_cache(maxsize=8)
def parse_bindings(raw):
    value = json.loads(raw)
    if not isinstance(value, dict) or set(value) - {'classes', 'private'}:
        raise ValueError('钉钉同步配置格式错误')
    used_bases = set()
    for scope, allowed in [('classes', CLASS_KINDS), ('private', PRIVATE_KINDS)]:
        groups = value.get(scope, {})
        if not isinstance(groups, dict):
            raise ValueError('钉钉同步所有者配置错误')
        for ident, binding in groups.items():
            if not isinstance(binding, dict) or not isinstance(ident, str) or not ident.strip():
                raise ValueError('钉钉同步所有者配置错误')
            base = binding.get('base_id')
            if not isinstance(base, str) or not base.strip() or base in used_bases:
                raise ValueError('班级和每位老师需使用独立的钉钉空间')
            used_bases.add(base)
            if scope == 'classes' and not isinstance(binding.get('teacher_id'), str):
                raise ValueError('班级表需指定授权管理员')
            tables = binding.get('tables')
            if not isinstance(tables, dict) or not tables or set(tables) - allowed:
                raise ValueError('钉钉数据表映射错误')
            table_ids = set()
            for kind, table in tables.items():
                if not isinstance(table, dict):
                    raise ValueError('钉钉数据表映射错误')
                table_id, fields = table.get('table_id'), table.get('fields')
                if not isinstance(table_id, str) or not table_id.strip() or table_id in table_ids:
                    raise ValueError('数据表编号为空或重复')
                table_ids.add(table_id)
                if not isinstance(fields, dict) or set(fields) != set(SCHEMA[kind][1]):
                    raise ValueError('钉钉字段映射不完整')
                if any(not isinstance(field, str) or not field.strip() for field in fields.values()):
                    raise ValueError('钉钉字段编号无效')
                if len(set(fields.values())) != len(fields):
                    raise ValueError('钉钉字段编号重复')
    return value


def bindings():
    config = settings()
    if config.app_mode == 'demo':
        return {}
    try:
        path = config.dingtalk_sync_bindings_path
        value = parse_bindings(path.read_text() if path.is_file() else '{}')
        if any(item.get('base_id') == config.aitable_base_id
               for item in value.get('private', {}).values()):
            raise ValueError('个人对话表不能使用班级空间')
        return value
    except (OSError, ValueError, TypeError, AttributeError, KeyError):
        return {}


def target_for(class_id, kind, owner_id=None):
    if class_id == 'demo-class':
        return None
    binding = bindings().get('private' if owner_id else 'classes', {}).get(owner_id or class_id)
    table = binding and binding['tables'].get(kind)
    if table:
        return {**table, 'base_id': binding['base_id'], 'teacher_id': owner_id or binding['teacher_id']}
    return None


def snapshot(db, entry):
    from .table_sync import day, safe_text

    kind = entry.kind
    fields = dict.fromkeys(SCHEMA[kind][1], '')
    fields.update(key=f'{kind}:{entry.identifier}', revision=str(entry.revision), state='已撤回')
    row = db.get(MODELS[kind], entry.identifier)
    if entry.withdrawn or not row:
        return fields

    parent = row
    if kind == 'discussion_turn':
        parent = db.get(DiscussionSession, row.session_id)
    if kind == 'chat_message':
        parent = db.get(AgentChatThread, row.thread_id)
    if not parent or parent.class_id != entry.class_id:
        return fields

    owner = (parent.teacher_id if kind in ('chat', 'chat_message')
             else owner_for_discussion(parent) if kind in ('discussion', 'discussion_turn') else None)
    if owner != entry.scope_owner:
        return fields

    if kind in ('discussion', 'discussion_turn') and parent.anchor_kind == 'child':
        child = db.get(Child, parent.anchor_id)
        if not child or child.class_id != entry.class_id or not child.consent or child.withdrawn_at:
            return fields

    if kind == 'child':
        if row.consent and not row.withdrawn_at:
            fields.update(state='已授权', child=row.code)
    elif kind == 'discussion':
        fields.update(state='已收束' if row.status == 'concluded' else '讨论中',
                      day=day(row.created_at), title=row.topic, rounds=str(row.round_count),
                      decision=(row.decision or {}).get('summary', ''))
    elif kind == 'discussion_turn':
        fields.update(state='已记录', parent=f'discussion:{parent.id}', order=str(row.seq),
                      round=str(row.round_no), speaker=row.speaker_name, text=row.content)
    elif kind == 'chat':
        fields.update(state='已记录', day=day(row.created_at), title=row.title,
                      role=SKILL_NAMES.get(row.skill_id, '教室伙伴'))
    else:
        fields.update(state='已记录', parent=f'chat:{parent.id}', day=day(row.created_at),
                      speaker='教师' if row.role == 'user' else SKILL_NAMES.get(row.skill_id, '教室伙伴'),
                      text=row.content)
    return {key: (value if key in {'key', 'revision', 'parent', 'child'} else safe_text(value, db, entry.class_id))
            for key, value in fields.items()}

