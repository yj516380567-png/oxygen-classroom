import * as T from "three";
import { mountGlbSlot } from "./officeGlbLoader";

export type OrienteeringStopId =
  | "indoor_gate"
  | "green_mound"
  | "purple_pod"
  | "purple_slide"
  | "ivory_window"
  | "leaf_canopy";

export type OrienteeringMechanic =
  | "punch_start"
  | "crouch_reveal"
  | "look_up_sky"
  | "slide_experiment"
  | "gaze_classroom"
  | "colored_light";

export type OrienteeringStopSpec = {
  id: OrienteeringStopId;
  order: number;
  code: string;
  title: string;
  zoneLabel: string;
  elevationM: number;
  elevationLabel: string;
  mechanic: OrienteeringMechanic;
  sensoryKind: string;
  clue: string;
  actionLabel: string;
  secondaryActionLabel?: string;
  schemaTag: string;
  bookRef: string;
  insightTitle: string;
  insightBody: string;
  homePrompt: string;
  missionSummary: string;
  /** World point of the physical punch station / checkpoint marker */
  beaconPos: readonly [number, number, number];
  /** Optional standing control flag position near this waypoint */
  flagPos?: readonly [number, number, number];
  flagYaw?: number;
  punchYaw?: number;
  /** Whether punch station sits directly atop the flag's top tray (height ~0.78m) */
  punchOnFlag?: boolean;
  /** Ideal vantage camera pose for guided arrival */
  cameraPos: readonly [number, number, number]; // [x, floorY, z]
  childEye: number;
  adultEye: number;
  cameraYaw: number;
  cameraPitch: number;
  /** Optional target yaw/pitch for interactive look triggers */
  targetYaw?: number;
  targetPitch?: number;
};

export const ORIENTEERING_STOPS: readonly OrienteeringStopSpec[] = [
  {
    id: "indoor_gate",
    order: 1,
    code: "01",
    title: "教室出发站 · 玻璃门旁",
    zoneLabel: "室内起点",
    elevationM: 0.0,
    elevationLabel: "±0.00m",
    mechanic: "punch_start",
    sensoryKind: "启程打卡",
    clue: "先在教室玻璃门旁的点标旗前，用你的「电子指卡」完成第一次轻触打卡，再走进阳光庭院！",
    actionLabel: "用电子指卡打卡出发",
    schemaTag: "室内外自主过渡",
    bookRef: "《0—3岁回应式课程》第13章 · 表13.1 回应式常规",
    insightTitle: "给过渡一个小小的仪式感",
    insightBody:
      "对低龄幼儿而言，从安静的室内走向开阔户外需要清晰预告。一个看得见的橙白点标旗和“滴”一声的指卡轻触，能把催促变成孩子主动发起的小探险。",
    homePrompt: "“明天去幼儿园，进教室门往落地窗那边看，你猜老师是不是也在那里摆了小秘密？”",
    missionSummary: "在教室玻璃门旁打卡启程，推门迎接户外阳光",
    beaconPos: [-2.12, 0.0, 5.88],
    flagPos: [-2.12, 0.0, 5.88],
    flagYaw: 0.35,
    punchYaw: -2.25,
    punchOnFlag: true,
    cameraPos: [-3.22, 0.0, 4.72],
    childEye: 0.88,
    adultEye: 1.56,
    cameraYaw: Math.PI - 0.56,
    cameraPitch: -0.10,
  },
  {
    id: "green_mound",
    order: 2,
    code: "02",
    title: "绿坡银洞 · 藏在低处的秘密",
    zoneLabel: "平衡踏桩区",
    elevationM: 0.0,
    elevationLabel: "±0.00m",
    mechanic: "crouch_reveal",
    sensoryKind: "视角解密",
    clue: "绕到紫白大喇叭口旁边——站着看不清洞里的信号，蹲到「84cm 孩子视角」就能点亮银色小洞里的隐藏点标！",
    actionLabel: "用电子指卡打卡",
    secondaryActionLabel: "蹲到 84cm 孩子视角",
    schemaTag: "围合图式 · Enclosing",
    bookRef: "《0—3岁回应式课程》第3章图式建构 · 第8章空间的使用",
    insightTitle: "蹲下来，才会看见孩子的秘密世界",
    insightBody:
      "成人站在 170cm 俯视只觉得是个普通草坡；蹲到 84cm 才发现银色小洞正好能藏进整个身体。孩子迷恋钻纸箱、桌底和洞口，正是在探索“里面与外面”的安全空间边界。",
    homePrompt: "“我今天蹲下来钻看了你们户外绿坡下的银色小洞，里面亮亮的！你在绿坡上敢一口气踩完 6 根小木桩吗？”",
    missionSummary: "蹲下来找找绿坡下的银色小洞，数一数有几根原木踏桩",
    beaconPos: [7.52, 0.02, 11.42],
    flagPos: [8.38, 0.0, 10.62],
    flagYaw: -0.6,
    punchYaw: 0.95,
    punchOnFlag: false,
    cameraPos: [8.32, 0.0, 12.16],
    childEye: 0.68,
    adultEye: 1.62,
    cameraYaw: 0.72,
    cameraPitch: -0.26,
  },
  {
    id: "purple_pod",
    order: 3,
    code: "03",
    title: "紫色球舱 · 抬头找一片透明天空",
    zoneLabel: "爬筒与紫舱",
    elevationM: 1.44,
    elevationLabel: "+1.44m",
    mechanic: "look_up_sky",
    sensoryKind: "仰望光影",
    clue: "压低身体穿过紫白条纹大爬筒，来到两只小触角下方的紫色球舱——试着抬头透过透明穹顶看看天空！",
    actionLabel: "抬头看穹顶并打卡",
    schemaTag: "包裹图式 · Enveloping",
    bookRef: "《0—3岁回应式课程》第3章图式同化 · 第8章客体永久性",
    insightTitle: "钻进封闭小屋，是在给自己充电",
    insightBody:
      "四肢交替爬过 S 形爬筒能促进左右脑跨中线协整；而钻进半封闭的紫色球舱抬头看天，是幼儿典型的「包裹与围合探索」——在安全壳里短暂独处后再回到同伴身边。",
    homePrompt: "“钻过那个紫白条纹大爬筒的时候，抬头看紫色小屋顶的透明窗户，今天有没有看到云朵或树叶晃呀晃？”",
    missionSummary: "钻过紫白条纹爬筒，在紫色球舱里抬头看看透明天空",
    beaconPos: [3.63, 1.44, 13.28],
    flagPos: [9.52, 0.0, 11.78],
    flagYaw: 0.4,
    punchYaw: 0.0,
    punchOnFlag: false,
    cameraPos: [3.63, 1.44, 12.66],
    childEye: 0.78,
    adultEye: 1.06,
    cameraYaw: 0.0,
    cameraPitch: 0.05,
    targetPitch: 0.28,
  },
  {
    id: "purple_slide",
    order: 4,
    code: "04",
    title: "紫色短滑梯 · 重力与勇敢 3 秒钟",
    zoneLabel: "攀爬塔与滑梯",
    elevationM: 0.66,
    elevationLabel: "+0.66m",
    mechanic: "slide_experiment",
    sensoryKind: "物理轨迹 × 俯冲",
    clue: "来到滑梯口别急着冲——先投一颗原木小球看看重力轨迹，再深呼吸 3 秒，松手体验孩子视角的加速俯冲！",
    actionLabel: "深呼吸 · 松手滑下去！",
    secondaryActionLabel: "投一颗原木小球看轨迹",
    schemaTag: "轨迹图式 · Trajectory",
    bookRef: "《0—3岁回应式课程》第8章运动对象与因果关系",
    insightTitle: "你眼里的 66cm，在 TA 眼里像小山坡",
    insightBody:
      "很多孩子在滑梯上不急着自己滑，而是反复把小车或积木顺着滑道推下去——这叫「轨迹图式」，TA 正在用身体做人生第一场重力与加速度实验；而滑梯口的那 3 秒停顿，是勇敢的起点。",
    homePrompt: "“我今天在手机里站到你们紫色滑梯顶上，觉得好高呀！你每次松手滑下去之前，会先摸一摸旁边的紫色护栏吗？”",
    missionSummary: "在滑梯顶深呼吸 3 秒勇敢滑下，或者试着滚一颗小球看轨迹",
    beaconPos: [-2.42, 0.66, 12.16],
    flagPos: [-1.18, 0.0, 10.68],
    flagYaw: -0.35,
    punchYaw: -0.25,
    punchOnFlag: false,
    cameraPos: [-2.02, 0.66, 12.12],
    childEye: 0.56,
    adultEye: 1.32,
    cameraYaw: 0.0,
    cameraPitch: -0.34,
  },
  {
    id: "ivory_window",
    order: 5,
    code: "05",
    title: "奶白全景泡窗 · 回头找熟悉的大树",
    zoneLabel: "最高观景舱",
    elevationM: 2.12,
    elevationLabel: "+2.12m",
    mechanic: "gaze_classroom",
    sensoryKind: "视线回望",
    clue: "登上整座滑梯最高的奶白圆舱（2.12m），像孩子第一次爬这么高一样——转动视角透过大泡窗，回头找到教室露台前的大树！",
    actionLabel: "望向教室大树并打卡",
    schemaTag: "安全基地 · 依恋与自主",
    bookRef: "《0—3岁回应式课程》第1章 · 图1.2 以关系为基础的模式",
    insightTitle: "最高处的那一次回头，是在确认“你还在看我”",
    insightBody:
      "2–3 岁孩子爬到高处时常会突然停下朝老师挥手或张望——这在发展心理学里叫「情绪加油（Social Referencing）」。确认熟悉的大人在场微笑，孩子才敢把探索边界再向外推一步。",
    homePrompt: "“我今天爬到最高那个带蘑菇天线的奶白球舱里，透过大圆窗正好能看到教室门口那棵大树！你爬上去的时候都看到了什么？”",
    missionSummary: "爬上最高的奶白圆窗，回头找一找教室玻璃门前的大树",
    beaconPos: [-2.94, 2.12, 13.26],
    punchYaw: 0.0,
    punchOnFlag: false,
    cameraPos: [-2.94, 2.12, 12.68],
    childEye: 0.72,
    adultEye: 0.94,
    cameraYaw: 1.15,
    cameraPitch: -0.08,
    targetYaw: -0.32,
  },
  {
    id: "leaf_canopy",
    order: 6,
    code: "06",
    title: "叶片顶棚网台 · 把阳光染成彩色",
    zoneLabel: "网爬平台与弧梯",
    elevationM: 1.43,
    elevationLabel: "+1.43m",
    mechanic: "colored_light",
    sensoryKind: "彩色光斑",
    clue: "穿过透明护板斜坡，找找三片半透大叶子洒在木甲板上的紫金彩色光斑——踩进光圈打卡，再顺着弧形楼梯落草收官！",
    actionLabel: "点亮彩色光斑并完成定向",
    schemaTag: "转化图式 · 光影与平衡",
    bookRef: "《0—3岁回应式课程》第8章自然世界 · 第10章运动发展",
    insightTitle: "停下来盯着彩色影子发呆，也是高质量学习",
    insightBody:
      "紫、琥珀错层顶棚把阳光染成流动色块，孩子在绳网上踩出轻微晃动感又低头追着光斑伸手，正同时整合着前庭动态平衡与「转化图式」里的光影因果好奇。",
    homePrompt: "“我今天看到紫色和黄色的大叶子把木地板染成了彩色光圈！你站在绳网上踩一踩，晃起来像不像坐小船？”",
    missionSummary: "在三片大叶子下面寻找紫色和金色的阳光影子，走弧形楼梯下来",
    beaconPos: [-8.66, 1.43, 13.62],
    flagPos: [-12.78, 0.0, 11.45],
    flagYaw: 0.75,
    punchYaw: 2.35,
    punchOnFlag: false,
    cameraPos: [-6.72, 1.43, 12.68],
    childEye: 0.84,
    adultEye: 1.48,
    cameraYaw: -Math.PI / 2 - 0.12,
    cameraPitch: -0.18,
  },
];

export const ORIENTEERING_STOP_MAP = Object.fromEntries(
  ORIENTEERING_STOPS.map((s) => [s.id, s]),
) as Record<OrienteeringStopId, OrienteeringStopSpec>;

/** Smooth S-curve slide height matching officePlayground.ts exactly (z = 12.08 -> 10.36). */
export function orienteeringSlideY(t: number): number {
  const u = T.MathUtils.clamp(t, 0, 1);
  const s = u * u * (3 - 2 * u);
  return T.MathUtils.lerp(0.64, 0.045, s);
}

/** Synthesize gentle zero-dependency Web Audio sounds (punch chime, wood ball rattle, slide whoosh, sparkle). */
export class OrienteeringSoundEngine {
  private ctx: AudioContext | null = null;
  muted = false;

  private ensureCtx(): AudioContext | null {
    if (this.muted) return null;
    if (!this.ctx && typeof window !== "undefined") {
      const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (Ctor) this.ctx = new Ctor();
    }
    if (this.ctx && this.ctx.state === "suspended") {
      void this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  /** Crisp cheerful electronic orienteering punch "di-ding!" chime */
  playPunch(allDone = false) {
    const ctx = this.ensureCtx();
    if (!ctx) return;
    const now = ctx.currentTime;
    const notes = allDone ? [587.33, 783.99, 1046.5, 1174.66] : [659.25, 987.77];
    notes.forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(freq, now + i * 0.085);
      gain.gain.setValueAtTime(0.001, now + i * 0.085);
      gain.gain.exponentialRampToValueAtTime(0.11, now + i * 0.085 + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0008, now + i * 0.085 + 0.28);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + i * 0.085);
      osc.stop(now + i * 0.085 + 0.30);
    });
  }

  /** Gentle wooden rolling clicks + soft grass bounce for the rolling ball experiment */
  playWoodBall() {
    const ctx = this.ensureCtx();
    if (!ctx) return;
    const now = ctx.currentTime;
    const clicks = [0.02, 0.16, 0.28, 0.38, 0.47, 0.56, 0.66, 0.80, 0.96, 1.18];
    clicks.forEach((t, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "triangle";
      osc.frequency.setValueAtTime(340 + (idx % 3) * 65 - idx * 8, now + t);
      osc.frequency.exponentialRampToValueAtTime(160, now + t + 0.045);
      gain.gain.setValueAtTime(0.001, now + t);
      gain.gain.exponentialRampToValueAtTime(idx >= 8 ? 0.045 : 0.075, now + t + 0.006);
      gain.gain.exponentialRampToValueAtTime(0.0008, now + t + 0.055);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + t);
      osc.stop(now + t + 0.06);
    });
  }

  /** Soft sunlit breeze whoosh during first-person slide descent */
  playSlideWhoosh() {
    const ctx = this.ensureCtx();
    if (!ctx) return;
    const now = ctx.currentTime;
    const duration = 1.45;
    const bufferSize = Math.floor(ctx.sampleRate * duration);
    const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) {
      data[i] = (Math.random() * 2 - 1) * 0.6;
    }
    const noise = ctx.createBufferSource();
    noise.buffer = buffer;

    const filter = ctx.createBiquadFilter();
    filter.type = "bandpass";
    filter.Q.value = 1.8;
    filter.frequency.setValueAtTime(320, now);
    filter.frequency.exponentialRampToValueAtTime(980, now + 0.72);
    filter.frequency.exponentialRampToValueAtTime(240, now + duration);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.09, now + 0.35);
    gain.gain.exponentialRampToValueAtTime(0.0008, now + duration);

    noise.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    noise.start(now);
    noise.stop(now + duration);
  }

  /** Soft sparkle shimmer for crouch reveal / sky gaze / classroom gaze */
  playReveal() {
    const ctx = this.ensureCtx();
    if (!ctx) return;
    const now = ctx.currentTime;
    [523.25, 659.25, 783.99].forEach((f, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(f, now + i * 0.06);
      gain.gain.setValueAtTime(0.001, now + i * 0.06);
      gain.gain.exponentialRampToValueAtTime(0.06, now + i * 0.06 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0008, now + i * 0.06 + 0.36);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + i * 0.06);
      osc.stop(now + i * 0.06 + 0.38);
    });
  }

  dispose() {
    if (this.ctx) {
      void this.ctx.close().catch(() => {});
      this.ctx = null;
    }
  }
}

type RollingBall = {
  mesh: T.Mesh;
  trails: T.Mesh[];
  age: number;
  duration: number;
};

type SparkBurst = {
  group: T.Group;
  particles: { mesh: T.Mesh; vel: T.Vector3 }[];
  age: number;
};

export type OrienteeringRigController = {
  setActive: (active: boolean) => void;
  setProgress: (currentStop: OrienteeringStopId, visited: Set<OrienteeringStopId>, childHeightMode: boolean) => void;
  triggerFingerTap: (camera: T.Camera, targetWorldPos?: T.Vector3) => void;
  launchWoodBall: () => void;
  triggerCelebrateStars: () => void;
  addBreadcrumb: (x: number, y: number, z: number) => void;
  clearBreadcrumbs: () => void;
  update: (dt: number, elapsed: number, camera: T.Camera, reduced: boolean) => void;
  dispose: () => void;
};

/**
 * Mounts all 3 Tripo3D orienteering props (control flags, punch stations, animated first-person finger-card),
 * spatial beacons, stained-glass leaf canopy light puddles, rolling wooden ball physics, and sparkle bursts.
 */
export function buildOrienteeringRig(scene: T.Scene, signal: AbortSignal): OrienteeringRigController {
  const root = new T.Group();
  root.name = "指领罗盘·4D亲子微定向道具层";
  scene.add(root);

  const ownedGeos: T.BufferGeometry[] = [];
  const ownedMats: T.Material[] = [];
  const trackG = <G extends T.BufferGeometry>(g: G): G => { ownedGeos.push(g); return g; };
  const trackM = <M extends T.Material>(m: M): M => { ownedMats.push(m); return m; };

  // Active-only dynamic visual group (beacons, breadcrumbs, puddles intensified when orienteering is ON;
  // physical flags & punch stations stay subtly visible in the real scene as authentic kindergarten props!)
  const beaconLayer = new T.Group();
  beaconLayer.visible = false;
  root.add(beaconLayer);

  const physicalLayer = new T.Group();
  root.add(physicalLayer);

  const trailLayer = new T.Group();
  trailLayer.visible = false;
  root.add(trailLayer);

  // Stained-glass sunlight puddles under the 3-petal leaf canopy (always gently visible, brighter in orienteering!)
  const causticGroup = new T.Group();
  root.add(causticGroup);
  const causticSpecs: [number, number, number, number, number][] = [
    [-7.18, 1.444, 12.64, 0.56, 0xa86be3],
    [-7.98, 1.444, 12.84, 0.64, 0xf2cf5c],
    [-8.64, 1.444, 13.08, 0.50, 0xa86be3],
    [-7.55, 1.444, 12.22, 0.36, 0xf4d87a],
  ];
  const causticMats: T.MeshBasicMaterial[] = [];
  const causticMeshes: { mesh: T.Mesh; baseX: number; baseZ: number; phase: number }[] = [];
  causticSpecs.forEach(([cx, cy, cz, r, hex], idx) => {
    const m = trackM(
      new T.MeshBasicMaterial({
        color: hex,
        transparent: true,
        opacity: 0.16,
        depthWrite: false,
      }),
    );
    causticMats.push(m);
    const disc = new T.Mesh(trackG(new T.CircleGeometry(r, 32)), m);
    disc.rotation.x = -Math.PI / 2;
    disc.position.set(cx, cy, cz);
    disc.renderOrder = 1;
    disc.raycast = () => {};
    causticGroup.add(disc);
    causticMeshes.push({ mesh: disc, baseX: cx, baseZ: cz, phase: idx * 1.4 });
  });

  // Mount Tripo3D Control Flags & Punch Stations at all 6 stops!
  // Note: Verified via 4-angle GLB inspection:
  // - prop_orienteering_punch front orange socket faces +X -> yawOffset: -Math.PI / 2 aligns front to +Z
  // - prop_orienteering_fingercard orange sensor nose faces +X -> yawOffset: -Math.PI / 2 aligns nose to +Z
  // - prop_orienteering_flag height ~0.78m, punch sits neatly atop flag tray at y = 0.77m when punchOnFlag=true
  type StopVisual = {
    id: OrienteeringStopId;
    ring: T.Mesh;
    diamond: T.Mesh;
    halo: T.Mesh;
    ringMat: T.MeshBasicMaterial;
    diamondMat: T.MeshStandardMaterial;
    haloMat: T.MeshBasicMaterial;
    baseY: number;
  };
  const stopVisuals = new Map<OrienteeringStopId, StopVisual>();

  const diamondGeo = trackG(new T.OctahedronGeometry(0.11, 0));
  const ringGeo = trackG(new T.RingGeometry(0.18, 0.27, 32));
  const haloGeo = trackG(new T.TorusGeometry(0.19, 0.014, 10, 28));

  for (const stop of ORIENTEERING_STOPS) {
    // 1) Physical Tripo3D Flag (if configured for this stop)
    if (stop.flagPos) {
      const flagHolder = new T.Group();
      flagHolder.position.set(stop.flagPos[0], stop.flagPos[1], stop.flagPos[2]);
      flagHolder.rotation.y = stop.flagYaw ?? 0;
      physicalLayer.add(flagHolder);
      mountGlbSlot("prop_orienteering_flag", flagHolder, {
        targetHeight: 0.78,
        castShadow: true,
        signal,
      });
    }

    // 2) Physical Tripo3D Punch Station at each stop
    const punchHolder = new T.Group();
    const punchY = stop.punchOnFlag ? stop.beaconPos[1] + 0.76 : stop.beaconPos[1];
    punchHolder.position.set(stop.beaconPos[0], punchY, stop.beaconPos[2]);
    punchHolder.rotation.y = stop.punchYaw ?? 0;
    physicalLayer.add(punchHolder);
    mountGlbSlot("prop_orienteering_punch", punchHolder, {
      targetHeight: 0.21,
      yawOffset: -Math.PI / 2,
      castShadow: true,
      signal,
    });

    // 3) Floating Spatial Beacon (diamond + pulsing ground ring + glowing collar)
    const bx = stop.beaconPos[0];
    const by = punchY + 0.34;
    const bz = stop.beaconPos[2];

    const ringMat = trackM(
      new T.MeshBasicMaterial({
        color: 0xee7b38,
        transparent: true,
        opacity: 0.52,
        side: T.DoubleSide,
        depthWrite: false,
      }),
    );
    const ring = new T.Mesh(ringGeo, ringMat);
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(bx, stop.beaconPos[1] + 0.028, bz);
    ring.raycast = () => {};
    beaconLayer.add(ring);

    const diamondMat = trackM(
      new T.MeshStandardMaterial({
        color: 0xffd27a,
        emissive: 0xee7b38,
        emissiveIntensity: 0.75,
        roughness: 0.22,
        metalness: 0.15,
        transparent: true,
        opacity: 0.92,
      }),
    );
    const diamond = new T.Mesh(diamondGeo, diamondMat);
    diamond.position.set(bx, by, bz);
    diamond.raycast = () => {};
    beaconLayer.add(diamond);

    const haloMat = trackM(
      new T.MeshBasicMaterial({
        color: 0xffe4a0,
        transparent: true,
        opacity: 0.45,
        depthWrite: false,
      }),
    );
    const halo = new T.Mesh(haloGeo, haloMat);
    halo.rotation.x = Math.PI / 2;
    halo.position.set(bx, by, bz);
    halo.raycast = () => {};
    beaconLayer.add(halo);

    stopVisuals.set(stop.id, {
      id: stop.id,
      ring,
      diamond,
      halo,
      ringMat,
      diamondMat,
      haloMat,
      baseY: by,
    });
  }

  // First-person animated Tripo3D Finger-Card (dips forward to tap punch socket on every punch!)
  const fingerTapGroup = new T.Group();
  fingerTapGroup.visible = false;
  root.add(fingerTapGroup);
  const fingerModelHolder = new T.Group();
  fingerTapGroup.add(fingerModelHolder);
  mountGlbSlot("prop_orienteering_fingercard", fingerModelHolder, {
    targetHeight: 0.11,
    // Rotate so orange nose points forward (-Z in camera local space!)
    yawOffset: Math.PI / 2,
    castShadow: false,
    signal,
  });

  let fingerTapTimer = 0;
  const FINGER_TAP_DUR = 0.85;
  let activeFlag = false;
  let currentStopId: OrienteeringStopId = "indoor_gate";
  let visitedIds = new Set<OrienteeringStopId>();
  let childHeightMode = true;

  // Rolling wooden ball pool (Trajectory Schema physical experiment on purple short slide!)
  const ballGeo = trackG(new T.SphereGeometry(0.082, 22, 16));
  const ballMat = trackM(new T.MeshStandardMaterial({ color: 0xe3a854, roughness: 0.36, metalness: 0.04 }));
  const trailGeo = trackG(new T.SphereGeometry(0.026, 10, 8));
  const balls: RollingBall[] = [];

  // Sparkle bursts on punch & celebration stars
  const sparkGeo = trackG(new T.OctahedronGeometry(0.032, 0));
  const sparks: SparkBurst[] = [];

  function spawnSparkBurst(x: number, y: number, z: number, count = 16, goldTint = true) {
    const grp = new T.Group();
    grp.position.set(x, y, z);
    root.add(grp);
    const particles: { mesh: T.Mesh; vel: T.Vector3 }[] = [];
    const palette = goldTint ? [0xffd86b, 0xee7b38, 0xfff5d4] : [0xc289f0, 0xffd86b, 0x89c49e];
    for (let i = 0; i < count; i++) {
      const mat = trackM(
        new T.MeshBasicMaterial({
          color: palette[i % palette.length],
          transparent: true,
          opacity: 0.95,
          depthWrite: false,
        }),
      );
      const mesh = new T.Mesh(sparkGeo, mat);
      mesh.raycast = () => {};
      grp.add(mesh);
      const a = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.3;
      const spd = 0.65 + Math.random() * 0.95;
      particles.push({
        mesh,
        vel: new T.Vector3(Math.cos(a) * spd, 0.75 + Math.random() * 1.1, Math.sin(a) * spd),
      });
    }
    sparks.push({ group: grp, particles, age: 0 });
  }

  // Soft golden breadcrumb dots left behind during exploration
  const crumbGeo = trackG(new T.CircleGeometry(0.075, 16));
  const crumbMat = trackM(
    new T.MeshBasicMaterial({
      color: 0xf4cb6c,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
    }),
  );
  let lastCrumb = new T.Vector3(999, 999, 999);
  const crumbs: T.Mesh[] = [];

  function addBreadcrumb(x: number, y: number, z: number) {
    if (!activeFlag) return;
    if (lastCrumb.distanceToSquared(new T.Vector3(x, y, z)) < 0.36) return;
    lastCrumb.set(x, y, z);
    const m = new T.Mesh(crumbGeo, crumbMat);
    m.rotation.x = -Math.PI / 2;
    m.position.set(x, y + 0.025, z);
    m.raycast = () => {};
    trailLayer.add(m);
    crumbs.push(m);
    if (crumbs.length > 72) {
      const old = crumbs.shift();
      if (old) trailLayer.remove(old);
    }
  }

  function clearBreadcrumbs() {
    while (crumbs.length) {
      const old = crumbs.pop();
      if (old) trailLayer.remove(old);
    }
    lastCrumb.set(999, 999, 999);
  }

  function launchWoodBall() {
    const mesh = new T.Mesh(ballGeo, ballMat);
    mesh.castShadow = true;
    mesh.position.set(-2.02, orienteeringSlideY(0) + 0.08, 12.10);
    mesh.raycast = () => {};
    root.add(mesh);

    const trails: T.Mesh[] = [];
    for (let i = 0; i < 6; i++) {
      const tm = trackM(
        new T.MeshBasicMaterial({
          color: i % 2 ? 0xf7d07a : 0xc089f0,
          transparent: true,
          opacity: 0.72 - i * 0.1,
          depthWrite: false,
        }),
      );
      const dot = new T.Mesh(trailGeo, tm);
      dot.position.copy(mesh.position);
      dot.raycast = () => {};
      root.add(dot);
      trails.push(dot);
    }
    balls.push({ mesh, trails, age: 0, duration: 2.35 });
  }

  function triggerFingerTap(camera: T.Camera, targetWorldPos?: T.Vector3) {
    fingerTapTimer = FINGER_TAP_DUR;
    fingerTapGroup.visible = true;
    const pos = targetWorldPos ?? new T.Vector3(...ORIENTEERING_STOP_MAP[currentStopId].beaconPos);
    spawnSparkBurst(pos.x, pos.y + (ORIENTEERING_STOP_MAP[currentStopId].punchOnFlag ? 0.92 : 0.24), pos.z, 18, true);
    // Position immediately near camera so there's zero first-frame pop
    const fwd = new T.Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
    const right = new T.Vector3(1, 0, 0).applyQuaternion(camera.quaternion);
    const down = new T.Vector3(0, -1, 0).applyQuaternion(camera.quaternion);
    fingerTapGroup.position
      .copy(camera.position)
      .addScaledVector(fwd, 0.42)
      .addScaledVector(right, 0.14)
      .addScaledVector(down, 0.12);
    fingerTapGroup.quaternion.copy(camera.quaternion);
  }

  function triggerCelebrateStars() {
    spawnSparkBurst(-2.02, 1.35, 11.4, 24, true);
    spawnSparkBurst(-7.85, 2.35, 12.6, 20, false);
    spawnSparkBurst(3.63, 2.65, 12.7, 20, true);
  }

  function setActive(active: boolean) {
    activeFlag = active;
    beaconLayer.visible = active;
    trailLayer.visible = active;
    if (!active) {
      fingerTapGroup.visible = false;
      fingerTapTimer = 0;
    }
  }

  function setProgress(currentStop: OrienteeringStopId, visited: Set<OrienteeringStopId>, isChildHeight: boolean) {
    currentStopId = currentStop;
    visitedIds = new Set(visited);
    childHeightMode = isChildHeight;
  }

  function update(dt: number, elapsed: number, camera: T.Camera, reduced: boolean) {
    // 1. Animate stained-glass sunlight puddles gently drifting under leaf canopy
    for (let i = 0; i < causticMeshes.length; i++) {
      const c = causticMeshes[i];
      const baseOp = activeFlag ? 0.30 : 0.15;
      causticMats[i].opacity = baseOp + (reduced ? 0 : Math.sin(elapsed * 1.1 + c.phase) * 0.05);
      if (!reduced) {
        c.mesh.position.x = c.baseX + Math.sin(elapsed * 0.45 + c.phase) * 0.04;
        c.mesh.position.z = c.baseZ + Math.cos(elapsed * 0.38 + c.phase) * 0.03;
      }
    }

    // 2. Animate spatial beacons (including 84cm crouch-reveal mechanic on Stop 2!)
    if (activeFlag) {
      for (const [id, v] of stopVisuals) {
        const isDone = visitedIds.has(id);
        const isCurrent = id === currentStopId;
        const hiddenByHeight = id === "green_mound" && !isDone && !childHeightMode;

        if (hiddenByHeight) {
          // Faint mysterious shimmer at 170cm adult height; blooms dramatically when crouching to 84cm!
          v.diamondMat.opacity = 0.18;
          v.diamondMat.emissiveIntensity = 0.25;
          v.ringMat.opacity = 0.14;
          v.haloMat.opacity = 0.12;
          v.diamond.scale.setScalar(0.55);
        } else if (isDone) {
          v.diamondMat.color.setHex(0x88cfa0);
          v.diamondMat.emissive.setHex(0x2f7d52);
          v.diamondMat.emissiveIntensity = 0.55;
          v.diamondMat.opacity = 0.85;
          v.ringMat.color.setHex(0x52a874);
          v.ringMat.opacity = 0.38;
          v.haloMat.color.setHex(0x88cfa0);
          v.haloMat.opacity = 0.32;
          v.diamond.scale.setScalar(0.82);
        } else if (isCurrent) {
          const pulse = reduced ? 1 : 1 + Math.sin(elapsed * 3.4) * 0.14;
          v.diamondMat.color.setHex(0xffe192);
          v.diamondMat.emissive.setHex(0xee7b38);
          v.diamondMat.emissiveIntensity = 0.95;
          v.diamondMat.opacity = 0.96;
          v.ringMat.color.setHex(0xee7b38);
          v.ringMat.opacity = 0.65;
          v.haloMat.color.setHex(0xffd27a);
          v.haloMat.opacity = 0.62;
          v.diamond.scale.setScalar(1.12 * pulse);
          v.ring.scale.setScalar(1.0 + (reduced ? 0 : Math.sin(elapsed * 2.6) * 0.15));
        } else {
          v.diamondMat.color.setHex(0xf3dcb0);
          v.diamondMat.emissive.setHex(0xd48e44);
          v.diamondMat.emissiveIntensity = 0.45;
          v.diamondMat.opacity = 0.62;
          v.ringMat.color.setHex(0xd49c54);
          v.ringMat.opacity = 0.28;
          v.haloMat.opacity = 0.24;
          v.diamond.scale.setScalar(0.78);
        }

        if (!reduced) {
          v.diamond.position.y = v.baseY + Math.sin(elapsed * 2.4 + v.baseY) * 0.055;
          v.diamond.rotation.y = elapsed * 1.45;
          v.halo.position.y = v.diamond.position.y;
          v.halo.rotation.z = -elapsed * 1.2;
        }
      }
    }

    // 3. Animate first-person Tripo3D Finger-Card tapping forward toward punch slot
    if (fingerTapTimer > 0) {
      fingerTapTimer = Math.max(0, fingerTapTimer - dt);
      const u = 1 - fingerTapTimer / FINGER_TAP_DUR; // 0 -> 1
      const thrust = Math.sin(u * Math.PI); // smooth forward jab and retract
      const fwd = new T.Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
      const right = new T.Vector3(1, 0, 0).applyQuaternion(camera.quaternion);
      const down = new T.Vector3(0, -1, 0).applyQuaternion(camera.quaternion);
      fingerTapGroup.position
        .copy(camera.position)
        .addScaledVector(fwd, 0.34 + thrust * 0.24)
        .addScaledVector(right, 0.16 - thrust * 0.12)
        .addScaledVector(down, 0.16 - thrust * 0.06);
      fingerTapGroup.quaternion.copy(camera.quaternion);
      fingerTapGroup.rotateX(-0.22 - thrust * 0.18);
      if (fingerTapTimer <= 0) {
        fingerTapGroup.visible = false;
      }
    }

    // 4. Physics animation for rolling wooden balls down the purple slide chute!
    for (let i = balls.length - 1; i >= 0; i--) {
      const b = balls[i];
      b.age += dt;
      if (b.age >= b.duration) {
        root.remove(b.mesh);
        for (const tr of b.trails) root.remove(tr);
        balls.splice(i, 1);
        continue;
      }
      const chuteDur = 1.05;
      if (b.age <= chuteDur) {
        // Gravity-accelerated roll along slide chute (t = u^1.75)
        const u = b.age / chuteDur;
        const t = Math.pow(u, 1.75);
        const z = T.MathUtils.lerp(12.10, 10.36, t);
        const y = orienteeringSlideY(t) + 0.085;
        b.mesh.position.set(-2.02 + Math.sin(u * 6) * 0.015, y, z);
        b.mesh.rotation.x -= dt * (4 + u * 16);
      } else {
        // Gentle bounce & roll across sunlit lawn after exiting chute!
        const u = (b.age - chuteDur) / (b.duration - chuteDur);
        const z = 10.36 - u * 1.45;
        const bounce = Math.abs(Math.sin(u * Math.PI * 2.5)) * (1 - u) * 0.16;
        b.mesh.position.set(-2.02, 0.082 + bounce, z);
        b.mesh.rotation.x -= dt * 10 * (1 - u * 0.7);
      }
      // Update glowing trajectory beads trailing behind the ball
      for (let k = b.trails.length - 1; k >= 1; k--) {
        b.trails[k].position.lerp(b.trails[k - 1].position, Math.min(1, dt * 18));
      }
      b.trails[0].position.lerp(b.mesh.position, Math.min(1, dt * 24));
    }

    // 5. Update sparkle bursts
    for (let i = sparks.length - 1; i >= 0; i--) {
      const sp = sparks[i];
      sp.age += dt;
      if (sp.age > 1.05) {
        root.remove(sp.group);
        sparks.splice(i, 1);
        continue;
      }
      const fade = 1 - sp.age / 1.05;
      for (const p of sp.particles) {
        p.vel.y -= 2.4 * dt;
        p.mesh.position.addScaledVector(p.vel, dt);
        p.mesh.rotation.y += dt * 4;
        p.mesh.scale.setScalar(Math.max(0.05, fade));
        (p.mesh.material as T.MeshBasicMaterial).opacity = fade * 0.9;
      }
    }
  }

  function dispose() {
    scene.remove(root);
    for (const g of ownedGeos) g.dispose();
    for (const m of ownedMats) m.dispose();
  }

  return {
    setActive,
    setProgress,
    triggerFingerTap,
    launchWoodBall,
    triggerCelebrateStars,
    addBreadcrumb,
    clearBreadcrumbs,
    update,
    dispose,
  };
}
