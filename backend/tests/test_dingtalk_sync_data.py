import json

import pytest

from app import dingtalk_sync_data, dingtalk_sync_setup, table_sync
from app import routes, security
from app.agent_models import AgentChatMessage, AgentChatThread
from app.dingtalk_bridge import BridgeError
from app.models import Child, Classroom, Teacher


def test_personal_table_setup_verifies_sharing_and_reuses_existing_tables(client, db, monkeypatch, tmp_path):
    school = Classroom(id='school-class', name='测试班')
    teacher = Teacher(id='teacher-a', name='测试教师', ding_user_id='staff-a', class_ids=[school.id])
    db.add_all([school, teacher])
    db.commit()
    config = table_sync.settings().model_copy(update={
        'app_mode': 'local', 'dingtalk_sync_bindings_path': tmp_path / 'bindings.json',
    })
    monkeypatch.setattr(dingtalk_sync_data, 'settings', lambda: config)
    monkeypatch.setattr(dingtalk_sync_setup, 'settings', lambda: config)
    monkeypatch.setattr(dingtalk_sync_setup, 'inspect_identity', lambda _: {'profile': 'school:staff-a'})
    monkeypatch.setattr(table_sync, 'care_bindings', lambda: {})
    tables, bases = [], []

    def dws(_teacher_id, args, **kwargs):
        if args[1] == '+base-search':
            return {'bases': bases}
        if args[1:3] == ['base', 'create']:
            base = {'baseName': args[args.index('--name') + 1], 'baseId': 'teacher-private'}
            bases.append(base)
            return {'result': base}
        if args[1:3] == ['table', 'get']:
            return {'tables': tables}
        if args[1] == '+table-bootstrap':
            title = args[args.index('--name') + 1]
            fields = json.loads(args[args.index('--fields') + 1])
            tables.append({'tableName': title, 'tableId': 'table-' + str(len(tables)), 'fields': [
                {**field, 'fieldId': f'field-{index}'} for index, field in enumerate(fields)
            ]})
            return {'success': True}
        if args[1:3] == ['field', 'get']:
            return {'fields': next(table['fields'] for table in tables if table['tableId'] == args[-1])}
        raise AssertionError(args)

    sharing = {'org_visible': True}

    def permissions(_teacher_id, args, **kwargs):
        if args[2] == 'get-setting':
            return {'shareScope': {'visibility': 'ORGANIZATION' if sharing['org_visible'] else 'PRIVATE'}}
        assert args[2] == 'list'
        return {'permissions': [{'type': 'USER', 'id': 'staff-a'}]}

    monkeypatch.setattr(dingtalk_sync_setup, 'run_dws', dws)
    monkeypatch.setattr(table_sync, 'run_dws', permissions)
    with pytest.raises(BridgeError, match='仅向本人开放'):
        dingtalk_sync_setup.provision(db, teacher, school.id, personal=True)
    assert not tables and not config.dingtalk_sync_bindings_path.exists()

    sharing['org_visible'] = False
    for _ in range(2):
        result = dingtalk_sync_setup.provision(db, teacher, school.id, personal=True)
        assert result['tables'] == len(dingtalk_sync_data.PRIVATE_KINDS)
    assert len(tables) == len(dingtalk_sync_data.PRIVATE_KINDS) and len(bases) == 1
    assert dingtalk_sync_data.target_for(school.id, 'chat_message', teacher.id)['base_id'] == 'teacher-private'
    assert dingtalk_sync_data.target_for(school.id, 'chat_message', 'another-teacher') is None
    assert dingtalk_sync_data.target_for(school.id, 'chat_message') is None

    child = Child(class_id=school.id, name='陈小苗', code='K01', consent=True)
    thread = AgentChatThread(class_id=school.id, teacher_id=teacher.id, skill_id='curator')
    db.add_all([child, thread])
    db.flush()
    message = AgentChatMessage(thread_id=thread.id, content='陈小苗今天分享了积木。手机号13800138000')
    db.add(message)
    db.flush()
    table_sync.enqueue_chat(db, thread, [message])
    db.commit()
    entry = db.get(table_sync.SyncEntry, ('chat_message', message.id))
    assert entry.scope_owner == teacher.id
    fields = dingtalk_sync_data.snapshot(db, entry)
    assert '陈小苗' not in fields['text'] and '13800138000' not in fields['text']
    assert fields['parent'] == f'chat:{thread.id}'


def test_dingtalk_login_limits_class_access_to_verified_departments(client, db, monkeypatch):
    mapped = Classroom(id='school-class', name='映射班')
    other = Classroom(id='other-class', name='其他班')
    teacher = Teacher(id='mapped-teacher', name='测试教师', ding_user_id='staff-b', class_ids=[])
    db.add_all([mapped, other, teacher])
    db.commit()

    config = security.settings().model_copy(update={
        'dingtalk_class_departments': '{"101":"school-class","102":"other-class"}',
    })
    monkeypatch.setattr(security, 'settings', lambda: config)
    monkeypatch.setattr(routes, 'dingtalk_identity', lambda *args, **kwargs: ('staff-b', ['101']))
    logged_in = client.post('/api/auth/dingtalk', json={'code': 'directory-test-code'})
    assert logged_in.status_code == 200
    assert client.get('/api/children', params={'class_id': 'school-class'}).status_code == 200
    assert client.get('/api/children', params={'class_id': 'other-class'}).status_code == 403
    db.refresh(teacher)
    assert teacher.class_ids == []
