import { useBulkRecords } from "./BulkRecords";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import {
  ArrowRight,
  ArrowUpRight,
  Bell,
  BookOpen,
  CalendarDays,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Compass,
  Cpu,
  Database,
  FileCheck2,
  FileText,
  Flower2,
  HeartHandshake,
  HelpCircle,
  Images,
  LayoutDashboard,
  Leaf,
  Loader2,
  Maximize2,
  Menu,
  Moon,
  MoreHorizontal,
  Plus,
  Search,
  Settings2,
  ShieldCheck,
  Sprout,
  Sun,
  Users,
  X,
} from "lucide-react";
import {
  Child,
  Config,
  Dashboard,
  Observation,
  Sector,
  User,
  allClues,
  api,
  dateLabel,
  readableObservation,
  post,
  setBrowserSession,
  stageLabels,
} from "./api";
import {
  AddButton,
  BlockScene,
  CompassMark,
  Dialog,
  Empty,
  GrowthCompass,
  OxygenBrandLockup,
  SectionTitle,
  Tag,
} from "./visuals";
import { ObservationDetail } from "./recording";
import { BatchObservation } from "./batches";
import { presentationData, submissionView } from "./api";
import { DailyWorkbench } from "./daily";
import { ApplicationOverview } from "./overview";
import { ClassResearch, type ResearchSource } from "./ClassResearch";
import { OfficeWorkbench } from "./Office";
import type { Handoff } from "./officeData";
import { ResponsiveCare, type CareSubTab, type MemoryRef } from "./ResponsiveCare";
import { ChildArchive, GrowthHandbook, type GrowthSource } from "./GrowthHandbook";
import { WorkspaceTool, WorkspaceToolPanel } from "./WorkspaceTools";
import { DemoRehearsalBar, syncBucket, SyncStatusBadge, type DemoRehearsalState } from "./SyncStatus";
import type { EveningStatus } from "./SkillEvolution";
import { ParentCoachModal } from "./ParentCoachModal";
import { ChildAlbums } from "./ChildAlbums";

const GrowthBookWorkspace = lazy(() => import("./GrowthBookWorkspace"));

type Page =
  | "office"
  | "overview"
  | "daily"
  | "care"
  | "growth"
  | "albums"
  | "logs"
  | "home"
  | "records"
  | "compass"
  | "research";

export type OfficeSheetPage =
  | "daily"
  | "logs"
  | "care"
  | "records"
  | "compass"
  | "research"
  | "growth"
  | "albums"
  | "overview";

export type OfficeSheetOptions = {
  careTab?: CareSubTab;
  careRecordId?: string;
  dailyDay?: string;
  filter?: string;
  sector?: number;
  childId?: string;
  handbook?: { child?: string; period?: string };
};

const officeSheetMeta: Record<
  OfficeSheetPage,
  { title: string; subtitle: string; icon: typeof BookOpen }
> = {
  daily: {
    title: "今日班况",
    subtitle: "语音与文字解析晨午检、进餐、午睡、情绪与一日生活实录",
    icon: CalendarDays,
  },
  logs: {
    title: "家园日志",
    subtitle: "核对今日生活实录并整理发给对应家长的一对一家园日志",
    icon: FileText,
  },
  care: {
    title: "回应性照护",
    subtitle: "STAR 循证照护 · 9 大图式与原书 · 异常趋势雷达 · 西湖案例库 · 钉钉入表",
    icon: HeartHandshake,
  },
  records: {
    title: "观察记录",
    subtitle: "学习故事专业审核、历史观察钉钉入表筛选与批量管理",
    icon: BookOpen,
  },
  compass: {
    title: "成长罗盘",
    subtitle: "六个扇区 · 十二条观察线索 · 原研究母盘观测点与时间线证据",
    icon: Compass,
  },
  research: {
    title: "班级教研",
    subtitle: "全班发展覆盖热力图、活动情境分布与人机协同过程记录",
    icon: Users,
  },
  growth: {
    title: "成长手册",
    subtitle: "月度与学期成长手册整理、证据回溯与家长独立阅读端分享",
    icon: BookOpen,
  },
  albums: {
    title: "幼儿相册",
    subtitle: "按幼儿查看代表画面与可用人脸截帧，溯源原批次或观察记录",
    icon: Images,
  },
  overview: {
    title: "班级概况",
    subtitle: "应用规模、材料口径、系统运行健康与当前记录一页查看",
    icon: LayoutDashboard,
  },
};
const pages = [
  { id: "office", name: "实景教室", icon: Flower2 },
  { id: "overview", name: "应用概览", icon: LayoutDashboard },
  { id: "daily", name: "今日班况", icon: CalendarDays },
  { id: "care", name: "回应性照护", icon: HeartHandshake },
  {
    id: "home",
    name: "儿童观察与成长",
    icon: LayoutDashboard,

  },
  { id: "growth", name: "成长手册", icon: BookOpen },
  { id: "albums", name: "幼儿相册", icon: Images },
  { id: "logs", name: "家园日志", icon: FileText },
  { id: "records", name: "观察记录", icon: BookOpen },
  { id: "compass", name: "成长罗盘", icon: Compass },
  { id: "research", name: "班级教研", icon: Users },
] as const;

export default function App() {
  const [config, setConfig] = useState<Config | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [classId, setClassId] = useState("");
  const [page, setPage] = useState<Page>(() => {
    const view = new URLSearchParams(window.location.search).get("view");
    return view === "overview" || view === "care" || view === "growth" || view === "records" || view === "research" || (view === "albums" && !submissionView) ? view : "office";
  });
  const [dashboard, setDashboard] = useState<Dashboard | null>(null);
  const [children, setChildren] = useState<Child[]>([]);
  const [observations, setObservations] = useState<Observation[]>([]);
  const [dataClassId, setDataClassId] = useState("");
  const [syncRefreshNonce, setSyncRefreshNonce] = useState(0);
  const [days, setDays] = useState(7);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("all");
  const [syncFilter, setSyncFilter] = useState<"all" | "local" | "pending" | "uncertain" | "synced" | "failed">("all");
  const [obsRehearsal, setObsRehearsal] = useState<DemoRehearsalState | null>(null);
  const [selectedChild, setSelectedChild] = useState("all");
  const [selectedSector, setSelectedSector] = useState(0);
  const [activeBatch, setActiveBatch] = useState<string | null>(() =>
    new URLSearchParams(window.location.search).get("batch"),
  );
  const [newRecord, setNewRecord] = useState(Boolean(activeBatch));
  const [detail, setDetail] = useState<string | null>(()=>new URLSearchParams(location.search).get("observation"));
  const [showSettings, setShowSettings] = useState(false);
  const [evening, setEvening] = useState<{ classId: string; status: EveningStatus }>();
  const [workspaceTool, setWorkspaceTool] = useState<WorkspaceTool | null>(null);
  const [officeFocus, setOfficeFocus] = useState<{ target: "felt" | "archive" | "entry" | "diorama"; nonce: number } | null>(null);
  const [extraHandoffs, setExtraHandoffs] = useState<Handoff[]>([]);
  const [dailyFocusDay, setDailyFocusDay] = useState<string | undefined>();
  const [archiveChild, setArchiveChild] = useState<string>();
  const [pocketChildId, setPocketChildId] = useState<string | null>(null);
  const [workbenchCoachOpen, setWorkbenchCoachOpen] = useState(false);
  const [handbookTarget,setHandbookTarget] = useState<{child?:string;period?:string}>({});
  const [careTarget,setCareTarget] = useState<string|undefined>(()=>new URLSearchParams(location.search).get("care_record")||undefined);
  const [officeSheet, setOfficeSheet] = useState<OfficeSheetPage | null>(null);
  const [careSubTab, setCareSubTab] = useState<{ tab: CareSubTab; nonce: number } | null>(null);
  const [showHelp, setShowHelp] = useState(false);
  const [showNotifications, setShowNotifications] = useState(false);
  const [topbarToolsOpen, setTopbarToolsOpen] = useState(false);
  const topbarToolsRef = useRef<HTMLDivElement>(null);
  const [mobileNav, setMobileNav] = useState(false);
  const sidebarRef = useRef<HTMLElement>(null);
  const drawerTriggerRef = useRef<HTMLElement | null>(null);
  const [dark, setDark] = useState(() => {
    const saved = localStorage.getItem("miya-theme");
    return saved
      ? saved === "dark"
      : window.matchMedia("(prefers-color-scheme: dark)").matches;
  });
  const [systemReduced, setSystemReduced] = useState(
    () => window.matchMedia("(prefers-reduced-motion: reduce)").matches,
  );
  const [manualReduced, setManualReduced] = useState(
    () => localStorage.getItem("miya-reduced-motion") === "true",
  );
  const reducedMotion = systemReduced || manualReduced;
  const [error, setError] = useState("");
  const [toast, setToast] = useState<{
    message: string;
    error: boolean;
  } | null>(null);
  function notice(message: string, isError = false) {
    setToast({ message, error: isError });
  }
  useEffect(() => {
    document.documentElement.dataset.theme = dark ? "dark" : "light";
  }, [dark]);
  useEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const onScheme = () => {
      if (!localStorage.getItem("miya-theme")) setDark(media.matches);
    };
    media.addEventListener("change", onScheme);
    return () => media.removeEventListener("change", onScheme);
  }, []);
  function toggleTheme() {
    setDark((prev) => {
      const next = !prev;
      localStorage.setItem("miya-theme", next ? "dark" : "light");
      return next;
    });
  }
  useEffect(() => {
    document.documentElement.dataset.reducedMotion = reducedMotion ? "true" : "false";
  }, [reducedMotion]);
  useEffect(() => {
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    const onChange = () => setSystemReduced(media.matches);
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, []);
  function toggleReducedMotion() {
    setManualReduced((prev) => {
      const next = !prev;
      localStorage.setItem("miya-reduced-motion", String(next));
      return next;
    });
  }
  useEffect(() => {
    if (!mobileNav) return;
    drawerTriggerRef.current = document.activeElement as HTMLElement | null;
    requestAnimationFrame(() => {
      sidebarRef.current?.querySelector<HTMLElement>("nav button")?.focus();
    });
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setMobileNav(false);
        drawerTriggerRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mobileNav]);
  function closeMobileNav(restoreFocus = false) {
    setMobileNav(false);
    if (restoreFocus) requestAnimationFrame(() => drawerTriggerRef.current?.focus());
  }
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 5000);
    return () => clearTimeout(timer);
  }, [toast]);
  useEffect(() => {
    if (!topbarToolsOpen) return;
    const onDown = (event: MouseEvent) => {
      if (topbarToolsRef.current && !topbarToolsRef.current.contains(event.target as Node)) {
        setTopbarToolsOpen(false);
      }
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        setTopbarToolsOpen(false);
      }
    };
    document.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [topbarToolsOpen]);
  async function bootstrap() {
    setError("");
    try {
      const value = await api<Config>("/config");
      setConfig(value);
      let current: User;
      try {
        current = await api<User>("/auth/me");
      } catch {
        if (value.mode === "demo") await post("/auth/demo", {});
        else if (value.mode === "local") await post("/auth/local", {});
        else {
          const dd = await import("dingtalk-jsapi");
          const code = await new Promise<string>((resolve, reject) => {
            const timer = setTimeout(
              () => reject(new Error("请从学校钉钉工作台打开氧气教室")),
              12000,
            );
            dd.ready(() => {
              dd.runtime.permission
                .requestAuthCode({ corpId: value.corp_id })
                .then((result) => {
                  clearTimeout(timer);
                  resolve(result.code);
                })
                .catch(() => {
                  clearTimeout(timer);
                  reject(new Error("钉钉身份验证未完成，请从工作台重新进入"));
                });
            });
          });
          await post("/auth/dingtalk", { code });
        }
        current = await api<User>("/auth/me");
      }
      setBrowserSession(value.mode, current);
      setUser(current);
      setClassId(current.classes[0]?.id || "");
      if (!current.classes.length)
        setError("身份已验证，请管理员分配班级后使用。");
    } catch (issue) {
      setError((issue as Error).message);
    }
  }
  useEffect(() => {
    bootstrap();
  }, []);
  const loadSeq = useRef(0);
  const rehearsalSeq = useRef(0);
  const prevClassId = useRef("");
  const classIdRef = useRef(classId);
  classIdRef.current = classId;
  async function refreshDemoSyncState(targetClass = classIdRef.current) {
    const seq = ++rehearsalSeq.current;
    if (!targetClass || config?.mode !== "demo") {
      setObsRehearsal(null);
      return;
    }
    try {
      const state = await api<{ demo_rehearsal?: DemoRehearsalState | null }>(
        `/table-sync?class_id=${encodeURIComponent(targetClass)}`,
      );
      if (rehearsalSeq.current !== seq || classIdRef.current !== targetClass) return;
      setObsRehearsal(state.demo_rehearsal || null);
    } catch {
      // Ignore optional demo rehearsal preview errors
    }
  }
  async function load(expectedClass?: string) {
    const targetClass = expectedClass || classIdRef.current;
    if (!targetClass || targetClass !== classIdRef.current) return;
    const seq = ++loadSeq.current;
    try {
      const [data, roster, records] = await Promise.all([
        api<Dashboard>(`/dashboard?class_id=${encodeURIComponent(targetClass)}&days=${days}`),
        api<Child[]>(`/children?class_id=${encodeURIComponent(targetClass)}`),
        api<Observation[]>(`/observations?class_id=${encodeURIComponent(targetClass)}`),
      ]);
      if (loadSeq.current !== seq || classIdRef.current !== targetClass) return;
      setDashboard(data);
      setChildren(roster);
      setObservations(presentationData(records));
      setDataClassId(targetClass);
      void refreshDemoSyncState(targetClass);
    } catch (issue) {
      if (loadSeq.current !== seq || classIdRef.current !== targetClass) return;
      notice((issue as Error).message, true);
    }
  }
  useEffect(() => {
    const previous = prevClassId.current;
    prevClassId.current = classId;
    if (!previous || previous === classId) return;
    setArchiveChild(undefined);
    setPocketChildId(null);
    setWorkspaceTool(null);
    setExtraHandoffs([]);
    setSelectedChild("all");
    setSelectedSector(0);
    setFilter("all");
    setSyncFilter("all");
    setQuery("");
    setObsRehearsal(null);
    setDailyFocusDay(undefined);
    setCareTarget(undefined);
    setCareSubTab(null);
    setHandbookTarget({});
    setOfficeSheet(null);
  }, [classId]);
  useEffect(() => {
    load();
  }, [classId, days]);
  useEffect(() => {
    if (page !== "office" || !officeSheet) {
      document.body.classList.remove("office-sheet-scroll-lock");
      return;
    }
    document.body.classList.add("office-sheet-scroll-lock");
    const onKey = (event: KeyboardEvent) => {
      if (
        event.key !== "Escape" ||
        event.defaultPrevented ||
        newRecord ||
        detail ||
        archiveChild ||
        pocketChildId ||
        workspaceTool ||
        showSettings ||
        showHelp ||
        workbenchCoachOpen ||
        showNotifications
      ) {
        return;
      }
      const activeEl = document.activeElement as HTMLElement | null;
      if (
        activeEl &&
        (activeEl.tagName === "INPUT" ||
          activeEl.tagName === "TEXTAREA" ||
          activeEl.tagName === "SELECT" ||
          activeEl.isContentEditable)
      ) {
        return;
      }
      if (
        document.querySelector(
          '[role="dialog"][aria-modal="true"], .spatial-cmd-backdrop, .growth-meeting-backdrop, .vp-tour-shell, .orienteering-hud',
        )
      ) {
        return;
      }
      event.preventDefault();
      setOfficeSheet(null);
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.classList.remove("office-sheet-scroll-lock");
    };
  }, [
    page,
    officeSheet,
    newRecord,
    detail,
    archiveChild,
    pocketChildId,
    workspaceTool,
    showSettings,
    showHelp,
    workbenchCoachOpen,
    showNotifications,
  ]);
  function openRecordsWithFilter(nextFilter: string) {
    setFilter(nextFilter);
    if (nextFilter !== "confirmed") setSyncFilter("all");
    routeWorkbench("records");
  }
  function navigate(next: Page) {
    if (next === "home") setDays(7);
    if (next !== "daily") setDailyFocusDay(undefined);
    if (next !== "care") {
      setCareTarget(undefined);
      setCareSubTab(null);
    }
    if (next !== "growth") setHandbookTarget({});
    setOfficeSheet(null);
    setPage(next);
    setMobileNav(false);
    window.scrollTo({ top: 0, behavior: reducedMotion ? "auto" : "smooth" });
  }
  function openOfficeSheet(target: OfficeSheetPage, opts?: OfficeSheetOptions) {
    setDailyFocusDay(target === "daily" ? opts?.dailyDay : undefined);
    setHandbookTarget(target === "growth" && opts?.handbook ? opts.handbook : {});
    if (target === "care") {
      setCareTarget(opts?.careRecordId);
      const resolvedCareTab: CareSubTab = opts?.careTab ?? "evidence";
      setCareSubTab({ tab: resolvedCareTab, nonce: Date.now() });
    } else {
      setCareTarget(undefined);
      setCareSubTab(null);
    }
    if (target === "records" && opts?.filter) {
      setFilter(opts.filter);
      if (opts.filter !== "confirmed") setSyncFilter("all");
    }
    if (target === "compass") {
      if (opts?.childId !== undefined) setSelectedChild(opts.childId);
      if (opts?.sector !== undefined) setSelectedSector(opts.sector);
    }
    if (page !== "office") setPage("office");
    setOfficeSheet(target);
    setMobileNav(false);
  }
  function routeWorkbench(next: Page) {
    if (next === "office") {
      navigate("office");
      return;
    }
    if (page === "office" && next !== "home") {
      openOfficeSheet(next as OfficeSheetPage);
      return;
    }
    navigate(next);
  }
  function expandOfficeSheet() {
    if (!officeSheet) return;
    const target = officeSheet;
    setOfficeSheet(null);
    setPage(target);
    setMobileNav(false);
    window.scrollTo({ top: 0, behavior: reducedMotion ? "auto" : "smooth" });
  }
  const currentPage = pages.find((entry) => entry.id === page) || pages[0];
  const canUseAlbums = !submissionView && !!user && ["admin", "teacher", "reviewer"].includes(user.role);
  const activeClassName =
    user?.classes.find((room) => room.id === classId)?.name ||
    user?.classes[0]?.name ||
    "当前班级";
  const currentChildren = dataClassId === classId ? children : [];
  const currentObservations = dataClassId === classId ? observations : [];
  const filteredRecords = currentObservations.filter(
    (row) =>
      (filter === "all" ||
        (filter === "pending"
          ? row.stage !== "confirmed"
          : row.stage === filter)) &&
      (syncFilter === "all" ||
        (row.stage === "confirmed" &&
          syncBucket(row.table_sync_detail?.status || row.table_sync) === syncFilter)) &&
      (!query ||
        `${row.title}${row.child_name}${row.notes}${row.activity}`.includes(
          query,
        )),
  );
  const bulkRecords = useBulkRecords({
    classId, entries: filteredRecords.filter(row=>row.stage!=="processing").map(row=>({
      id:row.id,version:row.version,kind:"observation",label:`${row.child_name} · ${row.title}`,
    })), action:"批量删除观察", impact:"所选观察、关联支持和展示内容将被删除。其他记录仍使用的素材会保留。",
    refresh:()=>load(), notice,
  });
  const coverageChildren = new Set(currentChildren.filter(child=>child.consent&&!child.withdrawn).map(child=>child.id));
  const rangeEnd = Date.now();
  const rangeRecords = currentObservations.filter(row=>{
    const time=new Date(row.observed_at).getTime();
    return row.stage==="confirmed" && coverageChildren.has(row.child_id) &&
      time>=rangeEnd-days*86400000 && time<=rangeEnd;
  });
  const childRecords = rangeRecords.filter(
    (row) => selectedChild === "all" || row.child_id === selectedChild,
  );
  const compassSectors: Sector[] = (dashboard?.sectors || []).map((sector) => ({
    ...sector,
    count: childRecords.filter((row) =>
      row.analysis.interpretations?.some((item) =>
        sector.clues.includes(item.clue),
      ),
    ).length,
  }));
  const sector = compassSectors.find((entry) => entry.id === selectedSector);
  const compassRecords = childRecords.filter(
    (row) =>
      !sector ||
      row.analysis.interpretations?.some((item) =>
        sector.clues.includes(item.clue),
      ),
  );
  function openObservation(id: string) {
    const record = observations.find(row => row.id === id);
    if (record?.provenance.batch_id && record.stage !== "confirmed") {
      setActiveBatch(record.provenance.batch_id);
      setNewRecord(true);
    } else {
      setDetail(id);
    }
  }
  function openHandbook(child?:string,period?:string) {
    setArchiveChild(undefined);
    if (page === "office") {
      openOfficeSheet("growth", { handbook: { child, period } });
      return;
    }
    setHandbookTarget({child,period});
    navigate("growth");
  }
  function openGrowthSource(source:GrowthSource,childId?:string) {
    setArchiveChild(undefined);
    if(source.kind==="observation")openObservation(source.record_id);
    else if(source.kind==="care"){
      if (page === "office") openOfficeSheet("care", { careRecordId: source.record_id, careTab: "evidence" });
      else { setCareTarget(source.record_id); setCareSubTab({ tab: "evidence", nonce: Date.now() }); navigate("care"); }
    }
    else if(source.kind==="daily"){
      if (page === "office") openOfficeSheet("daily", { dailyDay: source.day });
      else { navigate("daily"); setDailyFocusDay(source.day); }
    }
    else if(source.kind==="month"){openHandbook(childId||handbookTarget.child,source.record_id);}
  }
  function openResearchSource(entry:ResearchSource) {
    if(entry.kind==="observation")openObservation(entry.record_id);
    if(entry.kind==="care"){
      if (page === "office") openOfficeSheet("care", { careRecordId: entry.record_id, careTab: "evidence" });
      else { setCareTarget(entry.record_id); setCareSubTab({ tab: "evidence", nonce: Date.now() }); navigate("care"); }
    }
    if(entry.kind==="daily"){
      if (page === "office") openOfficeSheet("daily", { dailyDay: entry.day });
      else { navigate("daily"); setDailyFocusDay(entry.day); }
    }
  }
  function openMemory(source:MemoryRef) {
    if(source.kind==="observation")openObservation(source.record_id);
    else if(source.kind==="care"){
      if (page === "office") openOfficeSheet("care", { careRecordId: source.record_id, careTab: "evidence" });
      else { setCareTarget(source.record_id); setCareSubTab({ tab: "evidence", nonce: Date.now() }); navigate("care"); }
    }
  }
  function recordRow(row: Observation, index: number, compact = false) {
    const media=row.assets.find(asset=>asset.frames.length||asset.kind==="image");
    return (
      <button
        className={`observation-row ${compact ? "compact" : ""}`}
        key={row.id}
        onClick={() => openObservation(row.id)}
      >
        <div className={`record-art art-${index % 4}`}>
          {media?.frames[0] ? (
            <img loading="lazy" src={row.original_media&&!submissionView?media.frames[0].raw_url:media.frames[0].safe_url} alt="观察画面" />
          ) : !submissionView&&row.original_media&&media?.kind==="image"?
            <img loading="lazy" src={media.url} alt="观察照片"/>:<BlockScene variant={index} />}
          {row.provenance.mode === "example" && <span>示例插画</span>}
        </div>
        <div className="record-info">
          <div className="record-title">
            <h3>{row.title}</h3>
            {row.provenance.source_observation_id&&<span className="tag green">关联新稿</span>}
            {!compact && (
              <>
                <Tag color={row.stage === "confirmed" ? "green" : "amber"}>
                  {stageLabels[row.stage]}
                </Tag>
                {row.stage === "confirmed" && !submissionView && (row.table_sync_detail || row.table_sync) && (
                  <SyncStatusBadge detail={row.table_sync_detail} status={row.table_sync} compact />
                )}
              </>
            )}
          </div>
          <p>
            {row.child_name}
            <i />
            {row.activity}
            <i />
            {dateLabel(row.observed_at, true)}
          </p>
          <div className="record-clues">
            {row.analysis.interpretations?.map((item) => (
              <span key={item.clue}>{item.clue}</span>
            ))}
            {!row.analysis.interpretations?.length && (
              <span>等待发现成长线索</span>
            )}
          </div>
        </div>
        {compact && (
          <Tag color={row.stage === "confirmed" ? "green" : "amber"}>
            {stageLabels[row.stage]}
          </Tag>
        )}
        <ChevronRight size={17} className="row-chevron" />
      </button>
    );
  }
  if (error)
    return (
      <div className="login-screen">
        <OxygenBrandLockup variant="hero" />
        <p>{error}</p>
        <button className="button primary" onClick={bootstrap}>
          重新连接
        </button>
      </div>
    );
  if (!user || !dashboard || !config)
    return (
      <div className="login-screen">
        <OxygenBrandLockup variant="hero" />
        <p>
          <Loader2 className="spin" size={18} />
          正在打开你的氧气教室
        </p>
      </div>
    );
  const stagePage: Page | null = page !== "office" ? page : officeSheet;
  const activeSheetMeta = officeSheet ? officeSheetMeta[officeSheet] : null;
  const ActiveSheetIcon = activeSheetMeta?.icon;
  const stageContent = stagePage ? (
    <>
      {stagePage === "overview" && (
        <ApplicationOverview
          key={classId}
          classId={classId}
          onOpen={openObservation}
          onRecord={() => setNewRecord(true)}
        />
      )}
      {stagePage === "albums" && (
        canUseAlbums ? (
          <ChildAlbums
            key={classId}
            classId={classId}
            notice={notice}
            covered={newRecord || workspaceTool?.kind === "data"}
            onUpload={() => {
              setActiveBatch(null);
              setNewRecord(true);
            }}
            onIdentity={() => setWorkspaceTool({ kind: "data", dataTab: "identities" })}
            onSource={(source, id) => {
              if (source === "batch") {
                setActiveBatch(id);
                setNewRecord(true);
              } else openObservation(id);
            }}
          />
        ) : (
          <p>相册向有编辑权限的本班教师开放。</p>
        )
      )}
      {stagePage === "care" && (
        <ResponsiveCare
          key={classId + ":" + (careTarget || "")}
          classId={classId}
          children={currentChildren}
          initialRecord={careTarget}
          initialSubTab={careSubTab?.tab}
          subTabNonce={careSubTab?.nonce}
          onSubTabChange={(nextTab) => setCareSubTab({ tab: nextTab, nonce: 0 })}
          syncRefreshNonce={syncRefreshNonce}
          onSource={openMemory}
          originals={config.original_media_class_id === classId}
          canEdit={!submissionView && ["teacher", "reviewer", "admin"].includes(user.role)}
          admin={user.role === "admin" && !submissionView}
          onOpenSyncPanel={() => setWorkspaceTool({ kind: "data", dataTab: "table-sync" })}
          onJumpDaily={() => routeWorkbench("daily")}
          onJumpGrowth={() => routeWorkbench("growth")}
          onJump3D={() => {
            setOfficeSheet(null);
            setOfficeFocus({ target: "felt", nonce: Date.now() });
            if (page !== "office") navigate("office");
          }}
        />
      )}
      {stagePage === "growth" && (
        <GrowthHandbook
          key={classId + ":" + (handbookTarget.child || "") + ":" + (handbookTarget.period || "")}
          classId={classId}
          children={currentChildren}
          initialChild={handbookTarget.child}
          initialPeriod={handbookTarget.period}
          canEdit={!submissionView && ["teacher", "reviewer", "admin"].includes(user.role)}
          admin={user.role === "admin" && !submissionView}
          onSource={openGrowthSource}
          onViewIn3D={(target) => {
            setOfficeSheet(null);
            setOfficeFocus({ target, nonce: Date.now() });
            if (page !== "office") navigate("office");
          }}
        />
      )}
      {(stagePage === "daily" || stagePage === "logs") && (
        <DailyWorkbench
          key={`${classId}-${stagePage}`}
          classId={classId}
          user={user}
          initialDay={stagePage === "daily" ? dailyFocusDay : undefined}
          view={stagePage}
          onNavigate={(next) => routeWorkbench(next as Page)}
          onObservation={(id) => {
            setDetail(id);
            load();
          }}
          notice={notice}
        />
      )}
      {stagePage === "home" && (
        <>
          <section className="welcome-banner">
            <div className="banner-content">
              <span className="banner-label">
                <Sprout size={15} />
                让学习被看见
              </span>
              <h2>
                从一次观察，
                <br />
                看见更多可能。
              </h2>
              <p>
                发现细微的尝试，读懂行为背后的学习，
                <br className="desktop-break" />
                把适宜的支持带回真实的教育现场。
              </p>
              <button
                onClick={() => {
                  routeWorkbench("compass");
                  setSelectedSector(0);
                }}
              >
                打开成长罗盘
                <ArrowUpRight size={17} />
              </button>
              <div className="banner-steps">
                <span>
                  <b>01</b>看见细节
                </span>
                <i />
                <span>
                  <b>02</b>读懂成长
                </span>
              </div>
            </div>
            <div className="banner-illustration">
              <div className="orbital orbit-one" />
              <div className="orbital orbit-two" />
              <span className="floating-chip chip-top">
                <span className="tiny-dot blue" />
                一次专注的尝试
              </span>
              <BlockScene variant={2} large />
              <span className="floating-chip chip-bottom">
                <CheckCircle2 size={15} />
                每一次成长都有迹可循
              </span>
              <span className="illustration-star star-one">✧</span>
              <span className="illustration-star star-two">✦</span>
            </div>
          </section>
          <div className="stats-grid">
            {[
              {
                title: "本周观察",
                value: dashboard.total,
                unit: "条",
                icon: BookOpen,
                color: "green",
                note: "已完成教师审核",
                target: "records",
              },
              {
                title: "已被看见的幼儿",
                value: dashboard.covered,
                unit: `/ ${dashboard.children_count}`,
                icon: Users,
                color: "blue",
                note: "近7天有已审核观察",
                target: "research",
              },
              {
                title: "等待专业审核",
                value: dashboard.pending,
                unit: "条",
                icon: FileCheck2,
                color: "amber",
                note: "从一条真实记录开始",
                target: "records",
              },
            ].map((item) => (
              <button
                className="stat-card"
                key={item.title}
                onClick={() => {
                  if (item.target === "records") {
                    openRecordsWithFilter(item.title === "等待专业审核" ? "pending" : "all");
                  } else {
                    routeWorkbench(item.target as Page);
                  }
                }}
              >
                <span className={`stat-icon ${item.color}`}>
                  <item.icon size={19} strokeWidth={1.7} />
                </span>
                <span className="stat-title">{item.title}</span>
                <span className="stat-value">
                  {item.value}
                  <small>{item.unit}</small>
                </span>
                <span className="stat-note">{item.note}</span>
                <ArrowUpRight className="stat-arrow" size={15} />
              </button>
            ))}
          </div>
          <div className="home-main-grid">
            <section className="panel recent-panel">
              <SectionTitle
                title="最近的观察与发现"
                subtitle="一段行为，一份值得珍藏的学习"
                action="全部记录"
                onAction={() => openRecordsWithFilter("all")}
              />
              <div className="observation-list">
                {currentObservations.slice(0, 3).map((row, index) => recordRow(row, index, true))}
              </div>
              {dashboard.pending > 0 ? (
                <button
                  className="panel-footer-link"
                  onClick={() => openRecordsWithFilter("pending")}
                >
                  <span className="tiny-dot amber" />
                  还有{dashboard.pending}条记录，等待你的专业回应
                  <ArrowRight size={15} />
                </button>
              ) : (
                <p className="panel-footer-done">
                  <CheckCircle2 size={14} />
                  所有观察记录均已完成专业审核
                </p>
              )}
            </section>
            <section className="panel compass-preview">
              <SectionTitle
                title="本周成长的线索"
                action="探索罗盘"
                onAction={() => routeWorkbench("compass")}
              />
              <GrowthCompass
                sectors={dashboard.sectors}
                compact
                onSelect={(id) => {
                  setSelectedSector(id);
                  routeWorkbench("compass");
                }}
              />
              <p className="chart-caption">
                <span className="tiny-dot green" />
                点击扇区，回到每一条观察证据
              </p>
            </section>
          </div>
          <div className="home-bottom-grid">
            <section className="insight-card">
              <Flower2 size={26} strokeWidth={1.3} />
              <div>
                <span className="eyebrow">本周关注</span>
                <h3>每个孩子，都值得被看见</h3>
                <p>
                  {dashboard.children_count - dashboard.covered > 0
                    ? `还有${dashboard.children_count - dashboard.covered}名幼儿，近7天尚缺已审核的观察。下一次，试着走近他们的游戏。`
                    : "本班所有幼儿近7天都已有已审核的观察，继续保持日常自然记录。"}
                </p>
                <button
                  className="text-button"
                  onClick={() => routeWorkbench("research")}
                >
                  查看班级关注分布
                  <ArrowRight size={15} />
                </button>
              </div>
            </section>
          </div>
        </>
      )}
      {stagePage === "records" && (
        <section className="panel records-page">
          <div className="list-toolbar">
            <div className="tabs">
              {[
                ["all", "全部记录"],
                ["pending", "待处理"],
                ["confirmed", "已审核"],
              ].map(([value, label]) => (
                <button
                  key={value}
                  className={filter === value ? "active" : ""}
                  onClick={() => {
                    setFilter(value);
                    if (value === "pending") setSyncFilter("all");
                  }}
                >
                  {label}
                  {value === "pending" && <span>{dashboard.pending}</span>}
                </button>
              ))}
            </div>
            <span className="muted">共{filteredRecords.length}条</span>
          </div>
          {!submissionView && (
            <DemoRehearsalBar
              classId={classId}
              rehearsal={obsRehearsal}
              focusKind="observation"
              onChanged={async () => {
                await load();
                await refreshDemoSyncState();
              }}
              notice={notice}
              onOpenSyncPanel={() => setWorkspaceTool({ kind: "data", dataTab: "table-sync" })}
            />
          )}
          {!submissionView &&
            (() => {
              const confirmed = currentObservations.filter((r) => r.stage === "confirmed");
              if (!confirmed.length) return null;
              const counts = { local: 0, pending: 0, uncertain: 0, synced: 0, failed: 0 };
              for (const r of confirmed) {
                const b = syncBucket(r.table_sync_detail?.status || r.table_sync);
                if (b in counts) counts[b as keyof typeof counts] += 1;
              }
              return (
                <div className="sync-summary-bar" aria-label="历史观察钉钉同步状态筛选">
                  <div className="sync-summary-filters">
                    <span className="muted">历史观察钉钉入表：</span>
                    <button
                      type="button"
                      className={`sync-filter-pill ${syncFilter === "all" ? "active" : ""}`}
                      onClick={() => setSyncFilter("all")}
                    >
                      全部已审核 <b>{confirmed.length}</b>
                    </button>
                    <button
                      type="button"
                      className={`sync-filter-pill ${syncFilter === "local" ? "active" : ""}`}
                      onClick={() => {
                        setFilter("confirmed");
                        setSyncFilter("local");
                      }}
                    >
                      仅本地未入表 <b>{counts.local}</b>
                    </button>
                    <button
                      type="button"
                      className={`sync-filter-pill ${syncFilter === "pending" ? "active" : ""}`}
                      onClick={() => {
                        setFilter("confirmed");
                        setSyncFilter("pending");
                      }}
                    >
                      待同步 <b>{counts.pending}</b>
                    </button>
                    <button
                      type="button"
                      className={`sync-filter-pill ${syncFilter === "uncertain" ? "active" : ""}`}
                      onClick={() => {
                        setFilter("confirmed");
                        setSyncFilter("uncertain");
                      }}
                    >
                      远端待核实 <b>{counts.uncertain}</b>
                    </button>
                    <button
                      type="button"
                      className={`sync-filter-pill ${syncFilter === "synced" ? "active" : ""}`}
                      onClick={() => {
                        setFilter("confirmed");
                        setSyncFilter("synced");
                      }}
                    >
                      已入钉钉表 <b>{counts.synced}</b>
                    </button>
                    {counts.failed > 0 && (
                      <button
                        type="button"
                        className={`sync-filter-pill ${syncFilter === "failed" ? "active" : ""}`}
                        onClick={() => {
                          setFilter("confirmed");
                          setSyncFilter("failed");
                        }}
                      >
                        同步未完成 <b>{counts.failed}</b>
                      </button>
                    )}
                  </div>
                  <button
                    type="button"
                    className="button small"
                    onClick={() => setWorkspaceTool({ kind: "data", dataTab: "table-sync" })}
                  >
                    <Database size={13} />
                    钉钉同步管理
                  </button>
                </div>
              );
            })()}
          {["teacher", "reviewer", "admin"].includes(user.role) && bulkRecords.controls}
          {filteredRecords.length ? (
            filteredRecords.map((row, index) => (
              <div className="bulk-row" key={row.id}>
                {bulkRecords.checkbox(row.id)}
                {recordRow(row, index)}
              </div>
            ))
          ) : (
            <Empty
              title={syncFilter !== "all" ? "当前同步状态下暂无观察记录" : "这里还没有观察记录"}
              text={
                syncFilter !== "all"
                  ? "可以切换上方同步状态筛选查看其他历史观察，或点「钉钉同步管理」查看明细。"
                  : "记录一段真实发生的游戏或互动，成长故事从这里开始。"
              }
              action={
                syncFilter !== "all" ? (
                  <button className="button" onClick={() => setSyncFilter("all")}>
                    查看全部已审核
                  </button>
                ) : (
                  <AddButton onClick={() => setNewRecord(true)} />
                )
              }
            />
          )}
        </section>
      )}
      {stagePage === "compass" && (
        <>
          <div className="view-toolbar">
            <div>
              <select
                aria-label="选择幼儿"
                value={selectedChild}
                onChange={(event) => setSelectedChild(event.target.value)}
              >
                <option value="all">全班幼儿</option>
                {currentChildren
                  .filter((child) => !child.withdrawn)
                  .map((child) => (
                    <option key={child.id} value={child.id}>
                      {child.name}
                    </option>
                  ))}
              </select>
              <span className="muted">{childRecords.length}条已审核观察</span>
            </div>
            <div className="segmented">
              {[7, 30, 90].map((value) => (
                <button
                  key={value}
                  className={days === value ? "active" : ""}
                  onClick={() => setDays(value)}
                >
                  近{value}天
                </button>
              ))}
            </div>
          </div>
          <div className="compass-page-grid">
            <section className="panel compass-large">
              <SectionTitle title="沿着成长的方向" subtitle="六个扇区 · 十二条观察线索" />
              <GrowthCompass
                sectors={compassSectors}
                selected={selectedSector}
                onSelect={(value) =>
                  setSelectedSector((previous) => (previous === value ? 0 : value))
                }
              />
              <div className="sector-legend">
                {compassSectors.map((entry) => (
                  <button
                    key={entry.id}
                    aria-pressed={entry.id === selectedSector}
                    className={entry.id === selectedSector ? "active" : ""}
                    onClick={() =>
                      setSelectedSector((previous) => (previous === entry.id ? 0 : entry.id))
                    }
                  >
                    <i style={{ background: entry.color }} />
                    {entry.name}
                    <b>{entry.count}</b>
                  </button>
                ))}
              </div>
              <p className="chart-caption">
                扇区呈现观察记录覆盖，不表示发展分数。点击查看观测点与相关证据。
              </p>
            </section>
            <section className="panel evidence-timeline">
              <SectionTitle
                title={sector ? `${sector.clues.join("与")}的证据` : "成长的时间线"}
                subtitle="点击记录，核对具体行为和支持过程"
                action={selectedSector ? "查看全部" : undefined}
                onAction={() => setSelectedSector(0)}
              />
              {sector && (
                <details className="story-basis compass-guide" open>
                  <summary>{sector.name} · 观测点</summary>
                  {sector.clues.map((clue) => (
                    <div key={clue}>
                      <h4>{clue}</h4>
                      <ul>
                        {sector.observation_points
                          ?.filter((p) => p.clue === clue)
                          .map((p) => (
                            <li key={p.id}>{p.text}</li>
                          ))}
                      </ul>
                    </div>
                  ))}
                  <small>来源：指领性罗盘原研究母盘</small>
                </details>
              )}
              {compassRecords.length ? (
                compassRecords.slice(0, 20).map((row, index) => (
                  <button
                    className="timeline-entry"
                    key={row.id}
                    onClick={() => openObservation(row.id)}
                  >
                    <span
                      className="timeline-marker"
                      style={{
                        background: compassSectors[(index + 1) % 6]?.color,
                      }}
                    />
                    <small>
                      {dateLabel(row.observed_at)} · {row.child_name}
                    </small>
                    <h3>{row.title}</h3>
                    <p>{readableObservation(row.analysis.facts?.[0]?.text || "", row)}</p>
                    <div className="record-clues">
                      {row.analysis.interpretations?.map((item) => (
                        <span key={item.clue}>{item.clue}</span>
                      ))}
                    </div>
                  </button>
                ))
              ) : (
                <Empty
                  title="等待下一次发现"
                  text="这个方向暂缺已审核的观察，可以在自然活动中持续关注。"
                />
              )}
            </section>
          </div>
        </>
      )}
      {stagePage === "research" && (
        <>
          <ClassResearch
            key={classId}
            classId={classId}
            canEdit={!submissionView && ["teacher", "reviewer", "admin"].includes(user.role)}
            onSource={openResearchSource}
          />
          <section className="panel heatmap-panel">
            <SectionTitle
              title="每个孩子，被看见的方向"
              subtitle={`近${days}天已审核观察，单元格显示相关线索的条数`}
            />
            <div className="heatmap-scroll">
              <table className="heatmap">
                <thead>
                  <tr>
                    <th>观察对象</th>
                    {allClues.map((clue) => (
                      <th key={clue}>{clue}</th>
                    ))}
                    <th>合计</th>
                  </tr>
                </thead>
                <tbody>
                  {(dataClassId === classId ? dashboard.coverage : []).map((child) => (
                    <tr key={child.id}>
                      <th>
                        <button
                          onClick={() => {
                            setSelectedChild(child.id);
                            setSelectedSector(0);
                            routeWorkbench("compass");
                          }}
                        >
                          {child.name}
                          <small>{child.code}</small>
                        </button>
                      </th>
                      {allClues.map((clue, index) => (
                        <td key={clue}>
                          <button
                            aria-label={`${child.name}${clue}${child.clues[clue]}条观察`}
                            onClick={() => {
                              setSelectedChild(child.id);
                              setSelectedSector(Math.floor(index / 2) + 1);
                              routeWorkbench("compass");
                            }}
                            style={{
                              background: child.clues[clue]
                                ? `color-mix(in srgb, ${dashboard.sectors[Math.floor(index / 2)].color} ${Math.min(85, child.clues[clue] * 22 + 20)}%, white)`
                                : "#f3f5f0",
                            }}
                          >
                            {child.clues[clue] || "·"}
                          </button>
                        </td>
                      ))}
                      <td className="heatmap-total">{child.count}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="chart-caption">点击单元格，查看支撑这一条线索的具体记录。</p>
          </section>
          <div className="research-bottom">
            <section className="panel">
              <SectionTitle title="观察发生在哪里" subtitle="已审核观察的活动情境分布" />
              <div className="activity-bars">
                {dashboard.activities.map((activity, index) => (
                  <div key={activity.name}>
                    <span>{activity.name}</span>
                    <div>
                      <i
                        style={{
                          transform: `scaleX(${activity.count / Math.max(...dashboard.activities.map((item) => item.count), 1)})`,
                          background: dashboard.sectors[index % 6].color,
                        }}
                      />
                    </div>
                    <b>{activity.count}</b>
                  </div>
                ))}
              </div>
            </section>
            <section className="panel">
              <SectionTitle title="人机协同的过程记录" subtitle="统计来源于系统内的真实操作日志" />
              <div className="process-metrics">
                <div>
                  <strong>
                    {Math.round(dashboard.review_seconds / 60)}
                    <small>分钟</small>
                  </strong>
                  <span>本期记录的审核用时</span>
                </div>

                <div>
                  <strong>
                    {observations.filter((row) => row.revision_count > 0).length}
                    <small>条</small>
                  </strong>
                  <span>留有教师修订的记录</span>
                </div>
              </div>
            </section>
          </div>
        </>
      )}
    </>
  ) : null;

  return (
    <div className={`app-shell ${page === "office" ? "office-mode" : ""}`}>
      <div
        className={`nav-scrim ${mobileNav ? "open" : ""}`}
        aria-hidden={!mobileNav}
        onClick={() => closeMobileNav(true)}
      />
      <aside ref={sidebarRef} className={`sidebar ${mobileNav ? "open" : ""}`}>
        <button className="brand" onClick={() => navigate("office")}>
          <OxygenBrandLockup variant="sidebar" />
        </button>
        <div className="workspace-label">
          教师工作台<span>{activeClassName}</span>
        </div>
        <nav aria-label="主要导航">
          <div className="sidebar-nav-group">
            <span className="sidebar-group-title">空间与日常</span>
            {[
              { id: "office" as Page, name: "教室现场", icon: Flower2, match: (p: Page) => p === "office" },
              {
                id: "daily" as Page,
                name: "今日带班",
                icon: CalendarDays,
                match: (p: Page) => p === "daily" || p === "logs" || p === "care",
              },
              {
                id: "records" as Page,
                name: "观察与教研",
                icon: BookOpen,
                match: (p: Page) => p === "records" || p === "compass" || p === "research" || p === "home" || p === "overview",
              },
              { id: "growth" as Page, name: "幼儿成长册", icon: Sprout, match: (p: Page) => p === "growth" },
              ...(canUseAlbums ? [{ id: "albums" as Page, name: "幼儿相册", icon: Images, match: (p: Page) => p === "albums" }] : []),
            ].map((item) => {
              const Icon = item.icon;
              const isActive = item.match(page);
              return (
                <button
                  key={item.id}
                  className={isActive ? "active" : ""}
                  onClick={() => navigate(item.id)}
                >
                  <Icon size={18} strokeWidth={1.7} />
                  <span>{item.name}</span>
                  {item.id === "records" && dashboard.pending > 0 && (
                    <b>{dashboard.pending}</b>
                  )}
                  {isActive && <i />}
                </button>
              );
            })}
          </div>
          <div className="sidebar-nav-group">
            <span className="sidebar-group-title">快捷教研助手</span>
            <button
              type="button"
              onClick={() => setWorkbenchCoachOpen(true)}
            >
              <HeartHandshake size={18} strokeWidth={1.7} />
              <span>家长沟通陪练</span>
            </button>
            <button
              type="button"
              onClick={() => navigate("office")}
            >
              <Users size={18} strokeWidth={1.7} />
              <span>方桌多伙伴圆桌会</span>
            </button>
          </div>
        </nav>
        <div className="sidebar-bottom">
          <button onClick={toggleTheme} aria-pressed={dark}>
            {dark ? <Sun size={18} /> : <Moon size={18} />}
            {dark ? "浅色外观" : "深色外观"}
          </button>
          <button onClick={() => setShowSettings(true)}>
            <Settings2 size={18} />
            系统与接入
            <ChevronRight size={14} />
          </button>
          <button onClick={() => setShowHelp(true)}>
            <HelpCircle size={18} />
            使用指南
            <ArrowUpRight size={14} />
          </button>
          <div className="profile">
            <span className="avatar teacher">师</span>
            <div>
              <strong>{user.name}</strong>
              <small>
                {config.mode === "demo" ? "本地试用空间" : "教师工作空间"}
              </small>
            </div>
            <span className="online-dot" />
          </div>
        </div>
      </aside>
      <div className="main-shell">
        <header className="topbar">
          <div className="breadcrumb">
            <button
              className="icon-button mobile-menu"
              aria-label="打开导航"
              onClick={() => setMobileNav(true)}
            >
              <Menu size={21} />
            </button>
            <span>我的工作空间</span>
            <ChevronRight size={13} />
            <strong>{currentPage.name}</strong>
          </div>
          <div className="topbar-actions">
            <div className="search-box">
              <Search size={16} />
              <input
                aria-label="搜索观察记录"
                placeholder="搜索观察记录、成长线索"
                value={query}
                onKeyDown={(event) => {
                  if (event.key === "Escape" && query) {
                    event.stopPropagation();
                    setQuery("");
                  }
                }}
                onChange={(event) => {
                  setQuery(event.target.value);
                  if (event.target.value) setPage("records");
                }}
              />
              {query && (
                <button
                  type="button"
                  className="search-clear"
                  aria-label="清空搜索"
                  onClick={() => setQuery("")}
                >
                  <X size={13} />
                </button>
              )}
            </div>
            <div className="office-mode-switch workbench-mode-switch" role="tablist" aria-label="空间切换">
              <button
                type="button"
                role="tab"
                aria-selected={false}
                onClick={() => navigate("office")}
              >
                <Leaf size={14} /> 教室现场
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={true}
                className="active"
              >
                <LayoutDashboard size={14} /> 教师工作台
              </button>
            </div>
            <div className="tools-popover-wrap" ref={topbarToolsRef}>
              <button
                type="button"
                className={`tools-popover-trigger topbar-tools-btn ${topbarToolsOpen ? "open" : ""}`}
                aria-expanded={topbarToolsOpen}
                aria-haspopup="menu"
                onClick={() => setTopbarToolsOpen((v) => !v)}
              >
                <Settings2 size={14} />
                <span>设置</span>
                <ChevronDown size={13} className="tools-chevron" />
              </button>
              {topbarToolsOpen && (
                <div className="tools-popover-menu" role="menu" aria-label="工作台高级配置">
                  <div className="tools-menu-section">
                    <small>工作台配置（按需调整）</small>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setTopbarToolsOpen(false);
                        setWorkspaceTool({ kind: "hub", tab: "skills" });
                      }}
                    >
                      <Users size={15} /> 岗位配置
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setTopbarToolsOpen(false);
                        setWorkspaceTool({ kind: "models" });
                      }}
                    >
                      <Cpu size={15} /> 模型接入
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setTopbarToolsOpen(false);
                        setWorkspaceTool({ kind: "knowledge" });
                      }}
                    >
                      <BookOpen size={15} /> 知识库
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setTopbarToolsOpen(false);
                        setWorkspaceTool({ kind: "data" });
                      }}
                    >
                      <Database size={15} /> 数据管理
                    </button>
                  </div>
                </div>
              )}
            </div>
            <button
              type="button"
              className={`notification-button ${dashboard.pending > 0 ? "has-pending" : ""}`}
              aria-label={dashboard.pending > 0 ? `查看待办（${dashboard.pending}条）` : "查看待办"}
              onClick={() => setShowNotifications(true)}
            >
              <Bell size={19} />
              {dashboard.pending > 0 && <i />}
            </button>
            <span className="top-divider" />
            {user.classes.length > 1 ? (
              <select
                className="class-select"
                aria-label="选择班级"
                value={classId}
                onChange={(event) => setClassId(event.target.value)}
              >
                {user.classes.map((room) => (
                  <option key={room.id} value={room.id}>
                    {room.name}
                  </option>
                ))}
              </select>
            ) : (
              <span className="class-badge">{activeClassName}</span>
            )}
          </div>
        </header>
        <main>
          {(submissionView ||
            config.mode === "demo" ||
            Boolean(config.ui_notice) ||
            !config.model_configured ||
            config.ai_mode !== "live") && (
            <div className="environment-note">
              <span>
                <i />
                {config.mode === "demo"
                  ? "示例体验"
                  : config.mode === "local"
                    ? "本机教室"
                    : "正式环境"}
                <b>·</b>
                {submissionView
                  ? `申报截图预览 · 幼儿姓名以编号呈现${config.ui_notice ? " · " + config.ui_notice : ""}`
                  : config.ui_notice ||
                    (config.mode === "demo"
                      ? "当前含合成示例，可完整体验业务流程"
                      : "人工记录可用 · 智能整理服务待配置")}
              </span>
              <button onClick={() => setShowSettings(true)}>
                {config.model_configured && config.ai_mode === "live"
                  ? "智能整理服务已配置"
                  : "查看接入配置"}
                <ArrowUpRight size={12} />
              </button>
            </div>
          )}
          <div className="page-header">
            <div>
              <h1>
                {page === "daily" || page === "logs" || page === "care"
                  ? `${activeClassName} · 今日带班`
                  : page === "records" || page === "compass" || page === "research"
                    ? `${activeClassName} · 观察与教研`
                    : page === "growth"
                      ? `${activeClassName} · 幼儿成长册`
                      : page === "home"
                        ? "把每一次发现，连成成长的故事"
                        : currentPage.name}
              </h1>
              <p>
                {
                  {
                    office: "把复杂留给系统，把时间留给小伢儿。",
                    overview: `${activeClassName}应用规模、材料口径与当前记录，一页查看。`,
                    home: "从真实的观察出发，让每一个孩子都被理解与支持。",
                    daily: "从今天的生活记录与温柔照护开始，陪伴每一位孩子。",
                    care: "用一日生活中的真实问题练习回应，记录成人做法与幼儿反应。",
                    growth: "翻阅每个孩子的成长故事书，或整理月度与学期成长手册。",
                    albums: "每段视频为每名幼儿保留一张代表画面和一张可用的人脸截帧。",
                    logs: "核对今日生活实录并整理家园日志，发给对应家长。",
                    records: "留住真实发生的学习，让专业判断与家园对话有迹可循。",
                    compass: "循着六个方向，看见孩子独特的成长轨迹。",
                    research: "从班级观察中发现线索，一起调整课程与支持。",
                  }[page]
                }
              </p>
              {(page === "daily" || page === "logs" || page === "care") && (
                <div className="workbench-subtabs" role="tablist" aria-label="今日带班子板块">
                  <button type="button" role="tab" aria-selected={page === "daily"} className={page === "daily" ? "active" : ""} onClick={() => navigate("daily")}>
                    今日班况
                  </button>
                  <button type="button" role="tab" aria-selected={page === "logs"} className={page === "logs" ? "active" : ""} onClick={() => navigate("logs")}>
                    家园日志
                  </button>
                  <button type="button" role="tab" aria-selected={page === "care"} className={page === "care" ? "active" : ""} onClick={() => navigate("care")}>
                    回应性照护
                  </button>
                </div>
              )}
              {(page === "records" || page === "compass" || page === "research" || page === "overview") && (
                <div className="workbench-subtabs" role="tablist" aria-label="观察与教研子板块">
                  <button type="button" role="tab" aria-selected={page === "records"} className={page === "records" ? "active" : ""} onClick={() => navigate("records")}>
                    观察记录 {dashboard.pending > 0 ? `(${dashboard.pending}待审)` : ""}
                  </button>
                  <button type="button" role="tab" aria-selected={page === "compass"} className={page === "compass" ? "active" : ""} onClick={() => navigate("compass")}>
                    成长罗盘
                  </button>
                  <button type="button" role="tab" aria-selected={page === "research"} className={page === "research" ? "active" : ""} onClick={() => navigate("research")}>
                    班级教研
                  </button>
                  <button type="button" role="tab" aria-selected={page === "overview"} className={page === "overview" ? "active" : ""} onClick={() => navigate("overview")}>
                    班级概况
                  </button>
                </div>
              )}
            </div>
            <div className="page-header-action">
              {page === "growth" && canUseAlbums && <button type="button" className="button" onClick={() => navigate("albums")}>
                <Images size={16} /> 幼儿相册
              </button>}
              {page === "growth" && !submissionView && currentChildren.some((c) => c.consent && !c.withdrawn) && (
                <button
                  type="button"
                  className="button"
                  onClick={() => {
                    const consented = currentChildren.filter((c) => c.consent && !c.withdrawn);
                    const target =
                      (handbookTarget.child
                        ? consented.find((c) => c.id === handbookTarget.child)
                        : undefined) ||
                      consented.find((c) =>
                        currentObservations.some((o) => o.child_id === c.id && o.stage === "confirmed"),
                      ) ||
                      consented[0];
                    if (target) setPocketChildId(target.id);
                  }}
                >
                  <Sprout size={15} /> 打开成长书
                </button>
              )}
              {page !== "care" && page !== "growth" && page !== "albums" && <AddButton onClick={() => setNewRecord(true)} />}
            </div>
          </div>
          {page === "office" && (
            <OfficeWorkbench
              classId={classId}
              className={activeClassName}
              children={currentChildren}
              observations={currentObservations}
              teacher={user.name}
              eveningStatus={evening?.classId === classId ? evening.status : undefined}
              onEveningStatus={(status) => setEvening({ classId, status })}
              initialFocus={officeFocus}
              agentHubOpen={workspaceTool?.kind === "hub"}
              activeToolKind={workspaceTool?.kind || null}
              activeToolTab={workspaceTool?.tab || null}
              activeDataTab={workspaceTool?.dataTab || null}
              activeOfficeSheet={officeSheet}
              activeCareSubTab={careSubTab?.tab || null}
              canUseAlbums={canUseAlbums}
              extraHandoffs={extraHandoffs}
              dark={dark}
              onToggleTheme={toggleTheme}
              reduced={reducedMotion}
              systemReduced={systemReduced}
              onToggleReduced={toggleReducedMotion}
              canEdit={!submissionView && ["teacher", "reviewer", "admin"].includes(user.role)}
              onOpenTool={setWorkspaceTool}
              onOpenOfficeSheet={openOfficeSheet}
              onCloseOfficeSheet={() => setOfficeSheet(null)}
              onOpenFullWorkbench={() => {
                if (officeSheet) {
                  expandOfficeSheet();
                } else {
                  navigate("daily");
                }
              }}
              onOpenSettings={() => setShowSettings(true)}
              onDailyDate={(date) => openOfficeSheet("daily", { dailyDay: date })}
              onNavigate={(next) => routeWorkbench(next as Page)}
              onOpenGrowth={() => openOfficeSheet("growth")}
              onCompass={(id) => {
                setDays(30);
                openOfficeSheet("compass", { childId: "all", sector: id });
              }}
              onArchives={() => {
                setQuery("");
                openOfficeSheet("records", { filter: "confirmed" });
              }}
              onChildArchive={setArchiveChild}
              onPocketWorld={setPocketChildId}
              onRecord={() => setNewRecord(true)}
              onBatch={(id) => {
                setActiveBatch(id);
                setNewRecord(true);
              }}
              onObservation={openObservation}
              onResearchSource={openResearchSource}
              onChanged={load}
              notice={notice}
            />
          )}
          {stagePage && (
            <div
              className={
                page === "office" && officeSheet
                  ? "office-stage-sheet-layer"
                  : "workbench-stage-layer"
              }
              role={page === "office" && officeSheet ? "region" : undefined}
              aria-label={
                page === "office" && officeSheet && activeSheetMeta
                  ? `${activeSheetMeta.title}原地浮窗`
                  : undefined
              }
            >
              <section
                className={
                  page === "office" && officeSheet
                    ? "office-stage-sheet"
                    : "workbench-stage-card"
                }
              >
                {page === "office" && officeSheet && activeSheetMeta && ActiveSheetIcon && (
                  <header key="sheet-head" className="office-stage-sheet-head">
                    <div className="office-stage-sheet-lead">
                      <span className="office-stage-sheet-icon" aria-hidden="true">
                        <ActiveSheetIcon size={18} />
                      </span>
                      <div className="office-stage-sheet-titles">
                        <div className="office-stage-sheet-title-row">
                          <h2>{activeSheetMeta.title}</h2>
                          <span className="office-stage-sheet-pill">
                            {activeClassName} · 原地浮窗
                          </span>
                        </div>
                        <p>{activeSheetMeta.subtitle}</p>
                      </div>
                    </div>
                    <div className="office-stage-sheet-actions">
                      {officeSheet === "growth" && canUseAlbums && (
                        <button
                          type="button"
                          className="button small"
                          onClick={() => openOfficeSheet("albums")}
                        >
                          <Images size={14} /> 幼儿相册
                        </button>
                      )}
                      {officeSheet === "growth" &&
                        !submissionView &&
                        currentChildren.some((c) => c.consent && !c.withdrawn) && (
                          <button
                            type="button"
                            className="button small"
                            onClick={() => {
                              const consented = currentChildren.filter(
                                (c) => c.consent && !c.withdrawn,
                              );
                              const target =
                                (handbookTarget.child
                                  ? consented.find((c) => c.id === handbookTarget.child)
                                  : undefined) ||
                                consented.find((c) =>
                                  currentObservations.some(
                                    (o) => o.child_id === c.id && o.stage === "confirmed",
                                  ),
                                ) ||
                                consented[0];
                              if (target) setPocketChildId(target.id);
                            }}
                          >
                            <Sprout size={14} /> 打开成长书
                          </button>
                        )}
                      {officeSheet !== "care" &&
                        officeSheet !== "growth" &&
                        officeSheet !== "albums" &&
                        !submissionView &&
                        ["teacher", "reviewer", "admin"].includes(user.role) && (
                          <button
                            type="button"
                            className="button primary small"
                            onClick={() => setNewRecord(true)}
                          >
                            <Plus size={14} /> 记观察
                          </button>
                        )}
                      <button
                        type="button"
                        className="button small office-stage-sheet-expand"
                        onClick={expandOfficeSheet}
                        aria-label="展开全屏工作台"
                        title="展开为经典全屏教师工作台（保留当前内容与草稿）"
                      >
                        <Maximize2 size={13} /> <span>展开全屏</span>
                      </button>
                      <button
                        type="button"
                        className="office-stage-sheet-close"
                        aria-label="收起浮窗回到 3D 教室"
                        title="收起浮窗回到 3D 教室（Esc）"
                        onClick={() => setOfficeSheet(null)}
                      >
                        <X size={16} />
                      </button>
                    </div>
                  </header>
                )}
                <div
                  key="stage-body"
                  className={
                    page === "office" && officeSheet
                      ? "office-stage-sheet-body"
                      : "workbench-stage-body"
                  }
                >
                  <div key={stagePage} className="page-stage">
                    {stageContent}
                  </div>
                </div>
              </section>
            </div>
          )}
          <footer className="main-footer">
            <span>
              <CompassMark size={18} />
              氧气教室
            </span>
            <span>
              从“制氧”到“育氧”
            </span>
          </footer>
        </main>
      </div>
      <nav className="mobile-bottom-nav" aria-label="手机导航">
        {pages
          .filter((entry) =>
            ["daily", "home", "logs", "compass"].includes(entry.id),
          )
          .map((entry) => {
            const Icon = entry.icon;
            return (
              <button
                className={page === entry.id ? "active" : ""}
                key={entry.id}
                onClick={() => navigate(entry.id)}
              >
                <Icon size={21} />
                <span>{entry.id === "home" ? "观察与成长" : entry.name}</span>
              </button>
            );
          })}
        <button
          className={!["daily", "home", "logs", "compass"].includes(page) ? "active" : ""}
          onClick={() => setMobileNav(true)}
        >
          <MoreHorizontal size={22} />
          <span>更多</span>
        </button>
      </nav>
      {newRecord && (
        <BatchObservation
          classId={classId}
          canEdit={!submissionView&&["teacher","reviewer","admin"].includes(user.role)}
          initialId={activeBatch}
          children={children}
          onChanged={load}
          onClose={() => { setNewRecord(false); setActiveBatch(null); }}
          onCreated={(id) => {
            setNewRecord(false);
            setActiveBatch(null);
            setDetail(id);
            load();
          }}
          notice={notice}
        />
      )}
      {detail && (!submissionView||children.length>0) && (
        <ObservationDetail
          key={detail}
          id={detail}
          children={children}
          canEdit={!submissionView&&["teacher","reviewer","admin"].includes(user.role)}
          onClose={() => setDetail(null)}
          onChanged={load}
          notice={notice}
          onRegenerate={(batchId) => {setDetail(null);setActiveBatch(batchId);setNewRecord(true);}}
          onOpenSyncPanel={() => setWorkspaceTool({ kind: "data", dataTab: "table-sync" })}
        />
      )}
      {archiveChild && children.some((child) => child.id === archiveChild && child.class_id === classId) && (
        <ChildArchive
          key={archiveChild}
          classId={classId}
          child={children.find((child) => child.id === archiveChild)!}
          onClose={() => setArchiveChild(undefined)}
          onSource={openGrowthSource}
          onHandbook={(period) => openHandbook(archiveChild, period)}
          onPocketWorld={() => setPocketChildId(archiveChild)}
        />
      )}
      {pocketChildId &&
        currentChildren.some(
          (child) =>
            child.id === pocketChildId &&
            child.class_id === classId &&
            child.consent &&
            !child.withdrawn,
        ) && (
        <Suspense
          fallback={
            <div className="pocket-world-backdrop" role="status">
              <div className="pocket-world-loading">
                <Loader2 className="spin" size={20} /> 正在翻开绘本成长书…
              </div>
            </div>
          }
        >
          <GrowthBookWorkspace
            key={pocketChildId}
            child={currentChildren.find((child) => child.id === pocketChildId)!}
            canEdit={!submissionView && ["teacher", "reviewer", "admin"].includes(user.role)}
            observations={currentObservations}
            reduced={reducedMotion}
            onClose={() => setPocketChildId(null)}
            onOpenObservation={(obsId) => {
              setPocketChildId(null);
              openObservation(obsId);
            }}
            notice={notice}
          />
        </Suspense>
      )}
      {workspaceTool && (
        <WorkspaceToolPanel
          key={`${classId}-${workspaceTool.kind}-${workspaceTool.dataTab || ""}-${workspaceTool.skillId || ""}-${workspaceTool.tab || ""}-${workspaceTool.prompt || ""}`}
          tool={workspaceTool}
          eveningStatus={evening?.classId === classId ? evening.status : undefined}
          onEveningStatus={(status) => setEvening({ classId, status })}
          classId={classId}
          children={children}
          canEdit={!submissionView && ["teacher", "reviewer", "admin"].includes(user.role)}
          notice={notice}
          onJumpDaily={() => { setWorkspaceTool(null); routeWorkbench("daily"); }}
          onOpenObservationInput={() => { setWorkspaceTool(null); setNewRecord(true); }}
          onOpenObservation={(obsId) => { setWorkspaceTool(null); openObservation(obsId); }}
          onOpenCare={(careId) => {
            setWorkspaceTool(null);
            if (page === "office") openOfficeSheet("care", { careRecordId: careId, careTab: "evidence" });
            else {
              setCareTarget(careId);
              setCareSubTab({ tab: "evidence", nonce: Date.now() });
              navigate("care");
            }
          }}
          onDataChanged={() => {
            void load();
            void refreshDemoSyncState();
            setSyncRefreshNonce((n) => n + 1);
          }}
          onSimulateHandoffs={(pairs) => {
            const nowIso = new Date().toISOString();
            const generated: Handoff[] = pairs.map((pair, idx) => ({
              id: `collab-${Date.now()}-${idx}`,
              source: pair.source,
              target: pair.target,
              business_id: "collab",
              at: nowIso,
            }));
            setExtraHandoffs((prev) => [...generated, ...prev].slice(0, 20));
          }}
          onClose={() => setWorkspaceTool(null)}
        />
      )}
      {showSettings && (
        <Dialog
          title="系统与接入"
          subtitle="这里展示当前实际配置状态。"
          onClose={() => setShowSettings(false)}
        >
          <div className="dialog-body settings-panel">
            {[
              [
                "运行环境",
                config.mode === "demo"
                  ? "本地试用 · 含合成示例"
                  : config.mode === "local"
                    ? `氧气教室 · ${activeClassName}`
                    : "正式环境",
              ],
              [
                "智能分析",
                config.ai_mode === "live" && config.model_configured
                  ? `${config.text_model || "模型"} · 已配置，按真实材料验收`
                  : "人工记录和规则辅助草稿可用",
              ],
              [
                "本地语音",
                config.asr_enabled
                  ? "已开启本地转写"
                  : "待配置，可人工补录原话",
              ],
              [
                "钉钉工作台",
                config.corp_id
                  ? "已填写企业信息，待端到端核验"
                  : "待管理员配置企业内部H5应用",
              ],
              ["数据权限", "服务端按班级、角色及幼儿授权状态校验"],
            ].map(([title, value]) => (
              <div className="setting-row" key={title}>
                <ShieldCheck size={18} />
                <div>
                  <strong>{title}</strong>
                  <p>{value}</p>
                </div>
              </div>
            ))}
            <p className="helper">
              部署时在服务器的 .env
              文件填写凭证，并通过管理工具导入班级、教师、幼儿授权和知识原件。操作说明随项目提供。
            </p>
          </div>
        </Dialog>
      )}
      {showHelp && (
        <Dialog
          title="从一次观察开始"
          subtitle="把专业判断带回每一天的教育现场。"
          onClose={() => setShowHelp(false)}
        >
          <div className="dialog-body guide">
            <ol>
              <li>
                <b>记录真实发生的行为</b>
                <p>添加照片、语音、短视频或文字；画面处理后对应幼儿姓名。</p>
              </li>
              <li>
                <b>整理成完整故事</b>
                <p>系统整理原始素材和可用转写，分别生成注意、识别、回应及教学建议。</p>
              </li>
              <li>
                <b>完成专业审核</b>
                <p>阅读完整结果，发现错误直接修改，最后一次确认本批选中的记录。</p>
              </li>
              <li>
                <b>让支持继续发生</b>
                <p>确认后的观察与支持计划会自动汇入幼儿个人档案、成长罗盘与班级教研。</p>
              </li>
            </ol>
            <button
              className="button primary"
              onClick={() => {
                setShowHelp(false);
                setNewRecord(true);
              }}
            >
              <Plus size={17} />
              开始记录
            </button>
          </div>
        </Dialog>
      )}
      {workbenchCoachOpen && (
        <ParentCoachModal
          classId={classId}
          onClose={() => setWorkbenchCoachOpen(false)}
          notice={notice}
        />
      )}
      {showNotifications && (
        <Dialog
          title="等待你的回应"
          subtitle="未完成的审核和支持计划集中在这里。"
          onClose={() => setShowNotifications(false)}
        >
          <div className="dialog-body notification-list">
            {dashboard.pending > 0 ? (
              <button
                onClick={() => {
                  setShowNotifications(false);
                  openRecordsWithFilter("pending");
                }}
              >
                <FileCheck2 size={22} />
                <div>
                  <strong>{dashboard.pending}条观察待处理</strong>
                  <p>核对材料，完成你的专业回应。</p>
                </div>
                <ChevronRight size={18} />
              </button>
            ) : (
              <Empty
                title="当前没有待办审核"
                text="所有观察记录已完成审核，新的发现会第一时间出现在这里。"
              />
            )}
          </div>
        </Dialog>
      )}
      {toast && (
        <div
          key={toast.message}
          className={`toast ${toast.error ? "error" : ""} ${page === "office" ? "in-office" : ""}`}
          role="status"
        >
          {toast.error ? <HelpCircle size={18} /> : <CheckCircle2 size={18} />}
          <span>{toast.message}</span>
          <button onClick={() => setToast(null)} aria-label="关闭提示">
            <X size={15} />
          </button>
        </div>
      )}
    </div>
  );
}
