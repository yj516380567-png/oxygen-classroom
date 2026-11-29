from datetime import timedelta
import secrets

from fastapi import HTTPException
from fastapi.testclient import TestClient

from app.config import settings
from app.db import SessionLocal
from app.main import app
from app.models import Child, LoginSession, Observation, Teacher, now, uid
from app.security import session_hash


def _second_teacher_client(class_id: str = 'demo-class') -> TestClient:
    """Create a second authenticated teacher in the SAME class to verify strict private isolation."""
    token = secrets.token_urlsafe(32)
    csrf = secrets.token_urlsafe(24)
    with SessionLocal() as db:
        t2 = Teacher(
            id=f'teacher-{uid()[:8]}',
            name='配班老师B',
            role='teacher',
            class_ids=[class_id],
            active=True,
        )
        db.add(t2)
        db.add(
            LoginSession(
                token_hash=session_hash(token),
                teacher_id=t2.id,
                csrf_token=csrf,
                expires_at=now() + timedelta(hours=2),
            )
        )
        db.commit()
    c2 = TestClient(app)
    c2.cookies.set(settings().session_cookie_name, token)
    c2.headers['X-CSRF-Token'] = csrf
    return c2


def test_open_ended_roundtable_teacher_interjection_and_felt_pin_writeback(client):
    class_id = 'demo-class'

    # 4 curated kindergarten role presets endpoint works
    presets = client.get(f'/api/office/agent-presets?class_id={class_id}')
    assert presets.status_code == 200
    preset_ids = {p['id'] for p in presets.json()['presets']}
    assert {'preset_child_voice', 'preset_life_teacher', 'preset_safety_policy', 'preset_parent_view'}.issubset(preset_ids)

    # Create roundtable with mix of built-in + preset roles
    created = client.post(
        '/api/office/discussions',
        json={
            'class_id': class_id,
            'mode': 'roundtable',
            'anchor_kind': 'theme',
            'topic': '秋天的秘密 · 建构区材料调整审议',
            'participant_ids': ['notice', 'research', 'preset_child_voice', 'preset_safety_policy'],
            'auto_start': True,
        },
    )
    assert created.status_code == 200
    data = created.json()
    sid = data['id']
    assert data['status'] == 'open'
    assert data['round_count'] == 1
    assert len(data['turns']) == 4
    # Every turn carries structured evidence_refs / position / next_checks
    for turn in data['turns']:
        assert turn['structured']['position']
        assert isinstance(turn['structured']['evidence_refs'], list)
        assert isinstance(turn['structured']['next_checks'], list)

    # Open-ended teacher interjection + multi-round stepping (no hardcoded round cap!)
    for r in range(2, 8):
        step = client.post(
            f'/api/office/discussions/{sid}/step',
            json={'teacher_message': f'第{r}轮现场补充：两个孩子连续三天争抢长积木。'},
        )
        assert step.status_code == 200
        payload = step.json()
        assert payload['session']['round_count'] == r
        assert len(payload['new_turns']) == 5  # 1 teacher + 4 agents

    # Rolling summary activates cleanly once >= 6 rounds
    fetched = client.get(f'/api/office/discussions/{sid}')
    assert fetched.status_code == 200
    assert fetched.json()['round_count'] == 7
    assert fetched.json()['rolling_summary']

    # Teacher decides when to conclude and pin onto left felt wall
    concluded = client.post(
        f'/api/office/discussions/{sid}/conclude',
        json={
            'teacher_decision': '明天在建构区增补2套长积木并贴上共享提示卡，连续观察3天。',
            'adopted_points': ['补充2套长积木替代品', '贴共享视觉提示卡'],
            'writeback_kind': 'felt_pin',
            'felt_wall': 'left',
            'felt_title': '建构区教研决议',
        },
    )
    assert concluded.status_code == 200
    cjson = concluded.json()
    assert cjson['session']['status'] == 'concluded'
    assert cjson['felt_pin'] is not None
    assert cjson['felt_pin']['wall'] == 'left'
    assert cjson['felt_pin']['link_kind'] == 'discussion'
    assert cjson['felt_pin']['link_id'] == sid

    # Verify pin actually exists on felt board
    board = client.get(f'/api/office/felt-board?class_id={class_id}')
    assert any(p['id'] == cjson['felt_pin']['id'] for p in board.json()['pins'])


def test_roundtable_opens_before_generation_and_resumes_after_failure(client, monkeypatch):
    from app import office_discussions

    calls = []

    def generate(*args, role_id, **kwargs):
        calls.append(role_id)
        if len(calls) == 2:
            raise HTTPException(503, '模型暂不可用')
        return {'content': '先补一次现场观察。'}, 'codex', {}

    monkeypatch.setattr(office_discussions, '_invoke_json', generate)
    opened = client.post('/api/office/discussions', json={
        'class_id': 'demo-class', 'mode': 'roundtable', 'topic': '区角安排',
        'participant_ids': ['notice', 'research'], 'auto_start': False,
    })
    assert opened.status_code == 200
    assert opened.json()['turns'] == []
    assert calls == []

    path = f"/api/office/discussions/{opened.json()['id']}"
    body = {'teacher_message': '先看儿童怎样交换材料。'}
    assert client.post(f'{path}/step', json=body).status_code == 503
    partial = client.get(path).json()
    assert [turn['speaker_kind'] for turn in partial['turns']] == ['teacher', 'agent']
    assert partial['round_count'] == 0

    finished = client.post(f'{path}/step', json=body).json()['session']
    assert finished['round_count'] == 1
    assert calls == ['notice', 'research', 'research']
    assert [turn['speaker_kind'] for turn in finished['turns']] == ['teacher', 'agent', 'agent']


def test_parent_coach_forced_private_isolation(client):
    class_id = 'demo-class'

    # Even if client tries to request visibility='class', parent_coach MUST be forced private!
    created = client.post(
        '/api/office/discussions',
        json={
            'class_id': class_id,
            'mode': 'parent_coach',
            'visibility': 'class',
            'persona_preset': 'anxious_conflict',
            'auto_start': True,
        },
    )
    assert created.status_code == 200
    session = created.json()
    sid = session['id']
    assert session['visibility'] == 'private'
    assert len(session['turns']) == 2  # virtual parent opening + Director Li coach card
    assert session['turns'][0]['speaker_kind'] == 'agent'
    assert session['turns'][1]['speaker_kind'] == 'coach'

    # Practice 1 teacher turn -> returns teacher turn + parent reply + live coach whisper card
    step = client.post(
        f'/api/office/discussions/{sid}/step',
        json={'teacher_message': '妈妈先别着急，我特别理解您心疼孩子，今天建构区我看到的具体经过是这样的，明天我也会重点留意跟进。'},
    )
    assert step.status_code == 200
    kinds = [t['speaker_kind'] for t in step.json()['new_turns']]
    assert kinds == ['teacher', 'agent', 'coach']

    # Conclude and generate ready-to-send final warm talk card
    concluded = client.post(
        f'/api/office/discussions/{sid}/conclude',
        json={'writeback_kind': 'talk_card'},
    )
    assert concluded.status_code == 200
    card = concluded.json()['decision']['talk_card']
    assert card['opening'] and card['fact_bridge'] and card['home_action']

    # Another teacher in the SAME class MUST NOT see or access this private session!
    other = _second_teacher_client(class_id)
    other_list = other.get(f'/api/office/discussions?class_id={class_id}&mode=parent_coach')
    assert other_list.status_code == 200
    assert all(item['id'] != sid for item in other_list.json()['sessions'])
    assert other.get(f'/api/office/discussions/{sid}').status_code == 403
    assert other.post(f'/api/office/discussions/{sid}/step', json={'teacher_message': '偷看'}).status_code == 403
    assert other.post(f'/api/office/discussions/{sid}/conclude', json={}).status_code == 403
    assert other.delete(f'/api/office/discussions/{sid}').status_code == 403


def test_child_consent_enforcement_and_growth_meeting_evidence(client):
    class_id = 'demo-class'

    with SessionLocal() as db:
        unconsented = Child(
            id=f'child-no-{uid()[:6]}',
            class_id=class_id,
            code='NO-01',
            name='未授权测试娃',
            consent=False,
        )
        consented = Child(
            id=f'child-ok-{uid()[:6]}',
            class_id=class_id,
            code='OK-01',
            name='已授权小芽',
            consent=True,
        )
        db.add_all([unconsented, consented])
        db.flush()
        obs1 = Observation(
            id=f'obs1-{uid()[:6]}',
            request_key=f'rk-{uid()[:8]}',
            class_id=class_id,
            child_id=consented.id,
            teacher_id='demo-teacher',
            title='建构区合作搭桥',
            activity='建构区',
            stage='confirmed',
            notes='主动找同伴一起扶住长木板',
            analysis={
                'notice': '持续尝试三次后邀请同伴扶住桥墩',
                'interpretations': [{'clue': '合作与协商', 'evidence': '主动分工搭桥'}],
            },
        )
        obs2 = Observation(
            id=f'obs2-{uid()[:6]}',
            request_key=f'rk-{uid()[:8]}',
            class_id=class_id,
            child_id=consented.id,
            teacher_id='demo-teacher',
            title='户外运水实验',
            activity='户外活动',
            stage='confirmed',
            notes='调整管子倾斜角度让水流过坡道',
            analysis={
                'notice': '用三块砖垫高管口测试水流速度',
                'interpretations': [{'clue': '主动探究', 'evidence': '反复调整高度'}],
            },
        )
        db.add_all([obs1, obs2])
        db.commit()
        unconsented_id = unconsented.id
        consented_id = consented.id
        obs1_id = obs1.id

    # Unconsented child MUST be blocked (422)
    blocked = client.post(
        '/api/office/discussions',
        json={
            'class_id': class_id,
            'mode': 'child_review',
            'anchor_kind': 'child',
            'anchor_id': unconsented_id,
            'auto_start': True,
        },
    )
    assert blocked.status_code == 422

    # Consented child growth review aggregates both confirmed observations with zero low_evidence flag
    meeting = client.post(
        '/api/office/discussions',
        json={
            'class_id': class_id,
            'mode': 'child_review',
            'anchor_kind': 'child',
            'anchor_id': consented_id,
            'auto_start': True,
        },
    )
    assert meeting.status_code == 200
    mdata = meeting.json()
    assert mdata['context_snapshot']['low_evidence'] is False
    ev_ids = {e['id'] for e in mdata['context_snapshot']['evidences'] if e['kind'] == 'observation'}
    assert obs1_id in ev_ids
    assert len(mdata['turns']) == 3  # recognize, research, respond

    # Dual buddy embedded critique on observation
    dual = client.post(
        '/api/office/discussions',
        json={
            'class_id': class_id,
            'mode': 'dual',
            'anchor_kind': 'observation',
            'anchor_id': obs1_id,
            'auto_start': True,
        },
    )
    assert dual.status_code == 200
    assert len(dual.json()['turns']) == 2
