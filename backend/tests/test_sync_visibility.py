"""Tests for Care & Historical Observation DingTalk sync clarity and demo rehearsal."""
import json

import pytest

from app import care, demo_sync_rehearsal, table_sync
from app.config import settings
from app.models import Child, Classroom, Observation, Teacher
from app.security import issue_session


@pytest.fixture(autouse=True)
def _isolate_demo_rehearsal_state(monkeypatch, tmp_path):
    monkeypatch.setattr(settings(), 'storage_path', tmp_path / 'media')
    monkeypatch.setattr(settings(), 'demo_sync_rehearsal', False)


def _login_as(client, db, teacher):
    csrf = issue_session(db, teacher, _DummyResponse(client))
    client.headers['X-CSRF-Token'] = csrf


class _DummyResponse:
    def __init__(self, client):
        self._client = client

    def set_cookie(self, key, value, **_kwargs):
        self._client.cookies.set(key, value)


def test_demo_rehearsal_four_states_and_readback_by_key_and_revision(client):
    # Default demo mode without rehearsal stays strictly local
    initial = client.get('/api/table-sync?class_id=demo-class').json()
    assert initial['setup'] == 'demo'
    assert initial['demo_rehearsal']['available'] is True
    assert initial['demo_rehearsal']['active'] is False

    obs_list = client.get('/api/observations?class_id=demo-class').json()
    confirmed = [row for row in obs_list if row['stage'] == 'confirmed']
    assert confirmed
    assert confirmed[0]['table_sync'] == 'demo'
    assert confirmed[0]['table_sync_detail']['saved_local'] is True
    assert confirmed[0]['table_sync_detail']['next_action'] == 'enable_demo_rehearsal'

    # Enable demo rehearsal -> loads 4 synthetic states for BOTH care and historical observations
    enabled = client.post('/api/table-sync/demo-rehearsal/enable?class_id=demo-class')
    assert enabled.status_code == 200, enabled.text
    assert enabled.json()['demo_rehearsal']['active'] is True

    # 1. Verify Care records cover all 4 states with clear saved/in_table/next_action
    care_page = client.get('/api/care?class_id=demo-class').json()
    assert care_page['sync_setup'] == 'ready'
    by_id = {row['id']: row for row in care_page['records']}
    assert set(demo_sync_rehearsal.DEMO_CARE_IDS) <= set(by_id)

    assert by_id['demo-care-local']['sync_detail']['status'] == 'not_requested'
    assert by_id['demo-care-local']['sync_detail']['in_table'] == 'no'
    assert by_id['demo-care-local']['sync_detail']['next_action'] == 'queue'

    assert by_id['demo-care-pending']['sync_detail']['status'] == 'pending'
    assert by_id['demo-care-pending']['sync_detail']['in_table'] == 'pending'
    assert by_id['demo-care-pending']['sync_detail']['next_action'] == 'run_demo_sync'

    assert by_id['demo-care-unknown']['sync_detail']['status'] == 'unknown'
    assert by_id['demo-care-unknown']['sync_detail']['in_table'] == 'uncertain'
    assert by_id['demo-care-unknown']['sync_detail']['next_action'] == 'check'
    assert by_id['demo-care-unknown']['sync_detail']['allow_retry'] is False
    assert by_id['demo-care-unknown']['sync_detail']['uncertain_revision'] == 1

    assert by_id['demo-care-synced']['sync_detail']['status'] == 'synced'
    assert by_id['demo-care-synced']['sync_detail']['in_table'] == 'yes'

    # 2. Verify Historical Observations (list & detail) cover all 4 states
    obs_list = client.get('/api/observations?class_id=demo-class').json()
    confirmed = [row for row in obs_list if row['stage'] == 'confirmed']
    statuses = {row['table_sync_detail']['status'] for row in confirmed}
    assert {'not_queued', 'pending', 'unknown', 'synced'} <= statuses
    unknown_obs = next(row for row in confirmed if row['table_sync_detail']['status'] == 'unknown')
    obs_detail = client.get(f'/api/observations/{unknown_obs["id"]}').json()
    assert obs_detail['table_sync'] == 'unknown'
    assert obs_detail['table_sync_detail']['next_action'] == 'check'
    assert obs_detail['table_sync_detail']['key'] == f'observation:{unknown_obs["id"]}'

    # 3. Verify read-back on "远端已写但本地待核实" checks key + revision and resolves WITHOUT duplicate rows
    before_remote_care = [
        r for r in care_page['demo_rehearsal']['remote_tables']['care']
        if r['key'] == 'care:demo-care-unknown'
    ]
    assert len(before_remote_care) == 1 and before_remote_care[0]['revision'] == '1'

    care_check = client.post('/api/table-sync/care/demo-care-unknown/check')
    assert care_check.status_code == 200
    assert care_check.json()['status'] == 'synced'

    obs_check = client.post(f'/api/table-sync/observation/{unknown_obs["id"]}/check')
    assert obs_check.status_code == 200
    assert obs_check.json()['status'] == 'synced'

    after = client.get('/api/table-sync?class_id=demo-class').json()
    remote_care_matches = [
        r for r in after['demo_rehearsal']['remote_tables']['care']
        if r['key'] == 'care:demo-care-unknown'
    ]
    remote_obs_matches = [
        r for r in after['demo_rehearsal']['remote_tables']['observation']
        if r['key'] == f'observation:{unknown_obs["id"]}'
    ]
    assert len(remote_care_matches) == 1
    assert len(remote_obs_matches) == 1


def test_demo_rehearsal_covers_dedup_scope_failure_and_unknown_outcomes(client, db):
    assert client.post('/api/table-sync/demo-rehearsal/enable?class_id=demo-class').status_code == 200

    # --- 1. Deduplication: repeated queueing does not duplicate entries or rows ---
    q1 = client.post('/api/table-sync/care/demo-care-local/queue')
    assert q1.status_code == 200 and q1.json()['already_queued'] is False
    q2 = client.post('/api/table-sync/care/demo-care-local/queue')
    assert q2.status_code == 200 and q2.json()['already_queued'] is True
    assert db.get(table_sync.SyncEntry, ('care', 'demo-care-local')).revision == 1

    unsched_obs = client.get('/api/table-sync?class_id=demo-class').json()['unscheduled'][0]['id']
    assert client.post(f'/api/table-sync/observation/{unsched_obs}/check').status_code == 200
    assert client.post(f'/api/table-sync/observation/{unsched_obs}/check').status_code == 409

    # --- 2. Explicit failure: scope check blocks BEFORE write (zero remote rows) ---
    scope_run = client.post(
        '/api/table-sync/demo-rehearsal/run?class_id=demo-class',
        json={'kind': 'care', 'identifier': 'demo-care-local', 'outcome': 'scope_failed'},
    )
    assert scope_run.status_code == 200
    assert scope_run.json()['status'] == 'failed'
    assert '访问范围' in scope_run.json()['error']
    remote_keys = {r['key'] for r in scope_run.json()['demo_rehearsal']['remote_tables']['care']}
    assert 'care:demo-care-local' not in remote_keys

    # Explicit failure: field type mismatch blocks BEFORE write, then retry -> success
    assert client.post('/api/table-sync/care/demo-care-local/check').status_code == 200
    field_run = client.post(
        '/api/table-sync/demo-rehearsal/run?class_id=demo-class',
        json={'kind': 'care', 'identifier': 'demo-care-local', 'outcome': 'field_failed'},
    )
    assert field_run.json()['status'] == 'failed'
    assert '文本字段' in field_run.json()['error']
    assert client.post('/api/table-sync/care/demo-care-local/check').status_code == 200
    ok_run = client.post(
        '/api/table-sync/demo-rehearsal/run?class_id=demo-class',
        json={'kind': 'care', 'identifier': 'demo-care-local', 'outcome': 'success'},
    )
    assert ok_run.json()['status'] == 'synced'
    assert [r['key'] for r in ok_run.json()['demo_rehearsal']['remote_tables']['care']].count('care:demo-care-local') == 1

    # --- 3. Unknown write outcome (subcase A: written remotely, receipt lost) ---
    written_unknown = client.post(
        '/api/table-sync/demo-rehearsal/run?class_id=demo-class',
        json={'kind': 'care', 'identifier': 'demo-care-pending', 'outcome': 'unknown_written'},
    ).json()
    assert written_unknown['status'] == 'unknown'
    assert written_unknown['allow_retry'] is False
    # Retry before read-back must be refused
    assert client.post('/api/table-sync/care/demo-care-pending/check?retry=true').status_code == 409
    # Read-back verifies remote row and transitions straight to synced without duplicating
    resolved = client.post('/api/table-sync/care/demo-care-pending/check').json()
    assert resolved['status'] == 'synced'
    final_state = client.get('/api/table-sync?class_id=demo-class').json()
    assert [r['key'] for r in final_state['demo_rehearsal']['remote_tables']['care']].count('care:demo-care-pending') == 1

    # --- 4. Unknown write outcome (subcase B: unwritten remotely -> allow_retry after read-back) ---
    unwritten_unknown = client.post(
        '/api/table-sync/demo-rehearsal/run?class_id=demo-class',
        json={'kind': 'observation', 'identifier': unsched_obs, 'outcome': 'unknown_unwritten'},
    ).json()
    assert unwritten_unknown['status'] == 'unknown'
    assert unwritten_unknown['allow_retry'] is False
    # Read-back finds empty row -> unlocks allow_retry
    checked_empty = client.post(f'/api/table-sync/observation/{unsched_obs}/check').json()
    assert checked_empty['status'] == 'unknown'
    assert checked_empty['allow_retry'] is True
    assert f'observation:{unsched_obs}' in checked_empty['error']
    # Now retry=true is allowed, then run succeeds with exactly 1 row
    assert client.post(f'/api/table-sync/observation/{unsched_obs}/check?retry=true').status_code == 200
    synced = client.post(
        '/api/table-sync/demo-rehearsal/run?class_id=demo-class',
        json={'kind': 'observation', 'identifier': unsched_obs, 'outcome': 'success'},
    ).json()
    assert synced['status'] == 'synced'
    assert [r['key'] for r in synced['demo_rehearsal']['remote_tables']['observation']].count(f'observation:{unsched_obs}') == 1

    # --- 5. Duplicate business key detection stops safely ---
    next_obs = client.get('/api/table-sync?class_id=demo-class').json()['unscheduled'][0]['id']
    assert client.post(f'/api/table-sync/observation/{next_obs}/check').status_code == 200
    dup = client.post(
        '/api/table-sync/demo-rehearsal/run?class_id=demo-class',
        json={'kind': 'observation', 'identifier': next_obs, 'outcome': 'duplicate_key'},
    ).json()
    assert dup['status'] == 'unknown'
    assert dup['allow_retry'] is False
    assert '重复业务编号' in dup['error']

    # --- 6. Reset restores clean 4-state baseline ---
    reset = client.post('/api/table-sync/demo-rehearsal/reset?class_id=demo-class')
    assert reset.status_code == 200
    care_after_reset = {r['id']: r['sync_detail']['status'] for r in client.get('/api/care?class_id=demo-class').json()['records']}
    assert care_after_reset['demo-care-local'] == 'not_requested'
    assert care_after_reset['demo-care-pending'] == 'pending'
    assert care_after_reset['demo-care-unknown'] == 'unknown'
    assert care_after_reset['demo-care-synced'] == 'synced'


def test_sync_authorization_scope_and_consent_boundaries(client, db):
    assert client.post('/api/table-sync/demo-rehearsal/enable?class_id=demo-class').status_code == 200

    # Unconsented child observation cannot be backfilled and exposes consent_required
    unconsented = Child(
        id='demo-no-consent', class_id='demo-class', code='D99', name='未授权示例', consent=False
    )
    obs = Observation(
        id='obs-no-consent', request_key='obs-no-consent', class_id='demo-class',
        child_id=unconsented.id, teacher_id='demo-teacher', title='未授权观察', stage='confirmed',
    )
    staff = Teacher(
        id='demo-regular-teacher', name='普通教师', role='teacher', class_ids=['demo-class']
    )
    db.add_all([unconsented, obs, staff])
    db.commit()

    obs_detail = client.get('/api/observations/obs-no-consent').json()
    assert obs_detail['table_sync_detail']['status'] == 'consent_required'
    assert client.post('/api/table-sync/observation/obs-no-consent/check').status_code == 409

    # Non-admin teacher cannot backfill observations, check unknown entries, or queue other teachers' care records
    _login_as(client, db, staff)
    unsched_obs = next(
        row for row in client.get('/api/observations?class_id=demo-class').json()
        if row['stage'] == 'confirmed' and row['table_sync_detail']['status'] == 'not_queued'
    )
    assert unsched_obs['table_sync_detail']['can_trigger'] is False
    assert client.post(f'/api/table-sync/observation/{unsched_obs["id"]}/check').status_code == 403
    assert client.post('/api/table-sync/care/demo-care-unknown/check').status_code == 403
    assert client.post('/api/table-sync/care/demo-care-local/queue').status_code == 403
    assert client.post('/api/table-sync/demo-rehearsal/reset?class_id=demo-class').status_code == 403

    # Non-admin teacher CAN create and queue their own care record
    own = client.post('/api/care', json={
        'class_id': 'demo-class', 'child_id': 'demo-child-1', 'scene': '进餐', 'day': '2026-12-01',
        'question': '自己记录的一条仅本地照护片段', 'sync': False, 'request_key': 'staff-own-care-1',
    })
    assert own.status_code == 201
    own_id = own.json()['id']
    assert own.json()['sync_detail']['can_trigger'] is True
    queued = client.post(f'/api/table-sync/care/{own_id}/queue')
    assert queued.status_code == 200
    assert queued.json()['sync_detail']['status'] == 'pending'


def test_formal_local_mode_exposes_sync_details_and_forbids_demo_rehearsal(client, db, monkeypatch):
    admin = db.get(Teacher, 'demo-teacher')
    admin.class_ids = [*admin.class_ids, 'formal-qa']
    admin.ding_user_id = 'formal-staff-1'
    db.add(Classroom(id='formal-qa', name='隔离正式测试班'))
    db.add(Child(id='formal-child', class_id='formal-qa', code='M01', name='合成幼儿', consent=True))
    db.add(Observation(
        id='formal-obs-1', request_key='formal-obs-1', class_id='formal-qa',
        child_id='formal-child', teacher_id=admin.id, title='正式观察测试', stage='confirmed',
    ))
    db.commit()

    care_target = {'table_id': 'formal-care-tbl', 'table_url': 'https://alidocs.dingtalk.com/i/nodes/care',
                   'fields': {f: f for f in care.SYNC_FIELDS}}
    obs_tables = {
        kind: {'table_id': f'formal-{kind}-tbl', 'table_url': f'https://alidocs.dingtalk.com/i/nodes/{kind}',
               'fields': {f: f for f in fields}}
        for kind, fields in table_sync.FIELDS.items()
    }
    for k, v in {
        'app_mode': 'local',
        'aitable_class_id': 'formal-qa',
        'aitable_base_id': 'formal-base',
        'aitable_teacher_id': admin.id,
        'aitable_sync_enabled': True,
        'aitable_tables': json.dumps(obs_tables),
        'care_aitable_class_id': 'formal-qa',
        'care_aitable_base_id': 'formal-care-base',
        'care_aitable_teacher_id': admin.id,
        'care_aitable_enabled': True,
        'care_aitable_table': json.dumps(care_target),
    }.items():
        monkeypatch.setattr(settings(), k, v)

    # Demo rehearsal endpoints must be forbidden (404) outside demo mode
    assert client.post('/api/table-sync/demo-rehearsal/enable?class_id=formal-qa').status_code == 404
    dashboard = client.get('/api/table-sync?class_id=formal-qa').json()
    assert dashboard['demo_rehearsal'] is None
    assert dashboard['enabled'] is True
    assert dashboard['care_enabled'] is True
    assert dashboard['unscheduled'][0]['id'] == 'formal-obs-1'

    # Create local-only care record, then queue via one-click endpoint, sync with mocked run_dws
    created = client.post('/api/care', json={
        'class_id': 'formal-qa', 'child_id': 'formal-child', 'scene': '进餐', 'day': '2026-12-01',
        'question': '正式模拟照护记录', 'sync': False, 'request_key': 'formal-care-1',
    }).json()
    assert created['sync_detail']['status'] == 'not_requested'
    assert created['sync_detail']['next_action'] == 'queue'

    queued = client.post(f'/api/table-sync/care/{created["id"]}/queue').json()
    assert queued['sync_detail']['status'] == 'pending'
    assert queued['sync_detail']['next_action'] == 'refresh'

    written = {}

    def mock_dws(_admin_id, args, **_kwargs):
        if args[1:3] == ['field', 'get']:
            return {'success': True, 'data': {'fields': [{'fieldId': f, 'type': 'text'} for f in care.SYNC_FIELDS]}}
        if args[1] == '+record-upsert-by-key':
            written.update(json.loads(args[args.index('--cells') + 1]))
            return {'success': True}
        return {'success': True, 'data': {'records': [{'cells': written}], 'hasMore': False}}

    monkeypatch.setattr(table_sync, 'inspect_identity', lambda _t: {'profile': 'isolated'})
    monkeypatch.setattr(table_sync, 'run_dws', mock_dws)
    assert table_sync.process_next()

    reloaded = client.get('/api/care?class_id=formal-qa').json()['records'][0]
    assert reloaded['sync_detail']['status'] == 'synced'
    assert reloaded['sync_detail']['in_table'] == 'yes'
    assert reloaded['sync_detail']['table_url'] == 'https://alidocs.dingtalk.com/i/nodes/care'
