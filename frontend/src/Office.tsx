import { isVideoFile } from "./FullVideoTimeline";
import { useBulkRecords, BulkEntry } from "./BulkRecords";
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import {
  Archive,
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  Check,
  ChevronDown,
  ChevronRight,
  ClipboardCheck,
  Clock,
  Compass,
  Cpu,
  Database,
  Eye,
  FileText,
  Flower2,
  HeartHandshake,
  House,
  LayoutDashboard,
  LayoutGrid,
  Leaf,
  Loader2,
  Maximize2,
  MessageCircle,
  Mic,
  Minimize2,
  Moon,
  Move,
  Paperclip,
  Pause,
  Pin,
  Play,
  Plus,
  RotateCcw,
  Send,
  Settings2,
  Sparkles,
  Square,
  Sun,
  Sunrise,
  Tv,
  Users,
  Volume2,
  X,
} from "lucide-react";
import type { ResearchSource } from "./ClassResearch";
import { api, Child, Observation, patch, post } from "./api";
import { EvolutionCounts, loadEveningStatus, reflectSkills, reflectionMessage, type AgentHubTab, type EveningStatus } from "./SkillEvolution";
import { Dialog, OxygenBrandLockup } from "./visuals";
import { LearningMethodsDetails, TeacherGuidanceDetails } from "./LearningStory";
import "./office.css";
import { SpaceDataDialog, SpaceShortcuts } from "./OfficeSpaceData";
import type { OrienteeringRealMoment } from "./OrienteeringHud";
import {
  defaultLightingMood,
  officePartnerFor,
  officePartners,
  type OfficeSkillId,
  workstationLabels,
  type DeskData,
  type FeltPin,
  type Handoff,
  type LightingMood,
  type OfficeRole,
  type SceneData,
  type SceneSnapshot,
  type SpaceObject,
  type SpacePlace,
  type TvChannel,
} from "./officeData";
import { FeltBoardDrawer, loadFeltBoard } from "./FeltBoardDrawer";
import { ClassroomTvDrawer } from "./ClassroomTvDrawer";
import { RoundtableDrawer } from "./RoundtableDrawer";
import { ParentCoachModal } from "./ParentCoachModal";
import { SpatialInsightsDrawer } from "./SpatialInsightsDrawer";
import { ParentTourOverlay } from "./ParentTourOverlay";
import type { CameraFocusTarget } from "./OfficeScene3D";
import type { GhostPinDraft } from "./officeWorld3d";
import { SpatialCommandBar } from "./SpatialCommandBar";
import {
  computeSpatialAnalytics,
  LENS_META,
  loadZoneLayout,
  resetZoneLayout,
  saveZoneLayout,
  normalizeZoneRotation,
  type ClassroomZoneId,
  type SpatialCommandResult,
  type SpatialLens,
  type ZoneLayoutItem,
} from "./spatialIntelligence";
import {
  actualModel,
  hasVisualFiles,
  ModelCapability,
  ModelSelection,
  TaskModelFields,
  TaskModelReceipt,
  WorkspaceTool,
} from "./WorkspaceTools";
import { loadClassAgents, type StudioAgent } from "./studioStore";

type Batch = {
  id: string;
  version: number;
  archived: boolean;
  title: string;
  status: string;
  count: number;
  review_count: number;
  failed_count: number;
  insufficient_count?: number;
  progress: number;
  phase: string;
  error: string;
  job_status: string;
  created_at: string;
};
type Task = {
  id: string;
  capability: string;
  instruction: string;
  status: string;
  version: number;
  result: Record<string, any>;
  model_selection?: ModelSelection;
  model_snapshot?: ModelSelection;
  error: string;
  created_at: string;
};
type Event = {
  id: string;
  role: string;
  phase: string;
  status: string;
  model: string;
  usage: Record<string, number>;
  error: string;
  business_id: string;
  at: string;
};
type State = {
  engine: { available: boolean; message: string; model: string };
  worker: { online: boolean; last_seen: string | null };
  roles: OfficeRole[];
  capabilities: { id: string; name: string; description: string; action: string }[];
  batches: Batch[];
  tasks: Task[];
  pending: number;
  events: Event[];
  handoffs: Handoff[];
  prompt_version: string;
  research_version: string;
  sample: boolean;
};

type Props = {
  classId: string;
  className: string;
  children: Child[];
  observations: Observation[];
  teacher: string;
  initialFocus?: { target: "felt" | "archive" | "entry" | "diorama"; nonce: number } | null;
  agentHubOpen?: boolean;
  eveningStatus?: EveningStatus;
  onEveningStatus: (status: EveningStatus) => void;
  extraHandoffs?: Handoff[];
  dark?: boolean;
  onToggleTheme?: () => void;
  reduced?: boolean;
  systemReduced?: boolean;
  onToggleReduced?: () => void;
  canEdit: boolean;
  onOpenTool: (tool: WorkspaceTool) => void;
  onDailyDate: (day: string) => void;
  onNavigate: (page: string) => void;
  onOpenGrowth: () => void;
  onCompass: (id: number) => void;
  onArchives: () => void;
  onChildArchive: (id: string) => void;
  onPocketWorld: (id: string) => void;
  onRecord: () => void;
  onBatch: (id: string) => void;
  onObservation: (id: string) => void;
  onResearchSource: (entry: ResearchSource) => void;
  onChanged: () => void;
  notice: (msg: string, error?: boolean) => void;
};

const statusLabels: Record<string, string> = {
  queued: "等待开始",
  running: "正在处理",
  draft: "待补充",
  mapping: "待对应姓名",
  timeline: "全片分析完成",
  processing: "正在整理",
  review: "待教师审核",
  confirmed: "已确认",
  failed: "需要重试",
  waiting: "等待连接",
  succeeded: "已完成",
  cancelled: "已停止",
  manual: "待补充素材",
};

const lightingMeta: Record<LightingMood, { label: string; tip: string; icon: typeof Sun }> = {
  morning: { label: "晨光", tip: "清透晨光 · 点击切换午后暖阳", icon: Sunrise },
  afternoon: { label: "午后", tip: "午后暖阳 · 点击切换傍晚壁灯", icon: Sun },
  evening: { label: "傍晚", tip: "傍晚壁灯 · 点击切换清透晨光", icon: Moon },
};

const lightingOrder: LightingMood[] = ["morning", "afternoon", "evening"];

const OfficeScene3D = lazy(() => import("./OfficeScene3D"));

function localDay() {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Shanghai" }).format(new Date());
}

export function OfficeWorkbench({
  classId,
  className,
  children,
  observations,
  teacher,
  initialFocus = null,
  agentHubOpen = false,
  eveningStatus,
  onEveningStatus,
  extraHandoffs = [],
  dark = false,
  onToggleTheme,
  reduced = false,
  systemReduced = false,
  onToggleReduced,
  canEdit,
  onOpenTool,
  onDailyDate,
  onNavigate,
  onOpenGrowth,
  onCompass,
  onArchives,
  onChildArchive,
  onPocketWorld,
  onRecord,
  onBatch,
  onObservation,
  onResearchSource,
  onChanged,
  notice,
}: Props) {
  const [sceneMode, setSceneMode] = useState(
    () => localStorage.getItem("miya-office-layout") !== "overview",
  );
  const [lighting, setLighting] = useState<LightingMood>(() => {
    const saved = localStorage.getItem("jianya-lighting") as LightingMood | null;
    if (saved === "morning" || saved === "afternoon" || saved === "evening") return saved;
    return dark ? "evening" : defaultLightingMood();
  });
  const [eveningOpen, setEveningOpen] = useState(false);
  const [eveningError, setEveningError] = useState("");
  const [dreamOutcome, setDreamOutcome] = useState<{ text: string; error?: boolean }>();
  const dreamRequest = useRef<AbortController | null>(null);
  const [reflecting, setReflecting] = useState(false);
  const [reflectionHandoffs, setReflectionHandoffs] = useState<Handoff[]>([]);
  const eveningRequest = useRef<AbortController | null>(null);
  const [dock, setDock] = useState<"tasks" | "compose" | "felt" | "roundtable" | "tv" | null>(null);
  const [tvChannel, setTvChannel] = useState<TvChannel>("radar");
  const [tvAutoCycle, setTvAutoCycle] = useState(true);
  const [tvMomentIndex, setTvMomentIndex] = useState(0);
  const [roundtableParticipants, setRoundtableParticipants] = useState<string[]>([]);
  const [roundtableSpeaker, setRoundtableSpeaker] = useState<string | null>(null);
  const [parentCoachOpen, setParentCoachOpen] = useState(false);
  const [insightsOpen, setInsightsOpen] = useState(false);
  const [insightsTab, setInsightsTab] = useState<"heatmap" | "social">("heatmap");
  const [parentTourOpen, setParentTourOpen] = useState(false);
  const vrHeadOffsetRef = useRef({ yaw: 0, pitch: 0 });
  const vrPoseHandlerRef = useRef<((pose: { dYaw: number; dPitch: number }) => void) | null>(null);
  const [activeFeltWall, setActiveFeltWall] = useState<"right" | "left">("right");
  const [selectedPinId, setSelectedPinId] = useState<string | null>(null);
  const [placingPin, setPlacingPin] = useState<GhostPinDraft | null>(null);
  const [placementTrigger, setPlacementTrigger] = useState<{
    x: number;
    y: number;
    wall: "right" | "left";
    scale: number;
    nonce: number;
  } | null>(null);
  const [toolsOpen, setToolsOpen] = useState(false);
  const toolsRef = useRef<HTMLDivElement>(null);
  const [lens, setLens] = useState<SpatialLens>("none");
  const [lensMenuOpen, setLensMenuOpen] = useState(false);
  const lensRef = useRef<HTMLDivElement>(null);
  const [commandOpen, setCommandOpen] = useState(false);
  const [timelineOpen, setTimelineOpen] = useState(false);
  const [cutoffMonth, setCutoffMonth] = useState<string | null>(null);
  const [playingTimeline, setPlayingTimeline] = useState(false);
  const [layoutEditMode, setLayoutEditMode] = useState(false);
  const [layoutTool, setLayoutTool] = useState<"move" | "rotate">("move");
  const [layoutZoneId, setLayoutZoneId] = useState<ClassroomZoneId>("review");
  const [zones, setZones] = useState<ZoneLayoutItem[]>(() => loadZoneLayout(classId));
  const layoutZone = zones.find((zone) => zone.id === layoutZoneId);
  const [focusTarget, setFocusTarget] = useState<CameraFocusTarget | null>(null);
  const [focusNonce, setFocusNonce] = useState(0);
  const handledExternalFocus = useRef(0);
  useEffect(() => {
    if (!initialFocus || initialFocus.nonce === handledExternalFocus.current) return;
    handledExternalFocus.current = initialFocus.nonce;
    setFocusTarget(initialFocus.target);
    setFocusNonce((n) => n + 1);
    if (initialFocus.target === "felt") {
      setActiveFeltWall("right");
      setDock("felt");
    }
  }, [initialFocus]);
  const [sceneView, setSceneView] = useState<"diorama" | "first" | "overview" | "roam">("diorama");

  const [fullscreenMode, setFullscreenMode] = useState<"native" | "window" | null>(null);
  const previousLayout = useRef<boolean | null>(null);
  const fullscreenRequested = useRef(false);
  const isFullscreen = !!fullscreenMode;
  const [state, setState] = useState<State | null>(null);
  const [studioAgents, setStudioAgents] = useState<{ classId: string; agents: StudioAgent[] } | null>(null);
  const [error, setError] = useState("");
  const [space, setSpace] = useState<SpacePlace | null>(null);
  const [sceneData, setSceneData] = useState<{ classId: string; data: SceneData } | null>(null);
  const [sceneStale, setSceneStale] = useState(false);

  // Felt Wall live state (synced with backend or seamless localStorage fallback)
  const [feltPins, setFeltPins] = useState<FeltPin[]>([]);
  const [feltTheme, setFeltTheme] = useState("");
  const [feltLocalOnly, setFeltLocalOnly] = useState(false);

  // Existing custom roles are available only when choosing roundtable perspectives.
  useEffect(() => {
    let active = true;
    const targetClass = classId;
    loadClassAgents(targetClass)
      .then((res) => {
        if (active) setStudioAgents({ classId: targetClass, agents: res.localOnly ? [] : res.agents });
      })
      .catch(() => {
        if (active) setStudioAgents(null);
      });
    return () => {
      active = false;
    };
  }, [classId]);

  // Sync lighting nicely when user switches Dark <-> Light theme
  const prevDark = useRef(dark);
  useEffect(() => {
    if (prevDark.current !== dark) {
      prevDark.current = dark;
      const next: LightingMood = dark ? "evening" : "afternoon";
      setLighting(next);
      localStorage.setItem("jianya-lighting", next);
    }
  }, [dark]);

  // Load classroom scene data + felt board pins + per-class zone layout
  useEffect(() => {
    setSpace(null);
    setSceneStale(false);
    setSelectedPinId(null);
    setPlacingPin(null);
    setFeltPins([]);
    setFeltTheme("");
    setLens("none");
    setLensMenuOpen(false);
    setTimelineOpen(false);
    setCutoffMonth(null);
    setPlayingTimeline(false);
    setLayoutEditMode(false);
    setZones(loadZoneLayout(classId));
    const controller = new AbortController();
    let loading = false;
    async function load() {
      if (loading || document.hidden) return;
      loading = true;
      try {
        const data = await api<SceneData>(
          `/office/scene-data?class_id=${encodeURIComponent(classId)}`,
          { signal: controller.signal },
        );
        if (!controller.signal.aborted) {
          setSceneData({ classId, data });
          setSceneStale(false);
          if (typeof data.month_theme === "string") setFeltTheme(data.month_theme);
          if (Array.isArray(data.felt_pins)) {
            setFeltPins(data.felt_pins);
            setFeltLocalOnly(false);
          }
        }
      } catch {
        if (!controller.signal.aborted) setSceneStale(true);
      } finally {
        loading = false;
      }
    }
    async function loadFelt() {
      try {
        const payload = await loadFeltBoard(classId, controller.signal);
        if (!controller.signal.aborted) {
          setFeltPins(payload.pins);
          if (payload.theme) setFeltTheme(payload.theme);
          setFeltLocalOnly(payload.localOnly);
        }
      } catch {
        // Aborted
      }
    }
    void load();
    void loadFelt();
    const timer = window.setInterval(() => void load(), 8000);
    document.addEventListener("visibilitychange", load);
    window.addEventListener("online", load);
    return () => {
      controller.abort();
      clearInterval(timer);
      document.removeEventListener("visibilitychange", load);
      window.removeEventListener("online", load);
    };
  }, [classId]);

  // Close Lens popover on outside click or Escape
  useEffect(() => {
    if (!lensMenuOpen) return;
    const onDown = (event: MouseEvent) => {
      if (lensRef.current && !lensRef.current.contains(event.target as Node)) {
        setLensMenuOpen(false);
      }
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) {
        event.preventDefault();
        event.stopImmediatePropagation();
        setLensMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [lensMenuOpen]);

  // Global Cmd/Ctrl + K opens Spotlight NL-to-3D Spatial Command Bar
  useEffect(() => {
    const onCmdK = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setToolsOpen(false);
        setLensMenuOpen(false);
        setCommandOpen((v) => !v);
      }
    };
    window.addEventListener("keydown", onCmdK);
    return () => window.removeEventListener("keydown", onCmdK);
  }, []);

  // Close Tools popover on outside pointer down or Escape
  useEffect(() => {
    if (!toolsOpen) return;
    const onDown = (event: MouseEvent) => {
      if (toolsRef.current && !toolsRef.current.contains(event.target as Node)) {
        setToolsOpen(false);
      }
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) {
        event.preventDefault();
        event.stopImmediatePropagation();
        setToolsOpen(false);
      }
    };
    document.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [toolsOpen]);

  const [lastRefresh, setLastRefresh] = useState<number | null>(null);
  const [tableActionOpen, setTableActionOpen] = useState(false);
  const [tab, setTab] = useState<"tasks" | "review" | "activity">("tasks");
  const [instruction, setInstruction] = useState("");
  const [capability, setCapability] = useState<ModelCapability>("observation");
  const [modelSelection, setModelSelection] = useState<ModelSelection>({});
  const [sourceTask, setSourceTask] = useState<string | null>(null);
  const [day, setDay] = useState(localDay);
  const [childIds, setChildIds] = useState<string[]>([]);
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [activeTask, setActiveTask] = useState<string | null>(null);

  useEffect(() => {
    if (!sceneMode || !dock) return;
    const onEsc = (event: KeyboardEvent) => {
      if (
        event.key !== "Escape" ||
        event.defaultPrevented ||
        toolsOpen ||
        lensMenuOpen ||
        placingPin ||
        commandOpen ||
        layoutEditMode
      ) {
        return;
      }
      if (document.querySelector('[role="dialog"][aria-modal="true"]')) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      setDock(null);
      setSelectedPinId(null);
    };
    window.addEventListener("keydown", onEsc);
    return () => window.removeEventListener("keydown", onEsc);
  }, [sceneMode, dock, toolsOpen, lensMenuOpen, placingPin, commandOpen, layoutEditMode]);

  const [taskDraft, setTaskDraft] = useState<Record<string, any> | null>(null);
  const [editingTask, setEditingTask] = useState(false);
  const [taskEditVersion, setTaskEditVersion] = useState(0);
  const [instructionEdit, setInstructionEdit] = useState<string | null>(null);
  const [deleteVersion, setDeleteVersion] = useState<number | null>(null);
  const [feedback, setFeedback] = useState(false);
  const [feedbackText, setFeedbackText] = useState("");
  const [orienteeringState, setOrienteeringState] = useState<{
    active: boolean;
    returnToTour: boolean;
    childName: string;
    realMoment: OrienteeringRealMoment | null;
  }>({ active: false, returnToTour: false, childName: "", realMoment: null });
  const [recording, setRecording] = useState(false);
  const recorder = useRef<MediaRecorder | null>(null);
  const stream = useRef<MediaStream | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const textInput = useRef<HTMLTextAreaElement>(null);
  const key = useRef(crypto.randomUUID());
  const createdBatch = useRef<string | null>(null);
  const uploaded = useRef(new Set<string>());
  const snapshotRequest = useRef(0);
  const nextPollAt = useRef(0);
  const fetching = useRef(new Set<string>());

  async function refresh() {
    if (fetching.current.has(classId)) return;
    fetching.current.add(classId);
    const number = ++snapshotRequest.current;
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 8000);
    try {
      const next = await api<State>(`/office/state?class_id=${encodeURIComponent(classId)}`, {
        signal: controller.signal,
      });
      if (number === snapshotRequest.current) {
        setState(next);
        const processing = next.roles.some((role) => role.status === "working" || role.status === "queued");
        nextPollAt.current = processing ? 0 : Date.now() + 8000;
        setError("");
        setLastRefresh(Date.now());
      }
    } catch (e) {
      if (number === snapshotRequest.current) {
        setError(controller.signal.aborted ? "连接超时" : (e as Error).message);
      }
    } finally {
      clearTimeout(timeout);
      fetching.current.delete(classId);
    }
  }

  useEffect(() => {
    setState(null);
    setLastRefresh(null);
    void refresh();
    const visible = () => {
      if (!document.hidden) void refresh();
    };
    const poll = () => {
      if (Date.now() >= nextPollAt.current) visible();
    };
    const offline = () => setError("网络连接已中断");
    const timer = setInterval(poll, 2200);
    document.addEventListener("visibilitychange", visible);
    window.addEventListener("online", visible);
    window.addEventListener("offline", offline);
    return () => {
      snapshotRequest.current++;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", visible);
      window.removeEventListener("online", visible);
      window.removeEventListener("offline", offline);
    };
  }, [classId]);

  useEffect(
    () => () => {
      recorder.current?.stop();
      stream.current?.getTracks().forEach((t) => t.stop());
    },
    [],
  );

  useEffect(() => {
    if (!sceneMode) return;
    const original = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = original;
    };
  }, [sceneMode]);

  useEffect(() => {
    const doc = document as Document & { webkitFullscreenElement?: Element };
    const changed = () => {
      if (doc.fullscreenElement || doc.webkitFullscreenElement) {
        fullscreenRequested.current = false;
        setFullscreenMode("native");
      } else if (!fullscreenRequested.current && previousLayout.current !== null) {
        restoreLayout();
      }
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape" && previousLayout.current !== null) {
        event.stopPropagation();
        if (!doc.fullscreenElement && !doc.webkitFullscreenElement) {
          event.preventDefault();
          restoreLayout();
        }
      }
    };
    document.addEventListener("fullscreenchange", changed);
    document.addEventListener("webkitfullscreenchange", changed);
    window.addEventListener("keydown", escape, true);
    return () => {
      document.removeEventListener("fullscreenchange", changed);
      document.removeEventListener("webkitfullscreenchange", changed);
      window.removeEventListener("keydown", escape, true);
      if (doc.fullscreenElement || doc.webkitFullscreenElement) {
        const exit =
          doc.exitFullscreen ||
          (doc as Document & { webkitExitFullscreen?: () => void }).webkitExitFullscreen;
        if (exit) void Promise.resolve(exit.call(doc)).catch(() => {});
      }
    };
  }, []);

  function restoreLayout() {
    const previous = previousLayout.current;
    previousLayout.current = null;
    fullscreenRequested.current = false;
    setFullscreenMode(null);
    if (previous !== null) setSceneMode(previous);
  }

  useEffect(() => {
    setModelSelection({});
    setActiveTask(null);
  }, [classId]);

  const fullVideoUpload = capability === "observation" && files.some(isVideoFile);

  function refreshEvening() {
    eveningRequest.current?.abort();
    const controller = new AbortController();
    eveningRequest.current = controller;
    setEveningError("");
    void loadEveningStatus(classId, controller.signal).then((status) => {
      if (!controller.signal.aborted) onEveningStatus(status);
    }).catch((issue: Error) => {
      if (!controller.signal.aborted) setEveningError(issue.message);
    });
  }

  useEffect(() => {
    setEveningOpen(false);
    setReflecting(false);
    setReflectionHandoffs([]);
    setDreamOutcome(undefined);
    refreshEvening();
    return () => {
      eveningRequest.current?.abort();
      dreamRequest.current?.abort();
      dreamRequest.current = null;
    };
  }, [classId]);

  async function startEveningReflection() {
    if (dreamRequest.current) return;
    const controller = new AbortController();
    dreamRequest.current = controller;
    setReflecting(true);
    setDreamOutcome({ text: "正在整理今晚的线索…" });
    try {
      const result = await reflectSkills(classId, "evening", false, controller.signal);
      if (controller.signal.aborted) return;
      eveningRequest.current?.abort();
      onEveningStatus(result.evening_status);
      if (result.created_count) {
        const at = new Date();
        setReflectionHandoffs(result.created_skill_ids.map((source) => ({
          id: `reflection-${at.getTime()}-${source}`, source, target: "review", business_id: "reflection", at: at.toISOString(),
        })));
      }
      setDreamOutcome({ text: reflectionMessage(result), error: result.errors.length > 0 });
    } catch (issue) {
      if (!controller.signal.aborted) setDreamOutcome({ text: (issue as Error).message, error: true });
    } finally {
      if (dreamRequest.current === controller) {
        dreamRequest.current = null;
        setReflecting(false);
      }
    }
  }

  function cycleLighting() {
    const idx = lightingOrder.indexOf(lighting);
    const next = lightingOrder[(idx + 1) % lightingOrder.length];
    setLighting(next);
    localStorage.setItem("jianya-lighting", next);
    setEveningOpen(next === "evening");
    if (next === "evening") refreshEvening();
  }

  function triggerCameraFocus(target: CameraFocusTarget) {
    setFocusTarget(target);
    setFocusNonce((n) => n + 1);
  }

  function openAgentHub(tab: AgentHubTab, skillId?: OfficeSkillId, prompt?: string) {
    setToolsOpen(false);
    setLensMenuOpen(false);
    setParentTourOpen(false);
    setInsightsOpen(false);
    setTableActionOpen(false);
    setDock(null);
    onOpenTool({ kind: "hub", tab, skillId, prompt });
  }

  function openRoundtable() {
    setToolsOpen(false);
    setLensMenuOpen(false);
    setPlacingPin(null);
    setSpace(null);
    setTableActionOpen(false);
    setDock("roundtable");
    triggerCameraFocus("roundtable");
  }

  function toggleRoundtable() {
    if (dock === "roundtable") {
      setDock(null);
      setRoundtableParticipants([]);
      setRoundtableSpeaker(null);
      return;
    }
    openRoundtable();
  }

  function openTasks(next: "tasks" | "review" | "activity" = "tasks") {
    setTab(next);
    setDock("tasks");
    setSelectedPinId(null);
  }

  function toggleTasks(next: "tasks" | "review" = "tasks") {
    if (dock === "tasks" && tab === next) {
      setDock(null);
      return;
    }
    openTasks(next);
  }

  function openFeltDrawer(pinId?: string, wall?: "right" | "left") {
    const targetWall = wall || activeFeltWall;
    setActiveFeltWall(targetWall);
    setSelectedPinId(pinId || null);
    setDock("felt");
    triggerCameraFocus(targetWall === "left" ? "left-felt" : "felt");
  }

  function toggleFeltDrawer() {
    if (dock === "felt") {
      setDock(null);
      setSelectedPinId(null);
      return;
    }
    openFeltDrawer();
  }

  function openPinLink(pin: FeltPin) {
    if (pin.link_kind === "observation" && pin.link_id) {
      onObservation(pin.link_id);
      return;
    }
    if (pin.link_kind === "growth") {
      onOpenGrowth();
      return;
    }
    if (pin.link_kind === "research" || pin.link_kind === "care" || pin.link_kind === "daily") {
      onNavigate(pin.link_kind);
      return;
    }
    openFeltDrawer(pin.id);
  }

  function selectRole(id: string) {
    if (id === "review") {
      setTableActionOpen(true);
      return;
    }
    const partner = officePartnerFor(id);
    if (partner) openAgentHub("chat", partner.skillId);
  }

  function selectSpace(object: SpaceObject) {
    setSpace(null);
    switch (object.kind) {
      case "place":
        if (object.id === "felt") {
          openFeltDrawer(undefined, object.wall || "right");
        } else {
          setDock(null);
          setSpace(object.id);
        }
        break;
      case "felt-pin": {
        const pin = feltPins.find((item) => item.id === object.id);
        if (pin && pin.link_kind) openPinLink(pin);
        else openFeltDrawer(object.id, pin?.wall || "right");
        break;
      }
      case "desk":
        selectRole(object.id);
        break;
      case "file":
        onObservation(object.id);
        break;
      case "child-archive":
        onChildArchive(object.id);
        break;
      case "teacher-archive":
        if (object.id === "felt") {
          openFeltDrawer(undefined, "right");
        } else if (object.id === "growth") {
          setDock(null);
          onOpenGrowth();
        } else {
          setDock(null);
          onNavigate(object.id);
        }
        break;
      case "sector":
        onCompass(object.id);
        break;
      case "activity":
        setDock("tv");
        setSelectedPinId(null);
        triggerCameraFocus("tv");
        break;
      case "step":
        if (object.id === "archives") {
          setDock(null);
          setSpace("archives");
        } else {
          openTasks(object.id);
        }
    }
  }

  function handleDropFiles(dropped: File[]) {
    if (!canEdit) {
      notice("当前账号为只读权限，暂不支持上传素材", true);
      return;
    }
    if (createdBatch.current) {
      notice("请先发送当前已开始的观察任务", true);
      return;
    }
    const merged = [...files, ...dropped];
    if (merged.length > 10 || merged.some((f) => f.size > 100 * 1024 * 1024)) {
      notice("每批最多 10 份素材，单份须在 一百兆以内", true);
      return;
    }
    changeCapability("observation");
    setFiles(merged);
    setDock("compose");
    notice(`已接住 ${dropped.length} 份观察素材，写两句就能交给氧气伙伴啦`);
    requestAnimationFrame(() => textInput.current?.focus());
  }

  async function fullscreen() {
    const doc = document as Document & { webkitExitFullscreen?: () => void };
    const root = doc.documentElement as HTMLElement & { webkitRequestFullscreen?: () => void };
    if (fullscreenRequested.current) return;
    if (fullscreenMode === "native") {
      const exit = doc.exitFullscreen || doc.webkitExitFullscreen;
      try {
        if (exit) await exit.call(doc);
        else restoreLayout();
      } catch {
        restoreLayout();
      }
      return;
    }
    if (fullscreenMode === "window") {
      restoreLayout();
      return;
    }
    previousLayout.current = sceneMode;
    setSceneMode(true);
    setFullscreenMode("window");
    const request = (doc.fullscreenEnabled && root.requestFullscreen) || root.webkitRequestFullscreen;
    if (!request) {
      notice("已铺满应用窗口");
      return;
    }
    fullscreenRequested.current = true;
    try {
      if (doc.fullscreenEnabled) await root.requestFullscreen();
      else root.webkitRequestFullscreen?.();
    } catch {
      notice("已铺满应用窗口");
    } finally {
      fullscreenRequested.current = false;
    }
  }

  function layout() {
    if (isFullscreen) return;
    setSceneMode((v) => {
      localStorage.setItem("miya-office-layout", v ? "overview" : "scene");
      return !v;
    });
  }

  function toggleCompose() {
    if (dock === "compose") {
      setDock(null);
      return;
    }
    setDock("compose");
    requestAnimationFrame(() => textInput.current?.focus());
  }

  function changeCapability(kind: ModelCapability) {
    if (kind !== capability) {
      setModelSelection({});
      setSourceTask(null);
    }
    setCapability(kind);
  }

  async function record() {
    if (recording) {
      recorder.current?.stop();
      return;
    }
    try {
      const media = await navigator.mediaDevices.getUserMedia({ audio: true });
      stream.current = media;
      const mime = ["audio/webm;codecs=opus", "audio/mp4"].find((t) =>
        MediaRecorder.isTypeSupported(t),
      );
      const r = new MediaRecorder(media, mime ? { mimeType: mime } : undefined);
      recorder.current = r;
      const chunks: BlobPart[] = [];
      r.ondataavailable = (e) => chunks.push(e.data);
      const timer = setTimeout(() => r.state === "recording" && r.stop(), 179000);
      r.onstop = () => {
        clearTimeout(timer);
        setFiles((f) =>
          [
            ...f,
            new File(
              chunks,
              `观察口述-${Date.now()}.${r.mimeType.includes("mp4") ? "m4a" : "webm"}`,
              { type: r.mimeType },
            ),
          ].slice(0, 10),
        );
        setRecording(false);
        media.getTracks().forEach((t) => t.stop());
      };
      r.start();
      setRecording(true);
    } catch {
      notice("麦克风暂不可用，可以上传录音或输入文字", true);
    }
  }

  async function submit() {
    if (capability === "observation" && !childIds.length && !files.length && !instruction.trim()) {
      return notice("请先告诉我本次观察哪些幼儿", true);
    }
    if (!instruction.trim() && !files.length) {
      return notice("请描述实际情况，或添加观察素材", true);
    }
    if (capability !== "observation" && files.length) {
      return notice("本入口的附件用于儿童观察；生活口述请从今日班况录入", true);
    }
    setBusy(true);
    try {
      if (capability === "observation") {
        let b: { id: string; version: number; media: { kind: string }[] };
        if (createdBatch.current) b = await api(`/observation-batches/${createdBatch.current}`);
        else {
          b = await post("/observation-batches", {
            class_id: classId,
            child_ids: fullVideoUpload ? [] : childIds,
            notes: instruction,
            request_key: key.current,
            model_selection: modelSelection,
            observed_at: `${day}T12:00:00+08:00`,
          });
          createdBatch.current = b.id;
        }
        for (const file of files) {
          const id = `${file.name}:${file.size}:${file.lastModified}`;
          if (uploaded.current.has(id)) continue;
          const body = new FormData();
          body.append("file", file);
          b = await api(`/observation-batches/${b.id}/media?version=${b.version}`, {
            method: "POST",
            body,
          });
          uploaded.current.add(id);
        }
        if (!files.length && childIds.length) {
          await post(`/observation-batches/${b.id}/generate`, {
            version: b.version,
            model_selection: modelSelection,
          });
          notice("已交给伙伴们，完整结果生成后统一审核");
          openTasks("tasks");
        } else {
          const endpoint = b.media.some((media) => media.kind === "video") ? "full-video" : "prepare";
          await post(`/observation-batches/${b.id}/${endpoint}`, {
            version: b.version,
            model_selection: modelSelection,
          });
          setDock(null);
          onBatch(b.id);
        }
      } else {
        const task = await post<Task>("/office/tasks", {
          class_id: classId,
          capability,
          instruction,
          day,
          request_key: key.current,
          model_selection: modelSelection,
          source_task_id: sourceTask,
        });
        setActiveTask(task.id);
        openTasks("tasks");
        notice("已保存交办，可以在任务看板继续查看");
      }
      setInstruction("");
      setFiles([]);
      setChildIds([]);
      setModelSelection({});
      setSourceTask(null);
      key.current = crypto.randomUUID();
      createdBatch.current = null;
      uploaded.current.clear();
      await refresh();
      onChanged();
    } catch (e) {
      notice((e as Error).message, true);
    } finally {
      setBusy(false);
    }
  }

  function regenerateTask(task: Task) {
    if (createdBatch.current) {
      notice("请先完成正在编辑的观察任务", true);
      return;
    }
    changeCapability(task.capability as ModelCapability);
    setInstruction(task.instruction);
    setDay(task.result.day);
    setFiles([]);
    setModelSelection(task.model_selection || {});
    setSourceTask(task.id);
    setActiveTask(null);
    setDock("compose");
    key.current = crypto.randomUUID();
  }

  async function saveResearch(task: Task) {
    const updated = await patch<Task>(`/office/tasks/${task.id}/draft`, {
      version: taskEditVersion,
      summary: taskDraft?.summary,
      suggestions: taskDraft?.suggestions,
    });
    setTaskDraft(null);
    setEditingTask(false);
    return updated;
  }

  async function approve(task: Task) {
    setBusy(true);
    try {
      if (taskDraft && task.capability === "research") task = await saveResearch(task);
      await post(`/office/tasks/${task.id}/approve`, { version: task.version });
      await refresh();
      onChanged();
      notice(task.capability === "daily" ? "实录草稿已确认，请在今日班况生成日志" : "教研建议已确认保存");
    } catch (e) {
      notice((e as Error).message, true);
    } finally {
      setBusy(false);
    }
  }

  async function updateTask(task: Task) {
    setBusy(true);
    try {
      if (task.capability === "research") {
        await saveResearch(task);
        notice("教研修改已保存");
      } else {
        await patch(`/office/tasks/${task.id}/instruction`, {
          version: taskEditVersion,
          instruction: instructionEdit,
        });
        setInstructionEdit(null);
        notice("交办已更新，正在重新整理");
      }
      await refresh();
      onChanged();
    } catch (e) {
      notice((e as Error).message, true);
    } finally {
      setBusy(false);
    }
  }

  async function removeTask(task: Task) {
    if (deleteVersion === null) return;
    setBusy(true);
    try {
      await api(`/office/tasks/${task.id}?version=${deleteVersion}`, { method: "DELETE" });
      setActiveTask(null);
      await refresh();
      onChanged();
      notice("任务已删除");
    } catch (e) {
      notice((e as Error).message, true);
    } finally {
      setBusy(false);
    }
  }

  async function retry(task: Task) {
    try {
      await post(`/office/tasks/${task.id}/retry`, { version: task.version });
      await refresh();
    } catch (e) {
      notice((e as Error).message, true);
    }
  }

  async function sendFeedback() {
    try {
      await post("/office/feature-requests", { class_id: classId, text: feedbackText });
      setFeedback(false);
      setFeedbackText("");
      notice("已记录你的需求，氧气教室 会继续长大");
    } catch (e) {
      notice((e as Error).message, true);
    }
  }

  const active = state?.tasks.find((t) => t.id === activeTask);
  useEffect(() => {
    setTaskDraft(null);
    setEditingTask(false);
    setInstructionEdit(null);
    setDeleteVersion(null);
  }, [activeTask]);
  const result = taskDraft || active?.result;
  const filteredBatches =
    state?.batches.filter((b) => tab !== "review" || b.review_count > 0 || b.status === "mapping") ||
    [];
  const filteredTasks =
    state?.tasks.filter((t) => tab !== "review" || t.status === "review") || [];
  const bulkEntries: BulkEntry[] = [
    ...filteredBatches
      .filter((b) => !["queued", "running"].includes(b.job_status))
      .map((b) => ({
        id: b.id,
        version: b.version,
        kind: b.archived ? ("archive-batch" as const) : ("batch" as const),
        label: b.title,
      })),
    ...filteredTasks
      .filter((t) => t.status !== "running")
      .map((t) => ({
        id: t.id,
        version: t.version,
        kind: "task" as const,
        label: t.instruction.slice(0, 52),
      })),
  ];
  const bulkTasks = useBulkRecords({
    classId,
    entries: tab === "activity" ? [] : bulkEntries,
    action: "批量管理任务",
    impact: "未归档观察及其草稿会删除，已有归档的批次仅移出看板。教研与生活实录任务会删除。",
    refresh: async () => {
      await refresh();
      onChanged();
    },
    notice,
    disabled: busy,
  });

  const sceneRoles = useMemo<OfficeRole[]>(() => {
    const roles = state?.roles ?? [];
    return officePartners.map((partner) => {
      const stages = roles.filter((role) => officePartnerFor(role.id) === partner);
      const active = ["working", "queued", "error", "idle"]
        .map((status) => stages.find((role) => role.status === status))
        .find(Boolean);
      const seat = stages.find((role) => role.id === partner.roleId);
      return {
        ...seat,
        id: partner.roleId,
        name: partner.name,
        title: "",
        workstation: partner.roleId,
        status: active?.status ?? "idle",
        phase: active?.phase ?? "",
        model: active?.model ?? "",
        business_id: active?.business_id ?? "",
        engine: active?.engine ?? "program",
        active_count: stages.reduce((count, role) => count + role.active_count, 0),
      };
    });
  }, [state?.roles]);
  const classPerspectives = useMemo(() =>
    (studioAgents?.classId === classId ? studioAgents.agents : []).filter((agent) => !agent.is_builtin),
  [studioAgents, classId]);
  const roundtableRoles = useMemo<OfficeRole[]>(() => [
    ...sceneRoles,
    ...classPerspectives.filter((agent) => agent.enabled).map((agent) => ({
      ...agent,
      workstation: agent.id,
      status: "idle",
      phase: "",
      model: agent.model_id,
      active_count: 0,
      business_id: "",
    })),
  ], [sceneRoles, classPerspectives]);
  const roleLabel = (id: string) =>
    officePartnerFor(id)?.name ||
    roundtableRoles.find((role) => role.id === id)?.name ||
    workstationLabels[id] || "后台处理";

  const connected = !!state?.worker.online && !error;
  const working = new Set(
    sceneRoles.filter((r) => r.status === "working").map((r) => r.workstation || r.id),
  ).size;
  const allHandoffs = useMemo(
    () => [...reflectionHandoffs, ...extraHandoffs, ...(state?.handoffs || [])],
    [reflectionHandoffs, extraHandoffs, state?.handoffs],
  );
  const sceneHandoffs = useMemo(() => allHandoffs.flatMap((handoff) => {
    const source = officePartnerFor(handoff.source)?.roleId;
    const target = officePartnerFor(handoff.target)?.roleId ?? (handoff.target === "review" ? "review" : undefined);
    return source && target && source !== target ? [{ ...handoff, source, target }] : [];
  }), [allHandoffs]);
  const latestHandoff =
    connected || extraHandoffs.length > 0
      ? allHandoffs.find((h) => Date.now() - Date.parse(h.at) < 12000)
      : undefined;
  const desks = useMemo<Record<string, DeskData>>(() => Object.fromEntries(
    sceneRoles.map((role) => {
      const batch = state?.batches.find((entry) => entry.id === role.business_id);
      const isRunning = connected && role.status === "working" && batch?.job_status === "running";
      return [
        role.id,
        {
          name: role.name,
          status: connected ? role.status : "paused",
          phase: connected ? role.phase : "等待后台连接",
          progress: isRunning ? batch?.progress : undefined,
        },
      ];
    }),
  ), [sceneRoles, state?.batches, connected]);
  const activeDesk = sceneRoles.find((role) => role.status === "working");
  const visibleFeltPins = useMemo(() => {
    const observationsById = new Map(observations.map((item) => [item.id, item]));
    const consentedChildIds = new Set(
      children.filter((c) => c.consent && !c.withdrawn).map((c) => c.id),
    );
    return feltPins.filter((pin) => {
      if (pin.link_kind !== "observation" || !pin.link_id) return true;
      if (!observations.length) return true;
      const obs = observationsById.get(pin.link_id);
      return !!obs && (!children.length || consentedChildIds.has(obs.child_id));
    });
  }, [feltPins, observations, children]);
  const analytics = useMemo(
    () => computeSpatialAnalytics(children, observations, timelineOpen ? cutoffMonth : null),
    [children, observations, timelineOpen, cutoffMonth],
  );

  // Semester Time-Scrubber automatic playback
  useEffect(() => {
    if (!playingTimeline || !timelineOpen || analytics.months.length <= 1) return;
    const timer = window.setInterval(() => {
      setCutoffMonth((cur) => {
        const idx = cur ? analytics.months.indexOf(cur) : analytics.months.length - 1;
        if (idx >= analytics.months.length - 1) {
          setPlayingTimeline(false);
          return analytics.months[analytics.months.length - 1];
        }
        return analytics.months[Math.max(0, idx) + 1];
      });
    }, 1050);
    return () => window.clearInterval(timer);
  }, [playingTimeline, timelineOpen, analytics.months]);

  function selectLens(next: SpatialLens) {
    setLens(next);
    setLensMenuOpen(false);
    if (next === "attention") {
      setInsightsOpen(false);
      triggerCameraFocus("archive");
    } else if (next === "heatmap" || next === "social") {
      setParentTourOpen(false);
      setInsightsTab(next);
      setInsightsOpen(true);
      triggerCameraFocus("diorama");
    } else {
      setInsightsOpen(false);
    }
  }

  function toggleTimeline() {
    setToolsOpen(false);
    setLayoutEditMode(false);
    setTimelineOpen((prev) => {
      const next = !prev;
      if (next) {
        setCutoffMonth(analytics.months[analytics.months.length - 1] || null);
        setPlayingTimeline(false);
        triggerCameraFocus("diorama");
      } else {
        setPlayingTimeline(false);
        setCutoffMonth(null);
      }
      return next;
    });
  }

  function startLayoutEdit() {
    setToolsOpen(false);
    setLensMenuOpen(false);
    setDock(null);
    setPlacingPin(null);
    setTimelineOpen(false);
    setPlayingTimeline(false);
    setParentTourOpen(false);
    setInsightsOpen(false);
    setLayoutTool("move");
    setLayoutZoneId("review");
    setLayoutEditMode(true);
    triggerCameraFocus("diorama");
  }

  function handleZonesChange(nextZones: ZoneLayoutItem[]) {
    setZones(nextZones);
    saveZoneLayout(classId, nextZones);
  }

  function rotateLayoutZone(angle: number) {
    if (!layoutZone) return;
    const rotation = normalizeZoneRotation(angle);
    if (rotation === layoutZone.rotation) return;
    handleZonesChange(zones.map((zone) => zone.id === layoutZoneId ? { ...zone, rotation } : zone));
  }

  function executeSpatialCommand(res: SpatialCommandResult) {
    if (res.lens) setLens(res.lens);
    if (res.openTimeline) {
      setLayoutEditMode(false);
      setTimelineOpen(true);
      setCutoffMonth(analytics.months[analytics.months.length - 1] || null);
    }
    if (res.openLayoutEdit) {
      startLayoutEdit();
      return;
    }
    if (res.openFelt) {
      openFeltDrawer();
      return;
    }
    if (res.focusTarget) {
      triggerCameraFocus(res.focusTarget);
    }
  }

  const rawSceneData = sceneData?.classId === classId ? sceneData.data : null;
  const effectiveSceneData: SceneData | null = useMemo(() => {
    if (!rawSceneData) return null;
    if (!timelineOpen || !cutoffMonth) return rawSceneData;
    return {
      ...rawSceneData,
      window_total: analytics.filteredObservations.length,
      sectors: (rawSceneData.sectors || []).map((sector) => ({
        ...sector,
        count: analytics.filteredObservations.filter((obs) =>
          obs.analysis?.interpretations?.some((item) => sector.clues.includes(item.clue)),
        ).length,
      })),
      children_archives: (rawSceneData.children_archives || []).map((entry) => ({
        ...entry,
        count: entry.available ? analytics.countsByChild[entry.id] ?? 0 : entry.count,
      })),
    };
  }, [rawSceneData, timelineOpen, cutoffMonth, analytics]);

  // Gentle 9s auto-rotation for the 3D wall smart TV when autoCycle is on
  useEffect(() => {
    if (!tvAutoCycle || reduced || !sceneMode) return;
    const order: TvChannel[] = ["radar", "moments", "theater"];
    const timer = window.setInterval(() => {
      setTvChannel((prev) => {
        const next = order[(order.indexOf(prev) + 1) % order.length];
        if (next === "moments") setTvMomentIndex((n) => n + 1);
        return next;
      });
    }, 9000);
    return () => window.clearInterval(timer);
  }, [tvAutoCycle, reduced, sceneMode]);

  const snapshot = useMemo<SceneSnapshot>(() => ({
    data: effectiveSceneData,
    desks,
    working: connected ? working : null,
    pending: error ? null : state?.pending ?? null,
    activity: !connected
      ? "后台连接中"
      : activeDesk
        ? `${activeDesk.name}正在处理`
        : latestHandoff
          ? "任务已交接"
          : "教室工位待命",
    activityDetail: !connected
      ? "任务看板可查看上次状态"
      : activeDesk
        ? activeDesk.phase
        : latestHandoff
          ? `${roleLabel(latestHandoff.source)} → ${roleLabel(latestHandoff.target)}`
          : "点击毛毡墙布置主题，或拖入素材整理",
    monthTheme: feltTheme,
    feltPins: visibleFeltPins,
    windowLabel: timelineOpen && cutoffMonth ? `截至 ${cutoffMonth}` : "近30天",
    tvChannel,
    tvMomentIndex,
  }), [effectiveSceneData, desks, connected, working, error, state?.pending, activeDesk,
    latestHandoff, roundtableRoles, feltTheme, visibleFeltPins, timelineOpen, cutoffMonth, tvChannel, tvMomentIndex]);
  const readyBatch = state?.batches.find((batch) => batch.review_count > 0);
  const readyTask = state?.tasks.find((task) => task.status === "review");
  const LightIcon = lightingMeta[lighting].icon;
  const displayClass = className || "当前班级";
  const eveningBanner = eveningOpen && lighting === "evening" && (
    <section className="evening-reflection" aria-label="梦笔">
      <div className="evening-reflection-content">
        <strong><Moon size={16} /> 伙伴入梦了</strong>
        {eveningStatus
          ? <><small>近 {eveningStatus.recent_days} 天 · {eveningStatus.new_signal_count} 条新信号</small>
            <EvolutionCounts status={eveningStatus} compact /></>
          : <small role="status">{eveningError || "正在汇总近期校正…"}</small>}
        {dreamOutcome && <p className="dream-outcome" role={dreamOutcome.error ? "alert" : "status"}>{dreamOutcome.text}</p>}
      </div>
      <div className="evolution-actions">
        {eveningError && <button type="button" className="evolution-quiet" onClick={refreshEvening}>刷新统计</button>}
        {canEdit && <button type="button" className="evolution-primary" onClick={() => void startEveningReflection()}
          disabled={reflecting}>{reflecting ? "正在整理…" : dreamOutcome?.error ? "重试" : "看看今晚的梦"}</button>}
        <button type="button" className="evolution-quiet" onClick={() => openAgentHub("evolution")}>查看提案 ({eveningStatus?.pending_proposals ?? 0})</button>
        <button type="button" className="evolution-quiet" onClick={() => setEveningOpen(false)}>暂不</button>
      </div>
    </section>
  );

  const immersiveOverlay = parentTourOpen || orienteeringState.active;

  return (
    <div
      className={`miya-office ${reduced ? "reduced" : ""} ${sceneMode ? "scene-mode" : ""} ${dock ? `dock-${dock}` : ""} ${placingPin ? "placing-pin" : ""} ${layoutEditMode ? "editing-layout" : ""} ${immersiveOverlay ? "vr-tour-active" : ""} ${orienteeringState.active ? "orienteering-active" : ""}`}
    >
      <header className="office-header">
        <div className="office-brand">
          <OxygenBrandLockup variant="topbar" classPill={displayClass} />
        </div>

        <div className="office-mode-switch" role="tablist" aria-label="空间切换">
          <button type="button" className="selected" role="tab" aria-selected="true">
            <Leaf size={14} /> 教室现场
          </button>
          <button
            type="button"
            role="tab"
            aria-selected="false"
            onClick={() => onNavigate("daily")}
          >
            <LayoutDashboard size={14} /> 教师工作台
          </button>
        </div>

        <div className="office-scene-tools">
          {sceneMode && (
            <div className="tools-popover-wrap" ref={lensRef}>
              <button
                type="button"
                className={`office-view-pill ${lens !== "none" ? "primary-soft" : ""}`}
                aria-expanded={lensMenuOpen}
                aria-haspopup="menu"
                onClick={() => {
                  setToolsOpen(false);
                  setLensMenuOpen((v) => !v);
                }}
                title="切换教室观察视角"
                aria-label={lens === "none" ? "观察视角" : LENS_META[lens].short}
              >
                <Eye size={14} />
                <span>{lens === "none" ? "观察视角" : LENS_META[lens].short}</span>
                <ChevronDown size={13} className="tools-chevron" />
              </button>
              {lensMenuOpen && (
                <div className="tools-popover-menu lens-popover-menu" role="menu" aria-label="教室观察视角">
                  <div className="tools-menu-section">
                    <small>教室观察视角</small>
                    {(["none", "attention", "heatmap", "social"] as SpatialLens[]).map((id) => (
                      <button
                        key={id}
                        type="button"
                        role="menuitemradio"
                        aria-checked={lens === id}
                        className={`lens-menu-item ${lens === id ? "selected" : ""}`}
                        onClick={() => selectLens(id)}
                      >
                        <div>
                          <strong>{LENS_META[id].label}</strong>
                          <span>{LENS_META[id].desc}</span>
                        </div>
                        {lens === id && <Check size={14} />}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {sceneMode && (
            <button
              type="button"
              className={`office-view-pill ${agentHubOpen ? "primary-soft" : ""}`}
              onClick={() => openAgentHub("chat")}
              title="伙伴对话、岗位配置、梦笔提案和调用记录"
              aria-label="智能体中枢"
            >
              <Sparkles size={14} />
              <span>智能体中枢</span>
              {!!eveningStatus?.pending_proposals && <span className="evolution-badge" aria-label={`${eveningStatus.pending_proposals} 条待审批`}>{eveningStatus.pending_proposals}</span>}
            </button>
          )}

          {sceneMode && (
            <button
              type="button"
              className={`office-view-pill ${parentTourOpen ? "primary-soft" : ""}`}
              onClick={() => {
                setToolsOpen(false);
                setLensMenuOpen(false);
                setInsightsOpen(false);
                setDock(null);
                setParentTourOpen((v) => {
                  if (!v) setLens("none");
                  return !v;
                });
              }}
              title="围绕已确认的观察和 AI 导览对话"
              aria-label="家长漫游"
            >
              <Volume2 size={14} />
              <span>家长漫游</span>
            </button>
          )}

          {sceneMode && (
            <button
              type="button"
              className={sceneView === "diorama" ? "office-view-pill primary-soft" : "office-view-pill"}
              onClick={() => triggerCameraFocus(sceneView === "diorama" ? "entry" : "diorama")}
              aria-label={sceneView === "diorama" ? "走进教室" : "微缩沙盘"}
              title={sceneView === "diorama" ? "飞入教室第一视角" : "切换微缩立体沙盘视角"}
            >
              {sceneView === "diorama" ? <House size={14} /> : <LayoutGrid size={14} />}
              <span>{sceneView === "diorama" ? "走进教室" : "微缩沙盘"}</span>
            </button>
          )}

          <button
            type="button"
            className="office-light-pill"
            onClick={cycleLighting}
            title={lightingMeta[lighting].tip}
            aria-label={lightingMeta[lighting].tip}
          >
            <LightIcon size={14} />
            <span>{lightingMeta[lighting].label}</span>
          </button>

          <div className="tools-popover-wrap" ref={toolsRef}>
            <button
              type="button"
              className={`tools-popover-trigger ${toolsOpen ? "open" : ""}`}
              aria-expanded={toolsOpen}
              aria-haspopup="menu"
              aria-label="设置"
              title={
                error
                  ? "工作台连接中断"
                  : !connected
                    ? "后台暂未连接"
                    : working
                      ? `${working} 个工位正在处理`
                      : "后台在线 · 打开更多工具"
              }
              onClick={() => {
                setLensMenuOpen(false);
                setToolsOpen((v) => !v);
              }}
            >
              <i className={`tools-status-dot ${connected ? "online" : ""}`} aria-hidden="true" />
              <Settings2 size={14} />
              <span>设置</span>
              <ChevronDown size={13} className="tools-chevron" />
            </button>

            {toolsOpen && (
              <div className="tools-popover-menu" role="menu" aria-label="教室工具与工作台设置">
                <div className="tools-menu-section">
                  <small>教研与沟通助手</small>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={openRoundtable}
                  >
                    <MessageCircle size={15} /> 方桌多伙伴圆桌会
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setToolsOpen(false);
                      setParentCoachOpen(true);
                    }}
                  >
                    <HeartHandshake size={15} /> 家长沟通私密陪练舱
                  </button>
                  {sceneMode && (
                    <>
                      <button type="button" role="menuitem" onClick={toggleTimeline}>
                        <Clock size={15} />
                        {timelineOpen ? "关闭学期时空回放" : "学期时空回放"}
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          if (layoutEditMode) {
                            setToolsOpen(false);
                            setLayoutEditMode(false);
                          } else {
                            startLayoutEdit();
                          }
                        }}
                      >
                        <Move size={15} />
                        {layoutEditMode ? "退出区角摆位编辑" : "自定义区角摆位"}
                      </button>
                    </>
                  )}
                </div>

                <div className="tools-menu-divider" />

                <div className="tools-menu-section office-compact-workbench">
                  <button type="button" role="menuitem" onClick={() => onNavigate("daily")}>
                    <LayoutDashboard size={15} /> 教师工作台
                  </button>
                </div>

                <div className="tools-menu-section">
                  <small>工作台配置（按需调整）</small>
                  <button type="button" role="menuitem" onClick={() => openAgentHub("skills")}>
                    <Users size={15} /> 岗位配置
                  </button>
                  <button type="button" role="menuitem" onClick={() => {
                    setToolsOpen(false);
                    onOpenTool({ kind: "models" });
                  }}>
                    <Cpu size={15} /> 模型接入
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setToolsOpen(false);
                      onOpenTool({ kind: "knowledge" });
                    }}
                  >
                    <BookOpen size={15} /> 知识库
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setToolsOpen(false);
                      onOpenTool({ kind: "data" });
                    }}
                  >
                    <Database size={15} /> 数据管理
                  </button>
                </div>

                <div className="tools-menu-divider" />

                <div className="tools-menu-section">
                  <small>视图与外观</small>
                  <button
                    type="button"
                    role="menuitem"
                    disabled={isFullscreen}
                    onClick={() => {
                      setToolsOpen(false);
                      layout();
                    }}
                  >
                    {sceneMode ? <LayoutDashboard size={15} /> : <Maximize2 size={15} />}
                    {sceneMode ? "切换总览布局" : "沉浸实景模式"}
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setToolsOpen(false);
                      void fullscreen();
                    }}
                  >
                    {isFullscreen ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
                    {isFullscreen ? "退出全屏" : "全屏展示"}
                  </button>
                  {onToggleTheme && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setToolsOpen(false);
                        onToggleTheme();
                      }}
                    >
                      {dark ? <Sun size={15} /> : <Moon size={15} />}
                      {dark ? "切换浅色外观" : "切换深色外观"}
                    </button>
                  )}
                  {onToggleReduced && (
                    <button
                      type="button"
                      role="menuitem"
                      disabled={systemReduced}
                      onClick={() => {
                        setToolsOpen(false);
                        onToggleReduced();
                      }}
                    >
                      <Settings2 size={15} />
                      {systemReduced ? "系统已减弱动效" : reduced ? "恢复标准动效" : "减弱界面动效"}
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>

        <div className="office-teacher" title={teacher}>
          <span className="office-avatar">{teacher[0]}</span>
          <span>{teacher}</span>
        </div>
        {sceneMode && eveningBanner}
      </header>

      <div className="office-body">
        <aside className="office-rail" aria-label="功能捷径">
          <button className="chosen" title="实景教室" aria-label="实景教室">
            <Flower2 size={21} />
          </button>
          {[
            { icon: BookOpen, label: "观察记录", page: "records" },
            { icon: FileText, label: "家园日志", page: "logs" },
            { icon: HeartHandshake, label: "回应性照护", page: "care" },
            { icon: BookOpen, label: "成长手册", page: "growth" },
            { icon: Compass, label: "成长罗盘", page: "compass" },
            { icon: Users, label: "班级教研", page: "research" },
          ].map((v) => (
            <button
              key={v.page}
              title={v.label}
              aria-label={v.label}
              onClick={() => onNavigate(v.page)}
            >
              <v.icon size={19} />
            </button>
          ))}
          <i />
          <button
            title="我还希望氧气教室能做什么"
            aria-label="提出新功能需求"
            onClick={() => setFeedback(true)}
          >
            <Plus size={20} />
          </button>
        </aside>

        <section className="office-center">
          <div className="office-greeting">
            <div>
              <span className="office-eyebrow">氧气教室</span>
              <h1>今天，让伙伴们搭把手。</h1>
              <p>把繁琐整理留给系统，把眼睛和温柔留给小伢儿。</p>
            </div>
            <time>
              {new Intl.DateTimeFormat("zh-CN", {
                month: "long",
                day: "numeric",
                weekday: "long",
              }).format(new Date())}
            </time>
          </div>

          <div className="office-quick-actions">
            <button onClick={onRecord}>
              <span className="quick-icon apricot">
                <BookOpen size={19} />
              </span>
              <span>
                <strong>记一次观察</strong>
                <small>单人、多人，一次审核</small>
              </span>
              <ArrowUpRight size={16} />
            </button>
            <button onClick={toggleFeltDrawer}>
              <span className="quick-icon sage">
                <Sparkles size={19} />
              </span>
              <span>
                <strong>
                  布置毛毡墙 {visibleFeltPins.length > 0 && <b>{visibleFeltPins.length}</b>}
                </strong>
                <small>贴照片与本月主题</small>
              </span>
              <ArrowUpRight size={16} />
            </button>
            <button onClick={() => openTasks("review")}>
              <span className="quick-icon lilac">
                <ClipboardCheck size={19} />
              </span>
              <span>
                <strong>
                  待我审核 <b>{state?.pending || 0}</b>
                </strong>
                <small>修改后整批确认</small>
              </span>
              <ChevronRight size={16} />
            </button>
          </div>

          <section className="office-scene-card scene-card-3d">
            {!sceneMode && <SpaceShortcuts snapshot={snapshot} onSelect={selectSpace} />}
            <header aria-live="polite">
              <span>
                <i className={connected ? "working" : ""} />
                {error
                  ? "工作台连接中断"
                  : !state
                    ? "正在连接"
                    : !connected
                      ? "后台暂未连接"
                      : working
                        ? `${working} 个工位正在处理`
                        : "后台在线"}
              </span>
              <span className="office-room-badge">{displayClass} · 实景教室</span>
            </header>

            {!sceneMode && eveningBanner}

            {error && (
              <div className="office-scene-connection" role="alert">
                {lastRefresh
                  ? `最后更新 ${new Date(lastRefresh).toLocaleTimeString("zh-CN")}`
                  : error}
                <button className="text-button" onClick={refresh}>
                  重新连接
                </button>
              </div>
            )}

            {state && (
              <Suspense
                fallback={
                  <div className="office-scene-loading">
                    <Loader2 className="spin" /> 正在搭建实景教室
                  </div>
                }
              >
                <OfficeScene3D
                  classId={classId}
                  roles={sceneRoles}
                  handoffs={sceneHandoffs}
                  reduced={reduced}
                  connected={connected}
                  vrTour={parentTourOpen}
                  vrHeadOffsetRef={vrHeadOffsetRef}
                  onVrPose={(pose) => vrPoseHandlerRef.current?.(pose)}
                  blocked={!placingPin && !layoutEditMode && !!(dock || tableActionOpen || activeTask || feedback || space || toolsOpen || lensMenuOpen || commandOpen || parentCoachOpen || agentHubOpen)}
                  pending={state.pending}
                  lighting={lighting}
                  lens={lens}
                  analytics={analytics}
                  zones={zones}
                  layoutEditMode={layoutEditMode}
                  layoutTool={layoutTool}
                  selectedLayoutZone={layoutZoneId}
                  onSelectLayoutZone={setLayoutZoneId}
                  onZonesChange={handleZonesChange}
                  onCancelLayoutEdit={() => setLayoutEditMode(false)}
                  focusTarget={focusTarget}
                  focusNonce={focusNonce}
                  roundtableParticipants={dock === "roundtable" ? roundtableParticipants : []}
                  roundtableSpeaker={dock === "roundtable" ? roundtableSpeaker : null}
                  placingPin={placingPin}
                  placingWall={activeFeltWall}
                  onPlacingWallChange={setActiveFeltWall}
                  onPlacingScaleChange={(nextScale) => {
                    setPlacingPin((cur) => (cur ? { ...cur, scale: nextScale } : cur));
                  }}
                  onPlacePinAt={(x, y, wall, scale) => {
                    setActiveFeltWall(wall);
                    setPlacementTrigger({ x, y, wall, scale, nonce: Date.now() });
                  }}
                  onCancelPlacing={() => setPlacingPin(null)}
                  onViewChange={setSceneView}
                  snapshot={snapshot}
                  onSelect={selectRole}
                  onSpaceSelect={selectSpace}
                  onDropFiles={handleDropFiles}
                  orienteeringActive={orienteeringState.active}
                  orienteeringChildName={orienteeringState.childName}
                  orienteeringRealMoment={orienteeringState.realMoment}
                  onOrienteeringChange={(next) => {
                    if (next) {
                      setDock(null);
                      setOrienteeringState((cur) => ({ ...cur, active: true }));
                    } else {
                      const shouldReturn = orienteeringState.returnToTour;
                      setOrienteeringState({ active: false, returnToTour: false, childName: "", realMoment: null });
                      if (shouldReturn) setParentTourOpen(true);
                    }
                  }}
                />
              </Suspense>
            )}

            {!state && !error && (
              <div className="office-scene-loading">
                <Loader2 className="spin" /> 正在打开氧气教室
              </div>
            )}

            {latestHandoff && (
              <div className="office-live-handoff" role="status">
                <span>{roleLabel(latestHandoff.source)}</span>
                <ArrowRight size={13} />
                <span>{roleLabel(latestHandoff.target)}</span>
                <small>已交接</small>
              </div>
            )}

            <footer>
              <span>
                <i className="dot green" />
                处理中 <i className="dot amber" />
                排队 <i className="dot neutral" />
                待命
              </span>
              {state && !connected && state.worker.last_seen && (
                <span>
                  后台最后在线 {new Date(state.worker.last_seen).toLocaleTimeString("zh-CN")}
                </span>
              )}
            </footer>
          </section>

          <section className="office-composer" aria-label="交办任务面板">
            <button
              className="scene-panel-close"
              aria-label="关闭交办面板"
              onClick={() => setDock(null)}
            >
              <X size={17} />
            </button>
            <div className="composer-heading">
              <Sparkles size={17} />
              <strong>把今天的发现交给伙伴</strong>
              <select
                aria-label="交办任务类型"
                value={capability}
                onChange={(e) => changeCapability(e.target.value as ModelCapability)}
                disabled={busy || !!createdBatch.current}
              >
                <option value="observation">儿童观察</option>
                <option value="daily">生活实录</option>
                <option value="research">班级教研</option>
              </select>
              <input
                aria-label="记录日期"
                type="date"
                value={day}
                onChange={(e) => setDay(e.target.value)}
                disabled={busy}
              />
              <button
                type="button"
                className="text-button"
                onClick={() => {
                  setDock(null);
                  onRecord();
                }}
              >
                批量素材建档 →
              </button>
            </div>
            {sourceTask && <p className="muted">正在交办一份关联任务，原任务仍可查阅。</p>}
            <textarea
              ref={textInput}
              aria-label="交办内容"
              value={instruction}
              onChange={(e) => setInstruction(e.target.value)}
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key === "Enter" && canEdit && !busy && !recording) {
                  e.preventDefault();
                  void submit();
                }
              }}
              disabled={busy || !!createdBatch.current}
              placeholder={
                capability === "observation"
                  ? "例如：搭建区里，孩子发现桥面晃动，换了更宽的底座又试了一次。请整理学习故事和支持计划……"
                  : capability === "daily"
                    ? "例如：乐乐今天到园，晨检36.5℃，午睡安稳，大便1次。请整理成生活实录草稿。"
                    : "请根据已经确认的观察记录，梳理本周材料投放和师幼互动可以怎样调整。"
              }
            />
            {capability === "observation" && !fullVideoUpload && (
              <details className="composer-children">
                <summary>
                  <Users size={14} /> 本次观察对象{" "}
                  <b>{childIds.length ? `${childIds.length}名已选` : "请选择幼儿"}</b>
                  <ChevronRight size={14} />
                </summary>
                <div>
                  {children
                    .filter((c) => c.consent && !c.withdrawn)
                    .map((c) => (
                      <label key={c.id}>
                        <input
                          type="checkbox"
                          checked={childIds.includes(c.id)}
                          disabled={busy || !!createdBatch.current}
                          onChange={(e) =>
                            setChildIds((ids) =>
                              e.target.checked ? [...ids, c.id] : ids.filter((id) => id !== c.id),
                            )
                          }
                        />
                        {c.name}
                      </label>
                    ))}
                </div>
              </details>
            )}
            {files.length > 0 && (
              <div className="composer-files">
                {files.map((f, i) => (
                  <span key={i}>
                    <Paperclip size={12} />
                    {f.name}
                    <button
                      aria-label={`移除${f.name}`}
                      disabled={busy || !!createdBatch.current}
                      onClick={() => setFiles((a) => a.filter((_, n) => n !== i))}
                    >
                      <X size={12} />
                    </button>
                  </span>
                ))}
              </div>
            )}
            <TaskModelFields
              classId={classId}
              capability={capability}
              selection={modelSelection}
              onChange={setModelSelection}
              disabled={!canEdit || busy}
              fullVideo={fullVideoUpload}
              visual={hasVisualFiles(files)}
            />
            <div className="composer-bottom">
              <div>
                <input
                  type="file"
                  multiple
                  hidden
                  ref={fileInput}
                  accept="image/*,video/*,audio/*"
                  onChange={(e) => {
                    const all = [...files, ...Array.from(e.target.files || [])];
                    if (all.length > 10 || all.some((f) => f.size > 100 * 1024 * 1024)) {
                      notice("每批最多10份素材，单份一百兆以内", true);
                    } else {
                      setFiles(all);
                    }
                    e.target.value = "";
                  }}
                />
                <button
                  onClick={() => fileInput.current?.click()}
                  disabled={busy || capability !== "observation" || !!createdBatch.current}
                >
                  <Paperclip size={15} /> 添加素材
                </button>
                <button onClick={record} disabled={busy || capability !== "observation"}>
                  {recording ? <Square size={14} /> : <Mic size={15} />}{" "}
                  {recording ? "结束录音" : "说一段观察"}
                </button>
                <small>先生成，最后由你把关</small>
              </div>
              <button
                className="office-send"
                onClick={submit}
                disabled={!canEdit || busy || recording}
              >
                {busy ? <Loader2 size={15} className="spin" /> : <Send size={15} />}{" "}
                {fullVideoUpload ? "上传并分析完整视频" : "交给伙伴们"}
              </button>
            </div>
          </section>

          <div className="office-bottom-note">
            <span>
              {state?.sample
                ? "独立体验空间 · 示例幼儿与实践统计分开保存"
                : `${displayClass} · 氧气教室 按教师权限访问`}
            </span>
            <button onClick={() => setFeedback(true)}>
              我还希望它能做什么 <Plus size={12} />
            </button>
          </div>
        </section>

        <aside className="office-task-panel" aria-label="任务侧栏">
          <button
            className="scene-panel-close"
            aria-label="关闭任务侧栏"
            onClick={() => setDock(null)}
          >
            <X size={17} />
          </button>
          <div className="task-panel-heading">
            <span className="office-eyebrow">班级任务</span>
            <h2>我们正在一起做</h2>
            <p>交办有去向，结果有依据。</p>
          </div>
          <div className={`office-engine ${state?.engine.available ? "connected" : ""}`}>
            <i />
            {state?.engine.available
              ? "智能执行引擎已接通"
              : state?.engine.message || "正在检查执行连接"}
            <span>{state?.engine.available ? "2路并行" : "查看配置"}</span>
          </div>
          {error && (
            <p role="alert" className="office-error">
              {error}
              <button onClick={refresh}>重新连接</button>
            </p>
          )}
          <div className="office-task-tabs" role="tablist">
            {[
              { id: "tasks", label: "任务看板" },
              { id: "review", label: "待我处理" },
              { id: "activity", label: "协作动态" },
            ].map((t) => (
              <button
                key={t.id}
                role="tab"
                aria-selected={tab === t.id}
                className={tab === t.id ? "active" : ""}
                onClick={() => setTab(t.id as typeof tab)}
              >
                {t.label}
              </button>
            ))}
          </div>
          {canEdit && bulkTasks.controls}
          <div className="office-task-list">
            {tab === "activity" ? (
              <>
                {state?.events.length ? (
                  state.events.map((e) => (
                    <article className="office-event" key={e.id}>
                      <span className={`event-dot ${e.status}`} />
                      <div>
                        <strong>
                          {roleLabel(e.role)}{" "}
                          <small>{statusLabels[e.status] || e.status}</small>
                        </strong>
                        <p>{e.phase}</p>
                        {e.error && <p className="office-error">{e.error}</p>}
                        <time>
                          {new Date(
                            e.at.endsWith("Z") || e.at.includes("+") ? e.at : `${e.at}Z`,
                          ).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" })}
                          {e.model && ` · ${e.model}`}
                        </time>
                        {e.usage?.totalTokens > 0 && (
                          <small className="event-usage">
                            本次用量 {e.usage.totalTokens.toLocaleString()} tokens
                          </small>
                        )}
                      </div>
                    </article>
                  ))
                ) : (
                  <EmptyDesk text="交办之后，这里会留下各岗位的实际处理记录。" />
                )}
              </>
            ) : (
              <>
                {filteredBatches.map((b) => (
                  <div className="bulk-row" key={b.id}>
                    {bulkTasks.checkbox(b.id)}
                    <button className="office-task" onClick={() => onBatch(b.id)}>
                      <div className="task-kind">
                        <BookOpen size={14} />
                        <span>儿童观察 · {b.count}名幼儿</span>
                        <b className={b.review_count ? "review" : ""}>
                          {b.job_status === "failed"
                            ? "需要重试"
                            : b.failed_count
                              ? "部分完成"
                              : !b.review_count && b.insufficient_count
                                ? "待补证"
                                : statusLabels[b.status] || b.status}
                        </b>
                      </div>
                      <h3>{b.title}</h3>
                      <p>
                        {b.error ||
                          (b.failed_count ? `${b.failed_count}份未完成，前序草稿保留` : b.phase)}
                      </p>
                      {["queued", "running"].includes(b.job_status) && (
                        <div className="task-progress">
                          <span style={{ transform: `scaleX(${Math.max(4, b.progress) / 100})` }} />
                        </div>
                      )}
                      <footer>
                        {b.review_count
                          ? `${b.review_count}份完整故事待审核${b.failed_count ? ` · ${b.failed_count}份可重试` : ""}`
                          : b.status === "confirmed"
                            ? "打开已归档故事"
                            : "查看素材与处理结果"}
                        <ArrowRight size={14} />
                      </footer>
                    </button>
                  </div>
                ))}
                {filteredTasks.map((t) => (
                  <div className="bulk-row" key={t.id}>
                    {bulkTasks.checkbox(t.id)}
                    <button className="office-task" onClick={() => setActiveTask(t.id)}>
                      <div className="task-kind">
                        {t.capability === "daily" ? <FileText size={14} /> : <Users size={14} />}
                        <span>{t.capability === "daily" ? "生活实录" : "班级教研"}</span>
                        <b className={t.status === "review" ? "review" : ""}>
                          {statusLabels[t.status]}
                        </b>
                      </div>
                      <h3>{t.instruction.slice(0, 55)}</h3>
                      <p>
                        {t.error ||
                          (t.status === "review" ? "内容已整理，等待你的最后确认" : "原始交办已保存")}
                      </p>
                      <footer>
                        打开任务
                        <ChevronRight size={14} />
                      </footer>
                    </button>
                  </div>
                ))}
                {!filteredBatches.length && !filteredTasks.length && (
                  <EmptyDesk
                    text={
                      tab === "review"
                        ? "目前没有待处理内容。新故事生成后会出现在这里。"
                        : "从下方记一次观察开始，或者把照片直接拖进教室里。"
                    }
                  />
                )}
              </>
            )}
          </div>
          <section className="office-handoff">
            <div>
              <span className="handoff-leaf">
                <Leaf size={18} />
              </span>
              <strong>学习故事处理流程</strong>
            </div>
            <p>
              素材证据 <span>→</span> 注意 <span>→</span> 识别与回应
            </p>
            <footer>
              程序校验装配 <ArrowRight size={12} /> 教师一次审核
            </footer>
          </section>
          <button className="office-more" onClick={() => onNavigate("records")}>
            打开全部观察记录 <ArrowUpRight size={14} />
          </button>
        </aside>

        <FeltBoardDrawer
          classId={classId}
          className={displayClass}
          canEdit={canEdit}
          activeWall={activeFeltWall}
          onSwitchWall={(wall) => {
            setActiveFeltWall(wall);
            triggerCameraFocus(wall === "left" ? "left-felt" : "felt");
          }}
          monthTheme={feltTheme}
          onThemeChange={(nextTheme) => {
            setFeltTheme(nextTheme);
            setSceneData((prev) =>
              prev && prev.classId === classId
                ? { ...prev, data: { ...prev.data, month_theme: nextTheme } }
                : prev,
            );
          }}
          pins={visibleFeltPins}
          localOnly={feltLocalOnly}
          selectedPinId={selectedPinId}
          observations={observations}
          placementTrigger={placementTrigger}
          onStartPlacing={(draft, wall) => {
            setActiveFeltWall(wall);
            setPlacingPin(draft);
            triggerCameraFocus(wall === "left" ? "left-felt" : "felt");
          }}
          onPlacementDone={() => setPlacingPin(null)}
          onPinsChange={(next, isLocal) => {
            setFeltPins(next);
            setFeltLocalOnly(isLocal);
          }}
          onOpenPinLink={openPinLink}
          onOpenGrowth={() => {
            setPlacingPin(null);
            setDock(null);
            onOpenGrowth();
          }}
          onClose={() => {
            setPlacingPin(null);
            setDock(null);
            setSelectedPinId(null);
          }}
          notice={notice}
        />

        {dock === "tv" && (
          <ClassroomTvDrawer
            className={displayClass}
            feed={effectiveSceneData?.tv_feed || null}
            channel={tvChannel}
            autoCycle={tvAutoCycle}
            momentIndex={tvMomentIndex}
            onSelectChannel={(ch) => {
              setTvChannel(ch);
              setTvAutoCycle(false);
            }}
            onToggleAutoCycle={() => setTvAutoCycle((v) => !v)}
            onMomentIndexChange={(next) => {
              setTvMomentIndex(next);
              setTvAutoCycle(false);
            }}
            onOpenCare={() => {
              setDock(null);
              onNavigate("care");
            }}
            onOpenDaily={() => {
              setDock(null);
              onNavigate("daily");
            }}
            onOpenGrowth={() => {
              setDock(null);
              onOpenGrowth();
            }}
            onOpenObservation={(id) => {
              setDock(null);
              onObservation(id);
            }}
            onOpenSystemActivity={() => openTasks("activity")}
            onClose={() => setDock(null)}
          />
        )}

        {dock === "roundtable" && (
          <RoundtableDrawer
            key={classId}
            classId={classId}
            canEdit={canEdit}
            roles={roundtableRoles}
            customPerspectives={classPerspectives}
            onPerspectiveChange={(agent) => setStudioAgents((current) => {
              if (current && current.classId !== classId) return current;
              return { classId, agents: [agent, ...(current?.agents ?? []).filter((role) => role.id !== agent.id)] };
            })}
            monthTheme={feltTheme}
            onActiveChange={(parts, speaker) => {
              setRoundtableParticipants(parts);
              setRoundtableSpeaker(speaker);
            }}
            onPinCreated={(pin) => {
              setFeltPins((prev) => [...prev.filter((p) => p.id !== pin.id), pin]);
              setActiveFeltWall(pin.wall || "right");
            }}
            onOpenObservation={(id) => {
              setDock(null);
              onObservation(id);
            }}
            onClose={() => {
              setDock(null);
              setRoundtableParticipants([]);
              setRoundtableSpeaker(null);
            }}
            notice={notice}
          />
        )}

        {parentCoachOpen && (
          <ParentCoachModal
            classId={classId}
            onClose={() => setParentCoachOpen(false)}
            notice={notice}
          />
        )}
      </div>

      {sceneMode && !immersiveOverlay && !insightsOpen && (
        <nav className="scene-bottom-tools" aria-label="教室快捷操作">
          <button
            className={dock === "compose" ? "active" : ""}
            aria-pressed={dock === "compose"}
            onClick={toggleCompose}
            title="记一次观察、生活实录或班级教研，交给伙伴整理"
          >
            <Plus size={16} /> 记观察
            {dock !== "compose" && (instruction.trim() || files.length > 0) && (
              <i className="draft-dot" aria-label="有未发送草稿" />
            )}
          </button>
          <button
            className={dock === "roundtable" ? "active" : ""}
            aria-pressed={dock === "roundtable"}
            onClick={toggleRoundtable}
            title="在中央方桌召集多视角伙伴展开虚拟教研"
          >
            <Users size={16} /> 圆桌会
          </button>
          <button
            className={dock === "felt" ? "active" : ""}
            aria-pressed={dock === "felt"}
            onClick={toggleFeltDrawer}
          >
            <Pin size={16} /> 毛毡墙
            {visibleFeltPins.length > 0 && <b>{visibleFeltPins.length}</b>}
          </button>
          <button
            className={dock === "tv" ? "active" : ""}
            aria-pressed={dock === "tv"}
            onClick={() => {
              if (dock === "tv") {
                setDock(null);
              } else {
                setSpace(null);
                setSelectedPinId(null);
                setDock("tv");
                triggerCameraFocus("tv");
              }
            }}
          >
            <Tv size={16} /> 智慧大屏
            {(effectiveSceneData?.tv_feed?.alert_count || 0) > 0 && (
              <b>{effectiveSceneData?.tv_feed?.alert_count}</b>
            )}
          </button>
          <button
            className={space === "archives" ? "active" : ""}
            onClick={() => {
              setDock(null);
              triggerCameraFocus("archive");
              setSpace("archives");
            }}
            title="打开幼儿成长册与个人四季生长卷"
          >
            <Archive size={16} /> 成长册
            {snapshot.data?.children_archives?.length ? (
              <b>{snapshot.data.children_archives.length}</b>
            ) : null}
          </button>
          <button
            className={dock === "tasks" ? "active" : ""}
            aria-pressed={dock === "tasks"}
            onClick={() => toggleTasks(state?.pending ? "review" : "tasks")}
          >
            <ClipboardCheck size={16} /> {state?.pending ? "待审核" : "整理进度"}
            {state?.pending ? <b>{state.pending}</b> : null}
          </button>
          <button
            type="button"
            className={`scene-ask-pill ${commandOpen ? "active" : ""}`}
            title="用自然语言查找孩子、切换观察视角或跳转功能"
            onClick={() => {
              setToolsOpen(false);
              setLensMenuOpen(false);
              setCommandOpen(true);
            }}
          >
            <Sparkles size={16} /> 问教室
          </button>
        </nav>
      )}

      {/* Active Lens Pill (auto-shifts left when right SpatialInsightsDrawer is open so zero overlap!) */}
      {sceneMode && lens !== "none" && !placingPin && !layoutEditMode && !immersiveOverlay && (
        <div
          className="spatial-lens-pill"
          role="status"
          aria-live="polite"
          style={insightsOpen ? { left: "calc(50% - 280px)" } : undefined}
        >
          <Eye size={14} />
          <span>
            <strong>{LENS_META[lens].label}</strong>
            {lens === "attention"
              ? analytics.quietChildren.length > 0
                ? ` · 近 30 天内 ${analytics.quietChildren.length} 位幼儿暂无已确认观察，已柔和亮灯`
                : " · 全班已授权幼儿近 30 天内都已被看见"
              : lens === "heatmap"
                ? ` · 共映射 ${analytics.filteredObservations.length} 条区角记录`
                : analytics.socialLinks.length > 0
                  ? ` · 呈现 ${analytics.socialLinks.length} 组同伴同批/同日共学脉络`
                  : " · 近期暂无多人同批/同日共学记录，确认多人观察后自动连线"}
          </span>
          {lens === "attention" && analytics.quietChildren.length > 0 && (
            <button
              type="button"
              className="spatial-lens-link"
              onClick={() => {
                setDock(null);
                setSpace("archives");
              }}
            >
              看看档案室
            </button>
          )}
          {(lens === "heatmap" || lens === "social") && (
            <button
              type="button"
              className="spatial-lens-link"
              onClick={() => {
                setInsightsTab(lens);
                setInsightsOpen(true);
              }}
            >
              {lens === "heatmap" ? "7区角深度诊断" : "展开同伴图谱"}
            </button>
          )}
          <button
            type="button"
            className="spatial-lens-close"
            onClick={() => {
              setLens("none");
              setInsightsOpen(false);
            }}
          >
            <X size={13} /> 关闭
          </button>
        </div>
      )}

      {/* Semester Time-Scrubber Floating Bar (P2-1, only shown when toggled on) */}
      {sceneMode && timelineOpen && !placingPin && !layoutEditMode && (
        <div className="spatial-timeline-bar" role="region" aria-label="学期时空演化滑块">
          <button
            type="button"
            className="timeline-play-btn"
            aria-label={playingTimeline ? "暂停演化回放" : "播放演化回放"}
            onClick={() => {
              if (playingTimeline) {
                setPlayingTimeline(false);
              } else {
                const lastIdx = analytics.months.length - 1;
                const curIdx = cutoffMonth ? analytics.months.indexOf(cutoffMonth) : lastIdx;
                if (curIdx >= lastIdx && analytics.months.length > 1) {
                  setCutoffMonth(analytics.months[0]);
                }
                setPlayingTimeline(true);
              }
            }}
          >
            {playingTimeline ? <Pause size={14} /> : <Play size={14} />}
          </button>
          <span className="timeline-badge">
            <Clock size={13} />
            <strong>{cutoffMonth || analytics.months[analytics.months.length - 1]}</strong>
          </span>
          <input
            type="range"
            min={0}
            max={Math.max(0, analytics.months.length - 1)}
            value={Math.max(
              0,
              cutoffMonth ? analytics.months.indexOf(cutoffMonth) : analytics.months.length - 1,
            )}
            aria-label="拖动回放学期月份"
            onChange={(e) => {
              const idx = Number(e.target.value);
              setPlayingTimeline(false);
              setCutoffMonth(analytics.months[idx] || null);
            }}
          />
          <small className="timeline-count">累计 {analytics.filteredObservations.length} 条观察</small>
          <button
            type="button"
            className="timeline-close-btn"
            onClick={() => {
              setTimelineOpen(false);
              setPlayingTimeline(false);
              setCutoffMonth(null);
            }}
          >
            <X size={13} /> 退出
          </button>
        </div>
      )}

      {/* Custom Zone Layout Edit Floating Bar (P2-3, only shown when toggled on) */}
      {sceneMode && layoutEditMode && (
        <div className="spatial-layout-bar" role="region" aria-label="自定义教室区角摆位">
          <div className="layout-bar-head">
            <Move size={15} />
            <strong>自定义区角摆位</strong>
            <span>{layoutTool === "move" ? "拖动沙盘中的家具调整位置" : "拖动家具绕中心转向，也可输入角度"}</span>
          </div>
          {layoutZone && (
            <div className="layout-bar-controls">
              <label className="layout-zone-field">
                <span>家具区角</span>
                <select value={layoutZoneId} onChange={(e) => setLayoutZoneId(e.target.value as ClassroomZoneId)}>
                  {zones.map((zone) => <option key={zone.id} value={zone.id}>{zone.label || zone.short}</option>)}
                </select>
              </label>
              <label className="layout-zone-field">
                <span>区角名称</span>
                <input
                  type="text"
                  maxLength={12}
                  value={layoutZone.label}
                  onChange={(e) => {
                    handleZonesChange(zones.map((zone) => zone.id === layoutZoneId ? { ...zone, label: e.target.value } : zone));
                  }}
                />
              </label>
              <div className="layout-tool-toggle" role="group" aria-label="家具操作">
                <button type="button" aria-pressed={layoutTool === "move"} onClick={() => setLayoutTool("move")}>
                  <Move size={14} /> 移动
                </button>
                <button type="button" aria-pressed={layoutTool === "rotate"} onClick={() => setLayoutTool("rotate")}>
                  <RotateCcw size={14} /> 旋转
                </button>
              </div>
              <div className="layout-angle" role="group" aria-label="旋转角度">
                <button type="button" aria-label="反向旋转十五度" onClick={() => rotateLayoutZone(layoutZone.rotation - 15)}>−15°</button>
                <label>
                  <input
                    key={`${layoutZone.id}:${layoutZone.rotation}`}
                    type="number"
                    inputMode="numeric"
                    step={1}
                    defaultValue={layoutZone.rotation}
                    aria-label="家具朝向角度"
                    onFocus={(e) => e.currentTarget.select()}
                    onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }}
                    onBlur={(e) => {
                      const input = e.currentTarget;
                      const value = input.valueAsNumber;
                      input.value = String(Number.isFinite(value) ? normalizeZoneRotation(value) : layoutZone.rotation);
                      if (Number.isFinite(value)) rotateLayoutZone(value);
                    }}
                  />
                  <span aria-hidden="true">°</span>
                </label>
                <button type="button" aria-label="正向旋转十五度" onClick={() => rotateLayoutZone(layoutZone.rotation + 15)}>+15°</button>
              </div>
            </div>
          )}
          <div className="layout-bar-actions">
            <button
              type="button"
              className="layout-reset-btn"
              onClick={() => {
                const defaults = resetZoneLayout(classId);
                setZones(defaults);
                notice("已还原默认教室区角摆位");
              }}
            >
              <RotateCcw size={13} /> 还原默认
            </button>
            <button
              type="button"
              className="layout-done-btn"
              onClick={() => {
                saveZoneLayout(classId, zones);
                setLayoutEditMode(false);
                notice("已保存本班自定义区角摆位");
              }}
            >
              <Check size={14} /> 完成保存
            </button>
          </div>
        </div>
      )}

      {sceneMode && !dock && !layoutEditMode && !immersiveOverlay && (readyBatch || readyTask) && (
        <button
          className="office-ready-result"
          onClick={() => (readyBatch ? onBatch(readyBatch.id) : setActiveTask(readyTask!.id))}
        >
          <ClipboardCheck size={17} />
          <span>
            <strong>有结果待你审核</strong>
            <small>{readyBatch ? "查看最近的学习故事" : "查看最近的任务结果"}</small>
          </span>
          <ArrowRight size={15} />
        </button>
      )}

      {space && (
        <SpaceDataDialog
          place={space}
          snapshot={snapshot}
          stale={sceneStale}
          onSelect={selectSpace}
          onPocketWorld={(childId) => {
            setSpace(null);
            onPocketWorld(childId);
          }}
          onClose={() => setSpace(null)}
          onArchives={() => {
            setSpace(null);
            onArchives();
          }}
        />
      )}

      <SpatialCommandBar
        open={commandOpen}
        classId={classId}
        onClose={() => setCommandOpen(false)}
        childrenList={children}
        observations={observations}
        analytics={analytics}
        zones={zones}
        onExecute={executeSpatialCommand}
        onOpenPocketWorld={onPocketWorld}
        onOpenChildArchive={onChildArchive}
        onOpenObservation={onObservation}
      />

      {tableActionOpen && (
        <Dialog title="教室方桌" onClose={() => setTableActionOpen(false)}>
          <div className="dialog-footer">
            <button className="button primary" onClick={() => {
              setTableActionOpen(false);
              openTasks("review");
            }}>
              <ClipboardCheck size={15} /> 查看待审核
            </button>
            <button className="button" onClick={openRoundtable}>
              <MessageCircle size={15} /> 发起圆桌教研
            </button>
          </div>
        </Dialog>
      )}

      {activeTask && active && (
        <Dialog
          title={active.capability === "daily" ? "生活实录整理结果" : "班级教研整理结果"}
          subtitle="先核对完整内容，再做最后确认"
          onClose={() => setActiveTask(null)}
          wide
        >
          <div className="dialog-body office-result">
            {instructionEdit === null ? (
              <blockquote>{active.instruction}</blockquote>
            ) : (
              <label>
                更正本次交办说明
                <textarea
                  className="office-feedback-input"
                  value={instructionEdit}
                  onChange={(e) => setInstructionEdit(e.target.value)}
                />
              </label>
            )}
            <span className="tag">{statusLabels[active.status]}</span>
            {active.error && <p className="office-error">{active.error}</p>}
            <TaskModelReceipt
              selection={active.model_selection}
              snapshot={active.model_snapshot}
              actual={{
                [active.capability]:
                  actualModel(active.result.provider) ||
                  state?.events.find((event) => event.business_id === active.id && event.model)
                    ?.model ||
                  "",
              }}
            />
            {active.result.summary && (
              <>
                <div className="office-result-editbar">
                  <h3>班级发现</h3>
                  {canEdit && ["review", "confirmed"].includes(active.status) && (
                    <button
                      className="text-button"
                      onClick={() => {
                        if (!taskDraft) {
                          setTaskDraft(structuredClone(active.result));
                          setTaskEditVersion(active.version);
                        }
                        setEditingTask((v) => !v);
                      }}
                    >
                      {editingTask ? "完成修改" : "修改内容"}
                    </button>
                  )}
                </div>
                {editingTask ? (
                  <textarea
                    className="office-feedback-input"
                    aria-label="班级发现正文"
                    value={result?.summary}
                    onChange={(e) => setTaskDraft((d) => ({ ...d, summary: e.target.value }))}
                  />
                ) : (
                  <p>{result?.summary}</p>
                )}
                <div className="office-result-metrics">
                  当前依据：{active.result.metrics?.confirmed_records}条已确认观察 · 覆盖
                  {active.result.metrics?.covered_children}名幼儿
                </div>
                {result?.suggestions?.map((s: any, i: number) => (
                  <article key={i}>
                    <h4>{s.title}</h4>
                    {editingTask ? (
                      <>
                        <textarea
                          className="office-feedback-input"
                          aria-label={`建议${i + 1}具体行动`}
                          value={s.action}
                          onChange={(e) =>
                            setTaskDraft((d) => ({
                              ...d,
                              suggestions: d?.suggestions.map((v: any, n: number) =>
                                n === i ? { ...v, action: e.target.value } : v,
                              ),
                            }))
                          }
                        />
                        <label>
                          后续观察问题
                          <input
                            aria-label={`建议${i + 1}观察问题`}
                            value={s.question}
                            onChange={(e) =>
                              setTaskDraft((d) => ({
                                ...d,
                                suggestions: d?.suggestions.map((v: any, n: number) =>
                                  n === i ? { ...v, question: e.target.value } : v,
                                ),
                              }))
                            }
                          />
                        </label>
                      </>
                    ) : (
                      <>
                        <p>{s.action}</p>
                        <p>后续观察：{s.question}</p>
                      </>
                    )}
                    <details>
                      <summary>查看依据</summary>
                      {s.evidence_ids.map((id: string) => (
                        <button
                          className="text-button"
                          key={id}
                          onClick={() => {
                            setActiveTask(null);
                            const source = active.result.source_meta?.[id];
                            if (source) onResearchSource(source);
                            else onObservation(id);
                          }}
                        >
                          {active.result.source_titles?.[id] || "打开相关观察记录"}
                        </button>
                      ))}
                    </details>
                  </article>
                ))}
              </>
            )}
            <TeacherGuidanceDetails entries={active.result.guidance_references} />
            <LearningMethodsDetails references={active.result.method_references} />
            {active.result.daily && (
              <>
                <h3>生活观察日志草稿</h3>
                {active.result.daily.summary && <p>{active.result.daily.summary.present} 名拟到园 · {active.result.daily.summary.absent} 名缺勤</p>}
                {active.result.daily.updates.map((u: any) => (
                  <article key={u.child_id}>
                    <h4>{u.name}</h4>
                    {u.evidence && <p>原话：{u.evidence}</p>}
                    <dl className="office-life-fields">
                      {lifeFields(u.fields).map(([label, value]) => (
                        <div key={label}>
                          <dt>{label}</dt>
                          <dd>{value}</dd>
                        </div>
                      ))}
                    </dl>
                    {u.attendance && (
                      <p>
                        出勤：
                        {u.attendance === "present"
                          ? "到园"
                          : u.attendance === "absent"
                            ? "缺勤"
                            : "待确认"}
                        {u.attendance_source === "default" && " · 未报告缺勤，待核对"}
                      </p>
                    )}
                    <p>
                      {Object.keys(u.measurements || {}).length
                        ? "按原话登记实测状态"
                        : "体温及大便次数缺项继续待补"}
                    </p>
                  </article>
                ))}
                {active.result.daily.questions.map((q: string, i: number) => (
                  <p key={i}>待补充：{q}</p>
                ))}
              </>
            )}
            {["running", "queued"].includes(active.status) && (
              <p>
                <Loader2 className="spin" size={18} /> 伙伴正在整理，关闭窗口后可以继续查看。
              </p>
            )}
            {deleteVersion !== null && (
              <div className="record-delete-box" role="alert">
                <p>
                  {active.capability === "daily"
                    ? "删除此任务和未采用的草稿。已写入的班况和家园日志回执仍在原页面。"
                    : "删除此教研任务及结果。相关幼儿的观察记录仍在成长档案。"}
                </p>
                <div className="button-row">
                  <button className="button" disabled={busy} onClick={() => setDeleteVersion(null)}>
                    取消
                  </button>
                  <button className="button danger" disabled={busy} onClick={() => removeTask(active)}>
                    确认删除任务
                  </button>
                </div>
              </div>
            )}
          </div>
          <div className="dialog-footer">
            {canEdit && active.status !== "running" && deleteVersion === null && (
              <button
                className="text-button danger"
                disabled={busy}
                onClick={() => setDeleteVersion(active.version)}
              >
                删除任务
              </button>
            )}
            {canEdit && !["running", "queued"].includes(active.status) && deleteVersion === null && (
              <button className="button" disabled={busy} onClick={() => regenerateTask(active)}>
                调整配置并重新交办
              </button>
            )}
            {canEdit && ["failed", "waiting"].includes(active.status) && (
              <button className="button" disabled={busy} onClick={() => retry(active)}>
                重试本次整理
              </button>
            )}
            {canEdit &&
              active.capability === "daily" &&
              ["review", "failed", "waiting"].includes(active.status) &&
              instructionEdit === null && (
                <button
                  className="button"
                  disabled={busy}
                  onClick={() => {
                    setInstructionEdit(active.instruction);
                    setTaskEditVersion(active.version);
                  }}
                >
                  更正交办
                </button>
              )}
            {active.capability === "daily" && active.status === "confirmed" && (
              <button
                className="button"
                onClick={() => {
                  setActiveTask(null);
                  onDailyDate(active.result.day);
                }}
              >
                打开 {active.result.day} 的班况
              </button>
            )}
            {canEdit && (taskDraft || instructionEdit !== null) && (
              <button
                className="button"
                disabled={busy || instructionEdit?.trim() === ""}
                onClick={() => updateTask(active)}
              >
                {instructionEdit !== null ? "保存并重新整理" : "保存教研修改"}
              </button>
            )}
            {canEdit && active.status === "review" && instructionEdit === null && (
              <button
                className="button primary"
                disabled={busy || deleteVersion !== null || (active.capability === "daily" &&
                  active.result.daily?.class_log && (!!active.result.daily.questions.length || !active.result.daily.updates.length))}
                onClick={() => approve(active)}
              >
                <Check size={16} /> 确认采用本次结果
              </button>
            )}
          </div>
        </Dialog>
      )}

      <SpatialInsightsDrawer
        open={insightsOpen}
        initialTab={insightsTab}
        analytics={analytics}
        onClose={() => setInsightsOpen(false)}
        onObservation={(id) => {
          setInsightsOpen(false);
          onObservation(id);
        }}
        onChildArchive={(cid) => {
          setInsightsOpen(false);
          onChildArchive(cid);
        }}
        onAskAgent={(sk, prompt) => openAgentHub("chat", sk, prompt)}
      />

      <ParentTourOverlay
        open={parentTourOpen}
        childrenList={children}
        onClose={() => setParentTourOpen(false)}
        onFocusStop={(t) => triggerCameraFocus(t)}
        onOpenPocketWorld={onPocketWorld}
        onOpenObservation={onObservation}
        onStartOrienteering={({ childName, realMoment }) => {
          setParentTourOpen(false);
          setDock(null);
          setOrienteeringState({ active: true, returnToTour: true, childName, realMoment });
        }}
        vrHeadOffsetRef={vrHeadOffsetRef}
        vrPoseHandlerRef={vrPoseHandlerRef}
      />

      {feedback && (
        <Dialog
          title="我还希望氧气教室能做什么"
          subtitle="把真实带班中的小麻烦记下来，氧气教室会跟着你一起长大。"
          onClose={() => setFeedback(false)}
        >
          <div className="dialog-body">
            <textarea
              className="office-feedback-input"
              aria-label="新功能需求"
              value={feedbackText}
              onChange={(e) => setFeedbackText(e.target.value)}
              placeholder="什么时候遇到什么问题，希望氧气伙伴怎样帮忙……"
            />
          </div>
          <div className="dialog-footer">
            <button
              className="button primary"
              disabled={feedbackText.trim().length < 2}
              onClick={sendFeedback}
            >
              记录这条需求
            </button>
          </div>
        </Dialog>
      )}
    </div>
  );
}

function EmptyDesk({ text }: { text: string }) {
  return (
    <div className="office-empty">
      <span>
        <MessageCircle size={25} />
        <Leaf size={15} />
      </span>
      <strong>把时间留给孩子</strong>
      <p>{text}</p>
    </div>
  );
}

function lifeFields(fields: Record<string, any>, prefix = ""): string[][] {
  const labels: Record<string, string> = {
    temperature_morning: "晨检体温",
    temperature_noon: "午检体温",
    stool_count: "大便次数",
    health: "健康情况",
    health_other: "健康补充",
    emotion: "情绪",
    emotion_other: "情绪补充",
    sleep_duration: "午睡时长",
    sleep_state: "午睡情况",
    sleep_other: "午睡补充",
    toilet: "如厕",
    activities: "活动",
    breakfast: "早餐",
    lunch: "午餐",
    snack: "点心",
    dinner: "晚餐",
    amount: "进食量",
    service: "用餐支持",
    note: "补充说明",
  };
  return Object.entries(fields).flatMap(([key, value]) => {
    const name = prefix + (labels[key] || "生活情况");
    if (value && typeof value === "object" && !Array.isArray(value)) {
      return lifeFields(value, `${name} · `);
    }
    const shown =
      key === "stool_count"
        ? value === null
          ? "未观察"
          : `${value}次`
        : key.startsWith("temperature_")
          ? value
            ? `${value}℃`
            : "未测"
          : Array.isArray(value)
            ? value.join("、")
            : String(value ?? "待补");
    return [[name, shown || "待补"]];
  });
}
