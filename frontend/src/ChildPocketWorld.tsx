import { useEffect, useMemo, useRef, useState } from "react";
import * as T from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import {
  Archive,
  ArrowUpRight,
  Check,
  Copy,
  Pause,
  Play,
  Sparkles,
  Sprout,
  Users,
  X,
} from "lucide-react";
import { dateLabel, submissionView, type Child, type Observation } from "./api";
import { FamilyTalkCard } from "./FamilyTalkCard";
import { ChildGrowthMeeting } from "./ChildGrowthMeeting";
import { buildFamilyTalkCard, cleanActivityLabel, mapActivityToZone } from "./spatialIntelligence";

type Props = {
  child: Child;
  observations: Observation[];
  reduced: boolean;
  onClose: () => void;
  onOpenObservation: (obsId: string) => void;
  onOpenArchive: (childId: string) => void;
  notice: (msg: string, error?: boolean) => void;
};

type KeepsakeSlot = {
  id: string;
  index: number;
  group: T.Group;
  ring: T.Mesh;
  ringMat: T.MeshBasicMaterial;
  baseY: number;
};

function spiralPosition(index: number, total: number): { x: number; z: number } {
  if (total <= 1) return { x: 0.95, z: 0.95 };
  const t = total === 1 ? 0 : index / Math.max(1, total - 1);
  const angle = -Math.PI * 0.65 + t * Math.PI * 2.15;
  const radius = 1.05 + t * 1.48;
  return {
    x: Math.cos(angle) * radius,
    z: Math.sin(angle) * radius,
  };
}

function buildKeepsakeVisual(
  kind: "blocks" | "books" | "nature" | "review",
  group: T.Group,
  mats: T.Material[],
  geos: T.BufferGeometry[],
) {
  const trackGeo = <G extends T.BufferGeometry>(g: G) => {
    geos.push(g);
    return g;
  };
  const trackMat = <M extends T.Material>(m: M) => {
    mats.push(m);
    return m;
  };

  // Smooth honey-oak pebble pedestal
  const ped = new T.Mesh(
    trackGeo(new T.CylinderGeometry(0.28, 0.32, 0.09, 24)),
    trackMat(new T.MeshStandardMaterial({ color: 0xe6d4b8, roughness: 0.52, metalness: 0.04 })),
  );
  ped.position.y = 0.045;
  ped.castShadow = true;
  ped.receiveShadow = true;
  group.add(ped);

  if (kind === "blocks") {
    const b1 = new T.Mesh(
      trackGeo(new RoundedBoxGeometry(0.28, 0.14, 0.14, 2, 0.02)),
      trackMat(new T.MeshStandardMaterial({ color: 0xdba964, roughness: 0.48 })),
    );
    b1.position.set(-0.04, 0.16, 0.02);
    b1.rotation.y = 0.2;
    b1.castShadow = true;
    const b2 = new T.Mesh(
      trackGeo(new RoundedBoxGeometry(0.16, 0.18, 0.14, 2, 0.02)),
      trackMat(new T.MeshStandardMaterial({ color: 0x7ea58a, roughness: 0.5 })),
    );
    b2.position.set(0.08, 0.18, -0.05);
    b2.castShadow = true;
    const b3 = new T.Mesh(
      trackGeo(new RoundedBoxGeometry(0.18, 0.11, 0.11, 2, 0.02)),
      trackMat(new T.MeshStandardMaterial({ color: 0xd08f72, roughness: 0.5 })),
    );
    b3.position.set(0.01, 0.285, -0.01);
    b3.rotation.y = -0.35;
    b3.castShadow = true;
    group.add(b1, b2, b3);
  } else if (kind === "books") {
    const cover = new T.Mesh(
      trackGeo(new RoundedBoxGeometry(0.32, 0.045, 0.24, 2, 0.01)),
      trackMat(new T.MeshStandardMaterial({ color: 0xcf9272, roughness: 0.58 })),
    );
    cover.position.set(0, 0.125, 0);
    cover.rotation.set(0.18, 0.28, 0);
    cover.castShadow = true;
    const pageL = new T.Mesh(
      trackGeo(new RoundedBoxGeometry(0.14, 0.03, 0.20, 2, 0.008)),
      trackMat(new T.MeshStandardMaterial({ color: 0xfbf7ef, roughness: 0.85 })),
    );
    pageL.position.set(-0.072, 0.155, 0.01);
    pageL.rotation.set(0.18, 0.28, -0.14);
    const pageR = new T.Mesh(
      trackGeo(new RoundedBoxGeometry(0.14, 0.03, 0.20, 2, 0.008)),
      trackMat(new T.MeshStandardMaterial({ color: 0xf6f0e4, roughness: 0.85 })),
    );
    pageR.position.set(0.072, 0.155, -0.01);
    pageR.rotation.set(0.18, 0.28, 0.14);
    group.add(cover, pageL, pageR);
  } else if (kind === "nature") {
    const stem = new T.Mesh(
      trackGeo(new T.CylinderGeometry(0.018, 0.022, 0.22, 10)),
      trackMat(new T.MeshStandardMaterial({ color: 0x457c59, roughness: 0.55 })),
    );
    stem.position.set(0, 0.20, 0);
    const leafGeo = trackGeo(new T.SphereGeometry(0.09, 14, 10));
    const leafMat = trackMat(new T.MeshStandardMaterial({ color: 0x62a376, roughness: 0.45 }));
    const leafL = new T.Mesh(leafGeo, leafMat);
    leafL.scale.set(1.1, 0.45, 0.65);
    leafL.position.set(-0.075, 0.29, 0);
    leafL.rotation.z = 0.48;
    const leafR = new T.Mesh(leafGeo, leafMat);
    leafR.scale.set(1.1, 0.45, 0.65);
    leafR.position.set(0.075, 0.31, 0);
    leafR.rotation.z = -0.42;
    const orb = new T.Mesh(
      trackGeo(new T.SphereGeometry(0.21, 20, 16)),
      trackMat(
        new T.MeshPhysicalMaterial({
          color: 0xe6f4ef,
          transparent: true,
          opacity: 0.28,
          roughness: 0.08,
          depthWrite: false,
        }),
      ),
    );
    orb.position.set(0, 0.27, 0);
    group.add(stem, leafL, leafR, orb);
  } else {
    // Warm amber ceramic keepsake lantern
    const base = new T.Mesh(
      trackGeo(new T.CylinderGeometry(0.14, 0.17, 0.08, 18)),
      trackMat(new T.MeshStandardMaterial({ color: 0x866347, roughness: 0.44 })),
    );
    base.position.set(0, 0.13, 0);
    const lantern = new T.Mesh(
      trackGeo(new T.SphereGeometry(0.145, 20, 16)),
      trackMat(
        new T.MeshStandardMaterial({
          color: 0xffd796,
          emissive: 0xffb34e,
          emissiveIntensity: 0.85,
          roughness: 0.3,
        }),
      ),
    );
    lantern.scale.set(1, 1.12, 1);
    lantern.position.set(0, 0.28, 0);
    lantern.castShadow = true;
    const cap = new T.Mesh(
      trackGeo(new T.CylinderGeometry(0.08, 0.12, 0.05, 16)),
      trackMat(new T.MeshStandardMaterial({ color: 0xc9a362, roughness: 0.32, metalness: 0.68 })),
    );
    cap.position.set(0, 0.44, 0);
    group.add(base, lantern, cap);
  }
}

export default function ChildPocketWorld({
  child,
  observations,
  reduced,
  onClose,
  onOpenObservation,
  onOpenArchive,
  notice,
}: Props) {
  const consented = child.consent && !child.withdrawn;

  // Chronologically sorted confirmed observations for this child ONLY
  const childObs = useMemo(
    () =>
      consented
        ? observations
            .filter((o) => o.child_id === child.id && o.stage === "confirmed")
            .sort((a, b) => Date.parse(a.observed_at) - Date.parse(b.observed_at))
        : [],
    [consented, observations, child.id],
  );

  const [visibleCount, setVisibleCount] = useState(() => Math.max(1, childObs.length));
  const [selectedId, setSelectedId] = useState<string | null>(
    () => childObs[childObs.length - 1]?.id ?? null,
  );
  const [playing, setPlaying] = useState(false);
  const [copiedSummary, setCopiedSummary] = useState(false);
  const [webglFailed, setWebglFailed] = useState(false);
  const [meetingOpen, setMeetingOpen] = useState(false);

  const mountRef = useRef<HTMLDivElement>(null);
  const latestRef = useRef({ selectedId, visibleCount, reduced });

  useEffect(() => {
    setVisibleCount(Math.max(1, childObs.length));
    setSelectedId(childObs[childObs.length - 1]?.id ?? null);
    setPlaying(false);
  }, [child.id, childObs.length]);

  useEffect(() => {
    latestRef.current = { selectedId, visibleCount, reduced };
  }, [selectedId, visibleCount, reduced]);

  // Escape closes Pocket World cleanly (only when nested Growth Meeting modal isn't open)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !meetingOpen) {
        e.preventDefault();
        e.stopImmediatePropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose, meetingOpen]);

  // Auto-play personal growth scrubber
  useEffect(() => {
    if (!playing || childObs.length <= 1) return;
    const timer = window.setInterval(() => {
      setVisibleCount((cur) => {
        if (cur >= childObs.length) {
          setPlaying(false);
          return childObs.length;
        }
        const next = cur + 1;
        setSelectedId(childObs[next - 1]?.id ?? null);
        return next;
      });
    }, 1150);
    return () => window.clearInterval(timer);
  }, [playing, childObs]);

  // Dedicated Three.js 3D Woven Growth Island scene (exception-safe initialization & complete disposal)
  useEffect(() => {
    const host = mountRef.current;
    if (!consented || !host || webglFailed) return;

    let renderer: T.WebGLRenderer | undefined;
    let pmrem: T.PMREMGenerator | undefined;
    let roomEnv: RoomEnvironment | undefined;
    let envRT: T.WebGLRenderTarget | undefined;
    let sun: T.DirectionalLight | undefined;
    let threadGeo: T.TubeGeometry | null = null;
    let ro: ResizeObserver | undefined;
    let frame = 0;
    const disposableGeos: T.BufferGeometry[] = [];
    const disposableMats: T.Material[] = [];
    const trackGeo = <G extends T.BufferGeometry>(g: G) => {
      disposableGeos.push(g);
      return g;
    };
    const trackMat = <M extends T.Material>(m: M) => {
      disposableMats.push(m);
      return m;
    };

    let onDown: ((e: PointerEvent) => void) | undefined;
    let onMove: ((e: PointerEvent) => void) | undefined;
    let onUp: ((e: PointerEvent) => void) | undefined;
    let onCancel: (() => void) | undefined;
    let onContextLost: ((e: Event) => void) | undefined;

    const cleanup = () => {
      if (frame) cancelAnimationFrame(frame);
      ro?.disconnect();
      if (onDown) host.removeEventListener("pointerdown", onDown);
      if (onMove) host.removeEventListener("pointermove", onMove);
      if (onUp) host.removeEventListener("pointerup", onUp);
      if (onCancel) host.removeEventListener("pointercancel", onCancel);
      if (onContextLost && renderer) renderer.domElement.removeEventListener("webglcontextlost", onContextLost);
      threadGeo?.dispose();
      threadGeo = null;
      for (const g of disposableGeos) g.dispose();
      disposableGeos.length = 0;
      for (const m of disposableMats) m.dispose();
      disposableMats.length = 0;
      sun?.shadow.dispose();
      roomEnv?.dispose();
      pmrem?.dispose();
      envRT?.dispose();
      renderer?.dispose();
      renderer?.domElement.remove();
    };

    try {
      renderer = new T.WebGLRenderer({ antialias: true, alpha: true, powerPreference: "high-performance" });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
      renderer.outputColorSpace = T.SRGBColorSpace;
      renderer.toneMapping = T.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.06;
      renderer.shadowMap.enabled = true;
      renderer.shadowMap.type = T.PCFSoftShadowMap;
      host.replaceChildren(renderer.domElement);

      const scene = new T.Scene();
      pmrem = new T.PMREMGenerator(renderer);
      roomEnv = new RoomEnvironment();
      envRT = pmrem.fromScene(roomEnv, 0.04);
      scene.environment = envRT.texture;
      scene.environmentIntensity = 0.48;
      roomEnv.dispose();
      roomEnv = undefined;
      pmrem.dispose();
      pmrem = undefined;

      const camera = new T.PerspectiveCamera(40, 16 / 10, 0.1, 60);
      const lookTarget = new T.Vector3(0, 0.42, 0);

      // Warm sunlit Apple Studio lighting
      const hemi = new T.HemisphereLight(0xfdf8ee, 0xc3ae92, 0.92);
      sun = new T.DirectionalLight(0xffeed4, 2.35);
      sun.position.set(5.5, 9.2, 6.4);
      sun.castShadow = true;
      sun.shadow.mapSize.set(1024, 1024);
      Object.assign(sun.shadow.camera, { left: -4.5, right: 4.5, top: 4.5, bottom: -4.5, near: 0.5, far: 24 });
      sun.shadow.bias = -0.0003;
      const fill = new T.DirectionalLight(0xd5e8ef, 0.45);
      fill.position.set(-5.0, 4.0, -4.5);
      scene.add(hemi, sun, fill);

      // Sculpted floating honey-oak + Te Whāriki woven flax circular island
      const islandGroup = new T.Group();
      scene.add(islandGroup);

      const oakRim = new T.Mesh(
        trackGeo(new T.CylinderGeometry(3.15, 2.86, 0.32, 56)),
        trackMat(new T.MeshStandardMaterial({ color: 0xdab88c, roughness: 0.46, metalness: 0.04 })),
      );
      oakRim.position.y = -0.17;
      oakRim.receiveShadow = true;
      oakRim.castShadow = true;
      islandGroup.add(oakRim);

      const topMat = trackMat(new T.MeshStandardMaterial({ color: 0xf3ede1, roughness: 0.86 }));
      const islandTop = new T.Mesh(trackGeo(new T.CylinderGeometry(3.04, 3.04, 0.05, 56)), topMat);
      islandTop.position.y = 0.005;
      islandTop.receiveShadow = true;
      islandGroup.add(islandTop);

      // Concentric Te Whāriki woven botanical rings
      const ringColors = [0xdde6da, 0xeadfce, 0xcfdcc9];
      for (let i = 0; i < 3; i++) {
        const rInner = 0.85 + i * 0.72;
        const wovenRing = new T.Mesh(
          trackGeo(new T.RingGeometry(rInner, rInner + 0.14, 56)),
          trackMat(
            new T.MeshStandardMaterial({
              color: ringColors[i],
              roughness: 0.9,
              side: T.DoubleSide,
            }),
          ),
        );
        wovenRing.rotation.x = -Math.PI / 2;
        wovenRing.position.y = 0.033;
        wovenRing.receiveShadow = true;
        islandGroup.add(wovenRing);
      }

      // Central Sprout Tree of Growth
      const treeGroup = new T.Group();
      islandGroup.add(treeGroup);
      const trunk = new T.Mesh(
        trackGeo(new T.CylinderGeometry(0.11, 0.18, 0.92, 16)),
        trackMat(new T.MeshStandardMaterial({ color: 0x9b7756, roughness: 0.72 })),
      );
      trunk.position.y = 0.46;
      trunk.castShadow = true;
      treeGroup.add(trunk);

      const canopyGeo = trackGeo(new T.SphereGeometry(1, 20, 16));
      const canopySpecs: [number, number, number, number, number][] = [
        [0, 1.18, 0, 0.56, 0x6b9474],
        [-0.36, 0.96, 0.18, 0.36, 0x82aa87],
        [0.36, 1.02, -0.15, 0.38, 0x5d8768],
        [0.08, 1.04, 0.34, 0.32, 0x97ba96],
      ];
      for (const [cx, cy, cz, r, col] of canopySpecs) {
        const puff = new T.Mesh(
          canopyGeo,
          trackMat(new T.MeshStandardMaterial({ color: col, roughness: 0.62 })),
        );
        puff.position.set(cx, cy, cz);
        puff.scale.set(r, r * 0.86, r);
        puff.castShadow = true;
        treeGroup.add(puff);
      }

      // Build 1 sculpted 3D keepsake figurine per confirmed observation
      const slots: KeepsakeSlot[] = [];
      const points: T.Vector3[] = [];
      const pickTargets: T.Object3D[] = [];
      const ringGeo = trackGeo(new T.RingGeometry(0.32, 0.40, 32));

      childObs.forEach((obs, idx) => {
        const pos = spiralPosition(idx, childObs.length);
        points.push(new T.Vector3(pos.x, 0.075, pos.z));

        const g = new T.Group();
        g.position.set(pos.x, 0.03, pos.z);
        g.userData.obsId = obs.id;
        islandGroup.add(g);

        const zoneKind = mapActivityToZone(obs.activity, obs.title, obs.notes);
        buildKeepsakeVisual(zoneKind, g, disposableMats, disposableGeos);

        const ringMat = trackMat(
          new T.MeshBasicMaterial({
            color: 0x267454,
            transparent: true,
            opacity: 0.85,
            side: T.DoubleSide,
            depthWrite: false,
          }),
        );
        const ringMesh = new T.Mesh(ringGeo, ringMat);
        ringMesh.rotation.x = -Math.PI / 2;
        ringMesh.position.y = 0.02;
        ringMesh.visible = false;
        g.add(ringMesh);

        pickTargets.push(g);
        slots.push({ id: obs.id, index: idx, group: g, ring: ringMesh, ringMat, baseY: 0.03 });
      });

      // Golden woven growth thread connecting keepsakes along the spiral
      let threadMesh: T.Mesh | null = null;
      const threadMat = trackMat(
        new T.MeshStandardMaterial({
          color: 0xdda24d,
          emissive: 0xc98a2e,
          emissiveIntensity: 0.35,
          roughness: 0.35,
          metalness: 0.32,
        }),
      );

      function rebuildThread(count: number) {
        if (threadMesh) {
          islandGroup.remove(threadMesh);
          threadMesh = null;
        }
        if (threadGeo) {
          threadGeo.dispose();
          threadGeo = null;
        }
        const slice = points.slice(0, Math.min(count, points.length));
        if (slice.length >= 2) {
          const curve = new T.CatmullRomCurve3(slice);
          threadGeo = new T.TubeGeometry(curve, Math.max(24, slice.length * 14), 0.026, 8, false);
          threadMesh = new T.Mesh(threadGeo, threadMat);
          islandGroup.add(threadMesh);
        }
      }

      let builtCount = -1;

      // Gentle orbit + click selection interaction
      let azimuth = 0.62;
      let elevation = 0.48;
      const distance = 8.6;
      let pointer: { id: number; x: number; y: number; dragged: boolean } | null = null;
      const raycaster = new T.Raycaster();
      const mouse = new T.Vector2();

      const updateSize = () => {
        if (!renderer || !host.clientWidth || !host.clientHeight) return;
        camera.aspect = host.clientWidth / host.clientHeight;
        camera.updateProjectionMatrix();
        renderer.setSize(host.clientWidth, host.clientHeight, false);
      };
      ro = new ResizeObserver(updateSize);
      ro.observe(host);
      updateSize();

      onDown = (e: PointerEvent) => {
        if (e.button !== 0 || !e.isPrimary) return;
        pointer = { id: e.pointerId, x: e.clientX, y: e.clientY, dragged: false };
        host.setPointerCapture(e.pointerId);
      };
      onMove = (e: PointerEvent) => {
        if (!pointer || pointer.id !== e.pointerId) return;
        const dx = e.clientX - pointer.x;
        const dy = e.clientY - pointer.y;
        pointer.x = e.clientX;
        pointer.y = e.clientY;
        if (!pointer.dragged && Math.hypot(dx, dy) < 4) return;
        pointer.dragged = true;
        azimuth -= dx * 0.008;
        elevation = T.MathUtils.clamp(elevation + dy * 0.005, 0.25, 1.18);
      };
      onUp = (e: PointerEvent) => {
        if (!pointer || pointer.id !== e.pointerId) return;
        const clicked = !pointer.dragged;
        if (host.hasPointerCapture(e.pointerId)) host.releasePointerCapture(e.pointerId);
        pointer = null;
        if (!clicked) return;

        const rect = host.getBoundingClientRect();
        if (!rect.width || !rect.height) return;
        mouse.set(((e.clientX - rect.left) / rect.width) * 2 - 1, 1 - ((e.clientY - rect.top) / rect.height) * 2);
        raycaster.setFromCamera(mouse, camera);
        const hits = raycaster.intersectObjects(pickTargets, true);
        for (const hit of hits) {
          for (let cur: T.Object3D | null = hit.object; cur; cur = cur.parent) {
            if (typeof cur.userData?.obsId === "string" && cur.visible) {
              setSelectedId(cur.userData.obsId);
              return;
            }
          }
        }
      };
      onCancel = () => {
        pointer = null;
      };
      onContextLost = (e: Event) => {
        e.preventDefault();
        setWebglFailed(true);
      };

      host.addEventListener("pointerdown", onDown);
      host.addEventListener("pointermove", onMove);
      host.addEventListener("pointerup", onUp);
      host.addEventListener("pointercancel", onCancel);
      renderer.domElement.addEventListener("webglcontextlost", onContextLost);

      let lastTime = performance.now();

      const animate = (now: number) => {
        frame = requestAnimationFrame(animate);
        if (document.hidden) return;
        const dt = Math.min((now - lastTime) / 1000, 0.05);
        lastTime = now;
        const cur = latestRef.current;

        if (cur.visibleCount !== builtCount) {
          builtCount = cur.visibleCount;
          rebuildThread(builtCount);
        }

        if (!cur.reduced && !pointer) {
          azimuth += dt * 0.11;
        }

        camera.position.set(
          Math.sin(azimuth) * Math.cos(elevation) * distance,
          Math.sin(elevation) * distance + 0.4,
          Math.cos(azimuth) * Math.cos(elevation) * distance,
        );
        camera.lookAt(lookTarget);

        for (const slot of slots) {
          const shown = slot.index < cur.visibleCount;
          slot.group.visible = shown;
          if (!shown) continue;
          const isSel = slot.id === cur.selectedId;
          slot.ring.visible = isSel;
          const targetScale = isSel ? 1.18 : 1.0;
          slot.group.scale.setScalar(
            cur.reduced ? targetScale : T.MathUtils.lerp(slot.group.scale.x, targetScale, 0.16),
          );
          const bob = cur.reduced ? 0 : Math.sin(now * 0.0028 + slot.index * 0.9) * (isSel ? 0.032 : 0.01);
          slot.group.position.y = slot.baseY + (isSel ? 0.05 : 0) + bob;
          if (isSel) {
            slot.ringMat.opacity = cur.reduced ? 0.85 : 0.58 + 0.34 * (0.5 + 0.5 * Math.sin(now * 0.004));
          }
        }

        renderer!.render(scene, camera);
      };

      frame = requestAnimationFrame(animate);
      return cleanup;
    } catch {
      cleanup();
      setWebglFailed(true);
      return;
    }
  }, [consented, childObs, webglFailed]);

  const selectedObs = childObs.find((o) => o.id === selectedId) || childObs[visibleCount - 1] || null;
  const selectedMedia = selectedObs?.assets.find((a) => a.frames.length || a.kind === "image");
  const safePhotoUrl = selectedMedia?.frames[0]
    ? selectedObs?.original_media && !submissionView
      ? selectedMedia.frames[0].raw_url
      : selectedMedia.frames[0].safe_url
    : !submissionView && selectedObs?.original_media && selectedMedia?.kind === "image"
      ? selectedMedia.url
      : "";

  async function copyParentSummary() {
    if (!selectedObs) return;
    const talk = buildFamilyTalkCard(selectedObs);
    const actLabel = cleanActivityLabel(selectedObs.activity, selectedObs.title, selectedObs.notes);
    const lines = [
      `🌿【${child.name}的成长口袋小岛｜共珍藏 ${childObs.length} 个成长瞬间】`,
      "",
      `✨ 精选故事：${selectedObs.title}（${dateLabel(selectedObs.observed_at)} · ${actLabel}）`,
      selectedObs.analysis?.facts?.[0]?.text ? `👀 看见的瞬间：${selectedObs.analysis.facts[0].text}` : "",
      "",
      talk.copyText,
    ]
      .filter(Boolean)
      .join("\n");
    try {
      await navigator.clipboard.writeText(lines);
      setCopiedSummary(true);
      notice(`已复制「${child.name}」的家长共读摘要，可直接发给家长`);
      window.setTimeout(() => setCopiedSummary(false), 2200);
    } catch {
      notice("当前浏览器不支持自动复制", true);
    }
  }

  return (
    <div
      className="pocket-world-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={`${child.name} 的 3D 口袋成长世界`}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="pocket-world-shell">
        <header className="pocket-world-header">
          <div className="pocket-world-title">
            <span className="pocket-world-badge">
              <Sprout size={16} />
            </span>
            <div>
              <h2>{consented ? `${child.name} 的口袋成长世界` : "幼儿成长空间"}</h2>
              <small>
                {consented
                  ? `已珍藏 ${childObs.length} 件 3D 成长信物 · 拖动小岛旋转，轻点信物回看故事`
                  : "当前采集授权未生效，按隐私规范暂不展示个人档案"}
              </small>
            </div>
          </div>
          <div className="pocket-world-actions">
            {consented && (
              <button
                type="button"
                className="button primary"
                onClick={() => setMeetingOpen(true)}
              >
                <Users size={14} /> 个体成长观察会
              </button>
            )}
            {consented && selectedObs && (
              <button type="button" className="button" onClick={copyParentSummary}>
                {copiedSummary ? <Check size={14} /> : <Copy size={14} />}
                {copiedSummary ? "已复制共读摘要" : "复制家长共读摘要"}
              </button>
            )}
            {consented && (
              <button
                type="button"
                className="button"
                onClick={() => {
                  onClose();
                  onOpenArchive(child.id);
                }}
              >
                <Archive size={14} /> 完整档案盒
              </button>
            )}
            <button type="button" className="pocket-world-close" onClick={onClose} aria-label="关闭口袋世界">
              <X size={18} />
            </button>
          </div>
        </header>

        {!consented ? (
          <div className="pocket-world-empty-full">
            <Sprout size={32} />
            <strong>采集授权待确认</strong>
            <p>遵循幼儿隐私保护红线，仅对已授权且未撤回的幼儿呈现个人成长空间。</p>
          </div>
        ) : (
          <div className="pocket-world-body">
            <div className="pocket-world-stage">
              {webglFailed ? (
                <div className="pocket-world-fallback">
                  <Sparkles size={24} />
                  <p>当前设备使用卡片模式浏览成长信物</p>
                </div>
              ) : (
                <div className="pocket-world-canvas" ref={mountRef} />
              )}

              {childObs.length > 0 && (
                <div className="pocket-world-scrubber">
                  {childObs.length > 1 && (
                    <button
                      type="button"
                      className="pocket-play-btn"
                      aria-label={playing ? "暂停回放" : "播放成长轨迹"}
                      onClick={() => {
                        if (playing) {
                          setPlaying(false);
                        } else {
                          if (visibleCount >= childObs.length) {
                            setVisibleCount(1);
                            setSelectedId(childObs[0]?.id ?? null);
                          }
                          setPlaying(true);
                        }
                      }}
                    >
                      {playing ? <Pause size={14} /> : <Play size={14} />}
                    </button>
                  )}
                  <span className="pocket-scrub-label">时光生长</span>
                  {childObs.length > 1 ? (
                    <input
                      type="range"
                      min={1}
                      max={childObs.length}
                      value={visibleCount}
                      aria-label="成长信物时间回放"
                      onChange={(e) => {
                        const next = Number(e.target.value);
                        setPlaying(false);
                        setVisibleCount(next);
                        setSelectedId(childObs[next - 1]?.id ?? null);
                      }}
                    />
                  ) : null}
                  <strong>
                    {Math.min(visibleCount, childObs.length)} / {childObs.length} 件信物
                  </strong>
                </div>
              )}

              {childObs.length > 0 && (
                <div className="pocket-keepsake-pills" role="tablist" aria-label="成长信物列表">
                  {childObs.slice(0, visibleCount).map((obs, idx) => (
                    <button
                      key={obs.id}
                      type="button"
                      role="tab"
                      aria-selected={obs.id === selectedObs?.id}
                      className={obs.id === selectedObs?.id ? "active" : ""}
                      onClick={() => setSelectedId(obs.id)}
                    >
                      <em>{idx + 1}</em>
                      <span>{obs.title || obs.activity}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            <aside className="pocket-world-detail">
              {selectedObs ? (
                <>
                  <div className="pocket-detail-head">
                    <span className="tag green">
                      {cleanActivityLabel(selectedObs.activity, selectedObs.title, selectedObs.notes)}
                    </span>
                    <time>{dateLabel(selectedObs.observed_at, true)}</time>
                  </div>
                  <h3>{selectedObs.title}</h3>
                  {safePhotoUrl && (
                    <img
                      className="pocket-detail-photo"
                      src={safePhotoUrl}
                      alt={`${child.name}的成长瞬间`}
                      loading="lazy"
                    />
                  )}
                  {selectedObs.analysis?.facts?.[0]?.text && (
                    <div className="pocket-story-snippet">
                      <small>注意 · 真实发生</small>
                      <p>{selectedObs.analysis.facts[0].text}</p>
                    </div>
                  )}
                  {selectedObs.analysis?.interpretations && selectedObs.analysis.interpretations.length > 0 && (
                    <div className="pocket-clues-row">
                      {selectedObs.analysis.interpretations.slice(0, 4).map((it, idx) => (
                        <span key={`${it.clue}-${idx}`}>{it.clue}</span>
                      ))}
                    </div>
                  )}

                  <FamilyTalkCard observation={selectedObs} consented={consented} notice={notice} compact />

                  <button
                    type="button"
                    className="button primary pocket-open-story"
                    onClick={() => {
                      onClose();
                      onOpenObservation(selectedObs.id);
                    }}
                  >
                    查看完整学习故事与原始素材 <ArrowUpRight size={15} />
                  </button>
                </>
              ) : (
                <div className="pocket-world-empty-side">
                  <Sparkles size={24} />
                  <strong>这座小岛正等着第一颗新芽</strong>
                  <p>
                    {child.name} 暂时还没有已确认的观察记录。等你在教室里记录并确认第一条故事后，这里会自动长出 ta 的第一件 3D 成长信物。
                  </p>
                </div>
              )}
            </aside>
          </div>
        )}
      </div>
      {meetingOpen && (
        <ChildGrowthMeeting
          child={child}
          observations={observations}
          onOpenObservation={(obsId) => {
            setMeetingOpen(false);
            onClose();
            onOpenObservation(obsId);
          }}
          onClose={() => setMeetingOpen(false)}
          notice={notice}
        />
      )}
    </div>
  );
}
