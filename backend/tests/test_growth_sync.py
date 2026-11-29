from datetime import datetime
from zoneinfo import ZoneInfo

from app.db import SessionLocal
from app.models import Child


def test_class_wide_monthly_theme_syncs_between_growth_handbook_and_3d_felt_wall(client):
    month = datetime.now(ZoneInfo('Asia/Shanghai')).strftime('%Y-%m')
    with SessionLocal() as db:
        children = db.query(Child).filter_by(class_id='demo-class', consent=True, withdrawn_at=None).all()
        assert len(children) >= 2
        c1, c2 = children[0].id, children[1].id

    # 1. Monthly handbook personal tabs no longer repeat 'theme' per child!
    g1 = client.get(f'/api/growth?class_id=demo-class&period={month}&child_id={c1}')
    assert g1.status_code == 200
    data1 = g1.json()
    assert list(data1['period']['sections'].keys()) == ['moments', 'review']
    assert 'theme' not in data1['period']['sections']

    # 2. Saving class theme ONCE via Growth Handbook updates ALL children AND the 3D Felt Wall!
    saved = client.put(
        f'/api/growth/period?class_id=demo-class&period={month}',
        json={
            'version': data1['period']['version'],
            'start': data1['period']['start'],
            'end': data1['period']['end'],
            'theme': '春风里的建构探秘',
            'theme_intro': '全班共享导语：围绕桥梁与自然光影展开探索。',
        },
    )
    assert saved.status_code == 200
    assert saved.json()['theme'] == '春风里的建构探秘'
    assert '全班共享导语' in saved.json()['theme_intro']

    # Second child automatically inherits the exact same class theme without re-entering!
    g2 = client.get(f'/api/growth?class_id=demo-class&period={month}&child_id={c2}')
    assert g2.status_code == 200
    assert g2.json()['period']['theme'] == '春风里的建构探秘'
    assert '全班共享导语' in g2.json()['period']['theme_intro']

    # 3D Felt Wall immediately sees the exact same theme!
    felt = client.get('/api/office/felt-board?class_id=demo-class')
    assert felt.status_code == 200
    assert felt.json()['theme'] == '春风里的建构探秘'

    # 3. Editing theme inline inside 3D Felt Wall immediately updates Growth Handbook too!
    upd = client.put(
        '/api/office/felt-board/theme',
        json={'class_id': 'demo-class', 'theme': '秋日里的好奇微光'},
    )
    assert upd.status_code == 200
    assert upd.json()['theme'] == '秋日里的好奇微光'

    g_after = client.get(f'/api/growth?class_id=demo-class&period={month}&child_id={c1}')
    assert g_after.status_code == 200
    assert g_after.json()['period']['theme'] == '秋日里的好奇微光'

    # 4. Sync-month endpoint succeeds cleanly
    sync = client.post(f'/api/growth/sync-month?class_id=demo-class&period={month}')
    assert sync.status_code == 200
    assert sync.json()['ok'] is True


def test_term_handbook_auto_maps_observations_videos_and_protects_confirmed(client, db):
    from datetime import timezone
    from app.models import Asset, Observation

    child = db.query(Child).filter_by(class_id='demo-class', consent=True, withdrawn_at=None).first()
    obs1 = Observation(
        id='term-map-obs-1',
        request_key='term-map-obs-1',
        class_id='demo-class',
        child_id=child.id,
        teacher_id='demo-teacher',
        title='把枫叶举向阳光的建构探索',
        activity='自然角',
        observed_at=datetime(2026, 10, 12, tzinfo=timezone.utc),
        stage='confirmed',
        notes='孩子把枫叶举高观察脉络，并用积木搭出了阳光观察台。',
        analysis={
            'story': {
                'notice': '孩子把枫叶举高观察脉络，并用积木搭出了阳光观察台。',
                'recognize': '展现出敏锐的自然观察力与空间建构创意。',
                'respond': '在自然角增设透光观察夹与树叶标本。',
            },
            'quotes': [{'text': '叶子的血管亮起来了！'}],
        },
    )
    obs2 = Observation(
        id='term-map-obs-2',
        request_key='term-map-obs-2',
        class_id='demo-class',
        child_id=child.id,
        teacher_id='demo-teacher',
        title='美工区水彩彩虹云作品',
        activity='美工区',
        observed_at=datetime(2026, 11, 18, tzinfo=timezone.utc),
        stage='confirmed',
        notes='孩子用滴管混色画出了渐变彩虹云，还说要带回家送给妈妈。',
        analysis={'story': {'notice': '孩子用滴管混色画出了渐变彩虹云，还说要带回家送给妈妈。'}},
    )
    db.add_all([obs1, obs2])
    db.add(Asset(
        id='term-map-photo-1',
        observation_id=obs1.id,
        kind='image',
        mime='image/jpeg',
        filename='leaf.jpg',
        key='leaf.jpg',
        sha256='leafsha',
        privacy_reviewed=True,
        frames=[{'safe_key': 'leaf-safe.jpg', 'time': 0, 'masks': []}],
    ))
    db.add(Asset(
        id='term-map-video-2',
        observation_id=obs2.id,
        kind='video',
        mime='video/mp4',
        filename='paint.mp4',
        key='paint.mp4',
        sha256='paintsha',
        privacy_reviewed=True,
        transcript=[{'start': 0, 'end': 4, 'text': '黄色和蓝色拉拉手变成草地绿啦', 'speaker': '幼儿'}],
        frames=[],
    ))
    db.commit()

    # 1. Opening term overview immediately auto-previews mapped sections with photos & video transcripts!
    term = client.get(f'/api/growth?class_id=demo-class&period=2026-fall&child_id={child.id}').json()
    assert term['progress']['fitness'] == 0
    assert term['sections']['work']['auto_synced'] is True
    assert term['sections']['outdoors']['auto_synced'] is True
    assert term['sections']['story']['auto_synced'] is True
    assert term['sections']['summary']['auto_synced'] is True
    assert term['sections']['fitness']['state'] == 'empty'  # never fabricates fitness data!
    assert any('黄色和蓝色拉拉手' in ev['text'] for ev in term['evidence'])
    assert len(term['sections']['outdoors']['content']['moments']) >= 1

    # 2. Confirm one section ('summary') as teacher, then run one-click auto-map -> confirmed section is protected!
    confirm_res = client.put(
        f'/api/growth/{child.id}/2026-fall/summary?class_id=demo-class',
        json={
            'version': 0,
            'confirm': True,
            'content': {
                'title': '老师定稿期末综述',
                'text': '这是教师亲自定稿的期末综述，不可被批量映射覆盖。',
                'manual': '',
                'source_ids': ['observation:term-map-obs-1'],
                'moments': [],
                'domains': {},
            },
        },
    )
    assert confirm_res.status_code == 200
    assert confirm_res.json()['state'] == 'confirmed'

    mapped = client.post(
        '/api/growth/auto-map?class_id=demo-class&period=2026-fall',
        json={'scope': 'child', 'child_id': child.id, 'use_ai': False, 'overwrite_drafts': True},
    )
    assert mapped.status_code == 200, mapped.text
    mdata = mapped.json()
    assert mdata['ok'] is True
    assert mdata['mapped_sections'] >= 6
    assert mdata['skipped_confirmed'] == 1

    after = client.get(f'/api/growth?class_id=demo-class&period=2026-fall&child_id={child.id}').json()
    assert after['sections']['summary']['state'] == 'confirmed'
    assert '教师亲自定稿' in after['sections']['summary']['content']['text']
    assert after['sections']['work']['version'] >= 1
    assert after['sections']['projects']['version'] >= 1

