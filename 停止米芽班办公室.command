#!/bin/zsh
cd "$(dirname "$0")"
if [[ -x .venv/bin/python ]]; then
 .venv/bin/python tools/office_services.py stop "$@"
else
 /Users/jianyu/Documents/Codex/2026-11-10/ai-2/work/.venv/bin/python tools/office_services.py stop "$@"
fi
