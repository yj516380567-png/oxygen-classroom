import * as T from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import {
  archiveLinenGrain,
  boucleBump,
  classroomCircleRugTexture,
  corkGrain,
  feltBump,
  oakBump,
  oakGrain,
  oakRoughness,
  paperGrain,
  playMatTexture,
  sunbeamTexture,
  walnutHerringbone,
} from "./officeFinish";
import { buildGarden, gardenGrass } from "./officeGarden";
import { buildPlayground, playgroundDoorView, playgroundYard } from "./officePlayground";
import { mountGlbSlot, type GlbAnimController, type GlbSlotId } from "./officeGlbLoader";
import { deskPainter, liveSurface, text } from "./officeSurfaces";
import {
  officePartners,
  type FeltPin,
  type LightingMood,
  type SceneSnapshot,
  type SpaceObject,
  type SpacePlace,
  teacherArchives,
  type WorkflowStep,
  workflowSteps,
  workflowValues,
} from "./officeData";
import {
  type ClassroomZoneId,
  DEFAULT_ZONES,
  type SpatialAnalytics,
  type SpatialLens,
  type ZoneLayoutItem,
} from "./spatialIntelligence";

export type GhostPinDraft = {
  kind: FeltPin["kind"];
  title: string;
  body: string;
  color: string;
  scale?: number;
  imageUrl?: string;
};

type Position = { x: number; z: number };
type Blocker = Position & { width: number; depth: number; yaw?: number };
type Station = Position & { name: string; color: number; asset: string; hair: number; style: string };

function rotateOffset(x: number, z: number, yaw: number): Position {
  const cos = Math.cos(yaw);
  const sin = Math.sin(yaw);
  return { x: x * cos + z * sin, z: z * cos - x * sin };
}

// Streamlined 4 Core Merged Skill Staff seated cleanly at the ONE rear-center oak studio table (zero clipping!)
// (Legacy role keys preserved for backward-compatible handoff/state mapping; only CORE_FOUR_BUDDY_IDS render in 3D!)
export const CORE_FOUR_BUDDY_IDS = new Set<string>(officePartners.map((partner) => partner.roleId));
export const CORE_SKILL_NAMES: Record<string, string> = Object.fromEntries(
  officePartners.map((partner) => [partner.roleId, partner.name]),
);

export const reviewStation = { x: 0.35, z: -1.45 };

export const stations: Record<string, Station> = {
  media: { x: 0.89, z: -2.21, name: "观察记录员", color: 0xcab8a0, asset: "camera", hair: 0x5c4534, style: "curly" },
  notice: { x: 0.89, z: -2.21, name: "观察记录员", color: 0xc29378, asset: "book", hair: 0x73543e, style: "bob" },
  recognize: { x: 0.89, z: -0.69, name: "成长解读官", color: 0x95a898, asset: "compass", hair: 0x695a4e, style: "glasses" },
  respond: { x: 0.89, z: -0.69, name: "成长解读官", color: 0xd3b58c, asset: "plant", hair: 0x543e30, style: "pony" },
  assemble: { x: -0.19, z: -2.21, name: "教研与档案管家", color: 0x8ea298, asset: "tray", hair: 0x4b3b30, style: "glasses" },
  daily: { x: -0.19, z: -0.69, name: "照护与家园助手", color: 0xcfb4a5, asset: "diary", hair: 0x674e3d, style: "clip" },
  research: { x: -0.19, z: -2.21, name: "教研与档案管家", color: 0xaab2a5, asset: "charts", hair: 0x5d4c3f, style: "streak" },
  coordinator: { x: -0.19, z: -2.21, name: "教研与档案管家", color: 0x869e87, asset: "clipboard", hair: 0x554032, style: "neat" },
};

/** Eye-level indoor entry framing 7 zones & looking straight out through the open south terrace doors! */
export const entryPosition = { x: -3.25, z: 3.15, yaw: 0.58 };
export const archiveViewPosition = { x: 0.55, z: -2.05, yaw: 0 };
export const feltViewPosition = { x: 0.45, z: -1.85, yaw: Math.PI / 2, pitch: 0.02 };
export const leftFeltViewPosition = { x: -0.35, z: 0.25, yaw: -Math.PI / 2, pitch: 0.02 };
export const tvViewPosition = { x: 2.55, z: 3.55, yaw: Math.PI / 2, pitch: -0.02 };
export const roundtableViewPosition = { x: -1.55, z: 1.55, yaw: 0.62, pitch: -0.12 };
export const outdoorViewPosition = playgroundDoorView;
export const zoneCameraPoses: Record<ClassroomZoneId, { x: number; z: number; yaw: number; pitch: number }> = {
  reading: { x: 2.25, z: 3.25, yaw: 2.35, pitch: -0.10 },
  blocks: { x: -1.25, z: 1.75, yaw: -2.35, pitch: -0.14 },
  art: { x: -1.75, z: 0.45, yaw: -1.65, pitch: -0.10 },
  puzzle: { x: -1.85, z: -1.75, yaw: -1.92, pitch: -0.14 },
  performance: { x: 2.15, z: -1.25, yaw: 1.92, pitch: -0.10 },
  dramatic: { x: 1.75, z: 1.65, yaw: 1.68, pitch: -0.10 },
  sports: { x: -0.35, z: 4.55, yaw: Math.PI, pitch: -0.08 },
  review: { x: -1.55, z: 1.55, yaw: 0.62, pitch: -0.12 },
};
export const dioramaPose = {
  position: { x: -10.4, y: 15.6, z: 20.6 },
  target: { x: 0.25, y: 0.45, z: 2.35 },
};

const joint = { x: 0.35, z: -1.45 };
// Exact seated facing yaw toward the rear-center 4-seat oak studio table
const buddyYaw: Record<string, number> = {
  media: 0,
  notice: 0, // Seated on -Z side of studio table, facing +Z toward table
  recognize: Math.PI, // Seated on +Z side of studio table, facing -Z toward table
  respond: Math.PI,
  assemble: 0,
  daily: Math.PI, // Seated on +Z side of studio table, facing -Z toward table
  research: 0,
  coordinator: 0, // Seated on -Z side of studio table, facing +Z toward table
};

const pale = 0xe8d4b5;
const cream = 0xfaf6ee;
const trim = 0xb99d7a;
const compassColors = [0xd5936a, 0xe2b775, 0x8ca684, 0x83a4a4, 0x8c95b4, 0xb08b9f];
const skinColors = [0xf0c9ad, 0xe8bea0, 0xf2ceb3, 0xe7bb9c, 0xdfb292, 0xebc3a6, 0xdcb091, 0xe6bca0];
const fullWidth = 12.7;
const fullDepth = 14.0;
const wallHeight = 3.74;
const room = { left: -fullWidth / 2, right: fullWidth / 2, back: -fullDepth / 2, front: fullDepth / 2 };
const bounds = { left: room.left + 0.26, right: room.right - 0.26, back: room.back + 0.26, front: room.front - 0.26 };
// Continuous unbroken floor-to-ceiling glass Archive Room facade (NO ugly middle U-shaped notch!)
const utility = { left: -3.35, right: 4.45, front: -4.22, doorLeft: -0.20, doorRight: 1.30 };
const entries = [[-5.98, -4.35], [4.63, 6.13]] as const;
const windows = [[-6.03, -0.60], [0.13, 4.34]] as const;

function roundTop(width: number, height: number, radius: number) {
  const shape = new T.Shape();
  const edge = width / 2;
  shape.moveTo(-edge, 0);
  shape.lineTo(edge, 0);
  shape.lineTo(edge, height - radius);
  shape.quadraticCurveTo(edge, height, edge - radius, height);
  shape.lineTo(-edge + radius, height);
  shape.quadraticCurveTo(-edge, height, -edge, height - radius);
  shape.closePath();
  return shape;
}

function distance(a: Position, b: Position) {
  return Math.hypot(a.x - b.x, a.z - b.z);
}

function wrapLines(ctx: CanvasRenderingContext2D, value: string, maxWidth: number, maxLines: number) {
  const lines: string[] = [];
  let line = "";
  for (const ch of Array.from(value.replace(/\s+/g, " ").trim())) {
    if (ctx.measureText(line + ch).width > maxWidth && line) {
      lines.push(line);
      line = ch;
      if (lines.length >= maxLines) break;
    } else {
      line += ch;
    }
  }
  if (line && lines.length < maxLines) lines.push(line);
  if (lines.length === maxLines && value.length > lines.join("").length) {
    lines[maxLines - 1] = lines[maxLines - 1].slice(0, -1) + "…";
  }
  return lines;
}

export function buildOfficeWorld(renderer?: T.WebGLRenderer) {
  const scene = new T.Scene();
  scene.fog = new T.FogExp2(0xf5f3ed, 0.014);

  let envRT: T.WebGLRenderTarget | undefined;
  if (renderer) {
    const pmrem = new T.PMREMGenerator(renderer);
    const roomEnv = new RoomEnvironment();
    try {
      envRT = pmrem.fromScene(roomEnv, 0.04);
      scene.environment = envRT.texture;
      scene.environmentIntensity = 0.42;
    } finally {
      roomEnv.dispose();
      pmrem.dispose();
    }
  }

  const materials = new Map<string, T.MeshStandardMaterial>();
  const geometries = new Map<string, T.BufferGeometry>();

  // Direction A sunlit architectural key/fill lighting + streamlined single amber Archive Gallery light!
  const hemi = new T.HemisphereLight(0xfcf7ee, 0xb89f82, 0.92);
  const sun = new T.DirectionalLight(0xffecd0, 2.85);
  sun.position.set(4.8, 8.4, 14.2);
  sun.castShadow = true;
  // 1024x1024 PCFShadowMap baked on demand: crisp warm sunlight at ~1/4 shadow GPU cost!
  sun.shadow.mapSize.set(1024, 1024);
  Object.assign(sun.shadow.camera, { left: -14.5, right: 13.5, top: 16.5, bottom: -11.5, near: 0.1, far: 42 });
  sun.shadow.normalBias = 0.025;
  sun.shadow.bias = -0.00022;
  sun.shadow.radius = 2.0;

  const bounce = new T.DirectionalLight(0xd9e6f0, 0.44);
  bounce.position.set(-7.5, 5.8, -5.5);

  // Evening-only room fill lights (disabled during daytime to cut PBR fragment shader light count from 7 -> 4!)
  const warmCenter = new T.PointLight(0xffdcb0, 0.34, 13, 1.6);
  warmCenter.position.set(0.2, 3.0, 1.5);
  warmCenter.visible = false;
  // Single centered 2900K pure creamy warm-white museum light illuminating the Archive Gallery (zero orange/yellow cast!)
  const warmArchive = new T.PointLight(0xfff0d6, 1.32, 10.2, 1.5);
  warmArchive.position.set(0.65, 2.75, -5.45);
  const warmFelt = new T.PointLight(0xffe0b2, 0.36, 9.5, 1.6);
  warmFelt.position.set(4.5, 2.55, 0.4);
  warmFelt.visible = false;

  scene.add(hemi, sun, bounce, warmCenter, warmArchive, warmFelt);

  let shadowDirty = true;
  const markShadowDirty = () => {
    shadowDirty = true;
  };
  const consumeShadowDirty = () => {
    if (!shadowDirty) return false;
    shadowDirty = false;
    return true;
  };

  // Shared 16-triangle invisible hit-proxy assets so hovering/clicking NEVER CPU-raycasts 700k GLB triangles!
  const hitProxyMat = new T.MeshBasicMaterial({
    transparent: true,
    opacity: 0,
    depthWrite: false,
    colorWrite: false,
  });
  const buddyHitGeo = new T.CylinderGeometry(0.32, 0.32, 1.52, 8);
  const roundTableHitGeo = new T.CylinderGeometry(0.74, 0.74, 0.52, 8);

  const camera = new T.OrthographicCamera(-14.6, 14.6, 8.2125, -8.2125, 0.1, 100);
  camera.position.set(0, 26, 12.96);
  camera.lookAt(0, 0.13, 0.96);
  camera.updateMatrixWorld();

  const mat = (color: number, roughness = 0.84, metalness = 0.02) => {
    const key = `${color}:${roughness}:${metalness}`;
    if (!materials.has(key)) {
      materials.set(key, new T.MeshStandardMaterial({ color, roughness, metalness }));
    }
    return materials.get(key)!;
  };

  const mesh = (
    geometry: T.BufferGeometry,
    color: number,
    parent: T.Object3D,
    x: number,
    y: number,
    z: number,
    roughness = 0.84,
    metalness = 0.02,
  ) => {
    const object = new T.Mesh(geometry, mat(color, roughness, metalness));
    object.position.set(x, y, z);
    parent.add(object);
    return object;
  };

  function box(
    parent: T.Object3D,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    color: number,
    bevel = 0,
    roughness = 0.84,
    metalness = 0.02,
  ) {
    const key = ["box", w, h, d, bevel].join(":");
    if (!geometries.has(key)) {
      geometries.set(key, bevel ? new RoundedBoxGeometry(w, h, d, 2, bevel) : new T.BoxGeometry(w, h, d));
    }
    return mesh(geometries.get(key)!, color, parent, x, y, z, roughness, metalness);
  }

  function cylinder(
    parent: T.Object3D,
    x: number,
    y: number,
    z: number,
    rt: number,
    rb: number,
    h: number,
    color: number,
    sides = 20,
    roughness = 0.82,
    metalness = 0.02,
  ) {
    const key = ["cylinder", rt, rb, h, sides].join(":");
    if (!geometries.has(key)) geometries.set(key, new T.CylinderGeometry(rt, rb, h, sides));
    return mesh(geometries.get(key)!, color, parent, x, y, z, roughness, metalness);
  }

  function sphere(
    parent: T.Object3D,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    color: number,
    roughness = 0.56,
    metalness = 0.02,
  ) {
    if (!geometries.has("sphere")) geometries.set("sphere", new T.SphereGeometry(1, 20, 15));
    const object = mesh(geometries.get("sphere")!, color, parent, x, y, z, roughness, metalness);
    object.scale.set(w, h, d);
    return object;
  }

  function ring(
    parent: T.Object3D,
    x: number,
    y: number,
    z: number,
    r: number,
    tube: number,
    color: number,
    roughness = 0.5,
    metalness = 0.12,
  ) {
    const key = ["ring", r, tube].join(":");
    if (!geometries.has(key)) geometries.set(key, new T.TorusGeometry(r, tube, 10, 36));
    return mesh(geometries.get(key)!, color, parent, x, y, z, roughness, metalness);
  }

  const blockers: Blocker[] = [];
  const block = (x: number, z: number, width: number, depth: number) => blockers.push({ x, z, width, depth });
  const ceiling = new T.Group();
  const cutawayWalls = new T.Group();
  const cutawayDetails = new T.Group();
  const outside = new T.Group();
  scene.add(ceiling, cutawayWalls, cutawayDetails, outside);

  const dataTargets = new Map<T.Object3D, SpaceObject>();
  const anchors = new Map<SpacePlace, T.Vector3>();
  const surfaces: ReturnType<typeof liveSurface>[] = [];
  const monitors = new Map<string, ReturnType<typeof liveSurface>>();

  function label(
    parent: T.Object3D,
    width: number,
    height: number,
    x: number,
    y: number,
    z: number,
    transparent = false,
    resolution: [number, number] = [320, 176],
  ) {
    const surface = liveSurface(...resolution, new T.PlaneGeometry(width, height), transparent);
    surface.mesh.position.set(x, y, z);
    parent.add(surface.mesh);
    surfaces.push(surface);
    return surface;
  }

  const glbAbort = new AbortController();
  const oak = oakGrain();
  const oakBumpTex = oakBump();
  const oakRoughTex = oakRoughness();
  const walnutTex = walnutHerringbone();
  const cork = corkGrain();
  const corkBumpTex = feltBump();
  const boucleBumpTex = boucleBump();
  const sunbeamTex = sunbeamTexture();
  const circleRugTex = classroomCircleRugTexture();
  const playMatTex = playMatTexture();
  const paper = paperGrain();
  const gardenGrassTex = gardenGrass();
  const lawnGrassTex = gardenGrassTex.clone();
  lawnGrassTex.repeat.set(3.25, 1.45);

  // Tactile PBR materials calibrated to real classroom.jpg & style-reference.png (pale blonde birch + warm camel felt)!
  const woodFinish = new T.MeshStandardMaterial({
    map: oak,
    bumpMap: oakBumpTex,
    bumpScale: 0.011,
    roughnessMap: oakRoughTex,
    color: 0xeae0cf,
    roughness: 0.42,
    metalness: 0.02,
  });
  const floorFinish = new T.MeshStandardMaterial({
    map: oak,
    bumpMap: oakBumpTex,
    bumpScale: 0.016,
    roughnessMap: oakRoughTex,
    color: 0xf1ebe0,
    roughness: 0.44,
    metalness: 0.03,
  });
  const walnutFloorFinish = new T.MeshStandardMaterial({
    map: walnutTex,
    bumpMap: oakBumpTex,
    bumpScale: 0.014,
    color: 0xf4ece0,
    roughness: 0.40,
    metalness: 0.03,
  });
  const corkFinish = new T.MeshStandardMaterial({
    map: cork,
    bumpMap: corkBumpTex,
    bumpScale: 0.024,
    roughness: 0.94,
    metalness: 0,
  });
  const boucleSageMat = new T.MeshStandardMaterial({
    color: 0x99bea6,
    bumpMap: boucleBumpTex,
    bumpScale: 0.018,
    roughness: 0.88,
    metalness: 0,
  });
  const boucleCreamMat = new T.MeshStandardMaterial({
    color: 0xf2ece0,
    bumpMap: boucleBumpTex,
    bumpScale: 0.018,
    roughness: 0.88,
    metalness: 0,
  });
  const circleRugMat = new T.MeshStandardMaterial({
    map: circleRugTex,
    transparent: true,
    roughness: 0.92,
    metalness: 0,
  });
  const playMatMat = new T.MeshStandardMaterial({
    map: playMatTex,
    roughness: 0.88,
    metalness: 0,
  });
  const notebookPaper = new T.MeshStandardMaterial({ map: paper, color: 0xfefcf6, roughness: 0.94 });
  const glass = new T.MeshPhysicalMaterial({
    color: 0xdff0f4,
    transparent: true,
    opacity: 0.11,
    roughness: 0.06,
    metalness: 0.06,
    depthWrite: false,
    side: T.DoubleSide,
  });
  const glassGlint = new T.MeshBasicMaterial({
    color: 0xffffff,
    transparent: true,
    opacity: 0.16,
    depthWrite: false,
    side: T.DoubleSide,
    toneMapped: false,
  });
  const archiveLinenTex = archiveLinenGrain();
  const archiveLinenMat = new T.MeshStandardMaterial({
    map: archiveLinenTex,
    roughness: 0.90,
    metalness: 0.0,
  });

  const lampGlow = new T.MeshStandardMaterial({
    color: 0xfffaf0,
    emissive: 0xfff2dd,
    emissiveIntensity: 1.28,
    roughness: 0.85,
  });
  const coveCanvas = document.createElement("canvas");
  coveCanvas.width = coveCanvas.height = 256;
  const coveContext = coveCanvas.getContext("2d")!;
  const spill = coveContext.createImageData(256, 256);
  for (let y = 0; y < 256; y++) for (let x = 0; x < 256; x++) {
    const distance = Math.min(Math.min(x, 255 - x) * fullWidth, Math.min(y, 255 - y) * fullDepth) / 255;
    const offset = (y * 256 + x) * 4;
    spill.data[offset] = 255;
    spill.data[offset + 1] = 226;
    spill.data[offset + 2] = 187;
    const fadeIn = T.MathUtils.smoothstep(distance, 0, 0.19);
    spill.data[offset + 3] = Math.round(182 * fadeIn * Math.exp(-2.0 * distance));
  }
  coveContext.putImageData(spill, 0, 0);
  const coveTex = new T.CanvasTexture(coveCanvas);
  coveTex.colorSpace = T.SRGBColorSpace;
  const coveWash = new T.MeshBasicMaterial({
    map: coveTex,
    transparent: true,
    depthWrite: false,
    opacity: 0.72,
    blending: T.AdditiveBlending,
  });
  // True 2900K crisp creamy warm-white architectural LED strip (zero orange/honey-amber yellow!)
  const archiveLedGlow = new T.MeshStandardMaterial({
    color: 0xfff9ee,
    emissive: 0xffeccf,
    emissiveIntensity: 1.75,
    roughness: 0.45,
  });
  // Subtle recessed architectural wood-shadow reveal channel
  const ledChannelMat = new T.MeshStandardMaterial({
    color: 0x9b8871,
    roughness: 0.76,
    metalness: 0.12,
  });
  const amberOrbMat = new T.MeshStandardMaterial({
    color: 0xfff8ec,
    emissive: 0xffeece,
    emissiveIntensity: 1.32,
    roughness: 0.28,
    metalness: 0.04,
  });
  const ceilingFinish = new T.MeshStandardMaterial({ color: 0xfbf9f4, roughness: 0.90, metalness: 0 });

  // Pure 2900K Soft Creamy Warm-White Grazing Falloff (matching approved Archive Room 2900K render — zero muddy yellow/amber!)
  const ledWashCanvas = document.createElement("canvas");
  ledWashCanvas.width = 16;
  ledWashCanvas.height = 128;
  const ledWashCtx = ledWashCanvas.getContext("2d")!;
  const ledGrad = ledWashCtx.createLinearGradient(0, 0, 0, 128);
  ledGrad.addColorStop(0.0, "rgba(255, 248, 232, 0.76)");
  ledGrad.addColorStop(0.14, "rgba(255, 245, 224, 0.44)");
  ledGrad.addColorStop(0.42, "rgba(255, 242, 218, 0.16)");
  ledGrad.addColorStop(0.75, "rgba(255, 240, 214, 0.03)");
  ledGrad.addColorStop(1.0, "rgba(255, 240, 214, 0.0)");
  ledWashCtx.fillStyle = ledGrad;
  ledWashCtx.fillRect(0, 0, 16, 128);
  const ledWashTex = new T.CanvasTexture(ledWashCanvas);
  ledWashTex.colorSpace = T.SRGBColorSpace;
  const ledWashMat = new T.MeshBasicMaterial({
    map: ledWashTex,
    transparent: true,
    opacity: 0.80,
    depthWrite: false,
    side: T.DoubleSide,
    blending: T.NormalBlending,
  });

  // Subtle neutral-warm lower compartment ambient shadow vignette so upper 2900K LED halo pops realistically
  const shelfShadeCanvas = document.createElement("canvas");
  shelfShadeCanvas.width = 16;
  shelfShadeCanvas.height = 64;
  const shelfShadeCtx = shelfShadeCanvas.getContext("2d")!;
  const shadeGrad = shelfShadeCtx.createLinearGradient(0, 0, 0, 64);
  shadeGrad.addColorStop(0.0, "rgba(64, 54, 42, 0.0)");
  shadeGrad.addColorStop(0.58, "rgba(64, 54, 42, 0.08)");
  shadeGrad.addColorStop(1.0, "rgba(54, 44, 34, 0.22)");
  shelfShadeCtx.fillStyle = shadeGrad;
  shelfShadeCtx.fillRect(0, 0, 16, 64);
  const shelfShadeTex = new T.CanvasTexture(shelfShadeCanvas);
  shelfShadeTex.colorSpace = T.SRGBColorSpace;
  const shelfShadeMat = new T.MeshBasicMaterial({
    map: shelfShadeTex,
    transparent: true,
    opacity: 0.78,
    depthWrite: false,
    side: T.DoubleSide,
  });

  // Pure 2900K creamy-white radial soft architectural halo (zero orange/yellow tint!)
  const haloCanvas = document.createElement("canvas");
  haloCanvas.width = 128;
  haloCanvas.height = 128;
  const haloCtx = haloCanvas.getContext("2d")!;
  const haloGrad = haloCtx.createRadialGradient(64, 64, 24, 64, 64, 64);
  haloGrad.addColorStop(0.0, "rgba(255, 247, 230, 0.34)");
  haloGrad.addColorStop(0.55, "rgba(255, 243, 222, 0.12)");
  haloGrad.addColorStop(1.0, "rgba(255, 243, 222, 0.0)");
  haloCtx.fillStyle = haloGrad;
  haloCtx.fillRect(0, 0, 128, 128);
  const haloTex = new T.CanvasTexture(haloCanvas);
  haloTex.colorSpace = T.SRGBColorSpace;
  const ledHaloMat = new T.MeshBasicMaterial({
    map: haloTex,
    transparent: true,
    opacity: 0.54,
    depthWrite: false,
    side: T.DoubleSide,
    blending: T.NormalBlending,
  });
  const compassHaloMat = new T.MeshBasicMaterial({
    map: haloTex,
    transparent: true,
    opacity: 0.48,
    depthWrite: false,
    side: T.DoubleSide,
    blending: T.NormalBlending,
  });

  function addLedWash(
    parent: T.Object3D,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    opts: { flipY?: boolean; rotY?: number } = {},
  ) {
    const wash = new T.Mesh(plane, ledWashMat);
    wash.position.set(x, y, z);
    wash.scale.set(w, opts.flipY ? -h : h, 1);
    if (opts.rotY) wash.rotation.y = opts.rotY;
    wash.raycast = () => {};
    parent.add(wash);
    return wash;
  }

  // Soft floor contact shadows
  const shadowCanvas = document.createElement("canvas");
  shadowCanvas.width = 64;
  shadowCanvas.height = 64;
  const shadowContext = shadowCanvas.getContext("2d")!;
  const gradient = shadowContext.createRadialGradient(32, 32, 3, 32, 32, 31);
  gradient.addColorStop(0, "rgba(42, 36, 30, 0.34)");
  gradient.addColorStop(0.52, "rgba(52, 44, 36, 0.15)");
  gradient.addColorStop(1, "rgba(52, 44, 36, 0)");
  shadowContext.fillStyle = gradient;
  shadowContext.fillRect(0, 0, 64, 64);
  const shadowMap = new T.CanvasTexture(shadowCanvas);
  const shadowMat = new T.MeshBasicMaterial({
    map: shadowMap,
    transparent: true,
    depthWrite: false,
    opacity: 0.55,
    polygonOffset: true,
    polygonOffsetFactor: -2,
  });

  const plane = new T.PlaneGeometry(1, 1);
  function shadow(parent: T.Object3D, x: number, z: number, w: number, d: number) {
    const object = new T.Mesh(plane, shadowMat);
    object.rotation.x = -Math.PI / 2;
    object.position.set(x, 0.017, z);
    object.scale.set(w, d, 1);
    parent.add(object);
  }

  // Architectural plinth base (looks crisp & museum-like in miniature diorama view!)
  box(scene, 0, -0.34, 0, fullWidth + 0.52, 0.44, fullDepth + 0.52, 0xe8e4da, 0.10, 0.86);
  box(scene, 0, -0.10, 0, fullWidth + 0.22, 0.20, fullDepth + 0.22, 0xd8c3a5, 0.06, 0.62);

  // Clean sunlit Direction-A warm oak plank flooring (NO round carpet!)
  const boards = new T.InstancedMesh(new T.BoxGeometry(1, 0.03, 1), floorFinish, 180);
  const plankPalette = [0xdfc9aa, 0xe6d3b7, 0xd8bf9d, 0xe1cca9, 0xe4d0b2, 0xd9c1a0, 0xe8d6bc, 0xdec7a6];
  let count = 0;
  const dummy = new T.Object3D();
  for (let row = 0; row < 30; row++) {
    const z = -fullDepth / 2 + (row + 0.5) * (fullDepth / 30);
    for (let start = -fullWidth / 2; start < fullWidth / 2 - 0.01; ) {
      const stop = Math.min(fullWidth / 2, start + (start === -fullWidth / 2 ? [2.3, 3.5, 1.5, 2.8][row % 4] : 3.4));
      dummy.position.set((start + stop) / 2, 0, z);
      dummy.scale.set(stop - start - 0.008, 1, fullDepth / 30 - 0.007);
      dummy.updateMatrix();
      boards.setMatrixAt(count, dummy.matrix);
      boards.setColorAt(count, new T.Color(plankPalette[(row * 13 + count * 11) % plankPalette.length]));
      count++;
      start = stop;
    }
  }
  boards.count = count;
  boards.receiveShadow = true;
  scene.add(boards);

  // Diagonal afternoon sunbeams cast on the oak floor from the two arched windows
  const sunPatchMat = new T.MeshBasicMaterial({
    color: 0xfff2d2,
    transparent: true,
    opacity: 0.22,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
  });
  const sunPatches: T.Mesh[] = [];
  for (const [wx, wz, ww, wd] of [
    [-3.1, 4.75, 4.4, 3.0],
    [2.1, 4.85, 3.5, 2.9],
  ] as const) {
    const patch = new T.Mesh(plane, sunPatchMat);
    patch.rotation.set(-Math.PI / 2, 0, -0.22);
    patch.position.set(wx, 0.019, wz);
    patch.scale.set(ww, wd, 1);
    scene.add(patch);
    sunPatches.push(patch);
  }

  // Soft angled volumetric-feel afternoon sunbeams streaming from the south arched windows!
  const sunBeamMat = new T.MeshBasicMaterial({
    map: sunbeamTex,
    color: 0xfff0cc,
    transparent: true,
    opacity: 0.22,
    depthWrite: false,
    blending: T.AdditiveBlending,
    side: T.DoubleSide,
  });
  for (const [bx, bw] of [
    [-3.45, 2.1],
    [-1.45, 1.8],
    [2.15, 2.2],
  ] as const) {
    const beam = new T.Mesh(plane, sunBeamMat);
    beam.position.set(bx, 1.65, 5.15);
    beam.rotation.set(-0.56, -0.14, 0.08);
    beam.scale.set(bw, 3.6, 1);
    beam.renderOrder = 2;
    scene.add(beam);
  }

  // Signature classroom.jpg centerpiece: large circular cream rug beneath the indoor physical-play zone!
  const circleRug = new T.Mesh(new T.CircleGeometry(1.58, 64), circleRugMat);
  circleRug.rotation.x = -Math.PI / 2;
  circleRug.position.set(-0.25, 0.014, 4.95);
  circleRug.receiveShadow = true;
  scene.add(circleRug);

  // Soft checkered cream-and-oatmeal cushioned play mat beneath the right felt wave wall (from classroom.jpg!)
  const playMat = new T.Mesh(new T.BoxGeometry(2.15, 0.024, 4.65), playMatMat);
  playMat.position.set(room.right - 1.16, 0.012, 2.25);
  playMat.receiveShadow = true;
  scene.add(playMat);

  // Cozy canvas reading teepee tent in the sunlit front-right arched window corner (from classroom.jpg!)
  const teepee = new T.Group();
  teepee.position.set(5.36, 0.024, 4.48);
  teepee.rotation.y = -2.28;
  scene.add(teepee);
  shadow(teepee, 0, 0, 1.35, 1.35);
  const teepeeProc = new T.Group();
  teepee.add(teepeeProc);
  const tentCone = cylinder(teepeeProc, 0, 0.72, 0, 0.06, 0.56, 1.44, 0xf5f0e4, 6, 0.86);
  tentCone.castShadow = true;
  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI) / 2 + 0.4;
    const pole = cylinder(teepeeProc, Math.cos(a) * 0.24, 0.84, Math.sin(a) * 0.24, 0.014, 0.018, 1.72, 0xd8be96, 8, 0.52);
    pole.rotation.z = Math.cos(a) * 0.28;
    pole.rotation.x = -Math.sin(a) * 0.28;
  }
  mountGlbSlot("teepee_tent", teepee, {
    targetHeight: 1.56,
    targetWidth: 1.24,
    placeholders: [teepeeProc],
    signal: glbAbort.signal,
    onMounted: markShadowDirty,
  });
  block(5.36, 4.48, 1.15, 1.15);

  // Sleek white upright kindergarten piano along the rear felt wave wall (from classroom.jpg!)
  const pianoGroup = new T.Group();
  pianoGroup.position.set(5.86, 0, -2.55);
  pianoGroup.rotation.y = -Math.PI / 2;
  scene.add(pianoGroup);
  shadow(pianoGroup, 0, 0, 1.35, 0.78);
  const pianoProc = new T.Group();
  pianoGroup.add(pianoProc);
  box(pianoProc, 0, 0.50, -0.06, 1.22, 1.00, 0.36, 0xf7f5ef, 0.018, 0.34).castShadow = true;
  box(pianoProc, 0, 0.66, 0.14, 1.18, 0.08, 0.22, 0xf7f5ef, 0.012, 0.34);
  box(pianoProc, 0, 0.71, 0.16, 1.06, 0.018, 0.14, 0x26292b, 0.004, 0.42);
  box(pianoProc, 0, 0.42, 0.46, 0.62, 0.05, 0.28, 0xf7f5ef, 0.012, 0.36);
  mountGlbSlot("piano", pianoGroup, {
    targetHeight: 1.04,
    targetWidth: 1.28,
    yawOffset: -Math.PI / 2,
    placeholders: [pianoProc],
    signal: glbAbort.signal,
    onMounted: markShadowDirty,
  });
  block(5.86, -2.55, 0.68, 1.32);

  // Interactive Tap-to-Walk floor ripple ring
  const walkRingMat = new T.MeshBasicMaterial({
    color: 0x3b7a57,
    transparent: true,
    opacity: 0,
    depthWrite: false,
    side: T.DoubleSide,
  });
  const walkRing = new T.Mesh(new T.RingGeometry(0.18, 0.25, 36), walkRingMat);
  walkRing.rotation.x = -Math.PI / 2;
  walkRing.position.set(0, 0.026, 0);
  walkRing.visible = false;
  scene.add(walkRing);
  let walkRingStart = 0;
  function triggerWalkRing(x: number, z: number, now: number) {
    walkRing.position.set(x, 0.026, z);
    walkRing.scale.setScalar(0.5);
    walkRing.visible = true;
    walkRingStart = now;
  }

  // Exterior & interior perimeter walls
  const wallThickness = 0.19;
  function wallRun(
    parent: T.Object3D,
    start: number,
    end: number,
    at: number,
    alongX: boolean,
    height: number,
    color: number,
    base = 0,
  ) {
    const length = end - start;
    const center = (start + end) / 2;
    const wall = box(
      parent,
      alongX ? center : at,
      base + height / 2,
      alongX ? at : center,
      alongX ? length : wallThickness,
      height,
      alongX ? wallThickness : length,
      color,
      0.018,
      0.90,
    );
    wall.receiveShadow = true;
    return wall;
  }

  // Left wall stays in cutawayWalls (hidden in diorama cutaway); Right & Back walls stay ALWAYS visible in diorama + first-person!
  wallRun(cutawayWalls, room.back, room.front, room.left, false, wallHeight, cream);
  wallRun(cutawayDetails, room.back, room.front, room.left, false, 0.24, 0xe5dac8);
  wallRun(cutawayWalls, room.back + 0.12, room.front - 0.12, room.left * 0.982, false, 0.14, 0xdcc5a4);

  wallRun(scene, room.back, room.front, room.right, false, wallHeight, cream);
  wallRun(scene, room.back + 0.12, room.front - 0.12, room.right * 0.982, false, 0.14, 0xdcc5a4);

  const backWalls = [
    [room.left, entries[0][0]],
    [entries[0][1], entries[1][0]],
    [entries[1][1], room.right],
  ];
  for (const [a, b] of backWalls) {
    wallRun(scene, a, b, room.back, true, wallHeight, cream);
  }
  for (const [a, b] of entries) {
    const width = b - a;
    const x = (a + b) / 2;
    wallRun(scene, a, b, room.back, true, wallHeight - 2.52, cream, 2.52);
    // Light pale natural birch classroom doors with warm frosted glass panels (matching approved render!)
    for (const edge of [a, b]) box(scene, edge, 1.26, room.back, 0.085, 2.52, 0.26, 0xdac09c, 0.012, 0.48);
    box(scene, x, 2.48, room.back, width + 0.10, 0.105, 0.26, 0xdac09c, 0.014, 0.48);
    box(scene, x, 1.24, room.back + 0.02, width - 0.06, 2.42, 0.06, 0xe8d5b8, 0.02, 0.52);
    for (const side of [-0.34, 0.34]) {
      box(scene, x + side, 1.38, room.back + 0.055, 0.42, 1.56, 0.018, 0xf8f6f0, 0.04, 0.22);
    }
    box(scene, x, 0.019, room.back + 0.05, width, 0.018, 0.32, 0xdfd3c0, 0.008);
    const hall = box(outside, x, 1.70, room.back - 0.82, width + 0.35, 3.4, 0.16, 0xf5f0e6, 0.024);
    hall.receiveShadow = true;
    for (const edge of [a - 0.15, b + 0.15]) box(outside, edge, 1.70, room.back - 0.43, 0.16, 3.4, 0.87, cream, 0.018);
    box(outside, x, -0.065, room.back - 0.45, width + 0.33, 0.125, 1.03, 0xe3dacb, 0.015);
    box(outside, x, 3.37, room.back - 0.43, width + 0.38, 0.11, 0.90, cream, 0.018);
  }

  // =========================================================================
  // HARMONIZED SUNLIT NORDIC OAK & TRAVERTINE ARCHIVE GALLERY (暖木光影幼儿档案室)
  // =========================================================================
  const archiveFrame = 0xc4a882; // Sunlit pale champagne-birch mullions matching window & door woodwork!
  const brassAccent = 0xd6b77d; // Satin champagne brushed brass accents
  const archiveWidth = utility.right - utility.left;
  const archiveCenterX = (utility.left + utility.right) / 2;
  const doorway = (utility.doorLeft + utility.doorRight) / 2;

  // Sunlit toasted-oak herringbone parquet floor defining a bespoke curated gallery zone
  const archiveFloor = box(scene, archiveCenterX, 0.021, -5.60, archiveWidth - 0.08, 0.018, 2.74, 0xffffff, 0.004, 0.36, 0.04);
  archiveFloor.material = walnutFloorFinish;
  archiveFloor.receiveShadow = true;

  // Warm oatmeal-taupe gallery backdrop + full-height vertical fluted oak slat columns between ALL 4 bays (matching approved 2900K render!)
  box(scene, archiveCenterX, 1.85, room.back + 0.12, archiveWidth - 0.14, 3.68, 0.08, 0xd8cab6, 0.01, 0.88).receiveShadow = true;
  box(scene, utility.left + 0.11, 1.85, -5.60, 0.08, 3.68, 2.72, 0xeae4da, 0.01, 0.88);
  box(scene, utility.right - 0.11, 1.85, -5.60, 0.08, 3.68, 2.72, 0xeae4da, 0.01, 0.88);
  // Subtle vertical fluted natural-oak acoustic slats lining both side walls
  for (let sz = -6.78; sz <= -4.44; sz += 0.14) {
    box(scene, utility.left + 0.165, 1.72, sz, 0.026, 3.28, 0.052, 0xd4b996, 0.006, 0.48);
    box(scene, utility.right - 0.165, 1.72, sz, 0.026, 3.28, 0.052, 0xd4b996, 0.006, 0.48);
  }
  // 5 Full-height vertical fluted pale-birch slat columns framing the 4 museum archive bays (exact 1:1 layout from approved 2900K render!)
  for (const colCenterX of [-3.08, -1.20, 0.68, 2.56, 4.33]) {
    const slatCount = colCenterX === 4.33 || colCenterX === -3.08 ? 3 : 5;
    const spanW = slatCount === 5 ? 0.24 : 0.14;
    // Recessed shadow backing strip behind the vertical oak flutes
    box(scene, colCenterX, 1.70, -6.54, spanW + 0.04, 3.38, 0.24, 0xa89278, 0.004, 0.72);
    for (let s = 0; s < slatCount; s++) {
      const ox = -spanW / 2 + (spanW * s) / (slatCount - 1);
      box(scene, colCenterX + ox, 1.70, -6.43, 0.028, 3.38, 0.055, 0xd8be9a, 0.005, 0.46).castShadow = true;
    }
  }
  // Soft woven oatmeal gallery runner rug with delicate border trim
  box(scene, archiveCenterX, 0.032, -5.22, 4.85, 0.012, 1.48, 0xddd3c2, 0.01, 0.94);
  box(scene, archiveCenterX, 0.034, -5.22, 4.62, 0.010, 1.28, 0xe7dfd1, 0.008, 0.94);
  // Crisp 2900K creamy warm-white recessed ceiling perimeter cove inside Archive Gallery (exact match to approved render!)
  box(scene, archiveCenterX, 3.49, -6.46, archiveWidth - 0.24, 0.020, 0.042, 0x9b8871).material = ledChannelMat;
  box(scene, archiveCenterX, 3.475, -6.44, archiveWidth - 0.26, 0.022, 0.036, 0xfff9ee).material = archiveLedGlow;
  addLedWash(scene, archiveCenterX, 3.24, -6.42, archiveWidth - 0.28, 0.42);
  box(scene, archiveCenterX, 3.475, -4.35, archiveWidth - 0.26, 0.022, 0.036, 0xfff9ee).material = archiveLedGlow;
  box(scene, utility.left + 0.20, 3.475, -5.42, 0.032, 0.020, 2.18, 0xfff9ee).material = archiveLedGlow;
  box(scene, utility.right - 0.20, 3.475, -5.42, 0.032, 0.020, 2.18, 0xfff9ee).material = archiveLedGlow;
  // Crisp 2900K ceiling-edge concealed shadow-reveal LED cove running around the classroom perimeter
  box(scene, 0, 3.455, room.back + 0.155, fullWidth - 0.44, 0.014, 0.024, 0x9b8871).material = ledChannelMat;
  box(scene, 0, 3.438, room.back + 0.165, fullWidth - 0.46, 0.016, 0.022, 0xfff9ee).material = archiveLedGlow;
  addLedWash(scene, -4.75, 3.20, room.back + 0.17, 2.8, 0.38);
  addLedWash(scene, 5.15, 3.20, room.back + 0.17, 2.1, 0.38);
  box(scene, room.right - 0.125, 3.455, 0, 0.024, 0.014, fullDepth - 0.46, 0x9b8871).material = ledChannelMat;
  box(scene, room.right - 0.135, 3.438, 0, 0.022, 0.016, fullDepth - 0.48, 0xfff9ee).material = archiveLedGlow;
  addLedWash(scene, room.right - 0.142, 3.20, 0, fullDepth - 0.56, 0.38, { rotY: -Math.PI / 2 });
  box(cutawayWalls, room.left + 0.125, 3.455, 0, 0.024, 0.014, fullDepth - 0.46, 0x9b8871).material = ledChannelMat;
  box(cutawayWalls, room.left + 0.135, 3.438, 0, 0.022, 0.016, fullDepth - 0.48, 0xfff9ee).material = archiveLedGlow;
  addLedWash(cutawayWalls, room.left + 0.142, 3.20, 0, fullDepth - 0.56, 0.38, { rotY: Math.PI / 2 });
  // Cozy warm reading tent interior glow halo (soft floor bounce only, zero floating cap above poles!)
  const tentHalo = new T.Mesh(plane, ledHaloMat);
  tentHalo.position.set(5.36, 0.04, 4.48);
  tentHalo.rotation.x = -Math.PI / 2;
  tentHalo.scale.set(1.55, 1.55, 1);
  tentHalo.raycast = () => {};
  scene.add(tentHalo);

  function fullGlassWall(a: number, b: number, at: number, alongX: boolean, isDoor = false) {
    const group = new T.Group();
    const length = b - a;
    const center = (a + b) / 2;
    group.position.set(alongX ? center : at, 0, alongX ? at : center);
    group.rotation.y = alongX ? 0 : -Math.PI / 2;
    scene.add(group);
    const sill = 0.048; // True floor-to-ceiling ultra-clear 落地玻璃!
    const top = 3.24;
    // Slim warm champagne-oak floor track, top lintel & delicate satin-brass trim line
    box(group, 0, sill / 2, 0, length, sill, 0.088, archiveFrame, 0.005, 0.40, 0.24);
    box(group, 0, top, 0, length, 0.056, 0.10, archiveFrame, 0.008, 0.40, 0.24).castShadow = true;
    box(group, 0, top - 0.032, 0.046, length, 0.012, 0.014, brassAccent, 0.003, 0.28, 0.72);
    // Warm cream plaster header fascia above glass seamlessly blending with ceiling
    box(group, 0, (top + wallHeight) / 2, 0, length, wallHeight - top, 0.14, 0xf5f0e7, 0.014, 0.88);
    if (!isDoor) {
      const pane = new T.Mesh(plane, glass);
      pane.position.y = (top + sill) / 2;
      pane.scale.set(length, top - sill, 1);
      group.add(pane);
      const segCount = Math.max(1, Math.round(length / 1.55));
      for (let i = 0; i <= segCount; i++) {
        const x = length * (i / segCount - 0.5);
        box(group, x, (top + sill) / 2, 0, 0.038, top - sill, 0.072, archiveFrame, 0.006, 0.40, 0.24).castShadow = true;
        if (i < segCount) {
          const edge = new T.Mesh(plane, glassGlint);
          edge.position.set(x + 0.16, 1.68, 0.018);
          edge.scale.set(0.014, 2.35, 1);
          group.add(edge);
        }
      }
      block(alongX ? center : at, alongX ? at : center, alongX ? length : 0.14, alongX ? 0.14 : length);
    } else {
      // Frameless ultra-clear glass entrance doorway with brushed champagne-brass pull handle
      for (const edge of [-length / 2, length / 2]) {
        box(group, edge, (top + sill) / 2, 0, 0.044, top - sill, 0.082, archiveFrame, 0.006, 0.40, 0.24);
      }
      const openLeaf = new T.Mesh(plane, glass);
      openLeaf.position.set(-length / 2 + 0.18, 1.32, 0.24);
      openLeaf.rotation.y = Math.PI / 3;
      openLeaf.scale.set(0.62, 2.52, 1);
      group.add(openLeaf);
      cylinder(group, -length / 2 + 0.42, 1.15, 0.42, 0.014, 0.014, 0.58, brassAccent, 12, 0.26, 0.78);
      box(group, 0, 0.018, 0, length, 0.012, 0.12, brassAccent, 0.004, 0.30, 0.72);
    }
  }

  // Straight continuous unbroken floor-to-ceiling glass across the ENTIRE front of Archive Room!
  fullGlassWall(room.back, utility.front, utility.left, false);
  fullGlassWall(room.back, utility.front, utility.right, false);
  fullGlassWall(utility.left, utility.doorLeft, utility.front, true);
  fullGlassWall(utility.doorLeft, utility.doorRight, utility.front, true, true);
  fullGlassWall(utility.doorRight, utility.right, utility.front, true);

  // Warm ivory-travertine & brushed champagne-brass floating gallery sign centered above the doorway
  box(scene, doorway, 3.00, utility.front + 0.075, 1.36, 0.32, 0.028, 0xf7f2e8, 0.016, 0.65, 0.05);
  box(scene, doorway, 3.00, utility.front + 0.082, 1.40, 0.35, 0.014, brassAccent, 0.01, 0.28, 0.74);

  // 3 Soft Frosted Opal Glass & Satin-Brass Globe Pendant Lamps inside the sunlit Archive Gallery!
  for (const [px, py] of [
    [-1.65, 2.74],
    [0.55, 2.88],
    [2.75, 2.74],
  ] as const) {
    cylinder(scene, px, (py + wallHeight) / 2, -5.25, 0.009, 0.009, wallHeight - py, brassAccent, 8, 0.28, 0.76);
    cylinder(scene, px, py + 0.17, -5.25, 0.042, 0.052, 0.065, brassAccent, 14, 0.26, 0.78);
    const orb = sphere(scene, px, py, -5.25, 0.165, 0.155, 0.165, 0xfff0d4, 0.22, 0.05);
    orb.material = amberOrbMat;
  }

  // =========================================================================
  // IMAGE-1 UNIFIED OPEN FOLDED ARCHED GLASS TERRACE DOORS + SUNLIT TIMBER DECK & OUTDOOR SPORTS COURTYARD!
  // =========================================================================
  const sill = 0.06;
  const glassHeight = 3.24;
  const frameColor = 0xdac09c;

  // Wide-open folded pale-birch arched glass terrace portal (z = room.front = 7.0) connecting seamlessly to outdoor deck!
  function openTerracePortal(left: number, right: number, radius: number) {
    const width = right - left;
    const frame = new T.Group();
    frame.position.set((left + right) / 2, sill, room.front);
    frame.rotation.y = Math.PI;
    cutawayWalls.add(frame);
    const edge = width / 2;
    const surround = new T.Shape();
    surround.moveTo(-edge, glassHeight - radius);
    surround.quadraticCurveTo(-edge, glassHeight, -edge + radius, glassHeight);
    surround.lineTo(edge - radius, glassHeight);
    surround.quadraticCurveTo(edge, glassHeight, edge, glassHeight - radius);
    surround.lineTo(edge, wallHeight - sill);
    surround.lineTo(-edge, wallHeight - sill);
    surround.closePath();
    const header = mesh(new T.ExtrudeGeometry(surround, { depth: wallThickness, bevelEnabled: false }), cream, frame, 0, 0, -wallThickness / 2, 0.90);
    header.receiveShadow = true;
    header.castShadow = true;
    const trimWidth = 0.068;
    const arch = new T.Shape();
    arch.moveTo(-edge - trimWidth, 0);
    arch.lineTo(-edge - trimWidth, glassHeight - radius);
    arch.quadraticCurveTo(-edge - trimWidth, glassHeight + trimWidth, -edge + radius, glassHeight + trimWidth);
    arch.lineTo(edge - radius, glassHeight + trimWidth);
    arch.quadraticCurveTo(edge + trimWidth, glassHeight + trimWidth, edge + trimWidth, glassHeight - radius);
    arch.lineTo(edge + trimWidth, 0);
    arch.lineTo(edge, 0);
    arch.lineTo(edge, glassHeight - radius);
    arch.quadraticCurveTo(edge, glassHeight, edge - radius, glassHeight);
    arch.lineTo(-edge + radius, glassHeight);
    arch.quadraticCurveTo(-edge, glassHeight, -edge, glassHeight - radius);
    arch.lineTo(-edge, 0);
    arch.closePath();
    const casing = mesh(new T.ExtrudeGeometry(arch, {
      depth: 0.14, bevelEnabled: true, bevelSize: 0.008, bevelThickness: 0.008, bevelSegments: 2, curveSegments: 18,
    }), frameColor, frame, 0, 0, -0.022, 0.54);
    casing.material = woodFinish;
    casing.castShadow = true;
    box(frame, 0, glassHeight - radius - 0.008, 0.015, width - 0.03, 0.068, 0.10, frameColor, 0.01).material = woodFinish;
    const transom = new T.Mesh(new T.ShapeGeometry(roundTop(width - 0.10, radius - 0.015, radius - 0.035)), glass);
    transom.position.set(0, glassHeight - radius + 0.018, -0.012);
    frame.add(transom);

    const leafWidth = (width - 0.16) / 6;
    const leafHeight = glassHeight - radius - 0.060;
    const stileWidth = 0.057;
    for (const side of [-1, 1]) {
      for (let leaf = 0; leaf < 3; leaf++) {
        const panelWrap = new T.Group();
        panelWrap.position.set(side * (edge - 0.115 - leaf * 0.11), leafHeight / 2, -0.32 - leaf * 0.075);
        panelWrap.rotation.y = side * (leaf % 2 === 0 ? 1.34 : -1.34);
        frame.add(panelWrap);
        for (const x of [-1, 1]) {
          const stile = box(panelWrap, x * (leafWidth - stileWidth) / 2, 0, 0, stileWidth, leafHeight, 0.061, frameColor, 0.009);
          stile.material = woodFinish;
          stile.castShadow = true;
        }
        for (const y of [-1, 1]) {
          box(panelWrap, 0, y * (leafHeight - stileWidth) / 2, 0, leafWidth, stileWidth, 0.061, frameColor, 0.009).material = woodFinish;
        }
        const leafGlass = new T.Mesh(plane, glass);
        leafGlass.scale.set(leafWidth - 2 * stileWidth, leafHeight - 2 * stileWidth, 1);
        panelWrap.add(leafGlass);
        for (const height of [-0.94, 0.08, 0.92]) {
          cylinder(panelWrap, side * leafWidth / 2, height, 0.028, 0.012, 0.012, 0.09, 0xab9986, 12, 0.42, 0.48);
        }
        if (leaf === 2) {
          const handleX = -side * (leafWidth / 2 - 0.056);
          const pull = box(panelWrap, handleX, -0.29, 0.052, 0.028, 0.16, 0.034, 0xb19a7b, 0.007, 0.43, 0.42);
          const handleMount = new T.Group();
          handleMount.position.set(handleX, -0.37, 0.048);
          panelWrap.add(handleMount);
          mountGlbSlot("prop_terrace_handle", handleMount, {
            targetHeight: 0.16,
            targetWidth: 0.065,
            fits: ({ x, y, z }) => y > 0.145 && x <= 0.075 && z <= 0.075,
            castShadow: false,
            placeholders: [pull],
            signal: glbAbort.signal,
          });
        }
      }
    }
    // Flush brass-trimmed oak floor transition threshold (visible in Diorama + First-Person!)
    box(scene, (left + right) / 2, 0.022, room.front, width + 0.06, 0.024, 0.24, 0xd8be96, 0.006, 0.46);
    for (const z of [-0.07, -0.025, 0.04]) {
      box(scene, (left + right) / 2, 0.034, room.front + z, width, 0.008, 0.010, 0xb6a389, 0.002, 0.42, 0.55);
    }
  }

  let windowEnd = room.left;
  windows.forEach(([left, right]) => {
    wallRun(cutawayWalls, windowEnd, left, room.front, true, wallHeight, cream).castShadow = true;
    wallRun(cutawayDetails, windowEnd, left, room.front, true, 0.32, 0xd8c9b0);
    openTerracePortal(left, right, 0.38);
    windowEnd = right;
  });
  wallRun(cutawayWalls, windowEnd, room.right, room.front, true, wallHeight, cream).castShadow = true;
  wallRun(cutawayDetails, windowEnd, room.right, room.front, true, 0.32, 0xd8c9b0);
  box(cutawayWalls, 0, 3.54, room.front + 0.72, fullWidth + 0.10, 0.18, 1.50, 0xf5f0e7, 0.018).material = ceilingFinish;
  for (const x of [-4.35, -1.95, 1.15, 3.60, 5.25]) {
    cylinder(cutawayWalls, x, 3.438, room.front + 0.76, 0.104, 0.104, 0.026, 0xd4c8b6, 22, 0.64);
    cylinder(cutawayWalls, x, 3.420, room.front + 0.76, 0.088, 0.088, 0.013, 0xfff9ec, 22).material = lampGlow;
  }

  const verandaFinish = woodFinish.clone();
  verandaFinish.color.set(0xe0c4a0);
  verandaFinish.roughness = 0.78;
  verandaFinish.roughnessMap = null;
  verandaFinish.envMapIntensity = 0.42;
  verandaFinish.metalness = 0;
  const playground = buildPlayground(scene, {
    ground: lawnGrassTex, timber: verandaFinish, signal: glbAbort.signal, onMounted: markShadowDirty,
  });
  const garden = buildGarden(outside, scene, {
    width: 26.0, grass: gardenGrassTex, wood: verandaFinish, signal: glbAbort.signal,
  });
  block(0.9, 9.25, 1.78, 1.64);
  block(6.65, 10.95, 2.3, 1.85);
  block(-2.94, 12.94, 2.33, 2.03);
  block(6.74, 12.70, 4.05, 1.02);
  block(-11.02, 13.23, 2.31, 1.40);

  // =========================================================================
  // FULL-WALL CONTINUOUS RIGHT WAVE FELT WALL (100% 连续无断层大波浪毛毡墙 — 从后门转角贯通至前落地窗!)
  // =========================================================================
  const themeWall = new T.Group();
  themeWall.position.set(room.right - 0.115, 0, 6.93);
  themeWall.rotation.y = -Math.PI / 2;
  scene.add(themeWall);

  // Spans continuously across ALL 13.86m of the right wall (z = -6.93 to z = +6.93) with ZERO gap or cutoff!
  const wave = new T.Shape();
  wave.moveTo(-13.86, 0.14);
  wave.lineTo(0.0, 0.14);
  wave.lineTo(0.0, 2.02);
  // 1) Front-right grand circular dome crest (Growth Compass)
  wave.bezierCurveTo(-0.45, 3.06, -1.65, 3.24, -2.68, 2.74);
  // 2) Smooth valley (flush smart classroom display)
  wave.bezierCurveTo(-3.62, 2.24, -4.38, 1.96, -5.32, 2.22);
  // 3) Wide continuous main theme felt crest (teacher pins, photos & monthly theme)
  wave.bezierCurveTo(-6.62, 2.60, -7.88, 3.04, -9.28, 2.66);
  // 4) Rear gentle flow continuing flush all the way to the back corner beside the arched door!
  wave.bezierCurveTo(-10.58, 2.30, -11.48, 1.88, -12.38, 2.34);
  wave.bezierCurveTo(-13.02, 2.66, -13.50, 2.58, -13.86, 2.06);
  wave.closePath();

  // 3D sculpted relief ExtrudeGeometry with soft bevel along the ENTIRE 13.86m continuous wave!
  const corkFace = new T.ExtrudeGeometry(wave, {
    depth: 0.032,
    bevelEnabled: true,
    bevelThickness: 0.012,
    bevelSize: 0.012,
    bevelSegments: 3,
    curveSegments: 48,
  });
  const positions = corkFace.attributes.position;
  for (let i = 0; i < positions.count; i++) {
    corkFace.attributes.uv.setXY(i, ((positions.getX(i) + 13.86) / 13.86) * 2.8, positions.getY(i) / 3.24);
  }
  const corkPanel = new T.Mesh(corkFace, corkFinish);
  corkPanel.receiveShadow = true;
  corkPanel.castShadow = true;
  themeWall.add(corkPanel);
  dataTargets.set(corkPanel, { kind: "place", id: "felt", wall: "right" });

  // Continuous pale-oak curved wood trim + recessed bronze shadow groove + razor-thin 2700K amber LED contour (zero wall whiteout!)
  const trimPoints = wave.getPoints(108).filter((p) => p.y > 0.25);
  for (let i = 1; i < trimPoints.length; i++) {
    const a = trimPoints[i - 1];
    const b = trimPoints[i];
    const len = a.distanceTo(b) + 0.02;
    const mx = (a.x + b.x) / 2;
    const my = (a.y + b.y) / 2;
    const ang = Math.atan2(b.y - a.y, b.x - a.x);
    const seg = box(themeWall, mx, my, 0.036, len, 0.048, 0.052, 0xd4b184, 0.014, 0.44);
    seg.rotation.z = ang;
    // Recessed dark bronze reveal right behind the top wave molding so the amber LED reads crisply against plaster
    const revealSeg = box(themeWall, mx, my + 0.020, 0.010, len, 0.018, 0.014, 0x765e46, 0.002, 0.7);
    revealSeg.material = ledChannelMat;
    revealSeg.rotation.z = ang;
    const ledSeg = box(themeWall, mx, my + 0.025, 0.016, len, 0.0085, 0.009, 0xffd282, 0.001, 0.5);
    ledSeg.material = archiveLedGlow;
    ledSeg.rotation.z = ang;
  }

  // Subtle architectural oak display ledge + recessed shadow channel & warm 2700K under-ledge grazing wash
  box(themeWall, -7.95, 0.62, 0.085, 4.65, 0.034, 0.095, 0xd8b88c, 0.01, 0.44).castShadow = true;
  box(themeWall, -7.95, 0.602, 0.068, 4.58, 0.012, 0.022, 0x765e46).material = ledChannelMat;
  box(themeWall, -7.95, 0.597, 0.072, 4.54, 0.008, 0.013, 0xffd282).material = archiveLedGlow;
  addLedWash(themeWall, -7.95, 0.43, 0.049, 4.54, 0.30);
  for (const pegX of [-9.9, -9.2, -6.7, -6.0]) {
    cylinder(themeWall, pegX, 2.38, 0.058, 0.016, 0.016, 0.036, 0xd8b88c, 12, 0.44).rotation.x = Math.PI / 2;
  }

  // Low birch wheeled toy storage boxes along the felt wall baseboard (lower & warm Direction-A oak!)
  for (const bx of [-9.55, -8.35, -7.15, -5.95]) {
    const toyBox = new T.Group();
    toyBox.position.set(bx, 0, 0.25);
    themeWall.add(toyBox);
    box(toyBox, 0, 0.21, 0, 0.94, 0.32, 0.34, 0xd9bc94, 0.024, 0.48).castShadow = true;
    box(toyBox, 0, 0.34, 0, 0.86, 0.07, 0.28, 0xc3a27a, 0.014, 0.58);
    for (const wx of [-0.33, 0.33]) {
      cylinder(toyBox, wx, 0.04, 0.13, 0.04, 0.04, 0.026, 0x726a60, 12, 0.5).rotation.x = Math.PI / 2;
    }
  }
  block(room.right - 0.38, -0.82, 0.44, 4.95);

  // Interactive Teacher Felt Theme Ribbon (nestled cleanly INSIDE the broad main felt crest!)
  const feltThemeBanner = label(themeWall, 2.38, 0.34, -7.95, 2.34, 0.058, true, [640, 100]);
  dataTargets.set(feltThemeBanner.mesh, { kind: "place", id: "felt", wall: "right" });

  // 12 live 3D pinned cards across the ENTIRE unobstructed right felt wave + 12 on the matching LEFT wall felt wave!
  type FeltSlot = {
    wall: "right" | "left";
    group: T.Group;
    shadowMesh: T.Mesh;
    card: ReturnType<typeof liveSurface>;
    pinDot: T.Mesh;
    pinId?: string;
    imageUrl?: string;
    loadedImage?: HTMLImageElement;
    loadingImg?: HTMLImageElement;
    loadSeq: number;
  };
  const feltShadowMat = new T.MeshBasicMaterial({
    color: 0x261d14,
    transparent: true,
    opacity: 0.20,
    depthWrite: false,
  });

  // Matching FULL FLOOR-STANDING continuous wool-felt wave board on the LEFT classroom wall (落地式毛毡板, flush onto baseboard y=0.14!)
  const leftThemeWall = new T.Group();
  leftThemeWall.position.set(room.left + 0.115, 0, 6.93);
  leftThemeWall.rotation.y = Math.PI / 2;
  cutawayWalls.add(leftThemeWall);

  const leftWave = new T.Shape();
  leftWave.moveTo(0.0, 0.14);
  leftWave.lineTo(13.86, 0.14);
  leftWave.lineTo(13.86, 2.08);
  leftWave.bezierCurveTo(12.65, 2.74, 11.15, 2.94, 9.55, 2.52);
  leftWave.bezierCurveTo(8.15, 2.14, 6.45, 2.98, 4.75, 2.76);
  leftWave.bezierCurveTo(3.05, 2.54, 1.45, 2.86, 0.0, 2.04);
  leftWave.closePath();

  const leftCorkFace = new T.ExtrudeGeometry(leftWave, {
    depth: 0.032,
    bevelEnabled: true,
    bevelThickness: 0.012,
    bevelSize: 0.012,
    bevelSegments: 3,
    curveSegments: 48,
  });
  const leftPosAttr = leftCorkFace.attributes.position;
  for (let i = 0; i < leftPosAttr.count; i++) {
    leftCorkFace.attributes.uv.setXY(i, (leftPosAttr.getX(i) / 13.86) * 2.8, leftPosAttr.getY(i) / 3.24);
  }
  const leftCorkPanel = new T.Mesh(leftCorkFace, corkFinish);
  leftCorkPanel.receiveShadow = true;
  leftCorkPanel.castShadow = true;
  leftThemeWall.add(leftCorkPanel);
  dataTargets.set(leftCorkPanel, { kind: "place", id: "felt", wall: "left" });

  // Matching interactive ribbon on the LEFT floor-standing felt wave
  const leftFeltThemeBanner = label(leftThemeWall, 2.32, 0.32, 6.95, 2.34, 0.058, true, [640, 100]);
  dataTargets.set(leftFeltThemeBanner.mesh, { kind: "place", id: "felt", wall: "left" });

  // Continuous pale-oak curved top wave trim + crisp recessed dark bronze shadow reveal + subtle 2700K amber LED contour
  const leftTrimPoints = leftWave.getPoints(104).filter((p) => p.y > 0.25);
  for (let i = 1; i < leftTrimPoints.length; i++) {
    const a = leftTrimPoints[i - 1];
    const b = leftTrimPoints[i];
    const len = a.distanceTo(b) + 0.02;
    const mx = (a.x + b.x) / 2;
    const my = (a.y + b.y) / 2;
    const ang = Math.atan2(b.y - a.y, b.x - a.x);
    const seg = box(leftThemeWall, mx, my, 0.036, len, 0.048, 0.052, 0xd4b184, 0.014, 0.44);
    seg.rotation.z = ang;
    const revealSeg = box(leftThemeWall, mx, my + 0.020, 0.010, len, 0.018, 0.014, 0x765e46, 0.002, 0.7);
    revealSeg.material = ledChannelMat;
    revealSeg.rotation.z = ang;
    const ledSeg = box(leftThemeWall, mx, my + 0.025, 0.016, len, 0.0085, 0.009, 0xffd282, 0.001, 0.5);
    ledSeg.material = archiveLedGlow;
    ledSeg.rotation.z = ang;
  }
  // Clean birch baseboard trim + subtle mid-span display rail (matching right floor-standing felt wall!)
  box(leftThemeWall, 6.93, 0.14, 0.044, 13.84, 0.044, 0.034, 0xd8b98f, 0.008, 0.46);
  box(leftThemeWall, 6.93, 0.62, 0.082, 1.38, 0.032, 0.088, 0xd8b88c, 0.01, 0.44).castShadow = true;
  box(leftThemeWall, 6.93, 0.602, 0.066, 1.32, 0.011, 0.020, 0x765e46).material = ledChannelMat;
  box(leftThemeWall, 6.93, 0.597, 0.070, 1.30, 0.008, 0.012, 0xffd282).material = archiveLedGlow;
  addLedWash(leftThemeWall, 6.93, 0.44, 0.049, 1.30, 0.28);

  function createFeltSlots(count: number): FeltSlot[] {
    const out: FeltSlot[] = [];
    for (let i = 0; i < count; i++) {
      const group = new T.Group();
      group.visible = false;
      themeWall.add(group);
      const shadowMesh = new T.Mesh(plane, feltShadowMat);
      shadowMesh.position.set(0.022, -0.026, 0.048);
      shadowMesh.scale.set(0.74, 0.60, 1);
      group.add(shadowMesh);
      const card = label(group, 0.72, 0.58, 0, 0, 0.062 + (i % 12) * 0.002, false, [340, 276]);
      const pinDot = cylinder(group, 0, 0.245, 0.082 + (i % 12) * 0.002, 0.024, 0.020, 0.028, 0xd5a25e, 14, 0.36, 0.28);
      pinDot.rotation.x = Math.PI / 2;
      out.push({ wall: "right", group, shadowMesh, card, pinDot, loadSeq: 0 });
    }
    return out;
  }

  // Unified 24-slot pool dynamically reparented to either right or left felt wall so ALL 24 pins always render!
  const feltSlots: FeltSlot[] = createFeltSlots(24);

  // Live 3D Cursor-Follow Ghost Pin (tracks mouse on BOTH right & left classroom felt walls!)
  const ghostGroup = new T.Group();
  ghostGroup.visible = false;
  themeWall.add(ghostGroup);
  const ghostRingMat = new T.MeshBasicMaterial({
    color: 0x267454,
    transparent: true,
    opacity: 0.75,
    depthWrite: false,
  });
  const ghostRing = new T.Mesh(new T.PlaneGeometry(0.80, 0.66), ghostRingMat);
  ghostRing.position.set(0, 0, 0.092);
  ghostGroup.add(ghostRing);
  const ghostCard = label(ghostGroup, 0.74, 0.60, 0, 0, 0.102, false, [340, 276]);
  const ghostPinDot = cylinder(ghostGroup, 0, 0.25, 0.125, 0.028, 0.022, 0.036, 0x267454, 16, 0.32, 0.24);
  ghostPinDot.rotation.x = Math.PI / 2;
  const ghostSlot: FeltSlot = {
    wall: "right",
    group: ghostGroup,
    shadowMesh: ghostRing,
    card: ghostCard,
    pinDot: ghostPinDot,
    loadSeq: 0,
  };

  // Expanded FULL continuous right wave span (-13.40 far-left corner -> -5.25 before smart TV) + FULL left wall span!
  const RIGHT_FELT_MIN_X = -13.40;
  const RIGHT_FELT_MAX_X = -5.25;
  const RIGHT_FELT_MIN_Y = 0.72;
  const RIGHT_FELT_MAX_Y = 2.24;

  const LEFT_FELT_MIN_X = 0.72;
  const LEFT_FELT_MAX_X = 13.12;
  const LEFT_FELT_MIN_Y = 0.78;
  const LEFT_FELT_MAX_Y = 2.34;
  const tempFeltLocal = new T.Vector3();

  function feltWallToNormalized(
    worldPoint: T.Vector3,
    wall: "right" | "left" = "right",
  ): { wall: "right" | "left"; x: number; y: number } | null {
    if (wall === "left") {
      leftThemeWall.worldToLocal(tempFeltLocal.copy(worldPoint));
      if (
        tempFeltLocal.x < LEFT_FELT_MIN_X - 0.35 ||
        tempFeltLocal.x > LEFT_FELT_MAX_X + 0.35 ||
        tempFeltLocal.y < LEFT_FELT_MIN_Y - 0.22 ||
        tempFeltLocal.y > LEFT_FELT_MAX_Y + 0.32
      ) {
        return null;
      }
      const nx = T.MathUtils.clamp((tempFeltLocal.x - LEFT_FELT_MIN_X) / (LEFT_FELT_MAX_X - LEFT_FELT_MIN_X), 0.04, 0.96);
      const ny = T.MathUtils.clamp(1 - (tempFeltLocal.y - LEFT_FELT_MIN_Y) / (LEFT_FELT_MAX_Y - LEFT_FELT_MIN_Y), 0.06, 0.94);
      return { wall: "left", x: Number(nx.toFixed(3)), y: Number(ny.toFixed(3)) };
    }
    themeWall.worldToLocal(tempFeltLocal.copy(worldPoint));
    // Cover the continuous right felt wave within card-safe bounds
    if (
      tempFeltLocal.x < RIGHT_FELT_MIN_X - 0.35 ||
      tempFeltLocal.x > RIGHT_FELT_MAX_X + 0.35 ||
      tempFeltLocal.y < RIGHT_FELT_MIN_Y - 0.22 ||
      tempFeltLocal.y > RIGHT_FELT_MAX_Y + 0.35
    ) {
      return null;
    }
    const nx = T.MathUtils.clamp((tempFeltLocal.x - RIGHT_FELT_MIN_X) / (RIGHT_FELT_MAX_X - RIGHT_FELT_MIN_X), 0.04, 0.96);
    const ny = T.MathUtils.clamp(1 - (tempFeltLocal.y - RIGHT_FELT_MIN_Y) / (RIGHT_FELT_MAX_Y - RIGHT_FELT_MIN_Y), 0.06, 0.94);
    return { wall: "right", x: Number(nx.toFixed(3)), y: Number(ny.toFixed(3)) };
  }

  function wallCoordsForPin(wall: "right" | "left", x: number, y: number): { wx: number; wy: number } {
    if (wall === "left") {
      return {
        wx: T.MathUtils.lerp(LEFT_FELT_MIN_X, LEFT_FELT_MAX_X, T.MathUtils.clamp(x, 0.04, 0.96)),
        wy: T.MathUtils.lerp(LEFT_FELT_MIN_Y, LEFT_FELT_MAX_Y, 1 - T.MathUtils.clamp(y, 0.06, 0.94)),
      };
    }
    return {
      wx: T.MathUtils.lerp(RIGHT_FELT_MIN_X, RIGHT_FELT_MAX_X, T.MathUtils.clamp(x, 0.04, 0.96)),
      wy: T.MathUtils.lerp(RIGHT_FELT_MIN_Y, RIGHT_FELT_MAX_Y, 1 - T.MathUtils.clamp(y, 0.06, 0.94)),
    };
  }

  function setGhostPin(draft: GhostPinDraft | null, x = 0.5, y = 0.5, wall: "right" | "left" = "right") {
    if (!draft) {
      ghostSlot.group.visible = false;
      ghostSlot.loadSeq += 1;
      if (ghostSlot.loadingImg) {
        ghostSlot.loadingImg.onload = null;
        ghostSlot.loadingImg.onerror = null;
        ghostSlot.loadingImg = undefined;
      }
      ghostSlot.imageUrl = undefined;
      ghostSlot.loadedImage = undefined;
      return;
    }
    const targetWallGroup = wall === "left" ? leftThemeWall : themeWall;
    if (ghostSlot.group.parent !== targetWallGroup) {
      targetWallGroup.add(ghostSlot.group);
    }
    ghostSlot.wall = wall;
    const { wx, wy } = wallCoordsForPin(wall, x, y);
    const ghostScale = T.MathUtils.clamp(draft.scale ?? 1.0, 0.55, 1.85);
    ghostSlot.group.position.set(wx, wy, 0);
    ghostSlot.group.scale.setScalar(ghostScale);
    ghostSlot.group.rotation.z = 0.025;
    ghostSlot.group.visible = true;
    const pseudoPin: FeltPin = {
      id: "__ghost__",
      kind: draft.kind,
      wall,
      title: draft.title || (draft.kind === "photo" ? "点一下钉在这里" : "新贴片"),
      body: draft.body || "点一下毛毡墙即可钉好",
      color: draft.color || "#FFF8E6",
      x,
      y,
      tilt: 0.025,
      image_url: draft.imageUrl,
    };
    if (draft.kind === "photo" && draft.imageUrl && ghostSlot.imageUrl !== draft.imageUrl) {
      const reqSeq = ++ghostSlot.loadSeq;
      const reqUrl = draft.imageUrl;
      if (ghostSlot.loadingImg) {
        ghostSlot.loadingImg.onload = null;
        ghostSlot.loadingImg.onerror = null;
      }
      ghostSlot.imageUrl = reqUrl;
      ghostSlot.loadedImage = undefined;
      const img = new Image();
      img.crossOrigin = "anonymous";
      ghostSlot.loadingImg = img;
      img.onload = () => {
        if (ghostSlot.loadSeq !== reqSeq || ghostSlot.imageUrl !== reqUrl) return;
        ghostSlot.loadedImage = img;
        ghostSlot.loadingImg = undefined;
        paintFeltPin(ghostSlot, pseudoPin);
      };
      img.onerror = () => {
        if (ghostSlot.loadSeq === reqSeq) ghostSlot.loadingImg = undefined;
      };
      img.src = reqUrl;
    } else if (!draft.imageUrl) {
      ghostSlot.imageUrl = undefined;
      ghostSlot.loadedImage = undefined;
    }
    paintFeltPin(ghostSlot, pseudoPin);
  }
  anchors.set("felt", new T.Vector3(room.right - 0.34, 2.48, -0.95));

  // Front-right grand dome crest: Museum-Grade Sculpted Birch & Brushed-Brass Proportional Growth Compass
  // Visualizes TRUE observational balance across the 6 developmental domains (arc span strictly proportional to count/total!)
  const dial = new T.Group();
  dial.position.set(-1.62, 1.74, 0.072);
  themeWall.add(dial);
  const compassHalo = new T.Mesh(new T.PlaneGeometry(2.26, 2.26), compassHaloMat);
  compassHalo.position.set(0, 0, -0.022);
  compassHalo.raycast = () => {};
  dial.add(compassHalo);
  // Subtle recessed architectural drop-shadow disc + layered blonde-birch outer medallion frame
  const dialShadowRim = mesh(new T.CylinderGeometry(0.955, 0.968, 0.026, 64), 0x8f775b, dial, 0, 0, -0.008, 0.78, 0.08);
  dialShadowRim.rotation.x = Math.PI / 2;
  const dialWoodBezel = ring(dial, 0, 0, 0.018, 0.925, 0.044, 0xd4b282, 0.40, 0.06);
  dialWoodBezel.castShadow = true;
  // Precision brushed champagne-brass outer & inner bezel rings + 4 cardinal brass pips
  ring(dial, 0, 0, 0.036, 0.878, 0.017, brassAccent, 0.24, 0.82);
  ring(dial, 0, 0, 0.038, 0.305, 0.013, brassAccent, 0.24, 0.82);
  for (let k = 0; k < 4; k++) {
    const a = (k * Math.PI) / 2;
    const pip = cylinder(dial, Math.cos(a) * 0.878, Math.sin(a) * 0.878, 0.046, 0.015, 0.018, 0.018, brassAccent, 14, 0.22, 0.84);
    pip.rotation.x = Math.PI / 2;
  }
  // Ultra-crisp 1024x1024 HiDPI Proportional Compass Canvas Dial
  const compassDialSurface = liveSurface(1024, 1024, new T.CircleGeometry(0.868, 72));
  compassDialSurface.mesh.position.set(0, 0, 0.028);
  dial.add(compassDialSurface.mesh);
  surfaces.push(compassDialSurface);
  dataTargets.set(compassDialSurface.mesh, { kind: "place", id: "coverage" });

  // Dynamic proportional invisible hit-wedges synced to data.sectors so clicking ANY proportional slice opens that domain!
  const compassHitGroup = new T.Group();
  compassHitGroup.position.set(0, 0, 0.040);
  dial.add(compassHitGroup);
  const compassHitGeos: T.BufferGeometry[] = [];
  function rebuildCompassHits(
    slices: { id: number; startAngle: number; sweepAngle: number }[],
  ) {
    for (const child of [...compassHitGroup.children]) {
      dataTargets.delete(child);
      compassHitGroup.remove(child);
    }
    for (const g of compassHitGeos) g.dispose();
    compassHitGeos.length = 0;
    for (const sl of slices) {
      // Three.js RingGeometry theta starts at +X going CCW; convert from our clockwise-from-12-o'clock canvas angle!
      const threeStart = Math.PI / 2 - (sl.startAngle + sl.sweepAngle);
      const geo = new T.RingGeometry(0.31, 0.86, 20, 1, threeStart, Math.max(0.06, sl.sweepAngle));
      compassHitGeos.push(geo);
      const hitMesh = new T.Mesh(geo, hitProxyMat);
      hitMesh.userData.hitProxy = true;
      compassHitGroup.add(hitMesh);
      dataTargets.set(hitMesh, { kind: "sector", id: sl.id });
    }
  }

  // Middle valley: Nordic Gallery Frame Smart Wall TV (pale natural birch outer frame + subtle warm ambient halo + crisp 3-channel display)
  const tvHalo = new T.Mesh(plane, ledHaloMat);
  tvHalo.position.set(-4.25, 1.48, 0.043);
  tvHalo.scale.set(2.12, 1.32, 1);
  tvHalo.raycast = () => {};
  themeWall.add(tvHalo);
  const tvOuterFrame = box(themeWall, -4.25, 1.48, 0.056, 1.70, 0.96, 0.036, 0xd7bc96, 0.018, 0.44, 0.04);
  tvOuterFrame.receiveShadow = true;
  tvOuterFrame.castShadow = true;
  const display = box(themeWall, -4.25, 1.48, 0.066, 1.60, 0.86, 0.032, 0x2f2d2a, 0.012, 0.36, 0.25);
  display.receiveShadow = true;
  const tvLed = box(themeWall, -3.50, 1.07, 0.084, 0.038, 0.010, 0.008, 0x76b88e, 0.003, 0.2, 0.1);
  tvLed.material = new T.MeshStandardMaterial({ color: 0x76b88e, emissive: 0x4ca871, emissiveIntensity: 0.75, roughness: 0.25 });
  const activity = label(themeWall, 1.54, 0.80, -4.25, 1.48, 0.086, false, [864, 448]);
  dataTargets.set(activity.mesh, { kind: "activity" });
  dataTargets.set(tvOuterFrame, { kind: "activity" });
  dataTargets.set(display, { kind: "activity" });
  const tvImageCache = new Map<string, HTMLImageElement | "loading" | "error">();
  let lastTvSnapshot: SceneSnapshot | null = null;
  let tvRenderNonce = 0;

  // Compact 3 live workflow cards tucked cleanly beneath the wall TV display
  const cards = workflowSteps.map((step, i) => {
    const x = -4.81 + i * 0.56;
    const y = 0.72;
    const backing = box(themeWall, x, y, 0.052, 0.50, 0.32, 0.026, 0xe4d9c8, 0.02, 0.62);
    const card = label(themeWall, 0.46, 0.28, x, y, 0.068, false, [220, 148]);
    dataTargets.set(card.mesh, { kind: "step", id: step.id });
    dataTargets.set(backing, { kind: "step", id: step.id });
    return card;
  });
  anchors.set("workflow", new T.Vector3(room.right - 0.34, 2.15, 2.68));
  anchors.set("coverage", new T.Vector3(room.right - 0.36, 2.78, 5.31));

  // =========================================================================
  // Lit fixtures and a soft wash cast from the recessed ceiling perimeter.
  // =========================================================================
  const ceilingUnderside = 3.665;
  const ceilingThickness = 0.21;
  box(ceiling, 0, ceilingUnderside + ceilingThickness / 2, 0, fullWidth + 0.19, ceilingThickness, fullDepth + 0.19, 0xf6f3ec, 0.04).material = ceilingFinish;
  for (const z of [room.back + 0.22, room.front - 0.21]) {
    box(ceiling, 0, 3.53, z, fullWidth - 0.15, 0.18, 0.29, 0xf3efe6, 0.03).material = ceilingFinish;
  }
  for (const x of [room.left + 0.23, room.right - 0.23]) {
    box(ceiling, x, 3.53, 0, 0.28, 0.18, fullDepth - 0.40, 0xf3efe6, 0.03).material = ceilingFinish;
  }
  const ceilingSpill = new T.Mesh(new T.PlaneGeometry(fullWidth - 0.68, fullDepth - 0.66), coveWash);
  ceilingSpill.position.y = 3.660;
  ceilingSpill.rotation.x = Math.PI / 2;
  ceilingSpill.raycast = () => {};
  ceiling.add(ceilingSpill);
  for (const z of [-2.96, 0.72, 4.82]) {
    for (const x of [-4.95, 0.48, 5.05]) {
      const discBody = cylinder(ceiling, x, 3.623, z, 0.282, 0.277, 0.073, 0x9da890, 40, 0.62);
      cylinder(ceiling, x, 3.581, z, 0.255, 0.253, 0.028, 0xfff9ec, 40).material = lampGlow;
      const housing = new T.Group();
      housing.position.set(x, 3.593, z);
      ceiling.add(housing);
      mountGlbSlot("prop_disc_lamp", housing, {
        targetWidth: 0.564,
        pitchOffset: Math.PI / 2,
        fits: ({ x, y, z }) => Math.min(x, z) > 0.45 && y > 0.035 && y < 0.123,
        castShadow: false,
        placeholders: [discBody],
        signal: glbAbort.signal,
      });
    }
  }
  const fanBlade = new T.Shape();
  fanBlade.moveTo(0.125, -0.038);
  fanBlade.bezierCurveTo(0.28, -0.072, 0.47, -0.112, 0.60, -0.074);
  fanBlade.bezierCurveTo(0.69, -0.051, 0.71, 0.038, 0.63, 0.071);
  fanBlade.bezierCurveTo(0.48, 0.105, 0.28, 0.078, 0.125, 0.038);
  fanBlade.closePath();
  const bladeGeometry = new T.ExtrudeGeometry(fanBlade, {
    depth: 0.010, bevelEnabled: true, bevelSize: 0.005, bevelThickness: 0.003, bevelSegments: 2, curveSegments: 14,
  });
  bladeGeometry.rotateX(-Math.PI / 2);
  const fanHeight = 0.58;
  const fanSpan = 1.35;
  // Slight overlap with the ceiling hides the seam along the canopy's lip.
  const fanMountY = ceilingUnderside + 0.006 - fanHeight;
  const fanHousingColor = 0x53684a;
  const fanGreenBlade = mat(0xa0b097, 0.62);
  for (const [x, z] of [
    [-4.22, -1.74],
    [1.97, -2.45],
    [-1.85, 2.78],
    [4.48, 2.08],
  ]) {
    const fixture = new T.Group();
    fixture.name = "classroom-ceiling-fan";
    fixture.position.set(x, fanMountY, z);
    ceiling.add(fixture);
    const fallback = new T.Group();
    fixture.add(fallback);
    cylinder(fallback, 0, fanHeight - 0.064, 0, 0.137, 0.045, 0.128, fanHousingColor, 32, 0.65);
    cylinder(fallback, 0, 0.352, 0, 0.030, 0.030, 0.211, fanHousingColor, 20, 0.62);
    cylinder(fallback, 0, 0.195, 0, 0.045, 0.185, 0.132, fanHousingColor, 36, 0.55);
    cylinder(fallback, 0, 0.114, 0, 0.185, 0.183, 0.065, fanHousingColor, 36, 0.55);
    sphere(fallback, 0, 0.065, 0, 0.179, 0.065, 0.179, 0xfffaf0).material = lampGlow;
    for (let blade = 0; blade < 5; blade++) {
      const paddle = new T.Mesh(bladeGeometry, blade === 1 || blade === 4 ? fanGreenBlade : woodFinish);
      paddle.position.y = 0.128;
      paddle.rotation.y = blade * 2 * Math.PI / 5 + 0.33;
      paddle.castShadow = true;
      fallback.add(paddle);
    }
    mountGlbSlot("prop_ceiling_fan", fixture, {
      targetWidth: fanSpan,
      fitHeight: fanHeight,
      fits: ({ x, y, z }) => y > fanHeight - 0.005 && Math.min(x, z) > fanSpan * 0.86,
      placeholders: [fallback],
      signal: glbAbort.signal,
      onMounted: markShadowDirty,
    });
  }
  for (const [x, z] of [
    [-2.49, -2.91],
    [0.98, 1.75],
    [4.76, -0.35],
  ]) {
    for (const offset of [-0.46, 0.46]) cylinder(ceiling, x + offset, 3.55, z, 0.015, 0.015, 0.22, 0xc3b7a6, 8, 0.4, 0.4);
    const barBody = box(ceiling, x, 3.438, z, 1.22, 0.074, 0.126, 0xe8e3d8, 0.035, 0.48, 0.15);
    box(ceiling, x, 3.397, z, 1.18, 0.019, 0.108, 0xfff8e6, 0.009).material = lampGlow;
    const housing = new T.Group();
    housing.position.set(x, 3.4, z);
    ceiling.add(housing);
    mountGlbSlot("prop_linear_lamp", housing, {
      targetWidth: 1.22,
      fits: ({ x, y, z }) => x >= 1.18 && z >= 0.073 && z < 0.24 && y > 0.033 && y < 0.139,
      castShadow: false,
      placeholders: [barBody],
      signal: glbAbort.signal,
    });
  }

  // Sculptural botanical potted plants (matte ceramic planters + curved tapered botanical leaf blades, zero lumpy spheres!)
  const leafShape = new T.Shape();
  leafShape.moveTo(0, 0);
  leafShape.bezierCurveTo(0.068, 0.065, 0.082, 0.20, 0, 0.34);
  leafShape.bezierCurveTo(-0.082, 0.20, -0.068, 0.065, 0, 0);
  const botanicalLeafGeo = new T.ExtrudeGeometry(leafShape, {
    depth: 0.008,
    bevelEnabled: true,
    bevelThickness: 0.003,
    bevelSize: 0.003,
    bevelSegments: 2,
  });
  // Gently arch the blade slightly backward along its height for an organic drooping botanical silhouette
  const leafPos = botanicalLeafGeo.attributes.position;
  for (let i = 0; i < leafPos.count; i++) {
    const ly = leafPos.getY(i);
    const lz = leafPos.getZ(i);
    const bend = (ly / 0.34) * (ly / 0.34) * 0.075;
    leafPos.setZ(i, lz + bend);
  }
  botanicalLeafGeo.computeVertexNormals();
  geometries.set("botanical-leaf", botanicalLeafGeo);

  const plant = (parent: T.Object3D, x: number, y: number, z: number, scale = 1) => {
    const node = new T.Group();
    node.position.set(x, y, z);
    node.scale.setScalar(scale);
    parent.add(node);
    const proc = new T.Group();
    node.add(proc);
    // Matte warm-oat ceramic planter with subtle satin-brass upper trim ring + dark potting soil
    cylinder(proc, 0, 0.145, 0, 0.205, 0.145, 0.29, 0xe5dcd0, 22, 0.62);
    cylinder(proc, 0, 0.286, 0, 0.208, 0.208, 0.014, brassAccent, 22, 0.32, 0.68);
    cylinder(proc, 0, 0.278, 0, 0.184, 0.184, 0.022, 0x624f40, 18, 0.92);
    const greens = [0x4c7858, 0x5f8c67, 0x739c74, 0x3f694d, 0x67946c];
    const fronds: { angle: number; tilt: number; stemH: number; leafScale: number }[] = [
      { angle: 0.25, tilt: 0.22, stemH: 0.44, leafScale: 1.08 },
      { angle: 1.38, tilt: 0.34, stemH: 0.37, leafScale: 0.96 },
      { angle: 2.52, tilt: 0.28, stemH: 0.48, leafScale: 1.12 },
      { angle: 3.68, tilt: 0.38, stemH: 0.34, leafScale: 0.90 },
      { angle: 4.82, tilt: 0.26, stemH: 0.42, leafScale: 1.02 },
      { angle: 5.76, tilt: 0.44, stemH: 0.29, leafScale: 0.82 },
      { angle: 0.85, tilt: 0.14, stemH: 0.54, leafScale: 0.92 },
    ];
    fronds.forEach((f, idx) => {
      const frond = new T.Group();
      frond.position.set(Math.cos(f.angle) * 0.032, 0.28, Math.sin(f.angle) * 0.032);
      frond.rotation.y = -f.angle + Math.PI / 2;
      frond.rotation.x = f.tilt;
      proc.add(frond);
      cylinder(frond, 0, f.stemH / 2, 0, 0.006, 0.011, f.stemH, 0x4b6e4e, 8, 0.72);
      const blade = new T.Mesh(botanicalLeafGeo, mat(greens[idx % greens.length], 0.52, 0.02));
      blade.position.set(0, f.stemH - 0.02, 0);
      blade.rotation.x = 0.36;
      blade.scale.set(f.leafScale, f.leafScale * 1.05, 1);
      blade.castShadow = true;
      frond.add(blade);
    });
    if (scale >= 0.7) {
      mountGlbSlot("plant", node, {
        targetHeight: 1.02,
        targetWidth: 0.78,
        placeholders: [proc],
        signal: glbAbort.signal,
        onMounted: markShadowDirty,
      });
    }
    return node;
  };
  for (const [x, z, scale] of [
    [-5.88, 5.72, 1.32],
    [5.85, 5.65, 1.44],
    [-5.88, -5.82, 1.18],
    [4.12, -3.55, 1.28],
  ]) {
    plant(scene, x, 0, z, scale);
    block(x, z, scale * 0.36, scale * 0.36);
  }

  // =========================================================================
  // BESPOKE NORDIC OAK & TRAVERTINE ARCHIVE GALLERY: Linen-Backed Backlit Oak Shelves + Sprout Bookmarks + Boutique Lounge
  // =========================================================================
  const archiveTones = [0xfbf8f1, 0xf1ece0, 0xe7efe9];
  const attentionRadarGeo = new T.PlaneGeometry(0.26, 0.034);
  const attentionRadarMat = new T.MeshBasicMaterial({
    color: 0x38a373,
    transparent: true,
    opacity: 0.82,
    depthWrite: false,
  });
  const fileSlots: {
    group: T.Group;
    sprout: T.Group;
    radarMesh: T.Mesh;
    label: ReturnType<typeof liveSurface>;
    home: number;
    entry?: string;
    start: number;
    tier: number;
    x: number;
    hoverOffset: number;
    radarOffset: number;
  }[] = [];
  const archiveInfo = label(scene, 1.24, 0.25, doorway, 3.00, utility.front + 0.095, false, [380, 88]);
  dataTargets.set(archiveInfo.mesh, { kind: "place", id: "archives" });
  anchors.set("archives", new T.Vector3(doorway, 2.75, utility.front + 0.14));

  function makeSprout(parent: T.Object3D, y: number) {
    // Refined sage-linen & brushed-brass bookmark ribbon tab marking active child growth portfolios
    const g = new T.Group();
    g.position.set(0.068, y, 0.095);
    box(g, 0, 0.024, 0, 0.044, 0.052, 0.010, 0x4d8a65, 0.003, 0.58);
    box(g, 0, 0.042, 0.006, 0.032, 0.010, 0.004, brassAccent, 0.001, 0.28, 0.74);
    g.visible = false;
    parent.add(g);
    return g;
  }

  function makeRadarBar(parent: T.Object3D, y: number) {
    const bar = new T.Mesh(attentionRadarGeo, attentionRadarMat);
    bar.position.set(0, y, 0.165);
    bar.visible = false;
    parent.add(bar);
    return bar;
  }

  // Bespoke backlit honey-oak & linen-backed museum shelves with recessed 3000K LED strip + warm wall-wash under EVERY tier!
  const childBoxTints = [0x9fd0b4, 0xedeae0, 0xffded0]; // Distinct Nordic muted sage, warm oatmeal, soft apricot-blush!
  const archiveBoxHitGeo = new T.BoxGeometry(0.28, 0.34, 0.14);
  const teacherBoxHitGeo = new T.BoxGeometry(0.22, 0.42, 0.34);
  const teacherSlots: {
    group: T.Group;
    id: string;
    home: number;
    hoverOffset: number;
  }[] = [];

  function archiveShelf(x: number, z: number, w: number) {
    const rack = new T.Group();
    rack.position.set(x, 0, z);
    scene.add(rack);
    dataTargets.set(rack, { kind: "place", id: "archives" });
    const side = w / 2 - 0.036;
    const height = 3.38; // True floor-to-ceiling gallery bay matching approved 2900K render!
    const depth = 0.44;
    const galleryOak = 0xd9c2a0;
    const galleryShelf = 0xe1ccb0;
    // Tactile woven medium-warm oatmeal-taupe linen backing so 2900K creamy warm-white shelf halos glow realistically!
    const backPanel = box(rack, 0, height / 2, -0.20, w - 0.04, height, 0.032, 0xc3b096, 0.008, 0.90);
    backPanel.material = archiveLinenMat;
    backPanel.receiveShadow = true;
    for (const edge of [-side, side]) {
      box(rack, edge, height / 2, 0, 0.064, height, depth, galleryOak, 0.010, 0.44, 0.02).receiveShadow = true;
    }
    // Base recessed birch toe-kick plinth matching approved render
    box(rack, 0, 0.08, -0.02, w - 0.06, 0.16, depth - 0.04, 0xcfb692, 0.006, 0.48);

    const tiers = [0.16, 0.70, 1.24, 1.78, 2.32, 2.86, 3.36];
    for (let t = 0; t < tiers.length; t++) {
      const y = tiers[t];
      box(rack, 0, y, 0, w, 0.044, depth + 0.015, galleryShelf, 0.008, 0.42, 0.02).receiveShadow = true;
      // Crisp 2900K creamy warm-white recessed front LED strip + top back-wall & inner side-cheek grazing halo + bottom shadow depth!
      if (t > 0) {
        const bayH = y - tiers[t - 1] - 0.044;
        const innerW = w - 0.13;
        // Razor-crisp 2900K linear LED light bar tucked directly underneath the front shelf lip (exact render look!)
        box(rack, 0, y - 0.026, depth / 2 - 0.055, innerW, 0.011, 0.018, 0xfff9ee).material = archiveLedGlow;
        // Soft 2900K downward grazing glow along the woven linen back wall
        addLedWash(rack, 0, y - 0.024 - bayH * 0.34, -0.176, innerW, bayH * 0.68);
        // Subtle 2900K vertical cheek halos kissing both inner birch side walls (key architectural realism cue!)
        addLedWash(rack, -side + 0.036, y - 0.024 - bayH * 0.30, 0.01, depth - 0.08, bayH * 0.60, { rotY: Math.PI / 2 });
        addLedWash(rack, side - 0.036, y - 0.024 - bayH * 0.30, 0.01, depth - 0.08, bayH * 0.60, { rotY: -Math.PI / 2 });
        // Natural recessed ambient shadow gradient at the lower half of each compartment
        const shadeMesh = new T.Mesh(plane, shelfShadeMat);
        shadeMesh.position.set(0, tiers[t - 1] + 0.022 + bayH * 0.24, -0.177);
        shadeMesh.scale.set(innerW, bayH * 0.48, 1);
        shadeMesh.raycast = () => {};
        rack.add(shadeMesh);
      }
      // Eye-level child keepsake tiers (tiers 1 & 2 -> y=0.70 and y=1.24, plus tier 3 overflow if class > 24!)
      if (t < 1 || t > 3) continue;
      const bins = Math.round((w - 0.14) / 0.28);
      for (let i = 0; i < bins; i++) {
        const innerSpan = w - 0.16;
        const left = -innerSpan / 2 + (innerSpan * (i + 0.5)) / bins;
        const folder = new T.Group();
        folder.position.set(left, y + 0.024, 0.04);
        rack.add(folder);
        const top = 0.35;
        const width = Math.min(0.24, innerSpan / bins - 0.025);
        const slotIdx = fileSlots.length;
        // Lightweight invisible hit-proxy for crisp hover & click without raycasting GLB triangles
        const hitMesh = new T.Mesh(archiveBoxHitGeo, hitProxyMat);
        hitMesh.position.set(0, top / 2, 0);
        hitMesh.userData.hitProxy = true;
        folder.add(hitMesh);

        // Fallback procedural rounded keepsake box hidden automatically once Tripo3D GLB mounts
        const fallbackGroup = new T.Group();
        folder.add(fallbackGroup);
        const color = archiveTones[slotIdx % archiveTones.length];
        box(fallbackGroup, 0, top / 2, 0, width, top, 0.09, color, 0.018, 0.68);
        box(fallbackGroup, -width * 0.34, top * 0.42, 0.048, 0.045, 0.045, 0.014, 0xe8d5b8, 0.012, 0.46);

        mountGlbSlot("archive_box_child", folder, {
          targetHeight: top,
          targetWidth: width,
          yawOffset: 0,
          castShadow: false,
          tintHex: childBoxTints[slotIdx % childBoxTints.length],
          placeholders: [fallbackGroup],
          signal: glbAbort.signal,
        });

        // Clean ivory spine/cover name-tag centered cleanly over the recessed window
        const face = label(folder, 0.126, 0.078, -0.012, 0.212, 0.056, false, [220, 136]);
        const sprout = makeSprout(folder, top + 0.008);
        const radarMesh = makeRadarBar(folder, top - 0.018);
        folder.visible = false;
        fileSlots.push({
          group: folder,
          sprout,
          radarMesh,
          label: face,
          home: folder.position.z,
          start: 0,
          tier: y,
          x: x + left,
          hoverOffset: 0,
          radarOffset: 0,
        });
      }
    }
    block(x, z, w, depth + 0.04);
  }

  // Dedicated Far-Right Full-Height Bay: 教师工作档案专区 (Deep Forest Pine & Walnut-Camel Brass-Trimmed Professional Dossiers — 1:1 with 2900K render!)
  function teacherArchiveShelf(x: number, z: number, w: number) {
    const rack = new T.Group();
    rack.position.set(x, 0, z);
    scene.add(rack);
    const side = w / 2 - 0.036;
    const height = 3.38;
    const depth = 0.44;
    const galleryOak = 0xd9c2a0;
    const galleryShelf = 0xe1ccb0;
    const backPanel = box(rack, 0, height / 2, -0.20, w - 0.04, height, 0.032, 0xc3b096, 0.008, 0.90);
    backPanel.material = archiveLinenMat;
    backPanel.receiveShadow = true;
    for (const edge of [-side, side]) {
      box(rack, edge, height / 2, 0, 0.064, height, depth, galleryOak, 0.010, 0.44, 0.02).receiveShadow = true;
    }
    box(rack, 0, 0.08, -0.02, w - 0.06, 0.16, depth - 0.04, 0xcfb692, 0.006, 0.48);

    const tiers = [0.16, 0.70, 1.24, 1.78, 2.32, 2.86, 3.36];
    for (let t = 0; t < tiers.length; t++) {
      const sy = tiers[t];
      box(rack, 0, sy, 0, w, 0.044, depth + 0.015, galleryShelf, 0.008, 0.42, 0.02).receiveShadow = true;
      if (t > 0) {
        const bayH = sy - tiers[t - 1] - 0.044;
        const innerW = w - 0.13;
        box(rack, 0, sy - 0.026, depth / 2 - 0.055, innerW, 0.011, 0.018, 0xfff9ee).material = archiveLedGlow;
        addLedWash(rack, 0, sy - 0.024 - bayH * 0.34, -0.176, innerW, bayH * 0.68);
        addLedWash(rack, -side + 0.036, sy - 0.024 - bayH * 0.30, 0.01, depth - 0.08, bayH * 0.60, { rotY: Math.PI / 2 });
        addLedWash(rack, side - 0.036, sy - 0.024 - bayH * 0.30, 0.01, depth - 0.08, bayH * 0.60, { rotY: -Math.PI / 2 });
        const shadeMesh = new T.Mesh(plane, shelfShadeMat);
        shadeMesh.position.set(0, tiers[t - 1] + 0.022 + bayH * 0.24, -0.177);
        shadeMesh.scale.set(innerW, bayH * 0.48, 1);
        shadeMesh.raycast = () => {};
        rack.add(shadeMesh);
      }
    }

    // Crisp Chinese Zone Plaque: 「教师工作档案」 mounted neatly on upper eye-level gallery shelf (y=2.04)
    const plaqueBack = box(rack, 0, 2.04, 0.02, 1.10, 0.24, 0.020, 0xfaf5eb, 0.012, 0.65);
    box(rack, 0, 2.04, 0.016, 1.13, 0.27, 0.012, brassAccent, 0.008, 0.28, 0.74);
    const teacherSign = label(rack, 1.04, 0.20, 0, 2.04, 0.036, false, [360, 82]);
    teacherSign.update("teacher-zone-sign", (ctx, cw, ch) => {
      ctx.fillStyle = "#faf6ee";
      ctx.fillRect(0, 0, cw, ch);
      ctx.fillStyle = "#284b3a";
      ctx.fillRect(14, 16, 6, ch - 32);
      ctx.textAlign = "left";
      text(ctx, "教师工作档案", 32, 48, 28, "#224635", cw - 50, 700);
      text(ctx, "5 册班务专匣", 32, 72, 16, "#667c6f", cw - 50, 600);
    });
    dataTargets.set(plaqueBack, { kind: "place", id: "archives" });

    // 5 Sleek Upright Tripo3D Teacher Work Dossiers (alternating Deep Forest Pine Green & Warm Walnut-Camel on eye-level shelf y=1.24!)
    const count = teacherArchives.length;
    const span = w - 0.24;
    teacherArchives.forEach((item, idx) => {
      const bx = -span / 2 + (span * (idx + 0.5)) / count;
      const dossier = new T.Group();
      dossier.position.set(bx, 1.264, 0.03);
      rack.add(dossier);

      const hit = new T.Mesh(teacherBoxHitGeo, hitProxyMat);
      hit.position.set(0, 0.21, 0);
      hit.userData.hitProxy = true;
      dossier.add(hit);

      const fallback = new T.Group();
      dossier.add(fallback);
      const toneHex = item.tone === "green" ? 0x284b3a : 0x9c7e5e;
      box(fallback, 0, 0.21, 0, 0.14, 0.42, 0.30, toneHex, 0.010, 0.62);
      box(fallback, 0, 0.22, 0.155, 0.085, 0.12, 0.008, brassAccent, 0.003, 0.28, 0.74);

      const slotName: GlbSlotId = item.tone === "green" ? "archive_box_teacher_green" : "archive_box_teacher_walnut";
      mountGlbSlot(slotName, dossier, {
        targetHeight: 0.43,
        targetWidth: 0.35,
        yawOffset: -Math.PI / 2,
        castShadow: false,
        placeholders: [fallback],
        signal: glbAbort.signal,
      });

      const spinePlate = label(dossier, 0.105, 0.068, 0, 0.198, 0.172, false, [180, 116]);
      spinePlate.update(`teacher-box-${item.id}`, (ctx, cw, ch) => {
        ctx.fillStyle = "#c9ae7a";
        ctx.fillRect(0, 0, cw, ch);
        ctx.fillStyle = "#faf7f0";
        ctx.fillRect(8, 8, cw - 16, ch - 16);
        ctx.textAlign = "center";
        text(ctx, item.short, cw / 2, 54, 28, "#234233", cw - 24, 750);
        text(ctx, item.subtitle.slice(0, 6), cw / 2, 88, 17, "#5e7466", cw - 24, 600);
      });

      dataTargets.set(dossier, { kind: "teacher-archive", id: item.id });
      teacherSlots.push({ group: dossier, id: item.id, home: dossier.position.z, hoverOffset: 0 });
    });

    // Lower tier decorative companion archival volumes (y=0.70, matching the rich dual-row dossier look in our 2900K render!)
    for (let j = 0; j < 5; j++) {
      const bx = -span / 2 + (span * (j + 0.5)) / 5;
      const dec = new T.Group();
      dec.position.set(bx, 0.724, 0.03);
      rack.add(dec);
      const decSlot: GlbSlotId = j % 2 === 1 ? "archive_box_teacher_green" : "archive_box_teacher_walnut";
      mountGlbSlot(decSlot, dec, {
        targetHeight: 0.43,
        targetWidth: 0.35,
        yawOffset: -Math.PI / 2,
        castShadow: false,
        signal: glbAbort.signal,
      });
    }
    block(x, z, w, depth + 0.06);
  }

  // 4 Full-height bays separated evenly by the 5 fluted oak slat columns!
  archiveShelf(-2.14, -6.64, 1.54);
  archiveShelf(-0.26, -6.64, 1.54);
  archiveShelf(1.62, -6.64, 1.54);
  teacherArchiveShelf(3.48, -6.64, 1.50);
  const shelfCapacity = fileSlots.length;
  const centerShelf = 1.24;
  fileSlots.sort(
    (a, b) => Math.abs(a.tier - centerShelf) - Math.abs(b.tier - centerShelf) || Math.abs(a.x - 0.0) - Math.abs(b.x - 0.0),
  );

  // Harmonized Nordic Luxury Archive Gallery Furniture: Travertine & Fluted-Oak Curator Console + Brass Lamp + Sage-Bouclé Reading Corner!
  const galleryConsole = new T.Group();
  galleryConsole.position.set(-1.85, 0, -5.02);
  scene.add(galleryConsole);
  // Warm fluted honey-oak cabinet base + pale cream travertine stone countertop
  box(galleryConsole, 0, 0.35, 0, 1.46, 0.70, 0.46, 0xd4b58d, 0.030, 0.48, 0.04).castShadow = true;
  for (let fx = -0.62; fx <= 0.62; fx += 0.11) {
    box(galleryConsole, fx, 0.35, 0.236, 0.034, 0.62, 0.016, 0xc3a076, 0.008, 0.50);
  }
  box(galleryConsole, 0, 0.725, 0, 1.54, 0.046, 0.52, 0xf4eee3, 0.018, 0.52, 0.04).castShadow = true;
  // Satin-brass gallery mushroom reading lamp on console
  cylinder(galleryConsole, 0.45, 0.765, 0, 0.085, 0.092, 0.024, brassAccent, 16, 0.26, 0.76);
  cylinder(galleryConsole, 0.45, 0.94, 0, 0.014, 0.014, 0.33, brassAccent, 10, 0.26, 0.76);
  sphere(galleryConsole, 0.45, 1.11, 0, 0.135, 0.075, 0.135, brassAccent, 0.24, 0.74);
  sphere(galleryConsole, 0.45, 1.05, 0, 0.042, 0.042, 0.042, 0xffe6b3, 0.2).material = amberOrbMat;
  // Open cream linen illustrated Growth Book ("兴趣地图" spread motif) & oak picture-book easel on console
  dataTargets.set(galleryConsole, { kind: "place", id: "archives" });
  box(galleryConsole, -0.14, 0.762, 0.02, 0.46, 0.024, 0.31, 0x3b6a52, 0.006, 0.78);
  box(galleryConsole, -0.14, 0.777, 0.02, 0.42, 0.012, 0.27, 0xfaf5ea, 0.004, 0.90);
  // Subtle miniature watercolor island & photo-card accents painted onto the open book spread
  box(galleryConsole, -0.24, 0.784, 0.02, 0.16, 0.003, 0.18, 0xbdd3b0, 0.001, 0.86);
  box(galleryConsole, -0.24, 0.786, 0.06, 0.06, 0.002, 0.05, 0xa8cde0, 0.001, 0.72);
  box(galleryConsole, -0.04, 0.784, -0.03, 0.13, 0.003, 0.09, 0xedd5b0, 0.001, 0.86);
  box(galleryConsole, -0.04, 0.784, 0.07, 0.13, 0.003, 0.07, 0xdfece1, 0.001, 0.86);
  // Warm oak tabletop picture-book easel displaying a framed storybook cover
  const miniEasel = new T.Group();
  miniEasel.position.set(-0.54, 0.75, -0.02);
  miniEasel.rotation.y = 0.28;
  galleryConsole.add(miniEasel);
  box(miniEasel, 0, 0.012, 0.02, 0.20, 0.018, 0.14, 0xc7a376, 0.004, 0.46);
  const easelBack = box(miniEasel, 0, 0.125, -0.045, 0.026, 0.24, 0.018, 0xb89265, 0.004, 0.48);
  easelBack.rotation.x = 0.32;
  const bookStand = new T.Group();
  bookStand.position.set(0, 0.14, 0.01);
  bookStand.rotation.x = -0.22;
  miniEasel.add(bookStand);
  box(bookStand, 0, 0, 0, 0.22, 0.26, 0.018, 0xfaf5ea, 0.005, 0.72);
  box(bookStand, 0, 0.02, 0.011, 0.175, 0.155, 0.004, 0xc9dabf, 0.002, 0.82);
  box(bookStand, 0, -0.085, 0.011, 0.14, 0.018, 0.004, 0x2a5f46, 0.002, 0.78);
  block(-1.85, -5.02, 1.56, 0.56);

  // Warm Kindergarten Storybook Nook Garland: delicate string + warm fairy bulbs + miniature pastel polaroid cards across Archive Room arch
  const buntingGroup = new T.Group();
  scene.add(buntingGroup);
  const buntingSpanLeft = utility.left + 0.45;
  const buntingSpanRight = utility.right - 0.45;
  const buntingZ = utility.front - 0.18;
  const buntingCards = 9;
  const polaroidTones = [0xf6e6d4, 0xddebe0, 0xf3e0dc, 0xe2eaf2, 0xf5ecd2];
  for (let i = 0; i < buntingCards; i++) {
    const t = (i + 0.5) / buntingCards;
    const bx = T.MathUtils.lerp(buntingSpanLeft, buntingSpanRight, t);
    const sag = Math.sin(t * Math.PI) * 0.24;
    const by = 2.92 - sag;
    // Soft warm fairy light bulb tucked right above each card
    const bulb = sphere(buntingGroup, bx, by + 0.04, buntingZ, 0.022, 0.022, 0.022, 0xffe4aa, 0.2);
    bulb.material = amberOrbMat;
    // Tiny angled matte polaroid keepsake card hung by brass clip
    const cardWrap = new T.Group();
    cardWrap.position.set(bx, by - 0.11, buntingZ);
    cardWrap.rotation.z = (i % 2 === 0 ? 1 : -1) * 0.07;
    buntingGroup.add(cardWrap);
    box(cardWrap, 0, 0.105, 0, 0.018, 0.028, 0.014, brassAccent, 0.002, 0.3, 0.72);
    box(cardWrap, 0, 0, 0, 0.17, 0.20, 0.009, 0xfbf7ef, 0.003, 0.86);
    box(cardWrap, 0, 0.016, 0.006, 0.135, 0.13, 0.003, polaroidTones[i % polaroidTones.length], 0.001, 0.84);
  }
  // Delicate brass cord connecting the garland segments
  for (let i = 0; i < buntingCards; i++) {
    const t0 = i / buntingCards;
    const t1 = (i + 1) / buntingCards;
    const x0 = T.MathUtils.lerp(buntingSpanLeft, buntingSpanRight, t0);
    const x1 = T.MathUtils.lerp(buntingSpanLeft, buntingSpanRight, t1);
    const y0 = 2.96 - Math.sin(t0 * Math.PI) * 0.24;
    const y1 = 2.96 - Math.sin(t1 * Math.PI) * 0.24;
    const len = Math.hypot(x1 - x0, y1 - y0);
    const seg = box(buntingGroup, (x0 + x1) / 2, (y0 + y1) / 2, buntingZ, len, 0.008, 0.008, 0xc7a77b, 0.002, 0.45, 0.45);
    seg.rotation.z = Math.atan2(y1 - y0, x1 - x0);
  }

  // Soft sunlit sage-bouclé reading armchair + petite round travertine side table inside right wing!
  const galleryChair = new T.Group();
  galleryChair.position.set(2.85, 0, -5.18);
  galleryChair.rotation.y = -0.58;
  scene.add(galleryChair);
  shadow(galleryChair, 0, 0, 1.05, 1.0);
  const galleryChairProc = new T.Group();
  galleryChair.add(galleryChairProc);
  const gSeat = box(galleryChairProc, 0, 0.34, 0, 0.76, 0.24, 0.70, 0x9ab2a2, 0.09, 0.88);
  gSeat.material = boucleSageMat;
  gSeat.castShadow = true;
  const gBack = box(galleryChairProc, 0, 0.74, -0.26, 0.78, 0.64, 0.18, 0x90a998, 0.09, 0.88);
  gBack.material = boucleSageMat;
  gBack.castShadow = true;
  for (const side of [-1, 1]) {
    const gArm = box(galleryChairProc, side * 0.36, 0.54, 0.02, 0.14, 0.30, 0.64, 0xa3baab, 0.06, 0.88);
    gArm.material = boucleSageMat;
    for (const dz of [-0.24, 0.24]) cylinder(galleryChairProc, side * 0.28, 0.12, dz, 0.022, 0.016, 0.24, 0xc8a77e, 10, 0.44);
  }
  mountGlbSlot("armchair", galleryChair, {
    targetHeight: 0.96,
    targetWidth: 0.88,
    placeholders: [galleryChairProc],
    signal: glbAbort.signal,
    onMounted: markShadowDirty,
  });
  // Petite round travertine & brass side table beside the reading chair
  cylinder(scene, 2.02, 0.25, -5.32, 0.018, 0.022, 0.48, brassAccent, 12, 0.28, 0.76);
  cylinder(scene, 2.02, 0.025, -5.32, 0.14, 0.15, 0.024, brassAccent, 18, 0.28, 0.76);
  cylinder(scene, 2.02, 0.50, -5.32, 0.24, 0.24, 0.028, 0xf4eee3, 24, 0.52);
  block(2.85, -5.18, 0.86, 0.86);

  // =========================================================================
  // REAL KINDERGARTEN CLASSROOM FURNISHINGS — MOVABLE ZONES + LENS OVERLAYS!
  // =========================================================================
  const records = new Map<string, T.Object3D>();
  const zoneGroups = new Map<ClassroomZoneId, T.Group>();
  const zoneBlockers = new Map<ClassroomZoneId, { box: Blocker; offset: Position }[]>();

  function addZoneBlocker(id: ClassroomZoneId, width: number, depth: number, offset = { x: 0, z: 0 }) {
    const group = zoneGroups.get(id)!;
    const box = { x: group.position.x + offset.x, z: group.position.z + offset.z, width, depth };
    blockers.push(box);
    const entries = zoneBlockers.get(id) ?? [];
    entries.push({ box, offset });
    zoneBlockers.set(id, entries);
  }

  // Soft radial floor heatmap halo texture (shared across all 4 zones!)
  const heatCanvas = document.createElement("canvas");
  heatCanvas.width = 128;
  heatCanvas.height = 128;
  const heatCtx = heatCanvas.getContext("2d")!;
  const heatGrad = heatCtx.createRadialGradient(64, 64, 6, 64, 64, 60);
  heatGrad.addColorStop(0, "rgba(255, 255, 255, 0.88)");
  heatGrad.addColorStop(0.55, "rgba(255, 255, 255, 0.36)");
  heatGrad.addColorStop(1, "rgba(255, 255, 255, 0)");
  heatCtx.fillStyle = heatGrad;
  heatCtx.fillRect(0, 0, 128, 128);
  const heatHaloMap = new T.CanvasTexture(heatCanvas);
  const heatHaloGeo = new T.PlaneGeometry(1, 1);

  const zoneHeatMeshes = new Map<ClassroomZoneId, { mesh: T.Mesh; mat: T.MeshBasicMaterial }>();
  const zoneEditRings = new Map<ClassroomZoneId, { mesh: T.Mesh; arrow: T.Mesh; mat: T.MeshBasicMaterial }>();

  function attachZoneOverlays(zoneId: ClassroomZoneId, group: T.Group, radius: number) {
    const heatMat = new T.MeshBasicMaterial({
      map: heatHaloMap,
      color: 0xe6a145,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -3,
    });
    const heatMesh = new T.Mesh(heatHaloGeo, heatMat);
    heatMesh.rotation.x = -Math.PI / 2;
    heatMesh.position.set(0, 0.025, 0);
    heatMesh.scale.set(radius * 2.4, radius * 2.4, 1);
    heatMesh.visible = false;
    heatMesh.userData.ignoreLayoutPick = true;
    group.add(heatMesh);
    zoneHeatMeshes.set(zoneId, { mesh: heatMesh, mat: heatMat });

    const editMat = new T.MeshBasicMaterial({
      color: 0x2a7a56,
      transparent: true,
      opacity: 0.78,
      depthWrite: false,
      side: T.DoubleSide,
    });
    const editMesh = new T.Mesh(new T.RingGeometry(radius - 0.04, radius + 0.055, 48), editMat);
    editMesh.rotation.x = -Math.PI / 2;
    editMesh.position.set(0, 0.031, 0);
    editMesh.visible = false;
    group.add(editMesh);
    const arrow = new T.Mesh(new T.CircleGeometry(0.16, 3, -Math.PI / 2), editMat);
    arrow.rotation.x = -Math.PI / 2;
    arrow.position.set(0, 0.036, radius + 0.10);
    arrow.visible = false;
    group.add(arrow);
    zoneEditRings.set(zoneId, { mesh: editMesh, arrow, mat: editMat });
  }

  // Sculpted Direction-A muted-sage studio chairs (parented to zone group so dragging moves chairs seamlessly!)
  const chair = (parent: T.Object3D, x: number, z: number, color: number, rotation = 0) => {
    const group = new T.Group();
    group.position.set(x, 0, z);
    group.rotation.y = rotation;
    parent.add(group);
    shadow(group, 0, 0, 0.78, 0.78);
    const proc = new T.Group();
    group.add(proc);
    box(proc, 0, 0.36, 0, 0.44, 0.075, 0.42, color, 0.038, 0.70).castShadow = true;
    box(proc, 0, 0.60, 0.19, 0.44, 0.34, 0.07, color, 0.036, 0.70).castShadow = true;
    for (const dx of [-0.15, 0.15]) {
      for (const dz of [-0.14, 0.14]) cylinder(proc, dx, 0.18, dz, 0.018, 0.015, 0.36, trim, 10, 0.46);
    }
    mountGlbSlot("chair_studio", group, {
      targetHeight: 0.78,
      targetWidth: 0.52,
      yawOffset: Math.PI / 2,
      castShadow: false,
      placeholders: [proc],
      signal: glbAbort.signal,
    });
    return group;
  };

  // Lower authentic kindergarten child chair (seat 0.24m, back 0.41m — parented to its round activity table!)
  function childChair(parent: T.Object3D, x: number, z: number, rotation = 0) {
    const g = new T.Group();
    g.position.set(x, 0, z);
    g.rotation.y = rotation;
    parent.add(g);
    shadow(g, 0, 0, 0.48, 0.48);
    const proc = new T.Group();
    g.add(proc);
    box(proc, 0, 0.24, 0, 0.30, 0.044, 0.28, 0x99b39d, 0.022, 0.66).castShadow = true;
    box(proc, 0, 0.40, 0.125, 0.30, 0.24, 0.046, 0x8ea992, 0.026, 0.66).castShadow = true;
    for (const side of [-0.135, 0.135]) {
      box(proc, side, 0.125, 0, 0.032, 0.25, 0.26, 0xd4b48a, 0.012, 0.48).castShadow = true;
    }
    mountGlbSlot("chair_kids", g, {
      targetHeight: 0.52,
      targetWidth: 0.38,
      castShadow: false,
      placeholders: [proc],
      signal: glbAbort.signal,
    });
    return g;
  }

  // =========================================================================
  // ALL 7 AUTHENTIC KINDERGARTEN ZONES WITH FRESHLY MODELED TRIPO3D GLB PROPS!
  // =========================================================================
  function createZoneRoot(id: ClassroomZoneId, x: number, z: number, radius: number, blockW = 1.65, blockD = 1.55) {
    const g = new T.Group();
    g.position.set(x, 0, z);
    scene.add(g);
    zoneGroups.set(id, g);
    attachZoneOverlays(id, g, radius);
    const hit = new T.Mesh(roundTableHitGeo, hitProxyMat);
    hit.position.y = 0.28;
    hit.userData.hitProxy = true;
    g.add(hit);
    addZoneBlocker(id, blockW, blockD);
    return g;
  }

  // 1) 阅读区 (reading — front-right canvas teepee + window reading lounge anchor)
  const readingZone = createZoneRoot("reading", 4.55, 4.65, 1.25, 1.3, 1.3);

  // 2) 建构区 (blocks — front-left Tripo3D rainbow arched wooden block bridge set + wooden play rug!)
  const blocksZone = createZoneRoot("blocks", -3.55, 3.35, 1.3, 1.72, 1.55);
  box(blocksZone, 0, 0.015, 0, 2.05, 0.016, 1.65, 0xeae2d2, 0.02, 0.92).receiveShadow = true;
  shadow(blocksZone, 0, 0, 1.65, 1.35);
  mountGlbSlot("prop_blocks_bridge", blocksZone, {
    targetHeight: 0.74,
    targetWidth: 1.56,
    yawOffset: 0.28,
    signal: glbAbort.signal,
    onMounted: markShadowDirty,
  });

  // 3) 美工区 (art — mid-left Tripo3D birch kids art table + twin wooden painting easel!)
  const artZone = createZoneRoot("art", -4.25, 0.15, 1.25, 1.65, 1.75);
  shadow(artZone, 0, 0.15, 1.55, 1.45);
  const artTableSlot = new T.Group();
  artTableSlot.position.set(0.12, 0, 0.24);
  artZone.add(artTableSlot);
  mountGlbSlot("prop_art_table", artTableSlot, {
    targetHeight: 0.66,
    targetWidth: 1.46,
    yawOffset: Math.PI / 2,
    signal: glbAbort.signal,
    onMounted: markShadowDirty,
  });
  const easelSlot = new T.Group();
  easelSlot.position.set(-0.55, 0, -0.78);
  easelSlot.rotation.y = 0.65;
  artZone.add(easelSlot);
  shadow(easelSlot, 0, 0, 0.9, 0.85);
  mountGlbSlot("prop_art_easel", easelSlot, {
    targetHeight: 1.18,
    targetWidth: 0.88,
    signal: glbAbort.signal,
    onMounted: markShadowDirty,
  });

  // 4) 益智区 (puzzle — back-left low round oak table + Tripo3D Montessori balance scale & sorting tray!)
  const puzzleZone = createZoneRoot("puzzle", -4.25, -2.65, 1.15, 1.65, 1.65);
  shadow(puzzleZone, 0, 0, 1.65, 1.65);
  const puzzleTableProc = new T.Group();
  puzzleZone.add(puzzleTableProc);
  cylinder(puzzleTableProc, 0, 0.44, 0, 0.62, 0.62, 0.052, 0x9cb59f, 28, 0.56).castShadow = true;
  mountGlbSlot("table_round", puzzleZone, {
    targetHeight: 0.46,
    targetWidth: 1.26,
    placeholders: [puzzleTableProc],
    signal: glbAbort.signal,
    onMounted: markShadowDirty,
  });
  for (let i = 0; i < 3; i++) {
    const a = (i * Math.PI * 2) / 3 + 0.45;
    childChair(puzzleZone, Math.cos(a) * 0.76, Math.sin(a) * 0.76, -a + Math.PI / 2);
  }
  const scaleSlot = new T.Group();
  scaleSlot.position.set(0, 0.46, 0);
  puzzleZone.add(scaleSlot);
  mountGlbSlot("prop_puzzle_scale", scaleSlot, {
    targetHeight: 0.40,
    targetWidth: 0.86,
    yawOffset: 0.35,
    castShadow: false,
    signal: glbAbort.signal,
  });

  // 5) 表演区 (performance — rear-right upright piano + Tripo3D Orff xylophone & rhythm stand!)
  const perfZone = createZoneRoot("performance", 4.45, -2.25, 1.18, 1.45, 1.35);
  shadow(perfZone, 0, 0, 1.25, 1.0);
  mountGlbSlot("prop_music_stand", perfZone, {
    targetHeight: 0.96,
    targetWidth: 1.18,
    yawOffset: -Math.PI / 2,
    signal: glbAbort.signal,
    onMounted: markShadowDirty,
  });

  // 6) 角色游戏区 (dramatic — mid-right Nordic birch play kitchen & cafe + tea corner!)
  const dramaticZone = createZoneRoot("dramatic", 4.25, 1.35, 1.22, 1.48, 1.45);
  shadow(dramaticZone, 0, 0, 1.45, 1.05);
  mountGlbSlot("prop_play_kitchen", dramaticZone, {
    targetHeight: 1.04,
    targetWidth: 1.36,
    yawOffset: -Math.PI / 2,
    signal: glbAbort.signal,
    onMounted: markShadowDirty,
  });

  // 7) 体育游戏区 (sports — indoor Pikler climbing arch + pastel soft climbing blocks flowing straight out to sunlit courtyard!)
  const sportsZone = createZoneRoot("sports", -0.25, 5.15, 1.4, 2.2, 1.25);
  const piklerSlot = new T.Group();
  piklerSlot.position.set(-0.72, 0.014, -0.22);
  piklerSlot.rotation.y = 0.25;
  sportsZone.add(piklerSlot);
  shadow(piklerSlot, 0, 0, 1.18, 0.92);
  mountGlbSlot("prop_pikler_arch", piklerSlot, {
    targetHeight: 0.72,
    targetWidth: 1.14,
    signal: glbAbort.signal,
    onMounted: markShadowDirty,
  });
  const softClimbSlot = new T.Group();
  softClimbSlot.position.set(0.78, 0.014, -0.15);
  softClimbSlot.rotation.y = -0.32;
  sportsZone.add(softClimbSlot);
  shadow(softClimbSlot, 0, 0, 1.22, 0.98);
  mountGlbSlot("prop_soft_climb", softClimbSlot, {
    targetHeight: 0.56,
    targetWidth: 1.22,
    signal: glbAbort.signal,
    onMounted: markShadowDirty,
  });

  function book(parent: T.Object3D, x: number, y: number, z: number, color: number, rotation = 0) {
    const group = new T.Group();
    group.position.set(x, y, z);
    group.rotation.y = rotation;
    parent.add(group);
    box(group, 0, 0, 0, 0.28, 0.044, 0.36, color, 0.016, 0.65);
    box(group, 0.022, 0.018, 0, 0.22, 0.026, 0.30, cream, 0.01).material = notebookPaper;
    return group;
  }

  function disk(parent: T.Object3D, x: number, y: number, z: number, size: number) {
    cylinder(parent, x, y, z, size, size, 0.03, 0x4f6b5f, 28, 0.48, 0.12);
    compassColors.forEach((color, i) => {
      const part = mesh(
        new T.RingGeometry(size * 0.24, size * 0.91, 10, 1, (i * Math.PI) / 3 + 0.044, Math.PI / 3 - 0.09),
        color,
        parent,
        x,
        y + 0.018,
        z,
        0.55,
      );
      part.rotation.x = -Math.PI / 2;
    });
  }

  // Low birch picture-book display along the left floor-standing felt wall (open front book display rail!)
  for (const lz of [-1.45, 1.75]) {
    const shelf = new T.Group();
    shelf.position.set(room.left + 0.30, 0, lz);
    shelf.rotation.y = Math.PI / 2;
    scene.add(shelf);
    box(shelf, 0, 0.38, -0.02, 1.85, 0.76, 0.32, 0xdcc09a, 0.024, 0.48).castShadow = true;
    box(shelf, 0, 0.78, 0, 1.90, 0.042, 0.40, pale, 0.014, 0.42).material = woodFinish;
    // Slim birch front retainer rails holding the picture books cleanly visible
    box(shelf, 0, 0.46, 0.185, 1.78, 0.032, 0.022, 0xcfae82, 0.006, 0.46);
    for (const bx of [-0.64, -0.32, 0, 0.32, 0.64]) {
      box(shelf, bx, 0.57, 0.162, 0.22, 0.28, 0.036, [0x92a896, 0xdab784, 0xcf9e88, 0x99aab8, 0xbeaeb8][Math.abs(Math.round(bx * 3)) % 5], 0.010, 0.66);
    }
    block(room.left + 0.34, lz, 0.46, 1.95);
  }

  // Low curved mint-trimmed play material shelf tucked along left wall beside Blocks zone (keeping south terrace wide open!)
  const playShelf = new T.Group();
  playShelf.position.set(room.left + 0.34, 0, 3.85);
  playShelf.rotation.y = Math.PI / 2;
  scene.add(playShelf);
  box(playShelf, 0, 0.32, 0, 1.50, 0.62, 0.40, 0xdcc09a, 0.028, 0.48).castShadow = true;
  for (const sx of [-0.76, 0.76]) {
    box(playShelf, sx, 0.32, 0, 0.046, 0.66, 0.42, 0x99b39d, 0.018, 0.62);
  }
  box(playShelf, -0.32, 0.69, 0, 0.32, 0.11, 0.24, 0xd2b082, 0.018, 0.62);
  box(playShelf, 0.30, 0.69, 0, 0.32, 0.11, 0.24, 0x9db5a0, 0.018, 0.62);
  block(room.left + 0.36, 3.85, 0.48, 1.62);

  // Lower, Sleeker Central Direction-A Oak Studio Table (方桌审核台 — height 0.66m, movable zone!)
  const review = new T.Group();
  review.position.set(reviewStation.x, 0, reviewStation.z);
  scene.add(review);
  zoneGroups.set("review", review);
  attachZoneOverlays("review", review, 1.48);
  shadow(review, 0, 0, 2.75, 1.65);
  const tabletop = box(review, 0, 0.66, 0, 2.20, 0.082, 1.04, 0xdcc098, 0.042, 0.40);
  tabletop.material = woodFinish;
  tabletop.castShadow = true;
  tabletop.receiveShadow = true;
  for (const x of [-0.90, 0.90]) {
    for (const z of [-0.39, 0.39]) cylinder(review, x, 0.32, z, 0.036, 0.046, 0.64, trim, 14, 0.46);
  }
  disk(review, -0.14, 0.715, -0.02, 0.28);
  const reviewDial = liveSurface(256, 256, new T.CircleGeometry(0.22, 48));
  reviewDial.mesh.position.set(-0.14, 0.745, -0.02);
  reviewDial.mesh.rotation.set(-Math.PI / 2, 0, Math.PI);
  review.add(reviewDial.mesh);
  surfaces.push(reviewDial);
  dataTargets.set(reviewDial.mesh, { kind: "step", id: "review" });
  dataTargets.set(tabletop, { kind: "step", id: "review" });

  const reviewStack = new T.Group();
  review.add(reviewStack);
  book(reviewStack, 0.54, 0.73, 0.05, 0xc08f73, -0.36);
  for (let i = 0; i < 3; i++) {
    book(reviewStack, -0.74, 0.73 + i * 0.042, -0.15, [0x829985, 0xd1ad86, 0xa89b9d][i], 0.08 + i * 0.05);
  }
  plant(review, 0.42, 0.705, -0.26, 0.48);
  // 4 ergonomic studio chairs around the ONE compact rear-center 4-seat oak studio table (strictly 4 core merged Skills!)
  for (const dx of [-0.54, 0.54]) {
    chair(review, dx, -0.85, 0x89a18d, Math.PI);
    chair(review, dx, 0.85, 0x94ab97, 0);
  }
  addZoneBlocker("review", 2.26, 1.56);
  const workstationHitGeo = new T.BoxGeometry(1.12, 0.88, 0.68);

  // 3D Sociogram Silk Arcs Layer (P0-1 Social Lens)
  const socialArcGroup = new T.Group();
  scene.add(socialArcGroup);
  const socialArcGeos: T.BufferGeometry[] = [];
  const socialNodeGeo = new T.SphereGeometry(0.085, 16, 12);
  const socialArcMat = new T.MeshBasicMaterial({
    color: 0xdba04a,
    transparent: true,
    opacity: 0.78,
    depthWrite: false,
  });
  const socialNodeMat = new T.MeshBasicMaterial({
    color: 0x3b8662,
    transparent: true,
    opacity: 0.88,
    depthWrite: false,
  });
  function clearSocialArcs() {
    socialArcGroup.clear();
    for (const g of socialArcGeos) g.dispose();
    socialArcGeos.length = 0;
  }

  // Calm window-side linen lounge chairs tucked neatly inside front-right Reading Nook (leaving terrace opening clear!)
  for (const [x, z, angle] of [
    [3.55, 5.55, 0.48],
    [4.65, 5.88, -0.32],
  ]) {
    const lounge = new T.Group();
    const offset = { x: x - readingZone.position.x, z: z - readingZone.position.z };
    lounge.position.set(offset.x, 0, offset.z);
    lounge.rotation.y = angle;
    readingZone.add(lounge);
    shadow(lounge, 0, 0, 1.02, 0.92);
    const proc = new T.Group();
    lounge.add(proc);
    const lBase = box(proc, 0, 0.28, 0, 0.72, 0.36, 0.64, 0xebe2d3, 0.11, 0.82);
    lBase.material = boucleCreamMat;
    lBase.castShadow = true;
    const lBack = box(proc, 0, 0.54, 0.22, 0.68, 0.38, 0.15, 0xf0e9dc, 0.084, 0.82);
    lBack.material = boucleCreamMat;
    for (const side of [-1, 1]) {
      const lArm = box(proc, side * 0.33, 0.45, 0, 0.125, 0.18, 0.58, 0xede5d7, 0.064, 0.82);
      lArm.material = boucleCreamMat;
    }
    const lPillow = box(proc, -0.08, 0.55, 0.11, 0.25, 0.22, 0.075, 0x8da591, 0.038, 0.84);
    lPillow.material = boucleSageMat;
    lPillow.rotation.z = 0.14;
    mountGlbSlot("lounge_chair", lounge, {
      targetHeight: 0.76,
      targetWidth: 0.78,
      placeholders: [proc],
      signal: glbAbort.signal,
      onMounted: markShadowDirty,
    });
    addZoneBlocker("reading", 0.66, 0.66, offset);
  }

  const moveFree = (x: number, z: number, margin = 0.22) => {
    const insideRoom = x >= bounds.left && x <= bounds.right && z >= bounds.back && z <= bounds.front;
    const throughDoor = z > bounds.front && z <= room.front + 0.30 &&
      windows.some(([left, right]) => x >= left + margin && x <= right - margin);
    const inYard = x >= playgroundYard.left + margin && x <= playgroundYard.right - margin &&
      z > room.front + 0.30 && z <= playgroundYard.rear - 0.30;
    if (!insideRoom && !throughDoor && !inYard) return false;
    return blockers.every((b) => {
      const dx = x - b.x;
      const dz = z - b.z;
      const local = b.yaw ? rotateOffset(dx, dz, -b.yaw) : { x: dx, z: dz };
      return Math.abs(local.x) > b.width / 2 + margin || Math.abs(local.z) > b.depth / 2 + margin;
    });
  };

  let grid: T.Vector3[] = [];
  let adjacent: number[][] = [];
  function rebuildNavGrid() {
    const nextGrid: T.Vector3[] = [];
    const coordinates = new Map<string, number>();
    const offsets: [number, number][] = [];
    const spacing = 0.38;
    for (let ix = 0; playgroundYard.left + ix * spacing <= playgroundYard.right; ix++) {
      for (let iz = 0; bounds.back + iz * spacing <= playgroundYard.rear; iz++) {
        const x = playgroundYard.left + ix * spacing;
        const z = bounds.back + iz * spacing;
        if (!moveFree(x, z)) continue;
        coordinates.set(`${ix},${iz}`, nextGrid.length);
        offsets.push([ix, iz]);
        nextGrid.push(new T.Vector3(x, 0, z));
      }
    }
    grid = nextGrid;
    adjacent = offsets.map(([x, z]) => {
      const neighbors = [coordinates.get(`${x - 1},${z}`), coordinates.get(`${x + 1},${z}`),
        coordinates.get(`${x},${z - 1}`), coordinates.get(`${x},${z + 1}`)];
      return neighbors.filter((i): i is number => i !== undefined);
    });
  }
  rebuildNavGrid();
  const nearest = (p: Position) =>
    grid.length ? grid.reduce((best, v, i) => (distance(v, p) < distance(grid[best], p) ? i : best), 0) : -1;

  function route(from: Position, to: Position) {
    if (!grid.length) return [];
    const first = nearest(from);
    const last = nearest(to);
    if (first < 0 || last < 0) return [];
    const trail = new Map([[first, -1]]);
    const queued = [first];
    for (let current = 0; current < queued.length && !trail.has(last); current++) {
      for (const next of adjacent[queued[current]]) {
        if (!trail.has(next)) {
          trail.set(next, queued[current]);
          queued.push(next);
        }
      }
    }
    if (!trail.has(last)) return [];
    const path: T.Vector3[] = [];
    for (let at = last; at !== -1; at = trail.get(at)!) path.push(grid[at]);
    return [...path.reverse(), new T.Vector3(to.x, 0, to.z)];
  }

  // =========================================================================
  // CERAMIC-MATTE DESIGNER FIGURINE AI HELPERS
  // =========================================================================
  // Keep all buddy idle stops well clear of the front-left entry camera so nobody ever photobombs the lens!
  const idleStops: Record<string, Position> = {
    media: { x: -2.85, z: -0.25 },
    notice: { x: -0.55, z: -0.55 },
    daily: { x: -3.25, z: -3.15 },
    recognize: { x: 4.35, z: 1.45 },
    respond: { x: 3.75, z: 3.95 },
    assemble: { x: 2.75, z: -3.45 },
    research: { x: 4.15, z: -0.85 },
    coordinator: { x: -0.25, z: 1.05 },
  };

  function makeActor(id: string, index: number, customSpec?: Station) {
    const s = customSpec || stations[id];
    const body = new T.Group();
    const model = new T.Group();
    const procRig = new T.Group();
    model.scale.setScalar(0.88);
    shadow(body, 0, 0, 0.76, 0.64);
    const hitMesh = new T.Mesh(buddyHitGeo, hitProxyMat);
    hitMesh.position.y = 0.76;
    hitMesh.userData.hitProxy = true;
    body.add(hitMesh);
    model.add(procRig);
    body.add(model);
    scene.add(body);
    if (id === "coordinator") {
      const base = ring(body, 0, 0.032, 0, 0.26, 0.015, 0xd8c382, 0.42, 0.25);
      base.rotation.x = -Math.PI / 2;
    }
    const rgba = skinColors[index % skinColors.length];
    const face = new T.Group();
    face.position.y = 1.34;
    procRig.add(face);
    // Warm matte Nordic ceramic-wood head & delicate minimal features (Direction A art-toy aesthetic!)
    sphere(face, 0, 0.017, 0, 0.235, 0.262, 0.218, rgba, 0.58);
    const eyes: T.Mesh[] = [];
    for (const side of [-1, 1]) {
      sphere(face, side * 0.238, -0.012, 0.005, 0.046, 0.062, 0.038, rgba, 0.58);
      eyes.push(sphere(face, side * 0.080, 0.012, 0.210, 0.017, 0.020, 0.014, 0x3b312a, 0.34));
      sphere(face, side * 0.128, -0.046, 0.178, 0.034, 0.018, 0.018, 0xe4a793, 0.68);
    }
    sphere(face, 0, -0.028, 0.222, 0.028, 0.030, 0.026, rgba, 0.58);
    for (let i = -2; i <= 2; i++) {
      sphere(face, i * 0.012, -0.092 + i * i * 0.0012, 0.208 + (0.016 - Math.abs(i) * 0.002), 0.008, 0.006, 0.006, 0xa87164, 0.62);
    }
    if (!geometries.has("hairCap")) {
      geometries.set("hairCap", new T.SphereGeometry(1, 24, 14, 0, Math.PI * 2, 0, Math.PI * 0.54));
    }
    const textureHair = mesh(geometries.get("hairCap")!, s.hair, face, 0, 0.048, -0.020, 0.62);
    textureHair.scale.set(0.250, 0.258, 0.230);
    sphere(face, 0, 0.078, -0.105, 0.224, 0.204, 0.140, s.hair, 0.62);
    if (s.style === "curly") {
      for (let i = 0; i < 8; i++) {
        const angle = (i * Math.PI) / 4;
        sphere(face, Math.sin(angle) * 0.168, 0.206 + Math.cos(angle) * 0.024, Math.cos(angle) * 0.140, 0.095, 0.092, 0.088, s.hair, 0.62);
      }
    }
    if (s.style === "pony") sphere(face, 0.11, 0.15, -0.23, 0.11, 0.17, 0.125, s.hair, 0.62).rotation.z = 0.28;
    if (s.style === "bob" || s.style === "clip") {
      sphere(face, -0.192, 0.038, -0.048, 0.086, 0.16, 0.148, s.hair, 0.62);
      sphere(face, 0.196, 0.036, -0.040, 0.082, 0.15, 0.136, s.hair, 0.62);
    }
    if (s.style === "streak") sphere(face, -0.09, 0.196, 0.126, 0.11, 0.092, 0.084, 0xb8aba0, 0.62).rotation.z = 0.36;
    if (s.style === "clip") box(face, -0.205, 0.162, 0.145, 0.095, 0.032, 0.036, 0xc8a97e, 0.016, 0.45).rotation.z = 0.45;
    if (s.style === "glasses") {
      for (const side of [-1, 1]) ring(face, side * 0.080, 0.012, 0.226, 0.048, 0.007, 0x8a755b, 0.36, 0.48);
      box(face, 0, 0.015, 0.236, 0.034, 0.008, 0.010, 0x8a755b, 0.003, 0.36, 0.48);
    }

    const shirt = box(procRig, 0, 0.886, 0, 0.40, 0.47, 0.270, s.color, 0.122, 0.66);
    shirt.rotation.x = -0.016;
    box(procRig, 0, 0.883, 0.142, 0.028, 0.34, 0.020, 0xf7f2e8, 0.01, 0.72);
    box(procRig, 0.098, 0.972, 0.142, 0.082, 0.064, 0.018, 0xf5ebd8, 0.016, 0.72);
    sphere(procRig, 0, 1.132, 0, 0.092, 0.084, 0.094, rgba, 0.58);
    const arms: T.Group[] = [];
    const legs: T.Group[] = [];
    for (const side of [-1, 1]) {
      const shoulder = new T.Group();
      shoulder.position.set(side * 0.196, 1.024, 0);
      procRig.add(shoulder);
      shoulder.rotation.z = side * 0.13;
      box(shoulder, 0, -0.150, 0.001, 0.134, 0.326, 0.138, s.color, 0.054, 0.66);
      sphere(shoulder, 0, -0.334, 0.004, 0.066, 0.072, 0.064, rgba, 0.58);
      arms.push(shoulder);
      const hip = new T.Group();
      hip.position.set(side * 0.104, 0.688, 0);
      procRig.add(hip);
      // Warm oatmeal-taupe linen trousers + soft suede-walnut rounded shoes (NO harsh cartoon black boots!)
      box(hip, 0, -0.228, 0, 0.144, 0.470, 0.152, 0x857a6e, 0.058, 0.74);
      box(hip, 0, -0.568, 0.042, 0.150, 0.146, 0.226, 0x6f5c4d, 0.062, 0.62);
      legs.push(hip);
    }
    const prop = new T.Group();
    prop.position.set(0.01, -0.348, 0.095);
    arms[1].add(prop);
    if (s.asset === "camera") {
      box(prop, 0, 0, 0, 0.19, 0.15, 0.084, 0x344a50, 0.024, 0.36, 0.35);
      const lens = cylinder(prop, 0, 0, 0.068, 0.06, 0.072, 0.07, 0x5d7e8d, 16, 0.28, 0.55);
      lens.rotation.x = Math.PI / 2;
    } else if (s.asset === "plant") {
      plant(prop, 0, -0.09, 0, 0.38);
    } else if (s.asset === "compass") {
      const miniDial = new T.Group();
      prop.add(miniDial);
      miniDial.rotation.x = Math.PI / 2;
      disk(miniDial, 0, 0, 0, 0.125);
    } else {
      box(prop, 0, 0, 0, 0.18, 0.24, 0.056, s.color, 0.026, 0.54);
      box(prop, 0.015, 0, 0.03, 0.138, 0.196, 0.014, cream, 0.016, 0.72);
    }
    model.traverse((part) => {
      if (part instanceof T.Mesh) part.castShadow = true;
    });
    const home = { x: s.x, z: s.z };
    const work = { x: s.x, z: s.z };
    const homeYaw = buddyYaw[id] ?? Math.atan2(-s.x, -s.z);
    const workYaw = homeYaw;
    body.position.set(home.x, 0, home.z);
    body.rotation.y = homeYaw;
    const actorObj = {
      id,
      index,
      body,
      model,
      face,
      eyes,
      arms,
      legs,
      prop,
      home,
      work,
      homeYaw,
      workYaw,
      idleStop: idleStops[id] || { x: T.MathUtils.clamp(s.x * 0.85, -4.4, 4.4), z: T.MathUtils.clamp(s.z * 0.85, -3.2, 4.2) },
      path: [] as T.Vector3[],
      target: "",
      visualSig: `${s.color}:${s.style}:${s.x}:${s.z}`,
      glbAnim: undefined as GlbAnimController | undefined,
    };
    if (!customSpec && stations[id]) {
      mountGlbSlot(`buddy_${id}` as GlbSlotId, model, {
        targetHeight: 1.62,
        yawOffset: -Math.PI / 2,
        riggedYawOffset: 0,
        placeholders: [procRig],
        signal: glbAbort.signal,
        onMounted: (_root, anim) => {
          actorObj.glbAnim = anim;
          markShadowDirty();
        },
      });
    }
    return actorObj;
  }
  const actors = new Map(Object.keys(stations).map((id, index) => [id, makeActor(id, index)]));

  function parseHexColor(hex: string | undefined, fallback: number): number {
    if (!hex) return fallback;
    const clean = hex.trim().replace(/^#/, "");
    if (/^[0-9a-fA-F]{6}$/.test(clean)) return parseInt(clean, 16);
    return fallback;
  }

  function syncAgents(
    rolesList: {
      id: string;
      name: string;
      avatar_color?: string;
      avatar_style?: string;
      seat_x?: number;
      seat_z?: number;
      is_builtin?: boolean;
    }[],
  ) {
    const activeById = new Map(rolesList.map((r) => [r.id, r]));

    // 1. Keep ONLY the 4 merged core foreground staff visible (+ any custom user-added agents), eliminating clutter!
    for (const [id, actor] of [...actors.entries()]) {
      const incoming = activeById.get(id);
      if (stations[id]) {
        actor.body.visible = Boolean(incoming) && CORE_FOUR_BUDDY_IDS.has(id);
      } else if (!incoming) {
        scene.remove(actor.body);
        actors.delete(id);
      }
    }

    // 2. Spawn or refresh custom agents dynamically in the 3D classroom
    let idxCounter = actors.size;
    for (const role of rolesList) {
      if (stations[role.id]) continue;
      const sx = typeof role.seat_x === "number" ? role.seat_x : -1.95;
      const sz = typeof role.seat_z === "number" ? role.seat_z : 3.35;
      const col = parseHexColor(role.avatar_color, 0x9ab0a1);
      const style = role.avatar_style || "neat";
      const sig = `${col}:${style}:${sx}:${sz}`;
      const existing = actors.get(role.id);
      if (existing && existing.visualSig === sig) {
        existing.body.visible = true;
        continue;
      }
      if (existing) {
        scene.remove(existing.body);
        actors.delete(role.id);
      }
      const created = makeActor(role.id, idxCounter++, {
        x: sx,
        z: sz,
        name: role.name,
        color: col,
        asset: "book",
        hair: 0x5c4534,
        style,
      });
      actors.set(role.id, created);
    }
  }

  function animate(
    actor: ReturnType<typeof makeActor>,
    time: number,
    walking: boolean,
    working: boolean,
    reduced: boolean,
    dt = 0.016,
    seated = false,
  ) {
    if (actor.glbAnim?.hasSkeleton) {
      actor.glbAnim.update(dt, walking, working, reduced, seated);
      actor.model.position.y = 0;
      actor.model.rotation.set(0, 0, 0);
      return;
    }
    const rhythm = time + actor.index * 0.73;
    const wave = reduced ? 0 : Math.sin(rhythm * (walking ? 10.5 : 4.3));
    const breath = reduced ? 0 : Math.sin(rhythm * 2.1);
    const blink = reduced ? 1 : Math.min(1, Math.abs((rhythm % 4.3) - 0.17) * 18 + 0.10);
    for (const eye of actor.eyes) eye.scale.y = 0.026 * blink;

    const sitDrop = seated && !walking ? -0.26 : 0;
    actor.model.position.y = sitDrop + (walking ? Math.abs(wave) * 0.055 : breath * 0.014);
    actor.model.rotation.z = walking ? wave * 0.036 : breath * 0.020;
    actor.model.rotation.x = walking ? 0.04 : working ? 0.072 + breath * 0.016 : breath * 0.013;
    actor.face.rotation.x = working ? 0.14 + wave * 0.052 : breath * 0.054;
    actor.face.rotation.y = reduced ? 0 : Math.sin(rhythm * (working ? 1.64 : 0.83)) * (working ? 0.12 : 0.24);
    actor.legs.forEach((leg, i) => {
      if (seated && !walking) leg.rotation.x = -1.35;
      else leg.rotation.x = walking ? wave * 0.48 * (i === 0 ? -1 : 1) : breath * 0.03 * (i === 0 ? 1 : -1);
    });

    let motion: [number, number] = [-0.08 - breath * 0.13, -0.08 + breath * 0.12];
    if (walking) motion = [wave * 0.6, -wave * 0.6];
    else if (working) {
      const jobMotion: Record<string, [number, number]> = {
        media: [-0.94 - wave * 0.12, -1.36 - wave * 0.09],
        notice: [-0.56, -1.02 - wave * 0.25],
        recognize: [-0.82 + wave * 0.18, -1.10 - wave * 0.22],
        respond: [-0.54 + wave * 0.22, -1.16 - wave * 0.16],
        assemble: [-1.02 - wave * 0.18, -1.15 - wave * 0.18],
        daily: [-0.72, -0.94 - wave * 0.27],
        research: [-1.10 - wave * 0.3, -0.60 - wave * 0.15],
        coordinator: [-0.64 - wave * 0.18, -0.98 + wave * 0.15],
      };
      motion = jobMotion[actor.id] || [-0.68 - wave * 0.16, -0.98 + wave * 0.14];
    }
    actor.arms.forEach((arm, i) => {
      arm.rotation.x = motion[i];
      arm.rotation.z = (i === 0 ? -1 : 1) * (working ? 0.21 : 0.13 + breath * 0.038);
    });
    actor.prop.visible = working;
    actor.prop.rotation.z = working ? wave * (actor.id === "notice" ? 0.18 : 0.11) : 0;
  }

  const packet = new T.Group();
  packet.add(new T.Mesh(new T.BoxGeometry(0.40, 0.065, 0.28), mat(0xf4d892, 0.58)));
  box(packet, 0, 0.036, 0, 0.33, 0.02, 0.23, cream, 0.01);
  box(packet, 0, 0.056, 0, 0.19, 0.015, 0.035, 0xbd9559, 0.006);
  packet.visible = false;
  scene.add(packet);

  // Roundtable gathering floor cues: warm golden active-speaker ring + subtle oak table aura
  const roundtableSpeakerMat = new T.MeshBasicMaterial({
    color: 0xe3a84f,
    transparent: true,
    opacity: 0.82,
    side: T.DoubleSide,
    depthWrite: false,
  });
  const roundtableSpeakerRing = new T.Mesh(new T.RingGeometry(0.40, 0.55, 36), roundtableSpeakerMat);
  roundtableSpeakerRing.rotation.x = -Math.PI / 2;
  roundtableSpeakerRing.position.set(reviewStation.x, 0.028, reviewStation.z);
  roundtableSpeakerRing.visible = false;
  scene.add(roundtableSpeakerRing);

  const roundtableTableMat = new T.MeshBasicMaterial({
    color: 0xd9a85c,
    transparent: true,
    opacity: 0.28,
    side: T.DoubleSide,
    depthWrite: false,
  });
  const roundtableTableRing = new T.Mesh(new T.RingGeometry(1.48, 1.62, 48), roundtableTableMat);
  roundtableTableRing.rotation.x = -Math.PI / 2;
  roundtableTableRing.position.set(reviewStation.x, 0.022, reviewStation.z);
  roundtableTableRing.visible = false;
  scene.add(roundtableTableRing);

  let roundtableActive = false;
  let roundtableSpeakerId: string | null = null;

  const ROUNDTABLE_SEAT_OFFSETS: [number, number][] = [
    [-1.42, -0.15],
    [1.42, -0.15],
    [0.0, -1.12],
    [-0.95, 1.08],
    [0.95, 1.08],
    [0.0, 1.18],
  ];

  function getRoundtableSeat(
    actorId: string,
    participantIds: string[],
  ): { x: number; z: number; yaw: number } | null {
    const idx = participantIds.indexOf(actorId);
    if (idx < 0) return null;
    const grp = zoneGroups.get("review");
    const cx = grp ? grp.position.x : reviewStation.x;
    const cz = grp ? grp.position.z : reviewStation.z;
    const [ox, oz] = ROUNDTABLE_SEAT_OFFSETS[idx % ROUNDTABLE_SEAT_OFFSETS.length];
    const offset = rotateOffset(ox, oz, grp?.rotation.y ?? 0);
    const x = T.MathUtils.clamp(cx + offset.x, bounds.left + 0.5, bounds.right - 0.5);
    const z = T.MathUtils.clamp(cz + offset.z, bounds.back + 0.5, bounds.front - 0.5);
    const yaw = Math.atan2(cx - x, cz - z);
    return { x, z, yaw };
  }

  function setRoundtableState(active: boolean, activeSpeakerId: string | null) {
    roundtableActive = active;
    roundtableSpeakerId = active ? activeSpeakerId : null;
    roundtableTableRing.visible = active;
    if (!active) roundtableSpeakerRing.visible = false;
  }

  const target = (id: string) => {
    if (id === "guidance") return joint;
    if (id === "review") {
      const grp = zoneGroups.get("review");
      return grp ? { x: grp.position.x, z: grp.position.z } : reviewStation;
    }
    return actors.get(id)?.home || stations[id];
  };
  const previousCounts = new Map<WorkflowStep, number | null>();
  const cardChanges = new Map<WorkflowStep, number>();
  let hoveredArchiveId = "";
  let latestPending = 0;
  let activeLens: SpatialLens = "none";
  let quietChildIds = new Set<string>();
  let latestAnalytics: SpatialAnalytics | null = null;
  let layoutEditActive = false;

  function setHoveredArchive(childId: string) {
    hoveredArchiveId = childId;
  }

  function syncArchiveRadar() {
    for (const slot of fileSlots) {
      const highlight = activeLens === "attention" && Boolean(slot.entry && quietChildIds.has(slot.entry));
      slot.radarMesh.visible = highlight;
    }
  }

  function rebuildSocialArcs(analytics: SpatialAnalytics | null) {
    clearSocialArcs();
    if (activeLens !== "social" || !analytics) return;
    const links = analytics.socialLinks;
    const touched = new Set<ClassroomZoneId>();
    for (const link of links) {
      const fromGrp = zoneGroups.get(link.fromZone);
      const toGrp = zoneGroups.get(link.toZone);
      if (!fromGrp || !toGrp) continue;
      touched.add(link.fromZone);
      touched.add(link.toZone);
      if (link.fromZone === link.toZone) continue; // Same-zone co-play uses pearl marker only
      const start = new T.Vector3(fromGrp.position.x, 0.78, fromGrp.position.z);
      const end = new T.Vector3(toGrp.position.x, 0.78, toGrp.position.z);
      const mid = start.clone().add(end).multiplyScalar(0.5);
      mid.y = 1.95 + Math.min(link.count, 5) * 0.14;
      const curve = new T.QuadraticBezierCurve3(start, mid, end);
      const tubeRadius = 0.022 + Math.min(link.count, 5) * 0.005;
      const tubeGeo = new T.TubeGeometry(curve, 28, tubeRadius, 8, false);
      socialArcGeos.push(tubeGeo);
      const tubeMesh = new T.Mesh(tubeGeo, socialArcMat);
      socialArcGroup.add(tubeMesh);
    }
    // Render calm botanical pearl markers ONLY above zones backed by real peer co-play evidence
    for (const zid of touched) {
      const grp = zoneGroups.get(zid);
      if (!grp) continue;
      const bead = new T.Mesh(socialNodeGeo, socialNodeMat);
      bead.position.set(grp.position.x, 0.80, grp.position.z);
      socialArcGroup.add(bead);
    }
  }

  let zoneNavigationDirty = false;
  function applyZoneLayout(zones: ZoneLayoutItem[], rebuildNav = true) {
    for (const z of zones) {
      const grp = zoneGroups.get(z.id);
      const yaw = T.MathUtils.degToRad(z.rotation);
      if (!grp || (grp.position.x === z.x && grp.position.z === z.z && grp.rotation.y === yaw)) continue;
      grp.position.set(z.x, 0, z.z);
      grp.rotation.y = yaw;
      zoneNavigationDirty = true;
      markShadowDirty();
      for (const { box, offset } of zoneBlockers.get(z.id) ?? []) {
        const rotated = rotateOffset(offset.x, offset.z, yaw);
        box.x = z.x + rotated.x;
        box.z = z.z + rotated.z;
        box.yaw = yaw;
      }
      if (z.id === "review") {
        const seatMap: Record<string, [number, number]> = {
          coordinator: [-0.54, -0.76],
          notice: [0.54, -0.76],
          daily: [-0.54, 0.76],
          recognize: [0.54, 0.76],
        };
        for (const [aid, [ox, oz]] of Object.entries(seatMap)) {
          const act = actors.get(aid);
          if (act) {
            const seated = Math.hypot(act.body.position.x - act.home.x, act.body.position.z - act.home.z) < 0.3;
            const offset = rotateOffset(ox, oz, yaw);
            act.home.x = act.work.x = z.x + offset.x;
            act.home.z = act.work.z = z.z + offset.z;
            act.homeYaw = act.workYaw = buddyYaw[aid] + yaw;
            if (seated) {
              act.body.position.set(act.home.x, 0, act.home.z);
              act.body.rotation.y = act.homeYaw;
              act.path = [];
            }
          }
        }
      }
    }
    if (zoneNavigationDirty && rebuildNav) {
      rebuildNavGrid();
      zoneNavigationDirty = false;
      if (activeLens === "social") rebuildSocialArcs(latestAnalytics);
    }
  }

  function setLens(lens: SpatialLens, analytics: SpatialAnalytics, _zones: ZoneLayoutItem[] = DEFAULT_ZONES) {
    activeLens = lens;
    latestAnalytics = analytics;
    quietChildIds = new Set(analytics.quietChildren.map((c) => c.id));
    syncArchiveRadar();

    // Heatmap floor halos under each classroom zone
    for (const [zid, overlay] of zoneHeatMeshes) {
      if (lens === "heatmap") {
        const heat = analytics.zoneHeat[zid] ?? 0;
        const count = analytics.zoneCounts[zid] ?? 0;
        overlay.mesh.visible = true;
        // Warm amber-gold for active exploration zones, calm mist-sage for quiet/unused zones (zero harsh red!)
        overlay.mat.color.setHex(count > 0 ? (heat > 0.62 ? 0xe7983b : 0x5ca078) : 0x8ea39a);
        overlay.mat.opacity = count > 0 ? 0.34 + heat * 0.42 : 0.22;
        const baseScale = (zid === "review" ? 1.48 : 1.15) * (2.15 + heat * 0.55);
        overlay.mesh.scale.set(baseScale, baseScale, 1);
      } else {
        overlay.mesh.visible = false;
      }
    }

    rebuildSocialArcs(analytics);
  }

  function setLayoutEditMode(enabled: boolean, selectedZoneId: ClassroomZoneId | null = null) {
    layoutEditActive = enabled;
    for (const [zid, ringObj] of zoneEditRings) {
      ringObj.mesh.visible = enabled;
      const active = zid === selectedZoneId;
      ringObj.arrow.visible = enabled && active;
      if (enabled) {
        ringObj.mat.color.setHex(active ? 0xd98f32 : 0x2a7a56);
        ringObj.mat.opacity = active ? 0.96 : 0.72;
        ringObj.mesh.scale.setScalar(active ? 1.07 : 1.0);
      }
    }
  }

  function pickZoneGroup(node: T.Object3D): ClassroomZoneId | null {
    for (let cur: T.Object3D | null = node; cur; cur = cur.parent) {
      for (const [zid, grp] of zoneGroups) {
        if (cur === grp) return zid;
      }
    }
    return null;
  }

  // Living Time-of-Day Lighting switch (morning / afternoon / evening)
  function setLighting(mood: LightingMood) {
    garden.setMood(mood);
    markShadowDirty();
    if (mood === "evening") {
      if (scene.fog instanceof T.FogExp2) {
        scene.fog.color.set(0x182026);
        scene.fog.density = 0.016;
      }
      scene.environmentIntensity = 0.24;
      hemi.color.set(0x6d84a8);
      hemi.groundColor.set(0x524234);
      hemi.intensity = 0.65;
      sun.color.set(0x7ca2d6);
      sun.intensity = 0.55;
      sun.position.set(2.5, 6.2, 15.0);
      bounce.color.set(0xffd296);
      bounce.intensity = 0.35;
      warmCenter.visible = true;
      warmCenter.intensity = 1.95;
      warmArchive.intensity = 1.88;
      warmFelt.visible = true;
      warmFelt.intensity = 1.35;
      lampGlow.emissiveIntensity = 1.72;
      coveWash.opacity = 0.84;
      archiveLedGlow.emissiveIntensity = 2.35;
      ledWashMat.opacity = 0.96;
      shelfShadeMat.opacity = 0.92;
      ledHaloMat.opacity = 0.74;
      compassHaloMat.opacity = 0.66;
      sunPatchMat.opacity = 0.0;
      sunBeamMat.opacity = 0.0;
    } else if (mood === "morning") {
      if (scene.fog instanceof T.FogExp2) {
        scene.fog.color.set(0xf3f5f4);
        scene.fog.density = 0.011;
      }
      scene.environmentIntensity = 0.44;
      hemi.color.set(0xf6f9fa);
      hemi.groundColor.set(0xc0ae96);
      hemi.intensity = 0.98;
      sun.color.set(0xfff6e4);
      sun.intensity = 2.65;
      sun.position.set(-4.2, 9.2, 13.8);
      bounce.color.set(0xd8eaf6);
      bounce.intensity = 0.48;
      warmCenter.visible = true;
      warmCenter.intensity = 0.72;
      warmArchive.intensity = 1.25;
      warmFelt.visible = false;
      lampGlow.emissiveIntensity = 1.22;
      coveWash.opacity = 0.55;
      archiveLedGlow.emissiveIntensity = 1.65;
      ledWashMat.opacity = 0.72;
      shelfShadeMat.opacity = 0.74;
      ledHaloMat.opacity = 0.46;
      compassHaloMat.opacity = 0.42;
      sunPatchMat.opacity = 0.20;
      sunBeamMat.opacity = 0.14;
    } else {
      if (scene.fog instanceof T.FogExp2) {
        scene.fog.color.set(0xf5f0e7);
        scene.fog.density = 0.012;
      }
      scene.environmentIntensity = 0.46;
      hemi.color.set(0xfefbf5);
      hemi.groundColor.set(0xc9b9a3);
      hemi.intensity = 1.02;
      sun.color.set(0xfff1d8);
      sun.intensity = 3.05;
      sun.position.set(4.8, 8.6, 14.2);
      bounce.color.set(0xe0edf5);
      bounce.intensity = 0.50;
      warmCenter.visible = true;
      warmCenter.intensity = 0.82;
      warmArchive.intensity = 1.32;
      warmFelt.visible = false;
      lampGlow.emissiveIntensity = 1.35;
      coveWash.opacity = 0.68;
      archiveLedGlow.emissiveIntensity = 1.75;
      ledWashMat.opacity = 0.80;
      shelfShadeMat.opacity = 0.78;
      ledHaloMat.opacity = 0.54;
      compassHaloMat.opacity = 0.48;
      sunPatchMat.opacity = 0.26;
      sunBeamMat.opacity = 0.22;
    }
  }

  function paintFeltPin(slot: FeltSlot, pin: FeltPin) {
    const paintKey = `${pin.id}|${pin.kind}|${pin.title}|${pin.body}|${pin.color}|${pin.image_url || ""}|${slot.loadedImage?.complete ? "img" : "wait"}`;
    slot.card.update(paintKey, (ctx, w, h) => {
      const bg = pin.color || "#FFF9EB";
      ctx.fillStyle = pin.kind === "photo" ? "#FFFFFF" : bg;
      ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = "rgba(62, 54, 44, 0.12)";
      ctx.lineWidth = 4;
      ctx.strokeRect(2, 2, w - 4, h - 4);

      if (pin.kind === "photo" && slot.loadedImage && slot.loadedImage.naturalWidth > 0) {
        const pad = 16;
        const imgW = w - pad * 2;
        const imgH = h - 76;
        const img = slot.loadedImage;
        const scale = Math.max(imgW / img.naturalWidth, imgH / img.naturalHeight);
        const sw = imgW / scale;
        const sh = imgH / scale;
        const sx = (img.naturalWidth - sw) / 2;
        const sy = (img.naturalHeight - sh) / 2;
        ctx.save();
        ctx.beginPath();
        ctx.rect(pad, pad, imgW, imgH);
        ctx.clip();
        ctx.drawImage(img, sx, sy, sw, sh, pad, pad, imgW, imgH);
        ctx.restore();
        text(ctx, pin.title || "班级环创照片", pad, h - 26, 22, "#354539", imgW, 600);
      } else {
        // Subtle top pastel tape accent
        const accent = pin.kind === "record" ? "#47785a" : pin.kind === "theme" ? "#b88246" : "#78927a";
        ctx.fillStyle = accent;
        ctx.fillRect(w / 2 - 42, 0, 84, 14);
        const badge =
          pin.kind === "record" ? "成长记录" : pin.kind === "theme" ? "主题焦点" : pin.kind === "photo" ? "照片墙" : "班级便签";
        text(ctx, badge, 22, 44, 18, accent, w - 44, 600);
        text(ctx, pin.title || "主题贴片", 22, 82, 26, "#27372c", w - 44, 700);
        ctx.font = "500 20px system-ui, sans-serif";
        ctx.fillStyle = "#526356";
        const lines = wrapLines(ctx, pin.body || "", w - 44, 4);
        lines.forEach((line, idx) => ctx.fillText(line, 22, 122 + idx * 32));
        if (pin.link_kind) {
          text(ctx, "点击查看原记录 →", 22, h - 22, 17, accent, w - 44, 600);
        }
      }
    });
  }

  function updateData(snapshot: SceneSnapshot, now: number, animateChanges: boolean) {
    const data = snapshot.data;
    const values = workflowValues(snapshot);
    latestPending = snapshot.pending || 0;

    for (const [id, monitor] of monitors) {
      const deskData = snapshot.desks[id] ?? { name: stations[id].name, status: "paused", phase: "等待后台连接" };
      monitor.update(
        JSON.stringify(deskData),
        id === "assemble"
          ? (ctx, w, h) => {
              ctx.fillStyle = "#1d2d2a";
              ctx.fillRect(0, 0, w, h);
              text(ctx, deskData.name, 16, 41, 29, "#eef4ec");
              text(
                ctx,
                deskData.status === "working"
                  ? "正在整理"
                  : deskData.status === "queued"
                    ? "排队中"
                    : deskData.status === "error"
                      ? "待重试"
                      : deskData.status === "paused"
                        ? "后台离线"
                        : "待命",
                16,
                89,
                35,
                "#9dd3b1",
              );
            }
          : deskPainter(deskData),
      );
    }

    const wrapTvLines = (
      ctx: CanvasRenderingContext2D,
      raw: string,
      maxWidth: number,
      maxLines: number,
    ): string[] => {
      const clean = (raw || "").replace(/\s+/g, " ").trim();
      if (!clean) return [];
      const lines: string[] = [];
      let cur = "";
      for (const ch of clean) {
        const next = cur + ch;
        if (ctx.measureText(next).width > maxWidth && cur) {
          lines.push(cur);
          cur = ch;
          if (lines.length >= maxLines) break;
        } else {
          cur = next;
        }
      }
      if (lines.length < maxLines && cur) lines.push(cur);
      if (lines.length === maxLines && lines.join("").length < clean.length) {
        lines[maxLines - 1] = lines[maxLines - 1].slice(0, -1) + "…";
      }
      return lines;
    };

    const paintWallTv = (snap: SceneSnapshot, forceNonce = tvRenderNonce) => {
      const feed = snap.data?.tv_feed;
      const channel = snap.tvChannel || "radar";
      const moments = feed?.moments || [];
      const mIdx = moments.length ? ((snap.tvMomentIndex || 0) % moments.length + moments.length) % moments.length : 0;
      const activeMoment = moments[mIdx] || null;
      const photoUrl = channel === "moments" && activeMoment?.photo_url ? activeMoment.photo_url : "";

      let loadedImg: HTMLImageElement | null = null;
      if (photoUrl) {
        const cached = tvImageCache.get(photoUrl);
        if (cached instanceof HTMLImageElement) {
          loadedImg = cached;
        } else if (!cached) {
          tvImageCache.set(photoUrl, "loading");
          const img = new Image();
          img.crossOrigin = "anonymous";
          img.onload = () => {
            tvImageCache.set(photoUrl, img);
            tvRenderNonce += 1;
            if (lastTvSnapshot) paintWallTv(lastTvSnapshot, tvRenderNonce);
          };
          img.onerror = () => {
            tvImageCache.set(photoUrl, "error");
          };
          img.src = photoUrl;
        }
      }

      const keyParts = [
        channel,
        mIdx,
        forceNonce,
        feed?.day || "",
        feed?.today_logged ?? -1,
        feed?.alert_count ?? -1,
        feed?.pending_observations ?? -1,
        activeMoment?.id || "",
        feed?.challenge?.id || "",
        snap.activity,
      ].join("|");

      activity.update(keyParts, (ctx, w, h) => {
        // Warm Nordic gallery screen canvas (#FAF8F3) harmonizing with sunlit walls & birch frame
        ctx.fillStyle = "#faf8f3";
        ctx.fillRect(0, 0, w, h);

        // Subtle inner gallery hairline frame
        ctx.strokeStyle = "#e1e7dd";
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.roundRect(12, 12, w - 24, h - 24, 18);
        ctx.stroke();

        // Top header bar
        ctx.fillStyle = "#f0f5ed";
        ctx.beginPath();
        ctx.roundRect(14, 14, w - 28, 62, [16, 16, 0, 0]);
        ctx.fill();

        // Breathing sage dot + Brand header
        ctx.fillStyle = "#2f5d46";
        ctx.beginPath();
        ctx.arc(42, 45, 9, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = "#76b88e";
        ctx.beginPath();
        ctx.arc(42, 45, 4, 0, Math.PI * 2);
        ctx.fill();

        const chLabel =
          channel === "radar"
            ? "01 今日班况与照护温度雷达"
            : channel === "moments"
              ? "02 班级精彩瞬间展播"
              : "03 回应性照护每日一练";
        text(ctx, "氧气智慧屏", 62, 52, 22, "#234736", 150, 700);

        // Active channel pill
        ctx.fillStyle = "#2f5d46";
        ctx.beginPath();
        ctx.roundRect(198, 28, 290, 34, 17);
        ctx.fill();
        text(ctx, chLabel, 214, 51, 18, "#ffffff", 262, 650);

        // Right date + 3-channel indicator dots
        const dayLabel = feed?.day ? `${feed.day.slice(5).replace("-", "月")}日` : "今日现场";
        text(ctx, dayLabel, w - 206, 51, 19, "#526a5d", 104, 600);
        (["radar", "moments", "theater"] as const).forEach((id, idx) => {
          ctx.fillStyle = channel === id ? "#2f5d46" : "#c7d4c9";
          ctx.beginPath();
          ctx.arc(w - 86 + idx * 22, 45, channel === id ? 6.5 : 4.5, 0, Math.PI * 2);
          ctx.fill();
        });

        if (channel === "radar") {
          // 3 KPI tiles
          const stats = [
            {
              label: "今日班况已录",
              val: feed ? `${feed.today_logged}/${feed.total_children}` : "—",
              bg: "#f3f8f1",
              bd: "#d4e3d2",
              fg: "#234b37",
            },
            {
              label: "待审观察故事",
              val: `${feed?.pending_observations ?? snap.pending ?? 0} 条`,
              bg: "#faf5ea",
              bd: "#e8dac0",
              fg: "#7a5321",
            },
            {
              label: "近7日连续异常关注",
              val: `${feed?.alert_count ?? 0} 位`,
              bg: (feed?.alert_count || 0) > 0 ? "#fff2ec" : "#f3f8f1",
              bd: (feed?.alert_count || 0) > 0 ? "#f0c9ba" : "#d4e3d2",
              fg: (feed?.alert_count || 0) > 0 ? "#b24224" : "#234b37",
            },
          ];
          const tileW = (w - 88) / 3;
          stats.forEach((st, i) => {
            const x = 32 + i * (tileW + 12);
            ctx.fillStyle = st.bg;
            ctx.beginPath();
            ctx.roundRect(x, 92, tileW, 92, 14);
            ctx.fill();
            ctx.strokeStyle = st.bd;
            ctx.lineWidth = 2;
            ctx.stroke();
            text(ctx, st.label, x + 16, 122, 17, "#5a6e61", tileW - 28, 600);
            text(ctx, st.val, x + 16, 166, 34, st.fg, tileW - 28, 750);
          });

          // Live continuous care alerts list
          const alerts = feed?.alerts || [];
          if (alerts.length > 0) {
            text(ctx, "建议离园主动沟通 · 连续趋势提醒", 34, 218, 18, "#4b6456", w - 68, 650);
            alerts.slice(0, 3).forEach((al, idx) => {
              const y = 232 + idx * 54;
              ctx.fillStyle = al.priority === "high" ? "#fff6f2" : "#f7faf5";
              ctx.beginPath();
              ctx.roundRect(32, y, w - 64, 46, 11);
              ctx.fill();
              ctx.strokeStyle = al.priority === "high" ? "#efc8b9" : "#dce6d9";
              ctx.lineWidth = 1.6;
              ctx.stroke();
              // Left priority stripe
              ctx.fillStyle = al.priority === "high" ? "#c95638" : "#c79246";
              ctx.beginPath();
              ctx.roundRect(32, y, 7, 46, [11, 0, 0, 11]);
              ctx.fill();

              text(ctx, al.child_name, 52, y + 30, 22, "#233c2e", 110, 750);
              ctx.fillStyle = al.priority === "high" ? "#fde4db" : "#f7ead0";
              ctx.beginPath();
              ctx.roundRect(154, y + 10, 96, 26, 13);
              ctx.fill();
              text(
                ctx,
                al.priority === "high" ? "连续多日" : "今日关注",
                166,
                y + 29,
                15,
                al.priority === "high" ? "#a63b1f" : "#7e5314",
                80,
                700,
              );
              text(ctx, al.focus, 266, y + 30, 19, "#485f52", w - 314, 550);
            });
          } else {
            ctx.fillStyle = "#f2f8f1";
            ctx.beginPath();
            ctx.roundRect(32, 206, w - 64, 170, 14);
            ctx.fill();
            text(ctx, "近 7 天全班进食、午睡与情绪节律平稳", 56, 272, 26, "#27533b", w - 112, 700);
            text(ctx, `${snap.activity} · ${snap.activityDetail}`, 56, 322, 20, "#556c5e", w - 112, 500);
          }

          text(ctx, "点击大屏可切台 / 直达回应性照护雷达 ↗", 34, h - 26, 16, "#667c6e", w - 68, 600);
        } else if (channel === "moments") {
          if (activeMoment) {
            // Left photo gallery card (52%)
            const px = 32;
            const py = 94;
            const pw = 420;
            const ph = 304;
            ctx.save();
            ctx.beginPath();
            ctx.roundRect(px, py, pw, ph, 16);
            ctx.clip();
            if (loadedImg) {
              const imgRatio = loadedImg.width / Math.max(1, loadedImg.height);
              const boxRatio = pw / ph;
              let sx = 0, sy = 0, sw = loadedImg.width, sh = loadedImg.height;
              if (imgRatio > boxRatio) {
                sw = loadedImg.height * boxRatio;
                sx = (loadedImg.width - sw) / 2;
              } else {
                sh = loadedImg.width / boxRatio;
                sy = (loadedImg.height - sh) / 2;
              }
              ctx.drawImage(loadedImg, sx, sy, sw, sh, px, py, pw, ph);
            } else {
              ctx.fillStyle = "#e6efe4";
              ctx.fillRect(px, py, pw, ph);
              text(ctx, "精彩瞬间加载中…", px + 115, py + 158, 22, "#4b6959", 220, 600);
            }
            ctx.restore();
            ctx.strokeStyle = "#d9e3d5";
            ctx.lineWidth = 2.5;
            ctx.beginPath();
            ctx.roundRect(px, py, pw, ph, 16);
            ctx.stroke();

            // Right story caption & child quote (48%)
            const rx = 474;
            const rw = w - rx - 32;
            ctx.fillStyle = "#e8f2e6";
            ctx.beginPath();
            ctx.roundRect(rx, 96, 122, 32, 16);
            ctx.fill();
            text(ctx, activeMoment.activity, rx + 16, 118, 17, "#27563d", 96, 700);
            text(ctx, `${activeMoment.day}  ·  ${mIdx + 1}/${moments.length}`, rx + 136, 118, 17, "#63786a", 180, 600);

            text(ctx, activeMoment.child_name, rx, 164, 24, "#3b674f", rw, 700);
            ctx.font = '700 26px "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif';
            const titleLines = wrapTvLines(ctx, `《${activeMoment.title}》`, rw, 2);
            titleLines.forEach((ln, i) => text(ctx, ln, rx, 200 + i * 34, 25, "#1f3529", rw, 750));

            // Warm quote box
            const qy = 264;
            ctx.fillStyle = "#f4f8f0";
            ctx.beginPath();
            ctx.roundRect(rx, qy, rw, 134, 14);
            ctx.fill();
            ctx.fillStyle = "#5c8c6c";
            ctx.beginPath();
            ctx.roundRect(rx, qy, 6, 134, [14, 0, 0, 14]);
            ctx.fill();
            ctx.font = '500 20px "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif';
            const qLines = wrapTvLines(ctx, `“${activeMoment.quote}”`, rw - 32, 4);
            qLines.forEach((ln, i) => text(ctx, ln, rx + 20, qy + 34 + i * 28, 19, "#365142", rw - 32, 550));
          } else {
            text(ctx, "确认一条带照片的观察记录，精彩瞬间将在此轮播展播", 44, 230, 24, "#4b6456", w - 88, 600);
          }
          text(ctx, "点击大屏可切换瞬间照片或直达学习故事 ↗", 34, h - 26, 16, "#667c6e", w - 68, 600);
        } else {
          // Channel 3: Daily Hangzhou Responsive-Care Interactive Challenge
          const ch = feed?.challenge;
          ctx.fillStyle = "#f2f7ef";
          ctx.beginPath();
          ctx.roundRect(32, 92, w - 64, 306, 16);
          ctx.fill();
          ctx.strokeStyle = "#d3e2d0";
          ctx.lineWidth = 2;
          ctx.stroke();

          if (ch) {
            ctx.fillStyle = "#2f5d46";
            ctx.beginPath();
            ctx.roundRect(54, 112, 188, 32, 16);
            ctx.fill();
            text(ctx, ch.code, 68, 134, 17, "#ffffff", 164, 700);

            ctx.fillStyle = "#e6efe9";
            ctx.beginPath();
            ctx.roundRect(254, 112, 128, 32, 16);
            ctx.fill();
            text(ctx, ch.scene, 270, 134, 17, "#2d5740", 104, 650);

            ctx.font = '750 27px "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif';
            const headLines = wrapTvLines(ctx, ch.title, w - 108, 2);
            headLines.forEach((ln, i) => text(ctx, ln, 54, 184 + i * 36, 26, "#1f372a", w - 108, 750));

            ctx.font = '500 20px "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif';
            const cueLines = wrapTvLines(ctx, `现场信号：${ch.behavior_cue}`, w - 108, 2);
            cueLines.forEach((ln, i) => text(ctx, ln, 54, 260 + i * 30, 19, "#465e50", w - 108, 550));

            // 3-step game progression chips
            const steps = ["① 找非语言线索", "② 意图解码", "③ 失败 vs 成功对照"];
            steps.forEach((st, idx) => {
              const sx = 54 + idx * 204;
              ctx.fillStyle = "#ffffff";
              ctx.beginPath();
              ctx.roundRect(sx, 330, 192, 42, 12);
              ctx.fill();
              ctx.strokeStyle = "#cfe0cd";
              ctx.lineWidth = 1.6;
              ctx.stroke();
              text(ctx, st, sx + 16, 358, 17, "#2c5740", 164, 650);
            });

            // CTA pill bottom right
            ctx.fillStyle = "#2f5d46";
            ctx.beginPath();
            ctx.roundRect(w - 220, 330, 168, 42, 21);
            ctx.fill();
            text(ctx, "点击开始演练 ▸", w - 202, 358, 18, "#ffffff", 140, 700);
          } else {
            text(ctx, "每日一练 · 回应性照护情境演练", 54, 210, 26, "#234736", w - 108, 700);
          }
          text(ctx, "融汇西湖区《胜任力指引》 · 点击大屏查看对照或进入完整演练 ↗", 34, h - 26, 16, "#667c6e", w - 68, 600);
        }
      });
    };

    lastTvSnapshot = snapshot;
    paintWallTv(snapshot);

    // Update Felt Wall Monthly Theme Banner (soft rounded linen plaque harmonious with wool felt!)
    const themeTitle = (snapshot.monthTheme ?? data?.month_theme ?? "").trim();
    const pins: FeltPin[] = snapshot.feltPins ?? data?.felt_pins ?? [];
    feltThemeBanner.update(`${themeTitle}|${pins.length}`, (ctx, w, h) => {
      ctx.clearRect(0, 0, w, h);
      ctx.fillStyle = "rgba(251, 248, 241, 0.94)";
      ctx.beginPath();
      ctx.roundRect(4, 4, w - 8, h - 8, 18);
      ctx.fill();
      ctx.strokeStyle = "rgba(181, 159, 130, 0.55)";
      ctx.lineWidth = 3;
      ctx.stroke();
      ctx.fillStyle = "#245b43";
      ctx.beginPath();
      ctx.roundRect(22, 22, 8, h - 44, 4);
      ctx.fill();
      text(ctx, "毛毡主题墙", 44, 40, 20, "#4c6a58", w - 200, 600);
      text(ctx, themeTitle ? `本月主题 · ${themeTitle}` : "点击墙面，布置本月主题与环创照片", 44, 76, 26, "#1f3027", w - 200, 700);
      text(ctx, pins.length ? `${pins.length} 张` : "+ 布置", w - 134, 62, 22, "#245b43", 112, 600);
    });

    const rightCount = pins.filter((p) => p.wall !== "left").length;
    const leftCount = pins.filter((p) => p.wall === "left").length;
    leftFeltThemeBanner.update(`${themeTitle}|left:${leftCount}`, (ctx, w, h) => {
      ctx.clearRect(0, 0, w, h);
      ctx.fillStyle = "rgba(251, 248, 241, 0.94)";
      ctx.beginPath();
      ctx.roundRect(4, 4, w - 8, h - 8, 18);
      ctx.fill();
      ctx.strokeStyle = "rgba(181, 159, 130, 0.55)";
      ctx.lineWidth = 3;
      ctx.stroke();
      ctx.fillStyle = "#245b43";
      ctx.beginPath();
      ctx.roundRect(22, 22, 8, h - 44, 4);
      ctx.fill();
      text(ctx, "左侧毛毡主题墙", 44, 40, 20, "#4c6a58", w - 200, 600);
      text(ctx, themeTitle ? `${themeTitle} · 幼儿作品与环创` : "点击左侧毛毡墙，布置作品与照片", 44, 76, 26, "#1f3027", w - 200, 700);
      text(ctx, leftCount ? `${leftCount} 张` : "+ 布置", w - 134, 62, 22, "#245b43", 112, 600);
    });
    void rightCount;

    // Update unified 24 live 3D pinned cards across right & left felt walls (reparenting dynamically!)
    const activePins = pins.slice(0, feltSlots.length);
    feltSlots.forEach((slot, idx) => {
      const pin = activePins[idx];
      slot.group.visible = !!pin;
      if (!pin) {
        slot.loadSeq += 1;
        if (slot.loadingImg) {
          slot.loadingImg.onload = null;
          slot.loadingImg.onerror = null;
          slot.loadingImg = undefined;
        }
        slot.pinId = undefined;
        slot.imageUrl = undefined;
        slot.loadedImage = undefined;
        dataTargets.delete(slot.card.mesh);
        return;
      }
      const wall: "right" | "left" = pin.wall === "left" ? "left" : "right";
      const targetParent = wall === "left" ? leftThemeWall : themeWall;
      if (slot.group.parent !== targetParent) {
        targetParent.add(slot.group);
      }
      slot.wall = wall;
      const { wx, wy } = wallCoordsForPin(wall, pin.x, pin.y);
      const pinScale = T.MathUtils.clamp(pin.scale ?? 1.0, 0.55, 1.85);
      slot.group.position.set(wx, wy, 0);
      slot.group.scale.setScalar(pinScale);
      slot.group.rotation.z = pin.tilt || ((idx % 3) - 1) * 0.032;
      slot.pinId = pin.id;
      dataTargets.set(slot.card.mesh, { kind: "felt-pin", id: pin.id });

      if (pin.kind === "photo" && pin.image_url && slot.imageUrl !== pin.image_url) {
        const reqSeq = ++slot.loadSeq;
        const reqUrl = pin.image_url;
        const reqPinId = pin.id;
        if (slot.loadingImg) {
          slot.loadingImg.onload = null;
          slot.loadingImg.onerror = null;
        }
        slot.imageUrl = reqUrl;
        slot.loadedImage = undefined;
        const img = new Image();
        img.crossOrigin = "anonymous";
        slot.loadingImg = img;
        img.onload = () => {
          if (slot.loadSeq !== reqSeq || slot.pinId !== reqPinId || slot.imageUrl !== reqUrl) return;
          slot.loadedImage = img;
          slot.loadingImg = undefined;
          paintFeltPin(slot, pin);
        };
        img.onerror = () => {
          if (slot.loadSeq === reqSeq) slot.loadingImg = undefined;
        };
        img.src = reqUrl;
      } else if (!pin.image_url) {
        if (slot.loadingImg) {
          slot.loadingImg.onload = null;
          slot.loadingImg.onerror = null;
          slot.loadingImg = undefined;
        }
        slot.imageUrl = undefined;
        slot.loadedImage = undefined;
      }
      paintFeltPin(slot, pin);
    });

    cards.forEach((card, i) => {
      const step = workflowSteps[i];
      const val = values[step.id];
      const previous = previousCounts.get(step.id);
      if (animateChanges && val != null && previous != null && previous !== val) cardChanges.set(step.id, now);
      previousCounts.set(step.id, val);
      card.update(String(val), (ctx, w, h) => {
        ctx.fillStyle = step.color;
        ctx.fillRect(0, 0, w, h);
        ctx.fillStyle = step.strong;
        ctx.fillRect(0, 0, 8, h);
        text(ctx, step.label, 20, 48, 28, step.strong);
        text(ctx, val == null ? "—" : String(val), 20, 124, 58, step.strong, w - 68);
        text(ctx, step.unit, w - 48, 122, 26, step.strong);
      });
    });

    reviewDial.update(String(snapshot.pending), (ctx) => {
      ctx.fillStyle = snapshot.pending ? "#f6e5bc" : "#e9f0e4";
      ctx.fillRect(0, 0, 256, 256);
      ctx.textAlign = "center";
      text(ctx, String(snapshot.pending ?? "—"), 128, 140, 102, "#2f533d", 215);
      text(ctx, "待审核", 128, 191, 34, "#40654e");
    });

    const windowText = snapshot.windowLabel || "近30天";
    const sectorsList = data?.sectors || [];
    const totalObs = sectorsList.reduce((acc, s) => acc + Math.max(0, s.count || 0), 0);
    const compassSig = `${windowText}|${totalObs}|${sectorsList.map((s) => `${s.id}:${s.count}:${s.name}:${s.color}`).join(",")}`;

    compassDialSurface.update(compassSig, (ctx, w, h) => {
      const cx = w / 2;
      const cy = h / 2;
      const outerR = 472;
      const ringOuterR = 408;
      const ringInnerR = 186;

      // 1) Tactile warm museum ivory-linen radial dial plate
      const bgGrad = ctx.createRadialGradient(cx, cy - 40, 40, cx, cy, outerR);
      bgGrad.addColorStop(0, "#fdfbf5");
      bgGrad.addColorStop(0.72, "#f5efe2");
      bgGrad.addColorStop(1, "#e8dec9");
      ctx.fillStyle = bgGrad;
      ctx.beginPath();
      ctx.arc(cx, cy, outerR + 40, 0, Math.PI * 2);
      ctx.fill();

      // 2) Fine precision champagne-brass outer compass degree ticks (36 ticks)
      for (let t = 0; t < 36; t++) {
        const a = -Math.PI / 2 + (t * Math.PI * 2) / 36;
        const major = t % 3 === 0;
        const r0 = major ? 426 : 436;
        const r1 = 456;
        ctx.strokeStyle = major ? "rgba(154, 124, 76, 0.72)" : "rgba(176, 150, 108, 0.42)";
        ctx.lineWidth = major ? 3.5 : 2;
        ctx.beginPath();
        ctx.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0);
        ctx.lineTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1);
        ctx.stroke();
      }

      // Subtle inner recessed linen track ring
      ctx.strokeStyle = "rgba(182, 160, 126, 0.35)";
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(cx, cy, ringOuterR + 10, 0, Math.PI * 2);
      ctx.stroke();

      // 3) Compute TRUE DATA-PROPORTIONAL angular spans!
      // Non-zero sectors take exact proportional share; 0-record blind spots get a slender 4.5% dashed track so teachers spot gaps immediately!
      const items = sectorsList.length
        ? sectorsList
        : [
            { id: 1, name: "健康运动", color: "#d5936a", count: 0 },
            { id: 2, name: "语言表达", color: "#e2b775", count: 0 },
            { id: 3, name: "社会交往", color: "#8ca684", count: 0 },
            { id: 4, name: "科学探究", color: "#83a4a4", count: 0 },
            { id: 5, name: "艺术创造", color: "#8c95b4", count: 0 },
            { id: 6, name: "生活自理", color: "#b08b9f", count: 0 },
          ];
      const zeroSlots = items.filter((s) => (s.count || 0) <= 0).length;
      const ZERO_SLICE_RAD = totalObs > 0 ? Math.min(0.24, (Math.PI * 2 * 0.24) / Math.max(1, zeroSlots)) : (Math.PI * 2) / items.length;
      const availRad = totalObs > 0 ? Math.PI * 2 - zeroSlots * ZERO_SLICE_RAD : 0;

      const hitSlices: { id: number; startAngle: number; sweepAngle: number }[] = [];
      let cursor = 0; // clockwise radians from 12 o'clock

      items.forEach((sec, idx) => {
        const cnt = Math.max(0, sec.count || 0);
        const sweep = totalObs > 0 ? (cnt > 0 ? (cnt / totalObs) * availRad : ZERO_SLICE_RAD) : (Math.PI * 2) / items.length;
        const startC = cursor;
        const endC = cursor + sweep;
        cursor = endC;

        hitSlices.push({ id: sec.id, startAngle: startC, sweepAngle: sweep });

        const a0 = -Math.PI / 2 + startC;
        const a1 = -Math.PI / 2 + endC;
        const mid = (a0 + a1) / 2;
        const pct = totalObs > 0 ? Math.round((cnt / totalObs) * 100) : 0;
        const baseHex = sec.color || `#${compassColors[idx % compassColors.length].toString(16).padStart(6, "0")}`;

        ctx.save();
        ctx.beginPath();
        ctx.arc(cx, cy, ringOuterR, a0, a1);
        ctx.arc(cx, cy, ringInnerR, a1, a0, true);
        ctx.closePath();

        if (cnt > 0) {
          // Sculpted botanical satin gradient giving real material depth to each proportional sector
          const gx = cx + Math.cos(mid) * 290;
          const gy = cy + Math.sin(mid) * 290;
          const grad = ctx.createRadialGradient(cx, cy, ringInnerR - 20, gx, gy, ringOuterR);
          grad.addColorStop(0, baseHex);
          grad.addColorStop(1, baseHex);
          ctx.fillStyle = grad;
          ctx.fill();
          // Soft highlight glaze on outer bevel of slice
          ctx.strokeStyle = "rgba(255, 252, 245, 0.88)";
          ctx.lineWidth = 6;
          ctx.stroke();
        } else {
          // Blind-spot sector (0 records): subtle recessed pale linen track with dashed amber-taupe indicator
          ctx.fillStyle = "rgba(225, 215, 198, 0.56)";
          ctx.fill();
          ctx.strokeStyle = "rgba(176, 152, 118, 0.65)";
          ctx.lineWidth = 3;
          ctx.setLineDash([9, 7]);
          ctx.stroke();
          ctx.setLineDash([]);
        }
        ctx.restore();

        // Crisp readable typography placed cleanly at the proportional slice centroid
        const shortName = (sec.name || `领域${idx + 1}`).replace(/与|及/g, "").slice(0, 4);
        const labelR = sweep >= 0.48 ? (ringInnerR + ringOuterR) * 0.50 : ringOuterR - 48;
        const lx = cx + Math.cos(mid) * labelR;
        const ly = cy + Math.sin(mid) * labelR;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";

        if (cnt > 0 && sweep >= 0.42) {
          ctx.fillStyle = "#ffffff";
          ctx.shadowColor = "rgba(32, 42, 34, 0.36)";
          ctx.shadowBlur = 8;
          ctx.font = '700 32px "PingFang SC", "Hiragino Sans GB", sans-serif';
          ctx.fillText(shortName, lx, ly - 24);
          ctx.font = '800 42px "SF Pro Display", -apple-system, sans-serif';
          ctx.fillText(`${pct}%`, lx, ly + 16);
          ctx.font = '600 22px "PingFang SC", sans-serif';
          ctx.fillStyle = "rgba(255, 253, 247, 0.92)";
          ctx.fillText(`${cnt}条`, lx, ly + 48);
          ctx.shadowBlur = 0;
        } else {
          // Compact pill badge for narrow or 0-record blind-spot slices so labels never collide!
          const pillW = cnt > 0 ? 116 : 96;
          const pillH = cnt > 0 ? 58 : 48;
          ctx.fillStyle = cnt > 0 ? "rgba(252, 249, 242, 0.96)" : "rgba(248, 242, 232, 0.94)";
          ctx.beginPath();
          ctx.roundRect(lx - pillW / 2, ly - pillH / 2, pillW, pillH, 14);
          ctx.fill();
          ctx.strokeStyle = cnt > 0 ? baseHex : "#b89f78";
          ctx.lineWidth = 3;
          ctx.stroke();
          ctx.fillStyle = cnt > 0 ? "#243b2e" : "#7a664c";
          ctx.font = '700 21px "PingFang SC", sans-serif';
          ctx.fillText(shortName, lx, ly - (cnt > 0 ? 11 : 9));
          ctx.font = '700 20px "SF Pro Display", sans-serif';
          ctx.fillStyle = cnt > 0 ? "#2d5740" : "#9c7e54";
          ctx.fillText(cnt > 0 ? `${pct}%·${cnt}` : "0条 待补", lx, ly + (cnt > 0 ? 14 : 11));
        }
      });

      // 4) Central ivory museum medallion with real educational Balance Index (均衡度) / Blind-spot insight!
      ctx.fillStyle = "#faf7f0";
      ctx.beginPath();
      ctx.arc(cx, cy, ringInnerR - 8, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = "#cfb27b";
      ctx.lineWidth = 4;
      ctx.stroke();

      // Normalized Shannon entropy across 6 sectors -> genuine 0-100% Developmental Balance Score!
      let balancePct = 0;
      if (totalObs > 0 && items.length > 1) {
        let entropy = 0;
        for (const s of items) {
          const p = (s.count || 0) / totalObs;
          if (p > 0) entropy -= p * Math.log(p);
        }
        balancePct = Math.round((entropy / Math.log(items.length)) * 100);
      }
      const zeroSec = items.find((s) => (s.count || 0) <= 0);

      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillStyle = "#7a684e";
      ctx.font = '600 23px "PingFang SC", sans-serif';
      ctx.fillText("教师观察视角覆盖", cx, cy - 86);

      ctx.fillStyle = "#1f3e2f";
      ctx.font = '800 64px "SF Pro Display", "PingFang SC", sans-serif';
      ctx.fillText(data ? `${totalObs} 条` : "—", cx, cy - 16);

      ctx.fillStyle = "#5b7162";
      ctx.font = '600 22px "PingFang SC", sans-serif';
      ctx.fillText(`${windowText} · 发现未及角落`, cx, cy + 38);

      // Meaningful actionable insight pill at bottom of center dial
      const insightText =
        totalObs === 0
          ? "待记录观察证据"
          : zeroSec
            ? `视角待补 · ${(zeroSec.name || "").slice(0, 4)} 0条`
            : `观察覆盖均衡 ${balancePct}%`;
      const pillBg = zeroSec && totalObs > 0 ? "#fbe9dc" : "#e6f2e8";
      const pillFg = zeroSec && totalObs > 0 ? "#9c4b23" : "#24573d";
      ctx.fillStyle = pillBg;
      ctx.beginPath();
      ctx.roundRect(cx - 124, cy + 68, 248, 44, 22);
      ctx.fill();
      ctx.fillStyle = pillFg;
      ctx.font = '700 22px "PingFang SC", sans-serif';
      ctx.fillText(insightText, cx, cy + 91);

      rebuildCompassHits(hitSlices);
    });

    archiveInfo.update("幼儿档案室", (ctx, w, h) => {
      ctx.fillStyle = "#faf6ee";
      ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = "rgba(214, 183, 125, 0.85)";
      ctx.lineWidth = 3;
      ctx.strokeRect(5, 5, w - 10, h - 10);
      ctx.textAlign = "center";
      text(ctx, "幼儿档案室", w / 2, 57, 30, "#244e3c", w - 32, 700);
    });

    const children = data?.children_archives || [];
    const capacity = fileSlots.length;
    if (children.length > capacity) {
      for (let index = capacity; index < children.length; index++) {
        const i = index - shelfCapacity;
        const folder = new T.Group();
        folder.position.set(-2.46 + (i % 14) * 0.38, 2.16 + Math.floor(i / 14) * 0.30, -6.56);
        scene.add(folder);
        box(folder, 0, 0.11, 0, 0.325, 0.22, 0.30, archiveTones[i % archiveTones.length], 0.012, 0.62);
        const sprout = makeSprout(folder, 0.225);
        const radarMesh = makeRadarBar(folder, 0.198);
        fileSlots.push({
          group: folder,
          sprout,
          radarMesh,
          label: label(folder, 0.295, 0.15, 0, 0.118, 0.157, false, [240, 144]),
          home: folder.position.z,
          start: 0,
          tier: 2.16,
          x: folder.position.x,
          hoverOffset: 0,
          radarOffset: 0,
        });
      }
    }

    fileSlots.forEach((slot, i) => {
      const record = children[i];
      slot.group.visible = !!record;
      if (!record) {
        slot.entry = undefined;
        slot.sprout.visible = false;
        slot.radarMesh.visible = false;
        dataTargets.delete(slot.group);
        return;
      }
      const first = slot.entry !== record.id;
      slot.entry = record.id;
      slot.sprout.visible = record.count > 0;
      if (first) slot.start = animateChanges ? now : 0;
      dataTargets.set(slot.group, { kind: "child-archive", id: record.id });
      slot.label.update(record.id + record.count + record.name, (ctx, w, h) => {
        ctx.fillStyle = "#faf7f0";
        ctx.fillRect(0, 0, w, h);
        ctx.strokeStyle = "#dfd5c3";
        ctx.lineWidth = 6;
        ctx.strokeRect(3, 3, w - 6, h - 6);
        ctx.textAlign = "center";
        text(ctx, record.name, w / 2, 62, 38, "#2c493a", 198, 700);
        text(ctx, record.available ? `${record.count} 条观察` : "授权待确认", w / 2, 108, 25, "#5a7464", 198, 600);
      });
    });
    syncArchiveRadar();
  }

  function animateData(now: number, reduced: boolean) {
    cards.forEach((card, i) => {
      const started = cardChanges.get(workflowSteps[i].id);
      if (started === undefined) return;
      const t = (now - started) / 630;
      if (t >= 1 || reduced) {
        card.mesh.scale.setScalar(1);
        cardChanges.delete(workflowSteps[i].id);
      } else {
        card.mesh.scale.setScalar(1 + 0.043 * Math.sin(t * Math.PI));
      }
    });

    // Archive box intro + smooth hover slide-out + gentle Attention Radar nudge!
    const pulse = reduced ? 0.8 : 0.56 + 0.34 * (0.5 + 0.5 * Math.sin(now * 0.0032));
    if (activeLens === "attention") attentionRadarMat.opacity = pulse;
    for (const slot of fileSlots) {
      if (!slot.group.visible) continue;
      const t = slot.start ? T.MathUtils.clamp((now - slot.start) / 560, 0, 1) : 1;
      const pop = reduced ? 0 : Math.sin(t * Math.PI) * 0.18;
      const targetHover = slot.entry && slot.entry === hoveredArchiveId ? 0.17 : 0;
      const targetRadar = slot.radarMesh.visible ? 0.075 : 0;
      slot.hoverOffset += reduced ? targetHover - slot.hoverOffset : (targetHover - slot.hoverOffset) * 0.22;
      slot.radarOffset += reduced ? targetRadar - slot.radarOffset : (targetRadar - slot.radarOffset) * 0.16;
      slot.group.position.z = slot.home + pop + slot.hoverOffset + slot.radarOffset;
      slot.group.rotation.y = reduced ? 0 : Math.sin(t * Math.PI) * 0.10 + slot.hoverOffset * 0.18;
    }
    for (const tSlot of teacherSlots) {
      const targetHover = hoveredArchiveId === `teacher:${tSlot.id}` ? 0.14 : 0;
      tSlot.hoverOffset += reduced ? targetHover - tSlot.hoverOffset : (targetHover - tSlot.hoverOffset) * 0.22;
      tSlot.group.position.z = tSlot.home + tSlot.hoverOffset;
    }

    // Gentle breathing pulse on Heatmap / Social / Layout Edit overlays
    if (activeLens === "heatmap" && !reduced) {
      const breath = 1 + Math.sin(now * 0.0024) * 0.035;
      for (const [zid, overlay] of zoneHeatMeshes) {
        if (!overlay.mesh.visible) continue;
        const heat = latestAnalytics?.zoneHeat[zid] ?? 0;
        const baseScale = (zid === "review" ? 1.48 : 1.15) * (2.15 + heat * 0.55) * breath;
        overlay.mesh.scale.set(baseScale, baseScale, 1);
      }
    }
    if (activeLens === "social") {
      socialArcMat.opacity = reduced ? 0.78 : 0.62 + 0.22 * (0.5 + 0.5 * Math.sin(now * 0.0028));
    }
    if (layoutEditActive && !reduced) {
      const editPulse = 0.62 + 0.28 * (0.5 + 0.5 * Math.sin(now * 0.0042));
      for (const ringObj of zoneEditRings.values()) {
        if (ringObj.mat.color.getHex() !== 0xd98f32) ringObj.mat.opacity = editPulse;
      }
    }

    // Subtle lift pulse on review table story notebooks when pending > 0
    if (!reduced && latestPending > 0) {
      reviewStack.position.y = Math.sin(now * 0.0026) * 0.012 + 0.012;
    } else {
      reviewStack.position.y = 0;
    }

    // Tap-to-walk floor ripple expansion
    if (walkRing.visible) {
      const elapsed = (now - walkRingStart) / 680;
      if (elapsed >= 1 || reduced) {
        walkRing.visible = false;
      } else {
        const ease = 1 - (1 - elapsed) ** 3;
        walkRing.scale.setScalar(0.45 + ease * 1.65);
        walkRingMat.opacity = (1 - elapsed) * 0.58;
      }
    }

    // Roundtable oak table aura & active speaker warm golden floor ring
    if (roundtableActive) {
      const revGrp = zoneGroups.get("review");
      const rcx = revGrp ? revGrp.position.x : reviewStation.x;
      const rcz = revGrp ? revGrp.position.z : reviewStation.z;
      roundtableTableRing.position.set(rcx, 0.022, rcz);
      roundtableTableMat.opacity = reduced ? 0.28 : 0.22 + 0.12 * (0.5 + 0.5 * Math.sin(now * 0.0024));
      const speakerActor = roundtableSpeakerId ? actors.get(roundtableSpeakerId) : undefined;
      if (speakerActor && speakerActor.body.visible) {
        roundtableSpeakerRing.visible = true;
        roundtableSpeakerRing.position.set(speakerActor.body.position.x, 0.028, speakerActor.body.position.z);
        const sPulse = reduced ? 1 : 1 + 0.07 * Math.sin(now * 0.0046);
        roundtableSpeakerRing.scale.setScalar(sPulse);
        roundtableSpeakerMat.opacity = reduced ? 0.8 : 0.62 + 0.26 * (0.5 + 0.5 * Math.sin(now * 0.0046));
      } else {
        roundtableSpeakerRing.visible = false;
      }
    }
  }

  function dispose() {
    glbAbort.abort();
    for (const actor of actors.values()) actor.glbAnim?.dispose();
    clearSocialArcs();
    const seen = new Set<T.BufferGeometry>();
    scene.traverse((node) => {
      if (node instanceof T.Mesh && !seen.has(node.geometry)) {
        seen.add(node.geometry);
        node.geometry.dispose();
      }
    });
    for (const extraGeo of [attentionRadarGeo, heatHaloGeo, socialNodeGeo, buddyHitGeo, roundTableHitGeo, workstationHitGeo]) {
      if (!seen.has(extraGeo)) extraGeo.dispose();
    }
    materials.forEach((material) => material.dispose());
    garden.dispose();
    playground.dispose();
    for (const overlay of zoneHeatMeshes.values()) overlay.mat.dispose();
    for (const ringObj of zoneEditRings.values()) ringObj.mat.dispose();
    for (const material of [
      woodFinish,
      floorFinish,
      walnutFloorFinish,
      archiveLinenMat,
      corkFinish,
      boucleSageMat,
      boucleCreamMat,
      circleRugMat,
      playMatMat,
      notebookPaper,
      verandaFinish,
      glass,
      glassGlint,
      lampGlow,
      coveWash,
      archiveLedGlow,
      ledChannelMat,
      ledWashMat,
      shelfShadeMat,
      ledHaloMat,
      amberOrbMat,
      ceilingFinish,
      compassHaloMat,
      sunPatchMat,
      sunBeamMat,
      walkRingMat,
      feltShadowMat,
      ghostRingMat,
      attentionRadarMat,
      socialArcMat,
      socialNodeMat,
      roundtableSpeakerMat,
      roundtableTableMat,
      hitProxyMat,
    ]) {
      material.dispose();
    }
    for (const slot of [...feltSlots, ghostSlot]) {
      slot.loadSeq += 1;
      if (slot.loadingImg) {
        slot.loadingImg.onload = null;
        slot.loadingImg.onerror = null;
        slot.loadingImg = undefined;
      }
    }
    for (const texture of [
      oak,
      oakBumpTex,
      oakRoughTex,
      walnutTex,
      archiveLinenTex,
      cork,
      corkBumpTex,
      boucleBumpTex,
      sunbeamTex,
      circleRugTex,
      playMatTex,
      paper,
      ledWashTex,
      shelfShadeTex,
      haloTex,
      heatHaloMap,
      gardenGrassTex,
      lawnGrassTex,
      coveTex,
    ]) {
      texture.dispose();
    }
    for (const surface of surfaces) surface.dispose();
    for (const geo of compassHitGeos) geo.dispose();
    shadowMat.dispose();
    shadowMap.dispose();
    sun.shadow.dispose();
    envRT?.dispose();
  }

  return {
    scene,
    camera,
    ceiling,
    cutawayWalls,
    cutawayDetails,
    outside,
    actors,
    syncAgents,
    records,
    zoneGroups,
    route,
    moveFree,
    playground,
    animate,
    packet,
    target,
    dataTargets,
    anchors,
    feltWallMesh: corkPanel,
    leftFeltWallMesh: leftCorkPanel,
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
    dispose,
  };
}
