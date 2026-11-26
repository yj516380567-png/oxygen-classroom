import * as T from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { corkGrain, gardenView, oakGrain, paperGrain, walnutHerringbone } from "./officeFinish";
import { deskPainter, liveSurface, text } from "./officeSurfaces";
import {
  type FeltPin,
  type LightingMood,
  type SceneSnapshot,
  type SpaceObject,
  type SpacePlace,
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
type Station = Position & { name: string; color: number; asset: string; hair: number; style: string };

// Direction A Nordic Ceramic-Wood Art-Toy Palette (harmonious oat, sand, sage, clay & warm chestnut — zero harsh neon!)
export const stations: Record<string, Station> = {
  media: { x: -3.15, z: 0.35, name: "媒师傅", color: 0xcab8a0, asset: "camera", hair: 0x5c4534, style: "curly" },
  notice: { x: -1.15, z: -0.65, name: "实师傅", color: 0xc29378, asset: "book", hair: 0x73543e, style: "bob" },
  recognize: { x: 4.35, z: 1.95, name: "识主任", color: 0x95a898, asset: "compass", hair: 0x695a4e, style: "glasses" },
  respond: { x: 4.15, z: 4.25, name: "励主任", color: 0xd3b58c, asset: "plant", hair: 0x543e30, style: "pony" },
  assemble: { x: 2.65, z: -3.35, name: "合师傅", color: 0x8ea298, asset: "tray", hair: 0x4b3b30, style: "glasses" },
  daily: { x: -4.25, z: -2.95, name: "日志老师", color: 0xcfb4a5, asset: "diary", hair: 0x674e3d, style: "clip" },
  research: { x: 3.95, z: -1.45, name: "教研老师", color: 0xaab2a5, asset: "charts", hair: 0x5d4c3f, style: "streak" },
  coordinator: { x: -0.65, z: 1.35, name: "罗盘管家", color: 0x869e87, asset: "clipboard", hair: 0x554032, style: "neat" },
};

export const reviewStation = { x: 0.45, z: 1.65 };
/** Architectural Direction-A interior entry framing the continuous felt wall, luxury glass archive gallery & spacious low tables. */
export const entryPosition = { x: -4.45, z: 4.65, yaw: 0.72 };
export const archiveViewPosition = { x: 0.55, z: -1.85, yaw: 0 };
export const feltViewPosition = { x: 0.45, z: -2.05, yaw: Math.PI / 2, pitch: 0.02 };
export const leftFeltViewPosition = { x: -0.35, z: 0.15, yaw: -Math.PI / 2, pitch: 0.02 };
export const roundtableViewPosition = { x: -1.65, z: 4.55, yaw: 0.76, pitch: -0.14 };
export const dioramaPose = {
  position: { x: -7.4, y: 12.2, z: 13.6 },
  target: { x: 0.5, y: 0.55, z: -0.25 },
};

const joint = { x: 4.25, z: 3.05 };
const buddyYaw: Record<string, number> = {
  media: 0.95,
  notice: 0.65,
  recognize: -1.25,
  respond: -1.65,
  assemble: 0.15,
  daily: 0.85,
  research: -1.05,
  coordinator: -0.45,
};

const wood = 0xc09b72;
const pale = 0xdec099;
const cream = 0xf5f0e7;
const trim = 0x927250;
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

  // Direction A sunlit architectural key/fill lighting + dedicated Direction C luxury amber gallery lights for Archive Room!
  const hemi = new T.HemisphereLight(0xfcf7ee, 0xb89f82, 0.84);
  const sun = new T.DirectionalLight(0xffecd0, 2.85);
  sun.position.set(4.8, 8.4, 14.2);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -12, right: 12, top: 12, bottom: -12, near: 0.1, far: 38 });
  sun.shadow.normalBias = 0.022;
  sun.shadow.bias = -0.00018;
  sun.shadow.radius = 3.8;

  const bounce = new T.DirectionalLight(0xd9e6f0, 0.36);
  bounce.position.set(-7.5, 5.8, -5.5);

  const warmCenter = new T.PointLight(0xffdcb0, 0.34, 13, 1.6);
  warmCenter.position.set(0.2, 3.0, 1.5);
  // Twin warm amber museum lights illuminating the Direction C luxury walnut Archive Gallery!
  const warmArchive = new T.PointLight(0xffba63, 1.85, 8.5, 1.45);
  warmArchive.position.set(-1.1, 2.55, -5.55);
  const warmArchiveRight = new T.PointLight(0xffba63, 1.85, 8.5, 1.45);
  warmArchiveRight.position.set(2.35, 2.55, -5.55);
  const warmFelt = new T.PointLight(0xffe0b2, 0.36, 9.5, 1.6);
  warmFelt.position.set(4.5, 2.55, 0.4);

  scene.add(hemi, sun, bounce, warmCenter, warmArchive, warmArchiveRight, warmFelt);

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

  const blockers: { x: number; z: number; width: number; depth: number }[] = [];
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

  const oak = oakGrain();
  const walnutTex = walnutHerringbone();
  const cork = corkGrain();
  const paper = paperGrain();
  const gardenTextures: Record<LightingMood, T.CanvasTexture> = {
    morning: gardenView("morning"),
    afternoon: gardenView("afternoon"),
    evening: gardenView("evening"),
  };

  // Tactile PBR materials — Direction A warm sunlit oak + Direction C luxury walnut gallery!
  const woodFinish = new T.MeshStandardMaterial({ map: oak, color: 0xdec099, roughness: 0.40, metalness: 0.03 });
  const floorFinish = new T.MeshStandardMaterial({ map: oak, color: 0xe6d2b6, roughness: 0.46, metalness: 0.04 });
  const walnutFloorFinish = new T.MeshStandardMaterial({ map: walnutTex, color: 0xf4eadc, roughness: 0.38, metalness: 0.04 });
  const corkFinish = new T.MeshStandardMaterial({ map: cork, roughness: 0.94, metalness: 0 });
  const notebookPaper = new T.MeshStandardMaterial({ map: paper, color: 0xfefcf6, roughness: 0.94 });
  const daylight = new T.MeshBasicMaterial({ map: gardenTextures.afternoon, toneMapped: false, side: T.DoubleSide });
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
  const lampGlow = new T.MeshStandardMaterial({
    color: 0xfff8e8,
    emissive: 0xffe2b0,
    emissiveIntensity: 0.72,
    roughness: 0.85,
  });
  const coveGlow = new T.MeshStandardMaterial({
    color: 0xfff4dc,
    emissive: 0xffdfa3,
    emissiveIntensity: 0.85,
    roughness: 0.9,
  });
  const archiveLedGlow = new T.MeshStandardMaterial({
    color: 0xfff0d4,
    emissive: 0xffd896,
    emissiveIntensity: 1.45,
    roughness: 0.65,
  });
  const amberOrbMat = new T.MeshStandardMaterial({
    color: 0xfff3db,
    emissive: 0xffd996,
    emissiveIntensity: 1.25,
    roughness: 0.28,
    metalness: 0.04,
  });
  const ceilingFinish = new T.MeshStandardMaterial({ color: 0xf7f3eb, roughness: 0.92, metalness: 0 });
  const compassHaloMat = new T.MeshBasicMaterial({
    color: 0xffdda3,
    transparent: true,
    opacity: 0.28,
    depthWrite: false,
  });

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
  wallRun(cutawayDetails, room.back, room.front, room.left, false, 0.24, 0xd8ccb8);
  wallRun(cutawayWalls, room.back + 0.12, room.front - 0.12, room.left * 0.982, false, 0.14, 0xc3a88b);

  wallRun(scene, room.back, room.front, room.right, false, wallHeight, cream);
  wallRun(scene, room.back + 0.12, room.front - 0.12, room.right * 0.982, false, 0.14, 0xc3a88b);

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
    // Warm arched oak classroom doors (matching style-reference.png!)
    for (const edge of [a, b]) box(scene, edge, 1.26, room.back, 0.085, 2.52, 0.26, wood, 0.012, 0.5);
    box(scene, x, 2.48, room.back, width + 0.10, 0.105, 0.26, wood, 0.014, 0.5);
    box(scene, x, 1.24, room.back + 0.02, width - 0.06, 2.42, 0.06, 0xdbc19e, 0.02, 0.54);
    for (const side of [-0.34, 0.34]) {
      box(scene, x + side, 1.38, room.back + 0.055, 0.42, 1.56, 0.018, 0xf2f4f0, 0.04, 0.25);
    }
    box(scene, x, 0.019, room.back + 0.05, width, 0.018, 0.32, 0xc9beae, 0.008);
    const hall = box(outside, x, 1.70, room.back - 0.82, width + 0.35, 3.4, 0.16, 0xeee8dc, 0.024);
    hall.receiveShadow = true;
    for (const edge of [a - 0.15, b + 0.15]) box(outside, edge, 1.70, room.back - 0.43, 0.16, 3.4, 0.87, cream, 0.018);
    box(outside, x, -0.065, room.back - 0.45, width + 0.33, 0.125, 1.03, 0xd4cbbd, 0.015);
    box(outside, x, 3.37, room.back - 0.43, width + 0.38, 0.11, 0.90, cream, 0.018);
  }

  // =========================================================================
  // HARMONIZED SUNLIT NORDIC OAK & TRAVERTINE ARCHIVE GALLERY (暖木光影成长画廊 · 落地超白玻璃 + 竖木格栅 + 香槟黄铜)
  // =========================================================================
  const archiveFrame = 0xa38564; // Warm champagne-taupe smoked oak mullions harmonizing seamlessly with Direction A!
  const brassAccent = 0xd2b174; // Satin champagne brushed brass accents
  const archiveWidth = utility.right - utility.left;
  const archiveCenterX = (utility.left + utility.right) / 2;
  const doorway = (utility.doorLeft + utility.doorRight) / 2;

  // Sunlit toasted-oak herringbone parquet floor defining a bespoke curated gallery zone
  const archiveFloor = box(scene, archiveCenterX, 0.021, -5.60, archiveWidth - 0.08, 0.018, 2.74, 0xffffff, 0.004, 0.36, 0.04);
  archiveFloor.material = walnutFloorFinish;
  archiveFloor.receiveShadow = true;

  // Warm oatmeal-travertine gallery backdrop + refined vertical fluted honey-oak wainscoting slats!
  box(scene, archiveCenterX, 1.85, room.back + 0.12, archiveWidth - 0.14, 3.68, 0.08, 0xeee6d9, 0.01, 0.86).receiveShadow = true;
  box(scene, utility.left + 0.11, 1.85, -5.60, 0.08, 3.68, 2.72, 0xf1eadc, 0.01, 0.86);
  box(scene, utility.right - 0.11, 1.85, -5.60, 0.08, 3.68, 2.72, 0xf1eadc, 0.01, 0.86);
  // Subtle vertical fluted natural-oak acoustic slats lining both side walls & central gallery niche
  for (let sz = -6.78; sz <= -4.44; sz += 0.14) {
    box(scene, utility.left + 0.165, 1.68, sz, 0.026, 3.12, 0.052, 0xd8ba92, 0.006, 0.48);
    box(scene, utility.right - 0.165, 1.68, sz, 0.026, 3.12, 0.052, 0xd8ba92, 0.006, 0.48);
  }
  for (let sx = 0.32; sx <= 0.82; sx += 0.10) {
    box(scene, sx, 1.66, room.back + 0.175, 0.042, 3.04, 0.028, 0xd7b990, 0.006, 0.48);
  }
  // Soft woven oatmeal gallery runner rug with delicate sage border trim
  box(scene, archiveCenterX, 0.032, -5.22, 4.45, 0.012, 1.48, 0xeae2d3, 0.01, 0.94);
  box(scene, archiveCenterX, 0.034, -5.22, 4.22, 0.010, 1.28, 0xf2ece0, 0.008, 0.94);
  // Warm 3000K ceiling cove wash strips inside the sunlit Archive Gallery
  box(scene, archiveCenterX, 3.46, -6.82, archiveWidth - 0.32, 0.04, 0.06, 0xffe9c2).material = archiveLedGlow;
  box(scene, archiveCenterX, 3.46, -4.35, archiveWidth - 0.32, 0.036, 0.05, 0xffe9c2).material = archiveLedGlow;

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

  // Two wide arched floor-to-ceiling windows (real classroom signature)
  const sill = 0.09;
  const glassHeight = 3.20;
  const frameColor = 0x4d433a;
  function windowBank(left: number, right: number, radius: number) {
    const width = right - left;
    const frame = new T.Group();
    frame.position.set((left + right) / 2, sill, room.front);
    frame.rotation.y = Math.PI;
    cutawayWalls.add(frame);
    const edge = width / 2;
    const aperture = roundTop(width, glassHeight, radius);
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
    const panel = new T.Mesh(new T.ShapeGeometry(aperture, 20), glass);
    panel.position.z = 0.014;
    frame.add(panel);
    const segments = aperture.getPoints(18);
    for (let i = 1; i < segments.length; i++) {
      const a = segments[i - 1];
      const b = segments[i];
      const line = box(frame, (a.x + b.x) / 2, (a.y + b.y) / 2, 0.059, a.distanceTo(b) + 0.013, 0.064, 0.11, frameColor, 0.012, 0.38, 0.45);
      line.rotation.z = Math.atan2(b.y - a.y, b.x - a.x);
      line.castShadow = true;
    }
    const paneCount = Math.max(1, Math.round(width / 1.08));
    for (let pane = 1; pane < paneCount; pane++) {
      const x = (pane / paneCount - 0.5) * width;
      box(frame, x, glassHeight / 2, 0.057, 0.058, glassHeight, 0.095, frameColor, 0.01, 0.38, 0.45).castShadow = true;
    }
    for (const y of [0.45, 2.56]) {
      box(frame, 0, y, 0.057, width, 0.052, 0.095, frameColor, 0.01, 0.38, 0.45).castShadow = true;
    }
    for (let pane = 0; pane < paneCount; pane++) {
      const x = ((pane + 0.5) / paneCount - 0.5) * width;
      const gleam = new T.Mesh(plane, glassGlint);
      gleam.position.set(x - (width / paneCount) * 0.24, 1.67, 0.026);
      gleam.scale.set(0.015, 1.48, 1);
      frame.add(gleam);
    }
    box(frame, 0, -0.045, 0.032, width, 0.088, 0.23, 0xb89c7c, 0.014, 0.5);
    if (radius > 0.1) {
      for (const side of [-1, 1]) {
        for (let fold = 0; fold < 4; fold++) {
          const x = side * (edge - 0.03 - fold * 0.026);
          const fabric = box(
            frame,
            x,
            1.48,
            0.15 + Math.sin(fold) * 0.024,
            0.042,
            2.90,
            0.092,
            fold % 2 ? 0xf3eee4 : 0xe5dfd2,
            0.016,
            0.94,
          );
          fabric.rotation.z = side * 0.02;
        }
      }
    }
    box(cutawayDetails, (left + right) / 2, 0.115, room.front, width, 0.11, 0.13, 0x99b2ad, 0.013);
  }
  let windowEnd = room.left;
  windows.forEach(([left, right]) => {
    wallRun(cutawayWalls, windowEnd, left, room.front, true, wallHeight, cream).castShadow = true;
    wallRun(cutawayDetails, windowEnd, left, room.front, true, 0.32, 0xd2c4ad);
    windowBank(left, right, 0.36);
    windowEnd = right;
  });
  wallRun(cutawayWalls, windowEnd, room.right, room.front, true, wallHeight, cream).castShadow = true;
  wallRun(cutawayDetails, windowEnd, room.right, room.front, true, 0.32, 0xd2c4ad);

  // Serene Nordic courtyard outside the windows
  const gardenFinishes = new Map<number, T.MeshStandardMaterial>();
  function gardenFinish(color: number) {
    if (!gardenFinishes.has(color)) {
      gardenFinishes.set(
        color,
        new T.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0.24, roughness: 0.90 }),
      );
    }
    return gardenFinishes.get(color)!;
  }
  const lawn = box(outside, 0, -0.15, 12.8, 36, 0.24, 12.0, 0x97b484, 0.04);
  lawn.material = gardenFinish(0x97b484);
  lawn.receiveShadow = true;
  const patio = box(outside, 0, -0.072, 7.98, 16, 0.115, 2.05, 0xe7dfd0, 0.026);
  patio.material = gardenFinish(0xe7dfd0);
  patio.receiveShadow = true;
  for (let x = -7.5; x < 8; x += 1.25) box(outside, x, -0.013, 7.98, 0.018, 0.006, 2.0, 0xc8beab);
  for (let i = 0; i < 11; i++) {
    const path = box(outside, -5.8 + i * 1.25, -0.025, 10.65 + Math.sin(i * 0.39) * 0.45, 1.28, 0.036, 0.82, 0xe4d9c2, 0.04);
    path.rotation.y = -0.1 * Math.cos(i * 0.39);
  }
  for (let x = -13; x <= 14; x += 0.92) box(outside, x, 0.56, 12.9, 0.036, 1.08, 0.04, 0x738474, 0.01, 0.5, 0.3);
  for (const y of [0.22, 1.02]) box(outside, 0.5, y, 12.9, 27, 0.06, 0.055, 0x738474, 0.01, 0.5, 0.3);

  for (const [x, z, scale] of [
    [-7.2, 11.4, 1.06],
    [-4.8, 10.4, 0.92],
    [0.8, 11.8, 0.90],
    [5.6, 10.9, 1.05],
    [10.2, 12.0, 0.98],
  ]) {
    const tree = new T.Group();
    tree.position.set(x, -0.03, z);
    tree.scale.setScalar(scale);
    outside.add(tree);
    const trunk = cylinder(tree, 0, 1.32, 0, 0.082, 0.145, 2.65, 0x877b67, 13, 0.88);
    trunk.rotation.z = -0.07;
    for (const side of [-1, 1]) {
      const branch = cylinder(tree, side * 0.22, 1.95, 0.01, 0.032, 0.066, 1.1, 0x8e806b, 9, 0.88);
      branch.rotation.z = -side * 0.5;
    }
    for (let i = 0; i < 11; i++) {
      const a = i * 2.4;
      const color = [0x9eb587, 0x84a277, 0xb8c599, 0x91ad81, 0xa8be91][i % 5];
      const foliage = sphere(
        tree,
        Math.cos(a) * (0.78 + (i % 3) * 0.13),
        2.85 + (i % 4) * 0.35,
        Math.sin(a) * 0.70,
        0.58 + (i % 3) * 0.18,
        0.44 + (i % 3) * 0.06,
        0.52 + (i % 4) * 0.07,
        color,
      );
      foliage.material = gardenFinish(color);
    }
  }
  const distantGarden = new T.Mesh(new T.PlaneGeometry(54, 10.5), daylight);
  distantGarden.position.set(0, 4.18, 18.3);
  outside.add(distantGarden);
  const sideGarden = new T.Mesh(new T.PlaneGeometry(23, 10.5), daylight);
  sideGarden.position.set(17, 4.18, 13);
  sideGarden.rotation.y = Math.PI / 2;
  outside.add(sideGarden);
  const leftGarden = new T.Mesh(new T.PlaneGeometry(23, 10.5), daylight);
  leftGarden.position.set(-17, 4.18, 13);
  leftGarden.rotation.y = -Math.PI / 2;
  outside.add(leftGarden);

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

  // Continuous pale-oak curved wood trim hugging the 3D sculpted wave contour unbroken across ALL 13.86m
  const trimPoints = wave.getPoints(108).filter((p) => p.y > 0.25);
  for (let i = 1; i < trimPoints.length; i++) {
    const a = trimPoints[i - 1];
    const b = trimPoints[i];
    const seg = box(
      themeWall,
      (a.x + b.x) / 2,
      (a.y + b.y) / 2,
      0.032,
      a.distanceTo(b) + 0.02,
      0.048,
      0.052,
      0xd5b386,
      0.014,
      0.44,
    );
    seg.rotation.z = Math.atan2(b.y - a.y, b.x - a.x);
  }

  // Subtle architectural oak display ledge & gentle decorative linen clouds/pegs on the main felt wave
  box(themeWall, -7.95, 0.62, 0.085, 4.65, 0.034, 0.095, 0xd8b88c, 0.01, 0.44).castShadow = true;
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

  // Matching continuous wool-felt wave board on the LEFT classroom wall (visible in first-person, hidden cleanly with cutawayWalls in diorama!)
  const leftThemeWall = new T.Group();
  leftThemeWall.position.set(room.left + 0.115, 0, 6.93);
  leftThemeWall.rotation.y = Math.PI / 2;
  cutawayWalls.add(leftThemeWall);

  const leftWave = new T.Shape();
  leftWave.moveTo(0.42, 0.86);
  leftWave.lineTo(13.44, 0.86);
  leftWave.lineTo(13.44, 2.28);
  leftWave.bezierCurveTo(12.2, 2.84, 10.6, 2.94, 9.2, 2.52);
  leftWave.bezierCurveTo(7.9, 2.12, 6.3, 2.92, 4.7, 2.74);
  leftWave.bezierCurveTo(3.1, 2.56, 1.6, 2.78, 0.42, 2.22);
  leftWave.closePath();

  const leftCorkFace = new T.ExtrudeGeometry(leftWave, {
    depth: 0.032,
    bevelEnabled: true,
    bevelThickness: 0.012,
    bevelSize: 0.012,
    bevelSegments: 3,
    curveSegments: 44,
  });
  const leftPosAttr = leftCorkFace.attributes.position;
  for (let i = 0; i < leftPosAttr.count; i++) {
    leftCorkFace.attributes.uv.setXY(i, (leftPosAttr.getX(i) / 13.86) * 2.8, leftPosAttr.getY(i) / 3.0);
  }
  const leftCorkPanel = new T.Mesh(leftCorkFace, corkFinish);
  leftCorkPanel.receiveShadow = true;
  leftCorkPanel.castShadow = true;
  leftThemeWall.add(leftCorkPanel);
  dataTargets.set(leftCorkPanel, { kind: "place", id: "felt", wall: "left" });

  // Matching interactive ribbon on the LEFT felt wave so both sides clearly invite direct pinning!
  const leftFeltThemeBanner = label(leftThemeWall, 2.32, 0.32, 6.95, 2.34, 0.058, true, [640, 100]);
  dataTargets.set(leftFeltThemeBanner.mesh, { kind: "place", id: "felt", wall: "left" });

  const leftTrimPoints = leftWave.getPoints(92).filter((p) => p.y > 0.95);
  for (let i = 1; i < leftTrimPoints.length; i++) {
    const a = leftTrimPoints[i - 1];
    const b = leftTrimPoints[i];
    const seg = box(
      leftThemeWall,
      (a.x + b.x) / 2,
      (a.y + b.y) / 2,
      0.032,
      a.distanceTo(b) + 0.02,
      0.044,
      0.050,
      0xd5b386,
      0.014,
      0.44,
    );
    seg.rotation.z = Math.atan2(b.y - a.y, b.x - a.x);
  }
  // Subtle lower oak ledge under left felt wave
  box(leftThemeWall, 6.93, 0.85, 0.065, 13.02, 0.034, 0.075, 0xd8b88c, 0.01, 0.44);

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

  const LEFT_FELT_MIN_X = 0.92;
  const LEFT_FELT_MAX_X = 12.92;
  const LEFT_FELT_MIN_Y = 1.12;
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

  // Front-right grand dome crest: large backlit oak-framed Six-Sector Growth Compass (Direction A + C fusion!)
  const dial = new T.Group();
  dial.position.set(-1.62, 1.74, 0.068);
  themeWall.add(dial);
  const compassHalo = new T.Mesh(new T.CircleGeometry(1.04, 56), compassHaloMat);
  compassHalo.position.set(0, 0, -0.018);
  dial.add(compassHalo);
  const dialBacking = mesh(new T.CircleGeometry(0.88, 56), 0xfaf7f0, dial, 0, 0, 0, 0.72);
  dataTargets.set(dialBacking, { kind: "place", id: "coverage" });
  ring(dial, 0, 0, 0.024, 0.89, 0.036, 0xd4b487, 0.42, 0.14);
  const wedges = compassColors.map((color, i) => {
    const angle = Math.PI / 2 - (i + 1) * (Math.PI / 3);
    const tile = mesh(
      new T.RingGeometry(0.29, 0.78, 18, 1, angle + 0.025, Math.PI / 3 - 0.05),
      color,
      dial,
      0,
      0,
      0.026,
      0.62,
    );
    tile.material = mat(color, 0.62).clone();
    const center = angle + Math.PI / 6;
    const numeral = label(dial, 0.34, 0.29, Math.cos(center) * 0.535, Math.sin(center) * 0.535, 0.038, true, [180, 140]);
    return { tile, numeral };
  });
  const centerDisk = label(dial, 0.48, 0.28, 0, 0, 0.042, true, [240, 130]);

  // Middle valley: sleek ultra-thin gallery smart wall display
  const display = box(themeWall, -4.25, 1.48, 0.068, 1.60, 0.88, 0.055, 0x2a2724, 0.024, 0.34, 0.42);
  display.receiveShadow = true;
  const activity = label(themeWall, 1.52, 0.80, -4.25, 1.48, 0.100);
  dataTargets.set(activity.mesh, { kind: "activity" });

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
  // CEILING: Matte plaster + perimeter cove light strips + recessed round lamps + forest-green oak fans
  // =========================================================================
  box(ceiling, 0, 3.77, 0, fullWidth + 0.19, 0.21, fullDepth + 0.19, 0xf6f3ec, 0.04).material = ceilingFinish;
  for (const z of [room.back + 0.22, room.front - 0.21]) {
    box(ceiling, 0, 3.53, z, fullWidth - 0.15, 0.18, 0.29, 0xf3efe6, 0.03).material = ceilingFinish;
    box(ceiling, 0, 3.602, z * 0.972, fullWidth - 0.28, 0.034, 0.052, 0xfff0d2).material = coveGlow;
  }
  for (const x of [room.left + 0.23, room.right - 0.23]) {
    box(ceiling, x, 3.53, 0, 0.28, 0.18, fullDepth - 0.40, 0xf3efe6, 0.03).material = ceilingFinish;
    box(ceiling, x * 0.972, 3.60, 0, 0.052, 0.034, fullDepth - 0.40, 0xfff0d2).material = coveGlow;
  }
  for (const z of [-2.96, 0.72, 4.82]) {
    for (const x of [-4.95, 0.48, 5.05]) {
      cylinder(ceiling, x, 3.63, z, 0.37, 0.37, 0.052, 0xe5dfd3, 28, 0.65);
      cylinder(ceiling, x, 3.594, z, 0.346, 0.346, 0.026, 0xfff9ec, 28).material = lampGlow;
    }
  }
  for (const [x, z] of [
    [-4.22, -1.74],
    [1.97, -2.45],
    [-1.85, 2.78],
    [4.48, 2.08],
  ]) {
    cylinder(ceiling, x, 3.48, z, 0.048, 0.052, 0.35, 0x3f5e4a, 14, 0.42, 0.28);
    sphere(ceiling, x, 3.23, z, 0.178, 0.138, 0.174, 0x41614c, 0.42, 0.24);
    sphere(ceiling, x, 3.148, z, 0.118, 0.082, 0.115, 0xeeebe1, 0.55);
    for (let blade = 0; blade < 4; blade++) {
      const angle = (blade * Math.PI) / 2 + 0.33;
      const woodBlade = box(
        ceiling,
        x + Math.cos(angle) * 0.44,
        3.238,
        z + Math.sin(angle) * 0.44,
        0.63,
        0.028,
        0.145,
        0xe0be90,
        0.014,
        0.46,
      );
      woodBlade.rotation.y = -angle;
    }
  }
  for (const [x, z] of [
    [-2.49, -2.91],
    [0.98, 1.75],
    [4.76, -0.35],
  ]) {
    for (const offset of [-0.46, 0.46]) cylinder(ceiling, x + offset, 3.55, z, 0.015, 0.015, 0.22, 0xc3b7a6, 8, 0.4, 0.4);
    box(ceiling, x, 3.438, z, 1.16, 0.058, 0.094, 0xe8e3d8, 0.014, 0.48, 0.15);
    box(ceiling, x, 3.404, z, 1.105, 0.008, 0.082, 0xfff8e6).material = lampGlow;
  }

  // Sculptural botanical potted plants (matte ceramic pots + layered foliage)
  const plant = (parent: T.Object3D, x: number, y: number, z: number, scale = 1) => {
    const node = new T.Group();
    node.position.set(x, y, z);
    node.scale.setScalar(scale);
    parent.add(node);
    cylinder(node, 0, 0.14, 0, 0.20, 0.14, 0.27, 0xd8cfc1, 20, 0.58);
    cylinder(node, 0, 0.275, 0, 0.184, 0.184, 0.022, 0x675243, 18, 0.92);
    const greens = [0x597e61, 0x6f9368, 0x809d74, 0x4b7057];
    for (let i = 0; i < 7; i++) {
      const angle = i * 2.15;
      const leaf = sphere(
        node,
        Math.cos(angle) * 0.125,
        0.40 + (i % 3) * 0.11,
        Math.sin(angle) * 0.125,
        0.075,
        0.21,
        0.105,
        greens[i % 4],
        0.58,
      );
      leaf.rotation.z = Math.sin(angle) * 0.65;
      leaf.rotation.x = Math.cos(angle) * 0.62;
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
    const g = new T.Group();
    g.position.set(0.06, y, 0.06);
    const stem = cylinder(g, 0, 0.025, 0, 0.008, 0.008, 0.05, 0x45855b, 8, 0.5);
    stem.rotation.z = 0.08;
    const leafL = sphere(g, -0.022, 0.052, 0, 0.026, 0.014, 0.015, 0x5ea373, 0.45);
    leafL.rotation.z = 0.45;
    const leafR = sphere(g, 0.024, 0.056, 0, 0.028, 0.014, 0.015, 0x70b484, 0.45);
    leafR.rotation.z = -0.4;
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

  // Bespoke backlit honey-oak & linen-backed museum shelves with recessed 3000K LED strip under EVERY tier!
  function archiveShelf(x: number, z: number, w: number) {
    const rack = new T.Group();
    rack.position.set(x, 0, z);
    scene.add(rack);
    dataTargets.set(rack, { kind: "place", id: "archives" });
    const side = w / 2 - 0.042;
    const height = 2.66;
    const depth = 0.42;
    const galleryOak = 0xc9a77e;
    const galleryShelf = 0xd6b891;
    // Warm oatmeal-linen backing brightens every bay so each child's archive box reads effortlessly!
    box(rack, 0, height / 2, -0.19, w, height, 0.04, 0xf3ece0, 0.014, 0.86);
    for (const edge of [-side, side]) box(rack, edge, height / 2, 0, 0.074, height, depth, galleryOak, 0.016, 0.44, 0.04);
    const tiers = [0.16, 0.64, 1.12, 1.60, 2.08, 2.62];
    for (let t = 0; t < tiers.length; t++) {
      const y = tiers[t];
      box(rack, 0, y, 0, w, 0.050, depth + 0.02, galleryShelf, 0.012, 0.42, 0.04).receiveShadow = true;
      // Subtle satin-brass inlay strip on top crown & middle showcase shelf
      if (t === 0 || t === tiers.length - 1) {
        box(rack, 0, y, depth / 2 + 0.014, w - 0.08, 0.012, 0.008, brassAccent, 0.003, 0.28, 0.74);
      }
      // Warm 3000K recessed LED light bar underneath EVERY upper shelf
      if (t > 0) {
        box(rack, 0, y - 0.035, 0.06, w - 0.16, 0.013, 0.026, 0xffe9c2).material = archiveLedGlow;
      }
      if (t >= 4) continue; // Top tier displays subtle brass art objects & ceramic vessels!
      const bins = Math.round(w / 0.34);
      for (let i = 0; i < bins; i++) {
        const left = (w * (i + 0.5)) / bins - w / 2;
        const folder = new T.Group();
        folder.position.set(left, y + 0.028, 0.06);
        rack.add(folder);
        const top = 0.31;
        const width = w / bins - 0.045;
        const color = archiveTones[fileSlots.length % archiveTones.length];
        box(folder, 0, top / 2, 0, width, top, 0.31, color, 0.015, 0.60);
        // Tiny brushed brass spine pull on every archive box
        box(folder, 0, 0.045, 0.158, 0.065, 0.014, 0.01, brassAccent, 0.004, 0.3, 0.72);
        const face = label(folder, width - 0.025, 0.175, 0, 0.162, 0.160, false, [240, 144]);
        const sprout = makeSprout(folder, top + 0.006);
        const radarMesh = makeRadarBar(folder, top - 0.024);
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
    // Decorative brass-framed album & small sculptural vessel on top luxury display tier
    box(rack, -w * 0.22, 2.26, 0.02, 0.24, 0.30, 0.03, brassAccent, 0.008, 0.32, 0.72);
    box(rack, -w * 0.22, 2.26, 0.036, 0.19, 0.25, 0.01, 0xf4ede0, 0.004, 0.85);
    cylinder(rack, w * 0.24, 2.20, 0.02, 0.055, 0.072, 0.20, 0xd2c4b0, 16, 0.45);
    block(x, z, w, depth + 0.04);
  }
  archiveShelf(-2.42, -6.66, 1.56);
  archiveShelf(-0.62, -6.66, 1.72);
  archiveShelf(1.72, -6.66, 1.72);
  archiveShelf(3.52, -6.66, 1.56);
  const shelfCapacity = fileSlots.length;
  const centerShelf = 1.60;
  fileSlots.sort(
    (a, b) => Math.abs(a.tier - centerShelf) - Math.abs(b.tier - centerShelf) || Math.abs(a.x - 0.55) - Math.abs(b.x - 0.55),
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
  // Open cream linen portfolio book & small ceramic sage vase with eucalyptus sprig on left side of console
  box(galleryConsole, -0.18, 0.762, 0.02, 0.42, 0.024, 0.30, 0xe8efe9, 0.006, 0.84);
  box(galleryConsole, -0.18, 0.776, 0.02, 0.38, 0.012, 0.26, 0xfcf9f2, 0.004, 0.90);
  cylinder(galleryConsole, -0.54, 0.84, -0.05, 0.048, 0.064, 0.18, 0xe7e0d2, 16, 0.48);
  sphere(galleryConsole, -0.54, 0.98, -0.05, 0.065, 0.095, 0.065, 0x76997d, 0.56);
  block(-1.85, -5.02, 1.56, 0.56);

  // Soft sunlit sage-bouclé reading armchair + petite round travertine side table inside right wing!
  const galleryChair = new T.Group();
  galleryChair.position.set(2.85, 0, -5.18);
  galleryChair.rotation.y = -0.58;
  scene.add(galleryChair);
  shadow(galleryChair, 0, 0, 1.05, 1.0);
  box(galleryChair, 0, 0.34, 0, 0.76, 0.24, 0.70, 0x9ab2a2, 0.09, 0.88).castShadow = true;
  box(galleryChair, 0, 0.74, -0.26, 0.78, 0.64, 0.18, 0x90a998, 0.09, 0.88).castShadow = true;
  for (const side of [-1, 1]) {
    box(galleryChair, side * 0.36, 0.54, 0.02, 0.14, 0.30, 0.64, 0xa3baab, 0.06, 0.88);
    for (const dz of [-0.24, 0.24]) cylinder(galleryChair, side * 0.28, 0.12, dz, 0.022, 0.016, 0.24, 0xc8a77e, 10, 0.44);
  }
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
  const zoneBlockers = new Map<ClassroomZoneId, { x: number; z: number; width: number; depth: number }>();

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
  const zoneEditRings = new Map<ClassroomZoneId, { mesh: T.Mesh; mat: T.MeshBasicMaterial }>();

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
    zoneEditRings.set(zoneId, { mesh: editMesh, mat: editMat });
  }

  // Sculpted Direction-A muted-sage studio chairs (parented to zone group so dragging moves chairs seamlessly!)
  const chair = (parent: T.Object3D, x: number, z: number, color: number, rotation = 0) => {
    const group = new T.Group();
    group.position.set(x, 0, z);
    group.rotation.y = rotation;
    parent.add(group);
    shadow(group, 0, 0, 0.78, 0.78);
    box(group, 0, 0.36, 0, 0.44, 0.075, 0.42, color, 0.038, 0.70).castShadow = true;
    box(group, 0, 0.60, 0.19, 0.44, 0.34, 0.07, color, 0.036, 0.70).castShadow = true;
    for (const dx of [-0.15, 0.15]) {
      for (const dz of [-0.14, 0.14]) cylinder(group, dx, 0.18, dz, 0.018, 0.015, 0.36, trim, 10, 0.46);
    }
    return group;
  };

  // Lower authentic kindergarten child chair (seat 0.24m, back 0.41m — parented to its round activity table!)
  function childChair(parent: T.Object3D, x: number, z: number, rotation = 0) {
    const g = new T.Group();
    g.position.set(x, 0, z);
    g.rotation.y = rotation;
    parent.add(g);
    shadow(g, 0, 0, 0.48, 0.48);
    box(g, 0, 0.24, 0, 0.30, 0.044, 0.28, 0x99b39d, 0.022, 0.66).castShadow = true;
    box(g, 0, 0.40, 0.125, 0.30, 0.24, 0.046, 0x8ea992, 0.026, 0.66).castShadow = true;
    for (const side of [-0.135, 0.135]) {
      box(g, side, 0.125, 0, 0.032, 0.25, 0.26, 0xd4b48a, 0.012, 0.48).castShadow = true;
    }
    return g;
  }

  // Lower authentic kindergarten pale-oak & muted-sage round activity table (height 0.46m!)
  function activityRoundTable(x: number, z: number, kind: "blocks" | "books" | "nature") {
    const g = new T.Group();
    g.position.set(x, 0, z);
    scene.add(g);
    zoneGroups.set(kind, g);
    attachZoneOverlays(kind, g, 1.15);
    shadow(g, 0, 0, 1.72, 1.72);
    cylinder(g, 0, 0.44, 0, 0.65, 0.65, 0.056, 0x9cb59f, 32, 0.56).castShadow = true;
    const top = cylinder(g, 0, 0.46, 0, 0.60, 0.60, 0.032, pale, 32, 0.40);
    top.material = woodFinish;
    top.receiveShadow = true;
    for (let i = 0; i < 4; i++) {
      const a = (i * Math.PI) / 2 + Math.PI / 4;
      cylinder(g, Math.cos(a) * 0.40, 0.215, Math.sin(a) * 0.40, 0.032, 0.038, 0.43, 0xd0ae82, 14, 0.48).castShadow = true;
    }
    for (let i = 0; i < 4; i++) {
      const a = (i * Math.PI) / 2 + 0.35;
      childChair(g, Math.cos(a) * 0.78, Math.sin(a) * 0.78, -a + Math.PI / 2);
    }
    if (kind === "blocks") {
      box(g, -0.14, 0.51, -0.06, 0.15, 0.07, 0.07, 0xdcb272, 0.012, 0.52);
      box(g, 0.06, 0.51, 0.10, 0.11, 0.07, 0.11, 0x8ea993, 0.012, 0.52);
      box(g, -0.04, 0.575, -0.04, 0.10, 0.06, 0.06, 0xcf9478, 0.012, 0.52);
      cylinder(g, 0.16, 0.52, -0.12, 0.042, 0.042, 0.09, 0x8ca2b4, 14, 0.52);
    } else if (kind === "books") {
      book(g, -0.12, 0.50, 0.06, 0xcfa27f, 0.24);
      book(g, 0.15, 0.50, -0.10, 0x8ca390, -0.35);
      cylinder(g, 0.02, 0.53, -0.20, 0.05, 0.042, 0.11, 0xefe1ca, 14, 0.62);
    } else {
      plant(g, 0.04, 0.48, -0.04, 0.38);
      box(g, -0.17, 0.495, 0.11, 0.20, 0.028, 0.16, 0xd8be9a, 0.01, 0.48);
    }
    const zoneBlocker = { x, z, width: 1.72, depth: 1.72 };
    blockers.push(zoneBlocker);
    zoneBlockers.set(kind, zoneBlocker);
  }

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

  // Spread the 3 low kindergarten round tables wide apart so the sunlit oak center feels grand & airy!
  activityRoundTable(-3.45, 2.55, "blocks");
  activityRoundTable(-3.55, -1.65, "books");
  activityRoundTable(3.05, -2.15, "nature");

  // Low birch picture-book display along the left wall (NO loft, NO office desk!)
  for (const lz of [-1.45, 1.75]) {
    const shelf = new T.Group();
    shelf.position.set(room.left + 0.30, 0, lz);
    shelf.rotation.y = Math.PI / 2;
    scene.add(shelf);
    box(shelf, 0, 0.38, 0, 1.85, 0.76, 0.36, 0xdcc09a, 0.028, 0.48).castShadow = true;
    box(shelf, 0, 0.78, 0, 1.90, 0.042, 0.40, pale, 0.014, 0.42).material = woodFinish;
    for (const bx of [-0.64, -0.32, 0, 0.32, 0.64]) {
      box(shelf, bx, 0.56, 0.15, 0.22, 0.28, 0.045, [0x92a896, 0xdab784, 0xcf9e88, 0x99aab8, 0xbeaeb8][Math.abs(Math.round(bx * 3)) % 5], 0.012, 0.66);
    }
    block(room.left + 0.34, lz, 0.46, 1.95);
  }

  // Low curved mint-trimmed play material shelf near front-left window
  const playShelf = new T.Group();
  playShelf.position.set(-1.65, 0, 5.95);
  scene.add(playShelf);
  box(playShelf, 0, 0.32, 0, 1.50, 0.62, 0.40, 0xdcc09a, 0.028, 0.48).castShadow = true;
  for (const sx of [-0.76, 0.76]) {
    box(playShelf, sx, 0.32, 0, 0.046, 0.66, 0.42, 0x99b39d, 0.018, 0.62);
  }
  box(playShelf, -0.32, 0.69, 0, 0.32, 0.11, 0.24, 0xd2b082, 0.018, 0.62);
  box(playShelf, 0.30, 0.69, 0, 0.32, 0.11, 0.24, 0x9db5a0, 0.018, 0.62);
  block(-1.65, 5.95, 1.62, 0.48);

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
  for (const dx of [-0.54, 0.54]) {
    chair(review, dx, -0.88, 0x89a18d, Math.PI);
    chair(review, dx, 0.90, 0x94ab97);
  }
  const reviewBlocker = { x: reviewStation.x, z: reviewStation.z, width: 2.34, depth: 2.24 };
  blockers.push(reviewBlocker);
  zoneBlockers.set("review", reviewBlocker);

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

  // Calm window-side linen lounge chairs (cozy reading nook by front-right arched window)
  for (const [x, z, angle] of [
    [2.35, 6.02, 0.28],
    [3.55, 6.02, -0.26],
  ]) {
    const lounge = new T.Group();
    lounge.position.set(x, 0, z);
    lounge.rotation.y = angle;
    scene.add(lounge);
    shadow(lounge, 0, 0, 1.02, 0.92);
    box(lounge, 0, 0.28, 0, 0.72, 0.36, 0.64, 0xebe2d3, 0.11, 0.82).castShadow = true;
    box(lounge, 0, 0.54, 0.22, 0.68, 0.38, 0.15, 0xf0e9dc, 0.084, 0.82);
    for (const side of [-1, 1]) box(lounge, side * 0.33, 0.45, 0, 0.125, 0.18, 0.58, 0xede5d7, 0.064, 0.82);
    box(lounge, -0.08, 0.55, 0.11, 0.25, 0.22, 0.075, 0x8da591, 0.038, 0.84).rotation.z = 0.14;
    block(x, z, 0.66, 0.66);
  }

  // Walkable pathfinding grid (rebuilt dynamically whenever custom zone layout commits!)
  const moveFree = (x: number, z: number, margin = 0.22) =>
    x >= bounds.left &&
    x <= bounds.right &&
    z >= bounds.back &&
    z <= bounds.front &&
    blockers.every((b) => Math.abs(x - b.x) > b.width / 2 + margin || Math.abs(z - b.z) > b.depth / 2 + margin);

  let grid: T.Vector3[] = [];
  let adjacent: number[][] = [];
  function rebuildNavGrid() {
    const nextGrid: T.Vector3[] = [];
    for (let x = bounds.left; x <= bounds.right; x += 0.38) {
      for (let z = bounds.back; z <= bounds.front; z += 0.38) {
        if (moveFree(x, z)) nextGrid.push(new T.Vector3(x, 0, z));
      }
    }
    grid = nextGrid;
    adjacent = grid.map((v, i) =>
      grid.flatMap((p, j) => (i !== j && v.distanceToSquared(p) < 0.39 ** 2 ? [j] : [])),
    );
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
    model.scale.setScalar(0.88);
    shadow(body, 0, 0, 0.76, 0.64);
    body.add(model);
    scene.add(body);
    if (id === "coordinator") {
      const base = ring(body, 0, 0.032, 0, 0.26, 0.015, 0xd8c382, 0.42, 0.25);
      base.rotation.x = -Math.PI / 2;
    }
    const rgba = skinColors[index % skinColors.length];
    const face = new T.Group();
    face.position.y = 1.34;
    model.add(face);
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

    const shirt = box(model, 0, 0.886, 0, 0.40, 0.47, 0.270, s.color, 0.122, 0.66);
    shirt.rotation.x = -0.016;
    box(model, 0, 0.883, 0.142, 0.028, 0.34, 0.020, 0xf7f2e8, 0.01, 0.72);
    box(model, 0.098, 0.972, 0.142, 0.082, 0.064, 0.018, 0xf5ebd8, 0.016, 0.72);
    sphere(model, 0, 1.132, 0, 0.092, 0.084, 0.094, rgba, 0.58);
    const arms: T.Group[] = [];
    const legs: T.Group[] = [];
    for (const side of [-1, 1]) {
      const shoulder = new T.Group();
      shoulder.position.set(side * 0.196, 1.024, 0);
      model.add(shoulder);
      shoulder.rotation.z = side * 0.13;
      box(shoulder, 0, -0.150, 0.001, 0.134, 0.326, 0.138, s.color, 0.054, 0.66);
      sphere(shoulder, 0, -0.334, 0.004, 0.066, 0.072, 0.064, rgba, 0.58);
      arms.push(shoulder);
      const hip = new T.Group();
      hip.position.set(side * 0.104, 0.688, 0);
      model.add(hip);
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
    return {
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
    };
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

    // 1. Toggle built-in visibility & remove deleted custom agents cleanly
    for (const [id, actor] of [...actors.entries()]) {
      const incoming = activeById.get(id);
      if (stations[id]) {
        actor.body.visible = Boolean(incoming);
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

  function animate(actor: ReturnType<typeof makeActor>, time: number, walking: boolean, working: boolean, reduced: boolean) {
    const rhythm = time + actor.index * 0.73;
    const wave = reduced ? 0 : Math.sin(rhythm * (walking ? 10.5 : 4.3));
    const breath = reduced ? 0 : Math.sin(rhythm * 2.1);
    const blink = reduced ? 1 : Math.min(1, Math.abs((rhythm % 4.3) - 0.17) * 18 + 0.10);
    for (const eye of actor.eyes) eye.scale.y = 0.026 * blink;

    actor.model.position.y = walking ? Math.abs(wave) * 0.055 : breath * 0.017;
    actor.model.rotation.z = walking ? wave * 0.036 : breath * 0.026;
    actor.model.rotation.x = walking ? 0.04 : working ? 0.072 + breath * 0.016 : breath * 0.013;
    actor.face.rotation.x = working ? 0.14 + wave * 0.052 : breath * 0.054;
    actor.face.rotation.y = reduced ? 0 : Math.sin(rhythm * (working ? 1.64 : 0.83)) * (working ? 0.12 : 0.24);
    actor.legs.forEach((leg, i) => (leg.rotation.x = walking ? wave * 0.48 * (i === 0 ? -1 : 1) : breath * 0.03 * (i === 0 ? 1 : -1)));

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
    const x = T.MathUtils.clamp(cx + ox, bounds.left + 0.5, bounds.right - 0.5);
    const z = T.MathUtils.clamp(cz + oz, bounds.back + 0.5, bounds.front - 0.5);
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

  function applyZoneLayout(zones: ZoneLayoutItem[], rebuildNav = true) {
    let changed = false;
    for (const z of zones) {
      const grp = zoneGroups.get(z.id);
      if (grp && (grp.position.x !== z.x || grp.position.z !== z.z)) {
        grp.position.set(z.x, 0, z.z);
        changed = true;
      }
      const b = zoneBlockers.get(z.id);
      if (b && (b.x !== z.x || b.z !== z.z)) {
        b.x = z.x;
        b.z = z.z;
        changed = true;
      }
    }
    if (changed && rebuildNav) rebuildNavGrid();
    if (activeLens === "social") rebuildSocialArcs(latestAnalytics);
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

  function setLayoutEditMode(enabled: boolean, draggingZoneId: ClassroomZoneId | null = null) {
    layoutEditActive = enabled;
    for (const [zid, ringObj] of zoneEditRings) {
      ringObj.mesh.visible = enabled;
      if (enabled) {
        const active = zid === draggingZoneId;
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
    daylight.map = gardenTextures[mood];
    daylight.needsUpdate = true;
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
      warmCenter.intensity = 1.95;
      warmArchive.intensity = 2.15;
      warmArchiveRight.intensity = 2.15;
      warmFelt.intensity = 1.75;
      lampGlow.emissiveIntensity = 1.35;
      coveGlow.emissiveIntensity = 1.45;
      archiveLedGlow.emissiveIntensity = 2.25;
      compassHaloMat.opacity = 0.48;
      sunPatchMat.opacity = 0.0;
    } else if (mood === "morning") {
      if (scene.fog instanceof T.FogExp2) {
        scene.fog.color.set(0xf3f5f4);
        scene.fog.density = 0.011;
      }
      scene.environmentIntensity = 0.44;
      hemi.color.set(0xf6f9fa);
      hemi.groundColor.set(0xc0ae96);
      hemi.intensity = 0.92;
      sun.color.set(0xfff6e4);
      sun.intensity = 2.65;
      sun.position.set(-4.2, 9.2, 13.8);
      bounce.color.set(0xd8eaf6);
      bounce.intensity = 0.42;
      warmCenter.intensity = 0.24;
      warmArchive.intensity = 1.75;
      warmArchiveRight.intensity = 1.75;
      warmFelt.intensity = 0.28;
      lampGlow.emissiveIntensity = 0.62;
      coveGlow.emissiveIntensity = 0.72;
      archiveLedGlow.emissiveIntensity = 1.85;
      compassHaloMat.opacity = 0.22;
      sunPatchMat.opacity = 0.20;
    } else {
      if (scene.fog instanceof T.FogExp2) {
        scene.fog.color.set(0xf5f0e7);
        scene.fog.density = 0.012;
      }
      scene.environmentIntensity = 0.40;
      hemi.color.set(0xfcf7ee);
      hemi.groundColor.set(0xb89f82);
      hemi.intensity = 0.84;
      sun.color.set(0xffecd0);
      sun.intensity = 2.85;
      sun.position.set(4.8, 8.4, 14.2);
      bounce.color.set(0xd9e6f0);
      bounce.intensity = 0.36;
      warmCenter.intensity = 0.34;
      warmArchive.intensity = 1.85;
      warmArchiveRight.intensity = 1.85;
      warmFelt.intensity = 0.36;
      lampGlow.emissiveIntensity = 0.72;
      coveGlow.emissiveIntensity = 0.86;
      archiveLedGlow.emissiveIntensity = 1.85;
      compassHaloMat.opacity = 0.28;
      sunPatchMat.opacity = 0.26;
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

    activity.update(snapshot.activity + snapshot.activityDetail, (ctx, w, h) => {
      ctx.fillStyle = "#1a2623";
      ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = "rgba(136, 178, 152, 0.35)";
      ctx.lineWidth = 3;
      ctx.strokeRect(10, 10, w - 20, h - 20);
      text(ctx, "见芽 OPC · 教室实况", 24, 42, 22, "#9ec9ad");
      text(ctx, snapshot.activity, 24, 92, 30, "#f2f7f0", w - 48);
      text(ctx, snapshot.activityDetail, 24, 134, 21, "#c4dacb", w - 48, 500);
    });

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
    centerDisk.update(`${windowText}|${data?.window_total}`, (ctx, w) => {
      ctx.textAlign = "center";
      text(ctx, windowText, w / 2, 43, 30, "#365445", 215);
      text(ctx, data ? `${data.window_total} 条` : "—", w / 2, 104, 46, "#284536", 215);
    });

    wedges.forEach(({ tile, numeral }, i) => {
      const sector = data?.sectors[i];
      tile.material.color.set(sector?.color ?? "#d5c6ae");
      if (sector) dataTargets.set(tile, { kind: "sector", id: sector.id });
      else dataTargets.set(tile, { kind: "place", id: "coverage" });
      numeral.update(String(sector?.count), (ctx, w) => {
        ctx.textAlign = "center";
        ctx.fillStyle = "rgba(255, 253, 246, 0.94)";
        ctx.beginPath();
        ctx.ellipse(w / 2, 71, 74, 47, 0, 0, Math.PI * 2);
        ctx.fill();
        text(ctx, String(sector?.count ?? "—"), w / 2, 92, 60, "#2c493a", 124);
      });
    });

    archiveInfo.update(String(data?.children_archives?.length), (ctx, w, h) => {
      ctx.fillStyle = "#f9f4ea";
      ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = "rgba(207, 176, 119, 0.82)";
      ctx.lineWidth = 3;
      ctx.strokeRect(5, 5, w - 10, h - 10);
      ctx.textAlign = "center";
      text(ctx, `幼儿成长档案室 · ${data?.children_archives?.length ?? 0} 盒`, w / 2, 55, 25, "#224e3b", w - 32, 700);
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
        ctx.fillStyle = "#faf6ee";
        ctx.fillRect(0, 0, w, h);
        ctx.textAlign = "center";
        text(ctx, record.name, w / 2, 64, 36, "#324c3e", 215);
        text(ctx, record.available ? `${record.count} 条观察` : "授权待确认", w / 2, 115, 27, "#587364", 215);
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
    clearSocialArcs();
    const seen = new Set<T.BufferGeometry>();
    scene.traverse((node) => {
      if (node instanceof T.Mesh && !seen.has(node.geometry)) {
        seen.add(node.geometry);
        node.geometry.dispose();
      }
    });
    for (const extraGeo of [attentionRadarGeo, heatHaloGeo, socialNodeGeo]) {
      if (!seen.has(extraGeo)) extraGeo.dispose();
    }
    materials.forEach((material) => material.dispose());
    gardenFinishes.forEach((material) => material.dispose());
    for (const overlay of zoneHeatMeshes.values()) overlay.mat.dispose();
    for (const ringObj of zoneEditRings.values()) ringObj.mat.dispose();
    for (const material of [
      woodFinish,
      floorFinish,
      walnutFloorFinish,
      corkFinish,
      notebookPaper,
      daylight,
      glass,
      glassGlint,
      lampGlow,
      coveGlow,
      archiveLedGlow,
      amberOrbMat,
      ceilingFinish,
      compassHaloMat,
      sunPatchMat,
      walkRingMat,
      feltShadowMat,
      ghostRingMat,
      attentionRadarMat,
      socialArcMat,
      socialNodeMat,
      roundtableSpeakerMat,
      roundtableTableMat,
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
      walnutTex,
      cork,
      paper,
      heatHaloMap,
      gardenTextures.morning,
      gardenTextures.afternoon,
      gardenTextures.evening,
    ]) {
      texture.dispose();
    }
    for (const surface of surfaces) surface.dispose();
    for (const { tile } of wedges) tile.material.dispose();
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
    dispose,
  };
}
