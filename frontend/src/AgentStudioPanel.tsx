import { useEffect, useState } from "react";
import {
  ArrowRight,
  Check,
  Copy,
  Edit3,
  GitBranch,
  Loader2,
  Play,
  Plus,
  RotateCcw,
  Sparkles,
  Trash2,
  Users,
  X,
} from "lucide-react";
import {
  AGENT_AVATAR_SWATCHES,
  AGENT_STYLE_OPTIONS,
  type CollaborationResponse,
  type CustomModelProvider,
  createClassAgent,
  deleteClassAgent,
  loadClassAgents,
  loadCustomProviders,
  runAgentCollaboration,
  type StudioAgent,
  updateClassAgent,
} from "./studioStore";
import { KINDERGARTEN_ROLE_PRESETS, type KindergartenRolePreset } from "./discussionStore";

type Props = {
  classId: string;
  canEdit: boolean;
  initialAgentId?: string;
  initialTab?: "manage" | "collaborate";
  onAgentsChanged?: () => void;
  onSimulateHandoffs?: (pairs: { source: string; target: string }[]) => void;
  notice: (msg: string, error?: boolean) => void;
};

export function AgentStudioPanel({
  classId,
  canEdit,
  initialAgentId,
  initialTab = "manage",
  onAgentsChanged,
  onSimulateHandoffs,
  notice,
}: Props) {
  const [tab, setTab] = useState<"manage" | "collaborate">(initialTab);
  const [agents, setAgents] = useState<StudioAgent[]>([]);
  const [providers, setProviders] = useState<CustomModelProvider[]>([]);
  const [localOnly, setLocalOnly] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  // Add / Edit agent form state
  const [showCreate, setShowCreate] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(
    initialTab === "manage" ? initialAgentId || null : null,
  );
  const [formName, setFormName] = useState("");
  const [formTitle, setFormTitle] = useState("");
  const [formPrompt, setFormPrompt] = useState("");
  const [formModel, setFormModel] = useState("");
  const [formColor, setFormColor] = useState<string>(AGENT_AVATAR_SWATCHES[0].hex);
  const [formStyle, setFormStyle] = useState<StudioAgent["avatar_style"]>("neat");
  const [formHandoffs, setFormHandoffs] = useState<string[]>([]);

  // Multi-agent collaboration runner state
  const [chain, setChain] = useState<string[]>(["notice", "recognize", "respond"]);
  const [seededFromStation, setSeededFromStation] = useState(false);
  const [taskInput, setTaskInput] = useState("");
  const [useKnowledge, setUseKnowledge] = useState(true);
  const [runningCollab, setRunningCollab] = useState(false);
  const [collabResult, setCollabResult] = useState<CollaborationResponse | null>(null);
  const [copiedFinal, setCopiedFinal] = useState(false);

  async function reload() {
    setLoading(true);
    try {
      const [agRes, provRes] = await Promise.all([
        loadClassAgents(classId),
        loadCustomProviders(classId),
      ]);
      setAgents(agRes.agents);
      setLocalOnly(agRes.localOnly);
      setProviders(provRes.providers.filter((p) => p.enabled));
      // Keep collaboration chain synced with enabled agents (seed from initialAgentId if launched via station)
      const activeList = agRes.agents.filter((a) => a.enabled);
      const activeIds = activeList.map((a) => a.id);
      if (initialTab === "collaborate" && initialAgentId && !seededFromStation && activeIds.includes(initialAgentId)) {
        const visited: string[] = [];
        let cur: string | undefined = initialAgentId;
        while (cur && !visited.includes(cur) && visited.length < 5) {
          const ag = activeList.find((a) => a.id === cur);
          if (!ag) break;
          visited.push(ag.id);
          cur = ag.handoff_to.find((nextId) => !visited.includes(nextId) && activeIds.includes(nextId));
        }
        if (visited.length) setChain(visited);
        setSeededFromStation(true);
      } else {
        setChain((prev) => {
          const valid = prev.filter((id) => activeIds.includes(id));
          if (valid.length >= 2) return valid;
          return activeIds.slice(0, Math.min(3, activeIds.length));
        });
      }
    } catch (err) {
      notice((err as Error).message || "读取教室伙伴失败", true);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void reload();
  }, [classId]);

  useEffect(() => {
    if (!editingId) return;
    const found = agents.find((a) => a.id === editingId);
    if (!found) return;
    setShowCreate(false);
    setFormName(found.name);
    setFormTitle(found.title);
    setFormPrompt(found.prompt_text || "");
    setFormModel(found.model_id || "");
    setFormColor(found.avatar_color || AGENT_AVATAR_SWATCHES[0].hex);
    setFormStyle(found.avatar_style || "neat");
    setFormHandoffs(found.handoff_to || []);
  }, [editingId, agents]);

  async function handleQuickAddPreset(preset: KindergartenRolePreset) {
    if (agents.some((a) => a.name === preset.name && a.enabled)) {
      notice(`「${preset.name}」已在当前教室中`);
      return;
    }
    setBusy(true);
    try {
      const res = await createClassAgent(classId, {
        name: preset.name,
        title: preset.title,
        prompt_text: preset.prompt_text,
        handoff_to: [],
        model_id: "",
        avatar_color: preset.avatar_color,
        avatar_style: preset.avatar_style,
      });
      await reload();
      onAgentsChanged?.();
      notice(`已将园所预设视角「${res.agent.name}」加入 3D 教室`);
    } catch (err) {
      notice((err as Error).message || "加入预设伙伴失败", true);
    } finally {
      setBusy(false);
    }
  }

  function openCreateForm() {
    setEditingId(null);
    setFormName("");
    setFormTitle("");
    setFormPrompt("你是一位温暖、专业的幼儿园带班 AI 伙伴。请结合真实场景，给出温和、具体、可落地的建议。不做儿童打分或横向比较。");
    setFormModel("");
    setFormColor(AGENT_AVATAR_SWATCHES[(agents.length + 1) % AGENT_AVATAR_SWATCHES.length].hex);
    setFormStyle("curly");
    setFormHandoffs([]);
    setShowCreate(true);
  }

  function toggleHandoff(targetId: string) {
    setFormHandoffs((prev) =>
      prev.includes(targetId) ? prev.filter((x) => x !== targetId) : [...prev, targetId].slice(0, 6),
    );
  }

  async function submitCreate() {
    if (!formName.trim() || formPrompt.trim().length < 4) {
      notice("请填写伙伴名称与至少 4 字的系统提示词", true);
      return;
    }
    setBusy(true);
    try {
      const res = await createClassAgent(classId, {
        name: formName.trim(),
        title: formTitle.trim() || "自定义教室伙伴",
        prompt_text: formPrompt.trim(),
        handoff_to: formHandoffs,
        model_id: formModel,
        avatar_color: formColor,
        avatar_style: formStyle,
      });
      setShowCreate(false);
      await reload();
      onAgentsChanged?.();
      notice(`已将「${res.agent.name}」加入 3D 教室`);
    } catch (err) {
      notice((err as Error).message || "新增伙伴失败", true);
    } finally {
      setBusy(false);
    }
  }

  async function submitEdit() {
    if (!editingId || !formName.trim()) return;
    setBusy(true);
    try {
      await updateClassAgent(classId, editingId, {
        name: formName.trim(),
        title: formTitle.trim(),
        prompt_text: formPrompt.trim(),
        handoff_to: formHandoffs,
        model_id: formModel,
        avatar_color: formColor,
        avatar_style: formStyle,
      });
      setEditingId(null);
      await reload();
      onAgentsChanged?.();
      notice("已保存伙伴设定与提示词");
    } catch (err) {
      notice((err as Error).message || "保存失败", true);
    } finally {
      setBusy(false);
    }
  }

  async function handleRemove(agent: StudioAgent) {
    setBusy(true);
    try {
      const res = await deleteClassAgent(classId, agent.id);
      if (editingId === agent.id) setEditingId(null);
      await reload();
      onAgentsChanged?.();
      notice(res.hidden_builtin ? `已将「${agent.name}」暂时移出教室，可随时恢复` : `已删除自定义伙伴「${agent.name}」`);
    } catch (err) {
      notice((err as Error).message || "移除失败", true);
    } finally {
      setBusy(false);
    }
  }

  async function handleRestore(agent: StudioAgent) {
    setBusy(true);
    try {
      await updateClassAgent(classId, agent.id, { enabled: true });
      await reload();
      onAgentsChanged?.();
      notice(`已邀请「${agent.name}」回到教室`);
    } catch (err) {
      notice((err as Error).message || "恢复失败", true);
    } finally {
      setBusy(false);
    }
  }

  function applyChainFromAgent(startId: string) {
    const visited: string[] = [];
    let cur: string | undefined = startId;
    while (cur && !visited.includes(cur) && visited.length < 5) {
      const ag = agents.find((a) => a.id === cur && a.enabled);
      if (!ag) break;
      visited.push(ag.id);
      cur = ag.handoff_to.find((nextId) => !visited.includes(nextId) && agents.some((a) => a.id === nextId && a.enabled));
    }
    if (visited.length > 0) setChain(visited);
    setTab("collaborate");
  }

  async function handleRunCollaboration() {
    if (!chain.length || taskInput.trim().length < 2) {
      notice("请选择参与协作的伙伴并填写具体任务", true);
      return;
    }
    setRunningCollab(true);
    setCollabResult(null);
    try {
      const res = await runAgentCollaboration(classId, chain, taskInput.trim(), useKnowledge, agents);
      setCollabResult(res);
      // Emit 3D paper handoff flights only for actually completed relay steps!
      const completedPairs = res.steps
        .filter((step) => step.handoff_to)
        .map((step) => ({ source: step.agent_id, target: step.handoff_to! }));
      if (completedPairs.length) onSimulateHandoffs?.(completedPairs);
      if (res.ok) {
        notice(res.localPreview ? "已生成协作链路预览（重启后端后接入实时模型）" : `已完成 ${res.steps.length} 位伙伴的协作接力`);
      } else {
        notice(res.error || "协作未全部完成", true);
      }
    } catch (err) {
      notice((err as Error).message || "发起协作失败", true);
    } finally {
      setRunningCollab(false);
    }
  }

  if (loading) return <p role="status">正在读取教室 AI 伙伴…</p>;

  const activeAgents = agents.filter((a) => a.enabled);
  const hiddenBuiltins = agents.filter((a) => a.is_builtin && !a.enabled);
  const byId = new Map(agents.map((a) => [a.id, a]));

  return (
    <div className="agent-studio">
      <nav className="workspace-tool-tabs" aria-label="伙伴管理与协作切换">
        <button type="button" aria-pressed={tab === "manage"} onClick={() => setTab("manage")}>
          <Users size={14} /> 教室伙伴管理 <small>{activeAgents.length}</small>
        </button>
        <button type="button" aria-pressed={tab === "collaborate"} onClick={() => setTab("collaborate")}>
          <GitBranch size={14} /> 多伙伴协作接力
        </button>
      </nav>

      {localOnly && (
        <p className="studio-local-hint" role="status">
          当前后台进程尚未重启，自定义伙伴与提示词暂存于本机预览；重启后端服务后自动切换至服务端持久化与真实多模型接力。
        </p>
      )}

      {tab === "manage" && (
        <>
          <div className="studio-section-bar">
            <p className="muted">
              每位启用的伙伴都会实时出现在 3D 实景教室中，支持自定义添加、删除、修改提示词与设定协作交接下游。
            </p>
            {canEdit && !showCreate && !editingId && (
              <button type="button" className="button primary small" onClick={openCreateForm}>
                <Plus size={14} /> 添加教室伙伴
              </button>
            )}
          </div>

          {canEdit && !showCreate && !editingId && (
            <section className="studio-preset-strip" aria-label="一键加入园所常用教研视角">
              <div className="studio-preset-head">
                <Sparkles size={13} />
                <span>一键加入园所常用教研视角</span>
              </div>
              <div className="studio-preset-chips">
                {KINDERGARTEN_ROLE_PRESETS.map((preset) => {
                  const exists = agents.some((a) => a.name === preset.name && a.enabled);
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      className="studio-preset-chip"
                      disabled={busy || exists}
                      onClick={() => void handleQuickAddPreset(preset)}
                      title={preset.title}
                    >
                      <span className="agent-dot" style={{ background: preset.avatar_color }} />
                      <strong>{preset.name}</strong>
                      <small>{exists ? "已在教室" : "+ 加入"}</small>
                    </button>
                  );
                })}
              </div>
            </section>
          )}

          {(showCreate || editingId) && canEdit && (
            <section className="studio-editor-card" aria-label={showCreate ? "新增教室 AI 伙伴" : "编辑教室伙伴"}>
              <header className="studio-editor-head">
                <strong>{showCreate ? "新增 3D 教室 AI 伙伴" : `编辑「${formName || editingId}」`}</strong>
                <button
                  type="button"
                  className="text-button"
                  onClick={() => {
                    setShowCreate(false);
                    setEditingId(null);
                  }}
                >
                  <X size={14} /> 取消
                </button>
              </header>

              <div className="studio-form-grid">
                <label>
                  伙伴称呼
                  <input
                    type="text"
                    maxLength={24}
                    placeholder="如：环创策划师、家园沟通官"
                    value={formName}
                    onChange={(e) => setFormName(e.target.value)}
                  />
                </label>
                <label>
                  职责分工
                  <input
                    type="text"
                    maxLength={60}
                    placeholder="如：低结构材料与环境支持建议"
                    value={formTitle}
                    onChange={(e) => setFormTitle(e.target.value)}
                  />
                </label>
                <label>
                  指定模型（可选）
                  <select value={formModel} onChange={(e) => setFormModel(e.target.value)}>
                    <option value="">跟随系统默认模型</option>
                    {providers.map((p) => (
                      <option key={p.id} value={p.choice_id}>
                        {p.name} ({p.model_id}) · 自定义 API
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  3D 角色造型
                  <select
                    value={formStyle}
                    onChange={(e) => setFormStyle(e.target.value as StudioAgent["avatar_style"])}
                  >
                    {AGENT_STYLE_OPTIONS.map((opt) => (
                      <option key={opt.id} value={opt.id}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <div className="studio-swatch-row">
                <span>服装陶瓷色调</span>
                <div>
                  {AGENT_AVATAR_SWATCHES.map((sw) => (
                    <button
                      key={sw.hex}
                      type="button"
                      title={sw.label}
                      aria-label={sw.label}
                      aria-pressed={formColor === sw.hex}
                      className={formColor === sw.hex ? "chosen" : ""}
                      style={{ background: sw.hex }}
                      onClick={() => setFormColor(sw.hex)}
                    />
                  ))}
                </div>
              </div>

              <label className="studio-full-field">
                系统提示词（直接决定该伙伴的专业风格与回答规则）
                <textarea
                  rows={5}
                  value={formPrompt}
                  onChange={(e) => setFormPrompt(e.target.value)}
                  placeholder="描述该伙伴的角色定位、观察重点、回应语气和输出格式……"
                />
              </label>

              <div className="studio-handoff-picker">
                <span>协作交接给（勾选下游伙伴，发起协作时可自动串联）</span>
                <div className="studio-check-pills">
                  {activeAgents
                    .filter((a) => a.id !== editingId)
                    .map((target) => {
                      const active = formHandoffs.includes(target.id);
                      return (
                        <button
                          key={target.id}
                          type="button"
                          aria-pressed={active}
                          className={active ? "active" : ""}
                          onClick={() => toggleHandoff(target.id)}
                        >
                          {active && <Check size={12} />} {target.name}
                        </button>
                      );
                    })}
                </div>
              </div>

              <div className="button-row">
                <button
                  type="button"
                  className="button primary"
                  disabled={busy}
                  onClick={showCreate ? submitCreate : submitEdit}
                >
                  {busy && <Loader2 size={14} className="spin" />}
                  {showCreate ? "加入 3D 教室" : "保存修改"}
                </button>
              </div>
            </section>
          )}

          <div className="studio-agent-grid">
            {activeAgents.map((agent) => (
              <article key={agent.id} className="studio-agent-card">
                <header>
                  <span className="studio-agent-dot" style={{ background: agent.avatar_color }} />
                  <div>
                    <strong>
                      {agent.name}
                      {!agent.is_builtin && <em>自定义</em>}
                      {agent.is_builtin && agent.has_custom_prompt && <em>已改提示词</em>}
                    </strong>
                    <small>{agent.title}</small>
                  </div>
                </header>
                {agent.handoff_to.length > 0 && (
                  <p className="studio-agent-handoff">
                    <GitBranch size={12} /> 协作下游：
                    {agent.handoff_to.map((hid) => byId.get(hid)?.name || hid).join("、")}
                  </p>
                )}
                {agent.model_id && (
                  <p className="studio-agent-model">
                    模型：{providers.find((p) => p.choice_id === agent.model_id)?.name || agent.model_id}
                  </p>
                )}
                <footer className="studio-agent-actions">
                  {canEdit && (
                    <button
                      type="button"
                      className="text-button"
                      onClick={() => setEditingId(agent.id)}
                    >
                      <Edit3 size={13} /> 编辑提示词
                    </button>
                  )}
                  <button
                    type="button"
                    className="text-button"
                    onClick={() => applyChainFromAgent(agent.id)}
                  >
                    <Sparkles size={13} /> 发起协作
                  </button>
                  {canEdit && (
                    <button
                      type="button"
                      className="text-button danger"
                      disabled={busy}
                      onClick={() => handleRemove(agent)}
                    >
                      <Trash2 size={13} /> {agent.is_builtin ? "移出" : "删除"}
                    </button>
                  )}
                </footer>
              </article>
            ))}
          </div>

          {hiddenBuiltins.length > 0 && canEdit && (
            <div className="studio-hidden-bar">
              <span>已暂时移出教室的内置伙伴：</span>
              {hiddenBuiltins.map((agent) => (
                <button
                  key={agent.id}
                  type="button"
                  className="button small"
                  disabled={busy}
                  onClick={() => handleRestore(agent)}
                >
                  <RotateCcw size={12} /> 恢复 {agent.name}
                </button>
              ))}
            </div>
          )}
        </>
      )}

      {tab === "collaborate" && (
        <div className="studio-collab-wrap">
          <p className="muted">
            选定 2～5 位教室伙伴组成接力链，前一位伙伴的专业输出会自动交接给下一位，同时在 3D 教室触发飞信交接动画。
          </p>

          <div className="studio-chain-builder">
            <small>当前协作接力顺序（点击下方伙伴增减，最多 5 位）</small>
            <div className="studio-chain-flow">
              {chain.map((id, idx) => {
                const ag = byId.get(id);
                if (!ag) return null;
                return (
                  <span key={`${id}-${idx}`} className="studio-chain-node">
                    {idx > 0 && <ArrowRight size={13} className="chain-arrow" />}
                    <span className="chain-pill">
                      <i style={{ background: ag.avatar_color }} />
                      <b>{idx + 1}. {ag.name}</b>
                      <button
                        type="button"
                        aria-label={`移出 ${ag.name}`}
                        onClick={() => setChain((prev) => prev.filter((_, n) => n !== idx))}
                      >
                        <X size={11} />
                      </button>
                    </span>
                  </span>
                );
              })}
              {chain.length === 0 && <span className="muted">请从下方点选至少 1 位伙伴</span>}
            </div>

            <div className="studio-check-pills">
              {activeAgents.map((ag) => {
                const inChain = chain.includes(ag.id);
                return (
                  <button
                    key={ag.id}
                    type="button"
                    className={inChain ? "active" : ""}
                    disabled={!inChain && chain.length >= 5}
                    onClick={() =>
                      setChain((prev) =>
                        prev.includes(ag.id) ? prev.filter((x) => x !== ag.id) : [...prev, ag.id].slice(0, 5),
                      )
                    }
                  >
                    {inChain ? <Check size={12} /> : <Plus size={12} />} {ag.name}
                  </button>
                );
              })}
            </div>
          </div>

          <label className="studio-full-field">
            协作任务说明
            <textarea
              rows={3}
              value={taskInput}
              onChange={(e) => setTaskInput(e.target.value)}
              placeholder="例如：本周美工区的彩色透明片特别受欢迎，请帮我梳理幼儿可能的学习线索、设计下周低结构延伸材料，并生成一段发给家长的温和周报。"
            />
          </label>

          <div className="studio-collab-controls">
            <label className="checkbox">
              <input
                type="checkbox"
                checked={useKnowledge}
                onChange={(e) => setUseKnowledge(e.target.checked)}
              />
              自动结合本班知识库资料
            </label>
            <button
              type="button"
              className="button primary"
              disabled={!canEdit || runningCollab || !chain.length || taskInput.trim().length < 2}
              onClick={handleRunCollaboration}
            >
              {runningCollab ? <Loader2 size={15} className="spin" /> : <Play size={14} />}
              {runningCollab ? "伙伴接力协作中…" : "启动多伙伴协作"}
            </button>
          </div>

          {collabResult && (
            <section className="studio-collab-result" aria-live="polite">
              {collabResult.error && (
                <p className="office-error" role="alert">
                  {collabResult.error}
                </p>
              )}
              {collabResult.knowledge_used.length > 0 && (
                <p className="studio-kb-used">
                  已参考知识库：{collabResult.knowledge_used.join("、")}
                </p>
              )}
              <ol className="studio-collab-steps">
                {collabResult.steps.map((step, idx) => (
                  <li key={`${step.agent_id}-${idx}`}>
                    <header>
                      <strong>
                        第 {idx + 1} 棒 · {step.agent_name}
                      </strong>
                      <small>
                        {step.title} · {step.model}
                        {step.duration_ms > 0 ? ` · ${(step.duration_ms / 1000).toFixed(1)}s` : ""}
                      </small>
                    </header>
                    <p>{step.output}</p>
                    {step.handoff_to_name && (
                      <footer>
                        <ArrowRight size={12} /> 已交接给下一棒：{step.handoff_to_name}
                      </footer>
                    )}
                  </li>
                ))}
              </ol>
              {collabResult.final_output && (
                <div className="button-row">
                  <button
                    type="button"
                    className={`button small ${copiedFinal ? "copied" : ""}`}
                    onClick={async () => {
                      try {
                        await navigator.clipboard.writeText(collabResult.final_output || "");
                        setCopiedFinal(true);
                        notice("已复制最终协作成果");
                        window.setTimeout(() => setCopiedFinal(false), 1800);
                      } catch {
                        notice("请手动选中文字复制", true);
                      }
                    }}
                  >
                    {copiedFinal ? <Check size={14} /> : <Copy size={14} />}
                    {copiedFinal ? "已复制" : "复制最终协作成果"}
                  </button>
                </div>
              )}
            </section>
          )}
        </div>
      )}
    </div>
  );
}
