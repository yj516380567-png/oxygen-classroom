import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDown,
  ArrowRight,
  ArrowUp,
  BookOpen,
  Camera,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Compass,
  Eye,
  Glasses,
  Heart,
  HelpCircle,
  Home,
  Layers,
  MapPin,
  MessageCircle,
  Mic,
  MicOff,
  Pause,
  PhoneOff,
  Play,
  Printer,
  Quote,
  RotateCcw,
  Sparkles,
  Trees,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { api, type Child } from "./api";
import type { VrHeadOffset, VrPoseSample } from "./OfficeScene3D";
import type { OrienteeringRealMoment } from "./OrienteeringHud";
import { mapActivityToZone, ZONE_LABEL_MAP, type ClassroomZoneId } from "./spatialIntelligence";
import { useHeadGestures } from "./useHeadGestures";
import { useTourCall } from "./useTourCall";
import heroAutumnLeaf from "./assets/growth-book/hero-autumn-leaf.jpg";
import interestIsland from "./assets/growth-book/interest-island.jpg";
import momentBlocks from "./assets/growth-book/moment-blocks.jpg";
import momentDrawing from "./assets/growth-book/moment-drawing.jpg";
import momentForestCraft from "./assets/growth-book/moment-forest-craft.jpg";
import momentMagnifying from "./assets/growth-book/moment-magnifying.jpg";
import momentPeers from "./assets/growth-book/moment-peers.jpg";
import "./family-experience.css";

export type TourFocusTarget = "diorama" | "entry" | "archive" | "outdoor" | `zone:${ClassroomZoneId}`;

type ThenNow = {
  then_date?: string;
  then_title?: string;
  then_text?: string;
  now_date?: string;
  now_title?: string;
  now_text?: string;
};

type Stop = {
  id: string;
  title: string;
  activity?: string;
  place?: "archive" | "diorama" | "entry" | "outdoor";
  module_kind?: "welcome" | "observation" | "outdoor" | "archive";
  module_label?: string;
  child_name?: string;
  period?: string;
  zone_summary?: string[];
  stop_count?: number;
  date?: string;
  notice?: string;
  recognize?: string;
  respond?: string;
  facts?: string[];
  caption?: string;
  photo?: string;
  photo_origin?: string;
  quote?: string;
  question?: string;
  then_now?: ThenNow | null;
  family_tips?: string[];
  segments: string[];
  observation_id?: string;
};

type Tour = {
  stops: Stop[];
  version?: string;
  voice_ready?: boolean;
  realtime_available: boolean;
};

type GazeZone = "left" | "center" | "right";
type DwellState = { dir: -1 | 1; progress: number; targetTitle: string; kind: "page" | "stop" } | null;

type StopPageId = "welcome" | "story" | "insight" | "extend" | "archive_overview" | "archive_tips";
type StopPage = {
  id: StopPageId;
  label: string;
  heading?: string;
};

function computeDistinctFacts(stop: Stop, storyText?: string): string[] {
  const rawFacts = stop.facts ?? [];
  if (!rawFacts.length) return [];
  const normalize = (s: string) => s.replace(/[\s，。、“”「」：；！？,.!?:;]/g, "");
  const baseStory = storyText ?? stop.notice ?? stop.segments.join(" ");
  const existing = normalize(`${baseStory} ${stop.quote || ""} ${stop.recognize || ""}`);
  const out: string[] = [];
  for (const fact of rawFacts) {
    const cleaned = fact.trim();
    const key = normalize(cleaned);
    if (!key) continue;
    if (existing.includes(key) || (key.length >= 10 && existing.includes(key.slice(0, 12)))) continue;
    if (out.some((item) => normalize(item) === key)) continue;
    out.push(cleaned);
    if (out.length >= 2) break;
  }
  return out;
}

function resolveModuleKind(stop: Stop): "welcome" | "observation" | "outdoor" | "archive" {
  return stop.module_kind || (stop.id === "welcome" ? "welcome" : stop.id === "archive" ? "archive" : "observation");
}

function buildStopPages(stop: Stop, hasOpenBook: boolean, storyText?: string): StopPage[] {
  const kind = resolveModuleKind(stop);
  if (kind === "welcome") {
    return [{ id: "welcome", label: "空间导览" }];
  }
  if (kind === "archive") {
    const hasThenNow = Boolean(stop.then_now);
    const hasTipsOrCta = Boolean((stop.family_tips && stop.family_tips.length > 0) || hasOpenBook);
    if (hasThenNow && hasTipsOrCta) {
      return [
        { id: "archive_overview", label: "阶段蜕变" },
        { id: "archive_tips", label: "家庭延伸", heading: "家庭延伸陪伴与成长书" },
      ];
    }
    return [{ id: "archive_overview", label: "成长档案" }];
  }
  const pages: StopPage[] = [{ id: "story", label: "现场时刻" }];
  const distinct = computeDistinctFacts(stop, storyText);
  if (Boolean(stop.recognize?.trim()) || distinct.length > 0) {
    pages.push({ id: "insight", label: "成长看见", heading: "老师的看见与成长突破" });
  }
  if (Boolean(stop.respond?.trim() || stop.question?.trim() || stop.observation_id)) {
    pages.push({ id: "extend", label: "今晚延续", heading: "今晚可以这样陪孩子延续" });
  }
  return pages;
}

type TeacherProps = {
  open: boolean;
  childrenList: Child[];
  onClose: () => void;
  onFocusStop: (target: TourFocusTarget) => void;
  onOpenPocketWorld: (childId: string) => void;
  onOpenObservation: (obsId: string) => void;
  onStartOrienteering?: (info: { childName: string; realMoment: OrienteeringRealMoment | null }) => void;
  vrHeadOffsetRef?: React.MutableRefObject<VrHeadOffset>;
  vrPoseHandlerRef?: React.MutableRefObject<((pose: VrPoseSample) => void) | null>;
};

function stopFocusFor(stop: Stop, overview: boolean): TourFocusTarget {
  if (overview) return "diorama";
  if (stop.place) return stop.place === "diorama" ? "entry" : stop.place;
  const zone = mapActivityToZone(stop.activity || "", stop.title, "");
  return zone === "sports" ? "outdoor" : `zone:${zone}`;
}

function cleanActivityLabel(raw?: string): string {
  const text = (raw || "").trim();
  const base = text.replace(/板块$/, "").trim();
  if (!text || base === "游戏" || base === "待教师核对" || base === "其他活动") return "";
  return text;
}

function stopLocationLabel(stop: Stop): string {
  if (stop.module_kind === "welcome" || stop.place === "entry" || stop.place === "diorama") return "氧气教室大厅";
  if (stop.place === "archive" || stop.module_kind === "archive") return "成长档案室";
  if (stop.place === "outdoor" || stop.module_kind === "outdoor") return "阳光户外庭院";
  const cleaned = cleanActivityLabel(stop.activity);
  if (cleaned) return cleaned;
  const zone = mapActivityToZone(stop.activity || "", stop.title, "");
  if (zone === "sports") return "阳光户外庭院";
  return ZONE_LABEL_MAP[zone] || "教室现场";
}

function stopShortChip(stop: Stop, index: number): string {
  if (stop.module_kind === "welcome" || stop.id === "welcome") return "大厅";
  if (stop.module_kind === "archive" || stop.id === "archive") return "档案";
  if (stop.module_kind === "outdoor" || stop.id === "outdoor") return "户外";
  const cleaned = cleanActivityLabel(stop.activity);
  if (cleaned) return cleaned.length <= 5 ? cleaned : cleaned.slice(0, 4);
  const label = (stop.module_label || "").replace(/板块$/, "").trim();
  if (label && label !== "待教师核对" && label !== "其他活动") {
    return label.length <= 5 ? label : label.slice(0, 4);
  }
  const zone = mapActivityToZone(stop.activity || "", stop.title, "");
  const zoneName = ZONE_LABEL_MAP[zone];
  if (zoneName) return zoneName.length <= 5 ? zoneName : zoneName.slice(0, 4);
  return `第${index}站`;
}

function stopIconFor(stop: Stop) {
  const kind = stop.module_kind || (stop.id === "welcome" ? "welcome" : stop.id === "archive" ? "archive" : "observation");
  if (kind === "welcome") return Home;
  if (kind === "archive") return BookOpen;
  if (kind === "outdoor") return Trees;
  return Sparkles;
}

function fallbackVisualFor(stop: Stop): { src: string; badge: string } {
  const kind = stop.module_kind || (stop.id === "welcome" ? "welcome" : stop.id === "archive" ? "archive" : "observation");
  if (kind === "welcome") return { src: heroAutumnLeaf, badge: "空间欢迎画卷" };
  if (kind === "archive") return { src: interestIsland, badge: "成长兴趣地图" };
  if (kind === "outdoor") return { src: momentForestCraft, badge: "户外庭院情境" };
  const text = `${stop.activity || ""} ${stop.module_label || ""} ${stop.title}`;
  if (/建构|积木|桥|搭|拼/.test(text)) return { src: momentBlocks, badge: "建构区情境图" };
  if (/自然|植物|蜗牛|泥|叶|水|科学/.test(text)) return { src: momentMagnifying, badge: "自然角情境图" };
  if (/美工|画|拓印|粘土|手工|创意/.test(text)) return { src: momentDrawing, badge: "美工区情境图" };
  if (/同伴|合作|角色|分享|阅读|绘本/.test(text)) return { src: momentPeers, badge: "教室情境图" };
  return { src: momentBlocks, badge: "区角情境图" };
}

function LiquidMediaPane({ stop, pageIndex = 0 }: { stop: Stop; pageIndex?: number }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setFailed(false);
  }, [stop.id, stop.photo]);

  const fallback = fallbackVisualFor(stop);
  const usingReal = Boolean(stop.photo && !failed);
  const src = usingReal ? stop.photo! : fallback.src;
  const badge = usingReal
    ? stop.photo_origin === "illustration"
      ? "AI 情境插图"
      : stop.photo_origin === "frame"
        ? "视频实录"
        : "真实观察"
    : fallback.badge;
  const subtleScale = 1 + Math.min(2, Math.max(0, pageIndex)) * 0.032;

  return (
    <div className="vp-hero-media">
      <img
        src={src}
        alt={stop.title}
        style={{ transform: `scale(${subtleScale.toFixed(3)})` }}
        onError={() => {
          if (usingReal) setFailed(true);
        }}
      />
      <div className="vp-hero-media-scrim" aria-hidden="true" />
      <span className={`vp-hero-origin${usingReal && stop.photo_origin !== "illustration" ? " is-real" : ""}`}>
        {badge}
      </span>
      <div className="vp-hero-caption">
        <span>{stop.date || stop.period || stopLocationLabel(stop)}</span>
        {cleanActivityLabel(stop.activity) && <span>· {cleanActivityLabel(stop.activity)}</span>}
      </div>
    </div>
  );
}

export function ParentTourOverlay({
  open,
  childrenList,
  onClose,
  onFocusStop,
  onOpenPocketWorld,
  onOpenObservation,
  onStartOrienteering,
  vrHeadOffsetRef,
  vrPoseHandlerRef,
}: TeacherProps) {
  const eligible = childrenList.filter((child) => child.consent && !child.withdrawn);
  const [selected, setSelected] = useState("");
  const child = eligible.find((item) => item.id === selected) ?? eligible[0];
  if (!open) return null;
  if (!child) {
    return (
      <section className="vp-tour-shell" aria-label="家长空间漫游">
        <div className="vp-empty-glass vp-liquid-surface">
          <Glasses size={24} />
          <p>暂无已授权幼儿可供空间漫游。</p>
          <button type="button" className="vp-btn-primary" onClick={onClose}>
            退出漫游
          </button>
        </div>
      </section>
    );
  }
  return (
    <TourOverlay
      key={child.id}
      route={`/parent-tour/${encodeURIComponent(child.id)}`}
      childName={child.name}
      onClose={onClose}
      onFocusStop={onFocusStop}
      onOpenObservation={onOpenObservation}
      onStartOrienteering={onStartOrienteering}
      vrHeadOffsetRef={vrHeadOffsetRef}
      vrPoseHandlerRef={vrPoseHandlerRef}
      openBook={() => {
        onClose();
        onOpenPocketWorld(child.id);
      }}
      picker={
        <label className="vp-child-picker">
          <select aria-label="切换漫游幼儿" value={child.id} onChange={(event) => setSelected(event.target.value)}>
            {eligible.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
          </select>
        </label>
      }
    />
  );
}

export function TourOverlay({
  route,
  childName,
  onClose,
  onFocusStop,
  onOpenObservation,
  onStartOrienteering,
  openBook,
  openPrintBook,
  picker,
  vrHeadOffsetRef,
  vrPoseHandlerRef,
}: {
  route: string;
  childName?: string;
  onClose: () => void;
  onFocusStop?: (target: TourFocusTarget) => void;
  onOpenObservation?: (id: string) => void;
  onStartOrienteering?: (info: { childName: string; realMoment: OrienteeringRealMoment | null }) => void;
  openBook?: () => void;
  openPrintBook?: () => void;
  picker?: React.ReactNode;
  vrHeadOffsetRef?: React.MutableRefObject<VrHeadOffset>;
  vrPoseHandlerRef?: React.MutableRefObject<((pose: VrPoseSample) => void) | null>;
}) {
  const family = route.startsWith("/family/");
  const [tour, setTour] = useState<Tour>();
  const [loadError, setLoadError] = useState("");
  const [step, setStep] = useState(0);
  const [subPage, setSubPage] = useState(0);
  const [overviewMode, setOverviewMode] = useState(false);
  const [autoRoam, setAutoRoam] = useState(false);
  const [headSwitchOn, setHeadSwitchOn] = useState(true);
  const [assistantOpen, setAssistantOpen] = useState(false);
  const [question, setQuestion] = useState("");
  const [exchange, setExchange] = useState<{ question: string; reply: string }>();
  const [asking, setAsking] = useState(false);

  // Local voice guide fallback (server WAV or browser zh-CN SpeechSynthesis)
  const [voiceGuideOn, setVoiceGuideOn] = useState(false);
  const [voiceSpeaking, setVoiceSpeaking] = useState(false);
  const [spokenLine, setSpokenLine] = useState("");
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const voiceRunRef = useRef(0);

  // Real-time head tracking, gaze focus & hands-free gesture state
  const [gazeZone, setGazeZone] = useState<GazeZone>("center");
  const [dwell, setDwell] = useState<DwellState>(null);
  const [camTrackOn, setCamTrackOn] = useState(false);
  const [camPreviewHidden, setCamPreviewHidden] = useState(false);
  const [camError, setCamError] = useState("");
  const [gestureHelpOpen, setGestureHelpOpen] = useState(false);

  const shellRef = useRef<HTMLElement | null>(null);
  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const dockHoveredRef = useRef(false);
  const panelHoveredRef = useRef(false);
  const askController = useRef<AbortController | null>(null);
  const focus = useRef(onFocusStop);
  focus.current = onFocusStop;

  const stops = tour?.stops ?? [];
  const current = stops[step];
  const last = step >= Math.max(0, stops.length - 1);

  const stepRef = useRef(step);
  stepRef.current = step;
  const subPageRef = useRef(subPage);
  subPageRef.current = subPage;
  const stopsRef = useRef(stops);
  stopsRef.current = stops;
  const headSwitchRef = useRef(headSwitchOn);
  headSwitchRef.current = headSwitchOn;
  const assistantOpenRef = useRef(assistantOpen);
  assistantOpenRef.current = assistantOpen;
  const voiceGuideRef = useRef(voiceGuideOn);
  voiceGuideRef.current = voiceGuideOn;
  const autoRoamRef = useRef(autoRoam);
  autoRoamRef.current = autoRoam;
  const openBookRef = useRef(openBook);
  openBookRef.current = openBook;
  const tourRef = useRef(tour);
  tourRef.current = tour;

  const dwellTrackerRef = useRef<{ dir: -1 | 1 | 0; since: number; cooldownUntil: number }>({
    dir: 0,
    since: 0,
    cooldownUntil: 0,
  });
  const gazeZoneRef = useRef<GazeZone>("center");

  const jumpTo = useCallback(
    (target: number, playVoice = true, targetSubPage = 0) => {
      const stop = tourRef.current?.stops[target];
      if (!stop) return;
      const pages = buildStopPages(stop, Boolean(openBookRef.current));
      const clampedPage = Math.max(0, Math.min(pages.length - 1, targetSubPage));
      const changingStop = target !== stepRef.current;
      setStep(target);
      setSubPage(clampedPage);
      setDwell(null);
      dwellTrackerRef.current = { dir: 0, since: 0, cooldownUntil: performance.now() + 1400 };
      if (vrHeadOffsetRef?.current) {
        vrHeadOffsetRef.current.yaw = 0;
        vrHeadOffsetRef.current.pitch = 0;
      }
      if (playVoice && changingStop) callRef.current?.playStop(stop.id);
    },
    [vrHeadOffsetRef],
  );

  const jumpSubPage = useCallback((nextPage: number) => {
    const curStop = stopsRef.current[stepRef.current];
    if (!curStop) return;
    const pages = buildStopPages(curStop, Boolean(openBookRef.current));
    const clamped = Math.max(0, Math.min(pages.length - 1, nextPage));
    setSubPage(clamped);
    setDwell(null);
    dwellTrackerRef.current = { dir: 0, since: 0, cooldownUntil: performance.now() + 1150 };
  }, []);

  const jumpToRef = useRef(jumpTo);
  jumpToRef.current = jumpTo;
  const jumpSubPageRef = useRef(jumpSubPage);
  jumpSubPageRef.current = jumpSubPage;

  const stepFlow = useCallback(
    (direction: -1 | 1, playVoice = true): { moved: boolean; kind: "page" | "stop"; label: string } => {
      const list = stopsRef.current;
      const idx = stepRef.current;
      const curStop = list[idx];
      if (!curStop) return { moved: false, kind: "page", label: "" };
      const curPages = buildStopPages(curStop, Boolean(openBookRef.current));
      const curPage = Math.max(0, Math.min(curPages.length - 1, subPageRef.current));
      if (direction > 0) {
        if (curPage < curPages.length - 1) {
          jumpSubPageRef.current(curPage + 1);
          return { moved: true, kind: "page", label: curPages[curPage + 1].label };
        }
        if (idx < list.length - 1) {
          jumpToRef.current(idx + 1, playVoice, 0);
          return { moved: true, kind: "stop", label: list[idx + 1].title };
        }
        return { moved: false, kind: "stop", label: "" };
      } else {
        if (curPage > 0) {
          jumpSubPageRef.current(curPage - 1);
          return { moved: true, kind: "page", label: curPages[curPage - 1].label };
        }
        if (idx > 0) {
          const prevPages = buildStopPages(list[idx - 1], Boolean(openBookRef.current));
          jumpToRef.current(idx - 1, playVoice, prevPages.length - 1);
          return { moved: true, kind: "stop", label: list[idx - 1].title };
        }
        return { moved: false, kind: "stop", label: "" };
      }
    },
    [],
  );

  const stepFlowRef = useRef(stepFlow);
  stepFlowRef.current = stepFlow;

  const move = useCallback(
    (direction: number) => {
      jumpTo(stepRef.current + direction, true, 0);
    },
    [jumpTo],
  );

  const advance = useCallback(
    (stopId: string) => {
      if (stopsRef.current[stepRef.current]?.id === stopId) move(1);
    },
    [move],
  );

  const call = useTourCall(tour?.realtime_available === true, move, advance);
  const callRef = useRef(call);
  callRef.current = call;
  const inCall = call.phase !== "idle";

  const stopLocalVoice = useCallback(() => {
    voiceRunRef.current += 1;
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.src = "";
      audioRef.current = null;
    }
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // ignore browser synthesis cancel issues
      }
    }
    setVoiceSpeaking(false);
    setSpokenLine("");
  }, []);

  const handleNodGesture = useCallback(() => {
    const idx = stepRef.current;
    const list = stopsRef.current;
    if (!list.length) return;
    setAutoRoam(false);
    if (idx === 0 && list.length > 1) {
      if (!tourRef.current?.realtime_available && !voiceGuideRef.current) {
        setVoiceGuideOn(true);
      }
      jumpToRef.current(1, true, 0);
      headGesturesRef.current?.emitGesture("nod", "点头确认 · 开启语音空间漫游");
      return;
    }
    const res = stepFlowRef.current(1, true);
    if (res.moved) {
      headGesturesRef.current?.emitGesture(
        "nod",
        res.kind === "page"
          ? `点头确认 · 翻至「${res.label}」`
          : `点头确认 · 进入「${res.label.slice(0, 14)}」`,
      );
    } else if (openBookRef.current) {
      headGesturesRef.current?.emitGesture("nod", "点头确认 · 翻开完整成长书");
      stopLocalVoice();
      openBookRef.current();
    }
  }, [stopLocalVoice]);

  const handleTiltUpGesture = useCallback(() => {
    if (tourRef.current?.realtime_available) {
      if (callRef.current.phase !== "idle") {
        callRef.current.toggleMute();
        headGesturesRef.current?.emitGesture("tilt_up", callRef.current.muted ? "抬头 · 已取消静音" : "抬头 · 已静音麦克风");
      } else {
        const cur = stopsRef.current[stepRef.current];
        if (cur && callRef.current.microphoneId) {
          void callRef.current.start(`/api${route}/call`, cur.id);
          headGesturesRef.current?.emitGesture("tilt_up", "抬头唤醒 · 开启实时语音导览");
        } else {
          setAssistantOpen(true);
          headGesturesRef.current?.emitGesture("tilt_up", "抬头 · 展开语音导览设置");
        }
      }
    } else {
      const next = !voiceGuideRef.current;
      setVoiceGuideOn(next);
      headGesturesRef.current?.emitGesture("tilt_up", next ? "抬头唤醒 · 已开启语音导览" : "抬头 · 已静音语音导览");
    }
  }, [route]);

  const handleShakeGesture = useCallback(() => {
    if (assistantOpenRef.current) {
      setAssistantOpen(false);
      headGesturesRef.current?.emitGesture("shake", "轻摇头 · 已收起问答窗口");
    } else if (autoRoamRef.current) {
      setAutoRoam(false);
      headGesturesRef.current?.emitGesture("shake", "轻摇头 · 已暂停自动巡游");
    } else if (voiceGuideRef.current) {
      setVoiceGuideOn(false);
      headGesturesRef.current?.emitGesture("shake", "轻摇头 · 已暂停语音播报");
    } else {
      setAssistantOpen(true);
      headGesturesRef.current?.emitGesture("shake", "轻摇头 · 已展开 AI 导览问答");
    }
  }, []);

  const headGestures = useHeadGestures({
    enabled: headSwitchOn,
    cameraEnabled: camTrackOn,
    overviewMode,
    paused: assistantOpen || dockHoveredRef.current,
    vrHeadOffsetRef,
    previewCanvasRef,
    onNod: handleNodGesture,
    onTiltUp: handleTiltUpGesture,
    onShake: handleShakeGesture,
    onCameraError: setCamError,
    onCameraStopped: () => setCamTrackOn(false),
  });
  const headGesturesRef = useRef(headGestures);
  headGesturesRef.current = headGestures;

  useEffect(() => {
    if (camTrackOn) {
      setCamPreviewHidden(false);
      setGestureHelpOpen(false);
    }
  }, [camTrackOn]);

  useEffect(() => {
    return () => {
      stopLocalVoice();
      if (vrHeadOffsetRef?.current) {
        vrHeadOffsetRef.current.yaw = 0;
        vrHeadOffsetRef.current.pitch = 0;
      }
    };
  }, [stopLocalVoice, vrHeadOffsetRef]);

  // Load tour data
  useEffect(() => {
    const controller = new AbortController();
    void api<Tour>(family ? `${route}/tour` : route, { signal: controller.signal })
      .then((value) => {
        if (!controller.signal.aborted) {
          setTour(value);
          setStep(0);
          setSubPage(0);
        }
      })
      .catch((issue: Error) => {
        if (!controller.signal.aborted) setLoadError(issue.message);
      });
    return () => {
      controller.abort();
      askController.current?.abort();
    };
  }, [route, family]);

  // Sync 3D camera stop focus
  useEffect(() => {
    if (!current) return;
    focus.current?.(stopFocusFor(current, overviewMode));
  }, [current, overviewMode]);

  // Built-in Voice Guide Narration
  useEffect(() => {
    if (!voiceGuideOn || inCall || !current) {
      if (!voiceGuideOn || inCall) stopLocalVoice();
      return;
    }
    stopLocalVoice();
    const runId = voiceRunRef.current;
    const segments = current.segments.length ? current.segments : [current.notice || current.title];

    const speakWithBrowser = (lines: string[], startIdx = 0) => {
      if (typeof window === "undefined" || !("speechSynthesis" in window)) {
        setVoiceSpeaking(false);
        return;
      }
      const playLine = (idx: number) => {
        if (voiceRunRef.current !== runId || idx >= lines.length) {
          if (voiceRunRef.current === runId) {
            setVoiceSpeaking(false);
            setSpokenLine("");
          }
          return;
        }
        const text = lines[idx].trim();
        if (!text) {
          playLine(idx + 1);
          return;
        }
        const utter = new SpeechSynthesisUtterance(text);
        utter.lang = "zh-CN";
        utter.rate = 0.98;
        utter.pitch = 1.02;
        const voices = window.speechSynthesis.getVoices();
        const zhVoice =
          voices.find((v) => /zh/i.test(v.lang) && /tingting|meijia|sinji|xiaoxiao|natural/i.test(v.name)) ||
          voices.find((v) => /zh[-_]?cn/i.test(v.lang)) ||
          voices.find((v) => /zh/i.test(v.lang));
        if (zhVoice) utter.voice = zhVoice;
        utter.onstart = () => {
          if (voiceRunRef.current === runId) {
            setVoiceSpeaking(true);
            setSpokenLine(text);
          }
        };
        utter.onend = () => playLine(idx + 1);
        utter.onerror = () => {
          if (voiceRunRef.current === runId) {
            setVoiceSpeaking(false);
            setSpokenLine("");
          }
        };
        try {
          window.speechSynthesis.speak(utter);
        } catch {
          setVoiceSpeaking(false);
        }
      };
      playLine(startIdx);
    };

    if (!family && tour?.voice_ready && tour.version) {
      const playServerSegment = (idx: number) => {
        if (voiceRunRef.current !== runId || idx >= segments.length) {
          if (voiceRunRef.current === runId) {
            setVoiceSpeaking(false);
            setSpokenLine("");
          }
          return;
        }
        const qs = new URLSearchParams({
          stop: current.id,
          segment: String(idx),
          version: tour.version!,
        });
        const audio = new Audio(`/api${route}/narration?${qs}`);
        audioRef.current = audio;
        setVoiceSpeaking(true);
        setSpokenLine(segments[idx]);
        audio.onended = () => playServerSegment(idx + 1);
        audio.onerror = () => {
          audioRef.current = null;
          speakWithBrowser(segments, idx);
        };
        void audio.play().catch(() => {
          audioRef.current = null;
          speakWithBrowser(segments, idx);
        });
      };
      playServerSegment(0);
    } else {
      speakWithBrowser(segments, 0);
    }

    return () => {
      stopLocalVoice();
    };
  }, [voiceGuideOn, inCall, current, family, route, tour?.version, tour?.voice_ready, stopLocalVoice]);

  // Connect live 60fps 3D camera head pose -> Liquid Glass specular light sweep + 3D parallax + dwell switch!
  useEffect(() => {
    if (!vrPoseHandlerRef) return;
    const applyPose = ({ dYaw, dPitch }: VrPoseSample) => {
      const clampedYaw = Math.max(-0.55, Math.min(0.55, dYaw));
      const clampedPitch = Math.max(-0.32, Math.min(0.32, dPitch));
      const el = shellRef.current;
      if (el) {
        el.style.setProperty("--vp-dyaw", clampedYaw.toFixed(4));
        el.style.setProperty("--vp-dpitch", clampedPitch.toFixed(4));
        // Real Liquid Glass dynamic specular glint shifts across glass rim with head angle!
        const glintX = 50 - clampedYaw * 78;
        const glintY = 12 - clampedPitch * 75;
        el.style.setProperty("--vp-glint-x", `${Math.max(8, Math.min(92, glintX)).toFixed(1)}%`);
        el.style.setProperty("--vp-glint-y", `${Math.max(0, Math.min(55, glintY)).toFixed(1)}%`);
      }

      const nextZone: GazeZone =
        clampedYaw < -0.105 ? "left" : clampedYaw > 0.105 ? "right" : "center";
      if (nextZone !== gazeZoneRef.current) {
        gazeZoneRef.current = nextZone;
        setGazeZone(nextZone);
      }

      const nowMs = performance.now();
      const tracker = dwellTrackerRef.current;
      const curIdx = stepRef.current;
      const list = stopsRef.current;
      if (
        !headSwitchRef.current ||
        assistantOpenRef.current ||
        dockHoveredRef.current ||
        nowMs < tracker.cooldownUntil ||
        list.length <= 1
      ) {
        if (tracker.dir !== 0) {
          tracker.dir = 0;
          setDwell(null);
        }
        return;
      }

      const curStop = list[curIdx];
      const curPages = curStop ? buildStopPages(curStop, Boolean(openBookRef.current)) : [];
      const curSub = Math.max(0, Math.min(Math.max(0, curPages.length - 1), subPageRef.current));
      const canGoPrev = curSub > 0 || curIdx > 0;
      const canGoNext = curSub < curPages.length - 1 || curIdx < list.length - 1;

      const wantDir: -1 | 1 | 0 =
        clampedYaw < -0.215 && canGoPrev
          ? -1
          : clampedYaw > 0.215 && canGoNext
            ? 1
            : 0;

      if (wantDir === 0) {
        if (tracker.dir !== 0) {
          tracker.dir = 0;
          setDwell(null);
        }
        return;
      }

      if (tracker.dir !== wantDir) {
        tracker.dir = wantDir;
        tracker.since = nowMs;
      }
      const elapsed = nowMs - tracker.since;
      const duration = 740;
      const progress = Math.min(1, elapsed / duration);
      const targetKind: "page" | "stop" =
        wantDir > 0
          ? curSub < curPages.length - 1
            ? "page"
            : "stop"
          : curSub > 0
            ? "page"
            : "stop";
      const targetTitle =
        targetKind === "page"
          ? curPages[curSub + wantDir]?.label || ""
          : list[curIdx + wantDir]?.title || "";

      if (progress >= 1 && targetTitle) {
        tracker.dir = 0;
        tracker.cooldownUntil = nowMs + 1450;
        setDwell(null);
        const res = stepFlowRef.current(wantDir, true);
        if (res.moved) {
          headGesturesRef.current?.emitGesture(
            wantDir < 0 ? "turn_left" : "turn_right",
            res.kind === "page"
              ? wantDir < 0
                ? `左转头 · 回看「${res.label}」`
                : `右转头 · 翻至「${res.label}」`
              : wantDir < 0
                ? `左转头 · 返回「${res.label.slice(0, 12)}」`
                : `右转头 · 前往「${res.label.slice(0, 12)}」`,
          );
        }
      } else if (targetTitle) {
        setDwell({ dir: wantDir, progress, targetTitle, kind: targetKind });
      }
    };

    vrPoseHandlerRef.current = applyPose;
    return () => {
      if (vrPoseHandlerRef.current === applyPose) vrPoseHandlerRef.current = null;
    };
  }, [vrPoseHandlerRef]);

  // Smooth Mouse / Gaze Head-Look
  useEffect(() => {
    if (document.documentElement.dataset.reducedMotion === "true" || camTrackOn || overviewMode) return;
    const onMove = (event: PointerEvent) => {
      if (event.pointerType === "touch" || dockHoveredRef.current || assistantOpenRef.current) return;
      const nx = (event.clientX / Math.max(1, window.innerWidth) - 0.5) * 2;
      const ny = (event.clientY / Math.max(1, window.innerHeight) - 0.5) * 2;
      headGesturesRef.current?.processSample(nx * 0.85, -ny * 0.72, performance.now(), !panelHoveredRef.current, "pointer", 1);
      if (!vrHeadOffsetRef?.current) {
        vrPoseHandlerRef?.current?.({ dYaw: nx * 0.34, dPitch: -ny * 0.14 });
      }
    };
    window.addEventListener("pointermove", onMove, { passive: true });
    return () => window.removeEventListener("pointermove", onMove);
  }, [camTrackOn, overviewMode, vrHeadOffsetRef, vrPoseHandlerRef]);

  // Ensure camera head turns still drive spatial motion even in diorama mode
  useEffect(() => {
    if (!camTrackOn || !overviewMode) return;
    vrPoseHandlerRef?.current?.({
      dYaw: headGestures.feedback.x * 0.44,
      dPitch: headGestures.feedback.y * 0.22,
    });
  }, [camTrackOn, overviewMode, headGestures.feedback.x, headGestures.feedback.y, vrPoseHandlerRef]);

  // Auto-roam mode (smoothly turns sub-pages and then advances across stations)
  useEffect(() => {
    if (!autoRoam || inCall || assistantOpen || !stops.length) return;
    const curStop = stops[step];
    const curPages = curStop ? buildStopPages(curStop, Boolean(openBook)) : [];
    const atVeryEnd = last && subPage >= Math.max(0, curPages.length - 1);
    if (atVeryEnd) {
      setAutoRoam(false);
      return;
    }
    const timer = window.setTimeout(() => {
      stepFlow(1, false);
    }, 7500);
    return () => window.clearTimeout(timer);
  }, [autoRoam, inCall, assistantOpen, last, step, subPage, stops, openBook, stepFlow]);

  // Keyboard shortcuts
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName)) return;
      if (event.key === "Escape") {
        event.preventDefault();
        if (gestureHelpOpen) setGestureHelpOpen(false);
        else if (assistantOpen) setAssistantOpen(false);
        else onClose();
      } else if (event.key === "ArrowRight") {
        event.preventDefault();
        setAutoRoam(false);
        stepFlow(1, true);
      } else if (event.key === "ArrowLeft") {
        event.preventDefault();
        setAutoRoam(false);
        stepFlow(-1, true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [assistantOpen, gestureHelpOpen, onClose, stepFlow]);

  async function ask(event: React.FormEvent) {
    event.preventDefault();
    const text = question.trim();
    if (!text || asking) return;
    const controller = new AbortController();
    askController.current = controller;
    setAsking(true);
    setLoadError("");
    try {
      const answer = await api<{ reply: string }>(`${route}/ask`, {
        method: "POST",
        signal: controller.signal,
        body: JSON.stringify({
          question: text,
          previous_question: exchange?.question || "",
        }),
      });
      if (!controller.signal.aborted) {
        setExchange({ question: text, reply: answer.reply });
        setQuestion("");
      }
    } catch (issue) {
      if (!controller.signal.aborted) setLoadError((issue as Error).message);
    } finally {
      if (!controller.signal.aborted) setAsking(false);
    }
  }

  function handleVoicePrimaryClick() {
    if (tour?.realtime_available) {
      if (inCall) {
        call.hangUp();
      } else if (current && call.microphoneId) {
        void call.start(`/api${route}/call`, current.id);
      } else {
        setAssistantOpen(true);
      }
    } else {
      setVoiceGuideOn((prev) => !prev);
    }
  }

  const resolvedChildName = current?.child_name || stops[0]?.child_name || childName || "孩子";
  const locationLabel = current ? stopLocationLabel(current) : "氧气教室";

  const storyCopy = call.guide?.text
    ? call.guide.text
    : current?.notice || current?.segments.join(" ") || "";

  const distinctFacts = useMemo(
    () => (current ? computeDistinctFacts(current, storyCopy) : []),
    [current, storyCopy],
  );

  const currentPages = useMemo(
    () => (current ? buildStopPages(current, Boolean(openBook), storyCopy) : []),
    [current, openBook, storyCopy],
  );
  const safeSubPage = Math.max(0, Math.min(Math.max(0, currentPages.length - 1), subPage));
  const activePage: StopPage = currentPages[safeSubPage] ?? { id: "welcome", label: "空间导览" };
  const hasPrevPage = safeSubPage > 0 || step > 0;
  const hasNextPage = safeSubPage < currentPages.length - 1 || step < stops.length - 1;
  const prevActionLabel = safeSubPage > 0 ? "上一页" : "上一站";
  const nextActionLabel = safeSubPage < currentPages.length - 1 ? "下一页" : "下一站";

  const isAnyVoiceActive = inCall || voiceGuideOn;
  const isSpeakingNow =
    (inCall && (call.phase === "speaking" || call.guide?.status === "speaking")) || voiceSpeaking;

  const voiceStatusText = inCall
    ? call.phase === "connecting"
      ? "正在连接空间语音…"
      : call.guide?.status === "preparing"
        ? "正在准备本站解说…"
        : call.guide?.status === "speaking"
          ? "AI 语音导览中"
          : call.guide?.status === "finished" && last
            ? "导览已结束，仍可继续提问"
            : ({
                connecting: "",
                listening: call.muted ? "麦克风已静音" : "正在聆听您的提问",
                thinking: "正在查证观察",
                speaking: "正在语音回答",
                idle: "",
              })[call.phase]
    : voiceGuideOn
      ? voiceSpeaking
        ? "正在播报本板块"
        : "语音导览已开启"
      : "";

  const activeDirectionText = useMemo(() => {
    if (camTrackOn) return headGestures.feedback.label;
    if (gazeZone === "left") return "左视 · 画面聚焦";
    if (gazeZone === "right") return "右视 · 解读聚焦";
    return "空间漫游中";
  }, [camTrackOn, gazeZone, headGestures.feedback.label]);

  return (
    <section
      ref={shellRef}
      className={`vp-tour-shell${family ? " is-family" : ""}`}
      aria-label="家长空间漫游"
    >
      {/* Subtle optical SVG lens refraction definition (for progressive Liquid Glass polish) */}
      <svg width="0" height="0" style={{ position: "absolute" }} aria-hidden="true">
        <defs>
          <filter id="vp-liquid-lens">
            <feTurbulence type="fractalNoise" baseFrequency="0.012" numOctaves="2" result="noise" />
            <feDisplacementMap in="SourceGraphic" in2="noise" scale="3" xChannelSelector="R" yChannelSelector="G" />
          </filter>
        </defs>
      </svg>

      {/* ==================== MINIMAL TOP AMBIENT ORNAMENT ==================== */}
      <header
        className="vp-top-hud"
        onPointerEnter={() => { dockHoveredRef.current = true; }}
        onPointerLeave={() => { dockHoveredRef.current = false; }}
      >
        <div className="vp-liquid-pill vp-top-left-pill">
          <span className="vp-live-reticle" aria-hidden="true">
            <i
              style={{
                left: `${50 + headGestures.reticle.x * 34}%`,
                top: `${50 - headGestures.reticle.y * 34}%`,
              }}
            />
          </span>
          <MapPin size={13} />
          <strong>{locationLabel}</strong>
          {stops.length > 0 && (
            <span className="vp-count-badge">
              {step + 1}/{stops.length}
            </span>
          )}
          {picker}
        </div>

        <div className="vp-top-actions">
          {onStartOrienteering && (
            <button
              type="button"
              className="vp-liquid-btn is-active"
              onClick={() => {
                const outdoorMatch = stops.find((s) =>
                  /户外|滑梯|攀爬|体育|平衡|跑|跳|动作/.test(`${s.activity || ""} ${s.title || ""} ${s.notice || ""}`),
                );
                const realMoment: OrienteeringRealMoment | null = outdoorMatch
                  ? {
                      title: outdoorMatch.title,
                      date: outdoorMatch.date,
                      activity: outdoorMatch.activity,
                      snippet: (outdoorMatch.notice || outdoorMatch.recognize || outdoorMatch.caption || "").slice(0, 120),
                      photoUrl: outdoorMatch.photo && outdoorMatch.photo_origin !== "illustration" ? outdoorMatch.photo : undefined,
                    }
                  : null;
                onStartOrienteering({ childName: resolvedChildName, realMoment });
              }}
              title="从教室玻璃门出发，用孩子 84cm 视角玩一趟 6 站立体滑梯微定向"
            >
              <Trees size={14} />
              <span>滑梯微定向</span>
            </button>
          )}
          <button
            type="button"
            className={`vp-liquid-btn${camTrackOn ? " is-active" : ""}`}
            onClick={() => setCamTrackOn((v) => !v)}
            title="开启本地摄像头实时识别转头、点头与抬头（仅本地浏览器处理，绝不上传画面）"
          >
            <Camera size={14} />
            <span>{camTrackOn ? "头动已开启" : "开启头动"}</span>
          </button>
          <button
            type="button"
            className={`vp-liquid-btn${headSwitchOn ? " is-active" : ""}`}
            onClick={() => setHeadSwitchOn((v) => !v)}
            title="开启或关闭点头下一页、转头切板块、抬头开关语音"
          >
            <Compass size={14} />
            <span>{headSwitchOn ? "头势开" : "头势关"}</span>
          </button>
          <button
            type="button"
            className={`vp-liquid-btn${gestureHelpOpen ? " is-active" : ""}`}
            onClick={() => setGestureHelpOpen((v) => !v)}
            aria-label="手势指南"
            title="查看免鼠标头部手势指南"
          >
            <HelpCircle size={14} />
          </button>
          <button
            type="button"
            className={`vp-liquid-btn${overviewMode ? " is-active" : ""}`}
            onClick={() => setOverviewMode((v) => !v)}
            title={overviewMode ? "切回沉浸第一视角" : "切换沙盘俯瞰"}
          >
            {overviewMode ? <Eye size={14} /> : <Layers size={14} />}
            <span>{overviewMode ? "沉浸" : "沙盘"}</span>
          </button>
        </div>
      </header>

      {/* ==================== APPLE FACE-ID LIQUID GLASS MINI MIRROR ==================== */}
      {camTrackOn && (
        <aside
          className={`vp-cam-mirror vp-liquid-surface${camPreviewHidden ? " is-minimized" : ""}`}
          aria-label="实时头动追踪反馈镜"
          onPointerEnter={() => { dockHoveredRef.current = true; }}
          onPointerLeave={() => { dockHoveredRef.current = false; }}
        >
          <div className="vp-cam-mirror-head">
            <span className={`vp-cam-dot is-${headGestures.cameraPhase}`} />
            <strong>
              {headGestures.cameraPhase === "locked"
                ? "面部已锁定"
                : headGestures.cameraPhase === "calibrating"
                  ? "校准中…"
                  : "启动镜头…"}
            </strong>
            <div className="vp-cam-mirror-btns">
              <button type="button" onClick={headGestures.recenter} title="重新回正坐姿中心">
                <RotateCcw size={11} /> 回正
              </button>
              <button type="button" onClick={() => setCamPreviewHidden((v) => !v)}>
                {camPreviewHidden ? "画面" : "收起"}
              </button>
            </div>
          </div>

          {!camPreviewHidden && (
            <div className="vp-cam-canvas-wrap">
              <canvas ref={previewCanvasRef} width={160} height={116} />
              <span className={`vp-cam-dir-badge is-${headGestures.feedback.direction}`} role="status">
                {headGestures.cameraPhase === "locked" ? headGestures.feedback.label : "请正视屏幕 0.5 秒"}
              </span>
            </div>
          )}

          <div className="vp-turn-meter" aria-hidden="true">
            <span className={headGestures.feedback.x < -0.22 ? "is-lit" : ""}>← 左转</span>
            <div className="vp-turn-meter-track">
              <i className="vp-turn-meter-mid" />
              <span
                className="vp-turn-meter-fill"
                style={{
                  left: headGestures.feedback.x < 0 ? `${50 + headGestures.feedback.x * 50}%` : "50%",
                  width: `${Math.min(50, Math.abs(headGestures.feedback.x) * 50)}%`,
                }}
              />
            </div>
            <span className={headGestures.feedback.x > 0.22 ? "is-lit" : ""}>右转 →</span>
          </div>
        </aside>
      )}

      {/* ==================== GESTURE TOASTS & DWELL FEEDBACK ==================== */}
      {headGestures.lastGesture && (
        <div className="vp-gesture-toast vp-liquid-pill" role="status" aria-live="polite">
          <CheckCircle2 size={15} />
          <span>{headGestures.lastGesture.label}</span>
        </div>
      )}

      {headGestures.feedback.nodArmed && !headGestures.lastGesture && (
        <div className="vp-nod-armed-pill vp-liquid-pill" role="status">
          <ArrowDown size={14} /> 检测到点头 · 抬头回正即翻至{nextActionLabel}
        </div>
      )}

      {headGestures.tiltUpDwell && (
        <div className="vp-tilt-dwell vp-liquid-surface" role="status" aria-live="polite">
          <div className="vp-dwell-label">
            <ArrowUp size={14} />
            <span>{isAnyVoiceActive ? "保持抬头 · 暂停语音" : "保持抬头 · 开启语音导览"}</span>
          </div>
          <div className="vp-dwell-bar">
            <i style={{ width: `${Math.round(headGestures.tiltUpDwell.progress * 100)}%` }} />
          </div>
        </div>
      )}

      {dwell && (
        <div
          className={`vp-dwell-indicator vp-liquid-surface ${dwell.dir < 0 ? "is-left" : "is-right"}`}
          role="status"
          aria-live="polite"
        >
          <div className="vp-dwell-label">
            {dwell.dir < 0 ? <ChevronLeft size={15} /> : <ChevronRight size={15} />}
            <span>
              {dwell.kind === "page"
                ? dwell.dir < 0
                  ? "左转翻上一页"
                  : "右转翻下一页"
                : dwell.dir < 0
                  ? "左转切上一站"
                  : "右转切下一站"}
            </span>
          </div>
          <small>{dwell.targetTitle}</small>
          <div className="vp-dwell-bar">
            <i style={{ width: `${Math.round(dwell.progress * 100)}%` }} />
          </div>
        </div>
      )}

      {camTrackOn && headGestures.cameraPhase === "locked" && !dwell && Math.abs(headGestures.feedback.x) > 0.22 && (
        <div
          className={`vp-turn-hint-edge vp-liquid-pill ${headGestures.feedback.x < 0 ? "is-left" : "is-right"}`}
          aria-hidden="true"
        >
          {headGestures.feedback.x < 0 ? <ChevronLeft size={16} /> : <ChevronRight size={16} />}
          <span>
            {headGestures.feedback.x < 0
              ? `左转 ${Math.round(Math.abs(headGestures.feedback.x) * 100)}%`
              : `右转 ${Math.round(Math.abs(headGestures.feedback.x) * 100)}%`}
          </span>
        </div>
      )}

      {camError && (
        <div className="vp-cam-toast vp-liquid-pill" role="status">
          {camError}
        </div>
      )}

      {/* ==================== HANDS-FREE GESTURE GUIDE POPOVER ==================== */}
      {gestureHelpOpen && (
        <div
          className="vp-gesture-guide vp-liquid-surface"
          role="region"
          aria-label="免鼠标头部手势指南"
          onPointerEnter={() => { dockHoveredRef.current = true; }}
          onPointerLeave={() => { dockHoveredRef.current = false; }}
        >
          <div className="vp-gesture-guide-head">
            <strong>
              <Glasses size={15} /> 免鼠标头部交互指南
            </strong>
            <span>自然转头、点头即可浏览与控音</span>
            <button
              type="button"
              className="vp-circle-btn"
              aria-label="关闭手势指南"
              onClick={() => setGestureHelpOpen(false)}
            >
              <X size={13} />
            </button>
          </div>
          <div className="vp-gesture-grid">
            <div className="vp-gesture-item">
              <span className="vp-gesture-icon"><ArrowDown size={15} /></span>
              <div>
                <strong>轻轻点头</strong>
                <small>确认进入 / 切换下一站（终章翻开成长书）</small>
              </div>
            </div>
            <div className="vp-gesture-item">
              <span className="vp-gesture-icon"><ChevronLeft size={13} /><ChevronRight size={13} /></span>
              <div>
                <strong>左 / 右转头</strong>
                <small>带动 3D 教室视野，保持转头即切换上下站</small>
              </div>
            </div>
            <div className="vp-gesture-item">
              <span className="vp-gesture-icon"><ArrowUp size={15} /></span>
              <div>
                <strong>抬头看一眼</strong>
                <small>保持抬头约 0.8 秒，一键开启或静音语音导览</small>
              </div>
            </div>
            <div className="vp-gesture-item">
              <span className="vp-gesture-icon"><RotateCcw size={14} /></span>
              <div>
                <strong>轻轻摇头</strong>
                <small>暂停自动巡游 / 语音，或展开与收起问答</small>
              </div>
            </div>
          </div>
          <div className="vp-gesture-guide-foot">
            <small>仅在本地浏览器实时识别，绝不上传任何画面。</small>
            {!camTrackOn && (
              <button type="button" className="vp-btn-primary" onClick={() => setCamTrackOn(true)}>
                <Camera size={14} /> 开启摄像头头动
              </button>
            )}
          </div>
        </div>
      )}

      {/* ==================== AUTHENTIC APPLE VISION PRO SPATIAL WINDOW RIG ==================== */}
      <div className="vp-stage-center">
        {!tour && !loadError && (
          <div className="vp-liquid-pill vp-loading-pill" role="status">
            <Sparkles size={16} className="vp-spin-soft" />
            <span>正在为你展开{resolvedChildName}的空间漫游…</span>
          </div>
        )}

        {loadError && !current && (
          <div className="vp-liquid-pill vp-loading-pill" role="alert">
            <span>{loadError}</span>
          </div>
        )}

        {current && (
          <div
            className="vp-vision-rig"
            onPointerEnter={() => { panelHoveredRef.current = true; }}
            onPointerLeave={() => { panelHoveredRef.current = false; }}
          >
            {/* 1. ICONIC visionOS DETACHED LEFT VERTICAL TAB BAR */}
            <nav
              className="vp-side-rail vp-liquid-surface"
              aria-label="空间板块导航"
              onPointerEnter={() => { dockHoveredRef.current = true; }}
              onPointerLeave={() => { dockHoveredRef.current = false; }}
            >
              {stops.map((stop, idx) => {
                const Icon = stopIconFor(stop);
                const isActive = idx === step;
                return (
                  <button
                    key={stop.id}
                    type="button"
                    aria-current={isActive ? "step" : undefined}
                    className={`vp-rail-item${isActive ? " is-active" : idx < step ? " is-visited" : ""}`}
                    onClick={() => {
                      setAutoRoam(false);
                      jumpTo(idx, true);
                    }}
                    title={stop.title}
                  >
                    <span className="vp-rail-icon">
                      <Icon size={16} />
                    </span>
                    <span className="vp-rail-label">{stopShortChip(stop, idx)}</span>
                  </button>
                );
              })}
            </nav>

            {/* 2. ONE SERENE, UNIFIED APPLE LIQUID GLASS MAIN WINDOW (NO NESTED BOX CLUTTER!) */}
            <div className="vp-window-column">
              <article key={current.id} className="vp-main-glass vp-liquid-surface">
                {/* Left Column: Clean Full-Bleed Rounded Photo Canvas */}
                <div className={`vp-media-col${gazeZone === "left" ? " is-gaze-focus" : ""}`}>
                  <LiquidMediaPane stop={current} pageIndex={safeSubPage} />
                </div>

                {/* Right Column: Focused Zero-Scroll Paginated Apple Typography on Liquid Glass */}
                <div className={`vp-editorial-col${gazeZone === "right" ? " is-gaze-focus" : ""}`}>
                  <div className="vp-kicker-row">
                    <span className="vp-kicker-dot" />
                    <span className="vp-kicker-text">
                      第 {step + 1} 站 · {cleanActivityLabel(current.module_label) || locationLabel}
                    </span>
                    {currentPages.length > 1 && (
                      <span className="vp-page-count-pill">
                        {safeSubPage + 1}/{currentPages.length}
                      </span>
                    )}
                    <span className="vp-kicker-gaze">{activeDirectionText}</span>
                  </div>

                  {/* Fused Live Voice Narration Strip */}
                  {isAnyVoiceActive && (
                    <div className={`vp-voice-inline${isSpeakingNow ? " is-speaking" : ""}`} role="status">
                      <span className="vp-wave-bars" aria-hidden="true">
                        <i />
                        <i />
                        <i />
                        <i />
                      </span>
                      <span className="vp-voice-inline-text">
                        <strong>{voiceStatusText}</strong>
                        {(call.guide?.text || spokenLine) && ` · ${call.guide?.text || spokenLine}`}
                      </span>
                    </div>
                  )}

                  <div key={`${current.id}:${activePage.id}`} className="vp-page-stage">
                    {/* WELCOME PAGE */}
                    {activePage.id === "welcome" && (
                      <div className="vp-prose-flow">
                        <h2 className="vp-hero-title">{current.title}</h2>
                        <p className="vp-lead-copy">{storyCopy}</p>
                        {current.zone_summary && current.zone_summary.length > 0 && (
                          <div className="vp-soft-tags" aria-label="本次漫游区角">
                            {current.zone_summary.map((z) => (
                              <span key={z}>{z}</span>
                            ))}
                          </div>
                        )}
                        <p className="vp-subtle-tip">
                          开启右上角「开启头动」即可点头翻页、左右转头切换内容；也可点击下方开启同步语音漫游。
                        </p>
                        <div className="vp-cta-row">
                          {stops.length > 1 && (
                            <button
                              type="button"
                              className="vp-btn-primary"
                              onClick={() => {
                                if (!isAnyVoiceActive && !tour?.realtime_available) setVoiceGuideOn(true);
                                move(1);
                              }}
                            >
                              <Volume2 size={15} />
                              <span>开启语音空间漫游</span>
                              <ArrowRight size={14} />
                            </button>
                          )}
                          {openBook && (
                            <button type="button" className="vp-btn-soft" onClick={openBook}>
                              <BookOpen size={15} />
                              <span>直接翻阅成长书</span>
                            </button>
                          )}
                        </div>
                      </div>
                    )}

                    {/* OBSERVATION PAGE 1 — THE MOMENT */}
                    {activePage.id === "story" && (
                      <div className="vp-prose-flow">
                        <h2 className="vp-hero-title">{current.title}</h2>

                        {current.quote && (
                          <blockquote className="vp-editorial-quote">
                            <Quote size={15} />
                            <span>「{current.quote}」</span>
                          </blockquote>
                        )}

                        <p className="vp-focus-copy" aria-label="本站解说">
                          {storyCopy}
                        </p>
                      </div>
                    )}

                    {/* OBSERVATION PAGE 2 — TEACHER'S INSIGHT */}
                    {activePage.id === "insight" && (
                      <div className="vp-prose-flow">
                        <div className="vp-page-eyebrow">{current.title}</div>
                        <h2 className="vp-hero-title vp-subpage-title">
                          <Sparkles size={19} />
                          <span>老师的看见与成长突破</span>
                        </h2>

                        {current.recognize && <p className="vp-focus-copy">{current.recognize}</p>}

                        {distinctFacts.length > 0 && (
                          <ul className="vp-clean-clues">
                            {distinctFacts.map((fact, idx) => (
                              <li key={idx}>
                                <CheckCircle2 size={14} />
                                <span>{fact}</span>
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                    )}

                    {/* OBSERVATION PAGE 3 — HOME EXTENSION */}
                    {activePage.id === "extend" && (
                      <div className="vp-prose-flow">
                        <div className="vp-page-eyebrow">{current.title}</div>
                        <h2 className="vp-hero-title vp-subpage-title is-warm">
                          <Heart size={19} />
                          <span>今晚可以这样陪孩子延续</span>
                        </h2>

                        {(current.respond || current.question) && (
                          <p className="vp-focus-copy">{current.respond || current.question}</p>
                        )}

                        {current.observation_id && onOpenObservation && (
                          <div className="vp-cta-row">
                            <button
                              type="button"
                              className="vp-btn-soft"
                              onClick={() => {
                                stopLocalVoice();
                                onClose();
                                onOpenObservation(current.observation_id!);
                              }}
                            >
                              查看完整观察记录 <ArrowRight size={13} />
                            </button>
                          </div>
                        )}
                      </div>
                    )}

                    {/* ARCHIVE PAGE 1 — THEN & NOW OVERVIEW */}
                    {activePage.id === "archive_overview" && (
                      <div className="vp-prose-flow">
                        <h2 className="vp-hero-title">{current.title}</h2>
                        <p className="vp-lead-copy">{storyCopy}</p>

                        {current.then_now && (
                          <div className="vp-then-now-clean" aria-label="阶段成长对照">
                            <div className="vp-tn-col">
                              <small>那时候 · {current.then_now.then_date}</small>
                              <strong>{current.then_now.then_title}</strong>
                              <p>{current.then_now.then_text}</p>
                            </div>
                            <ArrowRight size={15} className="vp-tn-sep" />
                            <div className="vp-tn-col is-now">
                              <small>现在 · {current.then_now.now_date}</small>
                              <strong>{current.then_now.now_title}</strong>
                              <p>{current.then_now.now_text}</p>
                            </div>
                          </div>
                        )}

                        {currentPages.length === 1 && current.family_tips && current.family_tips.length > 0 && (
                          <div className="vp-editorial-section is-warm">
                            <div className="vp-sec-label">
                              <Heart size={13} /> 家庭延伸陪伴建议
                            </div>
                            <ul className="vp-clean-clues">
                              {current.family_tips.map((tip, idx) => (
                                <li key={idx}>
                                  <CheckCircle2 size={13} />
                                  <span>{tip}</span>
                                </li>
                              ))}
                            </ul>
                          </div>
                        )}

                        {currentPages.length === 1 && (
                          <div className="vp-cta-row">
                            {openBook && (
                              <button
                                type="button"
                                className="vp-btn-primary"
                                onClick={() => {
                                  stopLocalVoice();
                                  openBook();
                                }}
                              >
                                <BookOpen size={15} />
                                <span>翻开完整成长书</span>
                              </button>
                            )}
                            {(openPrintBook || openBook) && (
                              <button
                                type="button"
                                className="vp-btn-soft"
                                onClick={() => {
                                  stopLocalVoice();
                                  (openPrintBook || openBook)?.();
                                }}
                              >
                                <Printer size={15} />
                                <span>按板块逐页打印</span>
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    )}

                    {/* ARCHIVE PAGE 2 — FAMILY TIPS & GROWTH BOOK CTAs */}
                    {activePage.id === "archive_tips" && (
                      <div className="vp-prose-flow">
                        <div className="vp-page-eyebrow">{current.title}</div>
                        <h2 className="vp-hero-title vp-subpage-title is-warm">
                          <Heart size={19} />
                          <span>家庭延伸陪伴与成长书</span>
                        </h2>

                        {current.family_tips && current.family_tips.length > 0 && (
                          <ul className="vp-clean-clues is-spacious">
                            {current.family_tips.map((tip, idx) => (
                              <li key={idx}>
                                <CheckCircle2 size={15} />
                                <span>{tip}</span>
                              </li>
                            ))}
                          </ul>
                        )}

                        <div className="vp-cta-row">
                          {openBook && (
                            <button
                              type="button"
                              className="vp-btn-primary"
                              onClick={() => {
                                stopLocalVoice();
                                openBook();
                              }}
                            >
                              <BookOpen size={15} />
                              <span>翻开完整成长书</span>
                            </button>
                          )}
                          {(openPrintBook || openBook) && (
                            <button
                              type="button"
                              className="vp-btn-soft"
                              onClick={() => {
                                stopLocalVoice();
                                (openPrintBook || openBook)?.();
                              }}
                            >
                              <Printer size={15} />
                              <span>按板块逐页打印</span>
                            </button>
                          )}
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Clean VisionOS Sub-Page Segmented Switcher */}
                  {currentPages.length > 1 && (
                    <div
                      className="vp-page-bar"
                      role="tablist"
                      aria-label="本站分页切换"
                      onPointerEnter={() => { dockHoveredRef.current = true; }}
                      onPointerLeave={() => { dockHoveredRef.current = false; }}
                    >
                      {currentPages.map((p, idx) => (
                        <button
                          key={p.id}
                          type="button"
                          role="tab"
                          aria-selected={idx === safeSubPage}
                          className={`vp-page-chip${idx === safeSubPage ? " is-active" : idx < safeSubPage ? " is-done" : ""}`}
                          onClick={() => {
                            setAutoRoam(false);
                            jumpSubPage(idx);
                          }}
                        >
                          <span className="vp-page-num">0{idx + 1}</span>
                          <span>{p.label}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </article>

              {/* 3. FLOATING BOTTOM ORNAMENT (Z-ELEVATED IN FRONT OF WINDOW BOTTOM EDGE) */}
              <div
                className="vp-bottom-ornament vp-liquid-pill"
                role="toolbar"
                aria-label="语音导览与漫游控制"
                onPointerEnter={() => { dockHoveredRef.current = true; }}
                onPointerLeave={() => { dockHoveredRef.current = false; }}
              >
                <button
                  type="button"
                  className={`vp-orn-voice${isAnyVoiceActive ? " is-live" : ""}`}
                  onClick={handleVoicePrimaryClick}
                >
                  {tour?.realtime_available ? (
                    inCall ? <PhoneOff size={14} /> : <Mic size={14} />
                  ) : isAnyVoiceActive ? (
                    <Volume2 size={14} />
                  ) : (
                    <VolumeX size={14} />
                  )}
                  <span>
                    {tour?.realtime_available
                      ? inCall
                        ? "结束语音"
                        : "语音导览"
                      : isAnyVoiceActive
                        ? "语音讲解中"
                        : "语音导览"}
                  </span>
                </button>

                <span className="vp-orn-sep" aria-hidden="true" />

                <button
                  type="button"
                  className="vp-orn-btn"
                  aria-label={prevActionLabel}
                  disabled={!hasPrevPage}
                  onClick={() => {
                    setAutoRoam(false);
                    stepFlow(-1, true);
                  }}
                >
                  <ChevronLeft size={16} />
                  <span>{prevActionLabel}</span>
                </button>

                <button
                  type="button"
                  className="vp-orn-btn"
                  aria-label={nextActionLabel}
                  disabled={!hasNextPage || stops.length === 0}
                  onClick={() => {
                    setAutoRoam(false);
                    stepFlow(1, true);
                  }}
                >
                  <span>{nextActionLabel}</span>
                  <ChevronRight size={16} />
                </button>

                <span className="vp-orn-sep" aria-hidden="true" />

                <button
                  type="button"
                  className={`vp-orn-btn${autoRoam ? " is-active" : ""}`}
                  disabled={stops.length <= 1 || inCall}
                  onClick={() => setAutoRoam((v) => !v)}
                >
                  {autoRoam ? <Pause size={14} /> : <Play size={14} />}
                  <span>{autoRoam ? "暂停" : "巡游"}</span>
                </button>

                <button
                  type="button"
                  className={`vp-orn-btn${assistantOpen ? " is-active" : ""}`}
                  onClick={() => setAssistantOpen((v) => !v)}
                >
                  <MessageCircle size={14} />
                  <span>提问</span>
                </button>

                {openBook && (
                  <button
                    type="button"
                    className="vp-orn-btn is-accent"
                    onClick={() => {
                      stopLocalVoice();
                      openBook();
                    }}
                  >
                    <BookOpen size={14} />
                    <span>成长书</span>
                  </button>
                )}
              </div>

              {/* 4. SIGNATURE APPLE VISION PRO BOTTOM WINDOW CHROME (× CIRCLE + DRAG PILL) */}
              <div
                className="vp-window-chrome"
                onPointerEnter={() => { dockHoveredRef.current = true; }}
                onPointerLeave={() => { dockHoveredRef.current = false; }}
              >
                <button
                  type="button"
                  className="vp-chrome-close"
                  aria-label="退出家长漫游"
                  title={family ? "返回成长书" : "退出家长漫游"}
                  onClick={() => {
                    stopLocalVoice();
                    onClose();
                  }}
                >
                  <X size={13} />
                </button>
                <span className="vp-chrome-bar" aria-hidden="true" />
              </div>
            </div>
          </div>
        )}
      </div>

      {/* ==================== COLLAPSIBLE VOICE SETUP & AI Q&A LIQUID POPOVER ==================== */}
      {(assistantOpen || inCall) && (
        <div
          className="vp-assistant-drawer vp-liquid-surface"
          aria-label="AI 语音导览与提问"
          onPointerEnter={() => { dockHoveredRef.current = true; }}
          onPointerLeave={() => { dockHoveredRef.current = false; }}
        >
          <div className="vp-assistant-head">
            <strong>
              <MessageCircle size={14} /> AI 空间导览员 · 基于已确认观察作答
            </strong>
            {!inCall && (
              <button
                type="button"
                className="vp-circle-btn"
                aria-label="收起导览问答"
                onClick={() => setAssistantOpen(false)}
              >
                <X size={13} />
              </button>
            )}
          </div>

          {tour?.realtime_available ? (
            <div className="vp-voice-bar">
              {!inCall ? (
                <>
                  <label className="vp-mic-select">
                    <span>麦克风</span>
                    <select
                      value={call.microphoneId}
                      disabled={!call.microphones.length || call.detecting}
                      onChange={(event) => call.setChosenMicrophone(event.target.value)}
                    >
                      <option value="" disabled>
                        {call.detecting ? "正在检测…" : "请选择麦克风"}
                      </option>
                      {call.microphones.map((device) => (
                        <option key={device.deviceId} value={device.deviceId}>
                          {device.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <button
                    type="button"
                    className="vp-btn-soft"
                    disabled={call.detecting}
                    onClick={() => void call.refreshMicrophones()}
                  >
                    重新检测
                  </button>
                  <button
                    type="button"
                    className="vp-btn-primary"
                    disabled={!current || !call.microphoneId || call.detecting}
                    onClick={() => {
                      if (current) void call.start(`/api${route}/call`, current.id);
                    }}
                  >
                    <Mic size={14} /> 开始实时语音
                  </button>
                </>
              ) : (
                <>
                  <span className="vp-voice-status" role="status">
                    {voiceStatusText}
                  </span>
                  <button
                    type="button"
                    className="vp-btn-soft"
                    disabled={call.phase === "connecting"}
                    aria-pressed={call.muted}
                    onClick={call.toggleMute}
                  >
                    {call.muted ? <Mic size={14} /> : <MicOff size={14} />}
                    {call.muted ? "取消静音" : "静音"}
                  </button>
                  {(call.phase === "speaking" ||
                    (call.phase !== "connecting" && call.guide && call.guide.status !== "finished")) && (
                    <button type="button" className="vp-btn-soft" onClick={call.interrupt}>
                      打断
                    </button>
                  )}
                  {call.phase === "listening" && !call.guide && current && (
                    <button
                      type="button"
                      className="vp-btn-soft"
                      onClick={() => call.playStop(current.id)}
                    >
                      继续导览
                    </button>
                  )}
                  <button type="button" className="vp-btn-danger" onClick={call.hangUp}>
                    <PhoneOff size={14} /> 挂断
                  </button>
                </>
              )}
            </div>
          ) : (
            <div className="vp-voice-bar">
              <button
                type="button"
                className={voiceGuideOn ? "vp-btn-primary" : "vp-btn-soft"}
                onClick={() => setVoiceGuideOn((v) => !v)}
              >
                {voiceGuideOn ? <Volume2 size={14} /> : <VolumeX size={14} />}
                <span>{voiceGuideOn ? "语音导览播报中（点击静音）" : "开启同步语音导览"}</span>
              </button>
              <small className="vp-muted-caption">
                支持自动朗读每一站内容，也可以直接打字向 AI 导览员追问细节。
              </small>
            </div>
          )}

          {tour?.realtime_available && !inCall && call.deviceError && (
            <small className="vp-muted-caption" role="status">
              {call.deviceError}
            </small>
          )}
          {tour?.realtime_available && !inCall && (
            <small className="vp-muted-caption">
              点击开始后，所选麦克风音频会传给豆包实时语音服务，请由成人使用。
            </small>
          )}

          {(call.heard || call.reply || exchange) && (
            <div className="vp-captions" aria-label="对话字幕">
              {(call.heard || exchange?.question) && (
                <p className="vp-caption-q">问：{call.heard || exchange?.question}</p>
              )}
              {(call.reply || (!inCall && exchange?.reply)) && (
                <p className="vp-caption-a">答：{call.reply || (!inCall ? exchange?.reply : "")}</p>
              )}
            </div>
          )}

          {(loadError || call.error) && (
            <p role="alert" className="vp-error-note">
              {loadError || call.error}
            </p>
          )}

          <form className="vp-ask-form" onSubmit={(event) => void ask(event)}>
            <input
              aria-label="文字提问"
              placeholder="例如：最近孩子在建构区发现了什么？"
              value={question}
              onChange={(event) => setQuestion(event.target.value)}
              maxLength={450}
            />
            <button
              type="submit"
              className="vp-btn-primary"
              disabled={!tour || !question.trim() || asking}
            >
              {asking ? "查证中…" : "提问"}
            </button>
          </form>
        </div>
      )}
    </section>
  );
}
