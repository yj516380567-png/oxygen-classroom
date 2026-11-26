#!/usr/bin/env bash
# 服务器初始化（在服务器上以 root/sudo 执行一次）。
# 用法: sudo bash /opt/smart-compass/deploy/server-setup.sh
# 内容: 安装 Docker + compose 插件、创建运行目录与备份目录、可选每日备份 cron。
set -euo pipefail

DEST="$(cd "$(dirname "$0")/.." && pwd)"

echo "==> 安装 Docker（含 compose 插件）"
if ! command -v docker >/dev/null 2>&1; then
  curl -fsSL https://get.docker.com | sh
fi
docker version --format 'docker={{.Server.Version}}'
docker compose version || { mkdir -p /usr/local/lib/docker/cli-plugins; curl -fL -o /usr/local/lib/docker/cli-plugins/docker-compose https://github.com/docker/compose/releases/download/v2.32.4/docker-compose-linux-x86_64 && chmod +x /usr/local/lib/docker/cli-plugins/docker-compose; }

echo "==> 配置 Docker 镜像加速（国内网络）"
mkdir -p /etc/docker
cat > /etc/docker/daemon.json <<'EOF'
{ "registry-mirrors": ["https://docker.m.daocloud.io", "https://docker.1ms.run"] }
EOF
systemctl restart docker

echo "==> 创建目录"
install -d -m 700 /opt/smart-compass/migration /backup/compass /opt/smart-compass/bin

echo "==> （可选，强烈建议）每日数据库备份 cron：每天 02:30"
cat > /usr/local/bin/compass-backup.sh <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
cd /opt/smart-compass
docker compose --env-file .env -f deploy/compose.yaml exec -T db pg_dump -U compass compass | gzip > "/backup/compass/compass-$(date +%F).sql.gz"
find /backup/compass -name 'compass-*.sql.gz' -mtime +30 -delete
EOF
chmod 700 /usr/local/bin/compass-backup.sh
(crontab -l 2>/dev/null | grep -v compass-backup ; echo "30 2 * * * /usr/local/bin/compass-backup.sh") | crontab -

echo "==> dws 钉钉连接组件（家园日志发送依赖）"
echo "    如已获得 Linux 构建件，放置到 /opt/smart-compass/bin/dws (chmod 755)，"
echo "    并在 deploy/compose.yaml 的 api 与 worker 服务 volumes 中各加一行:"
echo "      - /opt/smart-compass/bin/dws:/usr/local/bin/dws:ro"
echo "    环境变量 DWS_BINARY=/usr/local/bin/dws DWS_STATE_PATH=/app/.runtime/dingtalk"

echo "==> 完成。接下来按 deploy/DEPLOY-RUNBOOK.md 第 1 步第 2 项配置 .env（密钥只在服务器生成）。"
