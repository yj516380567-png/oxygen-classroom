#!/bin/zsh
set -euo pipefail
cd "$(dirname "$0")"
export PATH="$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
if [[ -x .venv/bin/python ]]; then
  MIYA_PYTHON="$PWD/.venv/bin/python"
elif [[ -x /Users/jianyu/Documents/Codex/2026-11-10/ai-2/work/.venv/bin/python ]]; then
  MIYA_PYTHON=/Users/jianyu/Documents/Codex/2026-11-10/ai-2/work/.venv/bin/python
else
  uv venv --python 3.12 .venv
  MIYA_PYTHON="$PWD/.venv/bin/python"
  uv pip install --python "$MIYA_PYTHON" -r backend/requirements.lock
fi
if [[ ! -f .env ]]; then cp .env.example .env; chmod 600 .env; fi
if [[ ! -f frontend/dist/index.html ]]; then
 for MIYA_NODE_BIN in "$HOME"/.nvm/versions/node/*/bin(N/om); do
  if [[ -x "$MIYA_NODE_BIN/npm" ]]; then export PATH="$MIYA_NODE_BIN:$PATH"; break; fi
 done
 npm --prefix frontend ci
 npm --prefix frontend run build
fi
"$MIYA_PYTHON" tools/office_services.py start "$@"
if [[ ${1:-} == --formal ]]; then
  open http://127.0.0.1:8013
else
  open http://127.0.0.1:8012
fi
print '米芽班办公室已打开，可以关闭此窗口。'
