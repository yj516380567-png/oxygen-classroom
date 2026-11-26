import { useEffect, useState } from "react";
import {
  BookOpen,
  Check,
  Cpu,
  Database,
  Edit3,
  FileText,
  KeyRound,
  Loader2,
  Plus,
  RotateCcw,
  Trash2,
  Users,
  Wifi,
  X,
} from "lucide-react";
import { api, Child, Observation } from "./api";
import { Dialog } from "./visuals";
import { WorkspaceData } from "./WorkspaceData";
import { AgentStudioPanel } from "./AgentStudioPanel";
import {
  createCustomProvider,
  createKnowledgeEntry,
  type CustomModelProvider,
  deleteCustomProvider,
  deleteKnowledgeEntry,
  loadClassAgents,
  loadCustomProviders,
  readLocalCustomKnowledge,
  readLocalHiddenKnowledge,
  resetRolePrompt,
  restoreHiddenKnowledge,
  saveRolePrompt,
  testCustomProvider,
} from "./studioStore";

export type WorkspaceTool = {
  kind: "knowledge" | "models" | "prompts" | "agents" | "data";
  role?: string;
  tab?: "manage" | "collaborate";
};
export type ModelSelection = Partial<Record<ModelRole, string>> & {
  _efforts?: Partial<Record<ModelRole, string>>;
  _default_efforts?: Partial<Record<ModelRole, string>>;
};
type ModelRole = "media" | "notice" | "guidance" | "daily" | "research";
export type ModelCapability = "observation" | "daily" | "research";
type Catalog = {
  choices: { id: string; title: string; modalities: string[]; efforts: string[]; default: boolean; custom?: boolean }[];
  defaults: Record<ModelRole, string>;
  efforts: Record<ModelRole, string>;
  providers: { text: string; vision: string };
  message: string;
  preferences: ModelSelection;
  editable: boolean;
};
type KnowledgeItem = {
  id: string;
  title: string;
  body: string;
  source: string;
  locator?: string;
  version: string;
  url?: string;
  group?: string;
  stages: string[];
  custom?: boolean;
  editable?: boolean;
};
type Knowledge = {
  compass: KnowledgeItem[];
  guidance: KnowledgeItem[];
  methods: KnowledgeItem[];
  books: KnowledgeItem[];
  hidden_count?: number;
  editable?: boolean;
};
type Prompt = {
  id: string;
  name: string;
  title: string;
  engine: string;
  inputs: string;
  prompt_text: string;
  source_text?: string;
  bindings?: Record<string, string>;
  joint_order?: string;
  has_custom_prompt?: boolean;
  is_builtin?: boolean;
};
type Prompts = { version: string; note: string; execution_rules: string; roles: Prompt[]; editable?: boolean };

const tools = [
  { kind: "agents", label: "伙伴与协作", icon: Users },
  { kind: "models", label: "模型与 API", icon: Cpu },
  { kind: "prompts", label: "提示词", icon: FileText },
  { kind: "knowledge", label: "知识库", icon: BookOpen },
  { kind: "data", label: "数据管理", icon: Database },
] as const;

const categories = [
  ["compass", "罗盘观测点"],
  ["guidance", "教育部保教资料"],
  ["methods", "学习故事方法"],
  ["books", "专业书目"],
] as const;

const roleLabels: Record<string, string> = {
  media: "媒师傅",
  notice: "实师傅",
  guidance: "识主任＋励主任",
  recognize: "识主任",
  respond: "励主任",
  daily: "日志老师",
  research: "教研老师",
};

const API_PRESETS = [
  { label: "DeepSeek", name: "DeepSeek-V3", base_url: "https://api.deepseek.com/v1", model_id: "deepseek-chat", vision: false },
  { label: "通义千问", name: "通义千问 Plus", base_url: "https://dashscope.aliyuncs.com/compatible-mode/v1", model_id: "qwen-plus", vision: false },
  { label: "Kimi 月之暗面", name: "Kimi k2", base_url: "https://api.moonshot.cn/v1", model_id: "moonshot-v1-8k", vision: false },
  { label: "本地 Ollama", name: "本地 Ollama", base_url: "http://127.0.0.1:11434/v1", model_id: "qwen2.5:7b", vision: false },
] as const;

const efforts: Record<string, string> = { minimal: "最低", low: "低", medium: "中", high: "高", xhigh: "很高", max: "最高" };
const taskRoles: Record<ModelCapability, ModelRole[]> = {
  observation: ["media", "notice", "guidance"],
  daily: ["daily"],
  research: ["research"],
};

export function hasVisualFiles(files: File[]) {
  return files.some((file) =>
    file.type ? /^(image|video)\//.test(file.type) : /\.(mp4|mov|jpg|jpeg|png|webp)$/i.test(file.name),
  );
}

export function actualModel(provider?: { model?: string; reasoning_effort?: string }) {
  if (!provider?.model) return "";
  const effort = provider.reasoning_effort;
  return effort ? `${provider.model} · ${efforts[effort] || effort}` : provider.model;
}

export function observationModels(observation: Observation) {
  const provider = observation.provenance.provider_responses;
  return {
    media: actualModel(observation.provenance.shared_evidence_provider),
    notice: actualModel(provider?.notice),
    guidance: [...new Set([actualModel(provider?.recognize), actualModel(provider?.respond)].filter(Boolean))].join(" / "),
  };
}

export function WorkspaceToolButtons({ onOpen }: { onOpen: (tool: WorkspaceTool) => void }) {
  return (
    <nav className="workspace-tools-strip" aria-label="工作台资料和配置">
      {tools.map(({ kind, label, icon: Icon }) => (
        <button type="button" key={kind} onClick={() => onOpen({ kind })}>
          <Icon size={15} />
          {label}
        </button>
      ))}
    </nav>
  );
}

function useToolData<T>(path: string) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let alive = true;
    setData(null);
    setError("");
    api<T>(path)
      .then((value) => {
        if (alive) setData(value);
      })
      .catch((reason) => {
        if (alive) setError((reason as Error).message);
      });
    return () => {
      alive = false;
    };
  }, [path, attempt]);
  return { data, error, retry: () => setAttempt((value) => value + 1) };
}

function Loading({ error, retry }: { error: string; retry: () => void }) {
  return error ? (
    <p role="alert">
      {error}{" "}
      <button type="button" className="text-button" onClick={retry}>
        重试
      </button>
    </p>
  ) : (
    <p role="status">正在读取…</p>
  );
}

export function WorkspaceToolPanel({
  tool,
  classId,
  children,
  canEdit = true,
  onClose,
  onAgentsChanged,
  onSimulateHandoffs,
  notice,
}: {
  tool: WorkspaceTool;
  classId: string;
  children: Child[];
  canEdit?: boolean;
  onClose: () => void;
  onAgentsChanged?: () => void;
  onSimulateHandoffs?: (pairs: { source: string; target: string }[]) => void;
  notice: (message: string, error?: boolean) => void;
}) {
  const path = `/office/${tool.kind}?class_id=${encodeURIComponent(classId)}`;
  const meta = tools.find((link) => link.kind === tool.kind) || tools[0];
  const subtitles: Partial<Record<WorkspaceTool["kind"], string>> = {
    models: "接入任意 OpenAI 兼容自定义模型 API，并为各岗位设置默认模型。",
    agents: "自由添加或移除 3D 教室 AI 伙伴，设定提示词与多伙伴接力协作。",
    prompts: "随时在线修改各岗位提示词，支持一键恢复系统原版。",
    knowledge: "随时为本班添加园本/班本知识条目，或移出不需要的条目。",
  };
  return (
    <Dialog title={meta.label} subtitle={subtitles[tool.kind]} onClose={onClose} wide>
      <section className="dialog-body workspace-tool-panel">
        {tool.kind === "knowledge" && (
          <KnowledgePanel path={path} classId={classId} canEdit={canEdit} notice={notice} />
        )}
        {tool.kind === "models" && (
          <ModelsPanel path={path} classId={classId} canEdit={canEdit} notice={notice} />
        )}
        {tool.kind === "prompts" && (
          <PromptsPanel
            path={path}
            classId={classId}
            initialRole={tool.role}
            canEdit={canEdit}
            onAgentsChanged={onAgentsChanged}
            notice={notice}
          />
        )}
        {tool.kind === "agents" && (
          <AgentStudioPanel
            classId={classId}
            canEdit={canEdit}
            initialAgentId={tool.role}
            initialTab={tool.tab}
            onAgentsChanged={onAgentsChanged}
            onSimulateHandoffs={onSimulateHandoffs}
            notice={notice}
          />
        )}
        {tool.kind === "data" && <WorkspaceData classId={classId} children={children} notice={notice} />}
      </section>
    </Dialog>
  );
}

// =============================================================================
// Knowledge Base Panel (Add / Delete / Restore Hidden)
// =============================================================================

function KnowledgePanel({
  path,
  classId,
  canEdit,
  notice,
}: {
  path: string;
  classId: string;
  canEdit: boolean;
  notice: (message: string, error?: boolean) => void;
}) {
  const { data, error, retry } = useToolData<Knowledge>(path);
  const [category, setCategory] = useState<"compass" | "guidance" | "methods" | "books">("compass");
  const [query, setQuery] = useState("");
  const [showAdd, setShowAdd] = useState(false);
  const [busy, setBusy] = useState(false);
  const [localTick, setLocalTick] = useState(0);

  // Add knowledge form
  const [kbTitle, setKbTitle] = useState("");
  const [kbCategory, setKbCategory] = useState<"compass" | "guidance" | "methods" | "books">("guidance");
  const [kbGroup, setKbGroup] = useState("班本资料");
  const [kbBody, setKbBody] = useState("");
  const [kbSource, setKbSource] = useState("本班教研积累");
  const [kbStages, setKbStages] = useState<string[]>(["respond", "research"]);

  if (!data) return <Loading error={error} retry={retry} />;

  // Merge any local-only fallback entries seamlessly
  void localTick;
  const localCustoms = readLocalCustomKnowledge(classId);
  const localHidden = new Set(readLocalHiddenKnowledge(classId));

  const mergedByCategory = (key: "compass" | "guidance" | "methods" | "books"): KnowledgeItem[] => {
    const serverItems = (data[key] || []).filter((item) => !localHidden.has(item.id));
    const existingIds = new Set(serverItems.map((i) => i.id));
    const extras = localCustoms.filter((c) => c.category === key && !existingIds.has(c.id));
    return [...extras, ...serverItems];
  };

  const hiddenTotal = (data.hidden_count || 0) + localHidden.size;
  const search = query.trim().toLowerCase();
  const items = mergedByCategory(category).filter((item) =>
    [item.title, item.body, item.source, item.group].some((value) => value?.toLowerCase().includes(search)),
  );
  const allowEdit = canEdit && data.editable !== false;

  async function handleAdd() {
    if (!kbTitle.trim() || kbBody.trim().length < 2) {
      notice("请填写知识条目标题与核心内容", true);
      return;
    }
    setBusy(true);
    try {
      await createKnowledgeEntry(classId, {
        category: kbCategory,
        title: kbTitle.trim(),
        group: kbGroup.trim() || "班本资料",
        body: kbBody.trim(),
        source: kbSource.trim() || "本班教研积累",
        stages: kbStages,
      });
      setKbTitle("");
      setKbBody("");
      setShowAdd(false);
      setCategory(kbCategory);
      setLocalTick((n) => n + 1);
      retry();
      notice("已添加新的知识库条目");
    } catch (err) {
      notice((err as Error).message || "添加知识条目失败", true);
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete(item: KnowledgeItem) {
    setBusy(true);
    try {
      const res = await deleteKnowledgeEntry(classId, item.id);
      setLocalTick((n) => n + 1);
      retry();
      notice(res.hidden_builtin ? `已将「${item.title}」移出本班知识库，可随时恢复` : `已删除自定义知识条目「${item.title}」`);
    } catch (err) {
      notice((err as Error).message || "删除失败", true);
    } finally {
      setBusy(false);
    }
  }

  async function handleRestoreHidden() {
    setBusy(true);
    try {
      await restoreHiddenKnowledge(classId);
      setLocalTick((n) => n + 1);
      retry();
      notice("已恢复本班隐藏的内置知识条目");
    } catch (err) {
      notice((err as Error).message || "恢复失败", true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div className="studio-section-bar">
        <nav className="workspace-tool-tabs" aria-label="知识分类">
          {categories.map(([key, label]) => (
            <button
              type="button"
              key={key}
              aria-pressed={category === key}
              onClick={() => {
                setCategory(key);
                setQuery("");
              }}
            >
              {label} <small>{mergedByCategory(key).length}</small>
            </button>
          ))}
        </nav>
        {allowEdit && (
          <button
            type="button"
            className="button primary small"
            onClick={() => {
              setKbCategory(category);
              setShowAdd((v) => !v);
            }}
          >
            {showAdd ? <X size={14} /> : <Plus size={14} />}
            {showAdd ? "收起" : "添加知识条目"}
          </button>
        )}
      </div>

      {showAdd && allowEdit && (
        <section className="studio-editor-card" aria-label="添加自定义知识库条目">
          <div className="studio-form-grid">
            <label>
              条目标题
              <input
                type="text"
                maxLength={120}
                placeholder="如：本班建构区低结构材料支持要点"
                value={kbTitle}
                onChange={(e) => setKbTitle(e.target.value)}
              />
            </label>
            <label>
              所属分类
              <select
                value={kbCategory}
                onChange={(e) => setKbCategory(e.target.value as typeof kbCategory)}
              >
                {categories.map(([k, lbl]) => (
                  <option key={k} value={k}>
                    {lbl}
                  </option>
                ))}
              </select>
            </label>
            <label>
              分组标签
              <input
                type="text"
                maxLength={60}
                placeholder="如：班本课程 / 环创指南"
                value={kbGroup}
                onChange={(e) => setKbGroup(e.target.value)}
              />
            </label>
            <label>
              出处来源
              <input
                type="text"
                maxLength={120}
                placeholder="如：园本教研手册 / 3-6岁指南"
                value={kbSource}
                onChange={(e) => setKbSource(e.target.value)}
              />
            </label>
          </div>
          <label className="studio-full-field">
            核心内容（AI 伙伴与多伙伴协作时会自动参考）
            <textarea
              rows={3}
              value={kbBody}
              onChange={(e) => setKbBody(e.target.value)}
              placeholder="输入具体的观察要点、回应话术、园本课程理念或材料支持建议……"
            />
          </label>
          <div className="studio-handoff-picker">
            <span>适用岗位</span>
            <div className="studio-check-pills">
              {(["recognize", "respond", "research", "daily", "notice"] as const).map((st) => {
                const active = kbStages.includes(st);
                return (
                  <button
                    key={st}
                    type="button"
                    aria-pressed={active}
                    className={active ? "active" : ""}
                    onClick={() =>
                      setKbStages((prev) =>
                        prev.includes(st) ? prev.filter((x) => x !== st) : [...prev, st],
                      )
                    }
                  >
                    {active && <Check size={12} />} {roleLabels[st] || st}
                  </button>
                );
              })}
            </div>
          </div>
          <div className="button-row">
            <button type="button" className="button primary" disabled={busy} onClick={handleAdd}>
              {busy && <Loader2 size={14} className="spin" />} 保存到知识库
            </button>
          </div>
        </section>
      )}

      <div className="tool-search-wrap">
        <input
          aria-label="搜索当前知识分类"
          placeholder="搜索条目或出处"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape" && query) {
              e.stopPropagation();
              setQuery("");
            }
          }}
        />
        {query && (
          <button type="button" className="search-clear" aria-label="清空搜索" onClick={() => setQuery("")}>
            <X size={14} />
          </button>
        )}
      </div>

      {hiddenTotal > 0 && allowEdit && (
        <div className="studio-hidden-bar">
          <span>当前本班已隐藏 {hiddenTotal} 条系统内置知识条目</span>
          <button type="button" className="button small" disabled={busy} onClick={handleRestoreHidden}>
            <RotateCcw size={12} /> 全部恢复
          </button>
        </div>
      )}

      {!items.length && <p className="muted">当前分类没有匹配条目。</p>}
      <div className="workspace-reference-list">
        {items.map((item) => (
          <details key={item.id}>
            <summary>
              <span className="kb-summary-text">
                {item.custom && <em className="studio-pill-badge">自定义</em>}
                {item.group && <small>{item.group} · </small>}
                {item.title}
              </span>
            </summary>
            <p>{item.body}</p>
            <small>
              适用岗位 {item.stages.map((stage) => roleLabels[stage] || stage).join("、") || "通用"} · {item.version}
            </small>
            <div className="kb-item-foot">
              <p>
                {item.locator && (
                  <>
                    {item.locator}
                    <br />
                  </>
                )}
                {item.url ? (
                  <a href={item.url} target="_blank" rel="noreferrer">
                    {item.source}
                  </a>
                ) : (
                  item.source
                )}
              </p>
              {allowEdit && (
                <button
                  type="button"
                  className="text-button danger"
                  disabled={busy}
                  onClick={() => handleDelete(item)}
                >
                  <Trash2 size={13} /> {item.custom ? "删除条目" : "移出本班"}
                </button>
              )}
            </div>
          </details>
        ))}
      </div>
    </>
  );
}

// =============================================================================
// Models & Custom OpenAI-Compatible API Panel
// =============================================================================

function ModelsPanel({
  path,
  classId,
  canEdit,
  notice,
}: {
  path: string;
  classId: string;
  canEdit: boolean;
  notice: (message: string, error?: boolean) => void;
}) {
  const { data, error, retry } = useToolData<Catalog>(path);
  const [draft, setDraft] = useState<ModelSelection | null>(null);
  const [busy, setBusy] = useState(false);

  // Custom API providers state
  const [providers, setProviders] = useState<CustomModelProvider[]>([]);
  const [providersLocalOnly, setProvidersLocalOnly] = useState(false);
  const [providersError, setProvidersError] = useState("");
  const [showAddApi, setShowAddApi] = useState(false);
  const [apiName, setApiName] = useState("");
  const [apiUrl, setApiUrl] = useState("");
  const [apiModelId, setApiModelId] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [apiVision, setApiVision] = useState(false);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [testResults, setTestResults] = useState<Record<string, { ok: boolean; msg: string }>>({});

  async function refreshProviders() {
    setProvidersError("");
    try {
      const res = await loadCustomProviders(classId);
      setProviders(res.providers);
      setProvidersLocalOnly(res.localOnly);
    } catch (err) {
      setProvidersError((err as Error).message || "读取自定义 API 列表失败");
    }
  }

  useEffect(() => {
    void refreshProviders();
  }, [classId]);

  if (!data) return <Loading error={error} retry={retry} />;

  const allowEdit = canEdit && data.editable;

  // Merge locally-saved custom API choices into catalog preview if backend hasn't restarted yet
  const existingChoiceIds = new Set(data.choices.map((c) => c.id));
  const extraChoices = providers
    .filter((p) => p.enabled && !existingChoiceIds.has(p.choice_id))
    .map((p) => ({
      id: p.choice_id,
      title: `${p.name} (${p.model_id}) · 自定义 API`,
      default: false,
      modalities: p.supports_vision ? ["text", "image"] : ["text"],
      efforts: [] as string[],
      custom: true,
    }));
  const mergedCatalog: Catalog = {
    ...data,
    choices: [...extraChoices, ...data.choices],
  };

  async function handleAddApi() {
    if (!apiName.trim() || !apiUrl.trim() || !apiModelId.trim()) {
      notice("请完整填写模型名称、API Base URL 与 Model ID", true);
      return;
    }
    setBusy(true);
    try {
      const res = await createCustomProvider(classId, {
        name: apiName.trim(),
        base_url: apiUrl.trim(),
        api_key: apiKey.trim(),
        model_id: apiModelId.trim(),
        supports_vision: apiVision,
      });
      setApiName("");
      setApiUrl("");
      setApiModelId("");
      setApiKey("");
      setApiVision(false);
      setShowAddApi(false);
      await refreshProviders();
      retry();
      notice(
        res.localOnly
          ? `已暂存「${res.provider.name}」元数据（重启后端服务后即可安全保存密钥并实时调用）`
          : `已接入自定义模型「${res.provider.name}」，现在可分配给任意岗位`,
      );
    } catch (err) {
      notice((err as Error).message || "接入自定义 API 失败", true);
    } finally {
      setBusy(false);
    }
  }

  async function handleTestApi(p: CustomModelProvider) {
    setTestingId(p.id);
    try {
      const res = await testCustomProvider(p.id);
      if (res.ok) {
        setTestResults((prev) => ({
          ...prev,
          [p.id]: { ok: true, msg: `连通正常 · ${res.latency_ms}ms · ${res.model || p.model_id}` },
        }));
        notice(`「${p.name}」连通测试通过（${res.latency_ms}ms）`);
      } else {
        setTestResults((prev) => ({
          ...prev,
          [p.id]: { ok: false, msg: res.error || "连接失败" },
        }));
        notice(res.error || "连通测试未通过", true);
      }
    } catch (err) {
      const msg = (err as Error).message || "测试请求失败";
      setTestResults((prev) => ({ ...prev, [p.id]: { ok: false, msg } }));
      notice(msg, true);
    } finally {
      setTestingId(null);
    }
  }

  async function handleDeleteApi(p: CustomModelProvider) {
    setBusy(true);
    try {
      await deleteCustomProvider(classId, p.id);
      await refreshProviders();
      retry();
      notice(`已移除自定义模型「${p.name}」`);
    } catch (err) {
      notice((err as Error).message || "删除失败", true);
    } finally {
      setBusy(false);
    }
  }

  async function save() {
    setBusy(true);
    try {
      await api(`/office/model-preferences?class_id=${encodeURIComponent(classId)}`, {
        method: "PUT",
        body: JSON.stringify({ selection: draft || {} }),
      });
      setDraft(null);
      notice("已保存本班的个人默认配置");
      retry();
    } catch (reason) {
      notice((reason as Error).message, true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="models-studio-stack">
      <section className="custom-api-section" aria-label="自定义模型 API 接入">
        <div className="studio-section-bar">
          <div>
            <h3>
              <KeyRound size={15} /> 自定义模型 API 接入（OpenAI 兼容）
            </h3>
            <p className="muted">
              支持接入 DeepSeek、通义千问、Kimi、OpenAI、中转站或本地 Ollama，密钥在服务端加密存储并脱敏展示。
            </p>
          </div>
          {allowEdit && (
            <button
              type="button"
              className="button primary small"
              onClick={() => setShowAddApi((v) => !v)}
            >
              {showAddApi ? <X size={14} /> : <Plus size={14} />}
              {showAddApi ? "收起" : "接入自定义 API"}
            </button>
          )}
        </div>

        {providersError && (
          <p className="office-error" role="alert">
            {providersError}{" "}
            <button type="button" className="text-button" onClick={() => void refreshProviders()}>
              重试
            </button>
          </p>
        )}

        {providersLocalOnly && (
          <p className="studio-local-hint" role="status">
            当前后台进程尚未重启，自定义 API 仅作前端预览（出于安全，明文密钥不会写入浏览器缓存）；重启后端后即启用服务端加密存储与真实调用。
          </p>
        )}

        {showAddApi && allowEdit && (
          <div className="studio-editor-card">
            <div className="studio-presets-row">
              <span>一键填入常用模板：</span>
              {API_PRESETS.map((preset) => (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() => {
                    setApiName(preset.name);
                    setApiUrl(preset.base_url);
                    setApiModelId(preset.model_id);
                    setApiVision(preset.vision);
                  }}
                >
                  {preset.label}
                </button>
              ))}
            </div>
            <div className="studio-form-grid">
              <label>
                显示名称
                <input
                  type="text"
                  maxLength={80}
                  placeholder="如：DeepSeek-V3 / 园内大模型"
                  value={apiName}
                  onChange={(e) => setApiName(e.target.value)}
                />
              </label>
              <label>
                Model ID
                <input
                  type="text"
                  maxLength={140}
                  placeholder="如：deepseek-chat / qwen-plus / gpt-4o"
                  value={apiModelId}
                  onChange={(e) => setApiModelId(e.target.value)}
                />
              </label>
              <label>
                API Base URL（OpenAI 兼容）
                <input
                  type="url"
                  maxLength={360}
                  placeholder="https://api.deepseek.com/v1"
                  value={apiUrl}
                  onChange={(e) => setApiUrl(e.target.value)}
                />
              </label>
              <label>
                API Key（本地 Ollama 可留空）
                <input
                  type="password"
                  autoComplete="new-password"
                  placeholder="sk-..."
                  value={apiKey}
                  onChange={(e) => setApiKey(e.target.value)}
                />
              </label>
            </div>
            <label className="checkbox">
              <input
                type="checkbox"
                checked={apiVision}
                onChange={(e) => setApiVision(e.target.checked)}
              />
              该模型支持图片理解（可用于媒师傅素材识图）
            </label>
            <div className="button-row">
              <button type="button" className="button primary" disabled={busy} onClick={handleAddApi}>
                {busy && <Loader2 size={14} className="spin" />} 保存自定义接口
              </button>
            </div>
          </div>
        )}

        {providers.length > 0 ? (
          <ul className="custom-api-list">
            {providers.map((p) => {
              const testRes = testResults[p.id];
              return (
                <li key={p.id}>
                  <div className="custom-api-info">
                    <strong>
                      {p.name} <code>{p.model_id}</code>
                      {p.supports_vision && <em className="studio-pill-badge">支持识图</em>}
                    </strong>
                    <small>
                      {p.base_url} · 密钥：{p.has_key ? p.api_key_masked : "无密钥（本地模型）"}
                    </small>
                    {testRes && (
                      <p className={testRes.ok ? "api-test-ok" : "api-test-err"}>{testRes.msg}</p>
                    )}
                  </div>
                  {allowEdit && (
                    <div className="custom-api-actions">
                      <button
                        type="button"
                        className="button small"
                        disabled={testingId === p.id}
                        onClick={() => handleTestApi(p)}
                      >
                        {testingId === p.id ? <Loader2 size={13} className="spin" /> : <Wifi size={13} />}
                        测试连通
                      </button>
                      <button
                        type="button"
                        className="text-button danger"
                        disabled={busy}
                        onClick={() => handleDeleteApi(p)}
                      >
                        <Trash2 size={13} /> 删除
                      </button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="muted">尚未接入自定义 API，当前使用系统内置模型。点击右上角「接入自定义 API」即可扩展。</p>
        )}
      </section>

      <div className="studio-divider" />

      <section>
        <h3>我的岗位默认配置</h3>
        <ModelRows
          data={mergedCatalog}
          roles={Object.values(taskRoles).flat()}
          visual
          disabled={busy || !allowEdit}
          selection={draft ?? mergedCatalog.preferences}
          onChange={setDraft}
        />
        {mergedCatalog.message && (
          <p>
            {mergedCatalog.message}{" "}
            <button type="button" className="text-button" onClick={retry}>
              重新读取
            </button>
          </p>
        )}
        {allowEdit && (
          <div className="button-row">
            <button className="button" disabled={busy} onClick={() => setDraft({})}>
              恢复系统默认
            </button>
            <button className="button primary" disabled={busy || draft === null} onClick={save}>
              保存默认配置
            </button>
          </div>
        )}
      </section>
    </div>
  );
}

// =============================================================================
// Editable Prompts Panel (Inline Save + Reset to System Default + Custom Agents)
// =============================================================================

function PromptsPanel({
  path,
  classId,
  initialRole,
  canEdit,
  onAgentsChanged,
  notice,
}: {
  path: string;
  classId: string;
  initialRole?: string;
  canEdit: boolean;
  onAgentsChanged?: () => void;
  notice: (message: string, error?: boolean) => void;
}) {
  const { data, error, retry } = useToolData<Prompts>(path);
  const [extraAgents, setExtraAgents] = useState<Prompt[]>([]);
  const [extraLocalOnly, setExtraLocalOnly] = useState(false);
  const [roleId, setRoleId] = useState(initialRole || "media");
  const [source, setSource] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draftText, setDraftText] = useState("");
  const [busy, setBusy] = useState(false);
  const [copiedKey, setCopiedKey] = useState("");

  useEffect(() => {
    let alive = true;
    loadClassAgents(classId)
      .then(({ agents, localOnly }) => {
        if (!alive) return;
        setExtraLocalOnly(localOnly);
        setExtraAgents(
          agents.map((a) => ({
            id: a.id,
            name: a.name,
            title: a.title,
            engine: a.engine,
            inputs: "教师交办任务、前序伙伴交接与本班知识库",
            prompt_text: a.prompt_text,
            has_custom_prompt: a.has_custom_prompt,
            is_builtin: a.is_builtin,
          })),
        );
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [classId, data]);

  useEffect(() => {
    if (!copiedKey) return;
    const timer = window.setTimeout(() => setCopiedKey(""), 1800);
    return () => window.clearTimeout(timer);
  }, [copiedKey]);

  if (!data) return <Loading error={error} retry={retry} />;

  // In server mode, `/office/prompts` is authoritative; only overlay local-preview edits when backend is un-restarted.
  const localMap = new Map(extraAgents.map((a) => [a.id, a]));
  const mergedRoles: Prompt[] = data.roles.map((r) => {
    if (!extraLocalOnly) return r;
    const ov = localMap.get(r.id);
    if (ov && ov.has_custom_prompt && ov.prompt_text) {
      return { ...r, name: ov.name || r.name, title: ov.title || r.title, prompt_text: ov.prompt_text, has_custom_prompt: true };
    }
    return r;
  });
  for (const extra of extraAgents) {
    if (!extra.is_builtin && !mergedRoles.some((r) => r.id === extra.id)) {
      mergedRoles.push(extra);
    }
  }

  const role = mergedRoles.find((item) => item.id === roleId) || mergedRoles[0];
  if (!role) return <p>暂无可查看的岗位提示词。</p>;

  const allowEdit = canEdit && data.editable !== false;
  const currentCopyKey = `${role.id}:${source ? "source" : "web"}`;
  const copied = copiedKey === currentCopyKey;
  const contents = (source && role.source_text) || role.prompt_text;

  function startEdit() {
    setSource(false);
    setDraftText(role.prompt_text);
    setEditing(true);
  }

  async function savePrompt() {
    if (draftText.trim().length < 4) {
      notice("提示词内容请至少填写 4 个字", true);
      return;
    }
    setBusy(true);
    try {
      await saveRolePrompt(classId, role.id, draftText.trim());
      setEditing(false);
      retry();
      onAgentsChanged?.();
      notice(`已保存「${role.name}」的提示词`);
    } catch (err) {
      notice((err as Error).message || "保存提示词失败", true);
    } finally {
      setBusy(false);
    }
  }

  async function resetPrompt() {
    setBusy(true);
    try {
      await resetRolePrompt(classId, role.id);
      setEditing(false);
      retry();
      onAgentsChanged?.();
      notice(`已恢复「${role.name}」的系统原版提示词`);
    } catch (err) {
      notice((err as Error).message || "恢复原版失败", true);
    } finally {
      setBusy(false);
    }
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(editing ? draftText : contents);
      setCopiedKey(currentCopyKey);
      notice("已复制提示词");
    } catch {
      notice("可以选中提示词文字复制", true);
    }
  }

  function download() {
    const body = mergedRoles
      .map((item) =>
        [item.name, item.inputs, item.source_text ? `扣子原文\n${item.source_text}` : "", `网页运行版\n${item.prompt_text}`]
          .filter(Boolean)
          .join("\n\n"),
      )
      .join("\n\n");
    const url = URL.createObjectURL(
      new Blob([`${data!.version}\n\n${data!.execution_rules}\n\n${body}`], { type: "text/plain;charset=utf-8" }),
    );
    const link = document.createElement("a");
    link.href = url;
    link.download = "见芽OPC-岗位提示词.txt";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return (
    <div className="workspace-prompts">
      <nav className="workspace-roles" aria-label="选择提示词岗位">
        {mergedRoles.map((item) => (
          <button
            key={item.id}
            type="button"
            aria-pressed={role.id === item.id}
            onClick={() => {
              setRoleId(item.id);
              setSource(false);
              setEditing(false);
            }}
          >
            {item.name}
            {item.has_custom_prompt && <em className="studio-pill-badge">已改</em>}
            <small>{item.title}</small>
          </button>
        ))}
      </nav>
      <section className="office-prompt-view">
        <header className="workspace-prompt-heading">
          <h3>
            {role.name} · {role.title}
            {role.has_custom_prompt && <em className="studio-pill-badge">班本自定义</em>}
          </h3>
          <small>{data.version}</small>
        </header>
        <p>接收 {role.inputs}</p>
        {role.source_text && !editing && (
          <nav className="workspace-tool-tabs" aria-label="提示词版本">
            <button type="button" aria-pressed={!source} onClick={() => setSource(false)}>
              {role.engine === "program" ? "程序规则" : "网页运行版"}
            </button>
            <button type="button" aria-pressed={source} onClick={() => setSource(true)}>
              扣子原文
            </button>
          </nav>
        )}
        {!source && role.joint_order && !editing && <p>{role.joint_order}</p>}
        {editing ? (
          <textarea
            className="prompt-live-editor"
            rows={12}
            value={draftText}
            aria-label={`编辑 ${role.name} 的提示词`}
            onChange={(e) => setDraftText(e.target.value)}
          />
        ) : (
          <pre>{contents}</pre>
        )}
        {!source && role.bindings && !editing && (
          <details>
            <summary>输入字段与交接</summary>
            <dl className="office-prompt-bindings">
              {Object.entries(role.bindings).map(([key, value]) => (
                <div key={key}>
                  <dt>{key}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
            </dl>
          </details>
        )}
        {!source && role.engine !== "program" && !editing && (
          <details>
            <summary>共同执行约定</summary>
            <p>{data.execution_rules}</p>
          </details>
        )}
        <div className="button-row">
          {allowEdit && !editing && (
            <button type="button" className="button primary" onClick={startEdit}>
              <Edit3 size={14} /> 编辑提示词
            </button>
          )}
          {allowEdit && editing && (
            <>
              <button type="button" className="button primary" disabled={busy} onClick={savePrompt}>
                {busy ? <Loader2 size={14} className="spin" /> : <Check size={14} />} 保存提示词
              </button>
              <button type="button" className="button" disabled={busy} onClick={() => setEditing(false)}>
                取消
              </button>
            </>
          )}
          {allowEdit && role.has_custom_prompt && role.is_builtin !== false && (
            <button type="button" className="button" disabled={busy} onClick={resetPrompt}>
              <RotateCcw size={14} /> 恢复系统原版
            </button>
          )}
          <button className={`button ${copied ? "copied" : ""}`} onClick={copy}>
            {copied && <Check size={14} />}
            {copied ? "已复制" : "复制当前内容"}
          </button>
          <button className="button" onClick={download}>
            下载全部提示词
          </button>
        </div>
      </section>
    </div>
  );
}

export function TaskModelFields({
  classId,
  capability,
  selection,
  onChange,
  visual = false,
  disabled = false,
  fullVideo = false,
}: {
  classId: string;
  capability: ModelCapability;
  selection: ModelSelection;
  onChange: (value: ModelSelection) => void;
  visual?: boolean;
  disabled?: boolean;
  fullVideo?: boolean;
}) {
  const [opened, setOpened] = useState(false);
  const roles: ModelRole[] = fullVideo ? ["media"] : taskRoles[capability];
  const count = roles.filter((role) => selection[role] || selection._efforts?.[role]).length;
  return (
    <details className="task-model-fields" onToggle={(event) => setOpened(event.currentTarget.open)}>
      <summary>
        本次模型 <small>{count ? `已选择 ${count} 个岗位` : "默认配置"}</small>
      </summary>
      {opened && (
        <ModelOptions
          classId={classId}
          roles={roles}
          selection={selection}
          visual={visual}
          disabled={disabled}
          onChange={onChange}
        />
      )}
    </details>
  );
}

function ModelOptions({
  classId,
  roles,
  selection,
  visual,
  disabled,
  onChange,
}: {
  classId: string;
  roles: ModelRole[];
  selection: ModelSelection;
  visual: boolean;
  disabled: boolean;
  onChange: (value: ModelSelection) => void;
}) {
  const { data, error, retry } = useToolData<Catalog>(`/office/models?class_id=${encodeURIComponent(classId)}`);
  if (!data) return <Loading error={error} retry={retry} />;
  return (
    <>
      <ModelRows
        data={data}
        roles={roles}
        selection={selection}
        inherited={data.preferences}
        visual={visual}
        disabled={disabled}
        onChange={onChange}
      />
      {data.message && (
        <p>
          {data.message}{" "}
          <button type="button" className="text-button" onClick={retry}>
            重新读取
          </button>
        </p>
      )}
    </>
  );
}

function ModelRows({
  data,
  roles,
  selection,
  inherited,
  visual,
  disabled,
  onChange,
}: {
  data: Catalog;
  roles: ModelRole[];
  selection: ModelSelection;
  inherited?: ModelSelection;
  visual: boolean;
  disabled: boolean;
  onChange: (value: ModelSelection) => void;
}) {
  return (
    <div className="task-model-options">
      {roles.map((role) => {
        const modality = role === "media" && visual ? "image" : "text";
        const provider = modality === "image" ? data.providers.vision : data.providers.text;
        const options = data.choices.filter(
          (model) => (model.custom || provider === "codex") && model.modalities.includes(modality),
        );
        const chosen = selection[role] || "";
        const inheritedModel = inherited?.[role] || data.defaults[role];
        const resolvedName = chosen || inheritedModel;
        const model = resolvedName
          ? options.find((item) => item.id === resolvedName)
          : options.find((item) => item.default) || options[0];
        const effort = selection._efforts?.[role] ?? "";
        const defaultEffort = inherited?._efforts?.[role] || data.efforts[role];
        const changeEffort = (value: string) => {
          const next = { ...selection, _efforts: { ...selection._efforts } };
          if (value || inherited?._efforts?.[role]) next._efforts[role] = value;
          else delete next._efforts[role];
          onChange(next);
        };
        return (
          <fieldset key={role} className="model-role-fields">
            <legend>{roleLabels[role]}</legend>
            <label>
              模型
              <select
                value={chosen}
                disabled={disabled || (!options.length && !chosen)}
                onChange={(event) => {
                  const value = event.target.value;
                  const next = { ...selection, _efforts: { ...selection._efforts } };
                  if (value) next[role] = value;
                  else delete next[role];
                  const selectedModel =
                    options.find((item) => item.id === (value || inheritedModel)) ||
                    (!value && !inheritedModel ? model : undefined);
                  if ((effort || inherited?._efforts?.[role]) && !selectedModel?.efforts.includes(effort || defaultEffort)) {
                    next._efforts[role] = "";
                  }
                  onChange(next);
                }}
              >
                <option value="">
                  {inherited ? "默认" : "系统默认"} · {inheritedModel || "账号默认模型"}
                </option>
                {chosen && !options.some((item) => item.id === chosen) && (
                  <option value={chosen} disabled>
                    {chosen} · 当前不可用
                  </option>
                )}
                {options.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.title}
                  </option>
                ))}
              </select>
            </label>
            <label>
              思考程度
              <select
                value={effort}
                disabled={disabled || !model?.efforts.length}
                onChange={(event) => changeEffort(event.target.value)}
              >
                <option value="">
                  默认 · {efforts[selection._efforts?.[role] === "" ? data.efforts[role] : defaultEffort] || defaultEffort}
                </option>
                {effort && !model?.efforts.includes(effort) && (
                  <option value={effort} disabled>
                    {effort} · 当前不可用
                  </option>
                )}
                {model?.efforts.map((value) => (
                  <option key={value} value={value}>
                    {efforts[value] || value}
                  </option>
                ))}
              </select>
            </label>
            {!options.length && (
              <small>{provider === "codex" ? "当前账号没有返回适用模型，可上方接入自定义 API" : "此岗位由后台模型提供，也可上方接入自定义 API"}</small>
            )}
          </fieldset>
        );
      })}
    </div>
  );
}

export function TaskModelReceipt({
  selection,
  snapshot,
  actual,
}: {
  selection?: ModelSelection;
  snapshot?: ModelSelection;
  actual?: Record<string, string>;
}) {
  const configured = { ...selection, ...snapshot };
  const roles = [...new Set([...Object.keys(configured), ...Object.keys(actual || {})])].filter(
    (role) => !role.startsWith("_") && (role in configured || actual?.[role]),
  ) as ModelRole[];
  if (!roles.length) return null;
  return (
    <details className="task-model-fields">
      <summary>本次模型配置与回执</summary>
      <dl className="task-model-receipt">
        {roles.map((role) => {
          const configuredEffort =
            snapshot?._efforts?.[role] || snapshot?._default_efforts?.[role] || selection?._efforts?.[role];
          return (
            <div key={role}>
              <dt>{roleLabels[role] || role}</dt>
              <dd>
                {role in configured && (
                  <span>
                    {selection?.[role] ? "本次选择" : "提交时默认"} · {configured[role] || "账号默认模型"}
                    {configuredEffort && ` · ${efforts[configuredEffort] || configuredEffort}`}
                  </span>
                )}
                {actual?.[role] && <span>实际使用 · {actual[role]}</span>}
              </dd>
            </div>
          );
        })}
      </dl>
    </details>
  );
}
