import type { Child, Observation } from "./api";

export type SpatialLens = "none" | "attention" | "heatmap" | "social";
export type ClassroomZoneId = "blocks" | "books" | "nature" | "review";

export type ZoneLayoutItem = {
  id: ClassroomZoneId;
  label: string;
  x: number;
  z: number;
  defaultX: number;
  defaultZ: number;
  radius: number;
};

export type SocialLink = {
  id: string;
  fromZone: ClassroomZoneId;
  toZone: ClassroomZoneId;
  count: number;
  children: string[];
  label: string;
};

export type SpatialAnalytics = {
  cutoffIso: string | null;
  eligibleChildren: Child[];
  filteredObservations: Observation[];
  countsByChild: Record<string, number>;
  quietChildren: Child[];
  zoneCounts: Record<ClassroomZoneId, number>;
  zoneHeat: Record<ClassroomZoneId, number>;
  socialLinks: SocialLink[];
  months: string[];
};

export const DEFAULT_ZONES: ZoneLayoutItem[] = [
  { id: "blocks", label: "建构探索区", x: -3.45, z: 2.55, defaultX: -3.45, defaultZ: 2.55, radius: 1.15 },
  { id: "books", label: "绘本美工区", x: -3.55, z: -1.65, defaultX: -3.55, defaultZ: -1.65, radius: 1.15 },
  { id: "nature", label: "自然发现区", x: 3.05, z: -2.15, defaultX: 3.05, defaultZ: -2.15, radius: 1.15 },
  { id: "review", label: "方桌分享区", x: 0.45, z: 1.65, defaultX: 0.45, defaultZ: 1.65, radius: 1.45 },
];

export const LENS_META: Record<SpatialLens, { label: string; short: string; desc: string }> = {
  none: { label: "常规实景", short: "常规", desc: "安静纯粹的实景教室视图" },
  attention: { label: "关注雷达", short: "关注雷达", desc: "柔和点亮近期较少被记录的孩子，避免观察盲区" },
  heatmap: { label: "区角热力", short: "区角热力", desc: "直观看见各区角探索热度与冷清角落" },
  social: { label: "社交连线", short: "社交连线", desc: "呈现幼儿在同一时段或同区角的同伴共学脉络" },
};

const LAYOUT_PREFIX = "jianya-zone-layout:";

export function clampZoneCoords(x: number, z: number): { x: number; z: number } {
  return {
    x: Number(Math.min(4.2, Math.max(-4.5, x)).toFixed(2)),
    z: Number(Math.min(4.3, Math.max(-2.75, z)).toFixed(2)),
  };
}

export function loadZoneLayout(classId: string): ZoneLayoutItem[] {
  try {
    const raw = localStorage.getItem(LAYOUT_PREFIX + classId);
    if (!raw) return DEFAULT_ZONES.map((z) => ({ ...z }));
    const saved = JSON.parse(raw) as Partial<Record<ClassroomZoneId, { label?: string; x?: number; z?: number }>>;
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
      };
    });
  } catch {
    return DEFAULT_ZONES.map((z) => ({ ...z }));
  }
}

export function saveZoneLayout(classId: string, zones: ZoneLayoutItem[]) {
  const payload: Record<string, { label: string; x: number; z: number }> = {};
  for (const z of zones) {
    payload[z.id] = { label: z.label, x: z.x, z: z.z };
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
  if (/建构|积木|拼搭|搭建|桥|塔/.test(ctx)) return "建构探索";
  if (/透明片|颜料|涂|画|折纸|彩纸|剪|美工/.test(ctx)) return "美工与色彩探索";
  if (/绘本|阅读|故事|图书|说话/.test(ctx)) return "绘本阅读";
  if (/科学|自然|户外|探索|种植|沙水|光影|树叶/.test(ctx)) return "自然发现";
  return "自主游戏";
}

export function mapActivityToZone(activity: string, title = "", notes = ""): ClassroomZoneId {
  const clean = cleanActivityLabel(activity, title, notes);
  const text = `${clean} ${title}`.trim();
  if (/建构|积木|拼搭|搭建/.test(text)) return "blocks";
  if (/美工|艺术|色彩|透明片|绘画|绘本|阅读|语言|角色|娃娃家/.test(text)) return "books";
  if (/科学|自然|户外|探索|种植|沙水|光影/.test(text)) return "nature";
  return "review";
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
  // End of calendar month in Asia/Shanghai (+08:00): day 0 of next month at 23:59:59.999+08:00
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return Date.parse(`${y}-${String(m).padStart(2, "0")}-${String(lastDay).padStart(2, "0")}T23:59:59.999+08:00`);
}

export function computeSpatialAnalytics(
  children: Child[],
  observations: Observation[],
  cutoffMonth: string | null = null,
): SpatialAnalytics {
  const eligibleChildren = children.filter((c) => c.consent && !c.withdrawn);
  const eligibleSet = new Set(eligibleChildren.map((c) => c.id));

  const confirmedAll = observations.filter(
    (o) => o.stage === "confirmed" && eligibleSet.has(o.child_id),
  );

  // Build sorted semester month timeline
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

  // Recent 30-day observation window relative to active replay cutoff (or today) for Attention Radar!
  const windowEndMs = cutoffMonth ? monthEndMs(cutoffMonth) : Date.now();
  const windowStartMs = windowEndMs - 30 * 86_400_000;

  const countsByChild: Record<string, number> = {};
  const recentCountsByChild: Record<string, number> = {};
  for (const c of eligibleChildren) {
    countsByChild[c.id] = 0;
    recentCountsByChild[c.id] = 0;
  }

  const zoneCounts: Record<ClassroomZoneId, number> = {
    blocks: 0,
    books: 0,
    nature: 0,
    review: 0,
  };

  for (const obs of filteredObservations) {
    countsByChild[obs.child_id] = (countsByChild[obs.child_id] || 0) + 1;
    const obsMs = Date.parse(obs.observed_at);
    if (!Number.isNaN(obsMs) && obsMs >= windowStartMs && obsMs <= windowEndMs) {
      recentCountsByChild[obs.child_id] = (recentCountsByChild[obs.child_id] || 0) + 1;
    }
    const zone = mapActivityToZone(obs.activity, obs.title, obs.notes);
    zoneCounts[zone] += 1;
  }

  const maxZone = Math.max(1, ...Object.values(zoneCounts));
  const zoneHeat: Record<ClassroomZoneId, number> = {
    blocks: zoneCounts.blocks / maxZone,
    books: zoneCounts.books / maxZone,
    nature: zoneCounts.nature / maxZone,
    review: zoneCounts.review / maxZone,
  };

  // Flag children who have ZERO confirmed observations in the recent 30-day window!
  const quietChildren = eligibleChildren.filter((c) => (recentCountsByChild[c.id] || 0) === 0);

  // Build strictly evidence-backed peer co-learning links:
  // Only link observations sharing an explicit observation batch OR same calendar day with 2+ distinct eligible children!
  const socialLinks: SocialLink[] = [];
  const pairCounts = new Map<string, { from: ClassroomZoneId; to: ClassroomZoneId; count: number; names: Set<string> }>();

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
    const distinctChildren = new Set(group.map((o) => o.child_id));
    if (distinctChildren.size < 2) continue;
    const zonesInSession = [...new Set(group.map((o) => mapActivityToZone(o.activity, o.title, o.notes)))];
    const namesInSession = new Set(group.map((o) => o.child_name));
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
      // Multi-child co-play inside the SAME classroom zone (honest self-zone pearl marker, never fabricated!)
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

  return {
    cutoffIso,
    eligibleChildren,
    filteredObservations,
    countsByChild,
    quietChildren,
    zoneCounts,
    zoneHeat,
    socialLinks,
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

/** P0-4: Generate concrete, non-generic parent-child evening talk prompts grounded in real observation details. */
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
  } else if (/建构|积木|科学|自然/.test(activity)) {
    questions.push(`“如果下次再试一次，你还会想加一点什么新材料或者换个新办法吗？”`);
  } else if (/阅读|绘本|语言|角色/.test(activity)) {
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

/** P1-3: Instant local NL-to-3D spatial intent interpreter driving camera, lenses & evidence cards. */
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
      summary: "输入一句自然话，例如“谁最近还没观察到”或“看看建构区的记录”。",
      matchedChildren: [],
      matchedObservations: [],
    };
  }

  // 1. Clear / reset view
  if (/恢复|清除|关闭透镜|正常视角|默认/.test(q)) {
    return {
      summary: "已为你恢复安静的常规实景教室视角。",
      lens: "none",
      focusTarget: "entry",
      matchedChildren: [],
      matchedObservations: [],
    };
  }

  // 2. Time-Scrubber / semester replay
  if (/时间|回放|演变|演化|跨学期|变化轨迹|进度条/.test(q)) {
    return {
      summary: "已为你展开跨学期「时空演化滑块」，拖动即可回放本班成长轨迹。",
      openTimeline: true,
      focusTarget: "diorama",
      matchedChildren: [],
      matchedObservations: [],
    };
  }

  // 3. Layout customization
  if (/摆位|布局|移桌子|调区角|自定义|搬桌/.test(q)) {
    return {
      summary: "已切换到微缩沙盘并开启「自定义区角摆位」，直接拖拽圆桌或方桌即可调整。",
      openLayoutEdit: true,
      focusTarget: "diorama",
      matchedChildren: [],
      matchedObservations: [],
    };
  }

  // 4. Felt Wall
  if (/毛毡|贴照片|主题墙|环创/.test(q)) {
    return {
      summary: "镜头已转向右侧连续波浪毛毡主题墙，并打开布置面板。",
      focusTarget: "felt",
      openFelt: true,
      matchedChildren: [],
      matchedObservations: [],
    };
  }

  // 5. Diorama overview
  if (/沙盘|俯瞰|鸟瞰|全景/.test(q)) {
    return {
      summary: "已切换到教室微缩立体沙盘视角，纵览全班区角与玻璃档案室。",
      focusTarget: "diorama",
      matchedChildren: [],
      matchedObservations: [],
    };
  }

  // 6. Quiet / overlooked children (Attention Radar)
  if (/没观察|还没|忽略|安静|盲区|关注雷达|谁没|缺记录|少记录/.test(q)) {
    const quiet = analytics.quietChildren;
    return {
      summary:
        quiet.length > 0
          ? `已开启「关注雷达」透镜并推向玻璃档案室：当前有 ${quiet.length} 位幼儿近期暂无已确认观察，下次游戏可自然走近看看。`
          : "已开启「关注雷达」透镜：本班所有已授权幼儿近期都已被看见并留有记录！",
      lens: "attention",
      focusTarget: "archive",
      matchedChildren: quiet.slice(0, 8),
      matchedObservations: [],
    };
  }

  // 7. Social / collaboration lens
  if (/社交|合作|一起玩|同伴|连线|互动/.test(q)) {
    const socialObs = confirmed.filter((o) =>
      /合作|同伴|分享|协商|轮流|一起|帮助/.test(
        `${o.title}${o.notes}${o.analysis?.interpretations?.map((i) => i.clue).join("") || ""}`,
      ),
    );
    return {
      summary: `已开启「社交连线」透镜，为你标出全班同伴共学与跨区探索脉络（匹配 ${socialObs.length} 条相关观察）。`,
      lens: "social",
      focusTarget: "diorama",
      matchedChildren: [],
      matchedObservations: (socialObs.length ? socialObs : confirmed).slice(0, 5),
    };
  }

  // 8. Child name / code match -> direct Pocket World shortcut!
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

  // 9. Zone / heatmap query
  const matchedZone = zones.find(
    (z) =>
      q.includes(z.label.slice(0, 2)) ||
      (z.id === "blocks" && /建构|积木|搭/.test(q)) ||
      (z.id === "books" && /绘本|阅读|美工|画/.test(q)) ||
      (z.id === "nature" && /自然|科学|户外|植物/.test(q)) ||
      (z.id === "review" && /方桌|分享|生活/.test(q)),
  );
  if (matchedZone || /热力|冷清|区角|哪里玩/.test(q)) {
    const zoneObs = matchedZone
      ? confirmed.filter((o) => mapActivityToZone(o.activity, o.title, o.notes) === matchedZone.id)
      : confirmed;
    return {
      summary: matchedZone
        ? `已开启「区角热力」透镜并聚焦「${matchedZone.label}」：共 ${zoneObs.length} 条已确认观察。`
        : "已开启「区角热力」透镜，用暖金与柔和灰绿标示各区角近阶段活跃度。",
      lens: "heatmap",
      focusTarget: "diorama",
      matchedChildren: [],
      matchedObservations: zoneObs.slice(0, 5),
    };
  }

  // 10. General keyword search across observations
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
    summary: `暂未在当前已确认记录中匹配到「${q}」，可以试试问“谁还没观察到”“建构区热力”或直接输入幼儿姓名。`,
    matchedChildren: [],
    matchedObservations: [],
  };
}
