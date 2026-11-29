from datetime import timedelta

from app.models import Child, Observation, SupportAction, now


def test_scene_links_only_confirmed_authorized_records_and_matches_compass_counts(client, db):
    timestamp = now()
    db.add_all([
        Child(id='scene-child', name='档案示例幼儿', consent=True, class_id='demo-class', code='SC1'),
        Child(id='scene-withdrawn', name='退出幼儿', consent=True, withdrawn_at=timestamp, class_id='demo-class', code='SC2'),
        Child(id='scene-pending', name='待授权幼儿', consent=False, class_id='demo-class', code='SC3'),
    ])
    db.commit()
    baseline = client.get('/api/office/scene-data?class_id=demo-class').json()
    cases = [
        ('live','scene-child','confirmed',4,None),
        ('older','scene-child','confirmed',40,None),
        ('draft','scene-child','review',4,None),
        ('deleted','scene-child','confirmed',4,timestamp),
        ('withdrawn','scene-withdrawn','confirmed',4,None),
        ('unconsented','scene-pending','confirmed',4,None),
    ]
    for name,child,stage,age,deleted_at in cases:
        db.add(Observation(id='scene-'+name,request_key='scene-'+name,class_id='demo-class',
            child_id=child,teacher_id='demo-teacher',title='档案示例幼儿的操作',
            stage=stage,observed_at=timestamp-timedelta(days=age),reviewed_at=timestamp,
            deleted_at=deleted_at,analysis={'interpretations':[{'clue':'主动'},{'clue':'专注'},{'clue':'倾听'}]}))
    db.add_all([
        SupportAction(id='scene-followup',class_id='demo-class',child_id='scene-child',observation_id='scene-live',
            due_at=timestamp,title='材料支持',suggestion='增加材料',question='是否继续尝试？'),
        SupportAction(id='scene-removed-followup',class_id='demo-class',child_id='scene-withdrawn',observation_id='scene-withdrawn',
            due_at=timestamp,title='材料支持',suggestion='增加材料',question='是否继续尝试？'),
    ])
    db.commit()
    response=client.get('/api/office/scene-data?class_id=demo-class')
    assert response.status_code==200
    result=response.json()
    assert result['archive_total']==baseline['archive_total']+2
    assert result['window_total']==baseline['window_total']+1
    assert result['followups']==baseline['followups']+1
    for initial,updated in zip(baseline['sectors'],result['sectors']):
        assert updated['count']==initial['count']+int(bool({'主动','专注','倾听'}.intersection(updated['clues'])))
    recent=[record for record in result['recent_archives'] if record['id'].startswith('scene-')]
    assert [record['id'] for record in recent]==['scene-live','scene-older']
    assert all('档案示例幼儿' not in record['title'] for record in recent)
    assert 'tv_feed' in result
    assert result['tv_feed']['challenge'] and result['tv_feed']['challenge']['code']
    assert isinstance(result['tv_feed']['alerts'], list)
    assert isinstance(result['tv_feed']['moments'], list)
    assert client.get('/api/office/scene-data?class_id=not-my-class').status_code==403
