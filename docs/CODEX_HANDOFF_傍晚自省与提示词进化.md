# Codex 交接文档：智能体「对话校正 + 傍晚自省进化 + 提示词审批 + 钉钉提醒」

> 交接时间：2026-11-30  
> 项目路径：`/Users/jianyu/Documents/ChatGPT/米芽班工作台`  
> 正式服务地址：`http://127.0.0.1:8013/`  
> 启停命令：`/Users/jianyu/Documents/Codex/2026-11-10/ai-2/work/.venv/bin/python tools/office_services.py --formal {stop|start|status}`  
> Python 测试环境：`PYTHONPATH=backend /Users/jianyu/Documents/Codex/2026-11-10/ai-2/work/.venv/bin/pytest backend/tests/ -q`

---

## 一、绝对红线（务必遵守）

1. **严禁删除、覆盖或污染真实数据**：
   - 正式库：`/Users/jianyu/Documents/Codex/2026-11-10/ai-2/work/runtime/miya.db`
   - 正式媒体目录：`/Users/jianyu/Documents/Codex/2026-11-10/ai-2/work/runtime/miya-media`
   - 仅允许通过 SQLAlchemy `create_all` 新增表，严禁动已有照片、幼儿、观察、照护与教师记录。
2. **禁止自动静默覆盖线上提示词**：
   - 自省只能生成「待审核提案（`pending`）」，必须经教师点击**采纳生效**或**微调后采纳**才能写入 `office_skill_configs` 并同步到下游工作流。
   - 严禁删除 4 条学前教育专业伦理红线：**不读心术/不臆测心理、不编造儿童原话、反小学化、不横向排名/不贴标签**。
   - 每次生效必须留存历史快照支持**一键回滚**。
3. **测试阶段严禁向真实钉钉群/真实老师误发消息**：
   - 单测中必须 mock `dingtalk_bridge.run_dws` 和 `inspect_identity`。

---

## 二、已确认的产品决策（用户已明确拍板）

1. **三源校正信号采集（完整版）**：
   - **对话显式校正**：在「智能体中枢 → 伙伴对话」每条 AI 回复下方加轻量 `校正` 按钮（快捷问题标签：`像AI套话`、`擅自揣测心理`、`漏了细节`、`语气偏生硬`、`不符合本班习惯`、`格式/长度不对` + 一句话补充意见）→ 写入 `skill_feedback_events`。
   - **对话口头纠错回溯**：傍晚复盘自动扫描近期脱敏的 `agent_chat_threads` / `agent_chat_messages`，识别教师口头纠正（即使没点 `校正` 按钮也能捕获）。
   - **方桌审核台改稿 Diff**：
     - 在 `backend/app/routes.py` 的 `review()`（确认观察记录）中，对比改前 `row.analysis.story` 与教师确认后的 `analysis.story`（`notice` 归 `observer`，`recognize`/`respond` 归 `interpreter`），若发生实质改稿则自动记录 `skill_feedback_events(source_kind='review_edit')`。
     - 复盘时同时回溯已确认且 `revision_count > 0` 的 `Observation` 与 `BatchItem.steps`（`steps['notice']['result']`、`steps['recognize']['result']`、`steps['respond']['result']`）的差异（按 `business_id` 去重）。
2. **「傍晚」切光触发交互（温和横幅 + 点击确认）**：
   - 在 `frontend/src/Office.tsx` 的 `cycleLighting()`（当前 `morning -> afternoon -> evening`）切到 `evening` 时，调用 `GET /api/office/evolution/evening-status?class_id=...`。
   - 在 3D 教室顶部弹出一条温和的**傍晚自省横幅**：展示今日/近期累计的对话轮次、显式校正、审稿改稿数以及待审提案数，提供 **`开始今晚复盘`** 按钮、**`去审批 (N)`** 按钮和关闭按钮。
   - 同时在「智能体中枢 → **进化审批**」新标签页内提供 **`立即复盘自省`** 手动入口（方便随时演示）。
   - 通过 `signal_fingerprint`（SHA-256）去重：信号未变化时不重复烧 Codex Token（支持 `force=true` 强制重新复盘）。
3. **钉钉提醒范围与发送规范（全班已绑定教师 + 合并摘要）**：
   - 每次复盘产生 `>= 1` 条新待审提案时，自动向**该 `class_id` 下所有 `active=True` 且 `ding_user_id` 非空的教师**发送 **1 条合并摘要私聊提醒**（禁止按 Skill 刷屏轰炸）。
   - **关键已核实事实（避免踩坑）**：
     - `miya.db` 的 `teachers` 表中，米芽班（`miya-class`）5 位在职老师均已有 `ding_user_id`，存的是 **16~18 位纯数字钉钉 `userId`**（不是 `openDingTalkId`！）。
     - 已验证本机 `/Users/jianyu/.local/bin/dws chat +messages-send --help`：发送单聊给数字 `userId` 时必须传 **`--user <ding_user_id>`**（`dws` 会自动通过通讯录解析 `openDingTalkId`）；只有当值含 `$:` 或 `=` 等 `openDingTalkId` 特征时才传 `--open-dingtalk-id`。
     - 完整发送命令参考：
       ```text
       dws chat +messages-send --as user --user <ding_user_id> --msg-type markdown --title <标题> --markdown <摘要正文> --idempotency-key <幂等键> --yes
       ```
     - 授权状态：优先查找 `TeacherConnection(status='ready', profile=...)`，其次在非 `demo` 模式下尝试 `dingtalk_bridge.inspect_identity(...)`（参考 `backend/app/table_sync.py:447`）。若当前未完成钉钉授权，**优雅降级**为 `dingtalk_status="skipped_not_connected"`，保留工作台内角标提醒并支持后续点「补发钉钉提醒」，**绝不让复盘接口报错**。

---

## 三、当前进度与代码现场

- **Git 基线**：`main` 分支最新提交 `b635561`（已接入桌面 Codex 持久化线程分发，`169 passed`）。
- **未提交改动（仅 1 个文件，已验证可正常 import）**：
  - `backend/app/agent_models.py` 末尾已新增 3 张 SQLAlchemy 表：
    1. `SkillFeedbackEvent`（`skill_feedback_events`）
    2. `SkillEvolutionProposal`（`skill_evolution_proposals`）
    3. `SkillPromptRevision`（`skill_prompt_revisions`）

---

## 四、待完成实现清单

### 1. 后端：`backend/app/skill_evolution.py`（新建）+ 挂载路由
- 在 `backend/app/main.py` 注册 `skill_evolution.router`（前缀 `/api/office`）。
- 核心 API 清单：
  1. `POST /api/office/chat/messages/{message_id}/feedback`：记录显式对话校正（`tags: list[str]`, `comment: str`），校验归属 `AgentChatThread.teacher_id == teacher.id` 与班级权限，写入 `SkillFeedbackEvent`。
  2. `GET /api/office/evolution/evening-status?class_id=...`：返回待审提案数、未消费显式校正数、审稿改稿数、近期对话数、疑似口头纠错数、`has_new_signals`、涉及的 `skills_with_signals`、上次复盘时间、`bound_teacher_count`、`dingtalk_ready`。
  3. `POST /api/office/evolution/reflect`（`{class_id, trigger_mode: "evening"|"manual", skill_ids?, notify_dingtalk: true, force: false}`）：
     - 聚合三源信号（全部按 `original_media_allowed(class_id)` 决定是否调用 `redact()` 脱敏）。
     - 按 Skill 计算 `signal_fingerprint` 去重。
     - `settings().ai_mode == 'live'` 时调用 `ai.chat(...)`，包裹在：
       ```python
       scope(
           class_id,
           run_id,
           skill_id,
           f'傍晚自省 · {skill_view["name"]}',
           thread_key=f'reflect:{class_id}:{day_str}',
           thread_category='reflection',
           thread_title=f'【傍晚自省 · {day_str[5:]} 提示词复盘】',
       )
       ```
       使用严格 JSON Schema（`additionalProperties: False`）输出最小增量提示词修改，并进行 4 条学前伦理红线守护校验；`demo`/`assisted` 模式下生成确定性结构化最小微调提案（确保无外网单测也能全链路验证）。
     - 使用 `difflib` 生成结构化 `diff_lines`（`context` / `remove` / `add`），落库为 `SkillEvolutionProposal(status='pending')`。
     - 将已处理 `SkillFeedbackEvent.consumed_by_run_id` 标记为 `run_id`。
     - 若新生成 `>= 1` 条提案且 `notify_dingtalk=True`，调用 `notify_class_teachers_dingtalk(...)` 发 1 条合并摘要给该班所有已绑定 `ding_user_id` 的在职老师，记录 `dingtalk_status`、`dingtalk_receipt` 与 `audit()`。
  4. `GET /api/office/evolution/proposals?class_id=...`：返回提案列表、按 `skill_id` 分组的 `SkillPromptRevision` 历史版本、`evening_status`、以及 `FEEDBACK_TAG_OPTIONS`。
  5. `POST /api/office/evolution/proposals/{proposal_id}/review`（`{action: "approve"|"reject", edited_prompt?, review_note?}`）：
     - `approve`：先对当前生效提示词做快照（如尚无历史版本先存 `baseline`），更新 `SkillConfig.prompt_text` 并同步旧角色 `skills_center._sync_skill_to_legacy_agents(...)`，新增 `SkillPromptRevision(source='proposal_approved')`，更新提案状态并写 `audit()`。
     - `reject`：仅更新提案状态和 `review_note`，不动当前提示词。
  6. `POST /api/office/evolution/proposals/{proposal_id}/notify`：手工补发该提案的钉钉提醒给班级老师。
  7. `POST /api/office/evolution/revisions/{revision_id}/rollback`：一键回滚该 Skill 到指定历史快照版本，同步更新 `SkillConfig` + legacy `CustomAgent` + 新增 `rollback` 版本记录 + `audit()`。

### 2. 后端联动钩子（小改动）
- `backend/app/skills_center.py`：
  - `update_skill`（`PUT /api/office/skills/{skill_id}`）和 `reset_skill` 保存前/后调用 `record_prompt_revision(...)` 记入版本快照。
  - `_message_view` / `list_chat_messages`（`GET /api/office/chat/threads/{thread_id}/messages`）附带每条消息已提交的 `feedback`（若有），让刷新页面后仍显示「已记入今晚复盘」。
- `backend/app/routes.py`：
  - `review()` 中在 `row.analysis = analysis` 之前调用 `capture_observation_review_edits(db, teacher, row, row.analysis, analysis)`，自动捕获方桌审核台对「注意 / 识别 / 回应」的改稿差异。

### 3. 前端实现
- `frontend/src/WorkspaceTools.tsx`、`frontend/src/Office.tsx`、`frontend/src/AgentHubDrawer.tsx`：
  - 扩展中枢 Tab 类型为 `"chat" | "skills" | "evolution" | "logs"`，新增 **「进化审批」** 标签页（带待审数字角标）。
  - **`AgentHubDrawer.tsx`**：
    - `chat` 页每条 AI 消息底部加轻量 **`校正`** 按钮，点击展开 6 个快捷问题标签 + 补充说明框 + `提交校正`，提交后显示 **`已记入今晚复盘`** 徽章。
    - `evolution` 页：顶部展示三源信号统计 + **`立即复盘自省`** 按钮 + 钉钉连接/通知状态条；主体展示待审/历史提案卡片（问题归纳、引用证据、红绿行级 Before/After Diff、支持在线微调提示词、**`采纳生效`** / **`驳回`** / **`补发钉钉提醒`**）；下方提供可折叠的 **「提示词版本历史与一键回滚」**。
  - **`Office.tsx`**：
    - `cycleLighting()` 切到 `evening` 时请求 `/api/office/evolution/evening-status`，顶部浮现暖色玻璃感 **傍晚自省横幅**（显示待复盘信号数量、`开始今晚复盘`、`去审批 (N)`、`暂不`）。
    - 点击 `开始今晚复盘` 时可触发轻柔伙伴交接动画，复盘完成后刷新待审角标并给出清晰提示（含钉钉发送回执或降级提示）。
    - 顶栏「智能体中枢」按钮在 `pending_proposals > 0` 时显示醒目小圆点/数字角标。

### 4. 测试与收尾验收
- 新建 `backend/tests/test_skill_evolution.py`，覆盖：
  - 对话显式校正提交与读取
  - 观察审核台改稿自动捕获 `review_edit`
  - `evening-status` 三源计数
  - `reflect` 提案生成 + `signal_fingerprint` 幂等去重
  - `approve` 生效到 `SkillConfig` + 生成 `SkillPromptRevision`
  - `reject` 不改线上提示词
  - `rollback` 一键回滚生效
  - 钉钉合并摘要通知：mock `run_dws` 验证向同班全部已绑定 `ding_user_id` 老师各发 1 条（使用 `--user`）+ 未授权时优雅降级为 `skipped_not_connected`
- 运行全量后端测试：`PYTHONPATH=backend /Users/jianyu/Documents/Codex/2026-11-10/ai-2/work/.venv/bin/pytest backend/tests/ -q`
- 前端构建：`cd "/Users/jianyu/Documents/ChatGPT/米芽班工作台/frontend" && npm run build`
- 重启正式 `8013` 服务并用只读方式验证页面加载、切到「傍晚」出现自省横幅、打开「智能体中枢 → 进化审批」与「校正」按钮均正常且 0 console/HTTP 报错（严禁修改 `miya.db` 真实业务记录）。
- 验收通过后做一次本地 Git commit 存档。
