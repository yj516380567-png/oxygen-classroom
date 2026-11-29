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
