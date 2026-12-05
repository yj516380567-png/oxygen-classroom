"""Separate loopback services for the demo and the real Miya classroom."""
import json
import os
from pathlib import Path
import signal
import socket
import sqlite3
import sys
import tempfile
import time
import urllib.request
from contextlib import closing

ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/'backend'))
import local_services as services
formal = '--formal' in sys.argv[1:]
if formal:
    sys.argv.remove('--formal')
port = 8013 if formal else 8012
services.HEALTH_URL=f'http://127.0.0.1:{port}/api/health'
original_arguments=services.service_arguments
original_directory=services.service_directory
original_start=services.start_services

def directory(project):
    return project/'.runtime/services-formal' if formal and project == ROOT else original_directory(project)

def formal_config():
    from dotenv import dotenv_values
    values = dotenv_values(ROOT/'.runtime/formal.env', interpolate=False)
    required = ('DATABASE_URL', 'STORAGE_PATH', 'DWS_STATE_PATH', 'SESSION_SECRET')
    if not all(values.get(key) for key in required):
        raise RuntimeError('缺少正式班级的数据目录与本机会话配置')
    keys = (*required, 'AITABLE_SYNC_ENABLED', 'AITABLE_CLASS_ID', 'AITABLE_BASE_ID', 'AITABLE_TEACHER_ID', 'AITABLE_TABLES', 'ORIGINAL_MEDIA_CLASS_ID',
            'CARE_AITABLE_ENABLED', 'CARE_AITABLE_CLASS_ID', 'CARE_AITABLE_BASE_ID',
            'CARE_AITABLE_TEACHER_ID', 'CARE_AITABLE_TABLE', 'CARE_AITABLE_BINDINGS',
            'FACE_MATCHING_ENABLED', 'FACE_TEMPLATE_KEY', 'FACE_MODEL_SHA256',
            'FACE_MATCH_THRESHOLD', 'FACE_MIN_MARGIN', 'VISION_MODELS_PATH',
            'AI_MODE', 'TEXT_PROVIDER', 'VISION_PROVIDER', 'CODEX_HOME', 'CODEX_BINARY',
            'CODEX_PERSIST_THREADS', 'CODEX_MODEL',
            'PARENT_TOUR_VOICE_PATH', 'PARENT_TOUR_REALTIME_ENABLED', 'FAMILY_REALTIME_ENABLED',
            'DOUBAO_REALTIME_API_KEY', 'DOUBAO_REALTIME_VOICE', 'FAMILY_BOOKS_ENABLED',
            'DINGTALK_CLASS_DEPARTMENTS', 'DINGTALK_SYNC_BINDINGS_PATH',
            'DINGTALK_CORP_ID', 'DINGTALK_APP_KEY', 'DINGTALK_APP_SECRET', 'DINGTALK_AGENT_ID')
    return {key:values[key] for key in keys if values.get(key) is not None}

def overrides():
    if not formal:
        return {
            'ORIGINAL_MEDIA_CLASS_ID': 'demo-class',
            'DEMO_SYNC_REHEARSAL': os.environ.get('DEMO_SYNC_REHEARSAL', 'true'),
        }
    config = formal_config()
    return {'AITABLE_SYNC_ENABLED':'false', **config, 'APP_MODE':'local', 'OFFICE_SAMPLE':'false',
            'PUBLIC_BASE_URL':f'http://127.0.0.1:{port}', 'ALLOWED_ORIGINS':f'http://127.0.0.1:{port}',
            'SESSION_COOKIE_NAME':'miya_formal_session'}

def start(project=ROOT):
    if formal:
        # The old 8000 launcher and the new formal launcher share the historical database.
        with socket.socket() as check:
            check.settimeout(.5)
            legacy_running = check.connect_ex(('127.0.0.1', 8000)) == 0
        config = formal_config()
        legacy_path = config['DATABASE_URL'].removeprefix('sqlite:///')
        db = Path(legacy_path).resolve()
        legacy_project = db.parents[2] / 'outputs/smart-compass'
        if legacy_running or any(services.service_state(kind,legacy_project)['running'] for kind in ('api','worker')):
            raise RuntimeError('请先停止旧的8000正式班服务，再启动本入口')
        if not db.is_file() or not Path(config['STORAGE_PATH']).is_dir():
            raise RuntimeError('原正式班数据库或私有媒体目录不可用')
        backup = project/'.runtime/miya-before-office-3d.db'
        with services.service_lock(project):
            if not backup.exists():
                descriptor, temporary_path = tempfile.mkstemp(prefix='miya-backup-', dir=backup.parent)
                os.close(descriptor)
                temporary = Path(temporary_path)
                try:
                    with closing(sqlite3.connect(db.as_uri()+'?mode=ro', uri=True)) as source, closing(sqlite3.connect(temporary)) as destination:
                        source.backup(destination)
                    temporary.replace(backup)
                finally:
                    temporary.unlink(missing_ok=True)
    return original_start(project)

def arguments(kind,python,project):
    values=original_arguments(kind,python,project)
    if kind=='api':values[values.index('--port')+1]=str(port)
    return values

def health():
    try:
        opener=urllib.request.build_opener(urllib.request.ProxyHandler({}))
        with opener.open(services.HEALTH_URL,timeout=2) as response:
            return json.load(response).get('service')=='smart-compass'
    except (OSError,ValueError):return False
services.service_arguments=arguments
services.api_healthy=health
services.service_directory=directory
services.service_overrides=overrides
services.start_services=start

def stop(project=ROOT):
    # Detached services own their process group. Stop their Codex subprocesses too.
    with services.service_lock(project):
        for kind in ('worker','api'):
            pid=services.service_state(kind,project)['pid']
            if pid:
                try:
                    group=os.getpgid(pid)
                    if group!=pid:raise RuntimeError('服务身份与独立进程组不一致，请管理员检查')
                    os.killpg(group,signal.SIGTERM)
                    deadline=time.monotonic()+5
                    while services.service_state(kind,project)['running'] and time.monotonic()<deadline:
                        time.sleep(.1)
                    if services.service_state(kind,project)['running']:
                        os.killpg(group,signal.SIGKILL)
                except ProcessLookupError:pass
            (directory(project)/f'{kind}.json').unlink(missing_ok=True)
    return services.status(project)
services.stop_services=stop
if __name__=='__main__':
    try:
        services.main()
    except (OSError, RuntimeError, sqlite3.Error) as error:
        raise SystemExit(str(error)) from None
