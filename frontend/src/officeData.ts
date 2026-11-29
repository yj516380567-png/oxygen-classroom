import type { Sector } from "./api";

export type OfficeRole = {
  id: string;
  name: string;
  title: string;
  engine: string;
  status: string;
  phase: string;
  active_count: number;
  model?: string;
  last_model?: string;
  configured_model?: string;
  workstation?: string;
  business_id?: string | null;
  is_builtin?: boolean;
  enabled?: boolean;
  handoff_to?: string[];
  avatar_color?: string;
  avatar_style?: string;
  seat_x?: number;
  seat_z?: number;
};

export type Handoff = {
  id: string;
  source: string;
  target: string;
  business_id: string;
  at: string;
};

export const workstationLabels: Record<string, string> = {
  media: "媒师傅",
  notice: "实师傅",
  guidance: "联合研判台",
  assemble: "合师傅",
  review: "方桌审核台",
};

export type LightingMood = "morning" | "afternoon" | "evening";

export function defaultLightingMood(): LightingMood {
  const hour = Number(
    new Intl.DateTimeFormat("en-GB", {
      hour: "2-digit",
      hour12: false,
      timeZone: "Asia/Shanghai",
    }).format(new Date()),
  );
  if (hour >= 6 && hour < 11) return "morning";
  if (hour >= 18 || hour < 6) return "evening";
  return "afternoon";
}

export type FeltPin = {
  id: string;
  kind: "theme" | "photo" | "note" | "record";
  wall?: "right" | "left";
  title: string;
  body: string;
  color: string;
  x: number;
  y: number;
  scale?: number;
  tilt: number;
  media_id?: string | null;
  image_url?: string;
  link_kind?: "" | "observation" | "growth" | "research" | "care" | "daily";
  link_id?: string;
  created_at?: string;
};

export type ArchiveRecord = { id: string; title: string; observed_at: string; archived_at: string };

export type TvChannel = "radar" | "moments" | "theater";

export type TvAlertItem = {
  child_id: string;
  child_name: string;
  priority: "high" | "medium";
  focus: string;
  detail: string;
};

export type TvMomentItem = {
  id: string;
  child_id: string;
  child_name: string;
  title: string;
  activity: string;
  day: string;
  quote: string;
  photo_url: string;
};

export type TvChallenge = {
  id: string;
  code: string;
  region_tag: string;
  scene: string;
  title: string;
  behavior_cue: string;
  failed_practice: string;
  success_practice: string;
  key_phrase: string;
  decode_note: string;
};

export type TvFeed = {
  day: string;
  today_logged: number;
  present_today: number;
  total_children: number;
  pending_observations: number;
  alert_count: number;
  pending_care_reactions: number;
  alerts: TvAlertItem[];
  moments: TvMomentItem[];
  challenge: TvChallenge | null;
};

export type SceneData = {
  archive_total: number;
  recent_archives: ArchiveRecord[];
  children_archives?: { id: string; name: string; code: string; count: number; available: boolean }[];
  window_days: number;
  window_total: number;
  followups: number;
  month_period?: string;
  month_theme?: string;
  felt_pins?: FeltPin[];
  tv_feed?: TvFeed;
  sectors: Sector[];
};

export type SpacePlace = "felt" | "archives" | "workflow" | "coverage";
export const spaceLabels: Record<SpacePlace, string> = {
  felt: "毛毡主题墙",
  archives: "幼儿档案室",
  workflow: "流程板",
  coverage: "墙面罗盘",
};

export type WorkflowStep = "tasks" | "review" | "archives";
export const workflowSteps = [
  { id: "tasks", label: "处理工位", unit: "个", color: "#dde9df", strong: "#2c5b43" },
  { id: "review", label: "待审核", unit: "条", color: "#f6ebd0", strong: "#885e2b" },
  { id: "archives", label: "已归档", unit: "条", color: "#e3e8f0", strong: "#435675" },
] as const;

export type TeacherArchiveId = "daily" | "care" | "research" | "felt" | "growth";

export const teacherArchives: {
  id: TeacherArchiveId;
  title: string;
  short: string;
  subtitle: string;
  tone: "green" | "walnut";
}[] = [
  { id: "daily", title: "今日班况总账", short: "班况总账", subtitle: "一日生活与考勤", tone: "green" },
  { id: "care", title: "回应照护案例", short: "照护案例", subtitle: "异常雷达与西湖库", tone: "walnut" },
  { id: "research", title: "班级教研闭环", short: "班级教研", subtitle: "五步闭环研讨", tone: "green" },
  { id: "felt", title: "月度主题环创", short: "主题环创", subtitle: "毛毡主题与展陈", tone: "walnut" },
  { id: "growth", title: "幼儿成长手册", short: "成长手册", subtitle: "月度与学期档案", tone: "green" },
];

export type SpaceObject =
  | { kind: "place"; id: SpacePlace; wall?: "right" | "left" }
  | { kind: "desk"; id: string }
  | { kind: "sector"; id: number }
  | { kind: "file"; id: string }
  | { kind: "child-archive"; id: string }
  | { kind: "teacher-archive"; id: TeacherArchiveId }
  | { kind: "felt-pin"; id: string }
  | { kind: "step"; id: WorkflowStep }
  | { kind: "activity" };

export type DeskData = { name: string; status: string; phase: string; progress?: number };
export type SceneSnapshot = {
  data: SceneData | null;
  desks: Record<string, DeskData>;
  working: number | null;
  pending: number | null;
  activity: string;
  activityDetail: string;
  monthTheme?: string;
  feltPins?: FeltPin[];
  windowLabel?: string;
  tvChannel?: TvChannel;
  tvMomentIndex?: number;
};

const archivedDay = new Intl.DateTimeFormat("zh-CN", {
  month: "2-digit",
  day: "2-digit",
  timeZone: "Asia/Shanghai",
});
export const shortOfficeDay = (time: string) => archivedDay.format(new Date(time));

export const deskStatus: Record<string, string> = {
  working: "处理中",
  queued: "排队中",
  error: "待重试",
  idle: "待命",
  paused: "后台离线",
};

export function workflowValues(snapshot: SceneSnapshot | null): Record<WorkflowStep, number | null> {
  return {
    tasks: snapshot?.working ?? null,
    review: snapshot?.pending ?? null,
    archives: snapshot?.data?.archive_total ?? null,
  };
}
export const officePartners = [
  { skillId: "observer", roleId: "notice", name: "观察记录员", stages: ["media", "notice"], modelRoles: ["media", "notice"] },
  { skillId: "interpreter", roleId: "recognize", name: "成长解读官", stages: ["recognize", "respond", "guidance"], modelRoles: ["guidance"] },
  { skillId: "care_aide", roleId: "daily", name: "照护与家园助手", stages: ["daily", "care"], modelRoles: ["daily"] },
  { skillId: "curator", roleId: "coordinator", name: "教研与档案管家", stages: ["assemble", "research", "coordinator"], modelRoles: ["research"] },
] as const;

export type OfficeSkillId = (typeof officePartners)[number]["skillId"];

export function officePartnerFor(roleId: string) {
  return officePartners.find((partner) =>
    partner.skillId === roleId || partner.stages.some((stage) => stage === roleId),
  );
}
