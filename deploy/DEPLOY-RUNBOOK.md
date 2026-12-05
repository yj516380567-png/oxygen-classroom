# 正式上线_RUNBOOK（按此执行，预计总耗时 2-4 周，瓶颈在备案）

前置：本机演练已全部通过（见 REHEARSAL-REPORT.md），部署产物可直接平移。

## 第 0 步：今天就要做（人工，约 1 小时）

| # | 事项 | 哪里做 | 耗时 |
|---|---|---|---|
| 1 | 注册云账号并完成幼儿园主体实名认证 | 阿里云或腾讯云（二选一，域名+服务器+存储+备案都在同一家最省事） | 30 分钟 |
| 2 | 购买 ECS：4C8G / 100G SSD / Ubuntu 24.04 / 固定公网 IP，安全组放行 22/80/443 | 同上控制台 | 15 分钟 |
| 3 | 注册域名（.cn/.com.cn/.com 均可，主体与服务器一致） | 同上 | 10 分钟 |
| 4 | **提交 ICP 备案**（需办学许可证/法人信息；小程序式填表+核验） | 云厂商备案控制台 | 30 分钟填表，审核 2-4 周 |
| 5 | 开通 OSS/COS 私有桶：服务端加密 AES256、阻止公开访问、版本化开启 | 同上 | 15 分钟 |
| 6 | 钉钉开放平台（现在就能做的两项，不依赖域名）：①权限管理申请「通讯录成员信息读权限」②应用可见范围设为米芽班 4 位教师 | open.dingtalk.com → 智能罗盘 | 15 分钟 |

> 备案期间可并行推进第 1-2 节的所有准备工作；备案通过 = 域名可解析，剩余工作 1 天内完成。

## 第 1 步：备案审核期间准备（可委托执行方/我来做）

1. **服务器初始化**：服务器一开通就跑（无需等域名）：
   ```sh
   # 在本机执行，首次会提示输入服务器 IP 与登录用户
   bash deploy/push-to-server.sh <服务器IP> <用户名>
   # 然后登录服务器执行初始化（装 Docker、建目录）
   ssh <用户名>@<服务器IP> 'sudo bash /opt/smart-compass/deploy/server-setup.sh'
   ```
2. **服务器 .env 准备**：在服务器 `/opt/smart-compass/.env` 按 `.env.example` 填写（密钥只在服务器生成，不回传）：
   ```sh
   ssh <用户名>@<服务器IP>
   cd /opt/smart-compass && cp .env.example .env && chmod 600 .env
   # 必填项：
   #  SESSION_SECRET=$(openssl rand -base64 48)
   #  POSTGRES_PASSWORD=$(openssl rand -base64 24 | tr -d '=+/')
   #  PUBLIC_BASE_URL=https://<正式域名>  ALLOWED_ORIGINS=https://<正式域名>  COOKIE_SECURE=true
   #  STORAGE_BACKEND=s3 + OSS/COS 的桶与密钥（S3_ENDPOINT_URL 按云厂商文档填）
   #  DINGTALK_APP_SECRET / DINGTALK_AGENT_ID（开放平台控制台复制，取值不外传）
   #  MOONSHOT_API_KEY（Kimi，沿用现有值）
   #  DOC_CONVERTER=/usr/bin/soffice  PDF_RENDERER=pdftoppm
   ```
3. **Linux 版 dws 组件**（决定家园日志发送能否上线）：确认获取渠道与许可；拿到后放 `/opt/smart-compass/bin/dws`（chmod 755），compose 已预留挂载方式（见 server-setup.sh 注释）。
4. **米芽资料上服务器**：把 `/Users/jianyu/WorkBuddy/2026-11-04-22-41-26/.miya-classroom` 同步到服务器 `/opt/smart-compass/migration/.miya-classroom`（chmod 700），并在 compose 中把演练覆盖文件里的只读挂载路径改为该路径。

## 第 2 步：备案通过后（半天内完成）

```sh
# 1) DNS：域名 A 记录指向服务器公网 IP（云控制台操作）
# 2) 证书：控制台申请免费 DV 证书并下载，或服务器上 certbot 自动签
ssh <用户名>@<服务器IP>
sudo mkdir -p /etc/ssl/compass && sudo cp fullchain.pem privkey.pem /etc/ssl/compass/
# 3) 启动（首次会构建镜像，约 10-20 分钟）
cd /opt/smart-compass
sudo docker compose --env-file .env -f deploy/compose.yaml up -d --build
# 4) Nginx：按 deploy/nginx.conf.example 配置（server_name 换成正式域名，补 80→443 跳转）
sudo nginx -t && sudo systemctl reload nginx
curl -s https://<正式域名>/api/health
# 5) 迁移：临时演练 → pg_dump 备份 → import_miya.py → 校验清单 → 幂等复跑（同演练流程）
```

## 第 3 步：钉钉配置与发布（1-2 小时，需园方确认点）

1. 控制台：H5 手机/电脑主页填 `https://<正式域名>`；安全设置填可信域名与服务器出口 IP。
2. CLI 配置（执行前先备份控制台现值，先 `--dry-run`）：
   `dws dev app webapp config`（两端主页）+ `dws dev app security config`（免登地址/IP 白名单）。
3. **发布前**：把实际网址 + 可见教师名单交园方书面确认。
4. 发布版本 → 现场 3 位教师扫码完成独立授权 → 家长名册核验（应 32/32）。
5. **发布后验收**：手机钉钉、电脑钉钉各走「工作台→智能罗盘→免登→采集→家园日志逐人审核→发送→回执」全程；非白名单账号应被拒。
6. 收尾：每日 pg_dump cron + 证书续期提醒 + 探活监控。

## 快速路径对照

- 已有**备案过**的域名可用 → 跳过第 0 步第 3/4 项，**1-2 天可上线**。
- 无备案域名 → 总周期 2-4 周（备案主导），其余全部并行完成。


## 家长成长书与语音漫游

- 在校方 HTTPS 部署中给家长开放钉钉应用入口 `/family`，并设置 `FAMILY_BOOKS_ENABLED=true`。使用当前学校的钉钉应用凭证，确认家长端可用免登授权码换取本组织用户 ID。教师在「今日班况」完成家长身份核验后，系统才会保存供阅读入口使用的账号映射。先使用授权测试账号交叉验证家庭权限，再正式开放。
- 合成资料试音时在服务器配置 `PARENT_TOUR_REALTIME_ENABLED=true` 和 `DOUBAO_REALTIME_API_KEY`。默认普通话音色可通过 `DOUBAO_REALTIME_VOICE` 调整。保持 `FAMILY_REALTIME_ENABLED=false`，直到校方确认可以将成人麦克风音频交给该语音服务。家长端启用后，通过页面的开始按钮采集音频。服务端配置和测试凭证保留在运行环境。
- 成长书由后台进程领取生成请求。开启模型并确认后台健康后，使用测试幼儿完成生成、预览、发布和撤回。旧版学习故事及月度手册沿用各自的工作流。
