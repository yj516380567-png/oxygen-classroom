export type Sector = {
  id: number;
  name: string;
  clues: string[];
  color: string;
  count: number;
  description?: string;
  observation_points?: { id: string; clue: string; text: string; locator: string }[];
};
export type Child = {
  id: string;
  class_id: string;
  name: string;
  code: string;
  consent: boolean;
  display_consent: boolean;
  withdrawn: boolean;
};
export type Fact = { id: string; text: string; source_ids: string[] };
export type Interpretation = {
  clue: string;
  text: string;
  fact_ids: string[];
  knowledge_ids: string[];
  rule_ids?: string[];
};
export type Support = { title: string; suggestion: string; question: string; strategy?: string; target_clues?: string[] };
export const activityOptions = [
  "建构区",
  "角色区",
  "科学区",
  "美工区",
  "户外活动",
  "分享交流",
  "一日生活",
  "其他活动",
  "待教师核对",
];
export type Reference = {
  id: string;
  title: string;
  clue: string;
  quote: string;
  source: string;
  locator: string;
  verified: boolean;
  version: string;
  sector?: number;
  kind?: "knowledge" | "workflow_rule";
  observation_point?: string;
  source_sha256?: string;
};
export type TeacherGuidance = {
  id: string;
  title: string;
  quote: string;
  source: string;
  locator: string;
  url: string;
  version: string;
};
export type LearningMethod = Omit<TeacherGuidance, "quote"> & {
  summary: string;
  author: string;
  edition: string;
  kind: "summary" | "excerpt";
};
export type LearningMethodReferences = Partial<Record<
  "media" | "notice" | "recognize" | "respond" | "research", LearningMethod[]
>>;
export type Analysis = {
  facts: Fact[];
  interpretations: Interpretation[];
  supports: Support[];
  quotes: { text: string; source_id: string }[];
  story: { notice: string; recognize: string; respond: string };
  record?: {
    title: string;
    activity: string;
    summary: string;
    fact_ids: string[];
  };
  references?: Reference[];
  guidance_references?: TeacherGuidance[];
  method_references?: LearningMethodReferences;
  historical_context?: import("./ResponsiveCare").MemoryRef[];
  history_status?: string;
  video_context?: {
    media_id: string;
    start: number;
    end: number;
    context: string;
    events: { text: string; time: number; frame_times: number[]; unattributed_speech: VideoSpeechCue[] }[];
  }[];
  sources?: {
    id: string;
    text: string;
    time: number | null;
    speaker?: string;
    media_id?: string;
    frame_times?: number[];
    speech_context?: VideoSpeechCue[];
  }[];
  mode?: string;
  notice?: string;
  teacher_notes?: string[];
  research_version?: string;
};
type VideoSpeechCue = { id: string; start: number; end: number; text: string };
export function readableObservation(text:string, child?:{child_id:string;child_name:string}) {
  let value=text;
  if(child)value=value.split(`C${child.child_id}`).join(child.child_name);
  value=value.replace(/\bC[a-zA-Z0-9][a-zA-Z0-9_-]{3,}/g,child?'同伴':'观察对象');
  value=value.replace(/\bP1\b/g,child?.child_name||'孩子');
  value=value.replace(/\bP[2-9]\b/g,'同伴');
  return value;
}
export type Mask = { x: number; y: number; width: number; height: number };
export type Segment = {
  start: number;
  end: number;
  text: string;
  speaker: string;
  confirmed: boolean;
};
export type Asset = {
  id: string;
  kind: string;
  filename: string;
  duration: number;
  status: string;
  error: string;
  privacy_reviewed: boolean;
  url: string;
  transcript: Segment[];
  frames: { time: number; masks: Mask[]; raw_url: string; safe_url: string;
    analysis_usable?: boolean; supplemental?: boolean }[];
};
export type Observation = {
  id: string;
  class_id: string;
  child_id: string;
  child_name: string;
  child_code: string;
  title: string;
  activity: string;
  observed_at: string;
  created_at: string;
  stage: string;
  version: number;
  notes: string;
  safe_notes?: string;
  privacy_confirmed: boolean;
  original_media?: boolean;
  display_opt_in: boolean;
  analysis: Analysis;
  provenance: {
    mode?: string; batch_id?: string; prompt_version?: string; research_version?: string;
    source_observation_id?: string; source_version?: number;
    model_selection?: import("./WorkspaceTools").ModelSelection;
    model_snapshot?: import("./WorkspaceTools").ModelSelection;
    shared_evidence_provider?: {model?:string;reasoning_effort?:string};
    provider_responses?: Partial<Record<"notice" | "recognize" | "respond", {model?:string;reasoning_effort?:string}>>;
  };
  reviewed_at: string | null;
  table_sync?: string;
  table_sync_detail?: import("./SyncStatus").SyncDetail;
  review_seconds: number;
  revision_count: number;
  source: string;
  assets: Asset[];
  jobs?: {
    id: string;
    kind: string;
    status: string;
    progress: number;
    phase: string;
    error: string;
    attempts: number;
  }[];
};
export type Action = {
  id: string;
  observation_id: string;
  child_id: string;
  child_name: string;
  title: string;
  suggestion: string;
  question: string;
  strategy?: string;
  target_clues?: string[];
  due_at: string;
  status: string;
  response: string;
  followup_observation_id?: string;
};
export type Material = {
  id: string;
  observation_id: string;
  kind: string;
  title: string;
  body: string;
  child_quote: string;
  version: number;
  created_at: string;
};
export type Coverage = {
  id: string;
  name: string;
  code: string;
  count: number;
  clues: Record<string, number>;
  last_seen: string | null;
};
export type Dashboard = {
  total: number;
  pending: number;
  covered: number;
  children_count: number;
  followups_due: number;
  followups_completed: number;
  review_seconds: number;
  sectors: Sector[];
  clue_counts: Record<string, number>;
  coverage: Coverage[];
  activities: { name: string; count: number }[];
};
export type Config = {
  mode: string;
  ui_notice?: string;
  ai_mode: string;
  corp_id: string;
  agent_id: string;
  model_configured: boolean;
  text_model?: string;
  text_provider?: string;
  knowledge_verified_count?: number;
  asr_enabled: boolean;
  max_media_mb: number;
  original_media_class_id?:string;
  max_media_seconds: number;
  sectors: Sector[];
};
export type User = {
  id: string;
  name: string;
  role: string;
  classes: { id: string; name: string }[];
  csrf_token: string;
};

let csrf = "";
let browserLogin: "demo" | "local" | undefined;
let teacherId = "";
let renewal: Promise<void> | undefined;
export const submissionView = new URLSearchParams(window.location.search).get("submission") === "1";
const presentationNames = new Map<string, string>();
export function presentationData<T>(value: T): T {
  if (!submissionView) return value;
  return JSON.parse(JSON.stringify(value, (_key, item) => {
    if (typeof item !== "string") return item;
    let text = item;
    for (const [name, alias] of presentationNames) text = text.split(name).join(alias);
    return text;
  }));
}
export function setBrowserSession(mode: string, user: User) {
  browserLogin = mode === "demo" || mode === "local" ? mode : undefined;
  teacherId = user.id;
  csrf = user.csrf_token;
}

function renewBrowserSession(mode: "demo" | "local") {
  if (!renewal) {
    renewal = (async () => {
      let userResponse = await fetch("/api/auth/me", { credentials: "include" });
      if (userResponse.status === 401) {
        const login = await fetch(`/api/auth/${mode}`, {
          method: "POST",
          credentials: "include",
        });
        if (!login.ok) throw new Error("本机登录暂未恢复，请重新连接");
        userResponse = await fetch("/api/auth/me", { credentials: "include" });
      }
      if (!userResponse.ok) throw new Error("本机登录暂未恢复，请重新连接");
      const user: User = await userResponse.json();
      if (user.id !== teacherId) throw new Error("登录身份已变化，请刷新页面");
      csrf = user.csrf_token;
    })().finally(() => { renewal = undefined; });
  }
  return renewal;
}

async function apiResponse(
  path: string,
  options: RequestInit = {},
): Promise<Response> {
  if (submissionView && options.method && !["GET", "HEAD"].includes(options.method) && !path.startsWith("/auth/"))
    throw new Error("当前为申报截图预览，请回到普通工作台修改和审核");
  const send = async (token: string) => {
    const headers = new Headers(options.headers);
    if (options.body && !(options.body instanceof FormData))
      headers.set("Content-Type", "application/json");
    if (options.method && options.method !== "GET")
      headers.set("X-CSRF-Token", token);
    try {
      return await fetch(`/api${path}`, { ...options, headers, credentials: "include" });
    } catch (error) {
      if (options.signal?.aborted || !(error instanceof TypeError)) throw error;
      throw new Error("暂时连接不上工作台，请稍后重试");
    }
  };
  const mode = path.startsWith("/auth/") || options.body instanceof ReadableStream
    ? undefined : browserLogin;
  if (mode && renewal) await renewal;
  const sentToken = csrf;
  let response = await send(sentToken);
  if (mode && (response.status === 401 ||
    response.headers.get("X-Compass-Session") === "csrf")) {
    // These auth responses are returned before the API applies any changes.
    if (sentToken === csrf) await renewBrowserSession(mode);
    response = await send(csrf);
  }
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    const message =
      typeof data.detail === "string"
        ? data.detail
        : "请求未完成，请检查输入后重试";
    const err = new Error(message) as Error & { status?: number };
    err.status = response.status;
    throw err;
  }
  return response;
}

export async function api<T>(path: string, options: RequestInit = {}): Promise<T> {
  const response = await apiResponse(path, options);
  const data = await response.json();
  if (submissionView && path.split("?")[0] === "/children" && Array.isArray(data))
    for (const child of data) if (child.name) presentationNames.set(child.name, `幼儿${child.code}`);
  return presentationData(data);
}

export async function apiAudio(path: string, signal: AbortSignal): Promise<Blob> {
  const response = await apiResponse(path, { signal });
  if (!response.headers.get("Content-Type")?.startsWith("audio/wav"))
    throw new Error("本段老师语音还未生成");
  return response.blob();
}

export const post = <T>(path: string, body: unknown) =>
  api<T>(path, { method: "POST", body: JSON.stringify(body) });
export const patch = <T>(path: string, body: unknown) =>
  api<T>(path, { method: "PATCH", body: JSON.stringify(body) });
export function dateLabel(value: string, short = false) {
  return new Intl.DateTimeFormat("zh-CN", {
    month: "numeric",
    day: "numeric",
    ...(short ? {} : { hour: "2-digit", minute: "2-digit" }),
    timeZone: "Asia/Shanghai",
  }).format(new Date(value));
}
export const stageLabels: Record<string, string> = {
  draft: "待补充",
  processing: "处理中",
  privacy_review: "待校对",
  review: "待审核",
  confirmed: "已审核",
};
export const allClues = [
  "主动",
  "专注",
  "倾听",
  "表达",
  "好奇",
  "探究",
  "自信",
  "适应",
  "情绪",
  "动作",
  "表现",
  "感受",
];
