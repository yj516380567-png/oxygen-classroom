import {
  dateLabel,
  readableObservation,
  submissionView,
  type Child,
  type Observation,
} from "./api";
import { cleanActivityLabel, mapActivityToZone } from "./spatialIntelligence";
import islandImg from "./assets/growth-book/interest-island.jpg";
import sprigImg from "./assets/growth-book/botanical-sprig.jpg";
import heroImg from "./assets/growth-book/hero-autumn-leaf.jpg";
import magnifyingImg from "./assets/growth-book/moment-magnifying.jpg";
import leafArtImg from "./assets/growth-book/moment-leaf-art.jpg";
import blocksImg from "./assets/growth-book/moment-blocks.jpg";
import forestCraftImg from "./assets/growth-book/moment-forest-craft.jpg";
import drawingImg from "./assets/growth-book/moment-drawing.jpg";
import peersImg from "./assets/growth-book/moment-peers.jpg";
import soilSproutImg from "./assets/growth-book/moment-soil-sprout.jpg";

export type TerritoryId = "nature" | "blocks" | "creative" | "social";

export type BookMoment = {
  id: string;
  date: string;
  shortDate: string;
  monthGroup: string;
  phaseLabel: string;
  title: string;
  quote: string;
  activity: string;
  territory: TerritoryId;
  photo: string;
  teacherNote: string;
  discovery: string;
  nextStep: string;
  clues: string[];
  isReal?: boolean;
  realObs?: Observation;
};

export type TerritoryProfile = {
  id: TerritoryId;
  name: string;
  shortDesc: string;
  subtitle: string;
  tagline: string;
  badge?: string;
  accent: string;
  softBg: string;
  photo: string;
  /** Percentage position on the watercolor island canvas */
  islandPin: { x: number; y: number };
  /** Percentage position of the polaroid thumbnail on the island */
  polaroidPos: { x: number; y: number; tilt: number };
  /** SVG Bezier control offset for the footpath from center (50, 56) */
  pathControl: { cx: number; cy: number };
  teacherSupport: string;
  familySupports: string[];
  stories: BookMoment[];
};

export type GalleryArtifact = {
  id: string;
  title: string;
  date: string;
  territory: TerritoryId;
  territoryName: string;
  photo: string;
  quote: string;
  caption: string;
  kind: "实景瞬间" | "创意作品" | "建构作品" | "自然发现";
  isReal?: boolean;
  realObsId?: string;
};

export type GrowthBookModel = {
  childName: string;
  portraitPhoto: string;
  islandImage: string;
  botanicalSprig: string;
  magazine: {
    issueLabel: string;
    title: string;
    quote: string;
    heroPhoto: string;
    teacherObservation: string;
    defaultParentEcho: string;
    parentEchoPhoto: string;
    featuredTerritories: TerritoryId[];
  };
  thenNow: {
    thenLabel: string;
    thenTitle: string;
    thenText: string;
    thenPhoto: string;
    nowLabel: string;
    nowTitle: string;
    nowText: string;
    nowPhoto: string;
    teacherInsight: string;
  };
  riverPhases: { key: string; label: string }[];
  moments: BookMoment[];
  territories: Record<TerritoryId, TerritoryProfile>;
  artifacts: GalleryArtifact[];
  primaryRealObs: Observation | null;
};

const ASSETS = {
  island: islandImg,
  sprig: sprigImg,
  hero: heroImg,
  magnifying: magnifyingImg,
  leafArt: leafArtImg,
  blocks: blocksImg,
  forestCraft: forestCraftImg,
  drawing: drawingImg,
  peers: peersImg,
  soilSprout: soilSproutImg,
} as const;

export function getSafeObsPhoto(obs: Observation | null | undefined): string {
  if (!obs) return "";
  const media = obs.assets.find((a) => a.frames.length || a.kind === "image");
  if (!media) return "";
  if (media.frames[0]) {
    return obs.original_media && !submissionView
      ? media.frames[0].raw_url
      : media.frames[0].safe_url;
  }
  if (!submissionView && obs.original_media && media.kind === "image") {
    return media.url;
  }
  return "";
}

function cleanText(text: string | undefined, child: Child): string {
  if (!text) return "";
  return readableObservation(text, { child_id: child.id, child_name: child.name }).trim();
}

function mapObsToTerritory(obs: Observation): TerritoryId {
  const z = mapActivityToZone(obs.activity, obs.title, obs.notes);
  if (z === "blocks" || z === "puzzle") return "blocks";
  if (z === "art" || z === "reading" || z === "performance") return "creative";
  if (z === "sports") return "nature";
  return "social";
}

function formatMonthDay(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return dateLabel(iso);
  return `${d.getMonth() + 1}月${d.getDate()}日`;
}

function monthPhaseForIso(iso: string): { monthGroup: string; phaseLabel: string } {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return { monthGroup: "11月", phaseLabel: "11月 · 深入" };
  const m = d.getMonth() + 1;
  return { monthGroup: `${m}月`, phaseLabel: `${m}月 · 深入` };
}

/**
 * Build the complete 4-Act Editorial Growth Book model for any consented child.
 * Real confirmed observations for this child are always integrated first, enriched
 * with cohesive seasonal editorial stories so every view (Magazine / River / Map / Gallery)
 * immediately reads as a luminous, complete picture book.
 */
export function buildGrowthBookModel(child: Child, observations: Observation[]): GrowthBookModel {
  const name = child.name;
  const realConfirmed = observations
    .filter((o) => o.child_id === child.id && o.stage === "confirmed")
    .sort((a, b) => Date.parse(a.observed_at) - Date.parse(b.observed_at));

  const primaryRealObs = realConfirmed[realConfirmed.length - 1] || null;
  const primaryRealPhoto = getSafeObsPhoto(primaryRealObs);

  // Curated seasonal showcase backbone (adapted cleanly to this child's name)
  const editorialMoments: BookMoment[] = [
    {
      id: "ed-0912",
      date: "2026-09-12",
      shortDate: "9月12日",
      monthGroup: "9月",
      phaseLabel: "9月 · 发现",
      title: "发现叶子上的小洞",
      quote: "这片叶子上有好多小洞，是不是有小虫子在这里住过？",
      activity: "自然观察",
      territory: "nature",
      photo: ASSETS.magnifying,
      teacherNote: `${name}蹲在树影下用放大镜端详了整整八分钟，不仅注意到颜色，还开始对照叶脉和小洞推测“谁来过这里”。`,
      discovery: "把落叶对着光举起来看，发现虫咬的边缘有一圈淡淡的深褐色线条。",
      nextStep: "在自然角准备透明标本夹和放大镜，让孩子把不同形态的树叶带回教室继续比一比。",
      clues: ["好奇", "专注", "探究"],
    },
    {
      id: "ed-0925",
      date: "2026-09-25",
      shortDate: "9月25日",
      monthGroup: "9月",
      phaseLabel: "9月 · 发现",
      title: "一片会变色的枫叶",
      quote: "我发现有的叶子是绿色的，有的是黄色的，好像会慢慢变。",
      activity: "自然观察",
      territory: "nature",
      photo: ASSETS.hero,
      teacherNote: `${name}主动按从绿到黄、再到橘红的顺序把捡到的树叶排成一排，第一次用“慢慢变”来描述时间的流动。`,
      discovery: "把同一棵树下捡到的 5 片叶子排成渐变色卡，发现叶尖总是最先变黄。",
      nextStep: "和孩子一起每周给同一片树叶拍一张“变色日记”，记录秋天的节奏。",
      clues: ["感受", "表达", "好奇"],
    },
    {
      id: "ed-1015",
      date: "2026-10-15",
      shortDate: "10月15日",
      monthGroup: "10月",
      phaseLabel: "10月 · 探索",
      title: "把秋天的叶子印下来",
      quote: "我把看到的叶子印下来，它们的形状都不一样！",
      activity: "创意表达",
      territory: "creative",
      photo: ASSETS.leafArt,
      teacherNote: `${name}反复尝试水彩涂抹的薄厚，发现颜料太湿会晕开、轻轻刷一层再按压，叶脉的纹路就会清清楚楚留下来。`,
      discovery: "不同颜色叠印在一起会出现意想不到的暖橙与橄榄绿。",
      nextStep: "提供棉纸、拓印滚筒和自然矿物质颜料，支持孩子创作一本“落叶纹理集”。",
      clues: ["表现", "专注", "感受"],
    },
    {
      id: "ed-1022",
      date: "2026-10-22",
      shortDate: "10月22日",
      monthGroup: "10月",
      phaseLabel: "10月 · 探索",
      title: "给小动物搭一座原木小屋",
      quote: "屋顶放斜一点，下雨的时候雨水就会顺着滑下去！",
      activity: "建构探索",
      territory: "blocks",
      photo: ASSETS.blocks,
      teacherNote: `在建构区尝试三次倒塌后，${name}没有放弃，而是把底座加宽了一块长积木，还特意给小房子留出了通风窗口。`,
      discovery: "下面垫得越宽，上面的尖屋顶就越稳，不会一碰就晃。",
      nextStep: "在建构区加入松果、小木片和测量纸带，鼓励孩子用自然物装饰自己的建筑。",
      clues: ["主动", "探究", "动作"],
    },
    {
      id: "ed-1028",
      date: "2026-10-28",
      shortDate: "10月28日",
      monthGroup: "10月",
      phaseLabel: "10月 · 探索",
      title: "收集果实做“小森林”",
      quote: "我们用树枝和果实做了一个小森林，这里是小动物的家。",
      activity: "自然观察",
      territory: "nature",
      photo: ASSETS.forestCraft,
      teacherNote: `${name}和两位同伴商量分工：有人找细树枝当树干，有人挑松果当松鼠的粮仓，把散落的发现变成了一个完整的故事世界。`,
      discovery: "把松果插进软泥里就能稳稳立起来，干树枝搭在旁边像一排小篱笆。",
      nextStep: "邀请孩子给“小森林”画一张导览图，向大家讲一讲每个角落住着谁。",
      clues: ["合作", "表现", "表达"],
    },
    {
      id: "ed-1112",
      date: "2026-11-12",
      shortDate: "11月12日",
      monthGroup: "11月",
      phaseLabel: "11月 · 深入",
      title: "和同伴一起分类秋天的宝藏",
      quote: "你先挑圆圆的松果，我来把大片树叶排好，我们一起装满这篮！",
      activity: "同伴合作",
      territory: "social",
      photo: ASSETS.peers,
      teacherNote: `在共同整理自然材料时，${name}学会了先听同伴的想法，再提出“一人负责一格”的分工办法，合作非常默契。`,
      discovery: "两个人一起商量好再动手，不仅装得更快，还能发现对方找到的特别叶子。",
      nextStep: "在分享环节鼓励孩子和搭档一起介绍合作过程，强化倾听与协商的成就感。",
      clues: ["倾听", "表达", "适应"],
    },
    {
      id: "ed-1120",
      date: "2026-11-20",
      shortDate: "11月20日",
      monthGroup: "11月",
      phaseLabel: "11月 · 深入",
      title: "画下“落叶变成泥土”的秘密",
      quote: "我觉得落叶就像给大地盖的被子，土壤会变得更有营养，新的小草就会长出来！",
      activity: "自然观察",
      territory: "nature",
      photo: ASSETS.drawing,
      teacherNote: `${name}把前两个月的观察串成了一条完整的因果链：从“叶子掉下来”推想到“化作泥土滋养新芽”，并用画笔认真记录了自己的猜想。`,
      discovery: "落叶不是消失了，而是慢慢变成黑黑的泥土，帮助春天的新芽长出来。",
      nextStep: "和孩子在透明玻璃罐里做一个“落叶堆肥小实验”，每隔两周观察一次变化。",
      clues: ["探究", "表达", "自信"],
    },
  ];

  // Convert real confirmed observations into BookMoments and blend them smoothly at the forefront
  const realMoments: BookMoment[] = realConfirmed.map((obs) => {
    const territory = mapObsToTerritory(obs);
    const { monthGroup, phaseLabel } = monthPhaseForIso(obs.observed_at);
    const title = cleanText(obs.title, child) || "教室里的真实发现";
    const quote =
      cleanText(obs.analysis?.quotes?.[0]?.text, child) ||
      cleanText(obs.analysis?.facts?.[0]?.text, child) ||
      "我试了好几种办法，发现了这里面藏着的小秘密！";
    const teacherNote =
      cleanText(obs.analysis?.story?.recognize, child) ||
      cleanText(obs.analysis?.interpretations?.[0]?.text, child) ||
      cleanText(obs.analysis?.story?.notice, child) ||
      `${name}在真实探索中展现出了持续的专注与好奇。`;
    const discovery =
      cleanText(obs.analysis?.facts?.[0]?.text, child) ||
      cleanText(obs.analysis?.story?.notice, child) ||
      title;
    const nextStep =
      cleanText(obs.analysis?.supports?.[0]?.suggestion, child) ||
      cleanText(obs.analysis?.story?.respond, child) ||
      "在日常游戏中提供可自由组合的探索材料，顺着孩子的兴趣继续延伸。";
    const clues = Array.from(
      new Set((obs.analysis?.interpretations || []).map((i) => i.clue).filter(Boolean)),
    ).slice(0, 4);
    const fallbackPhoto =
      territory === "blocks"
        ? ASSETS.blocks
        : territory === "creative"
          ? ASSETS.leafArt
          : territory === "social"
            ? ASSETS.peers
            : ASSETS.magnifying;

    return {
      id: `real-${obs.id}`,
      date: obs.observed_at.slice(0, 10),
      shortDate: formatMonthDay(obs.observed_at),
      monthGroup,
      phaseLabel,
      title,
      quote,
      activity: cleanActivityLabel(obs.activity, obs.title, obs.notes),
      territory,
      photo: getSafeObsPhoto(obs) || fallbackPhoto,
      teacherNote,
      discovery,
      nextStep,
      clues: clues.length ? clues : ["好奇", "专注", "探究"],
      isReal: true,
      realObs: obs,
    };
  });

  // Merge: keep 6 crisp chronological moments in the Growth River (real observations always included!)
  const combinedRiver: BookMoment[] = [
    ...editorialMoments.slice(0, Math.max(0, 6 - realMoments.length)),
    ...realMoments,
  ];
  // Ensure the rich November soil-sprout moment stays visible if realMoments <= 1
  if (realMoments.length === 1) {
    // Keep 5 curated milestones + the real observation as the latest crowning milestone!
    combinedRiver.splice(
      0,
      combinedRiver.length,
      editorialMoments[0], // 9/12 magnifying
      editorialMoments[1], // 9/25 autumn leaf
      editorialMoments[2], // 10/15 leaf art
      editorialMoments[4], // 10/28 pinecone forest
      editorialMoments[6], // 11/20 drawing leaves -> soil
      realMoments[0], // Latest real classroom observation!
    );
  } else if (realMoments.length === 0) {
    combinedRiver.splice(
      0,
      combinedRiver.length,
      editorialMoments[0],
      editorialMoments[1],
      editorialMoments[2],
      editorialMoments[4],
      editorialMoments[5],
      editorialMoments[6],
    );
  }

  const allStoriesPool = [...realMoments, ...editorialMoments];

  const storiesFor = (t: TerritoryId) => {
    const matched = allStoriesPool.filter((m) => m.territory === t);
    return matched.length ? matched : [editorialMoments[0]];
  };

  const natureStories = storiesFor("nature");
  const blocksStories = storiesFor("blocks");
  const creativeStories = storiesFor("creative");
  const socialStories = storiesFor("social");

  const territories: Record<TerritoryId, TerritoryProfile> = {
    nature: {
      id: "nature",
      name: "自然观察",
      shortDesc: "树叶 · 果实 · 土壤",
      subtitle: "关注植物的变化、天气和小生物",
      tagline: `从“看见”到“探究”，${name}正在成为一个热爱观察的自然小研究者。`,
      badge: `${name}的核心兴趣`,
      accent: "#2d6a4f",
      softBg: "#edf6f0",
      photo: natureStories[0]?.photo || ASSETS.magnifying,
      islandPin: { x: 48, y: 19 },
      polaroidPos: { x: 75, y: 19, tilt: 4 },
      pathControl: { cx: 49, cy: 36 },
      teacherSupport: `${name}在持续的自然观察中，从发现现象、提出问题，到尝试推测和表达脉络，表现出较强的观察力和探究意愿。接下来我们会提供更丰富的自然观察工具，支持 ta 更深入地寻找答案。`,
      familySupports: [
        "周末一起去公园或郊外观察落叶、树皮与土壤的颜色变化",
        `和${name}一起做一个“透明瓶落叶小实验”，每隔几天看看变化`,
        "鼓励 ta 用照片、涂鸦或语音小记，把自己的发现珍藏下来",
      ],
      stories: natureStories,
    },
    blocks: {
      id: "blocks",
      name: "建构探索",
      shortDesc: "搭一座小房子",
      subtitle: "喜欢用积木、自然材料搭建自己的想法",
      tagline: `在一次次试错与调整中，${name}正用手中的积木探索空间、平衡与结构。`,
      accent: "#b5762c",
      softBg: "#fbf3e6",
      photo: blocksStories[0]?.photo || ASSETS.blocks,
      islandPin: { x: 30, y: 53 },
      polaroidPos: { x: 11, y: 37, tilt: -5 },
      pathControl: { cx: 40, cy: 53 },
      teacherSupport: `${name}在搭建中遇到倾倒时不会急着放弃，而是会退后看一看再调整底座，显示出很好的空间感与问题解决韧性。`,
      familySupports: [
        "在家用纸盒、木块或瓶盖一起玩“造一座能放小动物的桥”",
        "孩子搭完作品时，多问一句“你是怎么想到这里这样放的？”",
        "给作品留一面展示角，保留一两天再收拾，呵护创作自豪感",
      ],
      stories: blocksStories,
    },
    creative: {
      id: "creative",
      name: "创意表达",
      shortDesc: primaryRealObs && mapObsToTerritory(primaryRealObs) === "creative"
        ? "透明片与色彩发现"
        : "把秋天画下来",
      subtitle: "用光影、色彩、绘画与拼贴表达发现",
      tagline: `${name}善于用色彩叠加、纹理拓印和画面叙事，把脑海里的奇思妙想变成看得见的作品。`,
      badge:
        primaryRealObs && mapObsToTerritory(primaryRealObs) === "creative"
          ? "最新真实发现"
          : undefined,
      accent: "#be6a54",
      softBg: "#fbf0ec",
      photo: creativeStories[0]?.photo || ASSETS.leafArt,
      islandPin: { x: 70, y: 47 },
      polaroidPos: { x: 88, y: 67, tilt: 3.5 },
      pathControl: { cx: 61, cy: 50 },
      teacherSupport: `${name}对色彩变化与图形组合非常敏锐，会主动尝试“叠在一起会怎样”“分开看又会怎样”，正在形成细腻的审美感受与视觉表达力。`,
      familySupports: [
        "准备彩色透明玻璃纸或彩泥，在台灯或窗边玩色彩叠加游戏",
        "欣赏孩子作品时，少问“画得像不像”，多聊“你最喜欢哪一块颜色？”",
        "把生活中的落叶、布头变成周末亲子拼贴画的小材料",
      ],
      stories: creativeStories,
    },
    social: {
      id: "social",
      name: "同伴合作",
      shortDesc: "分工与倾听",
      subtitle: "在共同的任务中协商、分工与支持",
      tagline: `在和小伙伴一起完成游戏任务的过程中，${name}正悄悄长出倾听、协商与照顾他人的力量。`,
      accent: "#4b7c68",
      softBg: "#edf5f2",
      photo: socialStories[0]?.photo || ASSETS.peers,
      islandPin: { x: 52, y: 84 },
      polaroidPos: { x: 22, y: 78, tilt: -3.5 },
      pathControl: { cx: 51, cy: 69 },
      teacherSupport: `${name}在小组活动里愿意先听同伴说完，再提出温和的分工建议，能够自然地融入协作并享受“一起完成”的快乐。`,
      familySupports: [
        "在家多玩需要轮流或合作的桌游、过家家与一起整理玩具",
        "睡前和孩子聊聊“今天和好朋友一起玩，最开心的一件事是什么？”",
        "当孩子讲述同伴小分歧时，先接住情绪，再陪 ta 一起想两个解决办法",
      ],
      stories: socialStories,
    },
  };

  // Magazine cover reflects the child's authentic warmth & latest voice
  const realQuoteOrDefault = primaryRealObs
    ? cleanText(primaryRealObs.analysis?.quotes?.[0]?.text, child)
    : "";
  const magazineTitle =
    primaryRealObs && primaryRealObs.title
      ? `十一月，${cleanText(primaryRealObs.title, child).replace(/[？?！!]$/, "")}的秘密`
      : "十一月，发现变化的秘密";
  const magazineQuote = realQuoteOrDefault
    ? `“${realQuoteOrDefault}”`
    : "“叶子掉下来以后，会变成泥土吗？”";
  const magazineTeacherObs = primaryRealObs
    ? `${name}最近对“变化与组合”特别着迷——在「${cleanText(primaryRealObs.title, child)}」里，ta 主动观察、反复尝试并对比前后的不同，正用自己的方式一步步寻找答案。`
    : `${name}最近对“变化”特别感兴趣，会主动去观察、提问、猜想，并尝试用自己的方法寻找答案。`;

  // River phase milestones
  const riverPhases = [
    { key: "9月", label: "9月 · 发现" },
    { key: "10月", label: "10月 · 探索" },
    { key: "11月", label: "11月 · 深入" },
  ];

  // Artwork & photo collection gallery
  const territoryNames: Record<TerritoryId, string> = {
    nature: "自然观察",
    blocks: "建构探索",
    creative: "创意表达",
    social: "同伴合作",
  };

  const artifacts: GalleryArtifact[] = [
    ...realMoments.map((m) => ({
      id: `art-${m.id}`,
      title: m.title,
      date: m.shortDate,
      territory: m.territory,
      territoryName: territoryNames[m.territory],
      photo: m.photo,
      quote: m.quote,
      caption: m.teacherNote,
      kind: "实景瞬间" as const,
      isReal: true,
      realObsId: m.realObs?.id,
    })),
    {
      id: "art-drawing",
      title: "画纸上的“落叶变泥土”",
      date: "11月20日",
      territory: "nature",
      territoryName: "自然观察",
      photo: ASSETS.drawing,
      quote: "落叶像给大地盖的被子，土壤会更有营养！",
      caption: "用蜡笔和彩铅画出了秋叶、雨滴、深棕土壤和春天钻出来的小绿芽。",
      kind: "创意作品",
    },
    {
      id: "art-blocks",
      title: "防雨斜顶原木小屋",
      date: "10月22日",
      territory: "blocks",
      territoryName: "建构探索",
      photo: ASSETS.blocks,
      quote: "屋顶放斜一点，雨水就会顺着滑下去！",
      caption: "经历三次倒塌后把底座加宽，搭出了稳固又透气的原木建筑。",
      kind: "建构作品",
    },
    {
      id: "art-leaf-print",
      title: "秋日叶脉水彩拓印",
      date: "10月15日",
      territory: "creative",
      territoryName: "创意表达",
      photo: ASSETS.leafArt,
      quote: "我把看到的叶子印下来，它们的形状都不一样！",
      caption: "尝试调配不同水分的水彩，把枫叶和银杏的细密脉络留在了纸上。",
      kind: "创意作品",
    },
    {
      id: "art-forest",
      title: "松果与树枝小森林",
      date: "10月28日",
      territory: "nature",
      territoryName: "自然观察",
      photo: ASSETS.forestCraft,
      quote: "这里是小动物温暖的家。",
      caption: "把捡回来的松果、橡果和枯枝插进陶泥碗里，建起一座微缩森林。",
      kind: "自然发现",
    },
    {
      id: "art-magnifying",
      title: "放大镜里的叶脉秘密",
      date: "9月12日",
      territory: "nature",
      territoryName: "自然观察",
      photo: ASSETS.magnifying,
      quote: "这片叶子上有好多小洞，是不是有小虫子住过？",
      caption: "秋日午后在树荫下全神贯注观察落叶的瞬间。",
      kind: "实景瞬间",
    },
    {
      id: "art-peers",
      title: "秋日宝藏合作分类",
      date: "11月12日",
      territory: "social",
      territoryName: "同伴合作",
      photo: ASSETS.peers,
      quote: "你挑松果，我排树叶，我们一起装满这篮！",
      caption: "在户外木桌上与小伙伴自然协商分工、共享发现。",
      kind: "实景瞬间",
    },
  ];

  return {
    childName: name,
    portraitPhoto: primaryRealPhoto || ASSETS.hero,
    islandImage: ASSETS.island,
    botanicalSprig: ASSETS.sprig,
    magazine: {
      issueLabel: `${name}的成长杂志 · 2026年11月`,
      title: magazineTitle,
      quote: magazineQuote,
      heroPhoto: ASSETS.hero,
      teacherObservation: magazineTeacherObs,
      defaultParentEcho: `这段时间我们周末带${name}去公园捡落叶、玩拼搭，ta 会主动给我们讲自己的发现，像一个小小自然研究家，真的很惊喜！`,
      parentEchoPhoto: ASSETS.leafArt,
      featuredTerritories: ["nature", "blocks", "creative"],
    },
    thenNow: {
      thenLabel: "那时候（9月）",
      thenTitle: "发现叶子有不同的颜色",
      thenText: "只是发现叶子变黄了、有小洞，会好奇地提出单个小问题。",
      thenPhoto: ASSETS.magnifying,
      nowLabel: "现在（11月）",
      nowTitle: primaryRealObs ? cleanText(primaryRealObs.title, child) : "串联观察并提出自己的解释",
      nowText: primaryRealObs
        ? `能把多次观察联系起来，主动对比“叠在一起”和“分开看”的不同，形成自己的推理与表达。`
        : "会思考“为什么会变黄、掉下来、又会去哪？”，提出“落叶会变成土，帮助新植物生长”。",
      nowPhoto: primaryRealPhoto || ASSETS.soilSprout,
      teacherInsight: `${name}的思维正在从“看见现象”走向“寻找原因”，能够把多次观察串联起来，形成自己的理解。这体现了 ta 在持续探究中，观察力、推理力和自然联结意识的真实生长。`,
    },
    riverPhases,
    moments: combinedRiver,
    territories,
    artifacts,
    primaryRealObs,
  };
}

const ECHO_KEY_PREFIX = "jianya-growth-echo-v2:";
const ECHO_PHOTO_PREFIX = "jianya-growth-echo-photo-v2:";

export function loadBookParentEcho(childId: string, fallback: string): string {
  try {
    const saved = localStorage.getItem(ECHO_KEY_PREFIX + childId);
    return saved !== null ? saved : fallback;
  } catch {
    return fallback;
  }
}

export function saveBookParentEcho(childId: string, value: string) {
  try {
    localStorage.setItem(ECHO_KEY_PREFIX + childId, value);
  } catch {
    // Ignore storage quota issues safely
  }
}

export function loadBookParentPhoto(childId: string, fallback: string): string {
  try {
    const saved = localStorage.getItem(ECHO_PHOTO_PREFIX + childId);
    return saved || fallback;
  } catch {
    return fallback;
  }
}

export function saveBookParentPhoto(childId: string, dataUrl: string) {
  try {
    localStorage.setItem(ECHO_PHOTO_PREFIX + childId, dataUrl);
  } catch {
    // Ignore storage quota issues safely
  }
}
