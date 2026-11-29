import * as T from "three";
import { mountGlbSlot } from "./officeGlbLoader";

export const playgroundYard = { left: -13.0, right: 10.5, front: 7, rear: 15.5 };
export const playgroundDoorView = { x: -3.20, z: 7.72, yaw: Math.PI + 0.08, pitch: -0.05 };

const crawlEye = 0.42;
const childEye = 0.84;
type Point = readonly [x: number, y: number, z: number];
type Stop = { point: Point; label: string; eye: number; pace: number; pitchBias?: number };
export type PlaygroundRouteId = "course" | "tower";

const CRAWL_START_X = 9.15;
const CRAWL_END_X = 4.60;
const PLAY_Z = 12.70;

/** Smooth S-curve floor height along the striped crawl tunnel (y = 0.03 at ground mouth -> y = 1.44 at purple pod). */
function crawlFloorY(x: number): number {
  const u = T.MathUtils.clamp((CRAWL_START_X - x) / (CRAWL_START_X - CRAWL_END_X), 0, 1);
  const s = u * u * (3 - 2 * u);
  return 0.03 + 1.41 * s;
}

/** Graceful trumpet flare at the entrance narrowing smoothly to the arched tunnel body. */
function crawlProfile(x: number): { halfW: number; archH: number } {
  const u = T.MathUtils.clamp((CRAWL_START_X - x) / (CRAWL_START_X - CRAWL_END_X), 0, 1);
  const flare = Math.pow(Math.max(0, 1 - u / 0.28), 1.8);
  return {
    halfW: 0.45 + 0.27 * flare,
    archH: 1.08 + 0.34 * flare,
  };
}

/** Smooth centerline for the sweeping curved wooden staircase (t = 0 top at leaf deck -> t = 1 bottom at grass). */
function stairCenterAt(t: number): { x: number; y: number; z: number; yaw: number } {
  const u = T.MathUtils.clamp(t, 0, 1);
  // Quarter-arc sweep curving forward from (-9.55, 13.60) down to (-12.42, 12.16)
  const angle = u * (Math.PI * 0.48);
  const x = -9.55 - Math.sin(angle) * 2.86;
  const z = 13.60 - (1 - Math.cos(angle)) * 1.48;
  const y = T.MathUtils.lerp(1.42, 0.02, u);
  const dx = -Math.cos(angle) * 2.86;
  const dz = -Math.sin(angle) * 1.48;
  return { x, y, z, yaw: Math.atan2(dx, dz) };
}

/** Smooth S-curve slide chute center height along z (z = 12.08 top -> z = 10.36 ground runout). */
function slideYAt(t: number): number {
  const u = T.MathUtils.clamp(t, 0, 1);
  const s = u * u * (3 - 2 * u);
  return T.MathUtils.lerp(0.64, 0.045, s);
}

const SLIDE_X = -2.02;

const walk = (point: Point, label: string, pitchBias = -0.055): Stop => ({ point, label, eye: childEye, pace: 1.65, pitchBias });
const crawl = (x: number): Stop => ({ point: [x, crawlFloorY(x), PLAY_Z], label: "喇叭口爬筒", eye: crawlEye, pace: 1.15, pitchBias: -0.03 });
const slide = (t: number): Stop => ({
  point: [SLIDE_X, slideYAt(t), T.MathUtils.lerp(12.06, 10.40, t)],
  label: "短滑梯",
  eye: 0.34,
  pace: 2.25,
  pitchBias: -0.34,
});
const upstairs = (t: number): Stop => {
  const p = stairCenterAt(t);
  return { point: [p.x, p.y, p.z], label: "弧形楼梯", eye: childEye, pace: 1.22, pitchBias: -0.32 };
};

const stops: Record<PlaygroundRouteId, Stop[]> = {
  course: [
    walk([9.62, 0.02, PLAY_Z], "喇叭口入口"),
    crawl(9.06), crawl(8.42), crawl(7.72), crawl(7.00), crawl(6.28), crawl(5.58), crawl(4.96), crawl(4.62),
    walk([4.12, 1.44, PLAY_Z], "紫色观景球舱"),
    walk([3.30, 1.44, PLAY_Z], "紫色观景球舱"),
    walk([2.62, 1.44, 12.66], "圆窗平台"),
    walk([2.14, 1.44, 12.60], "圆窗平台"),
    walk([1.62, 1.44, 12.66], "圆窗平台"),
    walk([1.18, 1.44, PLAY_Z], "紫顶连桥"),
    walk([0.36, 1.53, PLAY_Z], "紫顶连桥"),
    walk([-0.50, 1.62, PLAY_Z], "紫顶连桥"),
    walk([-1.24, 1.87, PLAY_Z], "紫顶连桥"),
    walk([-2.04, 2.12, PLAY_Z], "奶白观景球舱"),
    walk([-2.94, 2.12, PLAY_Z], "奶白观景球舱"),
    walk([-3.86, 2.12, PLAY_Z], "奶白观景球舱"),
    walk([-4.18, 2.05, PLAY_Z], "透明护板斜坡", -0.10),
    walk([-5.16, 1.77, PLAY_Z], "透明护板斜坡", -0.10),
    walk([-6.28, 1.43, PLAY_Z], "叶片顶棚平台"),
    walk([-6.76, 1.43, 12.76], "叶片顶棚平台"),
    walk([-7.48, 1.43, 12.92], "叶片顶棚平台"),
    walk([-8.24, 1.43, 13.08], "叶片顶棚平台"),
    walk([-8.96, 1.43, 13.34], "叶片顶棚平台"),
    walk([-9.48, 1.42, 13.58], "叶片顶棚平台", -0.14),
    upstairs(0.14), upstairs(0.30), upstairs(0.46), upstairs(0.62), upstairs(0.78), upstairs(0.92), upstairs(1.0),
    walk([-12.56, 0.02, 12.04], "回到草地"),
  ],
  tower: [
    walk([-2.94, 0.02, 10.56], "攀爬塔入口", 0.06),
    { point: [-2.94, 0.22, 11.24], label: "攀爬板", eye: 0.64, pace: 0.92, pitchBias: 0.08 },
    { point: [-2.94, 0.48, 11.62], label: "攀爬板", eye: 0.64, pace: 0.92, pitchBias: 0.04 },
    walk([-2.94, 0.66, 12.14], "下层攀爬塔", 0.02),
    walk([-2.46, 0.66, 12.22], "下层攀爬塔", -0.10),
    slide(0.05), slide(0.28), slide(0.55), slide(0.84), slide(1.0),
    walk([SLIDE_X, 0.02, 10.12], "回到草地"),
  ],
};

function makeRoute(nodes: Stop[]) {
  const lengths = [0];
  for (let i = 1; i < nodes.length; i++) {
    const [x, y, z] = nodes[i].point;
    const [px, py, pz] = nodes[i - 1].point;
    lengths.push(lengths[i - 1] + Math.hypot(x - px, y - py, z - pz));
  }
  return { nodes, lengths, length: lengths[lengths.length - 1] };
}

export const playgroundRoutes = { course: makeRoute(stops.course), tower: makeRoute(stops.tower) };

export function samplePlaygroundRoute(id: PlaygroundRouteId, distance: number) {
  const { nodes, lengths, length } = playgroundRoutes[id];
  const d = T.MathUtils.clamp(distance, 0, length);
  const index = Math.max(0, lengths.findIndex((next) => next > d) - 1);
  const i = d === length ? nodes.length - 2 : index;
  const from = nodes[i];
  const to = nodes[i + 1];
  const alpha = (d - lengths[i]) / Math.max(0.0001, lengths[i + 1] - lengths[i]);
  const [x, y, z] = from.point;
  const [tx, ty, tz] = to.point;
  const cx = T.MathUtils.lerp(x, tx, alpha);
  const cz = T.MathUtils.lerp(z, tz, alpha);
  const cy = T.MathUtils.lerp(y, ty, alpha);
  // Look smoothly slightly ahead along curved stairs so camera frames the descending wooden steps
  const lookIdx = Math.min(nodes.length - 1, i + (to.label === "弧形楼梯" ? 2 : 1));
  const [lx, ly, lz] = nodes[lookIdx].point;
  const horizontal = Math.hypot(lx - cx, lz - cz);
  const next = alpha < 0.52 ? from : to;
  const pitchBias = T.MathUtils.lerp(from.pitchBias ?? -0.055, to.pitchBias ?? -0.055, alpha);
  return {
    x: cx,
    z: cz,
    floor: cy,
    eye: T.MathUtils.lerp(from.eye, to.eye, alpha),
    yaw: Math.atan2(lx - cx, cz - lz),
    pitch: T.MathUtils.clamp(Math.atan2(ly - cy, Math.max(0.05, horizontal)) * 0.46 + pitchBias, -0.48, 0.30),
    label: next.label,
    pace: next.pace,
  };
}

/** Warm sunlit natural pine/birch plank texture matching the real WenYue playground decks & curved stairs. */
function makeDeckWoodTexture(): T.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#e6daa8";
  ctx.fillRect(0, 0, 512, 512);
  const planks = 10;
  const plankH = 512 / planks;
  for (let i = 0; i < planks; i++) {
    const y0 = i * plankH;
    const tone = i % 3 === 0 ? "#ebdcb0" : i % 3 === 1 ? "#e3d3a2" : "#dfd09f";
    ctx.fillStyle = tone;
    ctx.fillRect(0, y0, 512, plankH - 2);
    // Subtle wood grain lines
    ctx.strokeStyle = "rgba(148, 120, 74, 0.14)";
    ctx.lineWidth = 1.2;
    for (let g = 0; g < 6; g++) {
      const gy = y0 + 6 + ((g * 9 + i * 7) % (plankH - 10));
      ctx.beginPath();
      ctx.moveTo(0, gy);
      ctx.bezierCurveTo(170, gy + ((i + g) % 2 ? 2.5 : -2.5), 340, gy - 1.5, 512, gy);
      ctx.stroke();
    }
    // Soft wood knot accent
    const kx = ((i * 157 + 73) % 440) + 36;
    const ky = y0 + plankH * 0.5;
    ctx.fillStyle = "rgba(136, 108, 66, 0.18)";
    ctx.beginPath();
    ctx.ellipse(kx, ky, 9, 3.2, 0.08, 0, Math.PI * 2);
    ctx.fill();
    // Plank groove seam
    ctx.fillStyle = "rgba(128, 104, 68, 0.30)";
    ctx.fillRect(0, y0 + plankH - 2, 512, 2);
  }
  const tex = new T.CanvasTexture(canvas);
  tex.colorSpace = T.SRGBColorSpace;
  tex.wrapS = tex.wrapT = T.RepeatWrapping;
  tex.repeat.set(1.5, 1.5);
  tex.anisotropy = 4;
  return tex;
}

/** Crisp double-sided perforated metal panel geometry with real circular cutouts & porthole openings. */
function makePerforatedPanelGeometry(
  span: number,
  height: number,
  portholes: { x: number; y: number; r: number }[],
  slopeDy = 0,
): T.ExtrudeGeometry {
  const panel = new T.Shape();
  panel.moveTo(0, 0);
  panel.lineTo(span, slopeDy);
  panel.lineTo(span, slopeDy + height);
  panel.lineTo(0, height);
  panel.closePath();

  const drill = (cx: number, cy: number, r: number) => {
    const hole = new T.Path();
    hole.absarc(cx, cy, r, 0, Math.PI * 2, true);
    panel.holes.push(hole);
  };

  for (const p of portholes) {
    drill(p.x, p.y, p.r);
  }

  const colStep = 0.088;
  const rowStep = 0.088;
  for (let col = 0.068; col < span - 0.055; col += colStep) {
    const baseY = (col / Math.max(0.01, span)) * slopeDy;
    for (let row = 0.09; row < height - 0.07; row += rowStep) {
      const py = baseY + row;
      const clear = portholes.every((p) => Math.hypot(col - p.x, py - p.y) > p.r + 0.044);
      if (clear) drill(col, py, 0.016);
    }
  }
  return new T.ExtrudeGeometry(panel, { depth: 0.022, bevelEnabled: false, curveSegments: 10 });
}

type PodSpec = {
  center: Point;
  radii: Point;
  floorY: number;
};

/** Precision hollow architectural spheroid pod with smooth arched doorways, panoramic bubble window & portholes. */
function buildPodSurfaceGeometry(
  pod: PodSpec,
  select: (p: T.Vector3, unitDir: T.Vector3) => boolean,
): T.BufferGeometry {
  const [cx, cy, cz] = pod.center;
  const [rx, ry, rz] = pod.radii;
  const lonCount = 104;
  const latCount = 68;
  const positions: number[] = [];
  const normals: number[] = [];
  const unitDirs: number[] = [];
  const indices: number[] = [];

  const n = new T.Vector3();
  for (let row = 0; row <= latCount; row++) {
    const phi = (Math.PI * row) / latCount;
    const sinP = Math.sin(phi);
    const cosP = Math.cos(phi);
    for (let col = 0; col <= lonCount; col++) {
      const theta = (2 * Math.PI * col) / lonCount;
      const vx = sinP * Math.cos(theta);
      const vy = cosP;
      const vz = sinP * Math.sin(theta);
      positions.push(cx + rx * vx, cy + ry * vy, cz + rz * vz);
      unitDirs.push(vx, vy, vz);
      n.set(vx / rx, vy / ry, vz / rz).normalize();
      normals.push(n.x, n.y, n.z);
    }
  }

  const pt = new T.Vector3();
  const dir = new T.Vector3();

  const isDoorway = (p: T.Vector3) => {
    const h = p.y - pod.floorY;
    const zOff = (p.z - cz) / 0.44;
    // Open clean portals on BOTH +X and -X sides of the pod
    if (Math.abs(p.x - cx) < rx * 0.42) return false;
    if (h < -0.02 || h > 1.04 || Math.abs(zOff) >= 1) return false;
    return h < 0.66 || zOff * zOff + ((h - 0.66) / 0.38) ** 2 < 1;
  };

  const tryFace = (a: number, b: number, c: number) => {
    pt.set(
      (positions[3 * a] + positions[3 * b] + positions[3 * c]) / 3,
      (positions[3 * a + 1] + positions[3 * b + 1] + positions[3 * c + 1]) / 3,
      (positions[3 * a + 2] + positions[3 * b + 2] + positions[3 * c + 2]) / 3,
    );
    dir.set(
      (unitDirs[3 * a] + unitDirs[3 * b] + unitDirs[3 * c]) / 3,
      (unitDirs[3 * a + 1] + unitDirs[3 * b + 1] + unitDirs[3 * c + 1]) / 3,
      (unitDirs[3 * a + 2] + unitDirs[3 * b + 2] + unitDirs[3 * c + 2]) / 3,
    ).normalize();
    if (!isDoorway(pt) && select(pt, dir)) {
      indices.push(a, b, c);
    }
  };

  const stride = lonCount + 1;
  for (let row = 0; row < latCount; row++) {
    for (let col = 0; col < lonCount; col++) {
      const a = row * stride + col;
      const b = a + stride;
      if (row > 0) tryFace(a, a + 1, b);
      if (row < latCount - 1) tryFace(a + 1, b + 1, b);
    }
  }

  const geo = new T.BufferGeometry();
  geo.setAttribute("position", new T.Float32BufferAttribute(positions, 3));
  geo.setAttribute("normal", new T.Float32BufferAttribute(normals, 3));
  geo.setIndex(indices);
  return geo;
}

/** Build an arched tunnel barrel segment between u0 and u1 along X with exact smooth normals. */
function buildCrawlBandGeometry(
  u0: number,
  u1: number,
  thetaStart: number,
  thetaEnd: number,
  uSegs = 8,
  tSegs = 24,
  radiusOffset = 0,
): T.BufferGeometry {
  const positions: number[] = [];
  const indices: number[] = [];
  for (let i = 0; i <= uSegs; i++) {
    const u = T.MathUtils.lerp(u0, u1, i / uSegs);
    const x = T.MathUtils.lerp(CRAWL_START_X, CRAWL_END_X, u);
    const fy = crawlFloorY(x);
    const { halfW, archH } = crawlProfile(x);
    const w = halfW + radiusOffset;
    const h = archH + radiusOffset;
    for (let j = 0; j <= tSegs; j++) {
      const theta = T.MathUtils.lerp(thetaStart, thetaEnd, j / tSegs);
      // Slight rounded shoulder arch profile matching reference 03_隧道内部 & 09_整体侧视
      const z = PLAY_Z + Math.cos(theta) * w;
      const y = fy + Math.sin(theta) * h;
      positions.push(x, y, z);
    }
  }
  const stride = tSegs + 1;
  for (let i = 0; i < uSegs; i++) {
    for (let j = 0; j < tSegs; j++) {
      const a = i * stride + j;
      const b = a + stride;
      indices.push(a, b, a + 1, a + 1, b, b + 1);
    }
  }
  const geo = new T.BufferGeometry();
  geo.setAttribute("position", new T.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

export function buildPlayground(scene: T.Scene, options: {
  signal: AbortSignal;
  ground: T.Texture;
  timber: T.Material;
  onMounted: () => void;
}) {
  const group = new T.Group();
  group.name = "文樾园区·3号教室户外";
  scene.add(group);

  const ownedMaterials: T.Material[] = [];
  const ownedGeometries: T.BufferGeometry[] = [];
  const ownedTextures: T.Texture[] = [];

  const trackGeo = <G extends T.BufferGeometry>(g: G): G => {
    ownedGeometries.push(g);
    return g;
  };
  const mat = (color: number, extra: T.MeshStandardMaterialParameters = {}) => {
    const m = new T.MeshStandardMaterial({ color, roughness: 0.78, ...extra });
    ownedMaterials.push(m);
    return m;
  };

  const deckTex = makeDeckWoodTexture();
  ownedTextures.push(deckTex);

  // Calibrated WenYue Campus Architectural Material Palette
  const creamSteel = mat(0xf0ead2, { roughness: 0.36, metalness: 0.08 });
  const creamShell = mat(0xf3eed9, { roughness: 0.34, metalness: 0.04, side: T.DoubleSide });
  const plumShell = mat(0x63274e, { roughness: 0.34, metalness: 0.04, side: T.DoubleSide });
  const plumVibrant = mat(0x743091, { roughness: 0.26, metalness: 0.06, side: T.DoubleSide });
  const goldTrim = mat(0xe6b84c, { roughness: 0.32, metalness: 0.14 });
  const fenceYellow = mat(0xe8d878, { roughness: 0.56, metalness: 0.02 });
  const ropeWhite = mat(0xf2eee2, { roughness: 0.80, metalness: 0.01 });
  const ropePurple = mat(0x8244ad, { roughness: 0.74, metalness: 0.02 });
  const woodDeck = mat(0xf3ebce, { map: deckTex, roughness: 0.58, metalness: 0.01 });
  const acrylicClear = mat(0xe4f3f8, {
    opacity: 0.25,
    roughness: 0.08,
    metalness: 0.10,
    transparent: true,
    depthWrite: false,
    side: T.DoubleSide,
  });
  const glassPurple = mat(0x9b63d9, {
    opacity: 0.56,
    roughness: 0.16,
    metalness: 0.08,
    transparent: true,
    side: T.DoubleSide,
  });
  const glassAmber = mat(0xecd05c, {
    opacity: 0.60,
    roughness: 0.16,
    metalness: 0.08,
    transparent: true,
    side: T.DoubleSide,
  });
  const darkGreen = mat(0x5c7e4e, { roughness: 0.86 });
  const lawnMat = mat(0xcfd8ab, { map: options.ground, roughness: 0.94 });
  const moundGrassMat = mat(0x9fb872, { map: options.ground, roughness: 0.92 });
  const silverMetal = mat(0xd8dde2, { roughness: 0.26, metalness: 0.55, side: T.DoubleSide });
  const timberStump = mat(0xe6d6a6, { roughness: 0.70 });
  const seam = mat(0x8a7056, { roughness: 0.88 });
  const wood = options.timber;
  const holdMats = [
    mat(0x7d3aa6, { roughness: 0.52 }),
    mat(0xebc14a, { roughness: 0.52 }),
    mat(0xb896d6, { roughness: 0.52 }),
    mat(0x9552be, { roughness: 0.52 }),
  ];

  const oneBox = trackGeo(new T.BoxGeometry(1, 1, 1));
  const unitCyl = trackGeo(new T.CylinderGeometry(1, 1, 1, 16));
  const footGeo = trackGeo(new T.CylinderGeometry(1, 1.15, 0.032, 16));
  const unitSphere = trackGeo(new T.SphereGeometry(1, 20, 14));

  const addMesh = (geo: T.BufferGeometry, material: T.Material, castShadow = true) => {
    const m = new T.Mesh(geo, material);
    m.castShadow = castShadow;
    m.receiveShadow = true;
    m.raycast = () => {};
    group.add(m);
    return m;
  };

  const addBox = (point: Point, size: Point, material: T.Material, castShadow = true) => {
    const m = addMesh(oneBox, material, castShadow);
    m.position.set(...point);
    m.scale.set(...size);
    return m;
  };

  /** Add a smooth cylindrical strut between two arbitrary 3D endpoints. */
  const addStrut = (
    a: T.Vector3,
    b: T.Vector3,
    radiusTop: number,
    radiusBottom: number,
    material: T.Material,
    castShadow = true,
  ) => {
    const dir = new T.Vector3().subVectors(b, a);
    const len = dir.length();
    if (len < 0.001) return;
    const geo =
      Math.abs(radiusTop - radiusBottom) < 0.0005
        ? unitCyl
        : trackGeo(new T.CylinderGeometry(radiusTop, radiusBottom, 1, 18));
    const m = addMesh(geo, material, castShadow);
    m.position.copy(a).lerp(b, 0.5);
    m.quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), dir.normalize());
    if (geo === unitCyl) {
      m.scale.set(radiusTop, len, radiusTop);
    } else {
      m.scale.set(1, len, 1);
    }
    return m;
  };

  /**
   * STRUCTURAL GROUNDING GUARANTEE:
   * Every support column extends cleanly into y = -0.04 below the lawn with a neat footplate collar at y = 0.014.
   * Zero floating pillars are geometrically possible.
   */
  const addGroundedColumn = (
    topX: number,
    topY: number,
    topZ: number,
    radiusTop = 0.044,
    radiusBottom = radiusTop,
    bottomX = topX,
    bottomZ = topZ,
    material = creamSteel,
  ) => {
    addStrut(
      new T.Vector3(bottomX, -0.04, bottomZ),
      new T.Vector3(topX, topY, topZ),
      radiusTop,
      radiusBottom,
      material,
    );
    const foot = addMesh(footGeo, creamSteel, false);
    foot.position.set(bottomX, 0.012, bottomZ);
    foot.scale.set(radiusBottom * 1.65, 1, radiusBottom * 1.65);
  };

  const addTube = (points: T.Vector3[], radius: number, material: T.Material, closed = false, tubularSegs?: number) => {
    const curve = new T.CatmullRomCurve3(points, closed);
    const segs = tubularSegs ?? Math.max(18, points.length * 4);
    const geo = trackGeo(new T.TubeGeometry(curve, segs, radius, 10, closed));
    return addMesh(geo, material);
  };

  /** Hanging circular white ring swing beneath elevated pods & bridges (authentic detail from reference 09 & 11). */
  const addHangingRingSwing = (x: number, anchorY: number, z: number, ringY = 0.42) => {
    const ringGeo = trackGeo(new T.TorusGeometry(0.145, 0.018, 8, 22));
    const ring = addMesh(ringGeo, creamSteel, false);
    ring.position.set(x, ringY, z);
    ring.rotation.x = Math.PI / 2;
    for (const s of [-1, 1]) {
      addStrut(
        new T.Vector3(x + s * 0.14, ringY, z),
        new T.Vector3(x + s * 0.16, anchorY, z),
        0.008,
        0.008,
        ropeWhite,
        false,
      );
    }
  };

  // =========================================================================
  // 0. COURTYARD LAWN, CURVED WOOD DECK, PLANTER BENCH & PERIMETER FENCE
  // =========================================================================
  const { left, right, front, rear } = playgroundYard;
  addBox([(left + right) / 2, -0.20, (front + rear) / 2], [right - left, 0.40, rear - front], lawnMat, false);

  const deckShape = new T.Shape();
  deckShape.moveTo(left, -front);
  deckShape.lineTo(right, -front);
  deckShape.lineTo(right, -10.97);
  deckShape.bezierCurveTo(7.4, -10.75, 6.4, -9.2, 3.9, -9.3);
  deckShape.bezierCurveTo(1.6, -9.35, 1.6, -10.55, -0.95, -10.23);
  deckShape.bezierCurveTo(-4.1, -9.92, -4.63, -8.92, -7.4, -9.04);
  deckShape.bezierCurveTo(-9.58, -9.14, -10.3, -10.27, left, -10.53);
  deckShape.closePath();
  const deckGeo = trackGeo(new T.ShapeGeometry(deckShape, 26));
  deckGeo.rotateX(-Math.PI / 2);
  const deckPos = deckGeo.getAttribute("position");
  const deckUv = deckGeo.getAttribute("uv");
  for (let i = 0; i < deckPos.count; i++) {
    deckUv.setXY(i, deckPos.getX(i) * 0.19, deckPos.getZ(i) * 0.36);
  }
  const deckMesh = addMesh(deckGeo, wood, false);
  deckMesh.position.y = 0.019;

  // Sculpted thick circular courtyard wooden bench around lush courtyard tree (matches reference 02 & 10)
  const planterX = 0.9;
  const planterZ = 9.25;
  const planterSoil = addMesh(trackGeo(new T.CylinderGeometry(0.70, 0.72, 0.055, 48)), darkGreen, false);
  planterSoil.position.set(planterX, 0.045, planterZ);
  // Crisp stone/cream circular planter curb
  const curbGeo = trackGeo(new T.TorusGeometry(0.71, 0.028, 10, 48));
  curbGeo.rotateX(Math.PI / 2);
  const curbMesh = addMesh(curbGeo, creamSteel, false);
  curbMesh.position.set(planterX, 0.06, planterZ);

  // Solid 5.5cm-thick curved oak bench ring (no paper-thin 2D disc!)
  const benchShape = new T.Shape();
  benchShape.absarc(0, 0, 0.98, 0, Math.PI * 2, false);
  const benchHole = new T.Path();
  benchHole.absarc(0, 0, 0.67, 0, Math.PI * 2, true);
  benchShape.holes.push(benchHole);
  const benchGeo = trackGeo(
    new T.ExtrudeGeometry(benchShape, { depth: 0.056, bevelEnabled: true, bevelThickness: 0.008, bevelSize: 0.008, bevelSegments: 2, curveSegments: 48 }),
  );
  benchGeo.rotateX(-Math.PI / 2);
  const benchTop = addMesh(benchGeo, woodDeck);
  benchTop.position.set(planterX, 0.31, planterZ);
  const benchLegMat = mat(0xc7aa85, { roughness: 0.74 });
  for (let i = 0; i < 12; i++) {
    const a = (i * Math.PI) / 6;
    addBox([planterX + 0.81 * Math.cos(a), 0.165, planterZ + 0.81 * Math.sin(a)], [0.058, 0.30, 0.088], benchLegMat);
  }

  // Lush vibrant courtyard tree (replaces dead grey prop_garden_tree_airier!)
  const treeHolder = new T.Group();
  treeHolder.position.set(planterX, 0.055, planterZ);
  group.add(treeHolder);
  mountGlbSlot("prop_courtyard_tree", treeHolder, {
    targetHeight: 3.75,
    targetWidth: 2.75,
    tintHex: 0xf4f8eb,
    signal: options.signal,
    onMounted: options.onMounted,
  });

  // WenYue Campus perimeter fence: clean cream pickets + warm butter-yellow accent bays on a continuous grounded curb
  addBox([(left + right) / 2, 0.055, rear - 0.10], [right - left, 0.12, 0.11], creamSteel, false);
  for (const x of [left + 0.10, right - 0.09]) {
    addBox([x, 0.055, (front + rear) / 2], [0.11, 0.12, rear - front], creamSteel, false);
    for (let z = 7.3; z < rear - 0.1; z += 0.34) {
      addBox([x, 0.56, z], [0.032, 0.96, 0.036], creamSteel, false);
    }
    for (const y of [0.18, 1.04]) addBox([x, y, (front + rear) / 2], [0.052, 0.046, rear - front], creamSteel, false);
  }
  const rearFenceSpan = right - left;
  const bayW = 2.6;
  const bayCount = Math.ceil(rearFenceSpan / bayW);
  for (let b = 0; b < bayCount; b++) {
    const bx0 = left + 0.12 + b * bayW;
    const bx1 = Math.min(right - 0.12, bx0 + bayW);
    const span = bx1 - bx0;
    if (span < 0.2) continue;
    // Solid butter-yellow accent pillar bay every 3rd section (exact reference 02 & 11 aesthetic!)
    if (b % 3 === 1 && span > 1.2) {
      addBox([bx0 + 0.42, 0.58, rear - 0.10], [0.78, 0.98, 0.055], fenceYellow, false);
      for (let px = bx0 + 0.92; px < bx1 - 0.05; px += 0.16) {
        addBox([px, 0.58, rear - 0.10], [0.026, 0.94, 0.028], creamSteel, false);
      }
    } else {
      for (let px = bx0 + 0.08; px < bx1 - 0.04; px += 0.16) {
        addBox([px, 0.58, rear - 0.10], [0.026, 0.94, 0.028], creamSteel, false);
      }
    }
    addBox([bx0, 0.59, rear - 0.10], [0.068, 1.06, 0.068], creamSteel, false);
  }
  for (const y of [0.16, 1.06]) {
    addBox([(left + right) / 2, y, rear - 0.10], [right - left, 0.046, 0.055], creamSteel, false);
  }

  // Subtle veranda plank joints
  const floorJoints = new T.InstancedMesh(oneBox, seam, 8);
  const dummy = new T.Object3D();
  for (let i = 0; i < 8; i++) {
    dummy.position.set(-5.1 + i * 1.26, 0.021, 7.55 + (i % 4) * 0.35);
    dummy.scale.set(0.009, 0.004, 0.42);
    dummy.updateMatrix();
    floorJoints.setMatrixAt(i, dummy.matrix);
  }
  floorJoints.raycast = () => {};
  group.add(floorJoints);

  // =========================================================================
  // 1. 喇叭口爬筒 (STRIPED PLUM & CREAM FLARED CRAWL TUNNEL + WHITE LATTICE BAYS)
  //    Matches 03_隧道内部_050s, 09_整体侧视_155s, 10_整体俯瞰_165s, 12_平衡踏桩区_175s
  // =========================================================================
  type CrawlBay = { u0: number; u1: number; kind: "plum" | "cream" | "lattice" };
  const crawlBays: CrawlBay[] = [
    { u0: 0.00, u1: 0.15, kind: "plum" },
    { u0: 0.15, u1: 0.29, kind: "cream" },
    { u0: 0.29, u1: 0.41, kind: "plum" },
    { u0: 0.41, u1: 0.54, kind: "lattice" },
    { u0: 0.54, u1: 0.66, kind: "cream" },
    { u0: 0.66, u1: 0.78, kind: "lattice" },
    { u0: 0.78, u1: 0.89, kind: "plum" },
    { u0: 0.89, u1: 1.00, kind: "lattice" },
  ];

  // Helper to build a single smooth arch curve across theta ∈ [0, π] at normalized u
  const archPointsAt = (u: number, steps = 22, rOff = 0) => {
    const x = T.MathUtils.lerp(CRAWL_START_X, CRAWL_END_X, u);
    const fy = crawlFloorY(x);
    const { halfW, archH } = crawlProfile(x);
    return Array.from({ length: steps + 1 }, (_, k) => {
      const th = (Math.PI * k) / steps;
      return new T.Vector3(x, fy + Math.sin(th) * (archH + rOff), PLAY_Z + Math.cos(th) * (halfW + rOff));
    });
  };

  for (const bay of crawlBays) {
    if (bay.kind === "plum" || bay.kind === "cream") {
      const geo = trackGeo(buildCrawlBandGeometry(bay.u0, bay.u1, 0, Math.PI, 8, 28, 0.01));
      addMesh(geo, bay.kind === "plum" ? plumShell : creamShell);
    } else {
      // Open airy white curved lattice window bay: slim solid top crown + crisp white side grid bars!
      const crownGeo = trackGeo(buildCrawlBandGeometry(bay.u0, bay.u1, Math.PI * 0.38, Math.PI * 0.62, 6, 10, 0.01));
      addMesh(crownGeo, creamShell);

      // Curved vertical arch lattice ribs inside the window bay
      const ribCount = 4;
      for (let r = 1; r <= ribCount; r++) {
        const ru = T.MathUtils.lerp(bay.u0, bay.u1, r / (ribCount + 1));
        for (const [tA, tB] of [
          [0.04, Math.PI * 0.39],
          [Math.PI * 0.61, Math.PI - 0.04],
        ] as const) {
          const pts = Array.from({ length: 10 }, (_, k) => {
            const th = T.MathUtils.lerp(tA, tB, k / 9);
            const x = T.MathUtils.lerp(CRAWL_START_X, CRAWL_END_X, ru);
            const fy = crawlFloorY(x);
            const { halfW, archH } = crawlProfile(x);
            return new T.Vector3(x, fy + Math.sin(th) * archH, PLAY_Z + Math.cos(th) * halfW);
          });
          addTube(pts, 0.013, ropeWhite, false, 12);
        }
      }
      // Horizontal lattice rails along both sides
      for (const sideAngle of [0.16, 0.34, 0.54, 0.76, 0.98, Math.PI - 0.98, Math.PI - 0.76, Math.PI - 0.54, Math.PI - 0.34, Math.PI - 0.16]) {
        const pts = Array.from({ length: 6 }, (_, k) => {
          const ru = T.MathUtils.lerp(bay.u0, bay.u1, k / 5);
          const x = T.MathUtils.lerp(CRAWL_START_X, CRAWL_END_X, ru);
          const fy = crawlFloorY(x);
          const { halfW, archH } = crawlProfile(x);
          return new T.Vector3(x, fy + Math.sin(sideAngle) * archH, PLAY_Z + Math.cos(sideAngle) * halfW);
        });
        addTube(pts, 0.012, ropeWhite, false, 10);
      }
    }
    // Crisp cream structural arch rib dividing every bay cleanly inside & out
    addTube(archPointsAt(bay.u0, 22, 0.012), bay.u0 === 0 ? 0.036 : 0.022, creamSteel, false, 28);
  }
  addTube(archPointsAt(1.0, 22, 0.012), 0.026, creamSteel, false, 28);

  // Clean curved cream side floor stringers + taut braided square-grid rope crawl floor (ZERO central poles!)
  const tunnelSamples = Array.from({ length: 24 }, (_, i) => T.MathUtils.lerp(CRAWL_START_X, CRAWL_END_X, i / 23));
  for (const side of [-1, 1]) {
    const railPts = tunnelSamples.map((x) => new T.Vector3(x, crawlFloorY(x) + 0.032, PLAY_Z + side * (crawlProfile(x).halfW - 0.02)));
    addTube(railPts, 0.044, creamSteel, false, 48);
  }
  // 5 longitudinal braided ropes
  for (let lane = -2; lane <= 2; lane++) {
    const ropePts = tunnelSamples.map(
      (x) => new T.Vector3(x, crawlFloorY(x) + 0.016, PLAY_Z + (lane / 2.55) * (crawlProfile(x).halfW - 0.04)),
    );
    addTube(ropePts, 0.013, ropeWhite, false, 44);
  }
  // 34 transverse rope rungs (InstancedMesh)
  const rungCount = 34;
  const rungInst = new T.InstancedMesh(unitCyl, ropeWhite, rungCount);
  rungInst.castShadow = true;
  rungInst.receiveShadow = true;
  rungInst.raycast = () => {};
  const rungObj = new T.Object3D();
  rungObj.rotation.x = Math.PI / 2;
  for (let i = 0; i < rungCount; i++) {
    const x = T.MathUtils.lerp(CRAWL_START_X - 0.08, CRAWL_END_X + 0.06, i / (rungCount - 1));
    rungObj.position.set(x, crawlFloorY(x) + 0.014, PLAY_Z);
    rungObj.scale.set(0.013, (crawlProfile(x).halfW - 0.03) * 2, 0.013);
    rungObj.updateMatrix();
    rungInst.setMatrixAt(i, rungObj.matrix);
  }
  group.add(rungInst);

  // Grounded OUTER support column pairs underneath crawl tunnel (z = PLAY_Z ± 0.44 — NEVER blocking the rope floor!)
  for (const cx of [7.55, 6.25, 5.02]) {
    const fy = crawlFloorY(cx);
    const hw = crawlProfile(cx).halfW - 0.02;
    for (const s of [-1, 1]) {
      addGroundedColumn(cx, fy + 0.02, PLAY_Z + s * hw, 0.038, 0.040, cx, PLAY_Z + s * (hw + 0.04));
    }
    // Cross-tie beam cleanly BELOW the rope floor connecting the two outer columns
    addStrut(
      new T.Vector3(cx, fy - 0.04, PLAY_Z - hw),
      new T.Vector3(cx, fy - 0.04, PLAY_Z + hw),
      0.032,
      0.032,
      creamSteel,
    );
  }

  // =========================================================================
  // 2. 紫色观景球舱 (PLUM VIEWING POD WITH CLEAR DOME, HORNS & GOLD TRIM)
  //    Matches 03_隧道内部_050s, 04_拱形通道_060s, 09_整体侧视_155s, 12_平衡踏桩区_175s
  // =========================================================================
  const purplePod: PodSpec = {
    center: [3.63, 1.98, PLAY_Z],
    radii: [1.02, 0.98, 0.94],
    floorY: 1.44,
  };
  {
    const [px, py, pz] = purplePod.center;
    const [rx, ry, rz] = purplePod.radii;
    // Snap dome band thresholds to EXACT latitude vertices (rows 14 & 33 of latCount=68) -> razor-smooth circle, ZERO sawtooth!
    const domeTopCos = Math.cos((Math.PI * 14) / 68);
    const domeBotCos = Math.cos((Math.PI * 33) / 68);
    const domeTopY = py + ry * domeTopCos;
    const domeBotY = py + ry * domeBotCos;
    const isDomeWindow = (p: T.Vector3) => p.y > domeBotY && p.y < domeTopY;
    const isPorthole = (p: T.Vector3) =>
      p.z < pz - rz * 0.55 && ((p.x - px) / 0.24) ** 2 + ((p.y - (py - 0.29)) / 0.22) ** 2 < 1;

    addMesh(trackGeo(buildPodSurfaceGeometry(purplePod, (p) => !isDomeWindow(p) && !isPorthole(p))), plumShell);
    const domeGlass = addMesh(trackGeo(buildPodSurfaceGeometry(purplePod, isDomeWindow)), acrylicClear, false);
    domeGlass.renderOrder = 2;

    // Warm wood interior floor tucked strictly inside the curved lower plum bowl (zero exterior seam!)
    const floorRTop = Math.sqrt(Math.max(0.1, 1 - ((purplePod.floorY - py) / ry) ** 2)) * 0.95;
    const floorRBot = Math.sqrt(Math.max(0.1, 1 - ((purplePod.floorY - 0.072 - py) / ry) ** 2)) * 0.93;
    const podFloor = addMesh(trackGeo(new T.CylinderGeometry(rx * floorRTop, rx * floorRBot, 0.072, 48)), woodDeck);
    podFloor.position.set(px, purplePod.floorY - 0.038, pz);
    podFloor.scale.set(1, 1, rz / rx);

    // Upper dome cap trim ring (clean CNC finish along exact latitude row 14)
    const capSin = Math.sin((Math.PI * 14) / 68);
    const capRingPts = Array.from({ length: 48 }, (_, i) => {
      const a = (2 * Math.PI * i) / 48;
      return new T.Vector3(px + rx * capSin * Math.cos(a), domeTopY, pz + rz * capSin * Math.sin(a));
    });
    addTube(capRingPts, 0.022, plumShell, true, 48);

    // Gold equatorial belt rings (front & back arcs, stopping cleanly at doorways!)
    const doorAng = Math.asin(0.45 / rz);
    const eqSin = Math.sin((Math.PI * 33) / 68);
    for (const startA of [doorAng, Math.PI + doorAng]) {
      const beltPts = Array.from({ length: 28 }, (_, i) => {
        const a = startA + ((Math.PI - 2 * doorAng) * i) / 27;
        return new T.Vector3(px + rx * eqSin * Math.cos(a), domeBotY, pz + rz * eqSin * Math.sin(a));
      });
      addTube(beltPts, 0.030, goldTrim, false, 30);
    }

    // Gold doorway portal arches on BOTH +X (from crawl tunnel) and -X (to round-window landing)
    for (const sign of [-1, 1]) {
      const portalPt = (h: number, dz: number) => {
        const y = purplePod.floorY + h;
        const r = Math.sqrt(Math.max(0.06, 1 - ((y - py) / ry) ** 2 - (dz / rz) ** 2));
        return new T.Vector3(px + sign * rx * r, y, pz + dz);
      };
      const arch: T.Vector3[] = [portalPt(0, -0.44), portalPt(0.32, -0.44), portalPt(0.66, -0.44)];
      for (let i = 1; i <= 16; i++) {
        const a = (Math.PI * i) / 16;
        arch.push(portalPt(0.66 + 0.38 * Math.sin(a), -0.44 * Math.cos(a)));
      }
      arch.push(portalPt(0.32, 0.44), portalPt(0, 0.44));
      addTube(arch, 0.040, goldTrim, false, 32);
    }

    // Front convex acrylic bubble porthole + gold bezel ring
    const bubble = addMesh(unitSphere, acrylicClear, false);
    bubble.position.set(px, py - 0.29, pz - rz * 0.90);
    bubble.scale.set(0.24, 0.22, 0.13);
    bubble.renderOrder = 2;
    const portRingPts = Array.from({ length: 36 }, (_, i) => {
      const a = (2 * Math.PI * i) / 36;
      const dx = 0.24 * Math.cos(a);
      const dy = 0.22 * Math.sin(a);
      const y = py - 0.29 + dy;
      const zOff = Math.sqrt(Math.max(0.05, 1 - (dx / rx) ** 2 - ((y - py) / ry) ** 2)) * rz;
      return new T.Vector3(px + dx, y, pz - zOff);
    });
    addTube(portRingPts, 0.028, goldTrim, true, 36);

    // Signature pair of playful flared cream antennae horns mounted flush ON outer plum cap (zero interior poke-through!)
    const hornProfile = [
      new T.Vector2(0.00, 0.00),
      new T.Vector2(0.044, 0.00),
      new T.Vector2(0.050, 0.16),
      new T.Vector2(0.072, 0.30),
      new T.Vector2(0.138, 0.42),
      new T.Vector2(0.155, 0.46),
      new T.Vector2(0.020, 0.42),
    ];
    const hornGeo = trackGeo(new T.LatheGeometry(hornProfile, 22));
    for (const side of [-1, 1]) {
      const horn = addMesh(hornGeo, creamShell);
      horn.position.set(px + side * 0.34, py + ry * 0.97, pz);
      horn.rotation.z = -side * 0.50;
    }

    // 4 sleek outward-splayed cream steel legs grounded straight into the lawn (ZERO floating!)
    const legOffsets = [
      [-0.42, -0.38, -0.60, -0.52],
      [0.42, -0.38, 0.60, -0.52],
      [-0.42, 0.38, -0.60, 0.52],
      [0.42, 0.38, 0.60, 0.52],
    ] as const;
    for (const [tx, tz, bx, bz] of legOffsets) {
      addGroundedColumn(px + tx, 1.32, pz + tz, 0.042, 0.048, px + bx, pz + bz);
    }
    addHangingRingSwing(px, 1.06, pz, 0.36);
  }

  // =========================================================================
  // 3. 圆窗穿孔护栏平台 (PERFORATED PORTHOLE LANDING + LEAF CANOPY)
  //    Matches 04_拱形通道_060s, 09_整体侧视_155s, 10_整体俯瞰_165s
  // =========================================================================
  {
    const deckY = 1.44;
    const railH = 0.84;
    const xNodes = [2.66, 2.18, 1.68, 1.22];
    const zCenter = [12.70, 12.56, 12.60, 12.70];
    const halfW = 0.56;

    const frontEdge = xNodes.map((x, i) => new T.Vector3(x, deckY, zCenter[i] - halfW));
    const backEdge = xNodes.map((x, i) => new T.Vector3(x, deckY, zCenter[i] + halfW));

    // Curved wood deck slab with neat thickness
    const outline2d = [...frontEdge, ...[...backEdge].reverse()].map((p) => new T.Vector2(p.x, -p.z));
    const landingGeo = trackGeo(new T.ExtrudeGeometry(new T.Shape(outline2d), { depth: 0.075, bevelEnabled: false }));
    landingGeo.rotateX(-Math.PI / 2);
    const landingMesh = addMesh(landingGeo, woodDeck);
    landingMesh.position.y = deckY - 0.075;

    const glassMats = [glassPurple, glassAmber];
    for (const edge of [frontEdge, backEdge]) {
      // Top cream handrail
      addTube(
        edge.map((p) => new T.Vector3(p.x, p.y + railH, p.z)),
        0.026,
        creamSteel,
        false,
        24,
      );
      // Full-height grounded support posts continuing smoothly from top handrail straight into the grass!
      for (let i = 0; i < edge.length; i++) {
        addGroundedColumn(edge[i].x, deckY + railH, edge[i].z, 0.036, 0.038);
      }
      // 3 perforated guardrail panels with amethyst & sunny-amber circular acrylic windows
      for (let i = 0; i < edge.length - 1; i++) {
        const a = edge[i];
        const b = edge[i + 1];
        const dx = b.x - a.x;
        const dz = b.z - a.z;
        const span = Math.hypot(dx, dz);
        const yaw = -Math.atan2(dz, dx);
        const winR = Math.min(0.16, span * 0.28);
        const panelGeo = trackGeo(makePerforatedPanelGeometry(span, railH - 0.08, [{ x: span * 0.5, y: 0.40, r: winR }]));
        const panelMesh = addMesh(panelGeo, creamShell);
        panelMesh.position.set(a.x, deckY + 0.04, a.z);
        panelMesh.rotation.y = yaw;

        // Translucent colored acrylic disc inside the porthole
        const disc = addMesh(trackGeo(new T.CylinderGeometry(winR, winR, 0.016, 26)), glassMats[(i + (edge === backEdge ? 1 : 0)) % 2], false);
        disc.position.copy(a).lerp(b, 0.5).add(new T.Vector3(0, 0.44, 0));
        disc.rotation.set(Math.PI / 2, yaw, 0, "YXZ");
        disc.renderOrder = 2;
      }
    }

    // Small golden leaf sunshade canopy rising cleanly off the rear center post (matches 09_整体侧视)
    const canopyPost = backEdge[1];
    addStrut(
      new T.Vector3(canopyPost.x, deckY + railH, canopyPost.z),
      new T.Vector3(canopyPost.x, deckY + 1.48, canopyPost.z),
      0.032,
      0.034,
      creamSteel,
    );
    const smallLeaf = new T.Shape();
    smallLeaf.moveTo(-0.42, 0);
    smallLeaf.quadraticCurveTo(-0.08, 0.30, 0.44, 0.02);
    smallLeaf.quadraticCurveTo(0.10, -0.26, -0.42, 0);
    const leafGeo = trackGeo(new T.ExtrudeGeometry(smallLeaf, { depth: 0.022, bevelEnabled: false, curveSegments: 16 }));
    const leafMesh = addMesh(leafGeo, glassAmber, false);
    leafMesh.position.set(canopyPost.x, deckY + 1.50, canopyPost.z - 0.10);
    leafMesh.rotation.set(-Math.PI / 2 + 0.16, 0.08, 0.18);
    const leafRimGeo = trackGeo(
      new T.TubeGeometry(
        new T.CatmullRomCurve3(smallLeaf.getPoints(24).map((p) => new T.Vector3(p.x, p.y, 0.011)), true),
        32,
        0.022,
        8,
        true,
      ),
    );
    const leafRim = addMesh(leafRimGeo, creamSteel);
    leafRim.position.copy(leafMesh.position);
    leafRim.rotation.copy(leafMesh.rotation);
  }

  // =========================================================================
  // 4A. 紫顶拱形连桥 (STRIPED PLUM & CLEAR ARCHED COVERED BRIDGE: x = 1.22 -> -0.52)
  // 4B. 穿孔圆窗斜坡桥 (PERFORATED ASCENDING RAMP INTO IVORY POD: x = -0.52 -> -1.94)
  //     Matches 02_总览_正面, 09_整体侧视, 11_主体结构近景
  // =========================================================================
  {
    const xStart = 1.22;
    const xMid = -0.52;
    const xEnd = -1.94;
    const yStart = 1.44;
    const yMid = 1.62;
    const yEnd = 2.12;
    const halfW = 0.54;

    const addSlopedDeck = (x0: number, y0: number, x1: number, y1: number, width: number) => {
      const len = Math.hypot(x1 - x0, y1 - y0);
      const pitch = Math.atan2(y1 - y0, x1 - x0);
      const deck = addBox([(x0 + x1) / 2, (y0 + y1) / 2 - 0.04, PLAY_Z], [len + 0.08, 0.08, width], woodDeck);
      deck.rotation.z = pitch;
      // Sleek cream fascia stringers on both sides
      for (const s of [-1, 1]) {
        const beam = addBox([(x0 + x1) / 2, (y0 + y1) / 2 - 0.06, PLAY_Z + s * (width / 2 + 0.012)], [len + 0.06, 0.12, 0.04], creamSteel);
        beam.rotation.z = pitch;
      }
    };

    // Part 4A: Covered striped plum + crystal-clear arched bridge
    addSlopedDeck(xStart, yStart, xMid, yMid, halfW * 2);
    const archH = 1.26;
    const buildBridgeRibbon = (u0: number, u1: number, material: T.Material, castShadow = true) => {
      const uSegs = 6;
      const tSegs = 22;
      const pos: number[] = [];
      const idx: number[] = [];
      for (let i = 0; i <= uSegs; i++) {
        const u = T.MathUtils.lerp(u0, u1, i / uSegs);
        const x = T.MathUtils.lerp(xStart, xMid, u);
        const fy = T.MathUtils.lerp(yStart, yMid, u);
        for (let j = 0; j <= tSegs; j++) {
          // Flat vertical lower walls + smooth rounded upper barrel shoulders (exact reference 09 & 11!)
          const f = j / tSegs;
          let zOff: number;
          let yOff: number;
          if (f <= 0.28) {
            const k = f / 0.28;
            zOff = halfW;
            yOff = k * 0.72;
          } else if (f >= 0.72) {
            const k = (1 - f) / 0.28;
            zOff = -halfW;
            yOff = k * 0.72;
          } else {
            const ang = ((f - 0.28) / 0.44) * Math.PI;
            zOff = Math.cos(ang) * halfW;
            yOff = 0.72 + Math.sin(ang) * (archH - 0.72);
          }
          pos.push(x, fy + yOff, PLAY_Z + zOff);
        }
      }
      const stride = tSegs + 1;
      for (let i = 0; i < uSegs; i++) {
        for (let j = 0; j < tSegs; j++) {
          const a = i * stride + j;
          const b = a + stride;
          idx.push(a, b, a + 1, a + 1, b, b + 1);
        }
      }
      const g = trackGeo(new T.BufferGeometry());
      g.setAttribute("position", new T.Float32BufferAttribute(pos, 3));
      g.setIndex(idx);
      g.computeVertexNormals();
      const m = addMesh(g, material, castShadow);
      if (!castShadow) m.renderOrder = 2;
    };

    const bridgeStripes: { u0: number; u1: number; plum: boolean }[] = [
      { u0: 0.00, u1: 0.18, plum: true },
      { u0: 0.18, u1: 0.42, plum: false },
      { u0: 0.42, u1: 0.58, plum: true },
      { u0: 0.58, u1: 0.82, plum: false },
      { u0: 0.82, u1: 1.00, plum: true },
    ];
    for (const st of bridgeStripes) {
      buildBridgeRibbon(st.u0, st.u1, st.plum ? plumShell : acrylicClear, st.plum);
      // Cream structural arch frame rib at each boundary
      const x = T.MathUtils.lerp(xStart, xMid, st.u0);
      const fy = T.MathUtils.lerp(yStart, yMid, st.u0);
      const ribPts = [
        new T.Vector3(x, fy, PLAY_Z + halfW),
        new T.Vector3(x, fy + 0.72, PLAY_Z + halfW),
        ...Array.from({ length: 11 }, (_, k) => {
          const a = (Math.PI * k) / 10;
          return new T.Vector3(x, fy + 0.72 + Math.sin(a) * (archH - 0.72), PLAY_Z + Math.cos(a) * halfW);
        }),
        new T.Vector3(x, fy + 0.72, PLAY_Z - halfW),
        new T.Vector3(x, fy, PLAY_Z - halfW),
      ];
      addTube(ribPts, 0.022, creamSteel, false, 24);
    }
    // End cream arch rib at xMid
    {
      const ribPts = [
        new T.Vector3(xMid, yMid, PLAY_Z + halfW),
        new T.Vector3(xMid, yMid + 0.72, PLAY_Z + halfW),
        ...Array.from({ length: 11 }, (_, k) => {
          const a = (Math.PI * k) / 10;
          return new T.Vector3(xMid, yMid + 0.72 + Math.sin(a) * (archH - 0.72), PLAY_Z + Math.cos(a) * halfW);
        }),
        new T.Vector3(xMid, yMid + 0.72, PLAY_Z - halfW),
        new T.Vector3(xMid, yMid, PLAY_Z - halfW),
      ];
      addTube(ribPts, 0.024, creamSteel, false, 24);
    }

    // Grounded columns under Covered Bridge
    for (const [cx, cy] of [
      [0.35, 1.53],
      [xMid, yMid],
    ] as const) {
      for (const s of [-1, 1]) {
        addGroundedColumn(cx, cy - 0.02, PLAY_Z + s * halfW, 0.038, 0.040);
      }
    }
    addHangingRingSwing(0.35, 1.44, PLAY_Z, 0.40);

    // Part 4B: Perforated ascending ramp into Ivory Pod (xMid = -0.52 -> xEnd = -1.94)
    addSlopedDeck(xMid, yMid, xEnd, yEnd, halfW * 2);
    const rampSpan = Math.abs(xEnd - xMid);
    const rampDy = yEnd - yMid;
    const rampRailH = 0.86;
    for (const s of [-1, 1]) {
      const pz = PLAY_Z + s * halfW;
      // Perforated panel oriented along -X (from xMid to xEnd)
      const panelGeo = trackGeo(
        makePerforatedPanelGeometry(
          rampSpan,
          rampRailH - 0.06,
          [
            { x: rampSpan * 0.34, y: rampDy * 0.34 + 0.42, r: 0.14 },
            { x: rampSpan * 0.72, y: rampDy * 0.72 + 0.44, r: 0.17 },
          ],
          rampDy,
        ),
      );
      const panel = addMesh(panelGeo, creamShell);
      panel.position.set(xMid, yMid + 0.03, pz);
      panel.rotation.y = Math.PI; // Maps local +X -> world -X cleanly!

      // Translucent amethyst circular window in the upper bay (matches 11_主体结构近景!)
      const purpWin = addMesh(trackGeo(new T.CylinderGeometry(0.17, 0.17, 0.018, 26)), glassPurple, false);
      purpWin.position.set(xMid - rampSpan * 0.72, yMid + rampDy * 0.72 + 0.47, pz - 0.01);
      purpWin.rotation.x = Math.PI / 2;
      purpWin.renderOrder = 2;

      const clearWin = addMesh(trackGeo(new T.CylinderGeometry(0.14, 0.14, 0.018, 24)), acrylicClear, false);
      clearWin.position.set(xMid - rampSpan * 0.34, yMid + rampDy * 0.34 + 0.45, pz - 0.01);
      clearWin.rotation.x = Math.PI / 2;
      clearWin.renderOrder = 2;

      // Top sloped cream handrail
      addStrut(
        new T.Vector3(xMid, yMid + rampRailH, pz),
        new T.Vector3(xEnd, yEnd + rampRailH, pz),
        0.026,
        0.026,
        creamSteel,
      );
      // Midpoint grounded column
      addGroundedColumn((xMid + xEnd) / 2, (yMid + yEnd) / 2 - 0.02, pz, 0.038, 0.040);
    }
  }

  // =========================================================================
  // 5. 奶白观景球舱 + 锥形四柱攀爬塔 + 攀爬板 + 爬网 + 紫色短滑梯
  //    Hero Landmark Centerpiece at x = -2.94, z = 12.70 (Matches 02, 05, 10, 11!)
  // =========================================================================
  const towerX = -2.94;
  const ivoryPod: PodSpec = {
    center: [towerX, 2.74, PLAY_Z],
    radii: [1.06, 0.96, 0.94],
    floorY: 2.12,
  };
  {
    const [ix, iy, iz] = ivoryPod.center;
    const [rx, ry, rz] = ivoryPod.radii;

    const sidePortholes = [
      { dx: -0.66, dy: 0.34, r: 0.135, front: true },
      { dx: -0.70, dy: -0.14, r: 0.135, front: true },
      { dx: 0.66, dy: 0.34, r: 0.135, front: true },
      { dx: 0.70, dy: -0.14, r: 0.135, front: true },
      { dx: 0.0, dy: 0.22, r: 0.28, front: false },
    ];

    const isFrontBubble = (p: T.Vector3) =>
      p.z < iz - rz * 0.42 && ((p.x - ix) / 0.54) ** 2 + ((p.y - (iy + 0.02)) / 0.50) ** 2 < 1;

    const isSmallPort = (p: T.Vector3) =>
      sidePortholes.some((h) => {
        const rightSide = h.front ? p.z < iz : p.z > iz;
        return rightSide && Math.hypot(p.x - (ix + h.dx), p.y - (iy + h.dy)) < h.r;
      });

    addMesh(trackGeo(buildPodSurfaceGeometry(ivoryPod, (p) => !isFrontBubble(p) && !isSmallPort(p))), creamShell);
    const bubbleGlass = addMesh(trackGeo(buildPodSurfaceGeometry(ivoryPod, (p) => isFrontBubble(p) || isSmallPort(p))), acrylicClear, false);
    bubbleGlass.renderOrder = 2;

    // Clean interior wood floor tucked strictly inside the curved lower ivory shell + circular soffit plinth
    const floorRTop = Math.sqrt(Math.max(0.1, 1 - ((ivoryPod.floorY - iy) / ry) ** 2)) * 0.95;
    const floorRBot = Math.sqrt(Math.max(0.1, 1 - ((ivoryPod.floorY - 0.075 - iy) / ry) ** 2)) * 0.92;
    const podFloor = addMesh(trackGeo(new T.CylinderGeometry(rx * floorRTop, rx * floorRBot, 0.075, 48)), woodDeck);
    podFloor.position.set(ix, ivoryPod.floorY - 0.04, iz);
    podFloor.scale.set(1, 1, rz / rx);

    const plinth = addMesh(trackGeo(new T.CylinderGeometry(0.86, 0.82, 0.075, 42)), creamShell);
    plinth.position.set(ix, 2.02, iz);

    // Sculpted cream bezel around the panoramic front bubble window
    const bubbleRingPts = Array.from({ length: 48 }, (_, i) => {
      const a = (2 * Math.PI * i) / 48;
      const dx = 0.54 * Math.cos(a);
      const dy = 0.50 * Math.sin(a) + 0.02;
      const pzOff = Math.sqrt(Math.max(0.05, 1 - (dx / rx) ** 2 - (dy / ry) ** 2)) * rz;
      return new T.Vector3(ix + dx, iy + dy, iz - pzOff);
    });
    addTube(bubbleRingPts, 0.034, creamSteel, true, 48);

    // Warm golden-yellow rims around the playful circular side portholes (matches 05_墙面圆窗 & 11_主体结构近景!)
    for (const h of sidePortholes) {
      const pts = Array.from({ length: 28 }, (_, i) => {
        const a = (2 * Math.PI * i) / 28;
        const px = h.dx + h.r * Math.cos(a);
        const py = h.dy + h.r * Math.sin(a);
        const zOff = Math.sqrt(Math.max(0.04, 1 - (px / rx) ** 2 - (py / ry) ** 2)) * rz;
        return new T.Vector3(ix + px, iy + py, iz + (h.front ? -zOff : zOff));
      });
      addTube(pts, 0.022, goldTrim, true, 28);
    }

    // Arched cream doorway frames on +X and -X
    for (const sign of [-1, 1]) {
      const portalPt = (h: number, dz: number) => {
        const y = ivoryPod.floorY + h;
        const r = Math.sqrt(Math.max(0.06, 1 - ((y - iy) / ry) ** 2 - (dz / rz) ** 2));
        return new T.Vector3(ix + sign * rx * r, y, iz + dz);
      };
      const arch: T.Vector3[] = [portalPt(0, -0.44), portalPt(0.32, -0.44), portalPt(0.66, -0.44)];
      for (let i = 1; i <= 16; i++) {
        const a = (Math.PI * i) / 16;
        arch.push(portalPt(0.66 + 0.38 * Math.sin(a), -0.44 * Math.cos(a)));
      }
      arch.push(portalPt(0.32, 0.44), portalPt(0, 0.44));
      addTube(arch, 0.036, creamSteel, false, 32);
    }

    // Iconic cute round cream + warm-yellow mushroom antenna mounted flush ON outer ivory shell
    const antBase = new T.Vector3(ix + 0.50, iy + 0.845, iz - 0.08);
    const antTop = new T.Vector3(ix + 0.68, iy + 1.20, iz - 0.12);
    addStrut(antBase, antTop, 0.055, 0.072, creamShell);
    const knob = addMesh(unitSphere, creamShell);
    knob.position.copy(antTop);
    knob.scale.set(0.24, 0.16, 0.19);
    knob.rotation.z = -0.32;
    const knobAccent = addMesh(unitSphere, goldTrim);
    knobAccent.position.set(antTop.x + 0.03, antTop.y + 0.06, antTop.z - 0.04);
    knobAccent.scale.set(0.18, 0.085, 0.15);
    knobAccent.rotation.z = -0.32;

    // 4 Monumental Outward-Splayed Tapered Cream Structural Columns (100% grounded at y = -0.04!)
    const colAngles = [0.76, 2.38, 3.90, 5.52]; // Symmetrical framing of front climb ramp, side slide & cargo net!
    for (const ang of colAngles) {
      const tx = ix + Math.cos(ang) * 0.66;
      const tz = iz + Math.sin(ang) * 0.64;
      const bx = ix + Math.cos(ang) * 1.14;
      const bz = iz + Math.sin(ang) * 1.10;
      addGroundedColumn(tx, 2.04, tz, 0.082, 0.126, bx, bz, creamShell);
    }

    // Central Vertical Criss-Cross Yellow & Purple Climbing Chimney (y = 0.66 -> 2.02)
    const chimR = 0.24;
    const chimPosts = 6;
    for (let i = 0; i < chimPosts; i++) {
      const a = (2 * Math.PI * i) / chimPosts;
      addStrut(
        new T.Vector3(ix + Math.cos(a) * chimR, 0.66, iz + Math.sin(a) * chimR),
        new T.Vector3(ix + Math.cos(a) * chimR, 2.02, iz + Math.sin(a) * chimR),
        0.014,
        0.014,
        goldTrim,
      );
    }
    const tiers = [
      { y0: 0.68, y1: 1.12, mat: goldTrim },
      { y0: 1.12, y1: 1.56, mat: plumVibrant },
      { y0: 1.56, y1: 2.00, mat: goldTrim },
    ];
    for (const tier of tiers) {
      for (let i = 0; i < chimPosts; i++) {
        const a0 = (2 * Math.PI * i) / chimPosts;
        const a1 = (2 * Math.PI * ((i + 1) % chimPosts)) / chimPosts;
        const p00 = new T.Vector3(ix + Math.cos(a0) * chimR, tier.y0, iz + Math.sin(a0) * chimR);
        const p11 = new T.Vector3(ix + Math.cos(a1) * chimR, tier.y1, iz + Math.sin(a1) * chimR);
        const p10 = new T.Vector3(ix + Math.cos(a1) * chimR, tier.y0, iz + Math.sin(a1) * chimR);
        const p01 = new T.Vector3(ix + Math.cos(a0) * chimR, tier.y1, iz + Math.sin(a0) * chimR);
        addStrut(p00, p11, 0.011, 0.011, tier.mat, false);
        addStrut(p10, p01, 0.011, 0.011, tier.mat, false);
        addStrut(p00, p10, 0.013, 0.013, tier.mat, false);
      }
    }

    // Lower Circular Climbing Tower Deck (y = 0.66, radius = 0.92m)
    const lowerY = 0.66;
    const lowerR = 0.92;
    const lowerDeck = addMesh(trackGeo(new T.CylinderGeometry(lowerR, lowerR, 0.08, 42)), woodDeck);
    lowerDeck.position.set(ix, lowerY - 0.04, iz);
    const lowerRim = addMesh(trackGeo(new T.TorusGeometry(lowerR, 0.036, 10, 42)), creamSteel);
    lowerRim.rotation.x = Math.PI / 2;
    lowerRim.position.set(ix, lowerY - 0.04, iz);

    // Lower deck guardrail ring + 3 golden-yellow arched portals (matching 11_主体结构近景!)
    const railTopY = lowerY + 0.72;
    const lowerTopRing = addMesh(trackGeo(new T.TorusGeometry(lowerR, 0.024, 10, 42)), creamSteel);
    lowerTopRing.rotation.x = Math.PI / 2;
    lowerTopRing.position.set(ix, railTopY, iz);

    // Clean vertical white balusters around the lower deck (leaving openings for climb board, slide & cargo net!)
    const openSectors: [number, number][] = [
      [-Math.PI * 0.66, -Math.PI * 0.34], // Front climbing board (-Z)
      [-Math.PI * 0.24, -Math.PI * 0.06], // Front-left short slide (+X / -Z)
      [Math.PI * 0.86, Math.PI * 1.14], // Right cargo rope net (-X)
    ];
    const inOpenSector = (ang: number) => {
      const a = Math.atan2(Math.sin(ang), Math.cos(ang));
      return openSectors.some(([s0, s1]) => {
        const norm = a < -Math.PI * 0.85 && s1 > Math.PI ? a + 2 * Math.PI : a;
        return norm >= s0 && norm <= s1;
      });
    };
    for (let i = 0; i < 36; i++) {
      const ang = (2 * Math.PI * i) / 36 - Math.PI;
      if (inOpenSector(ang)) continue;
      addStrut(
        new T.Vector3(ix + Math.cos(ang) * lowerR, lowerY, iz + Math.sin(ang) * lowerR),
        new T.Vector3(ix + Math.cos(ang) * lowerR, railTopY, iz + Math.sin(ang) * lowerR),
        0.015,
        0.015,
        creamSteel,
        false,
      );
    }

    // Two decorative golden-yellow archways across the front climbing face (iconic detail of 11_主体结构近景!)
    for (const archAng of [-Math.PI * 0.57, -Math.PI * 0.43]) {
      const halfSpanAng = 0.14;
      const pts: T.Vector3[] = [];
      pts.push(new T.Vector3(ix + Math.cos(archAng - halfSpanAng) * lowerR, lowerY, iz + Math.sin(archAng - halfSpanAng) * lowerR));
      pts.push(new T.Vector3(ix + Math.cos(archAng - halfSpanAng) * lowerR, lowerY + 0.44, iz + Math.sin(archAng - halfSpanAng) * lowerR));
      for (let k = 0; k <= 10; k++) {
        const t = k / 10;
        const a = archAng - halfSpanAng + 2 * halfSpanAng * t;
        const h = 0.44 + Math.sin(t * Math.PI) * 0.24;
        pts.push(new T.Vector3(ix + Math.cos(a) * lowerR, lowerY + h, iz + Math.sin(a) * lowerR));
      }
      pts.push(new T.Vector3(ix + Math.cos(archAng + halfSpanAng) * lowerR, lowerY + 0.44, iz + Math.sin(archAng + halfSpanAng) * lowerR));
      pts.push(new T.Vector3(ix + Math.cos(archAng + halfSpanAng) * lowerR, lowerY, iz + Math.sin(archAng + halfSpanAng) * lowerR));
      addTube(pts, 0.022, goldTrim, false, 18);
    }

    // Front Sloped Wooden Climbing Wall (z = 11.84 down to 10.98, rising cleanly into the lower circular tower deck!)
    const climbTopZ = iz - 0.86;
    const climbBotZ = iz - 1.72;
    const climbTopY = lowerY;
    const climbBotY = -0.02;
    const climbLen = Math.hypot(climbTopZ - climbBotZ, climbTopY - climbBotY);
    const climbTilt = Math.atan2(climbTopY - climbBotY, climbTopZ - climbBotZ);
    const climbBoardShape = new T.Shape();
    climbBoardShape.moveTo(-0.48, 0);
    climbBoardShape.lineTo(0.48, 0);
    climbBoardShape.lineTo(0.39, climbLen);
    climbBoardShape.lineTo(-0.39, climbLen);
    climbBoardShape.closePath();
    const climbGeo = trackGeo(new T.ExtrudeGeometry(climbBoardShape, { depth: 0.068, bevelEnabled: false }));
    const climbBoard = addMesh(climbGeo, woodDeck);
    climbBoard.position.set(ix, climbBotY, climbBotZ);
    // Positive X rotation tilts local +Y UP & BACK (+Z) directly into the lower tower deck!
    climbBoard.rotation.x = Math.PI / 2 - climbTilt;

    // 14 crisp 3D sculpted climbing holds firmly bolted ONTO the wooden climbing ramp face (zero floating!)
    const holdGeo = trackGeo(new T.DodecahedronGeometry(0.048, 0));
    const holds: [number, number][] = [
      [-0.30, 0.16], [0.02, 0.15], [0.30, 0.20],
      [-0.18, 0.34], [0.18, 0.36], [-0.32, 0.48],
      [-0.04, 0.52], [0.26, 0.54], [-0.22, 0.68],
      [0.14, 0.70], [-0.28, 0.82], [0.04, 0.84], [0.24, 0.82], [-0.08, 0.93],
    ];
    const normalY = Math.cos(climbTilt);
    const normalZ = -Math.sin(climbTilt);
    holds.forEach(([hx, ht], idx) => {
      const hold = addMesh(holdGeo, holdMats[idx % holdMats.length], false);
      const hz = T.MathUtils.lerp(climbBotZ, climbTopZ, ht);
      const hy = T.MathUtils.lerp(climbBotY, climbTopY, ht);
      hold.position.set(ix + hx, hy + normalY * 0.022, hz + normalZ * 0.022);
      hold.scale.set(1.12, 0.74, 0.62);
      hold.rotation.set(idx * 0.7, idx * 1.1, idx * 0.4);
    });

    // Right-Side (-X) Sloped White Cargo Rope Climbing Net (cleanly grounded on lawn, zero leg collision!)
    const netTopX = ix - 0.88;
    const netBotX = ix - 1.54;
    const netHalfZ = 0.34;
    for (const s of [-1, 1]) {
      addStrut(
        new T.Vector3(netBotX, -0.02, iz + s * netHalfZ),
        new T.Vector3(netTopX, lowerY, iz + s * netHalfZ),
        0.022,
        0.022,
        creamSteel,
      );
    }
    for (let r = 0; r <= 5; r++) {
      const f = r / 5;
      const rxp = T.MathUtils.lerp(netBotX, netTopX, f);
      const ryp = T.MathUtils.lerp(0.04, lowerY, f);
      addStrut(new T.Vector3(rxp, ryp, iz - netHalfZ), new T.Vector3(rxp, ryp, iz + netHalfZ), 0.011, 0.011, ropeWhite, false);
    }
    for (let c = 1; c <= 4; c++) {
      const f = -netHalfZ + (2 * netHalfZ * c) / 5;
      addStrut(new T.Vector3(netBotX, 0.03, iz + f), new T.Vector3(netTopX, lowerY, iz + f), 0.011, 0.011, ropeWhite, false);
    }

    // Left-Front (+X / -Z) Glossy Purple-and-Cream Short Slide (x = SLIDE_X = -2.02, clean air gap from climbing wall!)
    const slideX = SLIDE_X;
    const slideZ0 = 12.16;
    const slideZ1 = 10.36;
    const slideSteps = 22;
    const profilePts: [number, number][] = [
      [-0.30, 0.24], [-0.26, 0.27], [-0.22, 0.23], [-0.20, 0.03], [-0.14, 0.0],
      [0.14, 0.0], [0.20, 0.03], [0.22, 0.23], [0.26, 0.27], [0.30, 0.24],
      [0.29, -0.04], [0.18, -0.08], [-0.18, -0.08], [-0.29, -0.04],
    ];
    // Build smooth lofted purple outer shell + satin cream inner sliding bed
    const buildSlideLoft = (pts: [number, number][], material: T.Material, yBias = 0) => {
      const pos: number[] = [];
      const idx: number[] = [];
      const pLen = pts.length;
      for (let i = 0; i <= slideSteps; i++) {
        const t = i / slideSteps;
        const z = T.MathUtils.lerp(slideZ0, slideZ1, t);
        const y = slideYAt(t) + yBias;
        // Slight cheek raise near entry for safety
        const cheekBoost = t < 0.25 ? (1 - t / 0.25) * 0.08 : 0;
        for (let j = 0; j < pLen; j++) {
          const [px, py] = pts[j];
          pos.push(slideX + px, y + py + (py > 0.15 ? cheekBoost : 0), z);
        }
      }
      for (let i = 0; i < slideSteps; i++) {
        for (let j = 0; j < pLen - 1; j++) {
          const a = i * pLen + j;
          const b = a + pLen;
          idx.push(a, a + 1, b, a + 1, b + 1, b);
        }
      }
      const g = trackGeo(new T.BufferGeometry());
      g.setAttribute("position", new T.Float32BufferAttribute(pos, 3));
      g.setIndex(idx);
      g.computeVertexNormals();
      addMesh(g, material);
    };

    // Purple outer cheeks & shell + satin cream inner bed (matches 11_主体结构近景!)
    buildSlideLoft(profilePts, plumVibrant, 0);
    buildSlideLoft(
      [[-0.19, 0.04], [-0.13, 0.008], [0.13, 0.008], [0.19, 0.04]],
      creamShell,
      0.004,
    );
    // Clean timber entry bridge linking lower circular deck to slide top (zero gap, zero clipping!)
    addBox([-2.28, lowerY - 0.04, 12.24], [0.62, 0.078, 0.52], woodDeck);
    // Grounded support feet underneath slide mid & runout lip
    for (const s of [-0.20, 0.20]) {
      addGroundedColumn(slideX + s, slideYAt(0.32) - 0.04, T.MathUtils.lerp(slideZ0, slideZ1, 0.32), 0.026, 0.028);
      addGroundedColumn(slideX + s, slideYAt(0.92) - 0.02, T.MathUtils.lerp(slideZ0, slideZ1, 0.92), 0.024, 0.026);
    }
  }

  // =========================================================================
  // 6. 透明护板斜坡 (CRYSTAL-CLEAR GLASS-RAILING RAMP: x = -3.94 -> -6.32)
  //    Matches 05_墙面圆窗与连桥_085s, 11_主体结构近景_170s — 100% GROUNDED!
  // =========================================================================
  {
    const x0 = -3.94;
    const y0 = 2.12;
    const x1 = -6.32;
    const y1 = 1.43;
    const halfW = 0.54;
    const railH = 0.88;
    const len = Math.hypot(x1 - x0, y1 - y0);
    const slope = Math.atan2(y1 - y0, x1 - x0);

    // Smooth wooden ramp deck + cream structural stringers
    const rampDeck = addBox([(x0 + x1) / 2, (y0 + y1) / 2 - 0.042, PLAY_Z], [len + 0.08, 0.084, halfW * 2], woodDeck);
    rampDeck.rotation.z = slope;
    for (const s of [-1, 1]) {
      const pz = PLAY_Z + s * halfW;
      const beam = addBox([(x0 + x1) / 2, (y0 + y1) / 2 - 0.06, pz], [len + 0.08, 0.13, 0.044], creamSteel);
      beam.rotation.z = slope;
      // Top & bottom handrails
      addStrut(new T.Vector3(x0, y0 + railH, pz), new T.Vector3(x1, y1 + railH, pz), 0.026, 0.026, creamSteel);
      addStrut(new T.Vector3(x0, y0 + 0.08, pz), new T.Vector3(x1, y1 + 0.08, pz), 0.018, 0.018, creamSteel);
      // 3 crisp vertical mullions + crystal-clear polycarbonate safety panels
      const bays = 3;
      for (let b = 0; b <= bays; b++) {
        const f = b / bays;
        const bx = T.MathUtils.lerp(x0, x1, f);
        const by = T.MathUtils.lerp(y0, y1, f);
        addStrut(new T.Vector3(bx, by, pz), new T.Vector3(bx, by + railH, pz), 0.022, 0.022, creamSteel);
      }
      // Sloped translucent safety glass panel spanning the ramp railing
      const gShape = new T.Shape();
      gShape.moveTo(0, 0.08);
      gShape.lineTo(Math.abs(x1 - x0), y1 - y0 + 0.08);
      gShape.lineTo(Math.abs(x1 - x0), y1 - y0 + railH - 0.02);
      gShape.lineTo(0, railH - 0.02);
      gShape.closePath();
      const glassPane = addMesh(trackGeo(new T.ShapeGeometry(gShape)), acrylicClear, false);
      glassPane.position.set(x0, y0, pz);
      glassPane.rotation.y = Math.PI;
      glassPane.renderOrder = 2;

      // Grounded structural columns at midpoint and lower end (ZERO floating!)
      addGroundedColumn((x0 + x1) / 2, (y0 + y1) / 2 - 0.04, pz, 0.042, 0.044);
      addGroundedColumn(x1, y1 + railH, pz, 0.042, 0.044);
    }
  }

  // =========================================================================
  // 7. 叶片顶棚网爬平台 (LEAF-CANOPY TIMBER WALKWAY + PURPLE ROPE WEB DECK)
  //    Matches 02_总览_正面, 06_上层平台_095s, 07_平台护栏与坡道_115s, 10_整体俯瞰
  // =========================================================================
  {
    const deckY = 1.43;
    const railH = 0.88;
    const canopyY = 3.12;

    // 7A. Curved timber walkway path along the back/walkable half (seamlessly connects ramp at -6.32 to stairs at -9.55)
    const walkBack: [number, number][] = [
      [-6.32, 13.24], [-7.15, 13.42], [-8.10, 13.62], [-9.02, 13.98], [-9.66, 14.02],
    ];
    const walkFront: [number, number][] = [
      [-6.32, 12.16], [-7.10, 12.36], [-8.00, 12.50], [-8.86, 12.66], [-9.55, 13.10],
    ];
    const deckPoly = [...walkFront, ...[...walkBack].reverse()].map(([x, z]) => new T.Vector2(x, -z));
    const timberDeckGeo = trackGeo(new T.ExtrudeGeometry(new T.Shape(deckPoly), { depth: 0.08, bevelEnabled: false }));
    timberDeckGeo.rotateX(-Math.PI / 2);
    const timberDeck = addMesh(timberDeckGeo, woodDeck);
    timberDeck.position.y = deckY - 0.08;

    // Circular lookout landing at -X end with recessed glass oculus ring (matches 07_平台护栏与坡道!)
    const oculusX = -8.98;
    const oculusZ = 13.34;
    const lookShape = new T.Shape();
    lookShape.absarc(0, 0, 0.90, 0, Math.PI * 2, false);
    const lookHole = new T.Path();
    lookHole.absarc(0.06, 0.08, 0.34, 0, Math.PI * 2, true);
    lookShape.holes.push(lookHole);
    const lookGeo = trackGeo(new T.ExtrudeGeometry(lookShape, { depth: 0.08, bevelEnabled: false, curveSegments: 32 }));
    lookGeo.rotateX(-Math.PI / 2);
    const lookDeck = addMesh(lookGeo, woodDeck);
    lookDeck.position.set(oculusX, deckY - 0.08, oculusZ);
    const oculusGlass = addMesh(trackGeo(new T.CylinderGeometry(0.34, 0.34, 0.016, 28)), glassPurple, false);
    oculusGlass.position.set(oculusX + 0.06, deckY - 0.02, oculusZ - 0.08);
    oculusGlass.renderOrder = 2;
    const oculusRim = addMesh(trackGeo(new T.TorusGeometry(0.34, 0.022, 8, 28)), creamSteel);
    oculusRim.rotation.x = Math.PI / 2;
    oculusRim.position.set(oculusX + 0.06, deckY - 0.01, oculusZ - 0.08);

    // 7B. Front Purple Rope-Web Deck (网爬平台) spanning alongside the timber walkway (matches 02 & 06!)
    const netFrontEdge: [number, number][] = [
      [-6.32, 12.16], [-6.68, 11.68], [-7.58, 11.58], [-8.54, 11.74], [-9.26, 12.48],
    ];
    // Smooth cream structural perimeter frame around the rope web
    addTube(
      netFrontEdge.map(([x, z]) => new T.Vector3(x, deckY - 0.02, z)),
      0.034,
      creamSteel,
      false,
      28,
    );
    // Crisp criss-cross taut purple & white rope grid across the net deck
    for (let xi = 0; xi <= 14; xi++) {
      const f = xi / 14;
      const x = T.MathUtils.lerp(-6.45, -8.98, f);
      const zFront = 11.66 + Math.pow(f - 0.45, 2) * 1.15;
      const zBack = T.MathUtils.lerp(12.22, 12.76, f);
      addStrut(new T.Vector3(x, deckY - 0.02, zFront), new T.Vector3(x, deckY - 0.02, zBack), 0.011, 0.011, xi % 2 ? ropeWhite : ropePurple, false);
    }
    for (let zi = 0; zi <= 6; zi++) {
      const f = zi / 6;
      const z = T.MathUtils.lerp(11.72, 12.48, f);
      const xL = T.MathUtils.lerp(-6.68, -6.36, f);
      const xR = T.MathUtils.lerp(-8.62, -9.05, f);
      addStrut(new T.Vector3(xL, deckY - 0.02, z), new T.Vector3(xR, deckY - 0.02, z), 0.011, 0.011, zi % 2 ? ropePurple : ropeWhite, false);
    }
    // Playful translucent violet woven trampoline rings on the net deck (matches 06_上层平台!)
    for (const [rx, rz, rad] of [
      [-7.18, 12.04, 0.30],
      [-7.84, 11.98, 0.34],
      [-8.44, 12.20, 0.28],
    ] as const) {
      const disc = addMesh(trackGeo(new T.CylinderGeometry(rad, rad, 0.014, 24)), glassPurple, false);
      disc.position.set(rx, deckY - 0.015, rz);
      disc.renderOrder = 2;
      const rim = addMesh(trackGeo(new T.TorusGeometry(rad, 0.016, 8, 24)), ropePurple, false);
      rim.rotation.x = Math.PI / 2;
      rim.position.set(rx, deckY - 0.012, rz);
    }

    // Vertical grounded purple-and-white rope climbing cylinder underneath the net deck (replaces dangling blob! matches 02 & 10!)
    const climbTubeX = -7.68;
    const climbTubeZ = 12.04;
    const tubeR = 0.28;
    const groundRing = addMesh(trackGeo(new T.TorusGeometry(tubeR, 0.028, 10, 26)), creamSteel);
    groundRing.rotation.x = Math.PI / 2;
    groundRing.position.set(climbTubeX, 0.02, climbTubeZ);
    for (let h = 0.16; h <= 1.32; h += 0.19) {
      const ring = addMesh(trackGeo(new T.TorusGeometry(tubeR, 0.015, 8, 24)), Math.round(h * 5) % 2 ? ropePurple : ropeWhite, false);
      ring.rotation.x = Math.PI / 2;
      ring.position.set(climbTubeX, h, climbTubeZ);
    }
    for (let s = 0; s < 10; s++) {
      const a = (2 * Math.PI * s) / 10;
      addStrut(
        new T.Vector3(climbTubeX + Math.cos(a) * tubeR, 0.02, climbTubeZ + Math.sin(a) * tubeR),
        new T.Vector3(climbTubeX + Math.cos(a) * (tubeR + 0.08), deckY - 0.02, climbTubeZ + Math.sin(a) * (tubeR + 0.08)),
        0.011,
        0.011,
        s % 2 ? ropeWhite : ropePurple,
        false,
      );
    }

    // 7C. Airy Slender Vertical Cream Picket Railings along BOTH front & back perimeters (matches 06 & 07!)
    const addPicketRun = (pts: [number, number][]) => {
      const vecs = pts.map(([x, z]) => new T.Vector3(x, deckY, z));
      addTube(vecs.map((v) => new T.Vector3(v.x, deckY + railH, v.z)), 0.024, creamSteel, false, 36);
      addTube(vecs.map((v) => new T.Vector3(v.x, deckY + 0.06, v.z)), 0.018, creamSteel, false, 36);
      const curve = new T.CatmullRomCurve3(vecs);
      const totalLen = curve.getLength();
      const count = Math.max(8, Math.floor(totalLen / 0.12));
      const inst = new T.InstancedMesh(unitCyl, creamSteel, count);
      inst.castShadow = true;
      inst.receiveShadow = true;
      inst.raycast = () => {};
      const o = new T.Object3D();
      for (let i = 0; i < count; i++) {
        const p = curve.getPoint((i + 0.5) / count);
        o.position.set(p.x, deckY + railH * 0.5, p.z);
        o.scale.set(0.012, railH - 0.04, 0.012);
        o.updateMatrix();
        inst.setMatrixAt(i, o.matrix);
      }
      group.add(inst);
    };
    addPicketRun(walkBack);
    addPicketRun(netFrontEdge);

    // Decorative front plum maze panel accent on the net deck railing (authentic detail from 02_总览_正面!)
    const badgePanel = addBox([-7.60, deckY + 0.48, 11.58], [0.52, 0.58, 0.036], plumShell);
    badgePanel.rotation.y = 0.05;
    addBox([-7.60, deckY + 0.48, 11.555], [0.44, 0.50, 0.014], creamShell, false);
    addBox([-7.60, deckY + 0.48, 11.545], [0.36, 0.42, 0.014], plumShell, false);

    // 7D. Full-Height Grounded Support Columns + 4 Canopy Columns supporting the Sculptural Multi-Petal Leaf Canopy!
    const canopyCols: [number, number][] = [
      [-6.86, 11.80],
      [-8.48, 11.86],
      [-7.08, 13.38],
      [-8.76, 13.78],
    ];
    for (const [cx, cz] of canopyCols) {
      addGroundedColumn(cx, canopyY, cz, 0.042, 0.046);
    }
    const deckOnlyCols: [number, number][] = [
      [-7.68, 11.58],
      [-9.26, 12.48],
      [-8.06, 13.60],
      [-9.56, 13.98],
    ];
    for (const [cx, cz] of deckOnlyCols) {
      addGroundedColumn(cx, deckY + railH, cz, 0.038, 0.042);
    }

    // Sculptural 3-petal staggered-tier translucent lavender + yellow canopy (zero coplanar Z-fighting! matches 06_上层平台_095s!)
    const petals: { x: number; z: number; dy: number; rx: number; rz: number; rot: number; mat: T.Material }[] = [
      { x: -7.14, z: 12.54, dy: -0.04, rx: 0.96, rz: 0.88, rot: 0.18, mat: glassPurple },
      { x: -7.94, z: 12.74, dy: 0.02, rx: 1.08, rz: 0.96, rot: -0.12, mat: glassAmber },
      { x: -8.62, z: 13.02, dy: 0.08, rx: 0.88, rz: 0.82, rot: 0.25, mat: glassPurple },
    ];
    for (const p of petals) {
      const py = canopyY + p.dy;
      const ovalPts = Array.from({ length: 36 }, (_, i) => {
        const a = (2 * Math.PI * i) / 36;
        const lx = Math.cos(a) * p.rx;
        const lz = Math.sin(a) * p.rz;
        const c = Math.cos(p.rot);
        const s = Math.sin(p.rot);
        return new T.Vector3(p.x + lx * c - lz * s, py, p.z + lx * s + lz * c);
      });
      addTube(ovalPts, 0.042, creamShell, true, 40);
      const disc = addMesh(trackGeo(new T.CylinderGeometry(1, 1, 0.016, 32)), p.mat, false);
      disc.position.set(p.x, py, p.z);
      disc.scale.set(p.rx * 0.96, 1, p.rz * 0.96);
      disc.rotation.y = p.rot;
      disc.renderOrder = 2;
    }
  }

  // =========================================================================
  // 8. 弧形楼梯 (GRACEFUL SWEEPING CURVED TIMBER STAIRCASE: x = -9.55 -> -12.42)
  //    Matches 08_弧形楼梯_120s — Smooth treads, curved picket rails, grounded columns!
  // =========================================================================
  {
    const steps = 11;
    const stairHalfW = 0.50;
    const stairRailH = 0.86;
    const innerEdgePts: T.Vector3[] = [];
    const outerEdgePts: T.Vector3[] = [];

    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const c = stairCenterAt(t);
      // Perpendicular vector to stair direction
      const nx = Math.cos(c.yaw);
      const nz = -Math.sin(c.yaw);
      innerEdgePts.push(new T.Vector3(c.x + nx * stairHalfW, c.y, c.z + nz * stairHalfW));
      outerEdgePts.push(new T.Vector3(c.x - nx * stairHalfW, c.y, c.z - nz * stairHalfW));

      if (i < steps) {
        const cMid = stairCenterAt((i + 0.5) / steps);
        const tread = addBox([cMid.x, cMid.y - 0.032, cMid.z], [stairHalfW * 2.02, 0.058, 0.34], woodDeck);
        tread.rotation.y = cMid.yaw;
      }
    }

    // Continuous curved cream stringers & top handrails along BOTH sides of the stairs
    for (const edge of [innerEdgePts, outerEdgePts]) {
      addTube(edge.map((p) => new T.Vector3(p.x, p.y - 0.04, p.z)), 0.034, creamSteel, false, 36);
      addTube(edge.map((p) => new T.Vector3(p.x, p.y + stairRailH, p.z)), 0.025, creamSteel, false, 36);
      // Crisp slender vertical balusters following the smooth curved ascent (matches 08_弧形楼梯!)
      const curve = new T.CatmullRomCurve3(edge);
      const picketCount = 26;
      const inst = new T.InstancedMesh(unitCyl, creamSteel, picketCount);
      inst.castShadow = true;
      inst.receiveShadow = true;
      inst.raycast = () => {};
      const o = new T.Object3D();
      for (let k = 0; k < picketCount; k++) {
        const p = curve.getPoint((k + 0.5) / picketCount);
        o.position.set(p.x, p.y + stairRailH * 0.5, p.z);
        o.scale.set(0.012, stairRailH, 0.012);
        o.updateMatrix();
        inst.setMatrixAt(k, o.matrix);
      }
      group.add(inst);
    }

    // Grounded structural columns supporting the curved stair outer & inner arcs
    for (const idx of [3, 6, 9]) {
      const oPt = outerEdgePts[idx];
      const iPt = innerEdgePts[idx];
      addGroundedColumn(oPt.x, oPt.y - 0.02, oPt.z, 0.036, 0.038);
      if (idx === 3 || idx === 6) addGroundedColumn(iPt.x, iPt.y - 0.02, iPt.z, 0.034, 0.036);
    }
    // End newel posts cleanly grounded at bottom of stairs
    for (const endPt of [innerEdgePts[steps], outerEdgePts[steps]]) {
      addGroundedColumn(endPt.x, endPt.y + stairRailH, endPt.z, 0.028, 0.032);
    }
  }

  // =========================================================================
  // 9. 平衡踏桩区 (GREEN TURF MOUND WITH WOOD STUMPS, TUNNEL & WHITE PIPE RAILS)
  //    Matches 09_整体侧视_155s & 12_平衡踏桩区_175s — Smoothly seated into lawn!
  // =========================================================================
  {
    const mx = 6.65;
    const mz = 10.95;
    const mRx = 1.46;
    const mRz = 1.22;
    const mH = 0.64;

    const moundHeightAt = (lx: number, lz: number) => {
      const r = Math.hypot(lx / mRx, lz / mRz);
      if (r >= 1) return -0.02;
      const c = Math.cos(r * Math.PI * 0.5);
      return -0.02 + (mH + 0.02) * c * c;
    };

    const mGeo = trackGeo(new T.PlaneGeometry(mRx * 2.1, mRz * 2.1, 34, 30));
    mGeo.rotateX(-Math.PI / 2);
    const mPos = mGeo.attributes.position;
    const mUv = mGeo.attributes.uv;
    for (let i = 0; i < mPos.count; i++) {
      const lx = mPos.getX(i);
      const lz = mPos.getZ(i);
      mPos.setY(i, moundHeightAt(lx, lz));
      mUv.setXY(i, lx * 0.6, lz * 0.6);
    }
    mGeo.computeVertexNormals();
    const moundMesh = addMesh(mGeo, moundGrassMat, false);
    moundMesh.position.set(mx, 0, mz);

    // 6 crisp pale-timber cylindrical stepping stumps firmly embedded into the green turf mound
    const stumps: [number, number, number][] = [
      [-0.56, -0.34, 0.34],
      [-0.08, -0.44, 0.38],
      [0.36, -0.22, 0.44],
      [-0.36, 0.14, 0.48],
      [0.08, 0.08, 0.52],
      [0.44, 0.28, 0.42],
    ];
    for (const [sx, sz, sh] of stumps) {
      const groundH = moundHeightAt(sx, sz);
      const stumpH = sh + 0.24;
      const stump = addMesh(trackGeo(new T.CylinderGeometry(0.115, 0.122, stumpH, 18)), timberStump);
      stump.position.set(mx + sx, groundH + sh * 0.38 - 0.10, mz + sz);
    }

    // Recessed silver-lined peek-a-boo crawl tunnel hole in the side of the green mound (matches 12_平衡踏桩区!)
    const tunnelMouth = addMesh(trackGeo(new T.CylinderGeometry(0.24, 0.24, 0.65, 22, 1, true)), silverMetal, false);
    tunnelMouth.position.set(mx + 0.64, 0.20, mz + 0.28);
    tunnelMouth.rotation.set(0.32, -0.48, Math.PI / 2);
    const tunnelRim = addMesh(trackGeo(new T.TorusGeometry(0.24, 0.022, 10, 24)), creamSteel, false);
    tunnelRim.position.set(mx + 0.88, 0.14, mz + 0.40);
    tunnelRim.rotation.set(0.25, 1.05, 0);

    // 2 sleek bent white steel arch handrails rising smoothly out of the mound (matches 12_平衡踏桩区!)
    addTube(
      [
        new T.Vector3(mx - 0.96, -0.02, mz - 0.48),
        new T.Vector3(mx - 0.72, 0.42, mz - 0.22),
        new T.Vector3(mx - 0.30, 0.76, mz + 0.05),
        new T.Vector3(mx - 0.05, 0.52, mz + 0.38),
      ],
      0.019,
      creamSteel,
      false,
      20,
    );
    addTube(
      [
        new T.Vector3(mx + 0.22, 0.42, mz + 0.66),
        new T.Vector3(mx + 0.52, 0.66, mz + 0.48),
        new T.Vector3(mx + 0.88, 0.42, mz + 0.12),
        new T.Vector3(mx + 1.12, -0.02, mz - 0.18),
      ],
      0.019,
      creamSteel,
      false,
      20,
    );
  }

  // Bake shadows immediately once the architectural playground is mounted
  options.onMounted();

  return {
    loadModels() {
      // All playground architecture is instantly built with crisp precision geometry!
      options.onMounted();
    },
    isReady: () => true,
    dispose() {
      for (const g of ownedGeometries) g.dispose();
      for (const m of ownedMaterials) m.dispose();
      for (const t of ownedTextures) t.dispose();
    },
  };
}
