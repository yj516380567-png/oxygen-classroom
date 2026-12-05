import type { Child, Observation } from "./api";
import island from "./assets/growth-book/interest-island.jpg";
import sprig from "./assets/growth-book/botanical-sprig.jpg";

export type TerritoryId = "nature" | "blocks" | "creative" | "social";
export type BookImageOrigin = "photo" | "frame" | "illustration";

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
  photoOrigin?: BookImageOrigin;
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
  photoOrigin?: BookImageOrigin;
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
  photoOrigin?: BookImageOrigin;
  quote: string;
  caption: string;
  kind: "本班实录" | "观察视频截帧" | "AI 情境插图";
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
    heroPhoto: string;
    heroPhotoOrigin?: BookImageOrigin;
    teacherObservation: string;
    featuredTerritories: TerritoryId[];
  };
  thenNow: {
    thenLabel: string;
    thenTitle: string;
    thenText: string;
    thenPhoto: string;
    thenPhotoOrigin?: BookImageOrigin;
    nowLabel: string;
    nowTitle: string;
    nowText: string;
    nowPhoto: string;
    nowPhotoOrigin?: BookImageOrigin;
    teacherInsight: string;
  };
  riverPhases: { key: string; label: string }[];
  moments: BookMoment[];
  territories: Record<TerritoryId, TerritoryProfile>;
  artifacts: GalleryArtifact[];
  primaryRealObs: Observation | null;
};

export type BookEdition = {
  id: string;
  child_name?: string;
  start: string;
  end: string;
  state: "queued" | "generating" | "draft" | "published" | "withdrawn" | "superseded" | "failed";
  title: string;
  source_count: number;
  sources_current?: boolean;
  visual_status?: "ready" | "needs_portrait" | "partial" | "unavailable" | null;
  error: string;
  content?: {
    title: string;
    introduction: string;
    stories: {
      source_id?: string;
      source_title?: string;
      title: string;
      date: string;
      activity: string;
      territory: TerritoryId;
      story: string;
      discovery: string;
      next_step: string;
      caption: string;
      quote?: string;
      facts?: string[];
      photo?: string;
      photo_origin?: BookImageOrigin;
    }[];
  } | null;
};

const territoryDesign = {
  nature: {
    name: "自然观察", accent: "#2d6a4f", softBg: "#edf6f0",
    islandPin: { x: 48, y: 19 }, polaroidPos: { x: 75, y: 19, tilt: 4 }, pathControl: { cx: 49, cy: 36 },
    defaultFamilyTip: "周末散步时带上一把小放大镜，跟着孩子的脚步蹲下来一起看看树皮、叶脉和雨后的小生命。",
  },
  blocks: {
    name: "建构探索", accent: "#b5762c", softBg: "#fbf3e6",
    islandPin: { x: 30, y: 53 }, polaroidPos: { x: 11, y: 37, tilt: -5 }, pathControl: { cx: 40, cy: 53 },
    defaultFamilyTip: "今晚聊天时可以请孩子当小工程师，问问他“遇到倒塌时是怎么想到新办法的”，肯定他不放弃的韧劲。",
  },
  creative: {
    name: "创意表达", accent: "#be6a54", softBg: "#fbf0ec",
    islandPin: { x: 70, y: 47 }, polaroidPos: { x: 88, y: 67, tilt: 3.5 }, pathControl: { cx: 61, cy: 50 },
    defaultFamilyTip: "把孩子带回家的画作或手工贴在显眼的小角落，请他当小导游讲讲画面背后的秘密故事。",
  },
  social: {
    name: "同伴合作", accent: "#4b7c68", softBg: "#edf5f2",
    islandPin: { x: 52, y: 84 }, polaroidPos: { x: 22, y: 78, tilt: -3.5 }, pathControl: { cx: 51, cy: 69 },
    defaultFamilyTip: "睡前复盘开心的事，具体夸一夸孩子主动分享、提醒或合作时那些让人心里一暖的小举动。",
  },
};
const territoryIds = Object.keys(territoryDesign) as TerritoryId[];

function preferredPhoto(moments: BookMoment[]) {
  const latestFirst = [...moments].reverse();
  return latestFirst.find((moment) => moment.photo && moment.photoOrigin !== "illustration")
    ?? latestFirst.find((moment) => moment.photo);
}

export function buildGrowthBookModel(child: Child, book: BookEdition, observations: Observation[]): GrowthBookModel {
  const byId = new Map(observations.filter((record) => record.child_id === child.id).map((record) => [record.id, record]));
  const moments: BookMoment[] = (book.content?.stories || []).map((story, index) => {
    const record = story.source_id ? byId.get(story.source_id) : undefined;
    const analysis = record?.analysis as { facts?: { text?: string }[]; quotes?: { text?: string }[] } | undefined;
    const recordQuotes = (analysis?.quotes || []).map((q) => q?.text?.trim()).filter((v): v is string => Boolean(v));
    const recordFacts = (analysis?.facts || []).map((f) => f?.text?.trim()).filter((v): v is string => Boolean(v));
    const clues = (story.facts?.length ? story.facts : recordFacts).slice(0, 3);
    const quote = story.quote || recordQuotes[0] || story.caption;
    const [, month, day] = story.date.split("-");
    return {
      id: `${book.id}-${index}`, date: story.date, shortDate: `${Number(month)}月${Number(day)}日`,
      monthGroup: `${Number(month)}月`, phaseLabel: `${Number(month)}月`, title: story.title,
      quote, activity: story.activity, territory: story.territory, photo: story.photo || "",
      photoOrigin: story.photo_origin,
      teacherNote: story.story, discovery: story.discovery, nextStep: story.next_step,
      clues, isReal: true, realObs: record,
    };
  });

  const maxCount = Math.max(0, ...territoryIds.map((id) => moments.filter((m) => m.territory === id).length));
  const territories = {} as Record<TerritoryId, TerritoryProfile>;
  for (const id of territoryIds) {
    const stories = moments.filter((moment) => moment.territory === id);
    const latest = stories.at(-1);
    const featured = preferredPhoto(stories);
    const storySupports = Array.from(new Set(stories.map((s) => s.nextStep.trim()).filter(Boolean)));
    const familySupports = storySupports.length >= 2
      ? storySupports.slice(0, 3)
      : Array.from(new Set([...storySupports, territoryDesign[id].defaultFamilyTip]));
    territories[id] = {
      ...territoryDesign[id], id, stories, shortDesc: latest?.activity || "持续探索中",
      subtitle: stories.length ? `${stories.length} 个闪光成长瞬间` : "期待下一段发现",
      tagline: latest?.discovery || latest?.title || "等待记录这一领地的新发现。",
      badge: stories.length > 0 && stories.length === maxCount ? "本阶段闪光主场" : undefined,
      photo: featured?.photo || "", photoOrigin: featured?.photoOrigin,
      teacherSupport: latest?.nextStep || "持续保护孩子在这里的好奇心与自主探索节奏。",
      familySupports,
    };
  }
  const first = moments[0];
  const last = moments.at(-1);
  const featured = preferredPhoto(moments);
  const growthInsight = moments.length >= 2 && first && last
    ? `从「${first.title}」到「${last.title}」，能清清楚楚看到${child.name}越来越专注、越来越会自己找办法，也越来越敢表达内心的奇思妙想！`
    : (book.content?.introduction || "");
  return {
    childName: child.name, portraitPhoto: "", islandImage: island, botanicalSprig: sprig,
    magazine: {
      issueLabel: `${book.start} — ${book.end}`, title: book.title,
      heroPhoto: featured?.photo || "", heroPhotoOrigin: featured?.photoOrigin,
      teacherObservation: book.content?.introduction || "",
      featuredTerritories: territoryIds.filter((id) => territories[id].stories.length),
    },
    thenNow: {
      thenLabel: first ? `那时候 · ${first.shortDate}` : "那时候",
      thenTitle: first?.title || "",
      thenText: first?.discovery || first?.teacherNote || "",
      thenPhoto: first?.photo || "", thenPhotoOrigin: first?.photoOrigin,
      nowLabel: last ? `现在 · ${last.shortDate}` : "现在",
      nowTitle: last?.title || "",
      nowText: last?.discovery || last?.teacherNote || "",
      nowPhoto: last?.photo || "", nowPhotoOrigin: last?.photoOrigin,
      teacherInsight: growthInsight,
    },
    riverPhases: [...new Set(moments.map((item) => item.monthGroup))].map((month) => ({ key: month, label: month })),
    moments, territories, primaryRealObs: last?.realObs || null,
    artifacts: moments.filter((moment) => moment.photo).map((moment) => ({
      id: moment.id, title: moment.title, date: moment.shortDate, photo: moment.photo,
      territory: moment.territory, territoryName: territoryDesign[moment.territory].name,
      quote: moment.quote, caption: moment.quote || moment.discovery, photoOrigin: moment.photoOrigin,
      kind: moment.photoOrigin === "illustration" ? "AI 情境插图" : moment.photoOrigin === "frame" ? "观察视频截帧" : "本班实录",
      isReal: moment.photoOrigin !== "illustration", realObsId: moment.realObs?.id,
    })),
  };
}
