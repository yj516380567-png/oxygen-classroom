# 氧气教室 · Antigravity 项目交接

**更新于 2026 年 12 月 1 日。** 项目显示名是「氧气教室」，米芽班是当前正式班级。macOS 上的仓库目录沿用旧名 `/Users/jianyu/Documents/ChatGPT/米芽班工作台`。在 Antigravity 中打开这个目录即可接续。旧交接文档中的品牌名、功能进度和测试数量以当前代码与本文为准。

## 可发给 Antigravity 的第一条消息

> 请先完整阅读 `docs/ANTIGRAVITY_HANDOFF.md`，查看当前 `git status`，在同一目录接续氧气教室。保留现有未提交文件。先用合成数据梳理「老师点了什么、记录保存到哪里、钉钉是否回读成功」这一段，优先让照护记录和历史观察的同步状态更清楚。联调走隔离体验班，真实数据库、媒体、钉钉表和收件人只做读取核对。

## 当前代码与运行环境

- 当前分支 `main`，最近一次提交 `286ee28`。本地分支领先 `origin/main` 四个提交。成长书配图、托班知识索引、幼儿相册、实时语音与 3D 场景等后续实现含未提交改动和新文件。打开项目时直接用当前目录，先看 `git status --short --branch` 和 `git diff`。避免通过重新克隆、重置或清理工作目录来接续。
- 后端 FastAPI + SQLAlchemy，前端 React + TypeScript + Vite + Three.js。任务由独立 worker 执行。`tools/office_services.py` 管理本机服务。正式入口为 `http://127.0.0.1:8013/`，体验班为 `http://127.0.0.1:8012/`，Vite 开发端口 `5173` 代理体验班。
- 上次成长书配图发布前，后端 **195 项测试通过**、前端构建通过。已用合成素材验证 OpenAI 生图适配器。正式 8013 当时已重启并通过健康检查。发布前后只读对账确认 61 张已有表及 267 份原有媒体一致，仅新增空的人脸参考授权表。本次交接检查时 8013 的 API 与 worker 仍正常。

## 已有功能和代码入口

| 功能 | 从哪里读代码 |
| --- | --- |
| 对话校正、教师复盘、提示词审批、钉钉私聊提醒 | `backend/app/skill_evolution.py`、`backend/app/skills_center.py`、`frontend/src/SkillEvolution.tsx`。提示词经教师采纳后生效，历史修订可追溯。 |
| 今日班况、原话校对、家园日志 | `backend/app/daily_routes.py`、`backend/app/daily_delivery.py`、`frontend/src/daily.tsx`。班况保存在本地，家园日志由教师核对后在钉钉单聊发送。 |
| 回应性照护、STAR、循证卡、知识索引 | `backend/app/care.py`、`backend/app/care_knowledge.py`、`backend/app/child_memory.py`、`frontend/src/ResponsiveCare.tsx`、`frontend/src/CareEvidenceCards.tsx`。知识库审核正文按段建索引，授权历史按幼儿编号读取。 |
| 钉钉同步与本地 Agent 收件 | `backend/app/table_sync.py`、`backend/app/dingtalk_sync_setup.py`、`backend/app/care_agent.py`、`frontend/src/WorkspaceData.tsx`、`frontend/src/CareAgentInbox.tsx`。另见 [托班知识与本地 Agent 接入](CARE_WIKI_AGENT.md)。 |
| 绘本成长书、家长阅读与语音漫游 | `backend/app/growth_books.py`、`backend/app/growth_illustrations.py`、`backend/app/family_books.py`、`backend/app/tour_conversation.py`、`frontend/src/GrowthBookWorkspace.tsx`、`frontend/src/ChildPocketWorld.tsx`。书中优先用该故事的原始照片和视频截帧，缺图可按已授权的人脸参考生成。正式环境的家长阅读入口仍关闭。 |
| 幼儿相册及 3D 教室 | `backend/app/child_album.py`、`frontend/src/ChildAlbums.tsx`、`frontend/src/officeWorld3d.ts`。同一视频中的同人截帧做代表图归类。3D 吊扇使用 `frontend/public/models/prop-ceiling-fan.glb`。 |

## 钉钉现状与可继续完善的切入点

最近一次只读对账的计数如下。开始开发时以新的读回为准。

| 入口 | 对账时的状态 |
| --- | --- |
| 米芽班回应性照护记录表 | 钉钉 0 条，正式库 7 条保存为仅本地。界面可编辑单条，勾选「同步到本班钉钉表」后保存。同名表单视图存在，分享关闭。 |
| 米芽班观察档案 | 钉钉 2 条，均与本地编号、版本匹配，其中 1 条工作台显示「待核实」。另有 27 条已归档观察还没入队。管理员可在「数据管理 → 钉钉同步」补同步或重新回读。 |
| 米芽班支持回访 | 钉钉 0 条，本地 17 项支持行动未入队。采纳新支持行动或保存已有回访会触发该条同步。 |
| 米芽班照护提交与回执 | 钉钉 1 条未受理，尚无归档。教师签发凭证，本地 Agent 使用教师授权写入，管理员拉取，教师确认归档，再次接收时回写状态。 |

建议先用模拟回执覆盖「仅本地」「待同步」「远端已写但本地待核实」「已同步」四种状态，在对应记录旁给出入口和下一步按钮。回读按业务编号和版本核对同一行。新增批量补同步前，在体验班验证去重、授权范围、明确失败和写入结果未知四种情况。班级扩展资料表及教师个人私有表当前未绑定。家园日志走钉钉单聊，成长书在氧气教室内预览与发布。

## 开发和验证

本机已可用的 Python 3.12 环境在 `/Users/jianyu/Documents/Codex/2026-11-10/ai-2/work/.venv/bin/python`。从仓库根目录运行：

```sh
project_python=/Users/jianyu/Documents/Codex/2026-11-10/ai-2/work/.venv/bin/python
PYTHONPATH=backend "$project_python" -m pytest backend/tests/ -q
npm --prefix frontend run build
git diff --check
```

体验班可用下面的独立临时库启动。当前根目录 `.env` 的 AI 模式为 `live`，纯本地演练时显式使用 `assisted`。启动前先查看 8012 状态。如果已有体验班服务，先确认是否正在使用，再决定是否停止。前端开发可另开终端执行 `npm --prefix frontend run dev`。

```sh
project_python=/Users/jianyu/Documents/Codex/2026-11-10/ai-2/work/.venv/bin/python
"$project_python" tools/office_services.py status
oxygen_demo_runtime=$(mktemp -d /tmp/oxygen-antigravity.XXXXXX)
APP_MODE=demo AI_MODE=assisted AITABLE_SYNC_ENABLED=false CARE_AITABLE_ENABLED=false \
  FAMILY_BOOKS_ENABLED=false PARENT_TOUR_REALTIME_ENABLED=false \
  DATABASE_URL="sqlite:///$oxygen_demo_runtime/dev.db" STORAGE_PATH="$oxygen_demo_runtime/media" \
  "$project_python" tools/office_services.py start
```

正式服务的只读健康检查为 `GET http://127.0.0.1:8013/api/health`。状态命令为 `python tools/office_services.py --formal status`，使用上面相同的 Python 环境。除非用户安排正式发布，本轮研发在隔离体验班完成。

## 数据边界

- 正式 SQLite `/Users/jianyu/Documents/Codex/2026-11-10/ai-2/work/runtime/miya.db` 和同目录 `miya-media/` 含真实记录和媒体。排查使用只读连接和聚合。测试在临时库与临时媒体目录中使用合成数据。
- 钉钉自动化测试 mock `dingtalk_bridge.run_dws` 与 `inspect_identity`，包括同步、回执、家园日志与复盘提醒。实际钉钉写入、通知、正式发布按用户授权执行。
- `.runtime/formal.env`、`.env`、DWS 认证目录、Codex 登录凭证、家长和幼儿可识别数据均留在机器本地，禁止复制到聊天或纳入 Git。人脸参考须有独立监护人同意与撤回入口，幼儿普通照片、人脸归类模板和成长书生图参考必须维持现有授权边界。
