"""Initialize the workbench's credentials and verify an actual model reply."""
import argparse
import os
from pathlib import Path
import shutil
import sys
ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'backend'))
os.chdir(ROOT)
from app.config import settings
from app.codex_engine import CodexUnavailable, chat


def main():
    parser = argparse.ArgumentParser(description='核验氧气教室的模型账号及实际生成能力')
    parser.add_argument('--probe', action='store_true', help='仅用工作台已有授权测试')
    options = parser.parse_args()
    target = settings().codex_home.resolve() / 'auth.json'
    if not target.exists() and not options.probe:
        source = Path(os.environ.get('CODEX_HOME', str(Path.home() / '.codex'))) / 'auth.json'
        if not source.is_file():
            raise SystemExit('请先登录本机 Codex，再运行接入工具。')
        target.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
        try:
            fd = os.open(target, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        except FileExistsError:
            pass
        else:
            try:
                with os.fdopen(fd, 'wb') as credentials, source.open('rb') as local:
                    shutil.copyfileobj(local, credentials)
            except OSError:
                target.unlink(missing_ok=True)
                raise
    try:
        result = chat([{'role': 'user', 'content': '这是一条连通性测试。只返回 {"ready": true}。'}],
                      schema={'type': 'object', 'properties': {'ready': {'type': 'boolean'}},
                              'required': ['ready'], 'additionalProperties': False},
                      effort='low')
    except CodexUnavailable as error:
        raise SystemExit(f'实际生成未通过。{error}') from None
    if result.get('ready') is not True:
        raise SystemExit('模型已回应，连通性测试未通过')
    print(f'实际生成已通过。模型 {result["_provider"]["model"]}')


if __name__ == '__main__':
    main()
