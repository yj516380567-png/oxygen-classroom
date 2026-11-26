import { api, post } from "./api";

type HttpError = Error & { status?: number };
// On an un-restarted backend whose SPA fallback only handles GET /{path:path},
// newly added API routes return 404 for GET and 405 Method Not Allowed for POST/PUT/PATCH/DELETE.
const is404 = (err: unknown) => {
  const status = (err as HttpError)?.status;
  return status === 404 || status === 405;
};

export type CustomModelProvider = {
  id: string;
  class_id: string;
  name: string;
  base_url: string;
  api_key_masked: string;
  has_key: boolean;
  model_id: string;
  supports_vision: boolean;
  enabled: boolean;
  choice_id: string;
  created_at?: string;
};

export type StudioAgent = {
  id: string;
  name: string;
  title: string;
  engine: string;
  is_builtin: boolean;
  enabled: boolean;
  prompt_text: string;
  has_custom_prompt: boolean;
  handoff_to: string[];
  model_id: string;
  avatar_color: string;
  avatar_style: "neat" | "curly" | "bob" | "glasses" | "pony" | "clip" | "streak";
  seat_x: number;
  seat_z: number;
};

export type CollaborationStep = {
  agent_id: string;
  agent_name: string;
  title: string;
  model: string;
  output: string;
  handoff_note?: string;
  handoff_to?: string | null;
  handoff_to_name?: string | null;
  duration_ms: number;
};

export type CollaborationResponse = {
  run_id: string;
  ok: boolean;
  error?: string;
  steps: CollaborationStep[];
  final_output?: string;
  knowledge_used: string[];
  localPreview?: boolean;
};

export type CustomKnowledgePayload = {
  id: string;
  category: "compass" | "guidance" | "methods" | "books";
  title: string;
  group: string;
  body: string;
  source: string;
  locator?: string;
  version: string;
  stages: string[];
  custom: boolean;
  editable: boolean;
};

const PROVIDERS_KEY = "jianya-custom-providers:";
const AGENTS_KEY = "jianya-studio-agents:";
const KB_CUSTOM_KEY = "jianya-custom-kb:";
const KB_HIDDEN_KEY = "jianya-hidden-kb:";

export const AGENT_AVATAR_SWATCHES = [
  { hex: "#869e87", label: "嫩芽绿" },
  { hex: "#cab8a0", label: "燕麦米" },
  { hex: "#c29378", label: "陶土棕" },
  { hex: "#d3b58c", label: "暖蜂蜜" },
  { hex: "#95a898", label: "灰雾青" },
  { hex: "#99a8ba", label: "晨雾蓝" },
  { hex: "#b7a6b9", label: "淡丁香" },
] as const;

export const AGENT_STYLE_OPTIONS: { id: StudioAgent["avatar_style"]; label: string }[] = [
  { id: "neat", label: "利落短发" },
  { id: "curly", label: "卷发造型" },
  { id: "bob", label: "波波短发" },
  { id: "glasses", label: "知性眼镜" },
  { id: "pony", label: "活力马尾" },
  { id: "clip", label: "发夹造型" },
  { id: "streak", label: "挑染造型" },
];

const BUILTIN_DEFAULTS: StudioAgent[] = [
  { id: "media", name: "媒师傅", title: "素材事实提取", engine: "codex", is_builtin: true, enabled: true, prompt_text: "", has_custom_prompt: false, handoff_to: ["notice"], model_id: "", avatar_color: "#cab8a0", avatar_style: "curly", seat_x: -3.15, seat_z: 0.35 },
  { id: "notice", name: "实师傅", title: "注意与发现", engine: "codex", is_builtin: true, enabled: true, prompt_text: "", has_custom_prompt: false, handoff_to: ["recognize"], model_id: "", avatar_color: "#c29378", avatar_style: "bob", seat_x: -1.15, seat_z: -0.65 },
  { id: "recognize", name: "识主任", title: "罗盘研判", engine: "codex", is_builtin: true, enabled: true, prompt_text: "", has_custom_prompt: false, handoff_to: ["respond"], model_id: "", avatar_color: "#95a898", avatar_style: "glasses", seat_x: 4.35, seat_z: 1.95 },
  { id: "respond", name: "励主任", title: "回应与支持", engine: "codex", is_builtin: true, enabled: true, prompt_text: "", has_custom_prompt: false, handoff_to: ["assemble"], model_id: "", avatar_color: "#d3b58c", avatar_style: "pony", seat_x: 4.15, seat_z: 4.25 },
  { id: "assemble", name: "合师傅", title: "校验与归档", engine: "program", is_builtin: true, enabled: true, prompt_text: "", has_custom_prompt: false, handoff_to: ["coordinator"], model_id: "", avatar_color: "#8ea298", avatar_style: "glasses", seat_x: 2.65, seat_z: -3.35 },
  { id: "coordinator", name: "罗盘管家", title: "交办与任务看板", engine: "program", is_builtin: true, enabled: true, prompt_text: "", has_custom_prompt: false, handoff_to: [], model_id: "", avatar_color: "#869e87", avatar_style: "neat", seat_x: -0.65, seat_z: 1.35 },
  { id: "daily", name: "日志老师", title: "生活实录整理", engine: "codex", is_builtin: true, enabled: true, prompt_text: "", has_custom_prompt: false, handoff_to: [], model_id: "", avatar_color: "#cfb4a5", avatar_style: "clip", seat_x: -4.25, seat_z: -2.95 },
  { id: "research", name: "教研老师", title: "班级观察复盘", engine: "codex", is_builtin: true, enabled: true, prompt_text: "", has_custom_prompt: false, handoff_to: [], model_id: "", avatar_color: "#aab2a5", avatar_style: "streak", seat_x: 3.95, seat_z: -1.45 },
];

const CUSTOM_SEAT_POOL: [number, number][] = [
  [-1.95, 3.35],
  [2.15, 3.65],
  [-2.05, -2.55],
  [1.25, -2.75],
  [2.65, 0.25],
  [-4.55, 0.95],
  [0.35, 4.35],
  [4.35, -2.65],
];

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function writeJson(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    throw new Error("浏览器本地缓存空间不足或被禁用，无法保存预览配置");
  }
}

function sanitizeBaseUrlForLocal(raw: string): string {
  const trimmed = (raw || "").trim();
  try {
    const parsed = new URL(trimmed);
    // Strip any embedded credentials, query params, or hash so secrets can never persist in localStorage
    parsed.username = "";
    parsed.password = "";
    parsed.search = "";
    parsed.hash = "";
    return parsed.toString().replace(/\/+$/, "");
  } catch {
    return trimmed.replace(/\/\/[^/@]+@/, "//").split(/[?#]/)[0].replace(/\/+$/, "");
  }
}

function maskKeyLocal(key: string): string {
  const s = (key || "").trim();
  if (!s) return "";
  if (s.length <= 8) return "••••";
  return `${s.slice(0, 4)}••••${s.slice(-4)}`;
}

// ---------------------------------------------------------------------------
// 1. Custom OpenAI-Compatible Model Providers
// ---------------------------------------------------------------------------

export async function loadCustomProviders(classId: string): Promise<{
  providers: CustomModelProvider[];
  localOnly: boolean;
}> {
  try {
    const res = await api<{ providers: CustomModelProvider[] }>(
      `/office/custom-models?class_id=${encodeURIComponent(classId)}`,
    );
    return { providers: res.providers || [], localOnly: false };
  } catch (err) {
    if (is404(err)) {
      return { providers: readJson<CustomModelProvider[]>(PROVIDERS_KEY + classId, []), localOnly: true };
    }
    throw err;
  }
}

export async function createCustomProvider(
  classId: string,
  payload: {
    name: string;
    base_url: string;
    api_key: string;
    model_id: string;
    supports_vision: boolean;
  },
): Promise<{ provider: CustomModelProvider; localOnly: boolean }> {
  try {
    const created = await post<CustomModelProvider>("/office/custom-models", {
      class_id: classId,
      ...payload,
    });
    return { provider: created, localOnly: false };
  } catch (err) {
    if (!is404(err)) throw err;
    // Security: NEVER persist raw plaintext api_key in localStorage; store masked metadata only!
    const id = `local-${crypto.randomUUID().slice(0, 8)}`;
    const row: CustomModelProvider = {
      id,
      class_id: classId,
      name: payload.name.trim(),
      base_url: sanitizeBaseUrlForLocal(payload.base_url),
      api_key_masked: maskKeyLocal(payload.api_key),
      has_key: Boolean(payload.api_key.trim()),
      model_id: payload.model_id.trim(),
      supports_vision: payload.supports_vision,
      enabled: true,
      choice_id: `custom:${id}`,
      created_at: new Date().toISOString(),
    };
    const existing = readJson<CustomModelProvider[]>(PROVIDERS_KEY + classId, []);
    writeJson(PROVIDERS_KEY + classId, [row, ...existing]);
    return { provider: row, localOnly: true };
  }
}

export async function deleteCustomProvider(classId: string, providerId: string): Promise<void> {
  if (!providerId.startsWith("local-")) {
    try {
      await api(`/office/custom-models/${encodeURIComponent(providerId)}`, { method: "DELETE" });
      return;
    } catch (err) {
      if (!is404(err)) throw err;
    }
  }
  const existing = readJson<CustomModelProvider[]>(PROVIDERS_KEY + classId, []);
  writeJson(
    PROVIDERS_KEY + classId,
    existing.filter((p) => p.id !== providerId),
  );
}

export async function testCustomProvider(
  providerId: string,
): Promise<{ ok: boolean; latency_ms?: number; model?: string; reply?: string; error?: string }> {
  if (providerId.startsWith("local-")) {
    return {
      ok: false,
      error: "当前后台服务尚未重启启用自定义 API 路由，重启服务端后即可在服务端安全发起真实连通测试",
    };
  }
  try {
    return await post(`/office/custom-models/${encodeURIComponent(providerId)}/test`, {});
  } catch (err) {
    if (is404(err)) {
      return {
        ok: false,
        error: "后台服务尚未重启加载最新 API 路由，重启服务后即可实时测试连通性",
      };
    }
    throw err;
  }
}

// ---------------------------------------------------------------------------
// 2. Dynamic Classroom Agents, Prompt Editing & Multi-Agent Collaboration
// ---------------------------------------------------------------------------

function readLocalAgents(classId: string): StudioAgent[] {
  const saved = readJson<StudioAgent[] | null>(AGENTS_KEY + classId, null);
  if (saved && Array.isArray(saved) && saved.length) return saved;
  return BUILTIN_DEFAULTS.map((a) => ({ ...a, handoff_to: [...a.handoff_to] }));
}

export async function loadClassAgents(classId: string): Promise<{
  agents: StudioAgent[];
  localOnly: boolean;
}> {
  try {
    const res = await api<{ agents: StudioAgent[] }>(
      `/office/agents?class_id=${encodeURIComponent(classId)}`,
    );
    return { agents: res.agents || [], localOnly: false };
  } catch (err) {
    if (is404(err)) {
      return { agents: readLocalAgents(classId), localOnly: true };
    }
    throw err;
  }
}

export async function createClassAgent(
  classId: string,
  payload: {
    name: string;
    title: string;
    prompt_text: string;
    handoff_to: string[];
    model_id: string;
    avatar_color: string;
    avatar_style: StudioAgent["avatar_style"];
  },
): Promise<{ agent: StudioAgent; localOnly: boolean }> {
  try {
    const agent = await post<StudioAgent>("/office/agents", {
      class_id: classId,
      ...payload,
    });
    return { agent, localOnly: false };
  } catch (err) {
    if (!is404(err)) throw err;
    const current = readLocalAgents(classId);
    const customList = current.filter((a) => !a.is_builtin);
    if (customList.length >= 8) {
      throw new Error("教室里最多添加 8 位自定义 AI 伙伴");
    }
    const used = customList.map((a) => [a.seat_x, a.seat_z]);
    const free =
      CUSTOM_SEAT_POOL.find(([sx, sz]) =>
        used.every(([ux, uz]) => Math.abs(sx - ux) + Math.abs(sz - uz) > 0.6),
      ) || CUSTOM_SEAT_POOL[customList.length % CUSTOM_SEAT_POOL.length];
    const agent: StudioAgent = {
      id: `agent_${crypto.randomUUID().slice(0, 8)}`,
      name: payload.name.trim(),
      title: payload.title.trim() || "自定义 AI 伙伴",
      engine: "custom",
      is_builtin: false,
      enabled: true,
      prompt_text: payload.prompt_text.trim(),
      has_custom_prompt: true,
      handoff_to: payload.handoff_to,
      model_id: payload.model_id,
      avatar_color: payload.avatar_color,
      avatar_style: payload.avatar_style,
      seat_x: free[0],
      seat_z: free[1],
    };
    writeJson(AGENTS_KEY + classId, [...current, agent]);
    return { agent, localOnly: true };
  }
}

export async function updateClassAgent(
  classId: string,
  agentId: string,
  patchBody: Partial<
    Pick<
      StudioAgent,
      "name" | "title" | "prompt_text" | "handoff_to" | "model_id" | "avatar_color" | "avatar_style" | "enabled"
    >
  >,
): Promise<{ agent: StudioAgent; localOnly: boolean }> {
  try {
    const agent = await api<StudioAgent>(`/office/agents/${encodeURIComponent(agentId)}`, {
      method: "PATCH",
      body: JSON.stringify({ class_id: classId, ...patchBody }),
    });
    return { agent, localOnly: false };
  } catch (err) {
    if (!is404(err)) throw err;
    const current = readLocalAgents(classId);
    let updated: StudioAgent | undefined;
    const next = current.map((a) => {
      if (a.id !== agentId) return a;
      updated = {
        ...a,
        ...patchBody,
        has_custom_prompt:
          patchBody.prompt_text !== undefined ? Boolean(patchBody.prompt_text.trim()) : a.has_custom_prompt,
      };
      return updated;
    });
    if (!updated) throw new Error("找不到该教室伙伴");
    writeJson(AGENTS_KEY + classId, next);
    return { agent: updated, localOnly: true };
  }
}

export async function deleteClassAgent(
  classId: string,
  agentId: string,
): Promise<{ hidden_builtin: boolean; localOnly: boolean }> {
  try {
    const res = await api<{ ok: boolean; hidden_builtin: boolean }>(
      `/office/agents/${encodeURIComponent(agentId)}?class_id=${encodeURIComponent(classId)}`,
      { method: "DELETE" },
    );
    return { hidden_builtin: res.hidden_builtin, localOnly: false };
  } catch (err) {
    if (!is404(err)) throw err;
    const current = readLocalAgents(classId);
    const target = current.find((a) => a.id === agentId);
    if (!target) return { hidden_builtin: false, localOnly: true };
    if (target.is_builtin) {
      writeJson(
        AGENTS_KEY + classId,
        current.map((a) => (a.id === agentId ? { ...a, enabled: false } : a)),
      );
      return { hidden_builtin: true, localOnly: true };
    }
    writeJson(
      AGENTS_KEY + classId,
      current
        .filter((a) => a.id !== agentId)
        .map((a) => ({ ...a, handoff_to: a.handoff_to.filter((h) => h !== agentId) })),
    );
    return { hidden_builtin: false, localOnly: true };
  }
}

export async function saveRolePrompt(
  classId: string,
  roleId: string,
  promptText: string,
): Promise<{ prompt_text: string; localOnly: boolean }> {
  try {
    const res = await api<{ prompt_text: string }>(`/office/prompts/${encodeURIComponent(roleId)}`, {
      method: "PUT",
      body: JSON.stringify({ class_id: classId, prompt_text: promptText }),
    });
    return { prompt_text: res.prompt_text, localOnly: false };
  } catch (err) {
    if (!is404(err)) throw err;
    await updateClassAgent(classId, roleId, { prompt_text: promptText });
    return { prompt_text: promptText, localOnly: true };
  }
}

export async function resetRolePrompt(
  classId: string,
  roleId: string,
): Promise<{ prompt_text: string; localOnly: boolean }> {
  try {
    const res = await post<{ prompt_text: string }>(
      `/office/prompts/${encodeURIComponent(roleId)}/reset?class_id=${encodeURIComponent(classId)}`,
      {},
    );
    return { prompt_text: res.prompt_text, localOnly: false };
  } catch (err) {
    if (!is404(err)) throw err;
    await updateClassAgent(classId, roleId, { prompt_text: "" });
    return { prompt_text: "", localOnly: true };
  }
}

export async function runAgentCollaboration(
  classId: string,
  agentIds: string[],
  instruction: string,
  includeKnowledge: boolean,
  agentsSnapshot: StudioAgent[],
): Promise<CollaborationResponse> {
  try {
    return await post<CollaborationResponse>("/office/agents/collaborate", {
      class_id: classId,
      agent_ids: agentIds,
      instruction,
      include_knowledge: includeKnowledge,
    });
  } catch (err) {
    if (!is404(err)) throw err;
    // Honest preview mode when backend process hasn't been restarted yet
    const byId = new Map(agentsSnapshot.map((a) => [a.id, a]));
    const chain = agentIds.map((id) => byId.get(id)).filter((a): a is StudioAgent => Boolean(a));
    const steps: CollaborationStep[] = chain.map((agent, idx) => {
      const next = chain[idx + 1];
      return {
        agent_id: agent.id,
        agent_name: agent.name,
        title: agent.title,
        model: agent.model_id || "等待后台重启接通真实模型",
        output: `【协作链路预览 · 第 ${idx + 1} 棒】${agent.name}（${agent.title}）已收到任务：“${instruction.slice(0, 60)}${instruction.length > 60 ? "…" : ""}”。当前后台服务尚未重启加载 /api/office/agents/collaborate，重启服务后将按此顺序调用真实模型与知识库完成接力生成。`,
        handoff_to: next?.id ?? null,
        handoff_to_name: next?.name ?? null,
        duration_ms: 0,
      };
    });
    return {
      run_id: `preview-${Date.now()}`,
      ok: true,
      steps,
      final_output: steps[steps.length - 1]?.output || "",
      knowledge_used: [],
      localPreview: true,
    };
  }
}

// ---------------------------------------------------------------------------
// 3. Knowledge Base Local Fallback Helpers & CRUD
// ---------------------------------------------------------------------------

export function readLocalCustomKnowledge(classId: string): CustomKnowledgePayload[] {
  return readJson<CustomKnowledgePayload[]>(KB_CUSTOM_KEY + classId, []);
}

export function readLocalHiddenKnowledge(classId: string): string[] {
  return readJson<string[]>(KB_HIDDEN_KEY + classId, []);
}

export async function createKnowledgeEntry(
  classId: string,
  payload: {
    category: "compass" | "guidance" | "methods" | "books";
    title: string;
    group: string;
    body: string;
    source: string;
    locator?: string;
    stages: string[];
  },
): Promise<{ item: CustomKnowledgePayload; localOnly: boolean }> {
  try {
    const item = await post<CustomKnowledgePayload>("/office/knowledge", {
      class_id: classId,
      ...payload,
    });
    return { item, localOnly: false };
  } catch (err) {
    if (!is404(err)) throw err;
    const item: CustomKnowledgePayload = {
      id: `local-kb-${crypto.randomUUID().slice(0, 8)}`,
      category: payload.category,
      title: payload.title.trim(),
      group: payload.group.trim() || "班本资料",
      body: payload.body.trim(),
      source: payload.source.trim() || "本班教研积累",
      locator: payload.locator?.trim() || "",
      version: "班本自定义",
      stages: payload.stages,
      custom: true,
      editable: true,
    };
    const existing = readLocalCustomKnowledge(classId);
    writeJson(KB_CUSTOM_KEY + classId, [item, ...existing]);
    return { item, localOnly: true };
  }
}

export async function deleteKnowledgeEntry(
  classId: string,
  entryId: string,
): Promise<{ hidden_builtin: boolean; localOnly: boolean }> {
  if (!entryId.startsWith("local-kb-")) {
    try {
      const res = await api<{ ok: boolean; hidden_builtin: boolean }>(
        `/office/knowledge/${encodeURIComponent(entryId)}?class_id=${encodeURIComponent(classId)}`,
        { method: "DELETE" },
      );
      return { hidden_builtin: res.hidden_builtin, localOnly: false };
    } catch (err) {
      if (!is404(err)) throw err;
    }
  }
  const existing = readLocalCustomKnowledge(classId);
  if (existing.some((item) => item.id === entryId)) {
    writeJson(
      KB_CUSTOM_KEY + classId,
      existing.filter((item) => item.id !== entryId),
    );
    return { hidden_builtin: false, localOnly: true };
  }
  const hidden = new Set(readLocalHiddenKnowledge(classId));
  hidden.add(entryId);
  writeJson(KB_HIDDEN_KEY + classId, [...hidden]);
  return { hidden_builtin: true, localOnly: true };
}

export async function restoreHiddenKnowledge(classId: string): Promise<{ restored: number; localOnly: boolean }> {
  try {
    const res = await post<{ restored: number }>(
      `/office/knowledge/restore-hidden?class_id=${encodeURIComponent(classId)}`,
      {},
    );
    // Also clear any legacy local-preview hide markers so restored server entries are never masked
    try {
      localStorage.removeItem(KB_HIDDEN_KEY + classId);
    } catch {
      // ignore
    }
    return { restored: res.restored, localOnly: false };
  } catch (err) {
    if (!is404(err)) throw err;
    const prev = readLocalHiddenKnowledge(classId).length;
    writeJson(KB_HIDDEN_KEY + classId, []);
    return { restored: prev, localOnly: true };
  }
}
