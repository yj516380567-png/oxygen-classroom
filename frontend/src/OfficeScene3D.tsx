import { useEffect, useRef, useState } from "react";
import * as T from "three";
import { Minus, Pin, Plus, Upload, X } from "lucide-react";
import {
  archiveViewPosition,
  buildOfficeWorld,
  dioramaPose,
  entryPosition,
  feltViewPosition,
  leftFeltViewPosition,
  roundtableViewPosition,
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
  type SpatialAnalytics,
  type SpatialLens,
  type ZoneLayoutItem,
} from "./spatialIntelligence";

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
  onZonesChange?: (zones: ZoneLayoutItem[]) => void;
  onCancelLayoutEdit?: () => void;
  focusTarget?: "felt" | "left-felt" | "archive" | "entry" | "diorama" | "roundtable" | null;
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
};

type View = "diorama" | "first" | "overview" | "roam";
const stateLabel: Record<string, string> = { working: "处理中", queued: "排队", error: "待重试" };
const movementKeys = new Set(["w", "a", "s", "d", "arrowup", "arrowdown", "arrowleft", "arrowright", "q", "r"]);
const interactive = "input,textarea,select,button,[contenteditable=true]";
const spacePlaces = Object.keys(spaceLabels) as SpacePlace[];
const isPlace = (id: string): id is SpacePlace => Object.hasOwn(spaceLabels, id);
const stationName = (id: string, rolesList: OfficeRole[] = []) =>
  id === "review" ? "方桌审核台" : isPlace(id) ? spaceLabels[id] : rolesList.find((r) => r.id === id)?.name || stations[id]?.name || id;
const eyeHeight = 1.58;

function easeInOutCubic(t: number) {
  return t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;
}

export default function OfficeScene3D(props: Props) {
  // Default opening: miniature architectural diorama (auto-flies into golden first-person view when !reduced)
  const [view, setView] = useState<View>(() => (props.reduced ? "first" : "diorama"));
  const [introActive, setIntroActive] = useState(!props.reduced);
  const [unavailable, setUnavailable] = useState(false);
  const [nearby, setNearby] = useState("");
  const [dragOver, setDragOver] = useState(false);

  const viewport = useRef<HTMLDivElement>(null);
  const mount = useRef<HTMLDivElement>(null);
  const fit = useRef<HTMLDivElement>(null);
  const viewpoint = useRef<"archive" | "entry" | "felt" | "left-felt" | "diorama" | "roundtable" | null>(null);
  const labels = useRef<Record<string, HTMLButtonElement | null>>({});
  const zoneLabels = useRef<Record<string, HTMLDivElement | null>>({});
  const latest = useRef({ ...props, view, introActive });
  const { roles, blocked, connected, pending, lighting, onSelect } = props;

  useEffect(() => {
    latest.current = { ...props, view, introActive };
  }, [props, view, introActive]);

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
      webgl = new T.WebGLRenderer({ antialias: true, alpha: true, powerPreference: "high-performance" });
      webgl.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
      webgl.outputColorSpace = T.SRGBColorSpace;
      webgl.toneMapping = T.ACESFilmicToneMapping;
      webgl.toneMappingExposure = 1.02;
      webgl.shadowMap.enabled = true;
      webgl.shadowMap.type = T.PCFSoftShadowMap;
      webgl.domElement.setAttribute("aria-hidden", "true");
      room.appendChild(webgl.domElement);
      world = buildOfficeWorld(webgl);
      world.setLighting(latest.current.lighting);
      if (latest.current.zones) world.applyZoneLayout(latest.current.zones, true);
      if (latest.current.analytics) {
        world.setLens(latest.current.lens || "none", latest.current.analytics, latest.current.zones || DEFAULT_ZONES);
      }
      world.setLayoutEditMode(Boolean(latest.current.layoutEditMode), null);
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
    } = world;

    const eye = new T.PerspectiveCamera(52, 16 / 9, 0.05, 65);
    const dioramaStartPos = new T.Vector3(dioramaPose.position.x, dioramaPose.position.y, dioramaPose.position.z);
    const dioramaLookAt = new T.Vector3(dioramaPose.target.x, dioramaPose.target.y, dioramaPose.target.z);
    const entryPosVec = new T.Vector3(entryPosition.x, eyeHeight, entryPosition.z);

    let yaw = entryPosition.yaw;
    let pitch = -0.02;
    const lookDirection = new T.Vector3();
    const lookPoint = new T.Vector3();

    const faceCamera = () => {
      lookDirection.set(
        Math.sin(yaw) * Math.cos(pitch),
        Math.sin(pitch),
        -Math.cos(yaw) * Math.cos(pitch),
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

    // Opening architectural diorama -> golden first-person fly-in state
    const mountedAt = performance.now();
    const holdMs = 950;
    const flyMs = 1480;
    let introCancelled = latest.current.reduced || latest.current.view !== "diorama";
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
        cancelIntro();
        flyTransition = null;
        walkPath = [];
        pressed.add(key);
      }
      if (key === "e" && closeTo && !event.repeat) {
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
      if (!(node instanceof T.Mesh) || Array.isArray(node.material) || node.material.transparent) return false;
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
      const blocker = raycaster.intersectObject(scene, true).find(({ object }) => visibleMesh(object));
      if (!blocker || blocker.distance < possible.distance - 0.018) return;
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
        const zid = pickZoneGroup(h.object);
        if (zid) return zid;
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
        setLayoutEditMode(Boolean(latest.current.layoutEditMode), null);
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
          const baseZones = (latest.current.zones || DEFAULT_ZONES).map((z) => ({ ...z }));
          const cur = baseZones.find((z) => z.id === zid);
          const hit = projectPointerToFloor(event);
          if (cur && hit) {
            draggingZone = {
              id: zid,
              classId: latest.current.classId,
              pointerId: event.pointerId,
              offsetX: cur.x - hit.x,
              offsetZ: cur.z - hit.z,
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
        const hit = projectPointerToFloor(event);
        if (hit) {
          const pos = clampZoneCoords(hit.x + draggingZone.offsetX, hit.z + draggingZone.offsetZ);
          draggingZone.zones = draggingZone.zones.map((z) =>
            z.id === draggingZone!.id ? { ...z, x: pos.x, z: pos.z } : z,
          );
          draggingZone.moved = true;
          applyZoneLayout(draggingZone.zones, false);
        }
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
      if (modalOpen() || now - lastHoverCheck < 75) return;
      lastHoverCheck = now;
      if (latest.current.layoutEditMode) {
        const hoveredZone = hitZoneAtPointer(event);
        if (hoveredZone) room.setAttribute("data-pointed", "");
        else room.removeAttribute("data-pointed");
        return;
      }
      const hit = pointed(event);
      if (hit?.object?.kind === "child-archive") {
        setHoveredArchive(hit.object.id);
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
    let lastRolesSig = latest.current.roles.map((r) => `${r.id}:${r.avatar_color || ""}:${r.avatar_style || ""}`).join("|");
    let displayedSnapshot: SceneSnapshot | undefined;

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
      if (document.hidden || now - last < 16) return;
      const delta = last ? Math.min((now - last) / 1000, 0.055) : 1 / 60;
      last = now;
      const context = latest.current;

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
      if (context.layoutEditMode !== lastLayoutEdit) {
        if (!context.layoutEditMode && draggingZone) endPointer(false);
        setLayoutEditMode(Boolean(context.layoutEditMode), draggingZone?.id ?? null);
        lastLayoutEdit = context.layoutEditMode;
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
          }
        } else {
          flyTransition = null;
          ceiling.visible = false;
          cutawayWalls.visible = false;
          cutawayDetails.visible = true;
          outside.visible = false;
        }
        size();
      }

      // Viewpoint glide shortcuts (Archive / Felt Wall / Left Felt Wall / Entry) — even interrupt & retarget mid-flight!
      if (context.view === "first" && viewpoint.current) {
        const vp = viewpoint.current;
        viewpoint.current = null;
        walkPath = [];
        if ((vp === "felt" || vp === "left-felt") && context.placingPin) {
          const nextWall: "right" | "left" = vp === "left-felt" ? "left" : "right";
          lastGhostSpot = { wall: nextWall, x: 0.5, y: 0.48 };
          setGhostPin(context.placingPin, lastGhostSpot.x, lastGhostSpot.y, nextWall);
        }
        if (vp !== "diorama") {
          const dest =
            vp === "archive"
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
                    : { x: entryPosition.x, z: entryPosition.z, yaw: entryPosition.yaw, pitch: -0.02 };
          if (context.reduced) {
            flyTransition = null;
            ceiling.visible = true;
            cutawayWalls.visible = true;
            cutawayDetails.visible = false;
            outside.visible = true;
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
        }
      }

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
            eye.position.copy(finished.toPos);
            faceCamera();
            ceiling.visible = true;
            cutawayWalls.visible = true;
            cutawayDetails.visible = false;
            outside.visible = true;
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
          if (x || z || turn || context.reduced) {
            cameraGlide = null;
            if (x || z || turn) walkPath = [];
          }
          if (cameraGlide) {
            const k = 1 - Math.exp(-8.5 * delta);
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
          if (x || z) move(eye.position, 2.75 * delta, x, z);
          eye.position.y = eyeHeight;
          faceCamera();
        } else if (context.view === "diorama") {
          // Pause subtle breathing drift while dragging zone layout so table dragging stays razor-accurate
          const drift = context.reduced || context.layoutEditMode ? 0 : Math.sin(now * 0.00035) * 0.45;
          eye.position.set(dioramaStartPos.x + drift, dioramaStartPos.y, dioramaStartPos.z);
          eye.lookAt(dioramaLookAt);
          eye.updateMatrixWorld();
        } else {
          right.set(1, 0, 0);
          forward.set(0, 0, -1);
        }

        // Update AI helper actors (built-in + custom dynamic agents)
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
            if (isSpeakingHere) working = true;
          }
          animate(actor, now / 1000, walking, working && !walking && !player, context.reduced);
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

      // GPU-positioned 3D floating glass signs (supports ALL built-in + custom dynamic agents!)
      const cam = activeCamera();
      const isFirst = context.view === "first" && !flyTransition;
      const isDiorama = context.view === "diorama" && !flyTransition;
      const signIds = [...context.roles.map((r) => r.id), "review", ...spacePlaces];
      for (const id of signIds) {
        const labelEl = labels.current[id];
        if (!labelEl) continue;
        const worldPoint = focus(id);
        if (!worldPoint) {
          if (labelEl.dataset.visible !== "false") labelEl.dataset.visible = "false";
          continue;
        }
        const activeRole =
          context.roles.find((role) => role.id === id)?.status === "working" ||
          Boolean(context.roundtableParticipants?.includes(id));
        const isReviewPending = id === "review" && context.pending > 0;
        const showHere = flyTransition
          ? false
          : isDiorama
            ? activeRole || isReviewPending || hoveredSignId === id
            : !isFirst ||
              activeRole ||
              isReviewPending ||
              hoveredSignId === id ||
              closeTo === id;
        const inFront = !isFirst || motion.copy(worldPoint).sub(eye.position).dot(lookDirection) > 0.55;
        const v = projected.copy(worldPoint).project(cam);
        const visible = showHere && inFront && Math.abs(v.x) < 0.94 && Math.abs(v.y) < 0.94 && Math.abs(v.z) < 1;
        const nextVisible = visible ? "true" : "false";
        if (labelEl.dataset.visible !== nextVisible) labelEl.dataset.visible = nextVisible;
        if (visible && stageWidth > 0 && stageHeight > 0) {
          const px = ((v.x + 1) * 0.5 * stageWidth).toFixed(1);
          const py = ((1 - v.y) * 0.5 * stageHeight).toFixed(1);
          labelEl.style.transform = `translate3d(${px}px,${py}px,0) translate(-50%,-105%)`;
        }
      }

      // Project floating Zone pills ONLY when Heatmap/Social lens or Layout Edit mode is active (0 resting clutter!)
      const showZoneTags =
        !flyTransition && (context.lens === "heatmap" || context.lens === "social" || Boolean(context.layoutEditMode));
      const activeZones = draggingZone ? draggingZone.zones : context.zones || DEFAULT_ZONES;
      for (const z of activeZones) {
        const el = zoneLabels.current[z.id];
        if (!el) continue;
        const grp = zoneGroups.get(z.id);
        if (!grp || !showZoneTags) {
          if (el.dataset.visible !== "false") el.dataset.visible = "false";
          continue;
        }
        selected.set(grp.position.x, z.id === "review" ? 1.05 : 0.86, grp.position.z);
        const inFront = !isFirst || motion.copy(selected).sub(eye.position).dot(lookDirection) > 0.55;
        const v = projected.copy(selected).project(cam);
        const visible = inFront && Math.abs(v.x) < 0.94 && Math.abs(v.y) < 0.94 && Math.abs(v.z) < 1;
        const nextVisible = visible ? "true" : "false";
        if (el.dataset.visible !== nextVisible) el.dataset.visible = nextVisible;
        if (visible && stageWidth > 0 && stageHeight > 0) {
          const px = ((v.x + 1) * 0.5 * stageWidth).toFixed(1);
          const py = ((1 - v.y) * 0.5 * stageHeight).toFixed(1);
          el.style.transform = `translate3d(${px}px,${py}px,0) translate(-50%,-105%)`;
        }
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
      world.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    };
  }, [unavailable]);

  if (unavailable) {
    return (
      <div className="office-3d-fallback" role="region" aria-label="教室伙伴工位状态">
        <p className="office-3d-unavailable" role="status">
          当前浏览器未开启 3D 硬件加速，已切换为简洁工位卡片视图。
        </p>
        <div className="studio-agent-grid">
          {roles.map((role) => (
            <button
              key={role.id}
              type="button"
              className="studio-agent-card"
              onClick={() => onSelect(role.id)}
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

  function seePlace(place: "archive" | "felt" | "left-felt" | "entry") {
    setIntroActive(false);
    viewpoint.current = place;
    setView("first");
    setNearby("");
    viewport.current?.focus({ preventScroll: true });
  }

  function handleDrop(event: React.DragEvent) {
    event.preventDefault();
    setDragOver(false);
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
      aria-label={view === "diorama" ? "见芽 OPC 实景教室微缩沙盘" : view === "first" ? "见芽 OPC 实景教室第一视角" : "见芽 OPC 教室总览"}
      onDragOver={(e) => {
        if (props.onDropFiles && e.dataTransfer.types.includes("Files")) {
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
        <div className="office-3d-signs">
          {roles.map((role) => (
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
              {role.name}
              {connected && stateLabel[role.status] && <small>{stateLabel[role.status]}</small>}
            </button>
          ))}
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
                aria-hidden="true"
              >
                <span>{zone.label}</span>
                {props.layoutEditMode ? <small>拖移</small> : <small>{count} 条</small>}
              </div>
            );
          })}
        </div>
        {view === "first" && nearby && !blocked && (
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
              <strong>松手交给见芽伙伴</strong>
              <span>照片、视频或录音将直接进入观察整理</span>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
