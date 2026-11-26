"""One-time local connection; copies auth only, never the user's tools or history."""
import os
from pathlib import Path
import shutil
import sys
ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'backend'))
os.chdir(ROOT)
from app.config import settings
from app.codex_engine import RPC, availability
source = Path(os.environ.get('CODEX_HOME', str(Path.home() / '.codex'))) / 'auth.json'
target = settings().codex_home.resolve() / 'auth.json'
target.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
if not source.is_file():
    raise SystemExit('请先登录本机 Codex，再运行接入工具。')
shutil.copyfile(source, target); target.chmod(0o600)
rpc = RPC()
try:
    models = rpc.request('model/list', {})['data']
    print('Codex 账号已连接；可用模型：' + '、'.join(m['model'] for m in models))
finally:
    rpc.close()
