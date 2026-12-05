# 氧气教室 · 场景智能体 Skill 文件中心

本目录采用**三层架构**管理场景内 4 位核心智能体的工作规范：

1. **Layer 1 · 系统内核契约（代码与 JSON Schema，不可篡改）**
   - JSON 输出格式（`prompts/output-schemas.json`）、数据脱敏边界、证据编号校验与学前教育四条伦理红线（`backend/app/research.py`）由程序硬锁死，确保编辑业务 Skill 绝不会把结构化输出改崩或绕过合规红线。
2. **Layer 2 · 绑定到每个 Agent 的可热改 `SKILL.md`（本目录）**
   - `observation-observer/SKILL.md` → **观察记录员**（`observer`，绑定 `media` / `notice`）
   - `growth-interpreter/SKILL.md` → **成长解读官**（`interpreter`，绑定 `recognize` / `respond` / `guidance`）
   - `responsive-care-aide/SKILL.md` → **照护与家园助手**（`care_aide`，绑定 `daily` / `care`）
   - `research-archive-curator/SKILL.md` → **教研与档案管家**（`curator`，绑定 `research` / `coordinator` / `assemble`）
   - **热加载机制**：智能体每次执行任务（对话、学习故事生成、整段视频取证、回应性照护、一日生活日志、班本教研）前都会实时读取对应的 `SKILL.md` 并参与缓存指纹计算；修改保存后**下一次运行立刻生效**，无需改动 Python 代码。
3. **Layer 3 · 班级运行态微调与晚间自进化（前端「智能体中枢 → 技能中心」）**
   - 单个班级可在界面中覆盖微调某位伙伴的提示词、挂载专属知识库分组，或审批晚间自进化提案；点击「恢复默认」即重新回到本目录最新 `SKILL.md`。
