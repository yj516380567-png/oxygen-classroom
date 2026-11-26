from unittest.mock import patch

import pytest

from app import ai, office_studio
from app.agent_models import AgentCall, CustomAgent, CustomModelProvider, TeacherModelPreference
from app.db import SessionLocal


def _demo_class_id(_client) -> str:
    return 'demo-class'


def test_dual_wall_felt_pins_and_wall_validation(client):
    class_id = _demo_class_id(client)

    r_right = client.post(
        '/api/office/felt-board/pins',
        json={
            'class_id': class_id,
            'kind': 'note',
            'wall': 'right',
            'title': '右侧墙主题',
            'body': '四月春天探秘',
            'x': 0.12,
            'y': 0.42,
        },
    )
    assert r_right.status_code == 200
    assert r_right.json()['wall'] == 'right'

    r_left = client.post(
        '/api/office/felt-board/pins',
        json={
            'class_id': class_id,
            'kind': 'note',
            'wall': 'left',
            'title': '左侧墙作品',
            'body': '幼儿拓印画展示',
            'x': 0.82,
            'y': 0.55,
            'scale': 1.35,
        },
    )
    assert r_left.status_code == 200
    assert r_left.json()['wall'] == 'left'
    assert r_left.json()['scale'] == 1.35

    # Resizing existing pin via PATCH works and rejects out-of-range scales
    pin_id = r_left.json()['id']
    resized = client.patch(f'/api/office/felt-board/pins/{pin_id}', json={'scale': 1.6})
    assert resized.status_code == 200
    assert resized.json()['scale'] == 1.6
    assert client.patch(f'/api/office/felt-board/pins/{pin_id}', json={'scale': 3.5}).status_code == 422

    # Invalid wall value must be rejected explicitly (422)
    bad_wall = client.post(
        '/api/office/felt-board/pins',
        json={
            'class_id': class_id,
            'kind': 'note',
            'wall': 'ceiling',
            'title': '非法墙面',
        },
    )
    assert bad_wall.status_code == 422

    # Cross-class attempt must return 403
    other_class = client.post(
        '/api/office/felt-board/pins',
        json={
            'class_id': 'other-class-forbidden',
            'kind': 'note',
            'wall': 'right',
            'title': '越权测试',
        },
    )
    assert other_class.status_code == 403

    board = client.get(f'/api/office/felt-board?class_id={class_id}')
    assert board.status_code == 200
    walls = {p['title']: p['wall'] for p in board.json()['pins']}
    assert walls['右侧墙主题'] == 'right'
    assert walls['左侧墙作品'] == 'left'


def test_custom_model_security_ssrf_encryption_origin_binding_and_cleanup(client):
    class_id = _demo_class_id(client)
    secret_key = 'sk-super-secret-value-99887766'

    # 1. SSRF & URL canonicalization rejections
    for bad_url in [
        'http://169.254.169.254/latest/meta-data',
        'https://[::ffff:169.254.169.254]/v1',
        'https://10.0.0.5/v1',
        'http://api.deepseek.com/v1',  # remote HTTP forbidden
        'https://user:pass@api.deepseek.com/v1',  # credentials in URL forbidden
        'https://api.deepseek.com/v1?token=abc',  # query forbidden
        'https://api.deepseek.com/v1/../admin',  # traversal forbidden
    ]:
        bad = client.post(
            '/api/office/custom-models',
            json={
                'class_id': class_id,
                'name': 'Bad',
                'base_url': bad_url,
                'api_key': secret_key,
                'model_id': 'x',
            },
        )
        assert bad.status_code == 422, f'Expected 422 for {bad_url}, got {bad.status_code}'
        # Validation response must NEVER echo the rejected API key!
        assert secret_key not in bad.text

    # 2. Local Ollama loopback HTTP allowed in demo/local mode
    local_ok = client.post(
        '/api/office/custom-models',
        json={
            'class_id': class_id,
            'name': 'Ollama 本地',
            'base_url': 'http://localhost:11434/v1',
            'api_key': '',
            'model_id': 'qwen2.5:14b',
        },
    )
    assert local_ok.status_code == 200
    client.delete(f'/api/office/custom-models/{local_ok.json()["id"]}')

    # 3. Create valid HTTPS provider -> verify Fernet encryption at rest & masking in response
    created = client.post(
        '/api/office/custom-models',
        json={
            'class_id': class_id,
            'name': 'DeepSeek-V3',
            'base_url': 'https://api.deepseek.com/v1/',
            'api_key': secret_key,
            'model_id': 'deepseek-chat',
            'supports_vision': False,
        },
    )
    assert created.status_code == 200
    body = created.json()
    pid = body['id']
    assert body['base_url'] == 'https://api.deepseek.com/v1'
    assert body['has_key'] is True
    assert secret_key not in str(body)
    assert body['api_key_masked'].startswith('sk-s') and body['api_key_masked'].endswith('7766')

    with SessionLocal() as db:
        stored = db.get(CustomModelProvider, pid)
        assert stored is not None
        assert stored.api_key.startswith('enc:v1:')
        assert secret_key not in stored.api_key
        assert office_studio.decrypt_api_key(stored.api_key) == secret_key

    # 4. Origin change on PATCH without fresh API key must be blocked!
    origin_hijack = client.patch(
        f'/api/office/custom-models/{pid}',
        json={'base_url': 'https://evil.example.com/v1'},
    )
    assert origin_hijack.status_code == 422

    # 5. Fail-closed class scope on dispatcher!
    with pytest.raises(ai.AnalysisError):
        office_studio.call_custom_provider_by_ref(f'custom:{pid}', [{'role': 'user', 'content': 'hi'}], class_id=None)
    with pytest.raises(ai.AnalysisError):
        office_studio.call_custom_provider_by_ref(f'custom:{pid}', [{'role': 'user', 'content': 'hi'}], class_id='other-class')

    # 6. Assign custom provider to model preferences & custom agent, then delete provider -> auto cleanup!
    save_pref = client.put(
        f'/api/office/model-preferences?class_id={class_id}',
        json={'selection': {'daily': f'custom:{pid}'}},
    )
    assert save_pref.status_code == 200

    ag = client.post(
        '/api/office/agents',
        json={
            'class_id': class_id,
            'name': '自定义模型伙伴',
            'prompt_text': '测试绑定自定义模型接口的伙伴。',
            'model_id': f'custom:{pid}',
        },
    )
    assert ag.status_code == 200
    ag_slug = ag.json()['id']

    deleted = client.delete(f'/api/office/custom-models/{pid}')
    assert deleted.status_code == 200

    # Verify stale references were automatically cleaned up
    with SessionLocal() as db:
        ag_row = db.query(CustomAgent).filter_by(class_id=class_id, slug=ag_slug).first()
        assert ag_row is not None and ag_row.model_id == ''
        prefs = db.query(TeacherModelPreference).filter_by(class_id=class_id).all()
        for pref in prefs:
            assert f'custom:{pid}' not in (pref.selection or {}).values()

    client.delete(f'/api/office/agents/{ag_slug}?class_id={class_id}')


def test_dynamic_agents_prompts_and_collaboration_guards(client):
    class_id = _demo_class_id(client)

    # Whitespace-only name must fail validation after pre-strip
    blank = client.post(
        '/api/office/agents',
        json={'class_id': class_id, 'name': '   ', 'prompt_text': '有效的提示词测试'},
    )
    assert blank.status_code == 422

    # Create custom agent
    created = client.post(
        '/api/office/agents',
        json={
            'class_id': class_id,
            'name': '环创策划师',
            'title': '低结构材料与主题墙建议',
            'prompt_text': '你是专注幼儿园低结构材料与环境创设的温和顾问。',
            'handoff_to': ['research'],
            'avatar_color': '#9ab0a1',
            'avatar_style': 'curly',
        },
    )
    assert created.status_code == 200
    slug = created.json()['id']

    # Edit built-in prompt -> verify effective_role_prompt preserves system contract AND appends override
    saved = client.put(
        '/api/office/prompts/research',
        json={'class_id': class_id, 'prompt_text': '优先结合低结构自然材料给出班本教研建议。'},
    )
    assert saved.status_code == 200
    with SessionLocal() as db:
        full_prompt = office_studio.effective_role_prompt(db, class_id, 'research')
        assert '优先结合低结构自然材料给出班本教研建议。' in full_prompt
        assert 'evidence_ids' in full_prompt  # system contract preserved!

    # Reject duplicate or nonexistent agent IDs in collaboration
    dup = client.post(
        '/api/office/agents/collaborate',
        json={'class_id': class_id, 'agent_ids': [slug, slug], 'instruction': '重复伙伴测试'},
    )
    assert dup.status_code == 422

    unknown = client.post(
        '/api/office/agents/collaborate',
        json={'class_id': class_id, 'agent_ids': ['nonexistent_agent'], 'instruction': '无效伙伴测试'},
    )
    assert unknown.status_code == 422

    # Collaboration failure must cleanly mark AgentCall as failed (never stuck as running)
    with patch('app.office_studio._run_single_agent_step', side_effect=RuntimeError('boom')):
        failed = client.post(
            '/api/office/agents/collaborate',
            json={'class_id': class_id, 'agent_ids': [slug], 'instruction': '模拟异常回滚'},
        )
        assert failed.status_code == 200
        assert failed.json()['ok'] is False
        run_id = failed.json()['run_id']
        with SessionLocal() as db:
            call = db.query(AgentCall).filter_by(business_id=run_id).first()
            assert call is not None and call.status == 'failed'

    # Successful 2-agent collaboration relay
    fake_outputs = iter([
        ('建议在美工区增设透明亚克力片与自然树叶灯箱。', '已整理材料投放思路', 'gpt-test', {}),
        ('围绕光影建构主题，可在一周教研中观察幼儿叠色语言。', '教研观察聚焦光影与表达', 'gpt-test', {}),
    ])
    with patch('app.office_studio._run_single_agent_step', side_effect=lambda *a, **k: next(fake_outputs)):
        collab = client.post(
            '/api/office/agents/collaborate',
            json={
                'class_id': class_id,
                'agent_ids': [slug, 'research'],
                'instruction': '美工区彩色透明片很受欢迎，请给延伸材料和教研建议',
                'include_knowledge': True,
            },
        )
        assert collab.status_code == 200
        res = collab.json()
        assert res['ok'] is True
        assert len(res['steps']) == 2
        assert res['steps'][0]['handoff_to'] == 'research'

    # Reset prompt & delete custom agent
    assert client.post(f'/api/office/prompts/research/reset?class_id={class_id}').status_code == 200
    assert client.delete(f'/api/office/agents/{slug}?class_id={class_id}').status_code == 200


def test_knowledge_crud_stage_relevance_and_invalid_hide_guard(client):
    class_id = _demo_class_id(client)

    # Attempting to hide a nonexistent ID must return 404 (not persist bogus hide marker)
    bad_del = client.delete(f'/api/office/knowledge/does-not-exist-xyz?class_id={class_id}')
    assert bad_del.status_code == 404

    # Invalid stage rejected
    bad_stage = client.post(
        '/api/office/knowledge',
        json={
            'class_id': class_id,
            'category': 'guidance',
            'title': '非法岗位测试',
            'body': '测试校验',
            'stages': ['invalid_stage_xyz'],
        },
    )
    assert bad_stage.status_code == 422

    # Add custom knowledge entry
    created = client.post(
        '/api/office/knowledge',
        json={
            'class_id': class_id,
            'category': 'guidance',
            'title': '光影区自然材料支持原则',
            'group': '班本环创',
            'body': '提供透明彩片、放大镜与树叶，鼓励幼儿自主叠色探索。',
            'source': '见芽教研笔记',
            'stages': ['research'],
        },
    )
    assert created.status_code == 200
    kb_id = created.json()['id']

    # Stage & relevance check: matches 'research' + '光影', does NOT leak into unrelated query or 'daily'
    with SessionLocal() as db:
        hit = office_studio.class_custom_knowledge(db, class_id, '光影透明彩片探索', stage='research')
        assert any(item['id'] == kb_id for item in hit)
        wrong_stage = office_studio.class_custom_knowledge(db, class_id, '光影透明彩片探索', stage='daily')
        assert not any(item['id'] == kb_id for item in wrong_stage)
        unrelated = office_studio.class_custom_knowledge(db, class_id, '午睡起床叠被子', stage='research')
        assert not any(item['id'] == kb_id for item in unrelated)

    # Delete custom entry
    assert client.delete(f'/api/office/knowledge/{kb_id}?class_id={class_id}').status_code == 200

    # Hide real built-in entry & restore
    lib = client.get(f'/api/office/knowledge?class_id={class_id}').json()
    builtin_id = lib['guidance'][0]['id']
    hide = client.delete(f'/api/office/knowledge/{builtin_id}?class_id={class_id}')
    assert hide.status_code == 200 and hide.json()['hidden_builtin'] is True

    restored = client.post(f'/api/office/knowledge/restore-hidden?class_id={class_id}')
    assert restored.status_code == 200 and restored.json()['restored'] >= 1
