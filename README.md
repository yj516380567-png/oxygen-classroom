# 米芽班智能体办公室

按156㎡教室参考设计的3D办公室，保留平面办公室和教师工作台。观察、生活实录和教研由后台执行，场景按实际任务状态显示岗位动作、进度和交接，教师最终确认。

## 打开

双击 **打开米芽班工作台.command**，或打开 http://127.0.0.1:8013 使用正式班级。双击 **启动米芽班办公室.command**，或打开 http://127.0.0.1:8012 进入独立体验班。两个班级的会话隔离。正式入口使用已存在的班级数据库、媒体目录与授权资料，首次启动保存本机备份。旧8000服务使用同一正式库，需先停止后再启动8013。

桌面默认从教室的第一视角进入。方向键或 WASD 移动，拖动鼠标环顾，靠近工位按 E 或点击打开。点击「俯视总览」可快速找工位或切换「管家漫游」。右上角提供全屏、平面模式及减少动态效果。后台独立运行，页面关闭后已提交任务仍可处理，回到看板即可查看反馈。

## 这版可以做什么

- 办公室／教师工作台切换，点击伙伴或功能入口操作；支持手机与减少动态效果。
- 自然语言交办观察，添加多份素材；多人对应姓名，分别生成学习故事，直接修改后一次整批审核。
- 生活实录草稿保留实际体温、未测与0次；最后确认后进入今日班况，继续原Word日志流程。
- 班级教研可按近7天、近30天或自选日期汇总已确认观察、照护回应和生活实录，生成教学支持策略和下一步观察问题。建议可查看依据、编辑和确认。
- 成长罗盘可查观察依据。支持回访和靶展已从日常工作台移除，历史数据继续留存。
- 记录新功能需求，按岗位与能力扩展。

五个原工作流岗位分别为媒师傅、实师傅、识主任、励主任和合师傅。首版生成调用统一使用Codex，程序完成预处理、字段/来源校验、统计、装配和保存。最多两路模型任务并行；失败从已保存阶段继续。没有自动家长发送或飞书同步。

## 配置与开发

需要Python 3.12、Node.js 22、ffmpeg/ffprobe。本机启动器可复用现有Python环境；新机器先安装依赖。

```sh
cp .env.example .env
uv venv --python 3.12 .venv
uv pip install --python .venv/bin/python -r backend/requirements.lock
npm --prefix frontend ci
npm --prefix frontend run build
```

管理员先在本机登录官方Codex，再运行接入工具，只复制必要账号凭证到私有运行目录。

```sh
.venv/bin/python tools/connect_codex.py
.venv/bin/python tools/office_services.py start
.venv/bin/python tools/office_services.py status
.venv/bin/python tools/office_services.py stop
```

默认 `TEXT_PROVIDER=codex`、`VISION_PROVIDER=codex`、`AI_MODE=live`。`CODEX_MODEL` 留空则查询并采用账号默认模型；`CODEX_BINARY`可指定官方CLI。没有连接时保留任务并显示错误。正式服务器需独立准备Codex运行环境和账号。旧Kimi/Qwen适配保留为扩展，本版未混用。

语音依赖 `backend/requirements-asr.lock`，配置 `LOCAL_ASR_ENABLED` 与模型缓存。自动去标识依赖 `backend/requirements.lock`，用 `backend/setup_vision.py` 安装固定来源与校验值的视觉模型。模型和真实媒体不放入分发包。

## 文档与验证

- [实施范围与执行架构](docs/IMPLEMENTATION.md)
- [逐岗位提示词及迁移说明](prompts/README.md)
- [五岗位依赖注册表](prompts/registry.json)
- [结构化输出契约](prompts/output-schemas.json)
- [WorkBuddy后续业务接口约定](docs/WORKBUDDY-CONTRACT.md)
- [验收记录与截图](docs/ACCEPTANCE.md)
- [办公室背景来源与生成提示词](docs/OFFICE-ART.md)

```sh
npm --prefix frontend run build
PYTHONPATH=backend .venv/bin/python -m pytest backend/tests -q
```

现有生产身份验证、班级权限、私有媒体与版本审核机制继续保留。正式上线需学校环境、HTTPS、钉钉凭证与教师授权，以及授权真实素材的专业验收；本机体验入口不直接公开。当前未连接WorkBuddy，已保留相同业务接口供后续受限适配。

### 模型、归类和数据同步

「模型选择」保存当前教师在本班的默认配置，「本次模型」可临时覆盖。任务详情可查看配置和调用回执。历史学习故事可点「调整配置并重新生成」，在关联草稿中选择配置。

「数据管理」可维护同班幼儿的文字别名。园方准备专项同意记录后，可用 `python backend/setup_vision.py --include-face` 安装固定版 SFace。给 `FACE_TEMPLATE_KEY` 配置独立 Fernet 密钥后，可在正式班级中登记模板。使用取得专项同意的材料校准 `FACE_MATCH_THRESHOLD` 和 `FACE_MIN_MARGIN`，验收通过后才开启 `FACE_MATCHING_ENABLED`。照片仅用于本次建档提取。撤回后清除模板。

钉钉同步需管理员连接本校钉钉账号并确认目标 Base 和访问范围。为「观察档案」「支持回访」各建一张表，按以下键逐项映射目标表中真实的文本字段 ID。两张表均包含业务编号、同步版本及状态。日期文本按 `YYYY-MM-DD` 写入。

| 表 | 配置中的字段键与含义 |
| --- | --- |
| `observation` | `key` 业务编号，`revision` 同步版本，`state` 状态，`child` 幼儿编号，`day` 观察日，`title` 标题，`context` 活动情境，`notice` 注意，`recognize` 识别，`respond` 回应，`clues` 罗盘线索 |
| `action` | `key` 业务编号，`revision` 同步版本，`state` 状态，`child` 幼儿编号，`day` 回访计划日期，`title` 标题，`observation` 观察业务编号，`suggestion` 行动，`question` 后续观察问题，`response` 回访记录，`completed` 回访完成日 |

将班级 ID、园方管理员的工作台账号 ID、Base ID 分别填到 `AITABLE_CLASS_ID`、`AITABLE_TEACHER_ID`、`AITABLE_BASE_ID`。将 `AITABLE_TABLES` 填成单行 JSON，顶层键为 `observation` 和 `action`，每个对象包含 `table_id` 和 `fields`。确认后开启 `AITABLE_SYNC_ENABLED`。工作台通过 DWS 按校验后的字段 ID 同步，在「数据管理 → 钉钉同步」显示回读状态。

体验班的归档状态显示「体验班仅本机归档」。正式班级绑定并启用同步后，管理员可在「数据管理 → 钉钉同步 → 已归档但未同步」为既有档案点「补同步」，无需再次审核。


### 回应性照护、成长手册和个人档案

- 照护问答可选幼儿并上传照片或视频。点「记录」将 AI 建议带入对应字段，先保存，再在「待补幼儿回应」继续。
- 米芽班使用原始照片、视频、教师文字及可用转写。老师保存照护记录后，私有钉钉表按业务编号入队同步文字与原片。管理员可在旧记录中点「补同步原片」。申报预览使用去标识画面。正式配置中的 `ORIGINAL_MEDIA_CLASS_ID` 仅用于已获相应授权的班级。
- 成长手册使用已确认观察、已补录照护和教师实录。在「多元的成长瞬间」可直接上传照片与视频，也可从班内已有记录选片，生成草稿时保留已写图注。月度三块、期末八栏和综述分别保存与确认。实际体测数据使用原记录和教师补充。园方提供五大领域指标后，由管理员在月度设置逐项录入。
- 从办公室的「幼儿档案室」可点击每个幼儿的档案盒，平面入口也可按名单查找。教室实景还原等补充照片后继续。
- 米芽班的照护、观察与回访表已按私有空间配置。真实班历史检索按班级和幼儿编号过滤，并显示工作台或钉钉出处。此前已经归档的观察仍可由管理员在「数据管理 → 钉钉同步」选择补同步。启用其他班级时，每班提供独立钉钉空间和已授权管理员的绑定，使用 `CARE_AITABLE_BINDINGS` 配置 `class_id` 到 `base_id`、`table_id`、`teacher_id`、`form_id`、`enabled`、`fields` 的映射。
