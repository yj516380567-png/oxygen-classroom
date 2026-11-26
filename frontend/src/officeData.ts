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

export type SpaceObject =
  | { kind: "place"; id: SpacePlace; wall?: "right" | "left" }
  | { kind: "desk"; id: string }
  | { kind: "sector"; id: number }
  | { kind: "file"; id: string }
  | { kind: "child-archive"; id: string }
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
