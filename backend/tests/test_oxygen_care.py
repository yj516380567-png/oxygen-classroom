import json

from app import ai, care_agent, care_knowledge, child_memory, dingtalk_bridge
from app.config import settings


CLASS = 'demo-class'
CHILD = 'demo-child-1'
TODAY = '2026-11-30'


def test_wiki_passages_get_used_and_saved(client, monkeypatch, tmp_path):
    manifest = tmp_path / 'wiki.json'
    manifest.write_text(json.dumps({'workspace': 'nb9XJyK6w5nbOzyA', 'documents': {'star-guide': {
        'id': 'wiki', 'title': '托班 STAR 应用摘记', 'group': '照护',
        'url': 'https://alidocs.dingtalk.com/i/nodes/synthetic', 'version': 'v1',
        'body': '## 其他\n\n' + '与此无关的前言。' * 100
                + '\n\n## 进餐与孩子的回应\n\n孩子进餐转头，暂停递勺，等待自主取勺。',
    }}}))
    monkeypatch.setattr(care_knowledge, 'SNAPSHOT', manifest)
    monkeypatch.setattr(settings(), 'app_mode', 'local')
    monkeypatch.setattr(settings(), 'aitable_class_id', CLASS)
    monkeypatch.setattr(settings(), 'ai_mode', 'live')
    monkeypatch.setattr(child_memory, 'retrieve', lambda *a, **k: {'status': 'unbound', 'items': []})
    monkeypatch.setattr(dingtalk_bridge, 'run_dws', lambda *a, **k: (_ for _ in ()).throw(AssertionError('external DWS')))

    def reply(model, messages, **kwargs):
        schema = kwargs['schema']
        assert set(schema['required']) == set(schema['properties'])
        assert all('default' not in field for field in schema['properties'].values())
        data = json.loads(messages[-1]['content'])
        hit = data['知识库命中依据'][0]
        assert '暂停递勺' in hit['excerpt']
        return {'signals': '转头', 'interpretation': '等待反馈', 'action': '暂停递勺', 'phrase': '我等一等',
                'followup': '观察是否伸手', 'knowledge_ids': [hit['id'], 'invalid-foreign-source']}

    monkeypatch.setattr(ai, 'chat', reply)
    body = {'class_id': CLASS, 'child_id': CHILD, 'scene': '进餐', 'age': '24—36个月', 'question': '进餐时孩子转头'}
    proposal = client.post('/api/care/ask', json=body)
    assert proposal.status_code == 200
    answer = proposal.json()
    assert [item['section'] for item in answer['knowledge_sources']] == ['进餐与孩子的回应']
    result = client.post('/api/care', json={**body, 'day': TODAY, 'request_key': 'wiki-care-new',
                                          'suggestion_id': answer['suggestion_id'], 'sync': False, 'observed_count': 0})
    assert result.status_code == 201
    cards = client.get(f'/api/care/cards?class_id={CLASS}').json()['cards']
    card = next(item for item in cards if item['child_id'] == CHILD)
    assert card['record']['observed_count'] == 0
    assert card['record']['observed_seconds'] is None
    assert card['record']['knowledge_sources'][0]['version'] == 'v1'
    assert len({item['child_id'] for item in cards}) == len(cards)


def test_dws_care_inbox_signed_and_idempotent(client, monkeypatch):
    target = {'class_id': CLASS, 'base_id': 'base', 'table_id': 'target', 'url': 'https://example.test',
              'fields': {key: key for key in ('request', 'ticket', 'state', 'note', 'record')}}
    rows = []
    lost_reply = True
    monkeypatch.setattr(care_agent, 'binding', lambda class_id: target)
    monkeypatch.setattr(settings(), 'aitable_teacher_id', 'demo-teacher')
    monkeypatch.setattr(dingtalk_bridge, 'inspect_identity', lambda _: {'profile': 'isolated'})

    def dws(_teacher, args, **kwargs):
        nonlocal lost_reply
        command = args[1]
        if command == '+record-query':
            return {'ok': True, 'data': {'records': rows}}
        assert command == '+record-update'
        for item in json.loads(args[args.index('--records') + 1]):
            next(row for row in rows if row['recordId'] == item['recordId'])['cells'].update(item['cells'])
        if lost_reply:
            lost_reply = False
            raise dingtalk_bridge.BridgeError('已写入，回执丢失')
        return {'ok': True}

    monkeypatch.setattr(dingtalk_bridge, 'run_dws', dws)
    body = {'class_id': CLASS, 'child_id': CHILD, 'scene': '进餐', 'day': TODAY, 'question': '合成练习，转头后伸手'}
    route = '/api/care/agent-submissions'
    payload = client.post(route + '/ticket', json=body)
    assert payload.status_code == 200
    cells = payload.json()['cells']
    rows.extend([{'recordId': 'real', 'cells': dict(cells)}, {'recordId': 'duplicate', 'cells': dict(cells)},
                 {'recordId': 'tampered', 'cells': {'request': 'wrong', 'ticket': cells['ticket']}}])
    for _ in range(2):
        assert client.post(route + f'/pull?class_id={CLASS}').json() == {'receipt': 'verified'}
    assert [row['cells']['state'] for row in rows] == ['待教师确认', '未受理', '未受理']
    assert len(client.get(route + f'?class_id={CLASS}').json()['items']) == 1
    confirm = f'{route}/{cells["request"]}/confirm?class_id={CLASS}'
    first = client.post(confirm).json()
    assert client.post(confirm).json() == first
    assert first['record_id']
    assert client.post(route + f'/pull?class_id={CLASS}').json() == {'receipt': 'verified'}
    assert rows[0]['cells']['state'] == '已归档'


def test_wiki_refresh_promotes_only_complete_snapshot(client, monkeypatch, tmp_path):
    manifest = tmp_path / 'wiki.json'
    manifest.write_text(json.dumps({'workspace': 'nb9XJyK6w5nbOzyA', 'documents': {'chapter': {
        'id': 'test-node', 'title': '测试章节', 'group': '托班', 'url': 'https://example.test',
        'version': 'prior', 'body': '旧版本的完整正文。',
    }}}))
    monkeypatch.setattr(care_knowledge, 'SNAPSHOT', manifest)
    monkeypatch.setattr(settings(), 'app_mode', 'local')
    monkeypatch.setattr(settings(), 'aitable_class_id', CLASS)
    monkeypatch.setattr(dingtalk_bridge, 'inspect_identity', lambda _: {'profile': 'isolated'})
    result = {'complete': False}
    monkeypatch.setattr(dingtalk_bridge, 'run_dws', lambda *a, **k: result)
    target = f'/api/care/knowledge/refresh?class_id={CLASS}'
    assert client.post(target).status_code == 503
    assert json.loads(manifest.read_text())['documents']['chapter']['version'] == 'prior'
    result.update(complete=True, content={'nodeId': 'test-node', 'markdown': '从钉钉读回的新版正文。'})
    assert client.post(target).json()['documents'][0]['version'] != 'prior'
