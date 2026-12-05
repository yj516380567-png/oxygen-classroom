"""Tests for 4-Skill Pack live sync, Hybrid BM25/N-gram/ECE-synonym KB retrieval,
miya-daily-log high-automation parser, multi-session Agent Chat, Codex Transcript Center,
and 6-slot parallel concurrency upgrades."""
from app import codex_engine


def test_codex_parallel_slots_and_office_limits(client):
    assert codex_engine.max_parallel_slots() >= 6
    st = client.get('/api/office/state', params={'class_id': 'demo-class'})
    assert st.status_code == 200
    assert st.json()['limits']['model_tasks'] >= 6


def test_four_skills_crud_and_live_sync_to_roles(client):
    res = client.get('/api/office/skills', params={'class_id': 'demo-class'})
    assert res.status_code == 200
    body = res.json()
    assert len(body['skills']) == 4
    assert [s['id'] for s in body['skills']] == ['observer', 'interpreter', 'care_aide', 'curator']
    for s in body['skills']:
        assert '{{' not in s['prompt_text']
        assert 'LibraryBlock' not in s['prompt_text']

    custom_prompt = '【测试规范】请重点观察建构区拱桥承重时的双手配合动作，并用温暖童趣的第二人称讲述。'
    upd = client.put(
        '/api/office/skills/observer',
        json={
            'class_id': 'demo-class',
            'prompt_text': custom_prompt,
            'mounted_kb_groups': ['指领性罗盘', '杭州教研操作指引'],
        },
    )
    assert upd.status_code == 200
    u = upd.json()
    assert u['is_customized'] is True
    assert u['mounted_kb_groups'] == ['指领性罗盘', '杭州教研操作指引']

    prompts = client.get('/api/office/prompts', params={'class_id': 'demo-class'})
    assert prompts.status_code == 200
    role_map = {r['id']: r for r in prompts.json()['roles']}
    assert custom_prompt in role_map['media']['prompt_text']
    assert custom_prompt in role_map['notice']['prompt_text']

    rst = client.post('/api/office/skills/observer/reset', params={'class_id': 'demo-class'})
    assert rst.status_code == 200
    assert rst.json()['is_customized'] is False


def test_hybrid_kb_search_with_synonyms_and_mounted_boost(client):
    kb_create = client.post(
        '/api/office/knowledge',
        json={
            'class_id': 'demo-class',
            'category': 'guidance',
            'title': '米芽班建构区彩虹桥挑战支架',
            'group': '本班环创特色',
            'body': '当幼儿反复用原木积木搭建彩虹拱桥倒塌时，先投放不同长度的圆柱基座，引导观察两端对称支撑。',
            'source': '本班11月环创教研',
            'stages': ['respond', 'research'],
        },
    )
    assert kb_create.status_code == 200

    sr = client.post(
        '/api/office/skills/kb-search',
        json={
            'class_id': 'demo-class',
            'query': '孩子在搭桥时积木总是塌下来，怎么引导？',
            'mounted_groups': ['本班环创特色', '指领性罗盘'],
            'limit': 5,
        },
    )
    assert sr.status_code == 200
    hits = sr.json()['hits']
    assert len(hits) >= 1
    assert hits[0]['title'] == '米芽班建构区彩虹桥挑战支架'
    assert hits[0]['mounted'] is True
    assert hits[0]['score'] > 0


def test_miya_daily_log_high_automation_rules(client):
    children = client.get('/api/children', params={'class_id': 'demo-class'}).json()
    assert len(children) >= 3
    c1, c2, c3 = children[0]['name'], children[1]['name'], children[2]['name']

    text = (
        f'{c1}今天请假没来。'
        f'{c2}有一点咳嗽，晨检体温38.5度，中午没睡着，午餐吃得少，没大便。'
        f'{c3}午睡了25分钟，体温36.9度。'
    )
    resp = client.post(
        '/api/office/skills/daily-log-preview',
        json={'class_id': 'demo-class', 'day': '2026-11-28', 'text': text},
    )
    assert resp.status_code == 200
    data = resp.json()

    assert any(a['name'] == c1 for a in data['absent'])
    assert all(p['name'] != c1 for p in data['present'])

    by_name = {p['name']: p for p in data['present']}
    r2 = by_name[c2]
    assert r2['health'] == ['咳嗽']
    assert r2['temperature_morning'] == '38.5'
    assert r2['temperature_morning_source'] == '教师实测'
    assert r2['temperature_noon_source'] == '随机预填，待核对'
    assert r2['sleep_duration'] == '未午睡'
    assert r2['sleep_state'] == []
    assert r2['meals']['午餐']['amount'] == '少量'
    assert r2['meals']['上午点心']['amount'] == '基本量'
    assert r2['meals']['午餐']['service'] == '自主'
    assert r2['stool_count'] == 0
    assert r2['stool_source'] == '教师实测'

    r3 = by_name[c3]
    assert r3['sleep_other'] == '午睡不足半小时'
    assert any(c3 in w for w in data['warnings'])
    assert any(c3 in q and '36.9' in q for q in data['questions'])


def test_chat_respects_explicitly_empty_mounted_knowledge_groups(client):
    response = client.post(
        '/api/office/chat/threads',
        json={'class_id': 'demo-class', 'skill_id': 'observer'},
    )
    assert response.status_code == 200
    assert response.json()['mounted_kb_groups']
    thread_id = response.json()['id']

    updated = client.patch(f'/api/office/chat/threads/{thread_id}', json={'mounted_kb_groups': []})
    assert updated.status_code == 200
    message = client.post(
        f'/api/office/chat/threads/{thread_id}/messages',
        json={'content': '观察孩子用积木搭桥。'},
    )
    assert message.status_code == 200
    assert message.json()['user_message']['metadata']['mounted_kb_groups'] == []
    assert all(not hit['mounted'] for hit in message.json()['assistant_message']['kb_hits'])


def test_live_chat_error_keeps_message_and_retry_can_include_own_history(client, monkeypatch):
    from app import skills_center
    from app.agent_models import AgentChatMessage, AgentChatThread
    from app.db import SessionLocal

    with SessionLocal() as db:
        own = AgentChatThread(class_id='demo-class', teacher_id='demo-teacher', skill_id='curator')
        other = AgentChatThread(class_id='demo-class', teacher_id='other-teacher', skill_id='curator')
        db.add_all([own, other])
        db.flush()
        db.add_all([
            AgentChatMessage(thread_id=own.id, role='user', skill_id='curator', content='上次只增加长积木。'),
            AgentChatMessage(thread_id=other.id, role='user', skill_id='curator', content='另一位老师的个人记录'),
        ])
        db.commit()
    opened = client.post('/api/office/chat/threads', json={'class_id': 'demo-class', 'skill_id': 'curator'})
    path = f"/api/office/chat/threads/{opened.json()['id']}/messages"
    config = skills_center.settings().model_copy(update={'ai_mode': 'live'})
    monkeypatch.setattr(skills_center, 'settings', lambda: config)
    calls = []

    def model(_model, messages, **kwargs):
        calls.append(messages)
        if len(calls) == 1:
            raise skills_center.ai.AnalysisError('模型工作区暂不可用')
        return {'reply': '可以继续观察。', '_provider': {'provider': 'codex'}}

    monkeypatch.setattr(skills_center.ai, 'chat', model)
    content = {'content': '下一次怎么调整材料？'}
    failed = client.post(path, json=content)
    assert failed.status_code == 503
    assert [message['role'] for message in client.get(path).json()['messages']] == ['user']
    assert '上次只增加长积木' not in calls[0][0]['content']

    replied = client.post(path, json={**content, 'reference_recent': True})
    assert replied.status_code == 200
    assert '上次只增加长积木' in calls[1][0]['content']
    assert '另一位老师的个人记录' not in calls[1][0]['content']
    assert [message['role'] for message in client.get(path).json()['messages']] == ['user', 'assistant']


def test_multi_session_agent_chat_and_codex_transcript_center(client):
    t1 = client.post(
        '/api/office/chat/threads',
        json={
            'class_id': 'demo-class',
            'skill_id': 'care_aide',
            'mounted_kb_groups': ['米芽班生活日志规范', '杭州回应性照护案例'],
        },
    )
    assert t1.status_code == 200
    tid1 = t1.json()['id']

    t2 = client.post(
        '/api/office/chat/threads',
        json={'class_id': 'demo-class', 'skill_id': 'curator', 'title': '七大区角环创研讨'},
    )
    assert t2.status_code == 200
    tid2 = t2.json()['id']

    children = client.get('/api/children', params={'class_id': 'demo-class'}).json()
    m1 = client.post(
        f'/api/office/chat/threads/{tid1}/messages',
        json={'content': f'{children[0]["name"]}今天请假，其余正常，帮我出今日生活日志预览并提醒照护要点'},
    )
    assert m1.status_code == 200
    asst = m1.json()['assistant_message']
    assert len(asst['kb_hits']) >= 1
    assert asst['codex_call_id'] != ''
    assert 'daily_preview' in asst['metadata']

    listed = client.get('/api/office/chat/threads', params={'class_id': 'demo-class'})
    assert listed.status_code == 200
    ids = [t['id'] for t in listed.json()['threads']]
    assert tid1 in ids and tid2 in ids

    logs = client.get('/api/office/codex-logs', params={'class_id': 'demo-class'})
    assert logs.status_code == 200
    found = next((l for l in logs.json()['logs'] if l['id'] == asst['codex_call_id']), None)
    assert found is not None
    assert len(found['prompt_snapshot']) > 20
    assert len(found['kb_hits']) >= 1
    assert len(found['response_text']) > 10

    pin = client.patch(f'/api/office/chat/threads/{tid2}', json={'pinned': True})
    assert pin.status_code == 200 and pin.json()['pinned'] is True
    dl = client.delete(f'/api/office/chat/threads/{tid2}')
    assert dl.status_code == 200


def test_codex_thread_dispatch_resume_rollover_and_ephemeral(client, monkeypatch):
    from app import agent_runtime
    from app.config import settings

    rpc_calls = []
    started_seq = [0]
    fail_next_resume = [False]

    class FakeRPC:
        def __init__(self):
            self.pending = []
            self.messages = iter([
                {'method': 'item/completed', 'params': {'item': {'type': 'agentMessage', 'text': '{"reply":"ok"}'}}},
                {'method': 'turn/completed', 'params': {'turn': {'id': 'turn-1', 'status': 'completed'}}},
            ])

        def request(self, method, params):
            rpc_calls.append((method, params))
            if method == 'model/list':
                return {'data': [{'model': 'gpt-6.2-sol', 'isDefault': True, 'supportedReasoningEfforts': [{'reasoningEffort': 'low'}]}]}
            if method == 'thread/start':
                started_seq[0] += 1
                return {'thread': {'id': f'codex-thread-{started_seq[0]}'}}
            if method == 'thread/resume':
                if fail_next_resume[0]:
                    fail_next_resume[0] = False
                    raise codex_engine.CodexUnavailable('thread missing')
                return {'thread': {'id': params['threadId']}}
            return {}

        def receive(self):
            return next(self.messages)

        def close(self):
            pass

    monkeypatch.setattr(codex_engine, 'RPC', FakeRPC)
    monkeypatch.setattr(settings(), 'codex_persist_threads', True)
    monkeypatch.setattr(settings(), 'codex_model', '')
    monkeypatch.setenv('CODEX_MAX_TURNS_PER_THREAD', '3')

    # Turn 1: creates a persistent Codex thread
    with agent_runtime.scope(
        'demo-class', 'chat-1', 'curator', '多会话对话 · 教研与档案管家',
        thread_key='chat:chat-1', thread_category='chat', thread_title='【对话 · 教研与档案管家】环创讨论',
        resume_latest_only=True,
    ):
        r1 = codex_engine.chat([{'role': 'system', 'content': 'sys'}, {'role': 'user', 'content': '第一轮问题'}], effort='low')
    assert r1['_provider']['thread_id'] == 'codex-thread-1'
    assert r1['_provider']['thread_resumed'] is False
    assert any(m == 'thread/start' and p['ephemeral'] is False for m, p in rpc_calls)

    # Turn 2 on SAME thread_key: resumes same thread and sends ONLY latest user turn!
    rpc_calls.clear()
    with agent_runtime.scope(
        'demo-class', 'chat-1', 'curator', '多会话对话 · 教研与档案管家',
        thread_key='chat:chat-1', thread_category='chat', thread_title='【对话 · 教研与档案管家】环创讨论',
        resume_latest_only=True,
    ):
        r2 = codex_engine.chat([
            {'role': 'system', 'content': 'sys'},
            {'role': 'user', 'content': '第一轮问题'},
            {'role': 'assistant', 'content': '第一轮回复'},
            {'role': 'user', 'content': '第二轮追问'},
        ], effort='low')
    assert r2['_provider']['thread_id'] == 'codex-thread-1'
    assert r2['_provider']['thread_resumed'] is True
    assert any(m == 'thread/resume' and p['threadId'] == 'codex-thread-1' for m, p in rpc_calls)
    turn_req = next(p for m, p in rpc_calls if m == 'turn/start')
    assert len(turn_req['input']) == 1 and turn_req['input'][0]['text'] == '第二轮追问'

    # Turn 3: still resumes (hits max_turns=3)
    with agent_runtime.scope(
        'demo-class', 'chat-1', 'curator', '多会话对话 · 教研与档案管家',
        thread_key='chat:chat-1', thread_category='chat', thread_title='【对话 · 教研与档案管家】环创讨论',
        resume_latest_only=True,
    ):
        r3 = codex_engine.chat([{'role': 'system', 'content': 'sys'}, {'role': 'user', 'content': '第三轮'}], effort='low')
    assert r3['_provider']['thread_id'] == 'codex-thread-1' and r3['_provider']['thread_resumed'] is True

    # Turn 4: exceeds max_turns=3 -> cleanly rolls over to continuation thread (续2)
    rpc_calls.clear()
    with agent_runtime.scope(
        'demo-class', 'chat-1', 'curator', '多会话对话 · 教研与档案管家',
        thread_key='chat:chat-1', thread_category='chat', thread_title='【对话 · 教研与档案管家】环创讨论',
        resume_latest_only=True,
    ):
        r4 = codex_engine.chat([{'role': 'system', 'content': 'sys'}, {'role': 'user', 'content': '第四轮'}], effort='low')
    assert r4['_provider']['thread_id'] == 'codex-thread-2' and r4['_provider']['thread_resumed'] is False
    t4_input = next(p for m, p in rpc_calls if m == 'turn/start')['input'][0]['text']
    assert '（续2）' in t4_input

    # Deleted thread on desktop -> graceful fallback to thread/start
    rpc_calls.clear()
    fail_next_resume[0] = True
    with agent_runtime.scope(
        'demo-class', 'chat-1', 'curator', '多会话对话 · 教研与档案管家',
        thread_key='chat:chat-1', thread_category='chat', thread_title='【对话 · 教研与档案管家】环创讨论',
        resume_latest_only=True,
    ):
        r5 = codex_engine.chat([{'role': 'system', 'content': 'sys'}, {'role': 'user', 'content': '恢复测试'}], effort='low')
    assert r5['_provider']['thread_id'] == 'codex-thread-3' and r5['_provider']['thread_resumed'] is False

    # Parallel video shard (ephemeral_override=True): stays ephemeral and does NOT create binding
    rpc_calls.clear()
    with agent_runtime.scope('demo-class', 'vid-1', 'media', '整段视频音画关联 · 0-24s', ephemeral_override=True):
        codex_engine.chat([{'role': 'system', 'content': 'sys'}, {'role': 'user', 'content': '分片'}], effort='low')
    start_req = next(p for m, p in rpc_calls if m == 'thread/start')
    assert start_req['ephemeral'] is True


def test_bound_skill_markdown_hot_reload_and_ethics_guard(client, db, tmp_path, monkeypatch):
    from app import research, skills_center

    res = client.get('/api/office/skills', params={'class_id': 'demo-class'})
    assert res.status_code == 200
    skills = {s['id']: s for s in res.json()['skills']}
    assert skills['observer']['skill_file'] == 'prompts/skills/observation-observer/SKILL.md'
    assert skills['interpreter']['skill_file'] == 'prompts/skills/growth-interpreter/SKILL.md'
    assert '哇时刻' in skills['observer']['prompt_text']
    assert '工作理论' in skills['interpreter']['prompt_text']

    # Editing SKILL.md on disk hot-reloads immediately before next run, and Layer 1 ethics remain enforced.
    skill_dir = tmp_path / 'observation-observer'
    skill_dir.mkdir(parents=True)
    skill_md = skill_dir / 'SKILL.md'
    skill_md.write_text('---\nname: observation-observer\n---\n# 现场测试版\n优先记录自然角光影观察过程。\n', encoding='utf-8')
    monkeypatch.setattr(skills_center, 'SKILLS_DIR', tmp_path)

    reloaded = client.get('/api/office/skills', params={'class_id': 'demo-class'}).json()['skills']
    obs = next(s for s in reloaded if s['id'] == 'observer')
    assert '优先记录自然角光影观察过程。' in obs['prompt_text']
    assert 'name: observation-observer' not in obs['prompt_text']

    effective = skills_center.effective_skill_override_for_role(db, 'demo-class', 'notice')
    assert '优先记录自然角光影观察过程。' in effective
    assert all(rule in effective for rule in research.ETHICS)
