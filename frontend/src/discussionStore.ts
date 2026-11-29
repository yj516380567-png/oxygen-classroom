import { api, post } from "./api";
import type { FeltPin } from "./officeData";

type HttpError = Error & { status?: number };
const isUnmountedRoute = (err: unknown) => {
  const status = (err as HttpError)?.status;
  return status === 404 || status === 405;
};

function unwrapApiError(err: unknown): never {
  if (isUnmountedRoute(err)) {
    throw new Error("讨论服务接口暂不可用，请联系管理员核对后台版本");
  }
  throw err;
}

export type DiscussionMode =
  | "dual"
  | "roundtable"
  | "parent_coach"
  | "child_review"
  | "sandbox_sim";

export type DiscussionAnchorKind =
  | "observation"
  | "care"
  | "child"
  | "theme"
  | "daily"
  | "reflection"
  | "free";

export type DiscussionEvidence = {
  ref: string;
  kind: string;
  id: string;
  date?: string;
  title: string;
  activity?: string;
  snippet: string;
  clues?: string[];
};

export type DiscussionTurnStructured = {
  evidence_refs?: string[];
  position?: string;
  differs_from?: string;
  next_checks?: string[];
  // Parent coach fields
  emotion?: string;
  scenario_id?: string;
  parent_need?: string;
  response_review?: string;
  suggested_lines?: string[];
  watch_out?: string;
};

export type DiscussionTurn = {
  id: string;
  seq: number;
  round_no: number;
  speaker_kind: "agent" | "teacher" | "coach";
  speaker_id: string;
  speaker_name: string;
  stance_label: string;
  content: string;
  structured: DiscussionTurnStructured;
  model_used: string;
  created_at: string;
};

export type TalkCard = {
  opening: string;
  fact_bridge: string;
  home_action: string;
  boundary_note: string;
};

export type DiscussionDecision = {
  summary?: string;
  consensus?: string[];
  preserved_divergences?: string[];
  action_items?: string[];
  talk_card?: TalkCard;
  teacher_decision?: string;
  adopted_points?: string[];
  writeback_kind?: string;
  felt_pin_id?: string;
  concluded_at?: string;
};

export type DiscussionSectorCount = {
  id: string;
  name: string;
  color: string;
  count: number;
};

export type DiscussionContextSnapshot = {
  anchor_kind?: DiscussionAnchorKind;
  anchor_id?: string;
  child?: { id: string; name: string; code: string } | null;
  low_evidence?: boolean;
  sector_counts?: DiscussionSectorCount[];
  evidences?: DiscussionEvidence[];
  context_text?: string;
};

export type DiscussionSession = {
  id: string;
  class_id: string;
  teacher_id?: string;
  mode: DiscussionMode;
  visibility: "class" | "private";
  anchor_kind: DiscussionAnchorKind;
  anchor_id: string;
  topic: string;
  persona_preset: string;
  participant_ids: string[];
  context_snapshot: DiscussionContextSnapshot;
  rolling_summary: string;
  decision: DiscussionDecision;
  status: "open" | "concluded";
  round_count: number;
  turns: DiscussionTurn[];
  created_at: string;
  updated_at: string;
  localPreview?: boolean;
};

export type DiscussionSummaryItem = {
  id: string;
  mode: DiscussionMode;
  visibility: "class" | "private";
  anchor_kind: DiscussionAnchorKind;
  anchor_id: string;
  topic: string;
  persona_preset: string;
  participant_ids: string[];
  status: "open" | "concluded";
  round_count: number;
  has_decision: boolean;
  updated_at: string;
};

export type KindergartenRolePreset = {
  id: string;
  name: string;
  title: string;
  stance_label: string;
  avatar_color: string;
  avatar_style: "neat" | "curly" | "bob" | "glasses" | "pony" | "clip" | "streak";
  prompt_text: string;
};

export type ParentScenario = {
  id: string;
  title: string;
  parent_label: string;
  summary: string;
};

export const KINDERGARTEN_ROLE_PRESETS: KindergartenRolePreset[] = [
  {
    id: "preset_child_voice",
    name: "芽宝视角",
    title: "儿童兴趣与自主体验视角",
    stance_label: "儿童主体与自主体验",
    avatar_color: "#d6b48c",
    avatar_style: "pony",
    prompt_text:
      "【核心立场】始终站在幼儿当下的感官体验、兴趣动机、游戏控制感与情绪安全感出发，检验成人预设的规则、材料与节奏是否真的好玩、可操作、有自主空间。\n【重点追问】\n1. 孩子在这个情境下真正在探索或尝试解决什么？\n2. 成人规则、等待时间或材料摆放是否在无意中打断了孩子的专注与自主？\n3. 如果把选择权还给孩子，哪一个微小的材料或流程改动最能激发自然参与？\n【表达底线】禁止揣测心理障碍或贴标签，所有推断必须落回具体可见动作、语言或情境条件。",
  },
  {
    id: "preset_life_teacher",
    name: "班组协同顾问",
    title: "配班、保育与一日生活衔接视角",
    stance_label: "保教协同与动线落地",
    avatar_color: "#8da393",
    avatar_style: "clip",
    prompt_text:
      "【核心立场】代表主班、配班与保育老师的真实现场协同需求，关注一日生活过渡、动线拥堵、材料整理负担、照护衔接与多岗位配合可行性。\n【重点追问】\n1. 这个方案在进餐、午睡、如厕、饮水、户外转换的高峰时段会不会增加拥堵或安全盲区？\n2. 主班、配班、生活老师各自在这个环节具体做什么，交接点在哪里？\n3. 有没有更省力、不折腾老师、每天都能稳定跑通的实操做法？\n【表达底线】不空谈理想化理念，优先给出低摩擦、可落地的岗位分工与过渡流程微调。",
  },
  {
    id: "preset_safety_policy",
    name: "合规与安全官",
    title: "园所安全底线与反小学化守门人",
    stance_label: "安全底线与去小学化",
    avatar_color: "#99a8ba",
    avatar_style: "glasses",
    prompt_text:
      "【核心立场】依据《3—6岁儿童学习与发展指南》《幼儿园保育教育质量评估指南》与园所安全常规，守住物理安全、隐私边界与反对小学化/量化排名的红线。\n【重点追问】\n1. 活动材料、空间动线或户外环节是否存在磕碰、吞咽、过敏或视线死角隐患？\n2. 方案或家长回应中是否潜藏提前识字算数训练、横向比较、打分排名或贴标签倾向？\n3. 涉及照片/成长展示时是否满足家长知情同意与脱敏要求？\n【表达底线】只对真实存在的风险点提出具体可替代方案，不为了挑刺而制造焦虑。",
  },
  {
    id: "preset_parent_view",
    name: "家长视角",
    title: "家庭真实关切与沟通理解视角",
    stance_label: "家庭关切与家园互信",
    avatar_color: "#c79b89",
    avatar_style: "bob",
    prompt_text:
      "【核心立场】站在普通家长的真实担忧、生活经验与信息差角度审视方案与沟通话术，提前发现容易引起误解、焦虑或觉得“被敷衍”的表达。\n【重点追问】\n1. 家长听到这句话或看到这项安排时，最先担心的具体问题是什么（安全、吃亏、适应还是学不到东西）？\n2. 哪些专业术语会让家长听不懂，怎么换成生活化且有观察事实支撑的表达？\n3. 家庭在家里可以顺手配合哪一件零负担的小事？\n【表达底线】不把家长预设为对立面，帮助老师看见焦虑背后的爱与关切，促成专业且温和的互信。",
  },
];

export const PARENT_SCENARIOS: ParentScenario[] = [
  {
    id: "anxious_conflict",
    title: "焦虑型 · 担心孩子吃亏",
    parent_label: "虚拟家长（担心孩子被推/吃亏）",
    summary: "孩子回家说搭积木时被同伴抢了玩具，家长语气急切，担心孩子在班里受委屈。",
  },
  {
    id: "school_readiness",
    title: "幼小衔接 · 追问识字算数",
    parent_label: "虚拟家长（关注幼小衔接进度）",
    summary: "家长对比周边培训班，担心幼儿园只玩游戏不学知识，追问为什么不早点教写字算数。",
  },
  {
    id: "routine_details",
    title: "细节敏感 · 午睡进餐追问",
    parent_label: "虚拟家长（高度关注进餐午睡）",
    summary: "家长发现孩子连续两天回家喊饿、午睡没睡着，高度在意在园照护细节。",
  },
];

export const ROUNDTABLE_TOPIC_PRESETS = [
  {
    label: "主题前审议",
    anchor: "theme" as DiscussionAnchorKind,
    topic: "新主题开展前审议：儿童真实兴趣、课程价值与可利用园所资源",
    participants: ["notice", "research", "preset_child_voice", "preset_safety_policy"],
  },
  {
    label: "一日生活优化",
    anchor: "daily" as DiscussionAnchorKind,
    topic: "一日生活过渡环节优化（进餐/午睡/排队拥堵与等待时间减压）",
    participants: ["notice", "daily", "preset_life_teacher", "preset_child_voice"],
  },
  {
    label: "保教协同分工",
    anchor: "free" as DiscussionAnchorKind,
    topic: "主班、配班、保育三岗在自主游戏与生活转换中的协同分工",
    participants: ["research", "preset_life_teacher", "preset_safety_policy"],
  },
  {
    label: "同伴冲突与规则",
    anchor: "free" as DiscussionAnchorKind,
    topic: "建构区材料争抢频发：是否调整规则与材料投放方式",
    participants: ["notice", "respond", "preset_child_voice", "preset_parent_view"],
  },
  {
    label: "新生入园过渡",
    anchor: "free" as DiscussionAnchorKind,
    topic: "新生/转园幼儿分离焦虑缓解方案与首周家园同步节奏",
    participants: ["respond", "preset_child_voice", "preset_life_teacher", "preset_parent_view"],
  },
];

const SPEAKER_META: Record<string, { name: string; stance: string; color: string }> = {
  notice: { name: "实师傅", stance: "儿童事实观察视角", color: "#c29378" },
  recognize: { name: "识主任", stance: "发展线索识别视角", color: "#95a898" },
  respond: { name: "励主任", stance: "回应支持与家园视角", color: "#d3b58c" },
  research: { name: "教研老师", stance: "班级教研与环境课程视角", color: "#aab2a5" },
  daily: { name: "日志老师", stance: "一日生活与家园日志视角", color: "#cfb4a5" },
  assemble: { name: "合师傅", stance: "叙事整合与证据核验视角", color: "#8ea298" },
  media: { name: "媒师傅", stance: "多模态现场细节视角", color: "#cab8a0" },
  coordinator: { name: "罗盘管家", stance: "全局统筹与决策收束视角", color: "#869e87" },
  preset_child_voice: { name: "芽宝视角", stance: "儿童主体与自主体验", color: "#d6b48c" },
  preset_life_teacher: { name: "班组协同顾问", stance: "保教协同与动线落地", color: "#8da393" },
  preset_safety_policy: { name: "合规与安全官", stance: "安全底线与去小学化", color: "#99a8ba" },
  preset_parent_view: { name: "家长视角", stance: "家庭关切与家园互信", color: "#c79b89" },
};

export function speakerMeta(id: string, fallbackName?: string) {
  return (
    SPEAKER_META[id] || {
      name: fallbackName || id,
      stance: "自定义专业视角",
      color: "#8ea298",
    }
  );
}

export function formatModelBadge(modelUsed?: string): string {
  const m = (modelUsed || "").trim();
  if (!m || m === "teacher") return "";
  if (m === "assisted-evidence" || m === "assisted-opening") return "离线辅助模式";
  return m;
}

export async function listDiscussions(
  classId: string,
  filters?: { mode?: DiscussionMode; anchorKind?: DiscussionAnchorKind; anchorId?: string },
): Promise<{ sessions: DiscussionSummaryItem[]; localOnly: boolean }> {
  const params = new URLSearchParams({ class_id: classId });
  if (filters?.mode) params.set("mode", filters.mode);
  if (filters?.anchorKind) params.set("anchor_kind", filters.anchorKind);
  if (filters?.anchorId) params.set("anchor_id", filters.anchorId);
  try {
    const res = await api<{ sessions: DiscussionSummaryItem[] }>(`/office/discussions?${params.toString()}`);
    return { sessions: res.sessions || [], localOnly: false };
  } catch (err) {
    unwrapApiError(err);
  }
}

export async function createDiscussion(
  classId: string,
  input: {
    mode: DiscussionMode;
    visibility?: "class" | "private";
    anchor_kind?: DiscussionAnchorKind;
    anchor_id?: string;
    topic?: string;
    persona_preset?: string;
    participant_ids?: string[];
    extra_context?: string;
    auto_start?: boolean;
    localSnapshot?: DiscussionContextSnapshot;
    customAgentsMap?: Record<string, { name: string; title: string }>;
  },
): Promise<DiscussionSession> {
  try {
    return await post<DiscussionSession>("/office/discussions", {
      class_id: classId,
      mode: input.mode,
      visibility: input.visibility || (input.mode === "parent_coach" ? "private" : "class"),
      anchor_kind: input.anchor_kind || "free",
      anchor_id: input.anchor_id || "",
      topic: input.topic || "",
      persona_preset: input.persona_preset || "",
      participant_ids: input.participant_ids || [],
      extra_context: input.extra_context || "",
      auto_start: input.auto_start ?? true,
    });
  } catch (err) {
    unwrapApiError(err);
  }
}

export function readDiscussion(sessionId: string, signal?: AbortSignal) {
  return api<DiscussionSession>(`/office/discussions/${encodeURIComponent(sessionId)}`, { signal });
}

export async function startDiscussion(
  classId: string,
  input: Parameters<typeof createDiscussion>[1],
  onOpened: (session: DiscussionSession) => void,
) {
  const session = await createDiscussion(classId, { ...input, auto_start: false });
  onOpened(session);
  const result = await stepDiscussion(classId, session, { participant_ids: input.participant_ids });
  return result.session;
}

export async function stepDiscussion(
  _classId: string,
  session: DiscussionSession,
  input: {
    teacher_message?: string;
    participant_ids?: string[];
    customAgentsMap?: Record<string, { name: string; title: string }>;
  },
): Promise<{ session: DiscussionSession; new_turns: DiscussionTurn[] }> {
  try {
    return await post<{ session: DiscussionSession; new_turns: DiscussionTurn[] }>(
      `/office/discussions/${session.id}/step`,
      {
        teacher_message: input.teacher_message || "",
        participant_ids: input.participant_ids,
      },
    );
  } catch (err) {
    unwrapApiError(err);
  }
}

export async function concludeDiscussion(
  _classId: string,
  session: DiscussionSession,
  input: {
    teacher_decision?: string;
    adopted_points?: string[];
    writeback_kind?: "none" | "felt_pin" | "talk_card" | "support_note";
    felt_wall?: "right" | "left";
    felt_title?: string;
  },
): Promise<{ session: DiscussionSession; decision: DiscussionDecision; felt_pin: FeltPin | null }> {
  try {
    return await post<{ session: DiscussionSession; decision: DiscussionDecision; felt_pin: FeltPin | null }>(
      `/office/discussions/${session.id}/conclude`,
      {
        teacher_decision: input.teacher_decision || "",
        adopted_points: input.adopted_points || [],
        writeback_kind: input.writeback_kind || "none",
        felt_wall: input.felt_wall || "right",
        felt_title: input.felt_title || "",
      },
    );
  } catch (err) {
    unwrapApiError(err);
  }
}
