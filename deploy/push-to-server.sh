#!/usr/bin/env bash
# 把项目上架到服务器（在本机执行）。
# 用法: bash deploy/push-to-server.sh <服务器IP> <SSH用户名> [服务器目标目录，默认 /opt/smart-compass]
# 说明: 不上传任何 .env / 密钥 / 证书；服务器密钥由管理员在服务器现场生成。
set -euo pipefail

HOST="${1:?用法: bash deploy/push-to-server.sh <服务器IP> <用户名> [目标目录]}"
USER="${2:?缺少 SSH 用户名}"
DEST="${3:-/opt/smart-compass}"
PROJECT="$(cd "$(dirname "$0")/.." && pwd)"

echo "==> 同步代码到 ${USER}@${HOST}:${DEST}（不含密钥/证书/运行时数据）"
ssh "${USER}@${HOST}" "sudo mkdir -p '${DEST}' && sudo chown \$(id -u):$(id -g) '${DEST}' 2>/dev/null || sudo chown ${USER} '${DEST}'"

rsync -a --delete \
  --exclude '.env' \
  --exclude '.env.rehearsal' \
  --exclude '.env.*' \
  --exclude 'deploy/certs/' \
  --exclude '.runtime/' \
  --exclude '.git/' \
  --exclude '__pycache__/' \
  --exclude '.pytest_cache/' \
  --exclude 'node_modules/' \
  --exclude 'frontend/dist/' \
  --exclude '*.db' \
  --exclude '.ruff_cache/' \
  "${PROJECT}/" "${USER}@${HOST}:${DEST}/"

echo "==> 完成。下一步："
echo "    ssh ${USER}@${HOST}"
echo "    sudo bash ${DEST}/deploy/server-setup.sh   # 安装 Docker 并初始化"
