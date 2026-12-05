import { useEffect, useRef, useState } from "react";
import * as T from "three";
import { ArrowDown, ArrowUp, Compass, Minus, Pin, Plus, Trees, Upload, X } from "lucide-react";
import { playgroundRoutes, samplePlaygroundRoute, type PlaygroundRouteId } from "./officePlayground";
import {
  buildOrienteeringRig,
  ORIENTEERING_STOPS,
  ORIENTEERING_STOP_MAP,
  orienteeringSlideY,
  OrienteeringSoundEngine,
  type OrienteeringStopId,
} from "./officeOrienteering";
import { OrienteeringHud, type OrienteeringLivePose, type OrienteeringRealMoment } from "./OrienteeringHud";
import {
  archiveViewPosition,
  buildOfficeWorld,
  CORE_FOUR_BUDDY_IDS,
  CORE_SKILL_NAMES,
  dioramaPose,
  entryPosition,
  feltViewPosition,
  leftFeltViewPosition,
  outdoorViewPosition,
  roundtableViewPosition,
  tvViewPosition,
  zoneCameraPoses,
  type GhostPinDraft,
  reviewStation,
  stations,
} from "./officeWorld3d";
import type { Handoff, OfficeRole } from "./officeData";
import {
  type LightingMood,
  type SceneSnapshot,
  type SpaceObject,
  type SpacePlace,
  spaceLabels,
} from "./officeData";
import {
  type ClassroomZoneId,
  clampZoneCoords,
  DEFAULT_ZONES,
  normalizeZoneRotation,
  type SpatialAnalytics,
  type SpatialLens,
  ZONE_LABEL_MAP,
  type ZoneLayoutItem,
} from "./spatialIntelligence";

export type CameraFocusTarget =
  | "felt"
  | "left-felt"
  | "archive"
  | "entry"
  | "diorama"
  | "roundtable"
  | "tv"
  | "outdoor"
  | `zone:${ClassroomZoneId}`;

export type VrHeadOffset = { yaw: number; pitch: number };
export type VrPoseSample = { dYaw: number; dPitch: number };

type Props = {
  classId?: string;
  roles: OfficeRole[];
  handoffs: Handoff[];
  reduced: boolean;
  blocked: boolean;
  connected: boolean;
  pending: number;
  lighting: LightingMood;
  lens?: SpatialLens;
  analytics?: SpatialAnalytics;
  zones?: ZoneLayoutItem[];
  layoutEditMode?: boolean;
  layoutTool: "move" | "rotate";
  selectedLayoutZone: ClassroomZoneId | null;
  onSelectLayoutZone: (id: ClassroomZoneId) => void;
  onZonesChange?: (zones: ZoneLayoutItem[]) => void;
  onCancelLayoutEdit?: () => void;
  focusTarget?: CameraFocusTarget | null;
  focusNonce?: number;
  roundtableParticipants?: string[];
  roundtableSpeaker?: string | null;
  placingPin?: GhostPinDraft | null;
  placingWall?: "right" | "left";
  onPlacingWallChange?: (wall: "right" | "left") => void;
  onPlacingScaleChange?: (scale: number) => void;
  onPlacePinAt?: (x: number, y: number, wall: "right" | "left", scale: number) => void;
  onCancelPlacing?: () => void;
  onViewChange?: (view: "diorama" | "first" | "overview" | "roam") => void;
  onSelect: (id: string) => void;
  snapshot: SceneSnapshot;
  onSpaceSelect: (object: SpaceObject) => void;
  onDropFiles?: (files: File[]) => void;
  vrTour?: boolean;
  vrHeadOffsetRef?: React.MutableRefObject<VrHeadOffset>;
  onVrPose?: (pose: VrPoseSample) => void;
  orienteeringActive?: boolean;
  orienteeringChildName?: string;
  orienteeringRealMoment?: OrienteeringRealMoment | null;
  onOrienteeringChange?: (active: boolean) => void;
};

type View = "diorama" | "first" | "overview" | "roam";
const stateLabel: Record<string, string> = { working: "处理中", queued: "排队", error: "待重试" };
const BUDDY_THOUGHTS: Record<string, string[]> = {
  coordinator: ["方桌齐齐整整，随时可以一起教研~", "看看今天有没有小朋友还没被看见", "大家都在认真观察孩子们呢"],
  media: ["这段探索画面好清晰，留下来！", "照片或视频拖进教室我就能整理", "刚刚的彩色透明片好有意思"],
  notice: ["先把孩子原话一字不差记下来", "多看细节，不急着贴标签", "刚才那个小动作藏着真思考"],
  recognize: ["哇，这正好呼应成长罗盘的探究线索", "孩子正在尝试对比不同的摆法呢", "每一次试错都是悄悄发芽"],
  respond: ["想个今晚睡前亲子聊的小问题吧", "明天区角可以多投一点透明材料", "温柔接住好奇心最重要"],
  assemble: ["把照片和童言排成绘本成长书~", "成长册翻起来一定很温暖", "证据编号和排版都理顺啦"],
  daily: ["记一下今天午睡和饮水情况吧", "家园日志草稿已经准备好啦", "小伢儿今天胃口不错呢"],
  research: ["把近期的区角热度串成一条线", "美工区和建构区最近好热闹！", "可以围绕兴趣延伸下周主题"],
};
const movementKeys = new Set(["w", "a", "s", "d", "arrowup", "arrowdown", "arrowleft", "arrowright", "q", "r"]);
const interactive = "input,textarea,select,button,[contenteditable=true]";
const spacePlaces = Object.keys(spaceLabels) as SpacePlace[];
const isPlace = (id: string): id is SpacePlace => Object.hasOwn(spaceLabels, id);
const stationName = (id: string, rolesList: OfficeRole[] = []) =>
  id === "review" ? "方桌审核台" : isPlace(id) ? spaceLabels[id] : rolesList.find((r) => r.id === id)?.name || stations[id]?.name || id;
const eyeHeight = 1.58;

type PlaygroundCommand = PlaygroundRouteId | "forward" | "backward" | "exit";
type PlaygroundHud = { outdoor: boolean; ready: boolean; status: string; active: boolean };
const emptyPlaygroundHud: PlaygroundHud = { outdoor: false, ready: false, status: "", active: false };

type OriCommand =
  | { type: "start" }
  | { type: "exit" }
  | { type: "goto"; stopId: OrienteeringStopId; forceAdult?: boolean }
  | { type: "height"; mode: "child" | "adult" }
  | { type: "look"; yaw?: number; pitch?: number }
  | { type: "punch"; stopId: OrienteeringStopId }
  | { type: "ball" }
  | { type: "slide" }
  | { type: "stars" };

function easeInOutCubic(t: number) {
  return t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;
}

export default function OfficeScene3D(props: Props) {
  // Default opening: settled 2.5D architectural storybook diorama (zero sudden auto-fly into WASD)
  const [view, setView] = useState<View>("diorama");
  const [introActive, setIntroActive] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const [nearby, setNearby] = useState("");
  const [dragOver, setDragOver] = useState(false);
  const [thoughtTick, setThoughtTick] = useState(0);
  const [playgroundHud, setPlaygroundHud] = useState<PlaygroundHud>(emptyPlaygroundHud);
  const playRequest = useRef<PlaygroundCommand | null>(null);

  // 4D Sensory Orienteering state (supports both standalone button & Parent Tour external control)
  const [localOriActive, setLocalOriActive] = useState(false);
  const oriActive = props.orienteeringActive ?? localOriActive;
  const [oriStop, setOriStop] = useState<OrienteeringStopId>("indoor_gate");
  const [oriVisited, setOriVisited] = useState<OrienteeringStopId[]>([]);
  const [oriHeightMode, setOriHeightMode] = useState<"child" | "adult">("child");
  const [oriMuted, setOriMuted] = useState(false);
  const [oriBallCount, setOriBallCount] = useState(0);
  const [oriSliding, setOriSliding] = useState(false);
  const [oriJournalOpen, setOriJournalOpen] = useState(false);
  const [oriStarLit, setOriStarLit] = useState(false);
  const [oriPose, setOriPose] = useState<OrienteeringLivePose>({ x: -3.22, y: 0.88, z: 4.72, yaw: Math.PI - 0.56, pitch: -0.1 });
  const [oriTrail, setOriTrail] = useState<[number, number][]>([]);
  const oriQueue = useRef<OriCommand[]>([]);
  const oriSoundRef = useRef<OrienteeringSoundEngine | null>(null);
  const oriActivePrev = useRef(false);

  const viewport = useRef<HTMLDivElement>(null);
  const mount = useRef<HTMLDivElement>(null);
  const fit = useRef<HTMLDivElement>(null);
  const viewpoint = useRef<CameraFocusTarget | null>(null);
  const labels = useRef<Record<string, HTMLButtonElement | null>>({});
  const thoughtEls = useRef<Record<string, HTMLDivElement | null>>({});
  const zoneLabels = useRef<Record<string, HTMLDivElement | null>>({});
  const latest = useRef({ ...props, view, introActive, thoughtTick, oriActive, oriStop, oriVisited, oriHeightMode });
  const { roles, blocked, connected, pending, lighting, onSelect } = props;

  useEffect(() => {
    latest.current = { ...props, view, introActive, thoughtTick, oriActive, oriStop, oriVisited, oriHeightMode };
  }, [props, view, introActive, thoughtTick, oriActive, oriStop, oriVisited, oriHeightMode]);

  // Sync external or local orienteering start/exit cleanly into the 3D scene loop
  useEffect(() => {
    if (oriActive && !oriActivePrev.current) {
      setIntroActive(false);
      setView("first");
      setNearby("");
      setOriStop("indoor_gate");
      setOriVisited([]);
      setOriHeightMode("child");
      setOriBallCount(0);
      setOriSliding(false);
      setOriJournalOpen(false);
      setOriStarLit(false);
      setOriTrail([[-3.22, 4.72]]);
      oriQueue.current.push({ type: "start" });
      viewport.current?.focus({ preventScroll: true });
    } else if (!oriActive && oriActivePrev.current) {
      setOriJournalOpen(false);
      setOriSliding(false);
      oriQueue.current.push({ type: "exit" });
    }
    oriActivePrev.current = oriActive;
  }, [oriActive]);

  // Gently rotate which 2 buddies show a live thought bubble every 6.5s so the classroom feels alive without clutter
  useEffect(() => {
    if (props.reduced) return;
    const timer = window.setInterval(() => setThoughtTick((t) => t + 1), 6500);
    return () => window.clearInterval(timer);
  }, [props.reduced]);

  useEffect(() => {
    props.onViewChange?.(view);
  }, [view]);

  // Automatically lift into Diorama cutaway when teacher enters Layout Edit mode
  useEffect(() => {
    if (props.layoutEditMode) {
      setIntroActive(false);
      viewpoint.current = "diorama";
      setView("diorama");
      setNearby("");
    }
  }, [props.layoutEditMode]);

  // Respond to external camera focus requests from the top spatial bar (e.g. clicking 毛毡主题墙 / 微缩沙盘)
  useEffect(() => {
    if (!props.focusTarget) return;
    setIntroActive(false);
    if (props.focusTarget === "diorama") {
      viewpoint.current = "diorama";
      setView("diorama");
      setNearby("");
    } else {
      viewpoint.current = props.focusTarget;
      setView("first");
      setNearby("");
    }
  }, [props.focusTarget, props.focusNonce]);

  function selectNearby(id: string, context: Props = props) {
    if (isPlace(id)) context.onSpaceSelect({ kind: "place", id });
    else context.onSelect(id);
  }

  useEffect(() => {
    const room = mount.current;
    const outer = viewport.current;
    const inner = fit.current;
    if (unavailable || !room || !outer || !inner) return;

    let webgl: T.WebGLRenderer | undefined;
    let world: ReturnType<typeof buildOfficeWorld> | undefined;
    try {
      webgl = new T.WebGLRenderer({ antialias: true, alpha: true, powerPreference: "default" });
      // Cap DPR at 1.25x on Retina screens: stays crisp while cutting fragment shading pixels by ~31%
      webgl.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.25));
      webgl.outputColorSpace = T.SRGBColorSpace;
      webgl.toneMapping = T.ACESFilmicToneMapping;
      webgl.toneMappingExposure = 1.08;
      webgl.shadowMap.enabled = true;
      webgl.shadowMap.type = T.PCFShadowMap;
      // On-demand shadow baking: avoids re-rendering 500k+ triangles into the shadow map 60x/sec when idle!
      webgl.shadowMap.autoUpdate = false;
      webgl.shadowMap.needsUpdate = true;
      webgl.domElement.setAttribute("aria-hidden", "true");
      room.appendChild(webgl.domElement);
      world = buildOfficeWorld(webgl);
      world.setLighting(latest.current.lighting);
      if (latest.current.zones) world.applyZoneLayout(latest.current.zones, true);
      if (latest.current.analytics) {
        world.setLens(latest.current.lens || "none", latest.current.analytics, latest.current.zones || DEFAULT_ZONES);
      }
      world.setLayoutEditMode(Boolean(latest.current.layoutEditMode), latest.current.selectedLayoutZone);
    } catch {
      world?.dispose();
      webgl?.dispose();
      room.replaceChildren();
      setUnavailable(true);
      return;
    }

    const renderer = webgl;
    const {
      camera: overview,
      scene,
      ceiling,
      cutawayWalls,
      cutawayDetails,
      outside,
      records,
      actors,
      syncAgents,
      zoneGroups,
      packet,
      animate,
      route,
      moveFree,
      playground,
      target,
      dataTargets,
      anchors,
      feltWallMesh,
      leftFeltWallMesh,
      feltWallToNormalized,
      setGhostPin,
      applyZoneLayout,
      setLens,
      setLayoutEditMode,
      pickZoneGroup,
      updateData,
      animateData,
      setLighting,
      setHoveredArchive,
      triggerWalkRing,
      getRoundtableSeat,
      setRoundtableState,
      consumeShadowDirty,
    } = world;

    const loadPlaygroundTimer = window.setTimeout(playground.loadModels, 1050);
    const eye = new T.PerspectiveCamera(52, 16 / 9, 0.05, 65);
    const dioramaStartPos = new T.Vector3(dioramaPose.position.x, dioramaPose.position.y, dioramaPose.position.z);
    const dioramaLookAt = new T.Vector3(dioramaPose.target.x, dioramaPose.target.y, dioramaPose.target.z);
    const entryPosVec = new T.Vector3(entryPosition.x, eyeHeight, entryPosition.z);

    let yaw = entryPosition.yaw;
    let pitch = -0.02;
    let vrAnchorYaw = entryPosition.yaw;
    let vrAnchorPitch = -0.02;
    let vrSmoothYaw = 0;
    let vrSmoothPitch = 0;
    let wasVrTour = false;
    const lookDirection = new T.Vector3();
    const lookPoint = new T.Vector3();

    const faceCamera = (yawOffset = 0, pitchOffset = 0) => {
      const y = yaw + yawOffset;
      const p = T.MathUtils.clamp(pitch + pitchOffset, -0.58, 0.58);
      lookDirection.set(
        Math.sin(y) * Math.cos(p),
        Math.sin(p),
        -Math.cos(y) * Math.cos(p),
      );
      eye.lookAt(lookPoint.copy(eye.position).add(lookDirection));
      eye.updateMatrixWorld();
    };

    if (latest.current.view === "diorama") {
      eye.position.copy(dioramaStartPos);
      eye.lookAt(dioramaLookAt);
      eye.updateMatrixWorld();
      ceiling.visible = false;
      cutawayWalls.visible = false;
      cutawayDetails.visible = true;
      outside.visible = false;
    } else {
      eye.position.copy(entryPosVec);
      faceCamera();
    }

    let stageWidth = 0;
    let stageHeight = 0;
    const size = () => {
      if (!outer.clientWidth || !outer.clientHeight) return;
      const isOrthoOverview = latest.current.view === "overview" || latest.current.view === "roam";
      const width = !isOrthoOverview ? outer.clientWidth : Math.min(outer.clientWidth, (outer.clientHeight * 16) / 9);
      const height = !isOrthoOverview ? outer.clientHeight : (width * 9) / 16;
      // Avoid redundant WebGL framebuffer reallocations when switching diorama <-> first (prevents mid-swoop hitch!)
      if (width === stageWidth && height === stageHeight) return;
      stageWidth = width;
      stageHeight = height;
      inner.style.width = width + "px";
      inner.style.height = height + "px";
      eye.aspect = width / height;
      eye.updateProjectionMatrix();
      renderer.setSize(width, height, false);
    };
    const resize = new ResizeObserver(size);
    resize.observe(outer);
    size();

    // Pre-compile shaders & upload textures for ceiling, cutawayWalls, and outside garden upfront
    // so transitioning Diorama -> First-Person never stalls mid-flight!
    const prevVis = [ceiling.visible, cutawayWalls.visible, cutawayDetails.visible, outside.visible];
    ceiling.visible = true;
    cutawayWalls.visible = true;
    cutawayDetails.visible = true;
    outside.visible = true;
    renderer.compile(scene, eye);
    [ceiling.visible, cutawayWalls.visible, cutawayDetails.visible, outside.visible] = prevVis;

    // Settled 2.5D storybook diorama opening (first-person walk-in is always on-demand, never forced)
    const mountedAt = performance.now();
    const holdMs = 950;
    const flyMs = 1480;
    let introCancelled = true;
    let flyTransition:
      | {
          fromPos: T.Vector3;
          toPos: T.Vector3;
          fromLook: T.Vector3;
          toLook: T.Vector3;
          started: number;
          duration: number;
          targetView: "first" | "diorama";
          targetYaw?: number;
          targetPitch?: number;
        }
      | null = null;

    function cancelIntro() {
      if (!introCancelled) {
        introCancelled = true;
        setIntroActive(false);
      }
    }

    const pressed = new Set<string>();
    const modalOpen = () => latest.current.blocked || !!document.querySelector('[role="dialog"][aria-modal="true"]');
    let closeTo = "";
    let walkPath: T.Vector3[] = [];
    let cameraGlide: { x: number; z: number; yaw: number; pitch: number } | null = null;
    let playApproach: PlaygroundRouteId | null = null;
    let playRide: { id: PlaygroundRouteId; distance: number; goal: number | null } | null = null;
    let lastPlayHud = emptyPlaygroundHud;
    let playMessage = "";

    // 4D Sensory Orienteering rig (Tripo3D flags, punch stations, animated finger-card, rolling ball, puddles)
    const oriAbort = new AbortController();
    const oriRig = buildOrienteeringRig(scene, oriAbort.signal);
    const oriSound = new OrienteeringSoundEngine();
    oriSound.muted = oriMuted;
    oriSoundRef.current = oriSound;
    let oriGlide: { x: number; y: number; z: number; yaw: number; pitch: number } | null = null;
    let oriSlideAnim: { elapsed: number; duration: number } | null = null;
    let oriFloorY = 0;
    let oriLastPoseSync = 0;
    let oriAutoTriggeredStop = "";

    function syncPlaygroundHud() {
      const outdoor = latest.current.view === "first" && eye.position.z > 7.30;
      const active = Boolean(playRide);
      const ready = playground.isReady();
      const status = playRide ? samplePlaygroundRoute(playRide.id, playRide.distance).label : playApproach ? "走向入口" : playMessage;
      if (outdoor !== lastPlayHud.outdoor || active !== lastPlayHud.active || ready !== lastPlayHud.ready || status !== lastPlayHud.status) {
        lastPlayHud = { outdoor, ready, status, active };
        setPlaygroundHud(lastPlayHud);
      }
    }

    function startPlaygroundRoute(id: PlaygroundRouteId) {
      const start = samplePlaygroundRoute(id, 0);
      playMessage = "";
      const path = route(eye.position, start);
      if (!path.length) {
        playMessage = "请先走到户外平台";
        return;
      }
      pressed.clear();
      cameraGlide = null;
      playApproach = id;
      walkPath = path;
    }

    function updatePlaygroundRoute(delta: number, direction: number, mayWalk: boolean) {
      if (!playRide) return false;
      const ride = playRide;
      const sample = samplePlaygroundRoute(ride.id, ride.distance);
      const length = playgroundRoutes[ride.id].length;
      if (direction) ride.goal = null;
      const target = ride.goal === null ? ride.distance + direction * sample.pace * delta :
        T.MathUtils.lerp(ride.distance, ride.goal, Math.min(1, sample.pace * delta / Math.max(0.0001, Math.abs(ride.goal - ride.distance))));
      const next = mayWalk ? T.MathUtils.clamp(target, 0, length) : ride.distance;
      const nextPose = samplePlaygroundRoute(ride.id, next);
      eye.position.set(nextPose.x, nextPose.floor + nextPose.eye, nextPose.z);
      if (next !== ride.distance && !pointer?.dragged) {
        const dyaw = Math.atan2(Math.sin(nextPose.yaw - yaw), Math.cos(nextPose.yaw - yaw));
        yaw += dyaw * Math.min(1, delta * 5.2);
        pitch += (nextPose.pitch - pitch) * Math.min(1, delta * 4.5);
      }
      if ((next === length || next === 0) && next !== ride.distance) {
        playRide = null;
        pressed.clear();
        playMessage = "回到草地";
        if (next === length && ride.id === "course") {
          cameraGlide = { x: nextPose.x, z: nextPose.z, yaw: Math.PI / 2 + 0.38, pitch: -0.075 };
        } else if (next === length && ride.id === "tower") {
          cameraGlide = { x: nextPose.x, z: nextPose.z, yaw: Math.PI + 0.22, pitch: -0.05 };
        }
      } else {
        ride.distance = next;
        if (ride.goal === next) ride.goal = null;
      }
      return true;
    }


    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      if (event.key === "Escape" && latest.current.placingPin) {
        event.preventDefault();
        event.stopImmediatePropagation();
        latest.current.onCancelPlacing?.();
        return;
      }
      if (event.key === "Escape" && latest.current.layoutEditMode) {
        event.preventDefault();
        event.stopImmediatePropagation();
        endPointer(false);
        latest.current.onCancelLayoutEdit?.();
        return;
      }
      if (latest.current.view === "overview" || modalOpen() || (event.target instanceof Element && event.target.closest(interactive))) return;
      const key = event.key.toLowerCase();
      if (movementKeys.has(key)) {
        event.preventDefault();
        if (event.repeat && !pressed.has(key)) return;
        cancelIntro();
        flyTransition = null;
        walkPath = [];
        playApproach = null;
        playMessage = "";
        pressed.add(key);
      }
      if (key === "e" && closeTo && !playRide && !event.repeat) {
        event.preventDefault();
        pressed.clear();
        selectNearby(closeTo, latest.current);
      }
      if (key === "escape" && latest.current.view === "first") {
        event.preventDefault();
        event.stopImmediatePropagation();
        pressed.clear();
        walkPath = [];
        cancelIntro();
        setView("diorama");
      }
    };
    const onKeyUp = (event: KeyboardEvent) => pressed.delete(event.key.toLowerCase());
    const blur = () => {
      pressed.clear();
      endPointer();
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", blur);
    document.addEventListener("visibilitychange", blur);

    const raycaster = new T.Raycaster();
    const mouse = new T.Vector2();
    const floorPlane = new T.Plane(new T.Vector3(0, 1, 0), 0);
    const floorHit = new T.Vector3();
    const pickables = new Map<T.Object3D, string>();
    const rebuildPickables = () => {
      pickables.clear();
      records.forEach((group, id) => pickables.set(group, id === "guidance" ? "recognize" : id));
      actors.forEach((actor, id) => {
        if (actor.body.visible) pickables.set(actor.body, id);
      });
    };
    syncAgents(latest.current.roles);
    rebuildPickables();

    function visibleMesh(node: T.Object3D) {
      if (!(node instanceof T.Mesh)) return false;
      if (node.userData?.hitProxy) {
        for (let item: T.Object3D | null = node; item; item = item.parent) if (!item.visible) return false;
        return true;
      }
      if (Array.isArray(node.material) || node.material.transparent) return false;
      for (let item: T.Object3D | null = node; item; item = item.parent) if (!item.visible) return false;
      return true;
    }

    function solidBlockerMesh(node: T.Object3D) {
      if (!(node instanceof T.Mesh) || node.userData?.hitProxy) return false;
      if (Array.isArray(node.material) || node.material.transparent) return false;
      for (let item: T.Object3D | null = node; item; item = item.parent) if (!item.visible) return false;
      return true;
    }

    const activeCamera = () =>
      latest.current.view === "overview" || latest.current.view === "roam" ? overview : eye;

    const pointed = (event: PointerEvent) => {
      const rect = room.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      mouse.set(((event.clientX - rect.left) / rect.width) * 2 - 1, 1 - ((event.clientY - rect.top) / rect.height) * 2);
      const cam = activeCamera();
      const first = latest.current.view === "first";
      raycaster.setFromCamera(mouse, cam);
      raycaster.far = first ? 18 : 100;
      const possible = raycaster
        .intersectObjects([...dataTargets.keys(), ...pickables.keys()], true)
        .find(({ object }) => visibleMesh(object));
      if (!possible) return;
      const blocker = raycaster.intersectObject(scene, true).find(({ object }) => solidBlockerMesh(object));
      if (blocker && blocker.distance < possible.distance - 0.05) return;
      for (let node: T.Object3D | null = possible.object; node; node = node.parent) {
        const object = dataTargets.get(node);
        if (object) return { object };
        const id = pickables.get(node);
        if (id && (!first || possible.distance <= 11.5)) return { id };
      }
    };

    let lastGhostSpot: { wall: "right" | "left"; x: number; y: number } = { wall: "right", x: 0.5, y: 0.48 };
    const hitFeltWall = (event: PointerEvent) => {
      const rect = room.getBoundingClientRect();
      if (!rect.width || !rect.height) return null;
      mouse.set(((event.clientX - rect.left) / rect.width) * 2 - 1, 1 - ((event.clientY - rect.top) / rect.height) * 2);
      raycaster.setFromCamera(mouse, activeCamera());
      raycaster.far = 28;
      const targetsToTest = [feltWallMesh, leftFeltWallMesh].filter((mesh) => visibleMesh(mesh));
      if (!targetsToTest.length) return null;
      const hit = raycaster.intersectObjects(targetsToTest, false)[0];
      if (!hit) return null;
      const wall: "right" | "left" = hit.object === leftFeltWallMesh ? "left" : "right";
      return feltWallToNormalized(hit.point, wall);
    };

    const hitZoneAtPointer = (event: PointerEvent): ClassroomZoneId | null => {
      const rect = room.getBoundingClientRect();
      if (!rect.width || !rect.height) return null;
      mouse.set(((event.clientX - rect.left) / rect.width) * 2 - 1, 1 - ((event.clientY - rect.top) / rect.height) * 2);
      raycaster.setFromCamera(mouse, activeCamera());
      raycaster.far = 100;
      const hits = raycaster.intersectObjects([...zoneGroups.values()], true);
      for (const h of hits) {
        if (h.object.userData.ignoreLayoutPick) continue;
        const zid = pickZoneGroup(h.object);
        if (!zid) continue;
        let node: T.Object3D | null = h.object;
        while (node?.visible && node !== zoneGroups.get(zid)) node = node.parent;
        if (node === zoneGroups.get(zid) && node?.visible) return zid;
      }
      return null;
    };

    const projectPointerToFloor = (event: PointerEvent): T.Vector3 | null => {
      const rect = room.getBoundingClientRect();
      if (!rect.width || !rect.height) return null;
      mouse.set(((event.clientX - rect.left) / rect.width) * 2 - 1, 1 - ((event.clientY - rect.top) / rect.height) * 2);
      raycaster.setFromCamera(mouse, activeCamera());
      return raycaster.ray.intersectPlane(floorPlane, floorHit) ? floorHit : null;
    };

    const openPointedTarget = (event: PointerEvent) => {
      if (latest.current.layoutEditMode) return;
      if (latest.current.placingPin) {
        const spot = hitFeltWall(event);
        if (!spot) return;
        const scale = Number(T.MathUtils.clamp(latest.current.placingPin.scale ?? 1.0, 0.55, 1.85).toFixed(2));
        latest.current.onPlacePinAt?.(spot.x, spot.y, spot.wall, scale);
        return;
      }
      if (playRide || playApproach) return;
      const pick = pointed(event);
      if (pick?.object) {
        if (pick.object.kind === "place" && pick.object.id === "felt" && latest.current.view === "first") {
          const targetPose = pick.object.wall === "left" ? leftFeltViewPosition : feltViewPosition;
          cameraGlide = { x: targetPose.x, z: targetPose.z, yaw: targetPose.yaw, pitch: targetPose.pitch };
        }
        latest.current.onSpaceSelect(pick.object);
        return;
      }
      if (pick?.id) {
        latest.current.onSelect(pick.id);
        return;
      }
      // Tap-to-walk on empty floor in first-person view!
      if (latest.current.view === "first" && !flyTransition) {
        const rect = room.getBoundingClientRect();
        if (!rect.width || !rect.height) return;
        mouse.set(((event.clientX - rect.left) / rect.width) * 2 - 1, 1 - ((event.clientY - rect.top) / rect.height) * 2);
        raycaster.setFromCamera(mouse, eye);
        if (raycaster.ray.intersectPlane(floorPlane, floorHit)) {
          const dist = Math.hypot(floorHit.x - eye.position.x, floorHit.z - eye.position.z);
          if (dist > 0.35 && dist < 13.5 && moveFree(floorHit.x, floorHit.z, 0.25)) {
            cameraGlide = null;
            triggerWalkRing(floorHit.x, floorHit.z, performance.now());
            const computed = route({ x: eye.position.x, z: eye.position.z }, { x: floorHit.x, z: floorHit.z });
            walkPath = computed.length ? computed : [new T.Vector3(floorHit.x, 0, floorHit.z)];
          }
        }
      } else if (latest.current.view === "diorama") {
        // Clicking anywhere on the diorama glides smoothly inside!
        cancelIntro();
        viewpoint.current = "entry";
        setView("first");
      }
    };

    let pointer: { id: number; x: number; y: number; dx: number; dy: number; dragged: boolean } | undefined;
    let draggingZone:
      | {
          id: ClassroomZoneId;
          classId?: string;
          pointerId: number;
          offsetX: number;
          offsetZ: number;
          origin: ZoneLayoutItem;
          startX: number;
          startY: number;
          startAngle: number;
          nearCenter: boolean;
          tool: Props["layoutTool"];
          zones: ZoneLayoutItem[];
          moved: boolean;
        }
      | undefined;
    let lastHoverCheck = 0;
    let hoveredSignId = "";
    function endPointer(commitZoneDrag = false) {
      const id = pointer?.id ?? draggingZone?.pointerId;
      pointer = undefined;
      if (draggingZone) {
        const finished = draggingZone;
        draggingZone = undefined;
        setLayoutEditMode(Boolean(latest.current.layoutEditMode), latest.current.selectedLayoutZone);
        const validCommit =
          commitZoneDrag &&
          finished.moved &&
          Boolean(latest.current.layoutEditMode) &&
          finished.classId === latest.current.classId;
        if (validCommit) {
          applyZoneLayout(finished.zones, true);
          latest.current.onZonesChange?.(finished.zones);
        } else if (latest.current.zones) {
          applyZoneLayout(latest.current.zones, true);
        }
      }
      room?.removeAttribute("data-dragging");
      if (id !== undefined && room?.hasPointerCapture(id)) room.releasePointerCapture(id);
    }

    const pointerDown = (event: PointerEvent) => {
      if (event.button !== 0 || !event.isPrimary || modalOpen()) return;
      cancelIntro();
      outer.focus({ preventScroll: true });
      if (latest.current.layoutEditMode) {
        const zid = hitZoneAtPointer(event);
        if (zid) {
          event.preventDefault();
          latest.current.onSelectLayoutZone(zid);
          const baseZones = latest.current.zones || DEFAULT_ZONES;
          const cur = baseZones.find((z) => z.id === zid);
          const hit = projectPointerToFloor(event);
          if (cur && hit) {
            const dx = hit.x - cur.x;
            const dz = hit.z - cur.z;
            draggingZone = {
              id: zid,
              classId: latest.current.classId,
              pointerId: event.pointerId,
              offsetX: -dx,
              offsetZ: -dz,
              origin: cur,
              startX: event.clientX,
              startY: event.clientY,
              startAngle: Math.atan2(dx, dz),
              nearCenter: Math.hypot(dx, dz) < 0.28,
              tool: latest.current.layoutTool,
              zones: baseZones,
              moved: false,
            };
            setLayoutEditMode(true, zid);
            room.setAttribute("data-dragging", "");
            room.setPointerCapture(event.pointerId);
            return;
          }
        }
        return;
      }
      if (latest.current.view === "first") event.preventDefault();
      pointer = { id: event.pointerId, x: event.clientX, y: event.clientY, dx: 0, dy: 0, dragged: false };
      room.setPointerCapture(event.pointerId);
    };

    const pointerMove = (event: PointerEvent) => {
      if (draggingZone?.pointerId === event.pointerId) {
        if (modalOpen() || !latest.current.layoutEditMode || draggingZone.classId !== latest.current.classId) {
          endPointer(false);
          return;
        }
        const drag = draggingZone;
        const screenX = event.clientX - drag.startX;
        if (!drag.moved && Math.hypot(screenX, event.clientY - drag.startY) < 4) return;
        const hit = projectPointerToFloor(event);
        if (!hit) return;
        let transform: Partial<ZoneLayoutItem>;
        if (drag.tool === "move") {
          transform = clampZoneCoords(hit.x + drag.offsetX, hit.z + drag.offsetZ);
        } else {
          const dx = hit.x - drag.origin.x;
          const dz = hit.z - drag.origin.z;
          if (!drag.nearCenter && Math.hypot(dx, dz) < 0.2) return;
          const delta = drag.nearCenter
            ? screenX * 0.85
            : T.MathUtils.radToDeg(Math.atan2(dx, dz) - drag.startAngle);
          transform = { rotation: normalizeZoneRotation(drag.origin.rotation + delta) };
        }
        drag.zones = drag.zones.map((z) => z.id === drag.id ? { ...z, ...transform } : z);
        drag.moved = true;
        applyZoneLayout(drag.zones, false);
        return;
      }
      if (pointer?.id === event.pointerId) {
        if (modalOpen()) {
          endPointer(false);
          return;
        }
        const dx = event.clientX - pointer.x;
        const dy = event.clientY - pointer.y;
        pointer.x = event.clientX;
        pointer.y = event.clientY;
        pointer.dx += dx;
        pointer.dy += dy;
        if (!pointer.dragged && Math.hypot(pointer.dx, pointer.dy) < 5) return;
        pointer.dragged = true;
        flyTransition = null;
        walkPath = [];
        cameraGlide = null;
        if (latest.current.view !== "first") return;
        room.setAttribute("data-dragging", "");
        yaw += pointer.dx * 0.0042;
        pitch = T.MathUtils.clamp(pitch - pointer.dy * 0.0038, -0.78, 0.78);
        pointer.dx = 0;
        pointer.dy = 0;
        return;
      }
      // Live cursor-follow placement mode on BOTH right & left 3D wool-felt walls!
      if (latest.current.placingPin) {
        const spot = hitFeltWall(event);
        if (spot) {
          if (lastGhostSpot.wall !== spot.wall) {
            latest.current.onPlacingWallChange?.(spot.wall);
          }
          lastGhostSpot = spot;
          setGhostPin(latest.current.placingPin, spot.x, spot.y, spot.wall);
          room.setAttribute("data-placing", "");
        } else {
          setGhostPin(null);
          room.removeAttribute("data-placing");
        }
        return;
      }
      room.removeAttribute("data-placing");
      // Subtle throttled hover inspection for movable zones, archive boxes & clickable targets
      const now = performance.now();
      if (modalOpen() || flyTransition || cameraGlide || walkPath.length > 0 || pressed.size > 0 || now - lastHoverCheck < 140) return;
      lastHoverCheck = now;
      if (latest.current.layoutEditMode) {
        const hoveredZone = hitZoneAtPointer(event);
        if (hoveredZone) room.setAttribute("data-pointed", "");
        else room.removeAttribute("data-pointed");
        return;
      }
      const hit = pointed(event);
      if (hit?.object?.kind === "child-archive" || hit?.object?.kind === "teacher-archive") {
        setHoveredArchive(hit.object.kind === "teacher-archive" ? `teacher:${hit.object.id}` : hit.object.id);
        hoveredSignId = "archives";
        room.setAttribute("data-pointed", "");
      } else {
        setHoveredArchive("");
        if (hit?.id) {
          hoveredSignId = hit.id;
          room.setAttribute("data-pointed", "");
        } else if (hit?.object) {
          hoveredSignId =
            hit.object.kind === "place"
              ? hit.object.id
              : hit.object.kind === "felt-pin"
                ? "felt"
                : hit.object.kind === "sector"
                  ? "coverage"
                  : hit.object.kind === "step" && hit.object.id === "review"
                    ? "review"
                    : "";
          room.setAttribute("data-pointed", "");
        } else {
          hoveredSignId = "";
          room.removeAttribute("data-pointed");
        }
      }
    };

    const pointerUp = (event: PointerEvent) => {
      if (draggingZone?.pointerId === event.pointerId) {
        endPointer(true);
        return;
      }
      if (pointer?.id !== event.pointerId) return;
      const rect = room.getBoundingClientRect();
      const inside =
        event.clientX >= rect.left &&
        event.clientX <= rect.right &&
        event.clientY >= rect.top &&
        event.clientY <= rect.bottom;
      const press = !pointer.dragged && inside && !modalOpen();
      endPointer(false);
      if (press) openPointedTarget(event);
    };

    const onWheel = (event: WheelEvent) => {
      if (!latest.current.placingPin || modalOpen()) return;
      event.preventDefault();
      const cur = latest.current.placingPin.scale ?? 1.0;
      const step = event.deltaY < 0 ? 0.1 : -0.1;
      const next = Number(T.MathUtils.clamp(cur + step, 0.55, 1.85).toFixed(2));
      if (next !== cur) {
        latest.current.onPlacingScaleChange?.(next);
      }
    };

    const onPointerCancel = () => endPointer(false);

    const contextLost = (event: Event) => {
      event.preventDefault();
      setUnavailable(true);
    };
    room.addEventListener("pointerdown", pointerDown);
    room.addEventListener("pointermove", pointerMove);
    room.addEventListener("pointerup", pointerUp);
    room.addEventListener("pointercancel", onPointerCancel);
    room.addEventListener("lostpointercapture", onPointerCancel);
    room.addEventListener("wheel", onWheel, { passive: false });
    renderer.domElement.addEventListener("webglcontextlost", contextLost);

    const selected = new T.Vector3();
    const motion = new T.Vector3();
    const projected = new T.Vector3();
    const right = new T.Vector3();
    const forward = new T.Vector3();
    const avatar = actors.get("coordinator")!;

    const focus = (id: string) => {
      if (isPlace(id)) return selected.copy(anchors.get(id)!);
      if (id === "review") {
        const rev = zoneGroups.get("review");
        const rx = rev ? rev.position.x : reviewStation.x;
        const rz = rev ? rev.position.z : reviewStation.z;
        return selected.set(rx, 1.15, rz + 0.17);
      }
      const actor = actors.get(id);
      if (!actor || !actor.body.visible) return null;
      return selected.set(actor.body.position.x, 1.78, actor.body.position.z);
    };

    const queued: Handoff[] = [];
    const seen = new Set(latest.current.handoffs.map((event) => event.id));
    let flying: Handoff | undefined;
    let last = 0;
    let flightStart = 0;
    let frame = 0;
    let playedState: Props["handoffs"] | undefined;
    let lastView: View | undefined;
    let lastLighting: LightingMood | undefined = latest.current.lighting;
    let lastPlacing: GhostPinDraft | null | undefined = null;
    let lastZones: ZoneLayoutItem[] | undefined = latest.current.zones;
    let lastClassId: string | undefined = latest.current.classId;
    let lastLens: SpatialLens | undefined = latest.current.lens;
    let lastAnalytics: SpatialAnalytics | undefined = latest.current.analytics;
    let lastLayoutEdit: boolean | undefined = latest.current.layoutEditMode;
    let lastLayoutZone = latest.current.selectedLayoutZone;
    let lastRolesSig = latest.current.roles.map((r) => `${r.id}:${r.avatar_color || ""}:${r.avatar_style || ""}`).join("|");
    let displayedSnapshot: SceneSnapshot | undefined;
    let lastShadowBake = 0;
    const lastTransforms = new WeakMap<HTMLElement, string>();
    const setTransform = (el: HTMLElement, next: string) => {
      if (lastTransforms.get(el) !== next) {
        lastTransforms.set(el, next);
        el.style.transform = next;
      }
    };

    function move(position: T.Vector3, step: number, dx: number, dz: number) {
      motion.copy(right).multiplyScalar(dx).addScaledVector(forward, dz).normalize();
      const x = position.x + motion.x * step;
      const z = position.z + motion.z * step;
      if (moveFree(x, position.z)) position.x = x;
      if (moveFree(position.x, z)) position.z = z;
    }

    function interaction(first: boolean) {
      let nearestId = "";
      let best = Infinity;
      const origin = first ? eye.position : avatar?.body.position || eye.position;
      const liveIds = [...actors.keys(), "review"];
      for (const id of liveIds) {
        if (!first && id === "coordinator") continue;
        const actor = id !== "review" ? actors.get(id) : undefined;
        if (id !== "review" && (!actor || !actor.body.visible)) continue;
        const station = id === "review" ? target("review") : actor!.body.position;
        if (!station) continue;
        const dx = station.x - origin.x;
        const dz = station.z - origin.z;
        const dist = Math.hypot(dx, dz);
        const reach = first ? (id === "review" ? 2.75 : 2.15) : 1.69;
        if (dist > reach) continue;
        const facing = first ? (Math.sin(yaw) * dx - Math.cos(yaw) * dz) / Math.max(dist, 0.01) : 1;
        if (first && facing < 0.40) continue;
        const score = dist + (1 - facing) * 1.3;
        if (score < best) {
          nearestId = id;
          best = score;
        }
      }
      if (first) {
        for (const [id, position] of anchors) {
          const dx = position.x - origin.x;
          const dz = position.z - origin.z;
          const dist = Math.hypot(dx, dz);
          if (dist > 3.1) continue;
          const facing = (Math.sin(yaw) * dx - Math.cos(yaw) * dz) / Math.max(dist, 0.01);
          if (facing < 0.48) continue;
          const score = dist + (1 - facing) * 1.3;
          if (score < best) {
            nearestId = id;
            best = score;
          }
        }
      }
      return nearestId;
    }

    function startFlyToFirst(now: number, targetPos = entryPosVec, targetYaw = entryPosition.yaw, targetPitch = -0.02) {
      const dir = new T.Vector3(Math.sin(targetYaw) * Math.cos(targetPitch), Math.sin(targetPitch), -Math.cos(targetYaw) * Math.cos(targetPitch));
      const toLook = targetPos.clone().addScaledVector(dir, 4.0);
      flyTransition = {
        fromPos: eye.position.clone(),
        toPos: targetPos.clone(),
        fromLook: dioramaLookAt.clone(),
        toLook,
        started: now,
        duration: flyMs,
        targetView: "first",
        targetYaw,
        targetPitch,
      };
    }

    function startFlyToDiorama(now: number) {
      const currentLook = eye.position.clone().addScaledVector(lookDirection, 4.0);
      flyTransition = {
        fromPos: eye.position.clone(),
        toPos: dioramaStartPos.clone(),
        fromLook: currentLook,
        toLook: dioramaLookAt.clone(),
        started: now,
        duration: 1050,
        targetView: "diorama",
      };
    }

    function updateFrame(now: number) {
      frame = requestAnimationFrame(updateFrame);
      if (document.hidden) return;
      const context = latest.current;
      // Freeze the background of ordinary overlays while camera and roundtable transitions keep running.
      const isModal = modalOpen();
      const sceneMoving = viewpoint.current || cameraGlide || flyTransition || context.roundtableParticipants?.length;
      if (isModal && !sceneMoving && context.snapshot === displayedSnapshot && context.view === lastView && context.lighting === lastLighting) {
        return;
      }
      // Adaptive FPS: silky 60 FPS while interacting/moving/flying, cool 24 FPS while resting/reading!
      const isInteracting =
        pressed.size > 0 ||
        Boolean(pointer?.dragged) ||
        Boolean(draggingZone) ||
        Boolean(flyTransition) ||
        Boolean(cameraGlide) ||
        Boolean(context.vrTour && !context.reduced) ||
        walkPath.length > 0 ||
        playRide?.goal != null ||
        Boolean(flying);
      const minInterval = isInteracting ? 16 : 41;
      if (now - last < minInterval) return;
      const delta = last ? Math.min((now - last) / 1000, 0.055) : 1 / 60;
      last = now;

      const rolesSig = context.roles
        .map((r) => `${r.id}:${r.avatar_color || ""}:${r.avatar_style || ""}:${r.seat_x ?? ""}:${r.seat_z ?? ""}`)
        .join("|");
      if (rolesSig !== lastRolesSig) {
        lastRolesSig = rolesSig;
        syncAgents(context.roles);
        rebuildPickables();
      }
      if (context.lighting !== lastLighting) {
        setLighting(context.lighting);
        lastLighting = context.lighting;
      }
      if (context.classId !== lastClassId) {
        lastClassId = context.classId;
        if (draggingZone) endPointer(false);
      }
      if (context.layoutEditMode !== lastLayoutEdit || context.selectedLayoutZone !== lastLayoutZone) {
        if (!context.layoutEditMode && draggingZone) endPointer(false);
        setLayoutEditMode(Boolean(context.layoutEditMode), draggingZone?.id ?? context.selectedLayoutZone);
        lastLayoutEdit = context.layoutEditMode;
        lastLayoutZone = context.selectedLayoutZone;
      }
      if (context.zones && context.zones !== lastZones && !draggingZone) {
        applyZoneLayout(context.zones, true);
        lastZones = context.zones;
      }
      if (context.analytics && (context.lens !== lastLens || context.analytics !== lastAnalytics)) {
        setLens(context.lens || "none", context.analytics, context.zones || DEFAULT_ZONES);
        lastLens = context.lens;
        lastAnalytics = context.analytics;
      }
      if (context.placingPin !== lastPlacing) {
        const wasNull = !lastPlacing;
        lastPlacing = context.placingPin ?? null;
        if (lastPlacing) {
          if (wasNull && context.placingWall) {
            lastGhostSpot = { wall: context.placingWall, x: 0.5, y: 0.48 };
          }
          setGhostPin(lastPlacing, lastGhostSpot.x, lastGhostSpot.y, lastGhostSpot.wall);
        } else {
          setGhostPin(null);
          room?.removeAttribute("data-placing");
        }
      }
      if (context.snapshot !== displayedSnapshot) {
        updateData(context.snapshot, now, !!displayedSnapshot?.data && !context.reduced);
        displayedSnapshot = context.snapshot;
      }
      const rtList = context.roundtableParticipants || [];
      setRoundtableState(rtList.length > 0, context.roundtableSpeaker || null);
      animateData(now, context.reduced);

      // Automatic opening cinematic: miniature diorama hold -> silky fly-in into golden first-person!
      if (!introCancelled && !flyTransition && context.view === "diorama" && !context.reduced && now - mountedAt >= holdMs) {
        startFlyToFirst(now);
      }

      if (context.view !== lastView) {
        pressed.clear();
        endPointer();
        walkPath = [];
        cameraGlide = null;
        const prevView = lastView;
        lastView = context.view;
        if (context.view !== "first") {
          playRide = null;
          playApproach = null;
          playMessage = "";
        }
        if (context.view === "diorama") {
          if (prevView === "first" && !context.reduced) {
            startFlyToDiorama(now);
          } else {
            flyTransition = null;
            eye.position.copy(dioramaStartPos);
            eye.lookAt(dioramaLookAt);
            eye.updateMatrixWorld();
            ceiling.visible = false;
            cutawayWalls.visible = false;
            cutawayDetails.visible = true;
            outside.visible = false;
          }
        } else if (context.view === "first") {
          if (prevView === "diorama" && !context.reduced && !flyTransition) {
            startFlyToFirst(now);
          } else if (!flyTransition) {
            ceiling.visible = true;
            cutawayWalls.visible = true;
            cutawayDetails.visible = false;
            outside.visible = true;
            renderer.shadowMap.needsUpdate = true;
          }
        } else {
          flyTransition = null;
          ceiling.visible = false;
          cutawayWalls.visible = false;
          cutawayDetails.visible = true;
          outside.visible = false;
        }
        size();
        renderer.shadowMap.needsUpdate = true;
      }

      // Viewpoint glide shortcuts (Archive / Felt Wall / Left Felt Wall / Entry) — even interrupt & retarget mid-flight!
      if (context.view === "first" && viewpoint.current) {
        const vp = viewpoint.current;
        viewpoint.current = null;
        walkPath = [];
        playRide = null;
        playApproach = null;
        playMessage = "";
        if (vp === "outdoor") playground.loadModels();
        if ((vp === "felt" || vp === "left-felt") && context.placingPin) {
          const nextWall: "right" | "left" = vp === "left-felt" ? "left" : "right";
          lastGhostSpot = { wall: nextWall, x: 0.5, y: 0.48 };
          setGhostPin(context.placingPin, lastGhostSpot.x, lastGhostSpot.y, nextWall);
        }
        if (vp !== "diorama") {
          const zoneKey = vp.startsWith("zone:") ? (vp.slice(5) as ClassroomZoneId) : null;
          const dest =
            zoneKey && zoneCameraPoses[zoneKey]
              ? zoneCameraPoses[zoneKey]
              : vp === "outdoor"
                ? outdoorViewPosition
                : vp === "archive"
                  ? { x: archiveViewPosition.x, z: archiveViewPosition.z, yaw: archiveViewPosition.yaw, pitch: -0.07 }
                  : vp === "felt"
                    ? { x: feltViewPosition.x, z: feltViewPosition.z, yaw: feltViewPosition.yaw, pitch: feltViewPosition.pitch }
                    : vp === "left-felt"
                      ? {
                          x: leftFeltViewPosition.x,
                          z: leftFeltViewPosition.z,
                          yaw: leftFeltViewPosition.yaw,
                          pitch: leftFeltViewPosition.pitch,
                        }
                      : vp === "roundtable"
                        ? {
                            x: roundtableViewPosition.x,
                            z: roundtableViewPosition.z,
                            yaw: roundtableViewPosition.yaw,
                            pitch: roundtableViewPosition.pitch,
                          }
                        : vp === "tv"
                          ? {
                              x: tvViewPosition.x,
                              z: tvViewPosition.z,
                              yaw: tvViewPosition.yaw,
                              pitch: tvViewPosition.pitch,
                            }
                          : { x: entryPosition.x, z: entryPosition.z, yaw: entryPosition.yaw, pitch: -0.02 };
          if (context.reduced) {
            flyTransition = null;
            ceiling.visible = true;
            cutawayWalls.visible = true;
            cutawayDetails.visible = false;
            outside.visible = true;
            renderer.shadowMap.needsUpdate = true;
            eye.position.set(dest.x, eyeHeight, dest.z);
            yaw = dest.yaw;
            pitch = dest.pitch;
            cameraGlide = null;
          } else if (flyTransition) {
            // Interrupt current swoop cleanly and retarget directly to requested viewpoint
            startFlyToFirst(now, new T.Vector3(dest.x, eyeHeight, dest.z), dest.yaw, dest.pitch);
            cameraGlide = null;
          } else {
            cameraGlide = dest;
          }
          vrAnchorYaw = dest.yaw;
          vrAnchorPitch = dest.pitch;
        }
      }

      if (playRequest.current && !flyTransition) {
        const command = playRequest.current;
        playRequest.current = null;
        if (context.view === "first" && !modalOpen() && !flyTransition && playground.isReady()) {
          if (command === "course" || command === "tower") startPlaygroundRoute(command);
          else if (playRide) {
            const length = playgroundRoutes[playRide.id].length;
            if (command === "exit") {
              playRide.goal = playRide.distance < length / 2 ? 0 : length;
              if (playRide.distance === 0 || playRide.distance === length) playRide = null;
            } else {
              playRide.goal = T.MathUtils.clamp(playRide.distance + (command === "forward" ? 1.7 : -1.7), 0, length);
            }
          } else if (command === "exit" && playApproach) {
            playApproach = null;
            walkPath = [];
          }
        }
      }

      // Process 4D Sensory Orienteering commands cleanly inside the 60fps loop
      while (oriQueue.current.length) {
        const cmd = oriQueue.current.shift()!;
        if (cmd.type === "start") {
          playApproach = null;
          playRide = null;
          walkPath = [];
          cameraGlide = null;
          flyTransition = null;
          oriSlideAnim = null;
          oriAutoTriggeredStop = "";
          ceiling.visible = true;
          cutawayWalls.visible = true;
          cutawayDetails.visible = false;
          outside.visible = true;
          renderer.shadowMap.needsUpdate = true;
          oriRig.clearBreadcrumbs();
          oriRig.setActive(true);
          const s0 = ORIENTEERING_STOP_MAP.indoor_gate;
          oriFloorY = s0.cameraPos[1];
          eye.position.set(s0.cameraPos[0], s0.cameraPos[1] + s0.childEye, s0.cameraPos[2]);
          yaw = s0.cameraYaw;
          pitch = s0.cameraPitch;
          oriGlide = null;
          oriRig.addBreadcrumb(s0.cameraPos[0], s0.cameraPos[1], s0.cameraPos[2]);
          faceCamera();
        } else if (cmd.type === "exit") {
          oriRig.setActive(false);
          oriGlide = null;
          oriSlideAnim = null;
          oriFloorY = 0;
        } else if (cmd.type === "goto") {
          const st = ORIENTEERING_STOP_MAP[cmd.stopId];
          playApproach = null;
          playRide = null;
          walkPath = [];
          cameraGlide = null;
          oriSlideAnim = null;
          oriAutoTriggeredStop = "";
          oriFloorY = st.cameraPos[1];
          const useAdult = cmd.forceAdult ?? (context.oriHeightMode === "adult");
          const targetY = st.cameraPos[1] + (useAdult ? st.adultEye : st.childEye);
          oriGlide = {
            x: st.cameraPos[0],
            y: targetY,
            z: st.cameraPos[2],
            yaw: st.cameraYaw,
            pitch: st.cameraPitch,
          };
          oriRig.addBreadcrumb(st.cameraPos[0], st.cameraPos[1], st.cameraPos[2]);
        } else if (cmd.type === "height") {
          const st = ORIENTEERING_STOP_MAP[context.oriStop];
          const nextEye = cmd.mode === "child" ? st.childEye : st.adultEye;
          oriGlide = {
            x: oriGlide ? oriGlide.x : eye.position.x,
            y: oriFloorY + nextEye,
            z: oriGlide ? oriGlide.z : eye.position.z,
            yaw: oriGlide ? oriGlide.yaw : yaw,
            pitch: st.id === "green_mound" ? (cmd.mode === "child" ? -0.12 : -0.32) : (oriGlide ? oriGlide.pitch : pitch),
          };
          if (st.id === "green_mound" && cmd.mode === "child") {
            oriSound.playReveal();
          }
        } else if (cmd.type === "look") {
          oriGlide = {
            x: eye.position.x,
            y: eye.position.y,
            z: eye.position.z,
            yaw: cmd.yaw ?? yaw,
            pitch: cmd.pitch ?? pitch,
          };
          oriSound.playReveal();
        } else if (cmd.type === "punch") {
          const st = ORIENTEERING_STOP_MAP[cmd.stopId];
          oriRig.triggerFingerTap(eye, new T.Vector3(...st.beaconPos));
          oriSound.playPunch(context.oriVisited.length >= ORIENTEERING_STOPS.length - 1);
        } else if (cmd.type === "ball") {
          oriRig.launchWoodBall();
          oriSound.playWoodBall();
        } else if (cmd.type === "slide") {
          oriGlide = null;
          oriSlideAnim = { elapsed: 0, duration: 1.48 };
          oriSound.playSlideWhoosh();
        } else if (cmd.type === "stars") {
          oriRig.triggerCelebrateStars();
          oriSound.playPunch(true);
        }
      }
      oriRig.setProgress(context.oriStop, new Set(context.oriVisited), context.oriHeightMode === "child");
      syncPlaygroundHud();

      // Active Diorama <-> First-Person cinematic swoop
      if (flyTransition) {
        const progress = T.MathUtils.clamp((now - flyTransition.started) / flyTransition.duration, 0, 1);
        const eased = easeInOutCubic(progress);
        eye.position.lerpVectors(flyTransition.fromPos, flyTransition.toPos, eased);
        // Gentle vertical arc polish during swoop
        if (flyTransition.targetView === "first") {
          eye.position.y += Math.sin(progress * Math.PI) * 0.45;
          const inside = progress > 0.56;
          ceiling.visible = inside;
          cutawayWalls.visible = inside;
          cutawayDetails.visible = !inside;
          outside.visible = inside;
        } else {
          const outsideCutaway = progress > 0.34;
          ceiling.visible = !outsideCutaway;
          cutawayWalls.visible = !outsideCutaway;
          cutawayDetails.visible = outsideCutaway;
          outside.visible = !outsideCutaway;
        }
        lookPoint.lerpVectors(flyTransition.fromLook, flyTransition.toLook, eased);
        eye.lookAt(lookPoint);
        eye.updateMatrixWorld();
        if (progress >= 1) {
          const finished = flyTransition;
          flyTransition = null;
          if (finished.targetView === "first") {
            yaw = finished.targetYaw ?? entryPosition.yaw;
            pitch = finished.targetPitch ?? -0.02;
            vrAnchorYaw = yaw;
            vrAnchorPitch = pitch;
            eye.position.copy(finished.toPos);
            faceCamera();
            ceiling.visible = true;
            cutawayWalls.visible = true;
            cutawayDetails.visible = false;
            outside.visible = true;
            renderer.shadowMap.needsUpdate = true;
            if (!introCancelled) {
              introCancelled = true;
              setIntroActive(false);
            }
            if (latest.current.view !== "first") setView("first");
          } else {
            eye.position.copy(dioramaStartPos);
            eye.lookAt(dioramaLookAt);
            eye.updateMatrixWorld();
          }
        }
      } else {
        const first = context.view === "first";
        const mayWalk = (first || context.view === "roam") && !modalOpen();
        if (!mayWalk) pressed.clear();
        const x = Number(pressed.has("d") || pressed.has("arrowright")) - Number(pressed.has("a") || pressed.has("arrowleft"));
        const z = Number(pressed.has("w") || pressed.has("arrowup")) - Number(pressed.has("s") || pressed.has("arrowdown"));

        if (first) {
          const turn = Number(pressed.has("r")) - Number(pressed.has("q"));
          if (context.oriActive && oriSlideAnim) {
            // Gravity-accelerated first-person purple slide descent!
            oriSlideAnim.elapsed += delta;
            const u = T.MathUtils.clamp(oriSlideAnim.elapsed / oriSlideAnim.duration, 0, 1);
            const t = Math.pow(u, 1.72);
            const sz = T.MathUtils.lerp(12.10, 10.12, t);
            const sy = u < 0.88 ? orienteeringSlideY(Math.min(1, t / 0.88)) : 0.02 + Math.sin(((u - 0.88) / 0.12) * Math.PI) * 0.04;
            const slideEye = T.MathUtils.lerp(0.56, 0.42, u);
            eye.position.set(-2.02, sy + slideEye, sz);
            oriFloorY = sy;
            yaw = 0;
            pitch = T.MathUtils.lerp(-0.36, -0.10, u);
            faceCamera();
            if (u >= 1) {
              oriSlideAnim = null;
              oriFloorY = 0;
              oriRig.addBreadcrumb(-2.02, 0, 10.05);
              oriRig.triggerFingerTap(eye, new T.Vector3(-2.02, 0.55, 10.6));
              oriSound.playPunch(false);
              // Gentle turn back toward the slide to admire the height just conquered!
              oriGlide = { x: -2.02, y: 0.84, z: 9.85, yaw: Math.PI, pitch: 0.02 };
              setOriSliding(false);
              setOriVisited((cur) => (cur.includes("purple_slide") ? cur : [...cur, "purple_slide"]));
              setOriTrail((cur) => [...cur.slice(-36), [-2.02, 10.05]]);
            }
          } else if (context.oriActive && oriGlide) {
            if (x || z || turn || pointer?.dragged) {
              oriGlide = null;
            } else {
              const k = 1 - Math.exp(-(context.reduced ? 30 : 5.8) * delta);
              eye.position.x += (oriGlide.x - eye.position.x) * k;
              eye.position.y += (oriGlide.y - eye.position.y) * k;
              eye.position.z += (oriGlide.z - eye.position.z) * k;
              const dyaw = Math.atan2(Math.sin(oriGlide.yaw - yaw), Math.cos(oriGlide.yaw - yaw));
              yaw += dyaw * k;
              pitch += (oriGlide.pitch - pitch) * k;
              if (
                Math.hypot(oriGlide.x - eye.position.x, oriGlide.y - eye.position.y, oriGlide.z - eye.position.z) < 0.02 &&
                Math.abs(dyaw) < 0.012 &&
                Math.abs(oriGlide.pitch - pitch) < 0.012
              ) {
                eye.position.set(oriGlide.x, oriGlide.y, oriGlide.z);
                yaw = oriGlide.yaw;
                pitch = oriGlide.pitch;
                oriGlide = null;
              }
            }
            faceCamera();
          } else if (updatePlaygroundRoute(delta, z, mayWalk)) {
            yaw += turn * delta * 1.35;
            faceCamera();
          } else {
            if (x || z || turn || context.reduced) {
              cameraGlide = null;
              if (x || z || turn) walkPath = [];
            }
            if (cameraGlide) {
              const k = 1 - Math.exp(-(context.vrTour ? 4.4 : 8.5) * delta);
              eye.position.x += (cameraGlide.x - eye.position.x) * k;
              eye.position.z += (cameraGlide.z - eye.position.z) * k;
              const dyaw = Math.atan2(Math.sin(cameraGlide.yaw - yaw), Math.cos(cameraGlide.yaw - yaw));
              yaw += dyaw * k;
              pitch += (cameraGlide.pitch - pitch) * k;
              if (
                Math.hypot(cameraGlide.x - eye.position.x, cameraGlide.z - eye.position.z) < 0.02 &&
                Math.abs(dyaw) < 0.01 &&
                Math.abs(cameraGlide.pitch - pitch) < 0.01
              ) {
                eye.position.x = cameraGlide.x;
                eye.position.z = cameraGlide.z;
                yaw = cameraGlide.yaw;
                pitch = cameraGlide.pitch;
                cameraGlide = null;
              }
            } else if (walkPath.length) {
              const nextPt = walkPath[0];
              const dx = nextPt.x - eye.position.x;
              const dz = nextPt.z - eye.position.z;
              const dist = Math.hypot(dx, dz);
              const step = 3.1 * delta;
              if (dist <= step) {
                eye.position.x = nextPt.x;
                eye.position.z = nextPt.z;
                walkPath.shift();
              } else {
                eye.position.x += (dx / dist) * step;
                eye.position.z += (dz / dist) * step;
                const desiredYaw = Math.atan2(dx, -dz);
                const dyaw = Math.atan2(Math.sin(desiredYaw - yaw), Math.cos(desiredYaw - yaw));
                yaw += dyaw * Math.min(1, delta * 3.8);
              }
            }
            yaw += turn * delta * 1.35;
            right.set(Math.cos(yaw), 0, Math.sin(yaw));
            forward.set(Math.sin(yaw), 0, -Math.cos(yaw));
            if (x || z) {
              move(eye.position, 2.75 * delta, x, z);
              if (context.oriActive) oriFloorY = 0;
            }
            const oriTargetY = (() => {
              const st = ORIENTEERING_STOP_MAP[context.oriStop];
              return oriFloorY + (context.oriHeightMode === "child" ? st.childEye : st.adultEye);
            })();
            const targetEye = context.oriActive ? oriTargetY : playApproach ? 0.87 : eyeHeight;
            eye.position.y += (targetEye - eye.position.y) * Math.min(1, delta * 8.5);
            if (playApproach && !walkPath.length) {
              const start = samplePlaygroundRoute(playApproach, 0);
              playRide = { id: playApproach, distance: 0, goal: null };
              playApproach = null;
              yaw = start.yaw;
              pitch = start.pitch;
            }
            if (context.oriActive) {
              oriRig.addBreadcrumb(eye.position.x, oriFloorY, eye.position.z);
              // Interactive gaze auto-discovery on Stop 3 (look up at dome sky) & Stop 5 (gaze back at classroom tree!)
              if (context.oriStop === "purple_pod" && pitch > 0.24 && !context.oriVisited.includes("purple_pod") && oriAutoTriggeredStop !== "purple_pod") {
                oriAutoTriggeredStop = "purple_pod";
                oriRig.triggerFingerTap(eye, new T.Vector3(...ORIENTEERING_STOP_MAP.purple_pod.beaconPos));
                oriSound.playPunch(false);
                setOriVisited((cur) => (cur.includes("purple_pod") ? cur : [...cur, "purple_pod"]));
              } else if (
                context.oriStop === "ivory_window" &&
                Math.abs(Math.atan2(Math.sin(yaw - (-0.32)), Math.cos(yaw - (-0.32)))) < 0.36 &&
                !context.oriVisited.includes("ivory_window") &&
                oriAutoTriggeredStop !== "ivory_window"
              ) {
                oriAutoTriggeredStop = "ivory_window";
                oriRig.triggerFingerTap(eye, new T.Vector3(...ORIENTEERING_STOP_MAP.ivory_window.beaconPos));
                oriSound.playPunch(false);
                setOriVisited((cur) => (cur.includes("ivory_window") ? cur : [...cur, "ivory_window"]));
              }
            }
            if (context.vrTour && !wasVrTour) {
              vrAnchorYaw = yaw;
              vrAnchorPitch = pitch;
              vrSmoothYaw = 0;
              vrSmoothPitch = 0;
            }
            wasVrTour = Boolean(context.vrTour);
            if (context.vrTour && !context.reduced) {
              const targetHead = context.vrHeadOffsetRef?.current;
              const goalYaw = targetHead ? T.MathUtils.clamp(targetHead.yaw, -0.52, 0.52) : 0;
              const goalPitch = targetHead ? T.MathUtils.clamp(targetHead.pitch, -0.26, 0.26) : 0;
              const kHead = 1 - Math.exp(-7.5 * delta);
              vrSmoothYaw += (goalYaw - vrSmoothYaw) * kHead;
              vrSmoothPitch += (goalPitch - vrSmoothPitch) * kHead;
              const breathYaw = !cameraGlide && !pointer?.dragged ? Math.sin(now * 0.00052) * 0.011 : 0;
              const breathPitch = !cameraGlide && !pointer?.dragged ? Math.cos(now * 0.0004) * 0.005 : 0;
              faceCamera(vrSmoothYaw + breathYaw, vrSmoothPitch + breathPitch);
              if (context.onVrPose) {
                const dYaw = cameraGlide
                  ? vrSmoothYaw
                  : Math.atan2(Math.sin(yaw + vrSmoothYaw - vrAnchorYaw), Math.cos(yaw + vrSmoothYaw - vrAnchorYaw));
                const dPitch = cameraGlide ? vrSmoothPitch : pitch + vrSmoothPitch - vrAnchorPitch;
                context.onVrPose({ dYaw, dPitch });
              }
            } else {
              vrSmoothYaw *= Math.max(0, 1 - delta * 8);
              vrSmoothPitch *= Math.max(0, 1 - delta * 8);
              faceCamera();
            }
          }
        } else if (context.view === "diorama") {
          // Keep diorama camera calm & razor-steady (eliminates pointless 60Hz full-scene + DOM label re-rasterization!)
          eye.position.copy(dioramaStartPos);
          eye.lookAt(dioramaLookAt);
          eye.updateMatrixWorld();
        } else {
          right.set(1, 0, 0);
          forward.set(0, 0, -1);
        }

        // Update AI helper actors (built-in + custom dynamic agents)
        let anyActorWalking = false;
        for (const [id, actor] of actors) {
          if (!actor.body.visible) continue;
          const role = context.roles.find((item) => item.id === id);
          let working = context.connected && role?.status === "working";
          const player = id === "coordinator" && context.view === "roam";
          let walking = false;
          if (player) {
            actor.target = "manual";
            actor.path = [];
            if (x || z) {
              move(actor.body.position, 2.8 * delta, x, z);
              actor.body.rotation.y = Math.atan2(motion.x, motion.z);
              walking = true;
            }
          } else {
            const rtList = context.roundtableParticipants || [];
            const rtSeat = rtList.length ? getRoundtableSeat(actor.id, rtList) : null;
            const isSpeakingHere = Boolean(rtSeat && context.roundtableSpeaker === actor.id);
            const idleWalk =
              !rtSeat &&
              !working &&
              !context.reduced &&
              (!role || role.status === "idle") &&
              (now / 1000 + actor.index * 3.75) % 34 < 4.8;
            const destination = rtSeat
              ? { x: rtSeat.x, z: rtSeat.z }
              : working
                ? actor.work
                : idleWalk
                  ? actor.idleStop
                  : actor.home;
            const goal = rtSeat
              ? `rt:${rtSeat.x.toFixed(2)},${rtSeat.z.toFixed(2)}`
              : working
                ? "work"
                : idleWalk
                  ? "idle-walk"
                  : "home";
            if (actor.target !== goal) {
              actor.target = goal;
              actor.path = context.reduced ? [] : route(actor.body.position, destination);
              if (!actor.path.length) actor.body.position.set(destination.x, 0, destination.z);
            }
            if (context.reduced && actor.path.length) {
              actor.body.position.set(destination.x, 0, destination.z);
              actor.path = [];
            }
            if (actor.path.length) {
              const next = actor.path[0];
              motion.copy(next).sub(actor.body.position);
              const length = motion.length();
              const step = (rtSeat || working ? 2.55 : 1.62) * delta;
              if (length <= step) {
                actor.body.position.copy(next);
                actor.path.shift();
              } else {
                actor.body.position.addScaledVector(motion, step / length);
                actor.body.rotation.y = Math.atan2(motion.x, motion.z);
              }
              walking = true;
            } else if (!idleWalk) {
              const yawTarget = rtSeat ? rtSeat.yaw : working ? actor.workYaw : actor.homeYaw;
              const change = Math.atan2(Math.sin(yawTarget - actor.body.rotation.y), Math.cos(yawTarget - actor.body.rotation.y));
              actor.body.rotation.y += context.reduced ? change : change * Math.min(1, delta * 9);
            }
            const isSeatedAtDesk = !walking && !player && !idleWalk && !rtSeat && (goal === "home" || goal === "work");
            if (isSpeakingHere) working = true;
            if (walking) anyActorWalking = true;
            animate(actor, now / 1000, walking, working && !walking && !player, context.reduced, delta, isSeatedAtDesk);
            continue;
          }
          if (walking) anyActorWalking = true;
          animate(actor, now / 1000, walking, working && !walking && !player, context.reduced, delta, false);
        }
        if (anyActorWalking && now - lastShadowBake > 160) {
          renderer.shadowMap.needsUpdate = true;
          lastShadowBake = now;
        }

        const nearestId = mayWalk ? interaction(first) : "";
        if (nearestId !== closeTo) {
          closeTo = nearestId;
          setNearby(nearestId);
        }
      }

      // Handoff paper flight
      if (context.handoffs !== playedState) {
        playedState = context.handoffs;
        for (const event of [...context.handoffs].reverse()) {
          if (seen.has(event.id)) continue;
          seen.add(event.id);
          const age = Date.now() - Date.parse(event.at);
          const canPlay = context.connected || event.id.startsWith("collab-");
          if (age >= 0 && age < 16_000 && canPlay && target(event.source) && target(event.target) && !context.reduced) {
            queued.push(event);
          }
        }
      }
      if (context.reduced) {
        queued.length = 0;
        flying = undefined;
        packet.visible = false;
      }
      while (!flying && queued.length) {
        const candidate = queued.shift();
        if (candidate && target(candidate.source) && target(candidate.target)) {
          flying = candidate;
          flightStart = now;
        }
      }
      if (flying) {
        const startPos = target(flying.source);
        const endPos = target(flying.target);
        if (!startPos || !endPos) {
          flying = undefined;
          packet.visible = false;
        } else {
          const blend = Math.min(1, (now - flightStart) / 980);
          packet.visible = blend < 1;
          packet.position.set(
            T.MathUtils.lerp(startPos.x, endPos.x, blend),
            1.15 + Math.sin(blend * Math.PI) * 1.28,
            T.MathUtils.lerp(startPos.z, endPos.z, blend),
          );
          packet.rotation.set(0.12, blend * 1.18, Math.sin(blend * Math.PI) * 0.14);
          if (blend === 1) flying = undefined;
        }
      }

      // GPU-positioned 3D floating glass signs (clean zero-overlap density across Diorama / Lens / First-Person!)
      const cam = activeCamera();
      const isFirst = context.view === "first" && !flyTransition;
      const isDiorama = context.view === "diorama" && !flyTransition;
      const lensOverlayActive = context.lens === "heatmap" || context.lens === "social";
      const visibleRoles = context.roles.filter((r) => !stations[r.id] || CORE_FOUR_BUDDY_IDS.has(r.id));
      const roleIds = new Set(visibleRoles.map((r) => r.id));
      const signIds = [...visibleRoles.map((r) => r.id), "review", ...spacePlaces];
      for (const id of signIds) {
        const labelEl = labels.current[id];
        if (!labelEl) continue;
        const worldPoint = focus(id);
        if (!worldPoint) {
          if (labelEl.dataset.visible !== "false") labelEl.dataset.visible = "false";
          continue;
        }
        const activeRole =
          visibleRoles.find((role) => role.id === id)?.status === "working" ||
          Boolean(context.roundtableParticipants?.includes(id));
        const isReviewPending = id === "review" && context.pending > 0;
        const isHighlight = activeRole || isReviewPending || hoveredSignId === id || closeTo === id;
        const showHere = flyTransition || context.layoutEditMode || context.oriActive
          ? false
          : lensOverlayActive
            ? id === "archives" || activeRole || hoveredSignId === id
            : isDiorama
              ? id === "review" || id === "archives" || id === "felt" || activeRole || hoveredSignId === id
              : !isFirst || roleIds.has(id) || id === "review" || isHighlight;
        const inFront = !isFirst || motion.copy(worldPoint).sub(eye.position).dot(lookDirection) > 0.55;
        const v = projected.copy(worldPoint).project(cam);
        const visible = showHere && inFront && Math.abs(v.x) < 0.94 && Math.abs(v.y) < 0.94 && Math.abs(v.z) < 1;
        const nextVisible = visible ? "true" : "false";
        const nextAmbient = isHighlight ? "false" : "true";
        if (labelEl.dataset.visible !== nextVisible) labelEl.dataset.visible = nextVisible;
        if (labelEl.dataset.ambient !== nextAmbient) labelEl.dataset.ambient = nextAmbient;
        if (visible && stageWidth > 0 && stageHeight > 0) {
          const px = Math.round((v.x + 1) * 0.5 * stageWidth);
          const py = Math.round((1 - v.y) * 0.5 * stageHeight);
          setTransform(labelEl, `translate3d(${px}px,${py}px,0) translate(-50%,-105%)`);
        }

        // Project at most ONE calm floating Thought Bubble at a time (never in Heatmap/Social lens!)
        const thoughtEl = thoughtEls.current[id];
        if (thoughtEl) {
          const roleIdx = visibleRoles.findIndex((r) => r.id === id);
          const totalRoles = Math.max(1, visibleRoles.length);
          const featuredA = context.thoughtTick % totalRoles;
          const showThought =
            visible &&
            !flyTransition &&
            !lensOverlayActive && !context.layoutEditMode &&
            !isDiorama &&
            (activeRole || hoveredSignId === id || closeTo === id || roleIdx === featuredA);
          const nextTV = showThought ? "true" : "false";
          if (thoughtEl.dataset.visible !== nextTV) thoughtEl.dataset.visible = nextTV;
          if (showThought && stageWidth > 0 && stageHeight > 0) {
            const px = Math.round((v.x + 1) * 0.5 * stageWidth);
            const py = Math.round((1 - v.y) * 0.5 * stageHeight - 34);
            setTransform(thoughtEl, `translate3d(${px}px,${py}px,0) translate(-50%,-100%)`);
          }
        }
      }

      // Project floating Zone pills ONLY for the 7 real kindergarten zones (show review only during Layout Edit!)
      const zoneActiveMode =
        context.lens === "heatmap" || context.lens === "social" || Boolean(context.layoutEditMode);
      const showZoneTags = !flyTransition && zoneActiveMode;
      const activeZones = draggingZone ? draggingZone.zones : context.zones || DEFAULT_ZONES;
      for (const z of activeZones) {
        const el = zoneLabels.current[z.id];
        if (!el) continue;
        const grp = zoneGroups.get(z.id);
        const allowThisZone = Boolean(context.layoutEditMode) || z.isCoreZone;
        if (!grp || !showZoneTags || !allowThisZone) {
          if (el.dataset.visible !== "false") el.dataset.visible = "false";
          continue;
        }
        selected.set(grp.position.x, z.id === "review" ? 1.05 : 0.86, grp.position.z);
        const inFront = !isFirst || motion.copy(selected).sub(eye.position).dot(lookDirection) > 0.55;
        const v = projected.copy(selected).project(cam);
        const visible = inFront && Math.abs(v.x) < 0.94 && Math.abs(v.y) < 0.94 && Math.abs(v.z) < 1;
        const nextVisible = visible ? "true" : "false";
        const nextAmbient = zoneActiveMode ? "false" : "true";
        if (el.dataset.visible !== nextVisible) el.dataset.visible = nextVisible;
        if (el.dataset.ambient !== nextAmbient) el.dataset.ambient = nextAmbient;
        if (visible && stageWidth > 0 && stageHeight > 0) {
          const px = Math.round((v.x + 1) * 0.5 * stageWidth);
          const py = Math.round((1 - v.y) * 0.5 * stageHeight);
          setTransform(el, `translate3d(${px}px,${py}px,0) translate(-50%,-105%)`);
        }
      }

      oriRig.update(delta, now * 0.001, cam, context.reduced);
      if (context.oriActive && now - oriLastPoseSync > 100) {
        oriLastPoseSync = now;
        setOriPose({ x: eye.position.x, y: eye.position.y, z: eye.position.z, yaw, pitch });
      }
      if (consumeShadowDirty()) {
        renderer.shadowMap.needsUpdate = true;
        lastShadowBake = now;
      }
      renderer.render(scene, cam);
    }

    frame = requestAnimationFrame(updateFrame);
    return () => {
      cancelAnimationFrame(frame);
      resize.disconnect();
      room.removeEventListener("pointerdown", pointerDown);
      room.removeEventListener("pointermove", pointerMove);
      room.removeEventListener("pointerup", pointerUp);
      room.removeEventListener("pointercancel", onPointerCancel);
      room.removeEventListener("lostpointercapture", onPointerCancel);
      room.removeEventListener("wheel", onWheel);
      endPointer(false);
      renderer.domElement.removeEventListener("webglcontextlost", contextLost);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", blur);
      document.removeEventListener("visibilitychange", blur);
      window.clearTimeout(loadPlaygroundTimer);
      oriAbort.abort();
      oriRig.dispose();
      oriSound.dispose();
      oriSoundRef.current = null;
      world.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    };
  }, [unavailable]);

  useEffect(() => {
    if (unavailable && props.orienteeringActive) {
      props.onOrienteeringChange?.(false);
    }
  }, [unavailable, props.orienteeringActive]);

  if (unavailable) {
    return (
      <div className="office-3d-fallback" role="region" aria-label="教室伙伴工位状态">
        {props.orienteeringActive && props.onOrienteeringChange && (
          <button
            type="button"
            className="office-orienteering-fallback-exit"
            onClick={() => props.onOrienteeringChange?.(false)}
          >
            <X size={15} /> 退出滑梯微定向
          </button>
        )}
        <p className="office-3d-unavailable" role="status">
          当前浏览器未开启 3D 硬件加速，已切换为简洁工位卡片视图。
        </p>
        <div className="studio-agent-grid">
          {roles.map((role) => (
            <button
              key={role.id}
              type="button"
              className="studio-agent-card"
              disabled={props.blocked}
              onClick={() => {
                if (!props.blocked) onSelect(role.id);
              }}
            >
              <header>
                <span className="studio-agent-dot" style={{ background: role.avatar_color || "#869e87" }} />
                <div>
                  <strong>{role.name}</strong>
                  <small>{role.title}</small>
                </div>
              </header>
              <p className="muted">{role.phase || "随时待命"}</p>
            </button>
          ))}
        </div>
      </div>
    );
  }

  function seePlace(place: "archive" | "felt" | "left-felt" | "entry" | "outdoor") {
    setIntroActive(false);
    viewpoint.current = place;
    setView("first");
    setNearby("");
    viewport.current?.focus({ preventScroll: true });
  }

  function commandPlayground(command: PlaygroundCommand) {
    playRequest.current = command;
    viewport.current?.focus({ preventScroll: true });
  }

  function setOriActiveUnified(next: boolean) {
    if (props.onOrienteeringChange) props.onOrienteeringChange(next);
    if (props.orienteeringActive === undefined) setLocalOriActive(next);
  }

  function gotoOriStop(stopId: OrienteeringStopId) {
    const st = ORIENTEERING_STOP_MAP[stopId];
    const startAdult = stopId === "green_mound" && !oriVisited.includes("green_mound");
    setOriStop(stopId);
    setOriHeightMode(startAdult ? "adult" : "child");
    setOriSliding(false);
    setOriTrail((cur) => [...cur.slice(-36), [st.cameraPos[0], st.cameraPos[2]]]);
    oriQueue.current.push({ type: "goto", stopId, forceAdult: startAdult });
  }

  function handleOriPrimary() {
    const st = ORIENTEERING_STOP_MAP[oriStop];
    const idx = ORIENTEERING_STOPS.findIndex((s) => s.id === oriStop);
    const alreadyDone = oriVisited.includes(oriStop);

    if (alreadyDone) {
      if (idx < ORIENTEERING_STOPS.length - 1) {
        gotoOriStop(ORIENTEERING_STOPS[idx + 1].id);
      } else {
        setOriJournalOpen(true);
      }
      return;
    }

    if (st.mechanic === "slide_experiment") {
      setOriSliding(true);
      oriQueue.current.push({ type: "slide" });
      return;
    }
    if (st.mechanic === "look_up_sky") {
      oriQueue.current.push({ type: "look", pitch: st.targetPitch ?? 0.34 });
    } else if (st.mechanic === "gaze_classroom") {
      oriQueue.current.push({ type: "look", yaw: st.targetYaw ?? -0.32, pitch: -0.06 });
    }
    oriQueue.current.push({ type: "punch", stopId: oriStop });
    const nextVisited = [...oriVisited, oriStop];
    setOriVisited(nextVisited);

    if (oriStop === "indoor_gate") {
      // Brief joyful pause to see the finger-card tap, then smoothly guide out to outdoor Stop 2!
      window.setTimeout(() => {
        if (latest.current.oriActive && latest.current.oriStop === "indoor_gate") {
          gotoOriStop("green_mound");
        }
      }, 920);
    } else if (oriStop === "leaf_canopy") {
      oriQueue.current.push({ type: "stars" });
      window.setTimeout(() => {
        if (latest.current.oriActive) setOriJournalOpen(true);
      }, 950);
    }
  }

  function handleOriSecondary() {
    if (oriStop === "purple_slide") {
      setOriBallCount((c) => c + 1);
      oriQueue.current.push({ type: "ball" });
    } else {
      setOriHeightMode("child");
      oriQueue.current.push({ type: "height", mode: "child" });
    }
  }

  function handleDrop(event: React.DragEvent) {
    event.preventDefault();
    setDragOver(false);
    if (props.blocked) return;
    const dropped = Array.from(event.dataTransfer.files || []).filter(
      (f) => f.type.startsWith("image/") || f.type.startsWith("video/") || f.type.startsWith("audio/"),
    );
    if (dropped.length && props.onDropFiles) {
      props.onDropFiles(dropped);
    }
  }

  return (
    <div
      ref={viewport}
      tabIndex={-1}
      className={`office-room office-3d-room lighting-${lighting} ${view === "first" ? "office-first-person" : ""} ${view === "diorama" ? "office-diorama-mode" : ""} ${props.layoutEditMode ? "office-layout-edit" : ""}`}
      aria-label={view === "diorama" ? "氧气教室 实景教室微缩沙盘" : view === "first" ? "氧气教室 实景教室第一视角" : "氧气教室 教室总览"}
      onDragOver={(e) => {
        if (!props.blocked && props.onDropFiles && e.dataTransfer.types.includes("Files")) {
          e.preventDefault();
          setDragOver(true);
        }
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setDragOver(false);
      }}
      onDrop={handleDrop}
    >
      <div className="office-3d-viewport" ref={fit}>
        <div className="office-3d-renderer" ref={mount} />
        <div
          className={`office-3d-signs ${props.blocked ? "is-blocked" : ""}`}
          aria-hidden={props.blocked || props.vrTour || oriActive}
          {...(props.blocked || props.vrTour || oriActive ? ({ inert: "" } as Record<string, string>) : {})}
          style={
            props.vrTour || oriActive
              ? { opacity: 0, pointerEvents: "none" }
              : props.blocked
                ? { pointerEvents: "none" }
                : undefined
          }
        >
          {roles
            .filter((role) => !stations[role.id] || CORE_FOUR_BUDDY_IDS.has(role.id))
            .map((role) => (
            <button
              className={`office-3d-sign ${connected ? role.status : "paused"}${nearby === role.id ? " nearby" : ""}`}
              key={role.id}
              ref={(element) => {
                if (element) labels.current[role.id] = element;
                else delete labels.current[role.id];
              }}
              data-status={connected ? role.status : "paused"}
              title={role.phase}
              onClick={() => onSelect(role.id)}
            >
              <i aria-hidden="true" />
              {CORE_SKILL_NAMES[role.id] || role.name}
              {connected && stateLabel[role.status] && <small>{stateLabel[role.status]}</small>}
            </button>
          ))}
          {roles
            .filter((role) => !stations[role.id] || CORE_FOUR_BUDDY_IDS.has(role.id))
            .map((role, rIdx) => {
            const tvFeed = props.snapshot.data?.tv_feed;
            const topAlert = tvFeed?.alerts?.[0];
            const topMoment = tvFeed?.moments?.[0];
            const zoneEntries = props.analytics
              ? Object.entries(props.analytics.zoneCounts).sort((a, b) => b[1] - a[1])
              : [];
            const hottestZone = zoneEntries.length && zoneEntries[0][1] > 0
              ? { label: ZONE_LABEL_MAP[zoneEntries[0][0] as ClassroomZoneId] || zoneEntries[0][0], count: zoneEntries[0][1] }
              : null;
            const quietChild = props.analytics?.quietChildren?.[0];
            const derivedPool: Record<string, string[]> = {
              coordinator: [
                ...(pending > 0 ? [`方桌上有 ${pending} 份学习故事等老师把关`] : []),
                ...(quietChild ? [`档案提醒：${quietChild.name}近期观察较少，今天多关注一下`] : []),
                ...(tvFeed && tvFeed.alert_count > 0 ? [`大屏雷达标出 ${tvFeed.alert_count} 位宝宝需离园沟通`] : []),
              ],
              daily: [
                ...(topAlert ? [`连续趋势：${topAlert.child_name} · ${topAlert.focus.split("；")[0]}`] : []),
                ...(tvFeed ? [`今日班况已登记 ${tvFeed.today_logged}/${tvFeed.total_children} 位`] : []),
              ],
              respond: [
                ...(topAlert ? [`建议离园和${topAlert.child_name}家长轻声对一下近况`] : []),
                ...(tvFeed?.challenge ? [`今日照护一练：${tvFeed.challenge.scene}案例可演练`] : []),
              ],
              research: [
                ...(hottestZone && hottestZone.count > 0 ? [`近30天「${hottestZone.label}」最热闹（${hottestZone.count}条观察）`] : []),
                ...(props.snapshot.monthTheme ? [`本月主题「${props.snapshot.monthTheme.slice(0, 12)}」持续沉淀中`] : []),
              ],
              assemble: [
                ...(topMoment ? [`新入册：《${topMoment.title.slice(0, 11)}》已同步大屏与成长册`] : []),
                ...(props.snapshot.data?.archive_total ? [`档案室已汇聚 ${props.snapshot.data.archive_total} 份真实成长证据`] : []),
              ],
            };
            const basePool = BUDDY_THOUGHTS[role.id] || [role.phase || "随时待命，一起看见孩子~"];
            const pool = [...(derivedPool[role.id] || []), ...basePool];
            const bubbleText =
              connected && role.status === "working"
                ? role.phase || "正在认真帮老师整理素材…"
                : pool[(thoughtTick + rIdx) % pool.length];
            return (
              <div
                key={`thought-${role.id}`}
                ref={(el) => {
                  if (el) thoughtEls.current[role.id] = el;
                  else delete thoughtEls.current[role.id];
                }}
                className={`office-3d-thought ${connected && role.status === "working" ? "is-working" : ""}`}
                aria-hidden="true"
              >
                <span>{bubbleText}</span>
                <i className="dot-lg" />
                <i className="dot-sm" />
              </div>
            );
          })}
          {spacePlaces.map((id) => (
            <button
              type="button"
              className={`office-3d-sign data-sign${nearby === id ? " nearby" : ""}`}
              key={id}
              ref={(element) => {
                labels.current[id] = element;
              }}
              aria-label={`${spaceLabels[id]}（教室空间）`}
              onClick={() => {
                if (id === "felt") seePlace("felt");
                else if (id === "archives") seePlace("archive");
                props.onSpaceSelect({ kind: "place", id });
              }}
            >
              <i aria-hidden="true" />
              {spaceLabels[id]}
            </button>
          ))}
          <button
            className={`office-3d-sign review-desk${nearby === "review" ? " nearby" : ""}`}
            ref={(element) => {
              labels.current.review = element;
            }}
            onClick={() => onSelect("review")}
          >
            方桌审核台 {pending > 0 && <b>{pending}</b>}
          </button>
          {(props.zones || DEFAULT_ZONES).map((zone) => {
            const count = props.analytics?.zoneCounts[zone.id] ?? 0;
            const heat = props.analytics?.zoneHeat[zone.id] ?? 0;
            return (
              <div
                key={`zone-${zone.id}`}
                ref={(el) => {
                  zoneLabels.current[zone.id] = el;
                }}
                className={`office-3d-sign zone-heat-sign ${props.layoutEditMode ? "is-edit" : count > 0 && heat > 0.62 ? "is-warm" : count > 0 ? "is-active" : "is-calm"}`}
                data-layout-selected={props.layoutEditMode && props.selectedLayoutZone === zone.id ? "true" : undefined}
                aria-hidden="true"
              >
                <span>{zone.label}</span>
                {props.layoutEditMode
                  ? props.selectedLayoutZone === zone.id && <small>{props.layoutTool === "rotate" ? "旋转" : "移动"}</small>
                  : <small>{count} 条</small>}
              </div>
            );
          })}
        </div>
        {!blocked && !props.vrTour && !oriActive && !props.layoutEditMode && !props.placingPin && (view === "first" || view === "diorama") && (
          <div className="office-playground-controls" role="group" aria-label="户外玩具">
            {!playgroundHud.outdoor ? (
              <>
                <button type="button" onClick={() => seePlace("outdoor")}><Trees size={15} /> 去户外</button>
                <button type="button" onClick={() => setOriActiveUnified(true)}><Compass size={15} /> 指领微定向</button>
              </>
            ) : playgroundHud.active ? (
              <>
                <span role="status">{playgroundHud.status}</span>
                <button type="button" onClick={() => commandPlayground("backward")}><ArrowDown size={14} /> 后退</button>
                <button type="button" onClick={() => commandPlayground("forward")}><ArrowUp size={14} /> 前进</button>
                <button type="button" onClick={() => commandPlayground("exit")}>返回草地</button>
              </>
            ) : playgroundHud.status === "走向入口" ? (
              <><span role="status">走向入口</span><button type="button" onClick={() => commandPlayground("exit")}>取消</button></>
            ) : (
              <>
                {playgroundHud.status && <span role="status">{playgroundHud.status}</span>}
                <button type="button" disabled={!playgroundHud.ready} onClick={() => setOriActiveUnified(true)}>
                  <Compass size={15} /> 指领微定向（6站）
                </button>
                <button type="button" disabled={!playgroundHud.ready} onClick={() => commandPlayground("course")}>
                  <Trees size={15} /> {playgroundHud.ready ? "钻进爬筒" : "正在加载玩具"}
                </button>
                <button type="button" disabled={!playgroundHud.ready} onClick={() => commandPlayground("tower")}>攀爬塔和滑梯</button>
              </>
            )}
          </div>
        )}
        <OrienteeringHud
          active={oriActive}
          childName={props.orienteeringChildName}
          currentStopId={oriStop}
          visited={oriVisited}
          heightMode={oriHeightMode}
          muted={oriMuted}
          ballCount={oriBallCount}
          sliding={oriSliding}
          journalOpen={oriJournalOpen}
          starLit={oriStarLit}
          livePose={oriPose}
          pathTrail={oriTrail}
          realMoment={props.orienteeringRealMoment}
          onSelectStop={gotoOriStop}
          onPrimaryAction={handleOriPrimary}
          onSecondaryAction={handleOriSecondary}
          onToggleHeight={(mode) => {
            setOriHeightMode(mode);
            oriQueue.current.push({ type: "height", mode });
          }}
          onToggleMute={() => {
            setOriMuted((prev) => {
              const next = !prev;
              if (oriSoundRef.current) oriSoundRef.current.muted = next;
              return next;
            });
          }}
          onOpenJournal={() => setOriJournalOpen(true)}
          onCloseJournal={() => setOriJournalOpen(false)}
          onLightStar={() => {
            setOriStarLit(true);
            oriQueue.current.push({ type: "stars" });
          }}
          onExit={() => setOriActiveUnified(false)}
        />
        {view === "first" && nearby && !blocked && !props.vrTour && !oriActive && !playgroundHud.outdoor && (
          <button className="office-nearby-action" onClick={() => selectNearby(nearby)}>
            <kbd>E</kbd> {stationName(nearby, roles)}
          </button>
        )}
        {props.placingPin && (
          <div className="felt-placing-banner" role="status" aria-live="polite">
            <Pin size={15} />
            <span>移动鼠标在左右毛毡墙选位轻点钉好（滚轮可调大小 · 拖动可转向）</span>
            <div className="felt-banner-group" role="group" aria-label="切换墙面">
              <button
                type="button"
                className={props.placingWall !== "left" ? "active" : ""}
                onClick={() => {
                  props.onPlacingWallChange?.("right");
                  seePlace("felt");
                }}
              >
                右侧墙
              </button>
              <button
                type="button"
                className={props.placingWall === "left" ? "active" : ""}
                onClick={() => {
                  props.onPlacingWallChange?.("left");
                  seePlace("left-felt");
                }}
              >
                左侧墙
              </button>
            </div>
            <div className="felt-banner-group" role="group" aria-label="调整照片大小">
              <button
                type="button"
                aria-label="缩小照片"
                onClick={() => {
                  const cur = props.placingPin?.scale ?? 1.0;
                  props.onPlacingScaleChange?.(Number(T.MathUtils.clamp(cur - 0.15, 0.55, 1.85).toFixed(2)));
                }}
              >
                <Minus size={13} />
              </button>
              <button
                type="button"
                title="重置为标准大小"
                onClick={() => props.onPlacingScaleChange?.(1.0)}
              >
                {Math.round((props.placingPin.scale ?? 1.0) * 100)}%
              </button>
              <button
                type="button"
                aria-label="放大照片"
                onClick={() => {
                  const cur = props.placingPin?.scale ?? 1.0;
                  props.onPlacingScaleChange?.(Number(T.MathUtils.clamp(cur + 0.15, 0.55, 1.85).toFixed(2)));
                }}
              >
                <Plus size={13} />
              </button>
            </div>
            <button type="button" onClick={props.onCancelPlacing}>
              <X size={14} /> 取消
            </button>
          </div>
        )}
        {dragOver && (
          <div className="office-drop-overlay" aria-live="polite">
            <div className="office-drop-ring">
              <Upload size={26} />
              <strong>松手交给氧气伙伴</strong>
              <span>照片、视频或录音将直接进入观察整理</span>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
