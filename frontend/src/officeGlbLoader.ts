import * as T from "three";
import { GLTFLoader, type GLTF } from "three/addons/loaders/GLTFLoader.js";
import * as SkeletonUtils from "three/addons/utils/SkeletonUtils.js";

/**
 * Supported high-precision .glb hot-swap asset slots in the 3D classroom.
 * Drop matching .glb files into frontend/public/models/ (or run tools/generate_tripo_assets.py
 * / tools/rig_tripo_buddies.py) and manifest.json will automatically swap them in.
 */
export type GlbSlotId =
  | "plant"
  | "armchair"
  | "table_round"
  | "chair_kids"
  | "chair_studio"
  | "workstation_desk"
  | "lounge_chair"
  | "teepee_tent"
  | "piano"
  | "archive_books"
  | "archive_box_child"
  | "archive_box_teacher_green"
  | "archive_box_teacher_walnut"
  | "buddy_coordinator"
  | "buddy_media"
  | "buddy_notice"
  | "buddy_recognize"
  | "buddy_respond"
  | "buddy_assemble"
  | "buddy_daily"
  | "buddy_research"
  | "prop_art_table"
  | "prop_puzzle_scale"
  | "prop_art_easel"
  | "prop_play_kitchen"
  | "prop_blocks_bridge"
  | "prop_pikler_arch"
  | "prop_soft_climb"
  | "prop_outdoor_beam"
  | "prop_stepping_stones"
  | "prop_outdoor_slide"
  | "prop_ceiling_fan"
  | "prop_disc_lamp"
  | "prop_linear_lamp"
  | "prop_terrace_handle"
  | "prop_garden_pavilion"
  | "prop_garden_tree_airier"
  | "prop_planter_box"
  | "prop_courtyard_tree"
  | "prop_tea_table"
  | "prop_music_stand"
  | "playground_crawl"
  | "playground_purple_pod"
  | "playground_landing"
  | "playground_covered_bridge"
  | "playground_ivory_pod"
  | "playground_climb_tower"
  | "playground_slide"
  | "playground_leaf_deck"
  | "playground_ramp"
  | "playground_stairs"
  | "playground_balance_mound"
  | "prop_orienteering_punch"
  | "prop_orienteering_fingercard"
  | "prop_orienteering_flag";

export type GlbManifest = {
  version?: number;
  models: Partial<Record<GlbSlotId, string>>;
  animations?: Partial<Record<GlbSlotId, { idle?: string; walk?: string }>>;
};

export type GlbAnimController = {
  hasSkeleton: boolean;
  update: (dt: number, walking: boolean, working: boolean, reduced: boolean, seated?: boolean) => void;
  dispose: () => void;
};

export type MountGlbOptions = {
  /** Target vertical height in classroom meters (preferred for plants, buddies, chairs) */
  targetHeight?: number;
  /** Optional target max horizontal footprint (X/Z) in meters */
  targetWidth?: number;
  /** Optional Y rotation correction in radians */
  yawOffset?: number;
  /** Optional X rotation correction for assets exported on their side. */
  pitchOffset?: number;
  /** Independently fit the final vertical scale of a static architectural component. */
  fitHeight?: number;
  /** Match measured connection points on a static assembled asset. Components are X, Y and Z in meters. */
  fitSize?: readonly [number, number, number];
  /** Optional Y rotation override when the model is a Tripo-rigged skeletal GLB */
  riggedYawOffset?: number;
  /** Vertical placement offset after grounding bottom to y=0 */
  yOffset?: number;
  /** Whether this GLB casts dynamic shadows (disable on small repeated props like 12x kids chairs) */
  castShadow?: boolean;
  /** Optional subtle color tint multiplier (e.g. pastel box variants sharing one loaded GLB!) */
  tintHex?: number;
  /** Optional existing placeholder children to hide once GLB is mounted */
  placeholders?: T.Object3D[];
  /** Keep the procedural model when a generated asset does not fit the slot. */
  fits?: (size: T.Vector3) => boolean;
  /** Abort signal tied to OfficeScene3D unmount so late async loads never leak */
  signal?: AbortSignal;
  /** Optional callback after the normalized GLB root & optional skeletal AnimationMixer are attached */
  onMounted?: (root: T.Group, anim?: GlbAnimController) => void;
};

const NOOP_RAYCAST = () => {};
const loader = new GLTFLoader();
let manifestPromise: Promise<GlbManifest> | null = null;
const gltfPromises = new Map<string, Promise<GLTF | null>>();
const clipPromises = new Map<string, Promise<T.AnimationClip | null>>();

/** Fetch /models/manifest.json once per page session (zero 404s when empty!). */
export function loadGlbManifest(): Promise<GlbManifest> {
  if (!manifestPromise) {
    manifestPromise = fetch("/models/manifest.json", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : { models: {} }))
      .then((data) => {
        if (data && typeof data === "object" && data.models && typeof data.models === "object") {
          return data as GlbManifest;
        }
        return { models: {} };
      })
      .catch(() => ({ models: {} }));
  }
  return manifestPromise;
}

function loadGltfAsset(url: string): Promise<GLTF | null> {
  if (!gltfPromises.has(url)) {
    const p = new Promise<GLTF | null>((resolve) => {
      loader.load(
        url,
        (gltf) => {
          gltf.scene.traverse((obj) => {
            if (obj instanceof T.Mesh) {
              const isSkinned = (obj as T.SkinnedMesh).isSkinnedMesh === true;
              obj.castShadow = true;
              obj.receiveShadow = true;
              // Keep frustum culling ON for all static furniture/props; only SkinnedMesh disables it
              obj.frustumCulled = !isSkinned;
              // Never CPU-raycast high-poly GLB meshes (14k-26k tris each); lightweight hit-proxies handle picking!
              obj.raycast = NOOP_RAYCAST;
              const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
              for (const m of mats) {
                if (m instanceof T.MeshStandardMaterial) {
                  m.envMapIntensity = Math.min(m.envMapIntensity ?? 1, 0.72);
                  if (m.roughness < 0.18 && m.metalness < 0.25) {
                    m.roughness = 0.42;
                  }
                  for (const tex of [m.map, m.normalMap, m.roughnessMap, m.metalnessMap]) {
                    if (tex) tex.anisotropy = 2;
                  }
                  m.needsUpdate = true;
                }
              }
            }
          });
          resolve(gltf);
        },
        undefined,
        () => resolve(null),
      );
    });
    gltfPromises.set(url, p);
  }
  return gltfPromises.get(url)!;
}

/** Load ONLY the animation clip from an auxiliary animation GLB and immediately dispose its mesh/textures (0 VRAM!). */
function loadAnimationClipOnly(url: string): Promise<T.AnimationClip | null> {
  if (!clipPromises.has(url)) {
    const p = new Promise<T.AnimationClip | null>((resolve) => {
      loader.load(
        url,
        (gltf) => {
          const clip = gltf.animations[0] ?? null;
          gltf.scene.traverse((obj) => {
            if (obj instanceof T.Mesh) {
              obj.geometry?.dispose();
              const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
              for (const m of mats) {
                if (m && typeof m === "object") {
                  for (const key of ["map", "normalMap", "roughnessMap", "metalnessMap", "aoMap", "emissiveMap"] as const) {
                    const tex = (m as unknown as Record<string, T.Texture | null | undefined>)[key];
                    tex?.dispose();
                  }
                  m.dispose?.();
                }
              }
            }
          });
          resolve(clip);
        },
        undefined,
        () => resolve(null),
      );
    });
    clipPromises.set(url, p);
  }
  return clipPromises.get(url)!;
}

/**
 * Clone a loaded GLTF scene (preserving SkinnedMesh skeleton bindings via SkeletonUtils!),
 * normalize its physical scale in meters, center X/Z, and ground its lowest vertex cleanly at y = 0.
 */
function instantiateNormalized(
  gltf: GLTF,
  opts: MountGlbOptions,
): { wrapper: T.Group; clone: T.Object3D; hasSkeleton: boolean } {
  const wrapper = new T.Group();
  wrapper.name = "glb-normalized-wrapper";
  let hasSkeleton = gltf.animations.length > 0;
  if (!hasSkeleton) {
    gltf.scene.traverse((o) => {
      if ((o as T.SkinnedMesh).isSkinnedMesh) hasSkeleton = true;
    });
  }

  const clone = hasSkeleton ? SkeletonUtils.clone(gltf.scene) : gltf.scene.clone(true);
  const allowShadow = opts.castShadow ?? true;
  const tintColor = opts.tintHex !== undefined ? new T.Color(opts.tintHex) : null;
  clone.traverse((obj) => {
    if (obj instanceof T.Mesh) {
      obj.castShadow = allowShadow;
      obj.receiveShadow = true;
      obj.raycast = NOOP_RAYCAST;
      obj.frustumCulled = !((obj as T.SkinnedMesh).isSkinnedMesh === true);
      if (tintColor) {
        const applyTint = (m: T.Material) => {
          const clonedMat = m.clone();
          if (clonedMat instanceof T.MeshStandardMaterial) {
            clonedMat.color.multiply(tintColor);
            clonedMat.needsUpdate = true;
          }
          return clonedMat;
        };
        obj.material = Array.isArray(obj.material) ? obj.material.map(applyTint) : applyTint(obj.material);
      }
    }
  });
  const effectiveYaw =
    hasSkeleton && opts.riggedYawOffset !== undefined ? opts.riggedYawOffset : (opts.yawOffset ?? 0);
  if (effectiveYaw) clone.rotation.y = effectiveYaw;
  if (opts.pitchOffset) clone.rotation.x = opts.pitchOffset;

  clone.updateMatrixWorld(true);
  const box = new T.Box3().setFromObject(clone);
  const size = new T.Vector3();
  const center = new T.Vector3();
  box.getSize(size);
  box.getCenter(center);

  let scale = 1;
  if (opts.targetHeight && size.y > 0.0001) {
    scale = opts.targetHeight / size.y;
    if (opts.targetWidth) {
      const horiz = Math.max(size.x, size.z);
      if (horiz * scale > opts.targetWidth * 1.25) {
        scale = (opts.targetWidth * 1.25) / horiz;
      }
    }
  } else if (opts.targetWidth) {
    const horiz = Math.max(size.x, size.z);
    if (horiz > 0.0001) scale = opts.targetWidth / horiz;
  }

  clone.scale.multiplyScalar(scale);
  clone.position.set(
    -center.x * scale,
    -box.min.y * scale + (opts.yOffset ?? 0),
    -center.z * scale,
  );
  wrapper.add(clone);
  if (opts.fitSize) {
    const [x, y, z] = opts.fitSize;
    wrapper.scale.set(x / (size.x * scale), y / (size.y * scale), z / (size.z * scale));
  } else if (opts.fitHeight && size.y > 0.0001) {
    wrapper.scale.y = opts.fitHeight / (size.y * scale);
  }
  return { wrapper, clone, hasSkeleton };
}

/** Filter a shared Tripo animation clip down to quaternion rotation tracks so different buddy proportions never stretch! */
function toQuaternionOnlyClip(clip: T.AnimationClip, suffix: string): T.AnimationClip {
  const quatTracks = clip.tracks.filter((track) => track.name.endsWith(".quaternion"));
  return new T.AnimationClip(`${clip.name}_${suffix}`, clip.duration, quatTracks.length ? quatTracks : clip.tracks);
}

/**
 * Mount a high-precision .glb model into a classroom slot if registered in /models/manifest.json.
 * Automatically binds THREE.AnimationMixer with smooth idle <-> walk cross-fading AND real
 * axis-invariant skeletal seated workstation posture across all rigged Tripo3D buddies!
 */
export function mountGlbSlot(
  slot: GlbSlotId,
  container: T.Object3D,
  opts: MountGlbOptions = {},
): void {
  void loadGlbManifest().then(async (manifest) => {
    if (opts.signal?.aborted) return;
    const url = manifest.models?.[slot];
    if (!url) return;
    const gltf = await loadGltfAsset(url);
    if (!gltf || opts.signal?.aborted) return;

    const { wrapper, clone, hasSkeleton } = instantiateNormalized(gltf, opts);
    if (opts.fits && !opts.fits(new T.Box3().setFromObject(wrapper).getSize(new T.Vector3()))) return;

    let animController: GlbAnimController | undefined;
    if (hasSkeleton) {
      const mixer = new T.AnimationMixer(clone);
      let idleAction: T.AnimationAction | null = null;
      let walkAction: T.AnimationAction | null = null;
      let currentMode: "idle" | "walk" = "idle";

      const bindIdleClip = (clip: T.AnimationClip, stripPos: boolean) => {
        const finalClip = stripPos ? toQuaternionOnlyClip(clip, "qidle") : clip;
        idleAction = mixer.clipAction(finalClip);
        idleAction.setLoop(T.LoopRepeat, Infinity);
        idleAction.play();
        mixer.update(0.15);
      };

      if (gltf.animations.length > 0) {
        bindIdleClip(gltf.animations[0], false);
      } else {
        const idleUrl = manifest.animations?.[slot]?.idle;
        if (idleUrl) {
          const sharedIdle = await loadAnimationClipOnly(idleUrl);
          if (opts.signal?.aborted) return;
          if (sharedIdle) bindIdleClip(sharedIdle, true);
        }
      }

      // Asynchronously load ONLY the walk animation track (disposes duplicate mesh/textures -> 0 extra VRAM!)
      const walkUrl = manifest.animations?.[slot]?.walk;
      if (walkUrl) {
        const stripWalkPos = gltf.animations.length === 0;
        void loadAnimationClipOnly(walkUrl).then((walkClip) => {
          if (!walkClip || opts.signal?.aborted) return;
          const finalWalk = stripWalkPos ? toQuaternionOnlyClip(walkClip, "qwalk") : walkClip;
          walkAction = mixer.clipAction(finalWalk);
          walkAction.setLoop(T.LoopRepeat, Infinity);
          if (currentMode === "walk") {
            walkAction.reset().play();
            idleAction?.crossFadeTo(walkAction, 0.28, true);
          }
        });
      }

      // Discover key humanoid biped bones for smooth axis-invariant seated workstation posture
      const bones: Record<string, T.Object3D | undefined> = {};
      const wantedBones = new Set([
        "Hip",
        "Pelvis",
        "L_Thigh",
        "R_Thigh",
        "L_Calf",
        "R_Calf",
        "Spine01",
        "Spine02",
        "Head",
        "L_Upperarm",
        "R_Upperarm",
        "L_Forearm",
        "R_Forearm",
      ]);
      clone.traverse((obj) => {
        if (wantedBones.has(obj.name) && !bones[obj.name]) {
          bones[obj.name] = obj;
        }
      });

      // Auto-verify character facing direction in wrapper origin space BEFORE mounting to container!
      wrapper.updateMatrixWorld(true);
      const tmpL = new T.Vector3();
      const tmpR = new T.Vector3();
      const tmpUp = new T.Vector3(0, 1, 0);
      if (bones.L_Thigh && bones.R_Thigh) {
        bones.L_Thigh.getWorldPosition(tmpL);
        bones.R_Thigh.getWorldPosition(tmpR);
        const rVec = tmpR.sub(tmpL);
        rVec.y = 0;
        if (rVec.lengthSq() > 1e-6) {
          rVec.normalize();
          const forwardVec = new T.Vector3().crossVectors(tmpUp, rVec).normalize();
          const curYaw = Math.atan2(forwardVec.x, forwardVec.z);
          if (Math.abs(curYaw) > 0.15) {
            clone.rotation.y -= curYaw;
            clone.updateMatrixWorld(true);
            const b2 = new T.Box3().setFromObject(clone);
            const c2 = new T.Vector3();
            b2.getCenter(c2);
            clone.position.x -= c2.x;
            clone.position.z -= c2.z;
          }
        }
      }

      // Reusable scratch math objects (0 per-frame GC allocations!)
      const charBendAxis = new T.Vector3(1, 0, 0); // Character-left axis (+X when facing +Z): -angle swings forward, +angle swings down!
      const charYawAxis = new T.Vector3(0, 1, 0);
      const wrapQuat = new T.Quaternion();
      const parentWorldQ = new T.Quaternion();
      const parentRelQ = new T.Quaternion();
      const parentRelInvQ = new T.Quaternion();
      const deltaWorldQ = new T.Quaternion();
      const deltaLocalQ = new T.Quaternion();
      // Calibrated for chibi vinyl proportions so pelvis/skirt sits cleanly ON TOP of the 0.43m chair cushion & clears the backrest with ZERO clipping!
      const sitDropMeters = 0.025;
      const sitForwardMeters = 0.065;
      let seatBlend = 0;
      let workPhase = Math.random() * Math.PI * 2;

      const applyWrapperAxisDelta = (bone: T.Object3D | undefined, axis: T.Vector3, angle: number) => {
        if (!bone || !bone.parent || Math.abs(angle) < 1e-4) return;
        bone.parent.getWorldQuaternion(parentWorldQ);
        // Convert parent world quaternion into wrapper-local frame
        parentRelQ.copy(wrapQuat).invert().multiply(parentWorldQ);
        parentRelInvQ.copy(parentRelQ).invert();
        deltaWorldQ.setFromAxisAngle(axis, angle);
        deltaLocalQ.copy(parentRelInvQ).multiply(deltaWorldQ).multiply(parentRelQ);
        bone.quaternion.premultiply(deltaLocalQ);
        bone.updateMatrixWorld(true);
      };

      animController = {
        hasSkeleton: true,
        update(dt, walking, working, reduced, seated = false) {
          const safeDt = Math.min(dt, 0.05);
          const nextMode: "idle" | "walk" = walking && walkAction ? "walk" : "idle";
          if (nextMode !== currentMode) {
            currentMode = nextMode;
            if (nextMode === "walk" && walkAction) {
              walkAction.enabled = true;
              walkAction.reset().play();
              idleAction?.crossFadeTo(walkAction, 0.24, true);
            } else if (walkAction && idleAction) {
              idleAction.enabled = true;
              idleAction.reset().play();
              walkAction.crossFadeTo(idleAction, 0.28, true);
            }
          }
          if (!reduced) {
            const speed = nextMode === "walk" ? 1.15 : working ? 1.18 : 0.85;
            mixer.update(safeDt * speed);
            workPhase += safeDt * (working ? 4.8 : 1.7);
          }

          // Smoothly blend standing <-> seated workstation pose (elevated on cushion + shifted forward clear of backrest!)
          const targetSit = seated && !walking ? 1 : 0;
          seatBlend = reduced ? targetSit : seatBlend + (targetSit - seatBlend) * Math.min(1, safeDt * 10);
          wrapper.position.y = sitDropMeters * seatBlend;
          wrapper.position.z = sitForwardMeters * seatBlend;

          if (seatBlend > 0.005) {
            wrapper.updateMatrixWorld(true);
            wrapper.getWorldQuaternion(wrapQuat);
            const s = seatBlend;
            const typeWave = reduced ? 0 : Math.sin(workPhase);
            const typeAlt = reduced ? 0 : Math.cos(workPhase * 0.85);

            // 1) Legs: thighs swing forward (-72 deg) over the front edge of the seat cushion, calves hang straight down (+72 deg)
            applyWrapperAxisDelta(bones.L_Thigh, charBendAxis, -1.26 * s);
            applyWrapperAxisDelta(bones.R_Thigh, charBendAxis, -1.26 * s);
            applyWrapperAxisDelta(bones.L_Calf, charBendAxis, 1.24 * s);
            applyWrapperAxisDelta(bones.R_Calf, charBendAxis, 1.24 * s);

            // 2) Subtle engaged forward torso & head tilt toward laptop / notebook
            applyWrapperAxisDelta(bones.Spine01, charBendAxis, (working ? 0.12 : 0.06) * s);
            applyWrapperAxisDelta(bones.Head, charBendAxis, (working ? 0.14 + typeWave * 0.035 : 0.05) * s);
            if (!reduced) {
              applyWrapperAxisDelta(bones.Head, charYawAxis, typeAlt * (working ? 0.09 : 0.06) * s);
            }

            // 3) Arms: upper arms forward onto desk, forearms bent to typing/writing posture
            applyWrapperAxisDelta(bones.L_Upperarm, charBendAxis, (-0.54 + (working ? typeWave * 0.05 : 0)) * s);
            applyWrapperAxisDelta(bones.R_Upperarm, charBendAxis, (-0.56 - (working ? typeAlt * 0.06 : 0)) * s);
            applyWrapperAxisDelta(bones.L_Forearm, charBendAxis, (-0.70 + (working ? typeAlt * 0.08 : 0)) * s);
            applyWrapperAxisDelta(bones.R_Forearm, charBendAxis, (-0.74 + (working ? typeWave * 0.09 : 0)) * s);
          }
        },
        dispose() {
          mixer.stopAllAction();
          mixer.uncacheRoot(clone);
        },
      };
    }

    if (opts.placeholders) {
      for (const p of opts.placeholders) p.visible = false;
    }
    container.add(wrapper);
    opts.onMounted?.(wrapper, animController);
  });
}
