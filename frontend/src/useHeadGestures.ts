import { useCallback, useEffect, useRef, useState } from "react";
import type { VrHeadOffset } from "./OfficeScene3D";

export type HeadGestureType = "nod" | "tilt_up" | "shake" | "turn_left" | "turn_right";

export type HeadGestureEvent = {
  type: HeadGestureType;
  label: string;
  at: number;
};

export type TiltUpDwell = {
  progress: number;
} | null;

export type CameraTrackPhase = "off" | "starting" | "calibrating" | "locked" | "error";

export type HeadMotionFeedback = {
  x: number; // normalized [-1, 1]: left -, right +
  y: number; // normalized [-1, 1]: down -, up +
  confidence: number; // 0..1
  direction: "center" | "left" | "right" | "down" | "up";
  nodArmed: boolean;
  label: string;
};

type Options = {
  enabled: boolean;
  cameraEnabled: boolean;
  overviewMode: boolean;
  paused: boolean;
  vrHeadOffsetRef?: React.MutableRefObject<VrHeadOffset>;
  previewCanvasRef?: React.RefObject<HTMLCanvasElement | null>;
  onNod: () => void;
  onTiltUp: () => void;
  onShake: () => void;
  onCameraError: (message: string) => void;
  onCameraStopped: () => void;
};

type Sample = { t: number; x: number; y: number };

// Processing grid dimensions (mirrored natural view: turning head left -> x decreases)
const PROC_W = 96;
const PROC_H = 72;
const PATCH_R = 11; // 23x23 face feature patch (covers eyes + eyebrows + nose bridge)
const PATCH_S = PATCH_R * 2 + 1;
const PATCH_LEN = PATCH_S * PATCH_S;

// Sensitivity: on 96x72 frame, turning head ~15-20 deg shifts eyes/nose ~4-6 px
const SPAN_X = 6.2;
const SPAN_Y = 4.8;

// Gesture thresholds (calibrated for smooth, responsive hands-free interaction)
const NOD_DOWN_CAM = -0.26;
const NOD_RETURN_CAM = -0.07;
const NOD_DOWN_POINTER = -0.14;
const NOD_RETURN_POINTER = -0.045;
const TILT_UP_THRESHOLD = 0.28;
const TILT_UP_POINTER = 0.16;
const TILT_UP_DWELL_MS = 760;
const SHAKE_PEAK = 0.34;
const GESTURE_COOLDOWN_MS = 1350;

function extractPatch(
  gray: Float32Array,
  w: number,
  h: number,
  cx: number,
  cy: number,
  out: Float32Array,
): number {
  const x0 = Math.max(0, Math.min(w - PATCH_S, Math.round(cx) - PATCH_R));
  const y0 = Math.max(0, Math.min(h - PATCH_S, Math.round(cy) - PATCH_R));
  let sum = 0;
  let k = 0;
  for (let py = 0; py < PATCH_S; py++) {
    const row = (y0 + py) * w + x0;
    for (let px = 0; px < PATCH_S; px++) {
      const v = gray[row + px];
      out[k++] = v;
      sum += v;
    }
  }
  const mean = sum / PATCH_LEN;
  let energy = 0;
  for (let i = 0; i < PATCH_LEN; i++) {
    const d = out[i] - mean;
    out[i] = d;
    energy += d * d;
  }
  const norm = Math.sqrt(energy);
  if (norm > 1e-4) {
    const inv = 1 / norm;
    for (let i = 0; i < PATCH_LEN; i++) out[i] *= inv;
  }
  return norm;
}

function patchCorrelation(
  gray: Float32Array,
  w: number,
  x0: number,
  y0: number,
  template: Float32Array,
): number {
  let sum = 0;
  for (let py = 0; py < PATCH_S; py++) {
    const row = (y0 + py) * w + x0;
    for (let px = 0; px < PATCH_S; px++) {
      sum += gray[row + px];
    }
  }
  const mean = sum / PATCH_LEN;
  let dot = 0;
  let energy = 0;
  let k = 0;
  for (let py = 0; py < PATCH_S; py++) {
    const row = (y0 + py) * w + x0;
    for (let px = 0; px < PATCH_S; px++) {
      const d = gray[row + px] - mean;
      energy += d * d;
      dot += d * template[k++];
    }
  }
  return energy > 1e-3 ? dot / Math.sqrt(energy) : 0;
}

function matchTemplateZNCC(
  gray: Float32Array,
  w: number,
  h: number,
  template: Float32Array,
  centerX: number,
  centerY: number,
  radiusX: number,
  radiusY: number,
): { x: number; y: number; score: number } {
  const minX = Math.max(0, Math.round(centerX - radiusX) - PATCH_R);
  const maxX = Math.min(w - PATCH_S, Math.round(centerX + radiusX) - PATCH_R);
  const minY = Math.max(0, Math.round(centerY - radiusY) - PATCH_R);
  const maxY = Math.min(h - PATCH_S, Math.round(centerY + radiusY) - PATCH_R);

  // Pass 1: fast stride-2 search
  let bestX = Math.max(minX, Math.min(maxX, Math.round(centerX) - PATCH_R));
  let bestY = Math.max(minY, Math.min(maxY, Math.round(centerY) - PATCH_R));
  let bestScore = -2;

  for (let y0 = minY; y0 <= maxY; y0 += 2) {
    for (let x0 = minX; x0 <= maxX; x0 += 2) {
      const s = patchCorrelation(gray, w, x0, y0, template);
      if (s > bestScore) {
        bestScore = s;
        bestX = x0;
        bestY = y0;
      }
    }
  }

  // Pass 2: stride-1 refinement around peak
  const rx0 = Math.max(minX, bestX - 2);
  const rx1 = Math.min(maxX, bestX + 2);
  const ry0 = Math.max(minY, bestY - 2);
  const ry1 = Math.min(maxY, bestY + 2);
  for (let y0 = ry0; y0 <= ry1; y0++) {
    for (let x0 = rx0; x0 <= rx1; x0++) {
      const s = patchCorrelation(gray, w, x0, y0, template);
      if (s > bestScore) {
        bestScore = s;
        bestX = x0;
        bestY = y0;
      }
    }
  }

  // Sub-pixel parabolic refinement for silky smooth Vision Pro motion
  let subX = bestX;
  let subY = bestY;
  if (bestX > minX && bestX < maxX) {
    const sl = patchCorrelation(gray, w, bestX - 1, bestY, template);
    const sr = patchCorrelation(gray, w, bestX + 1, bestY, template);
    const denom = sl - 2 * bestScore + sr;
    if (Math.abs(denom) > 1e-4) {
      subX += Math.max(-0.5, Math.min(0.5, (0.5 * (sl - sr)) / denom));
    }
  }
  if (bestY > minY && bestY < maxY) {
    const su = patchCorrelation(gray, w, bestX, bestY - 1, template);
    const sd = patchCorrelation(gray, w, bestX, bestY + 1, template);
    const denom = su - 2 * bestScore + sd;
    if (Math.abs(denom) > 1e-4) {
      subY += Math.max(-0.5, Math.min(0.5, (0.5 * (su - sd)) / denom));
    }
  }

  return { x: subX + PATCH_R, y: subY + PATCH_R, score: bestScore };
}

/** Pick highest-contrast facial feature anchor (eyes + nose bridge) inside central portrait zone */
function locateFaceFeatureAnchor(gray: Float32Array, w: number, h: number): { x: number; y: number } {
  let bestX = Math.round(w * 0.5);
  let bestY = Math.round(h * 0.44);
  let bestMetric = -1;

  for (let cy = Math.round(h * 0.28); cy <= Math.round(h * 0.62); cy += 3) {
    for (let cx = Math.round(w * 0.32); cx <= Math.round(w * 0.68); cx += 3) {
      let edgeEnergy = 0;
      for (let py = -8; py <= 8; py += 2) {
        const row = (cy + py) * w;
        for (let px = -8; px <= 8; px += 2) {
          const i = row + cx + px;
          const gx = Math.abs(gray[i + 1] - gray[i - 1]);
          const gy = Math.abs(gray[i + w] - gray[i - w]);
          edgeEnergy += gx + gy * 1.25; // Eyes & eyebrows have strong vertical contrast
        }
      }
      // Strong center-portrait prior so background edges don't win over the user's face
      const dist = Math.hypot((cx - w * 0.5) / (w * 0.26), (cy - h * 0.44) / (h * 0.24));
      const metric = edgeEnergy * Math.max(0.25, 1.3 - dist * 0.65);
      if (metric > bestMetric) {
        bestMetric = metric;
        bestX = cx;
        bestY = cy;
      }
    }
  }
  return { x: bestX, y: bestY };
}

function buildMotionLabel(x: number, y: number, nodArmed: boolean): { direction: HeadMotionFeedback["direction"]; label: string } {
  if (nodArmed) return { direction: "down", label: "↓ 检测到点头 · 抬头回正即翻页" };
  if (y > 0.26 && Math.abs(x) < 0.55) return { direction: "up", label: `↑ 抬头中 ${Math.round(Math.min(1, y) * 100)}%` };
  if (y < -0.22 && Math.abs(x) < 0.55) return { direction: "down", label: "↓ 轻点头中…" };
  if (x < -0.2) return { direction: "left", label: `← 左转 ${Math.round(Math.min(1, Math.abs(x)) * 100)}%` };
  if (x > 0.2) return { direction: "right", label: `右转 ${Math.round(Math.min(1, Math.abs(x)) * 100)}% →` };
  return { direction: "center", label: "正中已锁定 · 转头/点头即可控" };
}

/**
 * Real-time Vision Pro Head-Rotation & Gesture Engine.
 * Uses Zero-Mean Normalized Cross-Correlation (ZNCC) on the user's eyes/nose template
 * fused with frame-to-frame optical patch tracking so PURE HEAD ROTATION (yaw) & NODDING (pitch)
 * respond immediately and accurately regardless of room walls or lighting!
 */
export function useHeadGestures({
  enabled,
  cameraEnabled,
  overviewMode,
  paused,
  vrHeadOffsetRef,
  previewCanvasRef,
  onNod,
  onTiltUp,
  onShake,
  onCameraError,
  onCameraStopped,
}: Options) {
  const [cameraPhase, setCameraPhase] = useState<CameraTrackPhase>("off");
  const [reticle, setReticle] = useState({ x: 0, y: 0 });
  const [feedback, setFeedback] = useState<HeadMotionFeedback>({
    x: 0,
    y: 0,
    confidence: 0,
    direction: "center",
    nodArmed: false,
    label: "移动视线或开启摄像头头动",
  });
  const [tiltUpDwell, setTiltUpDwell] = useState<TiltUpDwell>(null);
  const [lastGesture, setLastGesture] = useState<HeadGestureEvent | null>(null);

  const recenterSignalRef = useRef(0);
  const historyRef = useRef<Sample[]>([]);
  const cooldownUntilRef = useRef(0);
  const nodPeakAtRef = useRef(0);
  const tiltUpSinceRef = useRef(0);
  const uiTickRef = useRef(0);

  const callbacksRef = useRef({ onNod, onTiltUp, onShake, onCameraError, onCameraStopped });
  callbacksRef.current = { onNod, onTiltUp, onShake, onCameraError, onCameraStopped };
  const stateRef = useRef({ enabled, paused, overviewMode, cameraEnabled });
  stateRef.current = { enabled, paused, overviewMode, cameraEnabled };

  const emitGesture = useCallback((type: HeadGestureType, label: string) => {
    setLastGesture({ type, label, at: Date.now() });
  }, []);

  useEffect(() => {
    if (!lastGesture) return;
    const timer = window.setTimeout(() => {
      setLastGesture((prev) => (prev && prev.at === lastGesture.at ? null : prev));
    }, 2000);
    return () => window.clearTimeout(timer);
  }, [lastGesture]);

  const recenter = useCallback(() => {
    recenterSignalRef.current += 1;
    historyRef.current = [];
    nodPeakAtRef.current = 0;
    tiltUpSinceRef.current = 0;
    setTiltUpDwell(null);
    setReticle({ x: 0, y: 0 });
    setFeedback({
      x: 0,
      y: 0,
      confidence: 1,
      direction: "center",
      nodArmed: false,
      label: "已重新回正中心 ✓",
    });
    if (vrHeadOffsetRef?.current) {
      vrHeadOffsetRef.current.yaw = 0;
      vrHeadOffsetRef.current.pitch = 0;
    }
  }, [vrHeadOffsetRef]);

  /** Unified head-pose processor (used by Webcam ZNCC+Flow, Gyroscope, and Pointer Gaze) */
  const processSample = useCallback(
    (
      nx: number,
      ny: number,
      nowMs: number,
      allowGestures = true,
      source: "camera" | "gyro" | "pointer" = "camera",
      confidence = 1,
    ) => {
      const clampedX = Math.max(-1, Math.min(1, nx));
      const clampedY = Math.max(-1, Math.min(1, ny));

      // Drive 3D Vision Pro classroom camera smoothly
      if (vrHeadOffsetRef?.current && !stateRef.current.overviewMode) {
        vrHeadOffsetRef.current.yaw = clampedX * 0.46;
        vrHeadOffsetRef.current.pitch = clampedY * 0.25;
      }

      const nodDownTh = source === "pointer" ? NOD_DOWN_POINTER : NOD_DOWN_CAM;
      const nodReturnTh = source === "pointer" ? NOD_RETURN_POINTER : NOD_RETURN_CAM;
      const tiltUpTh = source === "pointer" ? TILT_UP_POINTER : TILT_UP_THRESHOLD;

      const isNodArmed = nodPeakAtRef.current > 0 && nowMs - nodPeakAtRef.current <= 850;
      if (nowMs - uiTickRef.current > 45) {
        uiTickRef.current = nowMs;
        const rx = Number(clampedX.toFixed(2));
        const ry = Number(clampedY.toFixed(2));
        setReticle({ x: rx, y: ry });
        const motion = buildMotionLabel(rx, ry, isNodArmed);
        setFeedback({
          x: rx,
          y: ry,
          confidence,
          direction: motion.direction,
          nodArmed: isNodArmed,
          label: motion.label,
        });
      }

      if (!allowGestures || !stateRef.current.enabled || stateRef.current.paused) {
        if (tiltUpSinceRef.current) {
          tiltUpSinceRef.current = 0;
          setTiltUpDwell(null);
        }
        return;
      }

      const history = historyRef.current;
      history.push({ t: nowMs, x: clampedX, y: clampedY });
      while (history.length && nowMs - history[0].t > 920) {
        history.shift();
      }

      if (nowMs < cooldownUntilRef.current) {
        if (tiltUpSinceRef.current) {
          tiltUpSinceRef.current = 0;
          setTiltUpDwell(null);
        }
        return;
      }

      // 1) NOD detection: dip down past threshold, then rise back toward neutral within 850ms
      if (clampedY < nodDownTh && Math.abs(clampedX) < 0.6) {
        nodPeakAtRef.current = nowMs;
      } else if (
        nodPeakAtRef.current > 0 &&
        nowMs - nodPeakAtRef.current <= 850 &&
        clampedY > nodReturnTh
      ) {
        nodPeakAtRef.current = 0;
        tiltUpSinceRef.current = 0;
        setTiltUpDwell(null);
        cooldownUntilRef.current = nowMs + GESTURE_COOLDOWN_MS;
        history.length = 0;
        callbacksRef.current.onNod();
        return;
      } else if (nodPeakAtRef.current > 0 && nowMs - nodPeakAtRef.current > 900) {
        nodPeakAtRef.current = 0;
      }

      // 2) TILT UP dwell (~0.76s looking upward) -> toggle voice guide
      if (clampedY > tiltUpTh && Math.abs(clampedX) < 0.55) {
        if (!tiltUpSinceRef.current) tiltUpSinceRef.current = nowMs;
        const progress = Math.min(1, (nowMs - tiltUpSinceRef.current) / TILT_UP_DWELL_MS);
        if (progress >= 1) {
          tiltUpSinceRef.current = 0;
          setTiltUpDwell(null);
          cooldownUntilRef.current = nowMs + GESTURE_COOLDOWN_MS + 350;
          history.length = 0;
          callbacksRef.current.onTiltUp();
          return;
        }
        setTiltUpDwell({ progress });
      } else if (tiltUpSinceRef.current) {
        tiltUpSinceRef.current = 0;
        setTiltUpDwell(null);
      }

      // 3) SHAKE detection: crisp left-to-right or right-to-left reversal within 720ms
      if (history.length >= 6) {
        let minX = 1;
        let maxX = -1;
        let minT = 0;
        let maxT = 0;
        for (const s of history) {
          if (nowMs - s.t > 720) continue;
          if (s.x < minX) {
            minX = s.x;
            minT = s.t;
          }
          if (s.x > maxX) {
            maxX = s.x;
            maxT = s.t;
          }
        }
        if (
          minX < -SHAKE_PEAK &&
          maxX > SHAKE_PEAK &&
          Math.abs(maxT - minT) > 130 &&
          Math.abs(maxT - minT) < 640 &&
          Math.abs(clampedX) < 0.28
        ) {
          cooldownUntilRef.current = nowMs + GESTURE_COOLDOWN_MS + 350;
          history.length = 0;
          nodPeakAtRef.current = 0;
          tiltUpSinceRef.current = 0;
          setTiltUpDwell(null);
          callbacksRef.current.onShake();
        }
      }
    },
    [vrHeadOffsetRef],
  );

  // Source A: Real-Time Mirrored Webcam ZNCC + Optical Flow Tracker (100% local, zero upload!)
  useEffect(() => {
    if (!cameraEnabled) {
      setCameraPhase("off");
      setTiltUpDwell(null);
      return;
    }

    let cancelled = false;
    let stream: MediaStream | null = null;
    let rafId = 0;
    const video = document.createElement("video");
    video.muted = true;
    video.playsInline = true;
    video.autoplay = true;
    video.width = 320;
    video.height = 240;
    // Keep video mounted invisibly in DOM so Safari/macOS WebKit continuously decodes frames at 30fps
    Object.assign(video.style, {
      position: "fixed",
      left: "-9999px",
      top: "0",
      width: "2px",
      height: "2px",
      opacity: "0",
      pointerEvents: "none",
    });
    document.body.appendChild(video);

    const procCanvas = document.createElement("canvas");
    procCanvas.width = PROC_W;
    procCanvas.height = PROC_H;
    const procCtx = procCanvas.getContext("2d", { willReadFrequently: true });

    const curGray = new Float32Array(PROC_W * PROC_H);
    const anchorTemplate = new Float32Array(PATCH_LEN);
    const prevTemplate = new Float32Array(PATCH_LEN);

    let warmupFrames = 0;
    let calibrated = false;
    let seenRecenter = recenterSignalRef.current;
    let anchorX = PROC_W * 0.5;
    let anchorY = PROC_H * 0.44;
    let trackX = anchorX;
    let trackY = anchorY;
    let smoothNx = 0;
    let smoothNy = 0;
    let lastTick = 0;
    let lowScoreStreak = 0;

    setCameraPhase("starting");

    async function startCamera() {
      try {
        if (!navigator.mediaDevices?.getUserMedia) {
          throw new Error("当前浏览器不支持摄像头头动追踪");
        }
        stream = await navigator.mediaDevices.getUserMedia({
          video: { width: { ideal: 320 }, height: { ideal: 240 }, facingMode: "user" },
          audio: false,
        });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        video.srcObject = stream;
        await video.play();
        if (cancelled) return;
        callbacksRef.current.onCameraError("");
        setCameraPhase("calibrating");

        const drawMiniMirror = (
          conf: number,
          nx: number,
          ny: number,
          isCalibrated: boolean,
        ) => {
          const preview = previewCanvasRef?.current;
          if (!preview) return;
          const pctx = preview.getContext("2d");
          if (!pctx) return;
          const pw = preview.width;
          const ph = preview.height;

          // Draw mirrored live camera feed
          pctx.save();
          pctx.translate(pw, 0);
          pctx.scale(-1, 1);
          pctx.drawImage(video, 0, 0, pw, ph);
          pctx.restore();

          // Subtle liquid-glass tint overlay
          pctx.fillStyle = "rgba(10, 22, 26, 0.14)";
          pctx.fillRect(0, 0, pw, ph);

          const ax = (anchorX / PROC_W) * pw;
          const ay = (anchorY / PROC_H) * ph;
          const tx = (trackX / PROC_W) * pw;
          const ty = (trackY / PROC_H) * ph;
          const boxW = (PATCH_S / PROC_W) * pw * 1.18;
          const boxH = (PATCH_S / PROC_H) * ph * 1.18;

          // Center anchor crosshair
          pctx.strokeStyle = "rgba(255, 255, 255, 0.42)";
          pctx.lineWidth = 1;
          pctx.beginPath();
          pctx.arc(ax, ay, 4, 0, Math.PI * 2);
          pctx.stroke();

          if (!isCalibrated) {
            pctx.strokeStyle = "rgba(255, 224, 140, 0.9)";
            pctx.lineWidth = 1.5;
            pctx.strokeRect(ax - boxW / 2, ay - boxH / 2, boxW, boxH);
            return;
          }

          // Motion vector arrow from anchor -> tracked eyes/nose
          const vecLen = Math.hypot(tx - ax, ty - ay);
          if (vecLen > 2.2) {
            pctx.strokeStyle = "#8cf8d4";
            pctx.lineWidth = 2;
            pctx.beginPath();
            pctx.moveTo(ax, ay);
            pctx.lineTo(tx, ty);
            pctx.stroke();
          }

          // Glowing Face ID / Vision Pro corner-bracket lock box around tracked eyes/nose
          const activeColor =
            Math.abs(nx) > 0.45 || Math.abs(ny) > 0.35
              ? "#7cf9cf"
              : conf > 0.55
                ? "rgba(255, 255, 255, 0.92)"
                : "rgba(255, 210, 130, 0.85)";
          pctx.strokeStyle = activeColor;
          pctx.lineWidth = 2;
          const bx = tx - boxW / 2;
          const by = ty - boxH / 2;
          const cl = 8;
          pctx.beginPath();
          // Top-left
          pctx.moveTo(bx, by + cl); pctx.lineTo(bx, by); pctx.lineTo(bx + cl, by);
          // Top-right
          pctx.moveTo(bx + boxW - cl, by); pctx.lineTo(bx + boxW, by); pctx.lineTo(bx + boxW, by + cl);
          // Bottom-left
          pctx.moveTo(bx, by + boxH - cl); pctx.lineTo(bx, by + boxH); pctx.lineTo(bx + cl, by + boxH);
          // Bottom-right
          pctx.moveTo(bx + boxW - cl, by + boxH); pctx.lineTo(bx + boxW, by + boxH); pctx.lineTo(bx + boxW, by + boxH - cl);
          pctx.stroke();

          // Live tracked center dot
          pctx.fillStyle = "#8cf8d4";
          pctx.beginPath();
          pctx.arc(tx, ty, 3, 0, Math.PI * 2);
          pctx.fill();
        };

        const tick = (nowMs: number) => {
          if (cancelled) return;
          rafId = requestAnimationFrame(tick);
          if (!procCtx || nowMs - lastTick < 32 || video.readyState < 2) return;
          lastTick = nowMs;

          // Draw mirrored grayscale frame onto 96x72 buffer
          procCtx.save();
          procCtx.translate(PROC_W, 0);
          procCtx.scale(-1, 1);
          procCtx.drawImage(video, 0, 0, PROC_W, PROC_H);
          procCtx.restore();

          const img = procCtx.getImageData(0, 0, PROC_W, PROC_H).data;
          let avgLuma = 0;
          for (let i = 0, p = 0; i < curGray.length; i++, p += 4) {
            const luma = img[p] * 0.299 + img[p + 1] * 0.587 + img[p + 2] * 0.114;
            curGray[i] = luma;
            avgLuma += luma;
          }
          avgLuma /= curGray.length;

          // Manual recenter requested
          if (recenterSignalRef.current !== seenRecenter) {
            seenRecenter = recenterSignalRef.current;
            calibrated = false;
            warmupFrames = 8; // immediate re-capture
            setCameraPhase("calibrating");
          }

          // Warm up ~10 frames so webcam auto-exposure stabilizes before locking face template
          if (!calibrated) {
            warmupFrames += 1;
            if (warmupFrames < 10 || avgLuma < 14) {
              drawMiniMirror(0, 0, 0, false);
              return;
            }
            const found = locateFaceFeatureAnchor(curGray, PROC_W, PROC_H);
            anchorX = found.x;
            anchorY = found.y;
            trackX = anchorX;
            trackY = anchorY;
            extractPatch(curGray, PROC_W, PROC_H, anchorX, anchorY, anchorTemplate);
            prevTemplate.set(anchorTemplate);
            smoothNx = 0;
            smoothNy = 0;
            lowScoreStreak = 0;
            calibrated = true;
            setCameraPhase("locked");
            drawMiniMirror(1, 0, 0, true);
            return;
          }

          // 1) Absolute ZNCC match against calibrated frontal face template (zero drift!)
          const absMatch = matchTemplateZNCC(
            curGray,
            PROC_W,
            PROC_H,
            anchorTemplate,
            anchorX,
            anchorY,
            18,
            14,
          );

          // 2) Frame-to-frame optical patch tracking (tracks sharp 30-45° head rotations!)
          const flowMatch = matchTemplateZNCC(
            curGray,
            PROC_W,
            PROC_H,
            prevTemplate,
            trackX,
            trackY,
            7,
            6,
          );

          let confidence = Math.max(absMatch.score, flowMatch.score);
          if (absMatch.score >= 0.62) {
            // Strong frontal/near-frontal lock -> blend heavily to absolute position (zero drift)
            const flowX = flowMatch.score > 0.65 ? flowMatch.x : absMatch.x;
            const flowY = flowMatch.score > 0.65 ? flowMatch.y : absMatch.y;
            trackX = absMatch.x * 0.72 + flowX * 0.28;
            trackY = absMatch.y * 0.72 + flowY * 0.28;
            lowScoreStreak = 0;
          } else if (flowMatch.score >= 0.64) {
            // Sharp side head turn where frontal template weakens -> trust smooth optical flow!
            trackX = Math.max(anchorX - 19, Math.min(anchorX + 19, flowMatch.x));
            trackY = Math.max(anchorY - 14, Math.min(anchorY + 14, flowMatch.y));
            lowScoreStreak = 0;
          } else {
            lowScoreStreak += 1;
            // Gentle spring return toward center if face momentarily leaves frame
            trackX += (anchorX - trackX) * 0.12;
            trackY += (anchorY - trackY) * 0.12;
            // Auto re-lock if user moved seats completely for >1.5s
            if (lowScoreStreak > 45) {
              calibrated = false;
              warmupFrames = 8;
              setCameraPhase("calibrating");
              return;
            }
          }

          // Refresh rolling previous-frame patch for continuous optical flow
          extractPatch(curGray, PROC_W, PROC_H, trackX, trackY, prevTemplate);

          // Normalize displacement into responsive [-1, 1] head-turn & nod coordinates
          const rawNx = Math.max(-1, Math.min(1, (trackX - anchorX) / SPAN_X));
          const rawNy = Math.max(-1, Math.min(1, -(trackY - anchorY) / SPAN_Y));

          // Fast responsive low-pass filter (snappy enough for crisp head nods & turns!)
          smoothNx += (rawNx - smoothNx) * 0.36;
          smoothNy += (rawNy - smoothNy) * 0.38;

          drawMiniMirror(confidence, smoothNx, smoothNy, true);
          processSample(smoothNx, smoothNy, nowMs, true, "camera", confidence);
        };

        rafId = requestAnimationFrame(tick);
      } catch (issue) {
        if (!cancelled) {
          setCameraPhase("error");
          const msg =
            (issue as DOMException)?.name === "NotAllowedError"
              ? "浏览器未授予摄像头权限，请在地址栏左侧允许摄像头权限后重试"
              : (issue as Error).message || "未能开启本地摄像头";
          callbacksRef.current.onCameraError(msg);
          callbacksRef.current.onCameraStopped();
        }
      }
    }

    void startCamera();
    return () => {
      cancelled = true;
      cancelAnimationFrame(rafId);
      stream?.getTracks().forEach((t) => t.stop());
      video.srcObject = null;
      video.remove();
    };
  }, [cameraEnabled, previewCanvasRef, processSample]);

  // Source B: Device Gyroscope (mobile / tablet / spatial headset)
  useEffect(() => {
    if (document.documentElement.dataset.reducedMotion === "true" || cameraEnabled || overviewMode) return;
    let baseAlpha: number | null = null;
    let baseBeta: number | null = null;
    const onOrient = (event: DeviceOrientationEvent) => {
      if (event.alpha == null || event.beta == null) return;
      if (baseAlpha === null || baseBeta === null) {
        baseAlpha = event.alpha;
        baseBeta = event.beta;
        return;
      }
      let da = event.alpha - baseAlpha;
      if (da > 180) da -= 360;
      if (da < -180) da += 360;
      const db = event.beta - baseBeta;
      const nx = Math.max(-1, Math.min(1, -da / 26));
      const ny = Math.max(-1, Math.min(1, db / 20));
      processSample(nx, ny, performance.now(), true, "gyro", 1);
    };
    window.addEventListener("deviceorientation", onOrient);
    return () => window.removeEventListener("deviceorientation", onOrient);
  }, [cameraEnabled, overviewMode, processSample]);

  return {
    cameraPhase,
    reticle,
    feedback,
    tiltUpDwell,
    lastGesture,
    emitGesture,
    recenter,
    processSample,
  };
}
