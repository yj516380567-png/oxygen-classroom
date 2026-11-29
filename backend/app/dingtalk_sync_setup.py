"""Build and verify DingTalk tables before enabling their export queue."""
from hashlib import sha256
import fcntl
import json
import os
from tempfile import NamedTemporaryFile

from . import dingtalk_sync_data as data
from .config import settings
from .dingtalk_bridge import BridgeError, dictionaries, inspect_identity, run_dws


def single(items, description):
    found = set(items)
    if len(found) > 1:
        raise BridgeError(f'找到重复的{description}，请先在钉钉核对')
    return next(iter(found), None)


def provision(db, teacher, class_id, *, personal):
    from .table_sync import care_bindings, verified, verify_class_scope

    config = settings()
    if config.app_mode == 'demo' or class_id == 'demo-class':
        raise BridgeError('体验班仅保存在本机')
    profile = inspect_identity(teacher)['profile']
    group, key = ('private', teacher.id) if personal else ('classes', class_id)
    kinds = data.PRIVATE_KINDS if personal else data.CLASS_KINDS
    suffix = sha256(f'{config.dingtalk_corp_id}:{group}:{key}'.encode()).hexdigest()[:10]
    name = f"氧气教室 · {'个人对话' if personal else '班级资料'} · {suffix}"
    path = config.dingtalk_sync_bindings_path
    path.parent.mkdir(parents=True, exist_ok=True)

    def call(*args):
        value = run_dws(teacher.id, list(args), profile=profile)
        if not verified(value):
            raise BridgeError('钉钉未能核实表格操作，请检查账号和多维表权限')
        return value

    with path.with_suffix('.lock').open('a') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        try:
            raw = path.read_text() if path.exists() else '{}'
            data.parse_bindings(raw)
            bindings = json.loads(raw)
            care = care_bindings()
        except (OSError, ValueError, TypeError, KeyError):
            raise BridgeError('请先核对已有钉钉绑定配置') from None

        groups = bindings.setdefault(group, {})
        binding = groups.get(key, {})
        base = binding.get('base_id')
        if not base and not personal:
            if class_id == config.aitable_class_id:
                base = config.aitable_base_id
            if not base:
                base = care.get(class_id, {}).get('base_id')
        if not base:
            search = call('aitable', '+base-search', '--query', name)
            if not isinstance(search.get('bases'), list) or search.get('nextCursor') or search.get('hasMore'):
                raise BridgeError('未能查询完整的钉钉表格列表')
            base = single((item['baseId'] for item in search['bases']
                           if item.get('baseName') == name and item.get('baseId')), '同名钉钉空间')
        if not base:
            created = call('aitable', 'base', 'create', '--name', name, '--yes')
            base = single((item['baseId'] for item in dictionaries(created) if item.get('baseId')), '钉钉空间')
            if not base:
                raise BridgeError('钉钉空间创建状态待核实，请刷新后再试')

        reserved = {
            item['base_id'] for scope in ('classes', 'private')
            for ident, item in bindings.get(scope, {}).items()
            if (scope, ident) != (group, key)
        }
        reserved.update(item['base_id'] for ident, item in care.items() if personal or ident != class_id)
        if personal or config.aitable_class_id != class_id:
            reserved.add(config.aitable_base_id)
        if base in reserved:
            raise BridgeError('钉钉空间已绑定其他班级或个人')

        verify_class_scope(db, teacher, profile, base, class_id, owner=teacher if personal else None)
        args = ['--base-id', base]
        existing = call('aitable', 'table', 'get', *args)
        tables = {}
        for kind in data.SCHEMA:
            if kind not in kinds:
                continue
            title, field_names = data.SCHEMA[kind]
            table_id = single((item['tableId'] for item in dictionaries(existing)
                               if item.get('tableName') == title and item.get('tableId')), title)
            saved = binding.get('tables', {}).get(kind)
            if saved and table_id != saved['table_id']:
                raise BridgeError(f'钉钉中的「{title}」已改名或移动，请核对原表')
            if not table_id:
                specs = [{'fieldName': label, 'type': 'text'} for label in field_names.values()]
                call('aitable', '+table-bootstrap', *args, '--name', title, '--fields',
                     json.dumps(specs, ensure_ascii=False), '--yes')
                latest = call('aitable', 'table', 'get', *args)
                table_id = single((item['tableId'] for item in dictionaries(latest)
                                   if item.get('tableName') == title and item.get('tableId')), title)
            if not table_id:
                raise BridgeError(f'未能回读钉钉中的「{title}」')
            fields = list(dictionaries(call('aitable', 'field', 'get', *args, '--table-id', table_id)))
            mapped = {}
            for field, label in field_names.items():
                field_id = single((item['fieldId'] for item in fields
                                   if str(item.get('type', '')).lower() == 'text'
                                   and item.get('fieldName') == label and item.get('fieldId')), label)
                if not field_id:
                    raise BridgeError(f'请核对「{title}」的「{label}」文本字段')
                if saved and field_id != saved['fields'][field]:
                    raise BridgeError(f'钉钉中的「{label}」字段已变更，请核对原表')
                mapped[field] = field_id
            tables[kind] = {'table_id': table_id, 'fields': mapped}

        groups[key] = {'base_id': base, 'teacher_id': teacher.id, 'tables': tables}
        serialized = json.dumps(bindings, ensure_ascii=False, indent=2)
        data.parse_bindings(serialized)
        with NamedTemporaryFile('w', encoding='utf-8', dir=path.parent, delete=False) as pending:
            tmp_path = pending.name
            pending.write(serialized + '\n')
        try:
            os.replace(tmp_path, path)
        finally:
            if os.path.exists(tmp_path):
                os.unlink(tmp_path)
    return {'tables': len(tables)}
