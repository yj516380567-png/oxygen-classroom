"""Unit tests for Phase 1 Responsive Care upgrades:
1. Five-domain screening, non-verbal cues, multi-hypothesis teacher intent gate, STAR draft.
2. Hangzhou / West Lake classic case bank retrieval & Five-Step Closed-Loop seminar packs.
3. 7-day continuous anomaly radar from daily_records & non-template pickup feedback drafts.
"""
from datetime import date, timedelta

from app.models import Child, DailyRecord, Observation


def _seed_daily(db, child_id, day_str, *, meal_under=False, sleep_dur='1.5至2小时',
                sleep_state=None, emotion=None, health=None, temp='36.5', stool=1, notes=''):
    fields = {
        'health': health or ['正常'],
        'health_other': '',
        'temperature_morning': temp,
        'temperature_noon': temp,
        'emotion': emotion or ['愉悦'],
        'emotion_other': '',
        'meals': {
            '上午点心': {'amount': '达到基本量', 'service': '自主', 'note': ''},
            '午餐': {'amount': '未达到基本量' if meal_under else '达到基本量', 'service': '自主', 'note': ''},
            '下午点心': {'amount': '达到基本量', 'service': '自主', 'note': ''},
        },
        'sleep_duration': sleep_dur,
        'sleep_state': sleep_state or ['安稳'],
        'sleep_other': '',
        'toilet': '独立完成如厕',
        'stool_count': stool,
        'activities': ['对活动有兴趣并积极主动参与各种活动'],
    }
    db.add(DailyRecord(
        id=f'test-daily-{child_id}-{day_str}',
        class_id='demo-class',
        child_id=child_id,
        day=day_str,
        attendance='present',
        fields=fields,
        measurements={
            'temperature_morning': 'measured',
            'temperature_noon': 'measured',
            'stool_count': 'measured',
        },
        notes=notes,
        version=1,
        edited_by='demo-teacher',
    ))


def test_phase1_ask_returns_domains_hypotheses_star_and_matched_cases(client, db):
    child = db.query(Child).filter_by(class_id='demo-class', consent=True, withdrawn_at=None).first()
    resp = client.post('/api/care/ask', json={
        'class_id': 'demo-class',
        'child_id': child.id,
        'scene': '入托与过渡',
        'age': '24—36个月',
        'question': '集体环节孩子站在窗边不动，反复把窗帘卷在身上又松开。',
    })
    assert resp.status_code == 200, resp.text
    data = resp.json()
    assert '认知' in data['domains'] or '社会情感' in data['domains']
    assert len(data['hypotheses']) >= 2
    assert any('包裹' in h['label'] or '包裹' in h['detail'] for h in data['hypotheses'])
    assert data['star']['s'] and data['star']['t']
    assert len(data['matched_cases']) == 3
    assert data['matched_cases'][0]['id'] == 'HZ-XH-01'
    assert data['matched_cases'][0]['failed_practice']
    assert data['matched_cases'][0]['success_practice']
    assert '教师' in data['human_boundary']

    # Saving record persists teacher_intent, domains, star, and matched_case_ids cleanly
    saved = client.post('/api/care', json={
        'class_id': 'demo-class',
        'child_id': child.id,
        'scene': '入托与过渡',
        'age': '24—36个月',
        'day': '2026-11-28',
        'question': '集体环节孩子站在窗边不动，反复把窗帘卷在身上又松开。',
        'signals': data['signals'],
        'interpretation': data['interpretation'],
        'action': data['action'],
        'phrase': data['phrase'],
        'followup': data['followup'],
        'domains': ['认知', '社会情感'],
        'teacher_intent': '结合孩子眼神明亮、节奏专注，教师确认为包裹图式探索而非困倦。',
        'star': data['star'],
        'matched_case_ids': [c['id'] for c in data['matched_cases']],
        'request_key': 'phase1-curtain-case-01',
    })
    assert saved.status_code == 201, saved.text
    row = saved.json()
    assert row['domains'] == ['认知', '社会情感']
    assert '包裹图式' in row['teacher_intent']
    assert row['matched_case_ids'][0] == 'HZ-XH-01'

    # Generate Five-Step Closed-Loop Seminar Pack directly from the saved record
    pack_resp = client.post('/api/care/seminar-pack', json={
        'class_id': 'demo-class',
        'record_id': row['id'],
    })
    assert pack_resp.status_code == 200, pack_resp.text
    pack = pack_resp.json()
    assert len(pack['five_steps']) == 5
    assert len(pack['contrast_table']) >= 2
    assert len(pack['focus_questions']) >= 3
    assert len(pack['strategy_checklist']) >= 3
    assert '教师' in pack['human_boundary']


def test_phase1_case_library_filters(client):
    resp = client.get('/api/care/cases?class_id=demo-class&q=窗帘')
    assert resp.status_code == 200
    body = resp.json()
    assert body['total'] >= 12
    assert any(c['id'] == 'HZ-XH-01' for c in body['cases'])

    by_scene = client.get('/api/care/cases?class_id=demo-class&scene=如厕与清洁')
    assert by_scene.status_code == 200
    assert all(c['scene'] == '如厕与清洁' for c in by_scene.json()['cases'])


def test_phase1_radar_detects_streaks_and_builds_pickup_draft(client, db):
    children = db.query(Child).filter_by(class_id='demo-class', consent=True, withdrawn_at=None).all()
    assert len(children) >= 2
    c_alert, c_steady = children[0], children[1]
    base = date(2026, 11, 28)

    # Child 1: 3-day consecutive meal drop + 2-day nap disruption
    _seed_daily(db, c_alert.id, (base - timedelta(days=3)).isoformat(), meal_under=False, sleep_dur='1.5至2小时')
    _seed_daily(db, c_alert.id, (base - timedelta(days=2)).isoformat(), meal_under=True, sleep_dur='1.5至2小时', notes='午餐偏慢')
    _seed_daily(db, c_alert.id, (base - timedelta(days=1)).isoformat(), meal_under=True, sleep_dur='0.5至1小时', sleep_state=['翻来覆去'])
    _seed_daily(db, c_alert.id, base.isoformat(), meal_under=True, sleep_dur='0.5至1小时', sleep_state=['入睡困难'], emotion=['焦虑'])

    # Child 2: steady
    for d_off in range(3, -1, -1):
        _seed_daily(db, c_steady.id, (base - timedelta(days=d_off)).isoformat(), notes='在园状态平稳开心')

    db.add(Observation(
        id='obs-phase1-moment',
        request_key='obs-phase1-moment',
        class_id='demo-class',
        child_id=c_alert.id,
        teacher_id='demo-teacher',
        title='把枫叶举向阳光',
        activity='自然角',
        stage='confirmed',
        notes='孩子把橙红色枫叶举到窗边看了很久。',
        analysis={'story': {'notice': '孩子把橙红色枫叶举到窗边看了很久，还小声说叶子会发光。'}},
    ))
    db.commit()

    radar_resp = client.get('/api/care/radar?class_id=demo-class&day=2026-11-28&days=7')
    assert radar_resp.status_code == 200, radar_resp.text
    radar = radar_resp.json()
    assert radar['summary']['alert_children'] >= 1
    alert = next(a for a in radar['alerts'] if a['child_id'] == c_alert.id)
    assert alert['priority'] == 'high'
    flag_kinds = {f['kind'] for f in alert['flags']}
    assert 'meal_drop' in flag_kinds
    assert 'nap_change' in flag_kinds
    assert len(alert['trend_days']) == 4
    assert '把枫叶举向阳光' in alert['recent_moment']

    # Generate personalized non-template pickup feedback draft
    draft_resp = client.post('/api/care/pickup-draft', json={
        'class_id': 'demo-class',
        'child_id': c_alert.id,
        'day': '2026-11-28',
        'teacher_touch': '离园前蹲下来抱了两分钟，他把小熊靠在我肩上笑了',
    })
    assert draft_resp.status_code == 200, draft_resp.text
    draft = draft_resp.json()
    assert c_alert.name in draft['spoken_script']
    assert '把枫叶举向阳光' in draft['wechat_draft']
    assert '抱了两分钟' in draft['wechat_draft']
    assert '建议和家长核对' not in draft['spoken_script']
    assert '模板' in draft['human_boundary']


def test_star_identifies_book_schemas_and_figures_without_forcing(client, db, monkeypatch):
    from app import ai, child_memory
    from app.config import settings

    child = db.query(Child).filter_by(class_id='demo-class', consent=True, withdrawn_at=None).first()

    # 1. Curtain wrapping -> enveloping schema + book chapter + book figures in STAR T
    r1 = client.post('/api/care/ask', json={
        'class_id': 'demo-class',
        'child_id': child.id,
        'scene': '入托与过渡',
        'age': '24—36个月',
        'question': '集体环节孩子站在窗边不动，反复把窗帘卷在身上又松开。',
    })
    assert r1.status_code == 200, r1.text
    d1 = r1.json()
    assert [s['id'] for s in d1['schemas']] == ['enveloping']
    assert d1['schemas'][0]['name'] == '包裹图式'
    assert '第3章' in d1['schemas'][0]['book_chapter']
    assert len(d1['book_figures']) >= 1
    assert '包裹图式' in d1['star']['t']
    assert d1['book_figures'][0]['code'] in d1['star']['t']

    # 2. Block dumping -> containing schema
    r2 = client.post('/api/care/ask', json={
        'class_id': 'demo-class',
        'child_id': child.id,
        'scene': '游戏与交流',
        'age': '12—23个月',
        'question': '游戏时间反复把积木装进盒子再一股脑倒出来，塞满布袋又掏空。',
    })
    assert r2.status_code == 200, r2.text
    d2 = r2.json()
    assert any(s['id'] == 'containing' for s in d2['schemas'])
    assert '容纳与倾倒图式' in d2['star']['t']

    # 3. Pure meal / separation / nap cases must NOT force a fake schema, but still cite book figures
    for scene, q_text in (
        ('进餐', '午餐时我递勺过去他立刻转头推碗，停下来两秒后自己伸手摸小勺。'),
        ('入托与过渡', '早晨入园时双手紧抓门框大哭找妈妈，不肯松手。'),
        ('午睡与起床', '午睡躺床后反复揉眼睛、打哈欠，翻来覆去睡不着。'),
    ):
        resp = client.post('/api/care/ask', json={
            'class_id': 'demo-class',
            'child_id': child.id,
            'scene': scene,
            'age': '12—23个月',
            'question': q_text,
        })
        assert resp.status_code == 200, resp.text
        body = resp.json()
        assert body['schemas'] == [], f'Unexpected forced schema for {scene}: {body["schemas"]}'
        assert len(body['book_figures']) >= 1

    # 4. Persisting record keeps schema_ids & book_figure_ids and exposes them on cards & seminar pack
    saved = client.post('/api/care', json={
        'class_id': 'demo-class',
        'child_id': child.id,
        'scene': '游戏与交流',
        'age': '12—23个月',
        'day': '2026-12-02',
        'question': '反复把积木装进盒子再一股脑倒出来。',
        'signals': d2['signals'],
        'interpretation': d2['interpretation'],
        'action': d2['action'],
        'phrase': d2['phrase'],
        'followup': d2['followup'],
        'domains': d2['domains'],
        'schema_ids': [s['id'] for s in d2['schemas']],
        'book_figure_ids': [f['id'] for f in d2['book_figures']],
        'star': d2['star'],
        'request_key': 'phase1-schema-persist-01',
    })
    assert saved.status_code == 201, saved.text
    row = saved.json()
    assert row['schema_ids'] == ['containing']
    assert row['schemas'][0]['name'] == '容纳与倾倒图式'
    assert len(row['book_figures']) >= 1

    cards = client.get('/api/care/cards?class_id=demo-class').json()['cards']
    card = next(c for c in cards if c['child_id'] == child.id)
    assert card['record']['schemas'][0]['name'] == '容纳与倾倒图式'
    assert len(card['record']['book_figures']) >= 1

    pack = client.post('/api/care/seminar-pack', json={
        'class_id': 'demo-class',
        'record_id': row['id'],
    }).json()
    assert pack['schemas'][0]['name'] == '容纳与倾倒图式'
    assert len(pack['book_figures']) >= 1

    # 5. Live-AI mock path validates catalog strictly & strips hallucinated schema names
    monkeypatch.setattr(settings(), 'app_mode', 'local')
    monkeypatch.setattr(settings(), 'ai_mode', 'live')
    monkeypatch.setattr(child_memory, 'retrieve', lambda *a, **k: {'status': 'unbound', 'items': []})
    monkeypatch.setattr(ai, 'chat', lambda *a, **k: {
        'signals': '双手反复将小汽车车轮拨转并贴近观察',
        'interpretation': '可能对圆形旋转运动规律感兴趣。',
        'action': '在旁边轻声描述车轮在转，留出等待观察。',
        'phrase': '你看，车轮转起来啦。',
        'followup': '是否也会对风车或旋钮产生相似兴趣？',
        'domains': ['认知', '动作'],
        'hypotheses': ['旋转图式探索：反复拨动车轮感受圆周运动。', '感官安抚：通过节律转动平静情绪。'],
        'schemas': ['旋转图式｜同化｜反复拨动车轮并凑近看转动', '编造的假图式｜同化｜不应通过校验'],
        'book_figure_ids': ['fig-3-1', 'fig-1-1', 'nonexistent-fig'],
        'evidence_ids': [],
        'memory_ids': [],
        'knowledge_ids': [],
    })
    r_live = client.post('/api/care/ask', json={
        'class_id': 'demo-class',
        'child_id': child.id,
        'scene': '游戏与交流',
        'age': '24—36个月',
        'question': '蹲在地上把小汽车翻过来，反复拨转车轮看了两分钟。',
    })
    assert r_live.status_code == 200, r_live.text
    d_live = r_live.json()
    assert [s['id'] for s in d_live['schemas']] == ['rotation']
    assert d_live['schemas'][0]['piaget_process'] == '同化'
    assert '车轮' in d_live['schemas'][0]['evidence']
    assert [f['id'] for f in d_live['book_figures']] == ['fig-3-1', 'fig-1-1']
    assert '旋转图式' in d_live['star']['t']
    assert '图3.1' in d_live['star']['t']
