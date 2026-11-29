import type { Child, Observation } from "./api";

export type SpatialLens = "none" | "attention" | "heatmap" | "social";
export type ClassroomZoneId =
  | "reading"
  | "blocks"
  | "art"
  | "puzzle"
  | "performance"
  | "dramatic"
  | "sports"
  | "review";

export type PartenStage = "solo" | "parallel" | "associative" | "cooperative";

export type ZoneLayoutItem = {
  id: ClassroomZoneId;
  label: string;
  short: string;
  color: string;
  x: number;
  z: number;
  rotation: number;
  defaultX: number;
  defaultZ: number;
  radius: number;
  isCoreZone: boolean;
};

export type SocialLink = {
  id: string;
  fromZone: ClassroomZoneId;
  toZone: ClassroomZoneId;
  count: number;
  children: string[];
  label: string;
};

export type ZoneSampleQuote = {
  obsId: string;
  childId: string;
  childName: string;
  title: string;
  quote: string;
  day: string;
};

export type ZoneDiagnostic = {
  id: ClassroomZoneId;
  label: string;
  color: string;
  count: number;
  uniqueChildren: number;
  totalEligible: number;
  coveragePct: number;
  engagementDepth: number;
  engagementLabel: "深度探究" | "稳定投入" | "浅尝探索" | "待激活";
  momDeltaPct: number | null;
  status: "hot" | "balanced" | "cold";
  topClues: string[];
  sampleQuotes: ZoneSampleQuote[];
  prescriptions: string[];
};

export type PeerNode = {
  childId: string;
  name: string;
  code: string;
  obsCount: number;
  degree: number;
  primaryZone: ClassroomZoneId;
  zonesVisited: ClassroomZoneId[];
  partenStage: PartenStage;
  partenLabel: string;
  recentObsIds: string[];
};

export type PeerEdgeEvidence = {
  obsId: string;
  title: string;
  day: string;
  zone: ClassroomZoneId;
  quote: string;
};

export type PeerEdge = {
  id: string;
  sourceId: string;
  targetId: string;
  sourceName: string;
  targetName: string;
  weight: number;
  zones: ClassroomZoneId[];
  partenStage: PartenStage;
  evidence: PeerEdgeEvidence[];
};

export type PeerSociogram = {
  nodes: PeerNode[];
  edges: PeerEdge[];
  stageCounts: Record<PartenStage, number>;
  corePairs: PeerEdge[];
  bridges: PeerNode[];
  quietSoloScaffolds: { node: PeerNode; tip: string }[];
};

export type SpatialAnalytics = {
  cutoffIso: string | null;
  eligibleChildren: Child[];
  filteredObservations: Observation[];
  countsByChild: Record<string, number>;
  quietChildren: Child[];
  zoneCounts: Record<ClassroomZoneId, number>;
  zoneHeat: Record<ClassroomZoneId, number>;
  zoneDiagnostics: ZoneDiagnostic[];
  socialLinks: SocialLink[];
  sociogram: PeerSociogram;
  months: string[];
};

export const PARTEN_META: Record<PartenStage, { label: string; color: string; desc: string }> = {
  solo: { label: "独自专注探索", color: "#8ca4a8", desc: "沉浸在自己的材料探索与内在建构中" },
  parallel: { label: "平行游戏", color: "#c9aa72", desc: "与同伴相邻使用相似材料，彼此留意但各自操作" },
  associative: { label: "联合游戏", color: "#6ea07e", desc: "主动交换材料、轮流对话并互相模仿延伸" },
  cooperative: { label: "合作游戏", color: "#3b7a57", desc: "围绕共同目标明确分工、协商解决搭建或角色问题" },
};

export const DEFAULT_ZONES: ZoneLayoutItem[] = [
  { id: "reading", label: "阅读区", short: "阅读", color: "#8ea896", x: 4.55, z: 4.65, rotation: 0, defaultX: 4.55, defaultZ: 4.65, radius: 1.15, isCoreZone: true },
  { id: "blocks", label: "建构区", short: "建构", color: "#d69a5c", x: -3.55, z: 3.35, rotation: 0, defaultX: -3.55, defaultZ: 3.35, radius: 1.25, isCoreZone: true },
  { id: "art", label: "美工区", short: "美工", color: "#cf8f7a", x: -4.25, z: 0.15, rotation: 0, defaultX: -4.25, defaultZ: 0.15, radius: 1.15, isCoreZone: true },
  { id: "puzzle", label: "益智区", short: "益智", color: "#7f9eb2", x: -4.25, z: -2.65, rotation: 0, defaultX: -4.25, defaultZ: -2.65, radius: 1.1, isCoreZone: true },
  { id: "performance", label: "表演区", short: "表演", color: "#a58eb2", x: 4.45, z: -2.25, rotation: 0, defaultX: 4.45, defaultZ: -2.25, radius: 1.15, isCoreZone: true },
  { id: "dramatic", label: "角色游戏区", short: "角色", color: "#d4b06a", x: 4.25, z: 1.35, rotation: 0, defaultX: 4.25, defaultZ: 1.35, radius: 1.15, isCoreZone: true },
  { id: "sports", label: "体育游戏区", short: "体育", color: "#5e9c76", x: -0.25, z: 5.15, rotation: 0, defaultX: -0.25, defaultZ: 5.15, radius: 1.35, isCoreZone: true },
  { id: "review", label: "教师研学台", short: "研学台", color: "#688777", x: 0.35, z: -1.45, rotation: 0, defaultX: 0.35, defaultZ: -1.45, radius: 1.35, isCoreZone: false },
];

export const CORE_SEVEN_ZONE_IDS: ClassroomZoneId[] = [
  "reading",
  "blocks",
  "art",
  "puzzle",
  "performance",
  "dramatic",
  "sports",
];

export const ZONE_LABEL_MAP: Record<ClassroomZoneId, string> = Object.fromEntries(
  DEFAULT_ZONES.map((z) => [z.id, z.label]),
) as Record<ClassroomZoneId, string>;

export const LENS_META: Record<SpatialLens, { label: string; short: string; desc: string }> = {
  none: { label: "常规教室", short: "常规", desc: "安静纯粹的室内七大区角与户外庭院实景" },
  attention: { label: "谁还没被看见", short: "关注提醒", desc: "柔和点亮近 30 天较少被记录的孩子，消除观察盲区" },
  heatmap: { label: "七大区角热力诊断", short: "区角热力", desc: "频次、覆盖率、探究深度、月度环比与环创处方" },
  social: { label: "同伴共学脉络图谱", short: "同伴共学", desc: "班本幼儿社会性交往网络、帕顿层级与搭桥支架" },
};

const LAYOUT_PREFIX = "jianya-zone-layout-v2:";
type SavedZone = Pick<ZoneLayoutItem, "label" | "x" | "z" | "rotation">;

export function normalizeZoneRotation(angle: number) {
  return Number.isFinite(angle) ? ((Math.round(angle) % 360) + 360) % 360 : 0;
}

export function clampZoneCoords(x: number, z: number): { x: number; z: number } {
  return {
    x: Number(Math.min(4.8, Math.max(-4.8, x)).toFixed(2)),
    z: Number(Math.min(5.6, Math.max(-3.1, z)).toFixed(2)),
  };
}

export function loadZoneLayout(classId: string): ZoneLayoutItem[] {
  try {
    const raw = localStorage.getItem(LAYOUT_PREFIX + classId);
    if (!raw) return DEFAULT_ZONES.map((z) => ({ ...z }));
    const saved = JSON.parse(raw) as Partial<Record<ClassroomZoneId, Partial<SavedZone>>>;
    return DEFAULT_ZONES.map((def) => {
      const custom = saved?.[def.id];
      if (!custom) return { ...def };
      const pos = clampZoneCoords(
        typeof custom.x === "number" ? custom.x : def.defaultX,
        typeof custom.z === "number" ? custom.z : def.defaultZ,
      );
      return {
        ...def,
        label: typeof custom.label === "string" && custom.label.trim() ? custom.label.trim().slice(0, 12) : def.label,
        x: pos.x,
        z: pos.z,
        rotation: typeof custom.rotation === "number" ? normalizeZoneRotation(custom.rotation) : def.rotation,
      };
    });
  } catch {
    return DEFAULT_ZONES.map((z) => ({ ...z }));
  }
}

export function saveZoneLayout(classId: string, zones: ZoneLayoutItem[]) {
  const payload: Record<string, SavedZone> = {};
  for (const z of zones) {
    payload[z.id] = { label: z.label, x: z.x, z: z.z, rotation: normalizeZoneRotation(z.rotation) };
  }
  try {
    localStorage.setItem(LAYOUT_PREFIX + classId, JSON.stringify(payload));
  } catch {
    // Ignore storage quota errors cleanly
  }
}

export function resetZoneLayout(classId: string): ZoneLayoutItem[] {
  try {
    localStorage.removeItem(LAYOUT_PREFIX + classId);
  } catch {
    // Ignore
  }
  return DEFAULT_ZONES.map((z) => ({ ...z }));
}

export function cleanActivityLabel(activity: string, title = "", notes = ""): string {
  const raw = (activity || "").trim();
  const isPlaceholder = !raw || /待教师|待核对|待补充|待确认|未填写|未命名|默认|未知|待定/.test(raw);
  if (!isPlaceholder) return raw;
  const ctx = `${title} ${notes}`;
  if (/建构|积木|拼搭|搭建|桥|塔|拱门/.test(ctx)) return "建构区";
  if (/透明片|颜料|涂|画|折纸|彩纸|剪|黏土|粘土|泥工|美工|拓印/.test(ctx)) return "美工区";
  if (/绘本|阅读|故事|图书|看书|翻书/.test(ctx)) return "阅读区";
  if (/拼图|天平|分类|配对|数数|棋|串珠|规律|比较|磁铁|光影|益智|科学/.test(ctx)) return "益智区";
  if (/表演|音乐|钢琴|律动|跳舞|唱歌|敲鼓|沙锤|木琴|节奏|奥尔夫/.test(ctx)) return "表演区";
  if (/角色|娃娃家|厨房|过家家|医院|超市|小店|照顾宝宝|做饭|茶歇/.test(ctx)) return "角色游戏区";
  if (/体育|户外|攀爬|滑梯|平衡木|跑|跳|拍球|钻爬|体能|运动|草坪/.test(ctx)) return "体育游戏区";
  return "区域自主游戏";
}

export function mapActivityToZone(activity: string, title = "", notes = ""): ClassroomZoneId {
  const clean = cleanActivityLabel(activity, title, notes);
  const text = `${clean} ${title} ${notes}`.trim();
  if (/建构|积木|拼搭|搭建|搭桥|盖楼|轨道/.test(text)) return "blocks";
  if (/美工|艺术|颜料|色彩|透明片|绘画|画画|涂色|剪纸|黏土|粘土|手工|折纸/.test(text)) return "art";
  if (/绘本|阅读|图书|书架|看书|讲故事|前阅读/.test(text)) return "reading";
  if (/益智|拼图|天平|测量|分类|配对|规律|数数|科学|自然|观察角|放大镜|磁铁|光影|棋/.test(text)) return "puzzle";
  if (/表演|音乐|钢琴|木琴|沙锤|铃鼓|跳舞|律动|唱歌|舞台|偶戏|节奏/.test(text)) return "performance";
  if (/角色|娃娃家|小厨房|过家家|超市|医院|点餐|做饭|茶歇|扮演|商铺/.test(text)) return "dramatic";
  if (/体育|户外|攀爬|平衡木|滑梯|跳|跑|球|体能|运动|草坪|梅花桩|软包/.test(text)) return "sports";
  return "reading";
}

function monthKey(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const parts = new Intl.DateTimeFormat("en-CA", {
    year: "numeric",
    month: "2-digit",
    timeZone: "Asia/Shanghai",
  }).formatToParts(d);
  const y = parts.find((p) => p.type === "year")?.value || "2026";
  const m = parts.find((p) => p.type === "month")?.value || "01";
  return `${y}-${m}`;
}

function defaultSemesterMonths(): string[] {
  const nowParts = new Intl.DateTimeFormat("en-CA", {
    year: "numeric",
    month: "2-digit",
    timeZone: "Asia/Shanghai",
  }).formatToParts(new Date());
  const y = Number(nowParts.find((p) => p.type === "year")?.value || "2026");
  const m = Number(nowParts.find((p) => p.type === "month")?.value || "11");
  const out: string[] = [];
  for (let offset = 4; offset >= 0; offset--) {
    const dt = new Date(Date.UTC(y, m - 1 - offset, 1));
    out.push(`${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}`);
  }
  return out;
}

function dayKey(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Shanghai" }).format(d);
}

function monthEndMs(monthStr: string): number {
  const [y, m] = monthStr.split("-").map(Number);
  if (!y || !m) return Date.now();
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return Date.parse(`${y}-${String(m).padStart(2, "0")}-${String(lastDay).padStart(2, "0")}T23:59:59.999+08:00`);
}

function scoreObservationEngagement(obs: Observation): number {
  const interps = obs.analysis?.interpretations || [];
  const facts = obs.analysis?.facts || [];
  const quotes = obs.analysis?.quotes || [];
  const noticeLen = (obs.analysis?.story?.notice || obs.notes || "").trim().length;
  const fullText = `${obs.title} ${obs.notes} ${obs.analysis?.story?.notice || ""} ${interps.map((i) => i.clue).join(" ")}`;
  let score = 42;
  score += Math.min(20, interps.length * 8);
  score += Math.min(12, facts.length * 4);
  score += quotes.length > 0 ? 10 : 0;
  score += noticeLen > 120 ? 8 : noticeLen > 50 ? 4 : 0;
  if (/试错|反复|调整|比较|专注|坚持|合作|协商|发现|创造|自发|为什么/.test(fullText)) {
    score += 12;
  }
  return Math.min(100, Math.max(25, score));
}

function buildZonePrescriptions(zoneId: ClassroomZoneId, status: "hot" | "balanced" | "cold", depth: number): string[] {
  const lib: Record<ClassroomZoneId, { cold: string[]; hot: string[]; balanced: string[] }> = {
    reading: {
      cold: [
        "将本周孩子热议的主题绘本（如桥梁/昆虫/生活绘本）封面朝外摆上低层展架，搭配布艺帐篷手偶吸引自然驻足。",
        "在阅读角放一张「今日故事点歌单」夹板，邀请孩子用贴纸选出午饭前最想听的故事。",
      ],
      hot: [
        "阅读区人气很高，建议增投空白折页小书与夹子，支持孩子从「听故事」进阶到「自编口述绘本」。",
        "增设双人听书软垫位，鼓励阅读高频幼儿与平行期同伴结对「指读分享」。",
      ],
      balanced: [
        "继续保持开放式绘本轮换节奏，每月结合班本主题更新 3~4 本图文线索丰富的科普/生活绘本。",
        "可将孩子在阅读区说出的有趣童言贴在旁边毛毡墙，强化前阅读成就感。",
      ],
    },
    blocks: {
      cold: [
        "在建构毯旁放置 2~3 张真实桥梁/杭州拱宸桥实景照片卡，降低「不知搭什么」的起步门槛。",
        "补充少量彩色半透明亚克力块或小木人，用视觉亮点自然吸引孩子走近尝试。",
      ],
      hot: [
        depth >= 72
          ? "建构区呈现高投入深度探究！建议增投不同跨度长木板、纸筒与卷尺，把结构探索延伸到承重与对称测量。"
          : "建构区人气旺但停留偏浅，建议设置「作品保留牌」（明天接着搭），鼓励跨日持续升级结构。",
        "在建构区边缘增加「材料搬运小筐」，顺势引导高频建构幼儿自然分工协作。",
      ],
      balanced: [
        "保持原木积木与辅助自然物（松果、鹅卵石、树枝）的开放组合，支持自主表征。",
        "在收拾环节尝试按形状轮廓图归位，把整理自然变成空间几何分类游戏。",
      ],
    },
    art: {
      cold: [
        "将双面画架摆到靠近自然光的开放动线处，提前调好 3 种低饱和自然色颜料与大号海绵刷降低操作畏难感。",
        "用自然落叶、纸芯筒替代固定范画模板，邀请孩子自由拓印，避免「画得像不像」的压力。",
      ],
      hot: [
        "美工区非常受欢迎！可增设「多材质拼贴托盘」（麻绳、瓦楞纸、透明片）引导从平面涂鸦走向立体建构表征。",
        "挑选 2~3 幅有独特观察视角的作品钉到左侧毛毡墙，并附上孩子口述的作品标题。",
      ],
      balanced: [
        "定期轮换低控制艺术媒介（水彩、超轻黏土、树叶拓印），尊重每个孩子独特的视觉表达节奏。",
        "在美工桌旁放一条湿润小毛巾与自主围裙挂钩，支持孩子完整体验准备与收尾。",
      ],
    },
    puzzle: {
      cold: [
        "降低起步难度阶梯：在益智架最显眼处摆放 4~6 块带底图的木质嵌板与木质天平，搭配自然物称重篮。",
        "结合近期生活兴趣投放「配对/找规律」小游戏（如按落叶大小排序），让探究自然贴近日常。",
      ],
      hot: [
        "益智区探究热度高，建议增加「双人轮流操作」类棋盘或天平挑战卡，引导孩子用语言解释比较理由。",
        "提供可记录发现的小白板与图标贴，鼓励孩子把「谁更重/怎么分」的发现可视化留痕。",
      ],
      balanced: [
        "维持「低门槛入口 + 高天花板延伸」的梯度材料，兼顾不同发展节律的孩子。",
        "观察孩子在试错停顿时的微表情，留出 10 秒以上等待时间，不急于示范标准解法。",
      ],
    },
    performance: {
      cold: [
        "表演区近期记录偏少！把奥尔夫木琴、沙锤与丝巾放到伸手可及的低矮乐器架上，午后过渡时段轻放一段律动唤醒兴趣。",
        "结合绘本故事投放 2~3 个简易动物头饰，让「讲绘本」自然顺滑地流向「演一演」。",
      ],
      hot: [
        "表演区充满活力！可提供「小观众席」坐垫与简易节目牌，培养轮流倾听与欣赏同伴演出的礼仪。",
        "鼓励孩子用乐器为绘本配音效（如下雨声、脚步声），把自由敲打深化为有意识的节奏表达。",
      ],
      balanced: [
        "继续保留开放式乐器与柔和纱巾，尊重孩子自发的声音实验，不追求整齐划一的成品排练。",
        "可记录一段 20 秒的自由节奏合奏视频，让观察记录员提炼其中的听觉与合作线索。",
      ],
    },
    dramatic: {
      cold: [
        "在原木小厨房增投仿真蔬菜篮、小茶壶与布巾，利用贴近家庭的「煮面/喝茶」情境邀请孩子自然代入。",
        "老师可在角色区短暂以「顾客」身份轻介入 1 分钟，示范一句开放提问后迅速退回观察位。",
      ],
      hot: [
        "角色游戏区是社会性交往的黄金场域！可增投「菜单小纸条、收银木块」顺势串联建构区与美工区形成跨区联动。",
        "重点捕捉协商、轮流与换位思考的儿童原话，这些是极佳的家园沟通与罗盘社会维度证据。",
      ],
      balanced: [
        "结合季节与杭州生活经验微调主题道具（如秋日茶馆、小医院、水果铺），保持情境鲜活。",
        "遇到角色争抢时，先客观描述双方需求，把「怎么轮流或增设新角色」的办法留给孩子商量。",
      ],
    },
    sports: {
      cold: [
        "体育与户外区观察记录偏少！打开南向折叠玻璃门引入阳光庭院，设置「平衡木→踏脚石→攀爬拱」低矮循环小赛道。",
        "带手机/平板在户外体能时段随手拍 15 秒片段，补齐健康与大肌肉动作领域的观察盲区。",
      ],
      hot: [
        "体能区探索非常活跃！可引导孩子自主调整踏脚石间距或组合软包坡道，从「重复走跑」升级为「自创路线与风险评估」。",
        "注意捕捉孩子主动扶同伴、排队等待滑梯等社会情感与规则意识的真实闪光点。",
      ],
      balanced: [
        "坚持室内感统软包与户外木平台草坪自然衔接，保障每日充足自主大肌肉活动时间。",
        "安全守护重在提前检查场地与留足缓冲空间，避免频繁口头喊停打断孩子的身体控制探索。",
      ],
    },
    review: {
      cold: ["可定期把全班热议的 1~2 件作品摆到研学台展开 5 分钟微分享。"],
      hot: ["研学台教研沉淀丰富，建议把本周共识沉淀为 1 条班本知识库条目供智能体长期复用。"],
      balanced: ["保持轻量化日常微教研节奏，让每次观察都能快速回到第二天的区角微调。"],
    },
  };
  return lib[zoneId][status];
}

function classifyPartenFromObs(obsList: Observation[], peerDegree: number): PartenStage {
  const blob = obsList
    .map((o) => `${o.title} ${o.notes} ${o.analysis?.story?.notice || ""} ${(o.analysis?.interpretations || []).map((i) => i.clue).join(" ")}`)
    .join(" ");
  if (peerDegree >= 2 && /合作|分工|一起搭|商量|协商|共同|帮忙|互助|配合/.test(blob)) {
    return "cooperative";
  }
  if (peerDegree >= 1 && /一起|轮流|分享|同伴|递给|笑着说|交换|聊天|跟着/.test(blob)) {
    return peerDegree >= 2 && /合作|分工|商量/.test(blob) ? "cooperative" : "associative";
  }
  if (peerDegree >= 1 || /旁边|看着同伴|模仿|相邻/.test(blob)) {
    return "parallel";
  }
  return "solo";
}

export function computeSpatialAnalytics(
  children: Child[],
  observations: Observation[],
  cutoffMonth: string | null = null,
): SpatialAnalytics {
  const eligibleChildren = children.filter((c) => c.consent && !c.withdrawn);
  const eligibleSet = new Set(eligibleChildren.map((c) => c.id));
  const childById = new Map(eligibleChildren.map((c) => [c.id, c]));

  const confirmedAll = observations.filter(
    (o) => o.stage === "confirmed" && eligibleSet.has(o.child_id),
  );

  const monthSet = new Set<string>(defaultSemesterMonths());
  for (const obs of confirmedAll) {
    const mk = monthKey(obs.observed_at);
    if (mk) monthSet.add(mk);
  }
  const months = [...monthSet].sort();

  const cutoffIso = cutoffMonth ? `${cutoffMonth}-31T23:59:59+08:00` : null;
  const filteredObservations = cutoffMonth
    ? confirmedAll.filter((o) => {
        const mk = monthKey(o.observed_at);
        return !mk || mk <= cutoffMonth;
      })
    : confirmedAll;

  const windowEndMs = cutoffMonth ? monthEndMs(cutoffMonth) : Date.now();
  const windowStartMs = windowEndMs - 30 * 86_400_000;
  const prevWindowStartMs = windowStartMs - 30 * 86_400_000;

  const countsByChild: Record<string, number> = {};
  const recentCountsByChild: Record<string, number> = {};
  for (const c of eligibleChildren) {
    countsByChild[c.id] = 0;
    recentCountsByChild[c.id] = 0;
  }

  const zoneCounts: Record<ClassroomZoneId, number> = {
    reading: 0,
    blocks: 0,
    art: 0,
    puzzle: 0,
    performance: 0,
    dramatic: 0,
    sports: 0,
    review: 0,
  };
  const zoneObsMap: Record<ClassroomZoneId, Observation[]> = {
    reading: [],
    blocks: [],
    art: [],
    puzzle: [],
    performance: [],
    dramatic: [],
    sports: [],
    review: [],
  };
  const zoneCur30: Record<ClassroomZoneId, number> = { ...zoneCounts };
  const zonePrev30: Record<ClassroomZoneId, number> = { ...zoneCounts };
  const childObsMap = new Map<string, Observation[]>();

  for (const obs of filteredObservations) {
    countsByChild[obs.child_id] = (countsByChild[obs.child_id] || 0) + 1;
    const clist = childObsMap.get(obs.child_id) || [];
    clist.push(obs);
    childObsMap.set(obs.child_id, clist);

    const obsMs = Date.parse(obs.observed_at);
    const zone = mapActivityToZone(obs.activity, obs.title, obs.notes);
    zoneCounts[zone] += 1;
    zoneObsMap[zone].push(obs);

    if (!Number.isNaN(obsMs)) {
      if (obsMs >= windowStartMs && obsMs <= windowEndMs) {
        recentCountsByChild[obs.child_id] = (recentCountsByChild[obs.child_id] || 0) + 1;
        zoneCur30[zone] += 1;
      } else if (obsMs >= prevWindowStartMs && obsMs < windowStartMs) {
        zonePrev30[zone] += 1;
      }
    }
  }

  const maxZone = Math.max(1, ...CORE_SEVEN_ZONE_IDS.map((id) => zoneCounts[id]));
  const zoneHeat: Record<ClassroomZoneId, number> = {
    reading: zoneCounts.reading / maxZone,
    blocks: zoneCounts.blocks / maxZone,
    art: zoneCounts.art / maxZone,
    puzzle: zoneCounts.puzzle / maxZone,
    performance: zoneCounts.performance / maxZone,
    dramatic: zoneCounts.dramatic / maxZone,
    sports: zoneCounts.sports / maxZone,
    review: zoneCounts.review / maxZone,
  };

  // Build deep 7-zone diagnostic records
  const totalEligible = Math.max(1, eligibleChildren.length);
  const zoneDiagnostics: ZoneDiagnostic[] = DEFAULT_ZONES.filter((z) => z.isCoreZone).map((zDef) => {
    const list = zoneObsMap[zDef.id];
    const uniq = new Set(list.map((o) => o.child_id));
    const coveragePct = Math.round((uniq.size / totalEligible) * 100);
    const avgDepth = list.length
      ? Math.round(list.reduce((s, o) => s + scoreObservationEngagement(o), 0) / list.length)
      : 0;
    const engagementLabel: ZoneDiagnostic["engagementLabel"] =
      list.length === 0 ? "待激活" : avgDepth >= 74 ? "深度探究" : avgDepth >= 58 ? "稳定投入" : "浅尝探索";

    const cur30 = zoneCur30[zDef.id];
    const prev30 = zonePrev30[zDef.id];
    const momDeltaPct = prev30 > 0 ? Math.round(((cur30 - prev30) / prev30) * 100) : cur30 > 0 ? 100 : null;

    const heat = zoneHeat[zDef.id];
    const status: ZoneDiagnostic["status"] =
      list.length === 0 || (heat < 0.25 && list.length <= 1) ? "cold" : heat >= 0.65 && list.length >= 2 ? "hot" : "balanced";

    const clueFreq = new Map<string, number>();
    for (const o of list) {
      for (const it of o.analysis?.interpretations || []) {
        if (it.clue) clueFreq.set(it.clue, (clueFreq.get(it.clue) || 0) + 1);
      }
    }
    const topClues = [...clueFreq.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([c]) => c);

    const sampleQuotes: ZoneSampleQuote[] = list.slice(0, 3).map((o) => {
      const q =
        o.analysis?.quotes?.[0]?.text ||
        (o.analysis?.story?.notice || o.notes || "").replace(/\s+/g, " ").trim().slice(0, 68);
      return {
        obsId: o.id,
        childId: o.child_id,
        childName: o.child_name || childById.get(o.child_id)?.name || "幼儿",
        title: o.title || "区域探索",
        quote: q,
        day: dayKey(o.observed_at),
      };
    });

    return {
      id: zDef.id,
      label: zDef.label,
      color: zDef.color,
      count: list.length,
      uniqueChildren: uniq.size,
      totalEligible: eligibleChildren.length,
      coveragePct,
      engagementDepth: avgDepth,
      engagementLabel,
      momDeltaPct,
      status,
      topClues,
      sampleQuotes,
      prescriptions: buildZonePrescriptions(zDef.id, status, avgDepth),
    };
  });

  const quietChildren = eligibleChildren.filter((c) => (recentCountsByChild[c.id] || 0) === 0);

  // Build strictly evidence-backed zone links AND child-to-child Sociogram edges!
  const socialLinks: SocialLink[] = [];
  const pairCounts = new Map<string, { from: ClassroomZoneId; to: ClassroomZoneId; count: number; names: Set<string> }>();
  const peerEdgeMap = new Map<
    string,
    {
      a: string;
      b: string;
      weight: number;
      zones: Set<ClassroomZoneId>;
      evidence: PeerEdgeEvidence[];
      seenObs: Set<string>;
    }
  >();

  const addPeerPair = (id1: string, id2: string, obs: Observation, zone: ClassroomZoneId, weightInc = 1) => {
    if (id1 === id2 || !eligibleSet.has(id1) || !eligibleSet.has(id2)) return;
    const [a, b] = id1 < id2 ? [id1, id2] : [id2, id1];
    const key = `${a}<->${b}`;
    let rec = peerEdgeMap.get(key);
    if (!rec) {
      rec = { a, b, weight: 0, zones: new Set(), evidence: [], seenObs: new Set() };
      peerEdgeMap.set(key, rec);
    }
    rec.weight += weightInc;
    rec.zones.add(zone);
    if (!rec.seenObs.has(obs.id) && rec.evidence.length < 4) {
      rec.seenObs.add(obs.id);
      const quote =
        obs.analysis?.quotes?.[0]?.text ||
        (obs.analysis?.story?.notice || obs.notes || "").replace(/\s+/g, " ").trim().slice(0, 72);
      rec.evidence.push({
        obsId: obs.id,
        title: obs.title || "同伴共玩",
        day: dayKey(obs.observed_at),
        zone,
        quote,
      });
    }
  };

  // 1) Explicit peer name mentions inside observation notes/story
  for (const obs of filteredObservations) {
    const text = `${obs.title} ${obs.notes} ${obs.analysis?.story?.notice || ""}`;
    const zone = mapActivityToZone(obs.activity, obs.title, obs.notes);
    for (const other of eligibleChildren) {
      if (other.id === obs.child_id) continue;
      if (other.name && other.name.length >= 2 && text.includes(other.name)) {
        addPeerPair(obs.child_id, other.id, obs, zone, 2);
      }
    }
  }

  // 2) Same-batch or same-calendar-day co-play sessions
  const sessionGroups = new Map<string, Observation[]>();
  for (const obs of filteredObservations) {
    const batchId = obs.provenance?.batch_id;
    const groupKey = batchId ? `batch:${batchId}` : `day:${dayKey(obs.observed_at)}`;
    if (!groupKey || groupKey === "day:") continue;
    const list = sessionGroups.get(groupKey) || [];
    list.push(obs);
    sessionGroups.set(groupKey, list);
  }

  for (const group of sessionGroups.values()) {
    const distinctChildren = [...new Set(group.map((o) => o.child_id))];
    if (distinctChildren.length < 2) continue;
    const zonesInSession = [...new Set(group.map((o) => mapActivityToZone(o.activity, o.title, o.notes)))];
    const namesInSession = new Set(group.map((o) => o.child_name));

    // Link pairs of children co-present in the same batch or same zone-day
    const byZone = new Map<ClassroomZoneId, Observation[]>();
    for (const o of group) {
      const z = mapActivityToZone(o.activity, o.title, o.notes);
      const arr = byZone.get(z) || [];
      arr.push(o);
      byZone.set(z, arr);
    }
    for (const [z, zGroup] of byZone.entries()) {
      const zKids = [...new Set(zGroup.map((o) => o.child_id))];
      for (let i = 0; i < zKids.length; i++) {
        for (let j = i + 1; j < zKids.length; j++) {
          addPeerPair(zKids[i], zKids[j], zGroup[0], z, 1);
        }
      }
    }

    if (zonesInSession.length >= 2) {
      for (let i = 0; i < zonesInSession.length; i++) {
        for (let j = i + 1; j < zonesInSession.length; j++) {
          const a = zonesInSession[i];
          const b = zonesInSession[j];
          const key = a < b ? `${a}->${b}` : `${b}->${a}`;
          const cur = pairCounts.get(key) || { from: a, to: b, count: 0, names: new Set<string>() };
          cur.count += 1;
          namesInSession.forEach((n) => cur.names.add(n));
          pairCounts.set(key, cur);
        }
      }
    } else if (zonesInSession.length === 1) {
      const z = zonesInSession[0];
      const key = `${z}->${z}`;
      const cur = pairCounts.get(key) || { from: z, to: z, count: 0, names: new Set<string>() };
      cur.count += 1;
      namesInSession.forEach((n) => cur.names.add(n));
      pairCounts.set(key, cur);
    }
  }

  for (const [id, info] of pairCounts.entries()) {
    const list = [...info.names].slice(0, 4);
    socialLinks.push({
      id,
      fromZone: info.from,
      toZone: info.to,
      count: info.count,
      children: list,
      label:
        info.from === info.to
          ? `${list.join("、")} 同区角共学`
          : `${list.join("、")} 同日/同批跨区互动`,
    });
  }

  // Construct PeerSociogram nodes & edges
  const degreeMap = new Map<string, number>();
  const edges: PeerEdge[] = [];
  for (const [key, rec] of peerEdgeMap.entries()) {
    degreeMap.set(rec.a, (degreeMap.get(rec.a) || 0) + 1);
    degreeMap.set(rec.b, (degreeMap.get(rec.b) || 0) + 1);
    const chA = childById.get(rec.a);
    const chB = childById.get(rec.b);
    const evBlob = rec.evidence.map((e) => `${e.title} ${e.quote}`).join(" ");
    const edgeStage: PartenStage =
      rec.weight >= 2 && /合作|分工|商量|一起|互助/.test(evBlob)
        ? "cooperative"
        : rec.weight >= 2
          ? "associative"
          : "parallel";
    edges.push({
      id: key,
      sourceId: rec.a,
      targetId: rec.b,
      sourceName: chA?.name || rec.a,
      targetName: chB?.name || rec.b,
      weight: rec.weight,
      zones: [...rec.zones],
      partenStage: edgeStage,
      evidence: rec.evidence,
    });
  }
  edges.sort((a, b) => b.weight - a.weight);

  const stageCounts: Record<PartenStage, number> = {
    solo: 0,
    parallel: 0,
    associative: 0,
    cooperative: 0,
  };

  const nodes: PeerNode[] = eligibleChildren.map((ch) => {
    const cObs = childObsMap.get(ch.id) || [];
    const zCount = new Map<ClassroomZoneId, number>();
    for (const o of cObs) {
      const z = mapActivityToZone(o.activity, o.title, o.notes);
      zCount.set(z, (zCount.get(z) || 0) + 1);
    }
    const sortedZones = [...zCount.entries()].sort((a, b) => b[1] - a[1]);
    const primaryZone: ClassroomZoneId = sortedZones[0]?.[0] || "reading";
    const degree = degreeMap.get(ch.id) || 0;
    const pStage = classifyPartenFromObs(cObs, degree);
    stageCounts[pStage] += 1;
    return {
      childId: ch.id,
      name: ch.name,
      code: ch.code,
      obsCount: cObs.length,
      degree,
      primaryZone,
      zonesVisited: sortedZones.map(([z]) => z),
      partenStage: pStage,
      partenLabel: PARTEN_META[pStage].label,
      recentObsIds: cObs.slice(0, 4).map((o) => o.id),
    };
  });

  const corePairs = edges.slice(0, 5);
  const bridges = nodes
    .filter((n) => n.degree >= 2 && n.zonesVisited.length >= 2)
    .sort((a, b) => b.degree - a.degree)
    .slice(0, 4);
  const quietSoloScaffolds = nodes
    .filter((n) => n.partenStage === "solo" || (n.partenStage === "parallel" && n.degree === 0))
    .slice(0, 5)
    .map((node) => ({
      node,
      tip:
        node.obsCount > 0
          ? `${node.name}近期在「${ZONE_LABEL_MAP[node.primaryZone]}」多呈现独立专注探索——先区分“高质量沉浸独处”与“想加入同伴却不知如何开口”，可尝试投放双份相似材料自然搭桥。`
          : `${node.name}近 30 天记录较少，建议在 ta 熟悉的区角先做 1 次近距离客观观察，再视节奏邀请 1 位温和同伴并行游戏。`,
    }));

  const sociogram: PeerSociogram = {
    nodes,
    edges,
    stageCounts,
    corePairs,
    bridges,
    quietSoloScaffolds,
  };

  return {
    cutoffIso,
    eligibleChildren,
    filteredObservations,
    countsByChild,
    quietChildren,
    zoneCounts,
    zoneHeat,
    zoneDiagnostics,
    socialLinks,
    sociogram,
    months,
  };
}

export type FamilyTalkCardData = {
  headline: string;
  warmIntro: string;
  questions: string[];
  homeTip: string;
  copyText: string;
};

export function buildFamilyTalkCard(obs: Observation): FamilyTalkCardData {
  const child = obs.child_name || "宝贝";
  const title = (obs.title || "一次专注的探索").trim();
  const activity = cleanActivityLabel(obs.activity, title, obs.notes);
  const firstFact = (obs.analysis?.facts?.[0]?.text || obs.notes || "").replace(/\s+/g, " ").trim();
  const shortFact = firstFact.length > 46 ? `${firstFact.slice(0, 45)}…` : firstFact;
  const clues = (obs.analysis?.interpretations || []).map((i) => i.clue).filter(Boolean).slice(0, 2);
  const supportQuestion = obs.analysis?.supports?.[0]?.question?.trim();
  const supportSuggestion = obs.analysis?.supports?.[0]?.suggestion?.trim();

  const warmIntro = clues.length
    ? `今天在「${activity}」里，${child}在「${title}」中展现了${clues.join("、")}的细微成长。`
    : `今天在「${activity}」里，${child}留下了「${title}」这个很值得和家里一起回味的瞬间。`;

  const questions: string[] = [];
  if (shortFact) {
    questions.push(`“听说今天在${activity}，你${title.includes(child) ? title.replace(child, "") : `玩了「${title}」`}，当时最让你开心或觉得有意思的是哪一步呀？”`);
  } else {
    questions.push(`“听说今天在${activity}玩「${title}」时你特别投入，能像小老师一样讲给爸爸妈妈听吗？”`);
  }

  if (supportQuestion && supportQuestion.length >= 6) {
    questions.push(`“${supportQuestion.replace(/^[“"]|[”"]$/g, "")}”`);
  } else if (/建构|积木|科学|益智/.test(activity)) {
    questions.push(`“如果下次再试一次，你还会想加一点什么新材料或者换个新办法吗？”`);
  } else if (/阅读|绘本|表演|角色/.test(activity)) {
    questions.push(`“故事/游戏里你最喜欢哪个角色呀？明天你还想和谁一起接着玩？”`);
  } else {
    questions.push(`“遇到小困难的时候你是怎么想办法的？下次我们还想试试什么？”`);
  }

  const homeTip =
    supportSuggestion && supportSuggestion.length >= 8
      ? `在家 3 分钟小延伸：${supportSuggestion.slice(0, 56)}${supportSuggestion.length > 56 ? "…" : ""}`
      : `在家 3 分钟小延伸：晚饭后听${child}讲完今天的「${title}」，只需顺着 ta 的话多问一句“后来呢”，不用急着给标准答案。`;

  const copyText = [
    `🌱【今晚和${child}聊什么｜${activity}】`,
    warmIntro,
    "",
    "💬 可以这样自然开聊：",
    ...questions.map((q, idx) => `${idx + 1}. ${q}`),
    "",
    `🏡 ${homeTip}`,
  ].join("\n");

  return {
    headline: `今晚和${child}聊什么`,
    warmIntro,
    questions,
    homeTip,
    copyText,
  };
}

export type SpatialCommandResult = {
  summary: string;
  lens?: SpatialLens;
  focusTarget?: "felt" | "archive" | "entry" | "diorama";
  openFelt?: boolean;
  openTimeline?: boolean;
  openLayoutEdit?: boolean;
  openArchives?: boolean;
  matchedChildren: Child[];
  matchedObservations: Observation[];
};

export function parseSpatialCommand(
  rawQuery: string,
  _children: Child[],
  _observations: Observation[],
  analytics: SpatialAnalytics,
  zones: ZoneLayoutItem[],
): SpatialCommandResult {
  const q = rawQuery.trim();
  const eligible = analytics.eligibleChildren;
  const confirmed = analytics.filteredObservations;

  if (!q) {
    return {
      summary: "输入一句自然话，例如“谁最近还没观察到”“七大区角热力”或“看看建构区的记录”。",
      matchedChildren: [],
      matchedObservations: [],
    };
  }

  if (/恢复|清除|关闭透镜|正常视角|默认/.test(q)) {
    return {
      summary: "已为你恢复安静的常规实景教室视角。",
      lens: "none",
      focusTarget: "entry",
      matchedChildren: [],
      matchedObservations: [],
    };
  }

  if (/时间|回放|演变|演化|跨学期|变化轨迹|进度条/.test(q)) {
    return {
      summary: "已为你展开跨学期「时空演化滑块」，拖动即可回放本班成长轨迹。",
      openTimeline: true,
      focusTarget: "diorama",
      matchedChildren: [],
      matchedObservations: [],
    };
  }

  if (/摆位|布局|移桌子|调区角|自定义|搬桌/.test(q)) {
    return {
      summary: "已切换到微缩沙盘并开启「自定义区角摆位」，直接拖拽七大区角或研学台即可调整。",
      openLayoutEdit: true,
      focusTarget: "diorama",
      matchedChildren: [],
      matchedObservations: [],
    };
  }

  if (/毛毡|贴照片|主题墙|环创/.test(q)) {
    return {
      summary: "镜头已转向右侧连续波浪毛毡主题墙，并打开布置面板。",
      focusTarget: "felt",
      openFelt: true,
      matchedChildren: [],
      matchedObservations: [],
    };
  }

  if (/沙盘|俯瞰|鸟瞰|全景/.test(q)) {
    return {
      summary: "已切换到教室微缩立体沙盘视角，纵览室内七大区角、玻璃档案室与户外体能庭院。",
      focusTarget: "diorama",
      matchedChildren: [],
      matchedObservations: [],
    };
  }

  if (/没观察|还没|忽略|安静|盲区|关注雷达|谁没|缺记录|少记录/.test(q)) {
    const quiet = analytics.quietChildren;
    return {
      summary:
        quiet.length > 0
          ? `已开启「关注雷达」透镜并推向玻璃档案室：当前有 ${quiet.length} 位幼儿近 30 天暂无已确认观察，下次游戏可自然走近看看。`
          : "已开启「关注雷达」透镜：本班所有已授权幼儿近期都已被看见并留有记录！",
      lens: "attention",
      focusTarget: "archive",
      matchedChildren: quiet.slice(0, 8),
      matchedObservations: [],
    };
  }

  if (/社交|合作|一起玩|同伴|连线|互动|帕顿|图谱/.test(q)) {
    const socialObs = confirmed.filter((o) =>
      /合作|同伴|分享|协商|轮流|一起|帮助/.test(
        `${o.title}${o.notes}${o.analysis?.interpretations?.map((i) => i.clue).join("") || ""}`,
      ),
    );
    return {
      summary: `已开启「同伴共学脉络图谱」透镜，为你呈现班本社会性交往网络与帕顿发展层级（共 ${analytics.sociogram.edges.length} 条实证互动连线）。`,
      lens: "social",
      focusTarget: "diorama",
      matchedChildren: [],
      matchedObservations: (socialObs.length ? socialObs : confirmed).slice(0, 5),
    };
  }

  const matchedChildren = eligible.filter(
    (c) => q.includes(c.name) || (c.code && q.includes(c.code)),
  );
  if (matchedChildren.length > 0) {
    const ids = new Set(matchedChildren.map((c) => c.id));
    const childObs = confirmed.filter((o) => ids.has(o.child_id));
    const names = matchedChildren.map((c) => c.name).join("、");
    return {
      summary: `已为你找到 ${names}（${childObs.length} 条已确认观察），点下方按钮可直接推入 ta 的 3D 口袋成长世界。`,
      focusTarget: "archive",
      matchedChildren: matchedChildren.slice(0, 6),
      matchedObservations: childObs.slice(0, 5),
    };
  }

  const matchedZone = zones.find(
    (z) =>
      q.includes(z.short) ||
      q.includes(z.label.slice(0, 2)) ||
      (z.id === "blocks" && /建构|积木|搭/.test(q)) ||
      (z.id === "reading" && /绘本|阅读|看书/.test(q)) ||
      (z.id === "art" && /美工|画|颜料|手工/.test(q)) ||
      (z.id === "puzzle" && /益智|拼图|天平|科学/.test(q)) ||
      (z.id === "performance" && /表演|音乐|钢琴|跳舞/.test(q)) ||
      (z.id === "dramatic" && /角色|娃娃家|厨房|过家家/.test(q)) ||
      (z.id === "sports" && /体育|户外|滑梯|攀爬|平衡木/.test(q)),
  );
  if (matchedZone || /热力|冷清|区角|哪里玩/.test(q)) {
    const zoneObs = matchedZone
      ? confirmed.filter((o) => mapActivityToZone(o.activity, o.title, o.notes) === matchedZone.id)
      : confirmed;
    return {
      summary: matchedZone
        ? `已开启「七大区角热力诊断」并聚焦「${matchedZone.label}」：共 ${zoneObs.length} 条已确认观察。`
        : "已开启「七大区角热力诊断」，呈现活跃度、探究深度、月度环比与环创材料处方。",
      lens: "heatmap",
      focusTarget: "diorama",
      matchedChildren: [],
      matchedObservations: zoneObs.slice(0, 5),
    };
  }

  const hits = confirmed.filter((o) =>
    `${o.title}${o.child_name}${o.activity}${o.notes}${o.analysis?.interpretations?.map((i) => i.clue).join("") || ""}`
      .toLowerCase()
      .includes(q.toLowerCase()),
  );
  if (hits.length > 0) {
    return {
      summary: `在教室记录中为你找到 ${hits.length} 条与「${q}」相关的成长证据：`,
      lens: "heatmap",
      matchedChildren: [],
      matchedObservations: hits.slice(0, 5),
    };
  }

  return {
    summary: `暂未在当前已确认记录中匹配到「${q}」，可以试试问“谁还没观察到”“七大区角热力”“同伴共学图谱”或直接输入幼儿姓名。`,
    matchedChildren: [],
    matchedObservations: [],
  };
}
