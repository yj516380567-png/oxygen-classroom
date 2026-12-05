"""Isolated demo-only simulated DingTalk AI Table receipts and synthetic sync showcase.

Strictly active only when APP_MODE == 'demo' and class_id == 'demo-class'.
Never touches real DWS, real DingTalk tables, or formal classroom databases.
"""
from __future__ import annotations

from contextlib import contextmanager
from datetime import datetime, timedelta
import fcntl
import json
import os
from pathlib import Path
from tempfile import NamedTemporaryFile
from zoneinfo import ZoneInfo

from . import care
from .config import settings
from .dingtalk_bridge import BridgeError
from .models import Child, Observation, Teacher, now

SHANGHAI = ZoneInfo('Asia/Shanghai')
DEMO_CLASS_ID = 'demo-class'
DEMO_TEACHER_ID = 'demo-teacher'
DEMO_STAFF_ID = 'demo-staff-1'
DEMO_BASE_ID = 'demo-sim-base'
TABLE_IDS = {
    'observation': 'demo-sim-table-observation',
    'action': 'demo-sim-table-action',
    'care': 'demo-sim-table-care',
}
TABLE_KIND_BY_ID = {table_id: kind for kind, table_id in TABLE_IDS.items()}
VALID_OUTCOMES = (
    'success',
    'unknown_written',
    'unknown_unwritten',
    'scope_failed',
    'field_failed',
    'duplicate_key',
)
OUTCOME_LABELS = {
    'success': '正常写入并回读成功',
    'unknown_written': '写入结果未知：远端已写入但回执丢失',
    'unknown_unwritten': '写入结果未知：远端未写入',
    'scope_failed': '明确失败：班级访问范围越界',
    'field_failed': '明确失败：目标表字段类型不符',
    'duplicate_key': '去重校验：目标表存在重复业务编号',
}

DEMO_CARE_IDS = (
    'demo-care-local',
    'demo-care-pending',
    'demo-care-unknown',
    'demo-care-synced',
)
DEMO_OBS_FALLBACK_IDS = (
    'demo-sync-obs-synced',
    'demo-sync-obs-unknown',
    'demo-sync-obs-pending',
    'demo-sync-obs-local',
)


def allowed(class_id: str | None) -> bool:
    cfg = settings()
    return cfg.app_mode == 'demo' and class_id == DEMO_CLASS_ID


def state_path() -> Path:
    return settings().storage_path / 'demo-sync-rehearsal.json'


def default_state(*, enabled: bool = False) -> dict:
    return {
        'enabled': enabled,
        'auto_process': False,
        'next_outcome': 'success',
        'seq': 10,
        'tables': {'care': [], 'observation': [], 'action': []},
    }


@contextmanager
def _locked_state():
    path = state_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    lock_path = path.with_suffix('.lock')
    with lock_path.open('a', encoding='utf-8') as lock_file:
        fcntl.flock(lock_file, fcntl.LOCK_EX)
        try:
            state = _read_state_unlocked(path)
            yield state, path
        finally:
            fcntl.flock(lock_file, fcntl.LOCK_UN)


def _read_state_unlocked(path: Path) -> dict:
    if not path.is_file():
        return default_state(enabled=False)
    try:
        data = json.loads(path.read_text(encoding='utf-8'))
        if not isinstance(data, dict):
            return default_state(enabled=False)
    except (OSError, ValueError):
        return default_state(enabled=False)
    base = default_state(enabled=bool(data.get('enabled')))
    base['auto_process'] = bool(data.get('auto_process', False))
    outcome = data.get('next_outcome')
    base['next_outcome'] = outcome if outcome in VALID_OUTCOMES else 'success'
    base['seq'] = int(data.get('seq', 10) or 10)
    tables = data.get('tables')
    if isinstance(tables, dict):
        for kind in ('care', 'observation', 'action'):
            rows = tables.get(kind)
            base['tables'][kind] = rows if isinstance(rows, list) else []
    return base


def _write_state_unlocked(path: Path, state: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    serialized = json.dumps(state, ensure_ascii=False, indent=2) + '\n'
    with NamedTemporaryFile('w', encoding='utf-8', dir=path.parent, delete=False) as tmp:
        tmp_path = tmp.name
        tmp.write(serialized)
    try:
        os.replace(tmp_path, path)
    finally:
        if os.path.exists(tmp_path):
            os.unlink(tmp_path)


def read_state(class_id: str | None) -> dict:
    if not allowed(class_id):
        return default_state(enabled=False)
    return _read_state_unlocked(state_path())


def is_active(class_id: str | None) -> bool:
    if not allowed(class_id):
        return False
    path = state_path()
    if path.is_file():
        return bool(_read_state_unlocked(path).get('enabled'))
    return bool(settings().demo_sync_rehearsal)


def auto_process_enabled(class_id: str | None) -> bool:
    if not is_active(class_id):
        return False
    return bool(read_state(class_id).get('auto_process', False))


def simulated_observation_targets() -> dict:
    from . import table_sync

    return {
        kind: {
            'table_id': TABLE_IDS[kind],
            'fields': {field: field for field in fields},
            'base_id': DEMO_BASE_ID,
            'teacher_id': DEMO_TEACHER_ID,
            'simulated': True,
        }
        for kind, fields in table_sync.FIELDS.items()
    }


def simulated_care_binding() -> dict:
    field_names = care.SYNC_FIELDS + care.SYNC_EXTENSIONS
    return {
        'table_id': TABLE_IDS['care'],
        'fields': {field: field for field in field_names},
        'base_id': DEMO_BASE_ID,
        'teacher_id': DEMO_TEACHER_ID,
        'enabled': True,
        'table_url': '',
        'simulated': True,
    }


def _today_shanghai(offset_days: int = 0) -> str:
    return (datetime.now(SHANGHAI) - timedelta(days=offset_days)).date().isoformat()


def _demo_children(db) -> list[Child]:
    return (
        db.query(Child)
        .filter_by(class_id=DEMO_CLASS_ID, consent=True)
        .filter(Child.withdrawn_at.is_(None))
        .order_by(Child.code)
        .limit(8)
        .all()
    )


def _ensure_fallback_observations(db, children: list[Child]) -> list[Observation]:
    confirmed = (
        db.query(Observation)
        .filter(
            Observation.class_id == DEMO_CLASS_ID,
            Observation.stage == 'confirmed',
            Observation.deleted_at.is_(None),
        )
        .order_by(Observation.observed_at.desc(), Observation.id.asc())
        .all()
    )
    if len(confirmed) >= 4:
        return confirmed[:4]
    specs = [
        (
            DEMO_OBS_FALLBACK_IDS[0],
            '一座会让小船通过的桥',
            '建构区',
            '幼儿换了更宽的桥墩底座，连续调整三次后让小船顺利穿过桥洞。',
        ),
        (
            DEMO_OBS_FALLBACK_IDS[1],
            '把枫叶举向窗边阳光',
            '自然角',
            '幼儿挑出三片不同颜色的落叶对着阳光看叶脉，小声向同伴介绍颜色变化。',
        ),
        (
            DEMO_OBS_FALLBACK_IDS[2],
            '纸箱公交车的乘车约定',
            '角色区',
            '幼儿发现座位不够后主动搬来两张小凳子，并提醒同伴轮流上车。',
        ),
        (
            DEMO_OBS_FALLBACK_IDS[3],
            '抬高水管让水继续流',
            '科学区',
            '幼儿发现水停在低处后抬起一端管口，观察水流变化并邀请同伴再试一次。',
        ),
    ]
    created: list[Observation] = []
    for idx, (obs_id, title, activity, notes) in enumerate(specs):
        existing = db.get(Observation, obs_id)
        if existing and not existing.deleted_at:
            created.append(existing)
            continue
        child = children[idx % len(children)]
        row = Observation(
            id=obs_id,
            request_key=f'rehearsal-{obs_id}',
            class_id=DEMO_CLASS_ID,
            child_id=child.id,
            teacher_id=DEMO_TEACHER_ID,
            title=title,
            activity=activity,
            observed_at=now() - timedelta(days=idx, hours=2),
            notes=notes,
            stage='confirmed',
            privacy_confirmed=True,
            display_opt_in=True,
            analysis={
                'facts': [{'id': 'fact-1', 'text': notes, 'source_ids': ['note']}],
                'interpretations': [],
                'quotes': [],
                'supports': [],
                'story': {
                    'notice': notes,
                    'recognize': '幼儿在自主探索中持续比较并调整策略。',
                    'respond': '保留操作时间，提供可比较的辅助材料。',
                },
                'mode': 'example',
                'sources': [{'id': 'note', 'text': notes, 'time': None}],
                'references': [],
            },
            provenance={'mode': 'example', 'prompt_version': 'synthetic-demo'},
            reviewed_at=now() - timedelta(days=idx),
            reviewed_by=DEMO_TEACHER_ID,
            review_seconds=120,
            source='合成示例 · 体验班同步演练',
        )
        db.add(row)
        created.append(row)
    db.flush()
    return created[:4]


def seed_rehearsal(db, *, reset: bool = False) -> dict:
    """Populate 4-state synthetic care records + historical observations in demo-class."""
    from . import table_sync

    if not allowed(DEMO_CLASS_ID):
        return default_state(enabled=False)

    teacher = db.get(Teacher, DEMO_TEACHER_ID)
    if teacher and not teacher.ding_user_id:
        teacher.ding_user_id = DEMO_STAFF_ID

    children = _demo_children(db)
    if not children:
        return default_state(enabled=False)

    # Mark rehearsal active first so table_sync.target_class('demo-class') is true when building payloads.
    with _locked_state() as (state, path):
        if reset or not path.is_file() or not state.get('enabled'):
            state = default_state(enabled=True)
            _write_state_unlocked(path, state)

    # 1. Seed 4 synthetic care records covering: 仅本地, 待同步, 远端已写但本地待核实, 已同步
    care_specs = [
        {
            'id': DEMO_CARE_IDS[0],
            'child': children[0],
            'day': _today_shanghai(0),
            'scene': '进餐',
            'age': '12—23个月',
            'question': '午餐递勺时转头推碗，停了两秒又自己伸手去摸小勺柄。',
            'signals': '先转头推碗，停顿两秒后注视小勺并主动伸手抓握。',
            'interpretation': '可能是想尝试自己舀饭，而不是拒绝进餐。',
            'action': '先停下递勺，把勺柄朝向孩子易握的方向，安静等待。',
            'phrase': '你想自己拿着勺子试一试吗？我把勺子放在你手边。',
            'guidance': '《0—3岁婴幼儿发展与回应式课程设计：在关系中学习》 · 第13章 表13.1 回应式进食常规',
            'response': '暂停喂饭，把小勺放到餐盘右侧等待孩子自己抓握。',
            'reaction': '',
            'followup': '下一次进餐观察孩子主动拿勺的时机和持续时间。',
            'domains': ['生活', '动作'],
            'teacher_intent': '结合孩子转头后立即伸手摸勺，判断更偏自主进餐意愿。',
            'wants_sync': False,
            'entry': None,
            'remote': False,
        },
        {
            'id': DEMO_CARE_IDS[1],
            'child': children[1 % len(children)],
            'day': _today_shanghai(0),
            'scene': '入托与过渡',
            'age': '24—36个月',
            'question': '集体听故事前站在窗边不动，反复把窗帘布料卷在身上又松开。',
            'signals': '站在熟悉角落，反复卷放布料，眼神时不时看向同伴与老师。',
            'interpretation': '可能正处在过渡适应与包裹感探索中，需要可预测预告。',
            'action': '蹲到孩子视线齐平处轻声预告，提供“先看一会儿”或“牵手过去”的选择。',
            'phrase': '你在感受窗帘软软的布料。等你准备好了，想拉我的手还是自己走过来？',
            'guidance': '《0—3岁婴幼儿发展与回应式课程设计：在关系中学习》 · 第13章 入托与离托、过渡和一日常规',
            'response': '没有催促拉走，先蹲下描述他的动作，给了一分钟缓冲。',
            'reaction': '半分钟后松开窗帘，自己走到地垫边坐下听故事。',
            'followup': '下次集体过渡前提前 2 分钟轻声预告，看是否减少停顿。',
            'domains': ['社会情感', '认知'],
            'teacher_intent': '眼神明亮且节奏平稳，判断为过渡缓冲与包裹图式探索。',
            'wants_sync': True,
            'entry': {'status': 'pending', 'revision': 1, 'uncertain_revision': None, 'allow_retry': False, 'error': ''},
            'remote': False,
        },
        {
            'id': DEMO_CARE_IDS[2],
            'child': children[2 % len(children)],
            'day': _today_shanghai(1),
            'scene': '午睡与起床',
            'age': '24—36个月',
            'question': '午睡前抱着小毯子坐着不肯躺下，听到关灯声后抓紧老师衣角。',
            'signals': '双手紧抱安抚毯、坐姿警觉、抓住熟悉成人衣角。',
            'interpretation': '环境骤暗带来不安，需要熟悉的陪伴节奏逐步放松。',
            'action': '保留柔和过渡光线，坐在床边轻拍并低声说明会陪到放松。',
            'phrase': '灯暗一点的时候有点不习惯，我先坐在这里陪你一会儿。',
            'guidance': '《0—3岁婴幼儿发展与回应式课程设计：在关系中学习》 · 第13章 表13.1 回应式入睡常规',
            'response': '先留走廊柔光，坐床边轻声哼歌陪伴五分钟。',
            'reaction': '松开老师衣角，抱着小毯子侧身躺下并顺利入睡。',
            'followup': '明天午睡前提前告知拉窗帘顺序，观察是否更从容。',
            'domains': ['社会情感', '生活'],
            'teacher_intent': '属于环境切换期的安全依恋寻求，陪伴后很快稳定。',
            'wants_sync': True,
            'entry': {
                'status': 'unknown',
                'revision': 1,
                'uncertain_revision': 1,
                'allow_retry': False,
                'error': '写入回执中断，钉钉表可能已写入第 1 版，请先点「回读核对钉钉」按业务编号和版本核实',
            },
            'remote': True,
        },
        {
            'id': DEMO_CARE_IDS[3],
            'child': children[3 % len(children)],
            'day': _today_shanghai(2),
            'scene': '如厕与清洁',
            'age': '12—23个月',
            'question': '游戏刚停下来去洗手时皱眉后退，不愿被直接拉到水池边。',
            'signals': '皱眉、小步后退、护住右手不让直接牵走。',
            'interpretation': '未提前告知移动意图，孩子希望保留参与感与主导节奏。',
            'action': '先蹲下预告接下来去洗手，邀请孩子选择先洗左手还是右手。',
            'phrase': '我们要去洗手准备吃点心了，你想先伸左手还是右手？',
            'guidance': '《0—3岁婴幼儿发展与回应式课程设计：在关系中学习》 · 第13章 表13.1 回应式换尿布和如厕常规',
            'response': '停下脚步蹲下来预告，并让他自己决定走去哪一个水龙头。',
            'reaction': '点点头指了指蓝色水龙头，主动走过去先伸出左手。',
            'followup': '记录一周内“提前预告+给小选择”在如厕清洁中的配合度。',
            'domains': ['生活', '社会情感'],
            'teacher_intent': '非抗拒清洁本身，而是需要提前预告与小选择权。',
            'wants_sync': True,
            'entry': {'status': 'synced', 'revision': 1, 'uncertain_revision': None, 'allow_retry': False, 'error': ''},
            'remote': True,
        },
    ]

    remote_care_rows = []
    for index, spec in enumerate(care_specs):
        row = db.get(care.CareRecord, spec['id'])
        if reset or not row or row.deleted_at:
            if not row:
                row = care.CareRecord(
                    id=spec['id'],
                    request_key=f'rehearsal-{spec["id"]}',
                    class_id=DEMO_CLASS_ID,
                    teacher_id=DEMO_TEACHER_ID,
                )
                db.add(row)
            row.deleted_at = None
            row.day = spec['day']
            row.scene = spec['scene']
            row.age = spec['age']
            row.question = spec['question']
            row.signals = spec['signals']
            row.guidance = spec['guidance']
            row.response = spec['response']
            row.reaction = spec['reaction']
            row.followup = spec['followup']
            row.wants_sync = spec['wants_sync']
            row.version = 1
            row.created_at = now() - timedelta(minutes=index * 5)

            detail = db.get(care.CareDetail, spec['id'])
            if not detail:
                detail = care.CareDetail(record_id=spec['id'])
                db.add(detail)
            detail.child_id = spec['child'].id
            detail.interpretation = spec['interpretation']
            detail.action = spec['action']
            detail.phrase = spec['phrase']
            detail.sources = {
                'domains': spec['domains'],
                'teacher_intent': spec['teacher_intent'],
                'reference': spec['guidance'],
            }
            db.flush()

            existing_entry = db.get(table_sync.SyncEntry, ('care', spec['id']))
            if spec['entry'] is None:
                if existing_entry:
                    db.delete(existing_entry)
            else:
                if not existing_entry:
                    existing_entry = table_sync.SyncEntry(
                        kind='care', identifier=spec['id'], class_id=DEMO_CLASS_ID, scope_owner=None
                    )
                    db.add(existing_entry)
                existing_entry.status = spec['entry']['status']
                existing_entry.revision = spec['entry']['revision']
                existing_entry.withdrawn = False
                existing_entry.uncertain_revision = spec['entry']['uncertain_revision']
                existing_entry.allow_retry = spec['entry']['allow_retry']
                existing_entry.error = spec['entry']['error']
                existing_entry.updated_at = now() - timedelta(minutes=index * 4)
            db.flush()

        if spec['remote']:
            entry = db.get(table_sync.SyncEntry, ('care', spec['id']))
            if entry:
                cells = table_sync.payload(db, entry)
                remote_care_rows.append({'recordId': f'sim-care-{index + 1}', 'cells': cells})

    # 2. Seed 4 historical observation states: 已同步, 远端已写但本地待核实, 待同步, 仅本地未入队
    obs_rows = _ensure_fallback_observations(db, children)
    obs_specs = [
        ('synced', 1, None, False, '', True),
        (
            'unknown',
            1,
            1,
            False,
            '写入回执中断，钉钉表可能已写入第 1 版，请先点「回读核对钉钉」按业务编号和版本核实',
            True,
        ),
        ('pending', 1, None, False, '', False),
        (None, None, None, False, '', False),
    ]
    remote_obs_rows = []
    if reset:
        # Remove extra demo observation/care sync entries so reset always restores a clean 4-state baseline.
        keep_care = {DEMO_CARE_IDS[1], DEMO_CARE_IDS[2], DEMO_CARE_IDS[3]}
        keep_obs = {obs_rows[0].id, obs_rows[1].id, obs_rows[2].id}
        for entry in db.query(table_sync.SyncEntry).filter_by(class_id=DEMO_CLASS_ID).all():
            if entry.kind == 'care' and entry.identifier not in keep_care:
                db.delete(entry)
            elif entry.kind == 'observation' and entry.identifier not in keep_obs:
                db.delete(entry)
        db.flush()

    for index, (obs, (status, rev, uncertain, retry, err, has_remote)) in enumerate(zip(obs_rows, obs_specs)):
        existing_entry = db.get(table_sync.SyncEntry, ('observation', obs.id))
        if reset or (not existing_entry and status is not None):
            if status is None:
                if existing_entry:
                    db.delete(existing_entry)
            else:
                if not existing_entry:
                    existing_entry = table_sync.SyncEntry(
                        kind='observation', identifier=obs.id, class_id=DEMO_CLASS_ID, scope_owner=None
                    )
                    db.add(existing_entry)
                existing_entry.status = status
                existing_entry.revision = rev
                existing_entry.withdrawn = False
                existing_entry.uncertain_revision = uncertain
                existing_entry.allow_retry = retry
                existing_entry.error = err
                existing_entry.updated_at = now() - timedelta(minutes=index * 3)
            db.flush()
        if has_remote:
            entry = db.get(table_sync.SyncEntry, ('observation', obs.id))
            if entry:
                cells = table_sync.payload(db, entry)
                remote_obs_rows.append({'recordId': f'sim-obs-{index + 1}', 'cells': cells})

    db.commit()

    with _locked_state() as (state, path):
        if reset or (not state['tables']['care'] and not state['tables']['observation']):
            state['enabled'] = True
            state['tables']['care'] = remote_care_rows
            state['tables']['observation'] = remote_obs_rows
            state['tables']['action'] = []
            _write_state_unlocked(path, state)
        return state


def ensure_seeded(db) -> dict:
    if not allowed(DEMO_CLASS_ID):
        return default_state(enabled=False)
    path = state_path()
    if path.is_file():
        existing = _read_state_unlocked(path)
        if existing.get('enabled'):
            return existing
        return existing
    if settings().demo_sync_rehearsal:
        return seed_rehearsal(db, reset=False)
    return default_state(enabled=False)


def disable() -> dict:
    if not allowed(DEMO_CLASS_ID):
        return default_state(enabled=False)
    with _locked_state() as (state, path):
        state['enabled'] = False
        _write_state_unlocked(path, state)
        return state


def set_outcome(outcome: str) -> dict:
    if not allowed(DEMO_CLASS_ID):
        return default_state(enabled=False)
    if outcome not in VALID_OUTCOMES:
        raise ValueError('不支持的模拟回执情景')
    with _locked_state() as (state, path):
        state['next_outcome'] = outcome
        _write_state_unlocked(path, state)
        return state


def public_state(class_id: str | None) -> dict | None:
    if not allowed(class_id):
        return None
    state = read_state(class_id)
    active = is_active(class_id)
    remote_tables = {}
    for kind in ('care', 'observation', 'action'):
        rows = state['tables'].get(kind, []) if active else []
        remote_tables[kind] = [
            {
                'record_id': row.get('recordId', ''),
                'key': (row.get('cells') or {}).get('key', ''),
                'revision': (row.get('cells') or {}).get('revision', ''),
                'state': (row.get('cells') or {}).get('state', ''),
                'title': (row.get('cells') or {}).get('title') or (row.get('cells') or {}).get('scene', ''),
                'day': (row.get('cells') or {}).get('day', ''),
                'child': (row.get('cells') or {}).get('child', ''),
            }
            for row in rows
        ]
    return {
        'available': True,
        'active': active,
        'next_outcome': state.get('next_outcome', 'success'),
        'outcome_labels': OUTCOME_LABELS,
        'remote_tables': remote_tables,
    }


def _extract_arg(args: list[str], flag: str, default: str = '') -> str:
    if flag in args:
        idx = args.index(flag)
        if idx + 1 < len(args):
            return args[idx + 1]
    return default


def run_simulated_dws(admin_id: str, args: list[str], *, profile: str = '', timeout: int = 30, outcome: str = 'success') -> dict:
    """In-sandbox DWS simulator obeying the exact table_sync.py CLI contract."""
    if not allowed(DEMO_CLASS_ID):
        raise BridgeError('模拟回执仅允许在体验班使用')

    # 1. Drive permission verification (verify_class_scope)
    if args[:3] == ['drive', 'permission', 'get-setting']:
        visibility = 'ORGANIZATION' if outcome == 'scope_failed' else 'PRIVATE'
        return {'success': True, 'shareScope': {'visibility': visibility}}
    if args[:3] == ['drive', 'permission', 'list']:
        return {
            'success': True,
            'permissions': [{'type': 'USER', 'id': DEMO_STAFF_ID, 'outer': False}],
            'hasMore': False,
        }

    # 2. Field schema verification (verify_fields)
    if args[:3] == ['aitable', 'field', 'get']:
        table_id = _extract_arg(args, '--table-id')
        kind = TABLE_KIND_BY_ID.get(table_id)
        if not kind:
            raise BridgeError('模拟目标表不存在')
        if kind == 'care':
            names = list(care.SYNC_FIELDS + care.SYNC_EXTENSIONS)
        else:
            from . import table_sync

            names = list(table_sync.FIELDS[kind])
        fields = []
        for idx, field in enumerate(names):
            ftype = 'attachment' if (kind == 'care' and field == 'attachments') else 'text'
            if outcome == 'field_failed' and idx == 0:
                ftype = 'number'
            fields.append({'fieldId': field, 'type': ftype})
        return {'success': True, 'data': {'fields': fields}}

    # 3. Query by business key (query_row)
    if args[:2] == ['aitable', '+record-query']:
        if outcome == 'readback_timeout':
            raise BridgeError('模拟回读超时：暂未取得钉钉回读结果')
        table_id = _extract_arg(args, '--table-id')
        kind = TABLE_KIND_BY_ID.get(table_id)
        if not kind:
            raise BridgeError('模拟目标表不存在')
        raw_filters = _extract_arg(args, '--filters')
        filt = json.loads(raw_filters) if raw_filters else {}
        operands = filt.get('operands') or []
        key_field, key_value = 'key', ''
        if operands and isinstance(operands[0], dict):
            pair = operands[0].get('operands') or []
            if len(pair) == 2:
                key_field, key_value = pair[0], pair[1]
        with _locked_state() as (state, path):
            rows = state['tables'].setdefault(kind, [])
            matches = [row for row in rows if (row.get('cells') or {}).get(key_field) == key_value]
            if outcome == 'duplicate_key' and key_value:
                if len(matches) == 0:
                    sample = {'recordId': f'sim-dup-{kind}-1', 'cells': {key_field: key_value, 'revision': '1', 'state': '已确认'}}
                    sample2 = {'recordId': f'sim-dup-{kind}-2', 'cells': {key_field: key_value, 'revision': '1', 'state': '已确认'}}
                    rows.extend([sample, sample2])
                    _write_state_unlocked(path, state)
                    matches = [sample, sample2]
                elif len(matches) == 1:
                    dup = {'recordId': f'sim-dup-{kind}-{state["seq"]}', 'cells': dict(matches[0]['cells'])}
                    state['seq'] += 1
                    rows.append(dup)
                    _write_state_unlocked(path, state)
                    matches = [matches[0], dup]
        return {'success': True, 'data': {'records': matches, 'hasMore': False}}

    # 4. Upsert by key (+record-upsert-by-key)
    if args[:2] == ['aitable', '+record-upsert-by-key']:
        table_id = _extract_arg(args, '--table-id')
        kind = TABLE_KIND_BY_ID.get(table_id)
        if not kind:
            raise BridgeError('模拟目标表不存在')
        key_field = _extract_arg(args, '--key-field-id', 'key')
        key_value = _extract_arg(args, '--key-value')
        cells = json.loads(_extract_arg(args, '--cells', '{}'))

        if outcome == 'unknown_unwritten':
            raise BridgeError('模拟写入中断：请求未确认是否到达钉钉')

        with _locked_state() as (state, path):
            rows = state['tables'].setdefault(kind, [])
            found = [row for row in rows if (row.get('cells') or {}).get(key_field) == key_value]
            if found:
                found[0]['cells'].update(cells)
            else:
                state['seq'] += 1
                rows.append({'recordId': f'sim-{kind}-{state["seq"]}', 'cells': cells})
            _write_state_unlocked(path, state)

        if outcome == 'unknown_written':
            raise BridgeError('模拟回执丢失：远端钉钉表已写入，但本地未收到确认回执')
        return {'success': True}

    # 5. Simulated attachments (care)
    if args[:2] in (['aitable', '+attachment-put'], ['aitable', '+attachment-remove']):
        table_id = _extract_arg(args, '--table-id')
        kind = TABLE_KIND_BY_ID.get(table_id)
        record_id = _extract_arg(args, '--record-id')
        field_id = _extract_arg(args, '--field-id', 'attachments')
        with _locked_state() as (state, path):
            rows = state['tables'].setdefault(kind or 'care', [])
            target_row = next((row for row in rows if row.get('recordId') == record_id), None)
            if target_row is None:
                raise BridgeError('模拟附件目标行不存在')
            if args[1] == '+attachment-remove':
                target_row['cells'][field_id] = []
            else:
                first_file = _extract_arg(args, '--file')
                extra = _extract_arg(args, '--additional-files')
                all_files = [p for p in ([first_file] + (extra.split(',') if extra else [])) if p]
                target_row['cells'][field_id] = [{'fileName': Path(p).name} for p in all_files]
            _write_state_unlocked(path, state)
        return {'success': True}

    raise BridgeError(f'体验班模拟回执不支持命令：{" ".join(args[:3])}')
