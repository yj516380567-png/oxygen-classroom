# 见芽 OPC · 一人教室（教师工作台）— 研发交接指南

本项目为面向幼儿园全园通用的 **「见芽 OPC · ONE PERSON CLASS · 一人教室」** AI 教师工作台（前后端分离：FastAPI + SQLite/PostgreSQL + React/TypeScript + Three.js 3D 实景教室）。

> **隐私与安全红线**：本仓库仅包含源码与脱敏模板，**不包含**任何真实幼儿档案、照片视频、`.env`、`.runtime/` 数据目录及登录凭证。严禁将真实儿童 PII、密钥或 `.runtime/` 提交到 Git。

---

## 1. 本地 3 分钟快速启动

### 前置环境
- Python **3.12+**（推荐使用 `uv` 或 `python3 -m venv`）
- Node.js **20+** & npm

### 第一步：准备环境变量
```bash
cp .env.example .env
chmod 600 .env
```
按需编辑 `.env`：
- **离线开发/UI 联调**：保持 `APP_MODE=demo`、`AI_MODE=assisted`。
- **真实大模型生成**：设置 `AI_MODE=live`，并配置以下任一引擎：
  - 本机 Codex：`TEXT_PROVIDER=codex`、`VISION_PROVIDER=codex`（运行 `python tools/connect_codex.py` 登录隔离账号）；
  - 或云端 API：`TEXT_PROVIDER=dashscope` / `moonshot` + 对应 API Key；
  - 或在前端 **「工具 → 模型与 API」** 中直接配置班级级自定义 OpenAI 兼容 API（后端采用 Fernet 加密存储并做 SSRF 防护与外发脱敏）。

### 第二步：安装后端依赖并跑通测试
```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r backend/requirements.lock

# 运行核心单元测试（Office + Studio + 多伙伴讨论引擎）
PYTHONPATH="$PWD/backend" python -m pytest \
  backend/tests/test_office_discussions.py \
  backend/tests/test_office_studio.py \
  backend/tests/test_office.py \
  backend/tests/test_office_scene_data.py -v
```

### 第三步：安装并构建前端
```bash
npm --prefix frontend ci
npm --prefix frontend run build
```
开发热更新模式（前端 `5173` 代理后端 `8000/8012`）：
```bash
# 终端 1：启动后端 API
PYTHONPATH="$PWD/backend" uvicorn app.main:app --app-dir backend --host 127.0.0.1 --port 8012 --reload

# 终端 2：启动前端 Vite 开发服
npm --prefix frontend run dev
```
或直接使用内置脚本一键启停演示环境（`8012`）：
```bash
python tools/office_services.py start
python tools/office_services.py status
python tools/office_services.py stop
```

---

## 2. 核心架构与功能地图

### 后端（`backend/app/`）
| 模块 | 职责说明 |
|---|---|
| `main.py` | FastAPI 入口、安全响应头、脱敏 422 校验处理器、路由挂载与静态前端托管 |
| `models.py` / `agent_models.py` | 幼儿/观察/支持计划/家园日志/毛毡墙/自定义模型与伙伴/知识库/多伙伴讨论表结构 |
| `office.py` | 3D 教室工位状态、场景数据聚合（仅输出已确认且已授权记录）、双面毛毡墙与照片上传 |
| `office_studio.py` | 自定义 OpenAI 兼容模型 API（Fernet 加密 + 固定 IP SSRF 防护）、动态 3D 教室伙伴、可编辑提示词、知识库 CRUD 及 4 个园所视角预设 |
| `office_discussions.py` | **开放轮次多伙伴讨论引擎**（`dual` 双搭子快评 / `roundtable` 3D 方桌圆桌会 / `parent_coach` 私密家长沟通陪练舱 / `child_review` 个体成长观察会），统一从真实 DB 组装上下文；`AI_MODE=live` 严格实时生成；私密模式强制 `visibility='private'` 跨教师 `403` 隔离 |
| `ai.py` / `codex_engine.py` | 统一模型调用层（Codex stdio RPC、Moonshot、DashScope 及 `custom:<id>` 路由） |
| `care.py` / `growth.py` / `daily_routes.py` | 回应性照护、月度/学期成长手册、今日班况与家园日志 |

### 前端（`frontend/src/`）
| 模块 | 职责说明 |
|---|---|
| `Office.tsx` / `OfficeScene3D.tsx` / `officeWorld3d.ts` | Three.js 3D 实景教室（暖木档案室、左右双面可缩放毛毡墙、3D 伙伴动态增删与中央方桌围坐动画、教学透镜、学期回放、自然语言「问教室」） |
| `RoundtableDrawer.tsx` | 3D 中央方桌「多伙伴圆桌会」磨砂抽屉（2–5 视角混选、零废话结构化卡片、分歧高亮、语音/文字插话、无上限深挖、一键收束钉上毛毡墙） |
| `DualBuddyPanel.tsx` | 嵌入观察记录（`recording.tsx`）与回应性照护（`ResponsiveCare.tsx`）的「双搭子快评」面板 |
| `ParentCoachModal.tsx` | 强制本人私密的「家长沟通陪练舱」（3 典型场景 + 自定义场景、励主任场外拆解、一键生成 4 段式温和话术卡） |
| `ChildPocketWorld.tsx` / `ChildGrowthMeeting.tsx` | 幼儿 3D 口袋成长世界与跨情境「个体成长观察会」（零评分/零排名/点击 `#OBS` 跳回原记录） |
| `AgentStudioPanel.tsx` / `WorkspaceTools.tsx` / `FeltBoardDrawer.tsx` | 伙伴管理与协作接力、自定义模型 API、提示词编辑、知识库管理、双面毛毡墙布置 |
| `apple-studio.css` | 统一浅色/深色与响应式 Apple Studio 视觉样式表 |

---

## 3. 迭代红线（请务必遵守）
1. **儿童隐私与伦理红线**：任何展示、讨论、AI 外部调用必须校验 `Child.consent == True and Child.withdrawn_at is None`；严禁儿童横向排名、量化打分或心理/医学贴标签；外发第三方自定义模型 API 前必须走 `redact()` 脱敏。
2. **教师个人反思隔离**：`parent_coach` 与个人反思会话强制 `visibility="private"`，仅创建者本人可查可读。
3. **SQLite 并发事务规范**：调用外部大模型（`ai.chat` / `codex_engine`）前务必先 `db.commit()` 释放写锁，避免与 `agent_runtime` 独立连接写入 `agent_calls` 时产生 `database is locked`。
4. **品牌通用性**：面向全园通用，UI 文案统一使用 **「见芽 OPC · 一人教室」**，班级名动态读取当前班级，勿硬编码单个班级名。

---

## 4. 后续可继续迭代方向（Roadmap）
- **P2 · 3D 班级沙盘推演实验室**：结合自定义区角摆位，基于历史热力与共学轨迹做“假设探索式”规则/环境微调推演。
- **档案室成长书阅读态升级**：将 `GrowthHandbook` 拆分为「教师编辑态」与「家长阅读态」（可翻页绘本成长书 / 「那时 vs 现在」对比页 / 童言原声金句与家长回信便签）。
