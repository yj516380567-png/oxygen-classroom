import { useMemo, useState } from "react";
import {
  CheckCircle2,
  Compass,
  Download,
  Eye,
  Footprints,
  Map as MapIcon,
  Minimize2,
  Maximize2,
  Sparkles,
  Star,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import {
  ORIENTEERING_STOPS,
  ORIENTEERING_STOP_MAP,
  type OrienteeringStopId,
} from "./officeOrienteering";
import "./orienteering.css";

export type OrienteeringLivePose = {
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
};

export type OrienteeringRealMoment = {
  title: string;
  date?: string;
  activity?: string;
  snippet: string;
  photoUrl?: string;
};

type Props = {
  active: boolean;
  childName?: string;
  currentStopId: OrienteeringStopId;
  visited: OrienteeringStopId[];
  heightMode: "child" | "adult";
  muted: boolean;
  ballCount: number;
  sliding: boolean;
  journalOpen: boolean;
  starLit: boolean;
  livePose: OrienteeringLivePose;
  pathTrail: readonly [number, number][];
  realMoment?: OrienteeringRealMoment | null;
  onSelectStop: (id: OrienteeringStopId) => void;
  onPrimaryAction: () => void;
  onSecondaryAction: () => void;
  onToggleHeight: (mode: "child" | "adult") => void;
  onToggleMute: () => void;
  onOpenJournal: () => void;
  onCloseJournal: () => void;
  onLightStar: () => void;
  onExit: () => void;
};

/** Map real world (x, z) -> mini-map SVG coordinates (viewBox 0..260 x 0..118). */
function worldToMini(x: number, z: number): [number, number] {
  // X_MAX (+10.4) at LEFT (x=12), X_MIN (-13.4) at RIGHT (x=248) matching Front/Top 3-view!
  const mx = 12 + ((10.4 - x) / 23.8) * 236;
  // Z_MAX (+14.8 rear playground) at TOP (y=10), Z_MIN (+4.2 indoor gate) at BOTTOM (y=108)
  const my = 10 + ((14.8 - z) / 10.6) * 98;
  return [Math.max(6, Math.min(254, mx)), Math.max(6, Math.min(112, my))];
}

/** Generate & download a storybook-quality 1200x1680 "Tomorrow's Slide Orienteering Treasure Card" PNG! */
function downloadTreasureCardPng(opts: {
  childName: string;
  selectedStopIds: OrienteeringStopId[];
  visited: OrienteeringStopId[];
  whisper: string;
  pathTrail: readonly [number, number][];
}) {
  const W = 1200;
  const H = 1680;
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  // Warm parchment drafting backdrop
  ctx.fillStyle = "#f7f5ee";
  ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = "#2f5d46";
  ctx.lineWidth = 6;
  ctx.strokeRect(26, 26, W - 52, H - 52);
  ctx.strokeStyle = "#c8d4c4";
  ctx.lineWidth = 2;
  ctx.strokeRect(38, 38, W - 76, H - 76);

  // Header forest banner
  const drawRoundRect = (x: number, y: number, w: number, h: number, r: number, fill: string, stroke?: string) => {
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, r);
    ctx.fillStyle = fill;
    ctx.fill();
    if (stroke) {
      ctx.strokeStyle = stroke;
      ctx.lineWidth = 2;
      ctx.stroke();
    }
  };

  drawRoundRect(64, 62, W - 128, 178, 26, "#2a543f");
  ctx.fillStyle = "#d4e6d8";
  ctx.font = '600 24px "PingFang SC", "Hiragino Sans GB", sans-serif';
  ctx.fillText("氧气教室 · 指领罗盘亲子微定向", 104, 114);
  ctx.fillStyle = "#fffdf8";
  ctx.font = '700 44px "PingFang SC", "Hiragino Sans GB", sans-serif';
  ctx.fillText(`明天给${opts.childName || "宝贝"}的滑梯藏宝定向卡`, 104, 174);
  ctx.fillStyle = "#c9dfcf";
  ctx.font = '400 22px "PingFang SC", "Hiragino Sans GB", sans-serif';
  ctx.fillText("爸爸妈妈先在 3D 教室探过路啦 · 明天来户外找找这几个小秘密吧！", 104, 214);

  // 1:1 Architectural Top-Down Map Card
  const mapX = 64;
  const mapY = 272;
  const mapW = W - 128;
  const mapH = 446;
  drawRoundRect(mapX, mapY, mapW, mapH, 24, "#fffefb", "#d5dfd1");
  ctx.fillStyle = "#355946";
  ctx.font = '700 24px "PingFang SC", "Hiragino Sans GB", sans-serif';
  ctx.fillText("户外大型玩具 · 1:1 俯视藏宝小地图", mapX + 30, mapY + 46);
  ctx.fillStyle = "#7a8f82";
  ctx.font = '400 19px "PingFang SC", "Hiragino Sans GB", sans-serif';
  ctx.fillText("总跨度 22.1m · 教室玻璃门 → 户外滑梯与球舱", mapX + 440, mapY + 46);

  const mapPt = (wx: number, wz: number): [number, number] => [
    mapX + 46 + ((10.4 - wx) / 23.8) * (mapW - 92),
    mapY + 76 + ((14.8 - wz) / 10.6) * (mapH - 110),
  ];

  // Subtle indoor/outdoor separator (terrace glass door at z=7.0)
  const [, doorY] = mapPt(0, 7.0);
  ctx.fillStyle = "#f2f6ee";
  ctx.fillRect(mapX + 24, mapY + 68, mapW - 48, doorY - (mapY + 68));
  ctx.fillStyle = "#f8f4ea";
  ctx.fillRect(mapX + 24, doorY, mapW - 48, mapY + mapH - 22 - doorY);
  ctx.setLineDash([8, 6]);
  ctx.strokeStyle = "#b8c8ba";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(mapX + 24, doorY);
  ctx.lineTo(mapX + mapW - 24, doorY);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.fillStyle = "#6e8577";
  ctx.font = '500 17px "PingFang SC", sans-serif';
  ctx.fillText("户外阳光草坪与大型玩具", mapX + 38, doorY - 12);
  ctx.fillText("教室室内（露台玻璃门入口）", mapX + 38, doorY + 26);

  // Draw crisp schematic play structure footprint on map
  const drawPillSeg = (x0: number, z0: number, x1: number, z1: number, stroke: string, width: number) => {
    const [a0, b0] = mapPt(x0, z0);
    const [a1, b1] = mapPt(x1, z1);
    ctx.strokeStyle = stroke;
    ctx.lineWidth = width;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(a0, b0);
    ctx.lineTo(a1, b1);
    ctx.stroke();
  };
  drawPillSeg(9.15, 12.7, 4.6, 12.7, "#7c3f68", 24); // crawl tunnel
  drawPillSeg(2.6, 12.7, -6.3, 12.7, "#e2d4a5", 22); // bridge & ramp
  drawPillSeg(-6.3, 12.7, -9.5, 13.5, "#b784dc", 30); // leaf canopy deck
  drawPillSeg(-9.5, 13.5, -12.4, 12.1, "#e2d4a5", 20); // curved stairs
  drawPillSeg(-2.02, 12.1, -2.02, 10.36, "#743091", 16); // purple slide
  // Pods & green mound
  for (const [cx, cz, r, col] of [
    [6.65, 10.95, 36, "#9ab66c"],
    [3.63, 12.7, 28, "#6b2d56"],
    [-2.94, 12.7, 30, "#ebe3cc"],
  ] as const) {
    const [px, py] = mapPt(cx, cz);
    ctx.beginPath();
    ctx.arc(px, py, r, 0, Math.PI * 2);
    ctx.fillStyle = col;
    ctx.fill();
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = 3;
    ctx.stroke();
  }

  // Draw walked golden path trail
  if (opts.pathTrail.length > 1) {
    ctx.strokeStyle = "#ee9b38";
    ctx.lineWidth = 4;
    ctx.setLineDash([10, 6]);
    ctx.beginPath();
    opts.pathTrail.forEach(([tx, tz], i) => {
      const [px, py] = mapPt(tx, tz);
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    });
    ctx.stroke();
    ctx.setLineDash([]);
  }

  // Draw stop markers
  for (const st of ORIENTEERING_STOPS) {
    const [px, py] = mapPt(st.beaconPos[0], st.beaconPos[2]);
    const isSel = opts.selectedStopIds.includes(st.id);
    const isVis = opts.visited.includes(st.id);
    ctx.beginPath();
    ctx.arc(px, py, isSel ? 20 : 14, 0, Math.PI * 2);
    ctx.fillStyle = isSel ? "#ee7b38" : isVis ? "#4c8f68" : "#c6d0c7";
    ctx.fill();
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.fillStyle = "#ffffff";
    ctx.font = '700 17px "PingFang SC", sans-serif';
    ctx.textAlign = "center";
    ctx.fillText(String(st.order), px, py + 6);
  }
  ctx.textAlign = "left";

  // Mission Cards Section
  const picked = ORIENTEERING_STOPS.filter((s) => opts.selectedStopIds.includes(s.id));
  const listToDraw = picked.length ? picked : ORIENTEERING_STOPS.slice(0, 3);
  ctx.fillStyle = "#2b4d3b";
  ctx.font = '700 28px "PingFang SC", "Hiragino Sans GB", sans-serif';
  ctx.fillText(`明日小小寻宝任务（勾选完成画个 ★）`, 64, 774);

  let cy = 804;
  listToDraw.slice(0, 4).forEach((st) => {
    drawRoundRect(64, cy, W - 128, 134, 20, "#ffffff", "#dbe4d7");
    // Number badge
    ctx.beginPath();
    ctx.arc(114, cy + 67, 26, 0, Math.PI * 2);
    ctx.fillStyle = "#ee7b38";
    ctx.fill();
    ctx.fillStyle = "#ffffff";
    ctx.font = '700 24px "PingFang SC", sans-serif';
    ctx.textAlign = "center";
    ctx.fillText(st.code, 114, cy + 75);
    ctx.textAlign = "left";

    ctx.fillStyle = "#264433";
    ctx.font = '700 25px "PingFang SC", "Hiragino Sans GB", sans-serif';
    ctx.fillText(`${st.title}  （${st.elevationLabel}）`, 162, cy + 48);

    ctx.fillStyle = "#546b5e";
    ctx.font = '400 21px "PingFang SC", "Hiragino Sans GB", sans-serif';
    ctx.fillText(st.missionSummary, 162, cy + 88);

    ctx.fillStyle = "#7a539c";
    ctx.font = '600 18px "PingFang SC", sans-serif';
    ctx.fillText(`成长小密码：${st.schemaTag}`, 162, cy + 118);

    // Checkbox star circle on right
    ctx.beginPath();
    ctx.arc(W - 120, cy + 67, 24, 0, Math.PI * 2);
    ctx.strokeStyle = "#b8cbb9";
    ctx.lineWidth = 3;
    ctx.stroke();
    cy += 150;
  });

  // Parent Whisper Note Box
  const noteY = Math.max(cy + 14, 1418);
  drawRoundRect(64, noteY, W - 128, 166, 22, "#f0f7ef", "#b9d4be");
  ctx.fillStyle = "#2f5d46";
  ctx.font = '700 23px "PingFang SC", "Hiragino Sans GB", sans-serif';
  ctx.fillText("爸爸妈妈留给明天的一句悄悄话", 96, noteY + 44);
  ctx.fillStyle = "#354d3e";
  ctx.font = '400 22px "PingFang SC", "Hiragino Sans GB", sans-serif';
  const noteText =
    opts.whisper.trim() ||
    "我今天在电脑里蹲到你的身高玩了一遍大滑梯，明天去幼儿园你带老师一起找找紫色大叶子下面的彩色影子吧！";
  // Simple line wrap at ~42 CJK chars
  const line1 = noteText.slice(0, 42);
  const line2 = noteText.slice(42, 84);
  ctx.fillText(line1, 96, noteY + 88);
  if (line2) ctx.fillText(line2, 96, noteY + 124);

  // Footer stamp
  ctx.fillStyle = "#7c9183";
  ctx.font = '500 18px "PingFang SC", sans-serif';
  ctx.fillText("氧气教室 · 文樾园区3号教室 · 户外大型玩具 4D 感官亲子微定向", 64, H - 54);

  const link = document.createElement("a");
  link.download = `滑梯藏宝定向卡-${opts.childName || "宝贝"}.png`;
  link.href = canvas.toDataURL("image/png");
  link.click();
}

export function OrienteeringHud({
  active,
  childName,
  currentStopId,
  visited,
  heightMode,
  muted,
  ballCount,
  sliding,
  journalOpen,
  starLit,
  livePose,
  pathTrail,
  realMoment,
  onSelectStop,
  onPrimaryAction,
  onSecondaryAction,
  onToggleHeight,
  onToggleMute,
  onOpenJournal,
  onCloseJournal,
  onLightStar,
  onExit,
}: Props) {
  const [mapExpanded, setMapExpanded] = useState(true);
  const [pickedMissions, setPickedMissions] = useState<OrienteeringStopId[]>([
    "green_mound",
    "purple_slide",
    "leaf_canopy",
  ]);
  const [whisper, setWhisper] = useState(
    "我今天蹲到你的身高钻了一遍大滑梯，明天去幼儿园帮我找找绿坡小洞和紫色大叶子下的彩色影子吧！",
  );
  const [savedNotice, setSavedNotice] = useState("");

  const stop = ORIENTEERING_STOP_MAP[currentStopId];
  const isCurrentVisited = visited.includes(currentStopId);
  const stopIdx = ORIENTEERING_STOPS.findIndex((s) => s.id === currentStopId);

  // Compute live compass bearing from user pose -> active stop beacon
  const bearingDeg = useMemo(() => {
    const dx = stop.beaconPos[0] - livePose.x;
    const dz = stop.beaconPos[2] - livePose.z;
    const dist = Math.hypot(dx, dz);
    if (dist < 0.35) return 0;
    const targetYaw = Math.atan2(dx, -dz);
    let diff = targetYaw - livePose.yaw;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    return Math.round((diff * 180) / Math.PI);
  }, [stop, livePose.x, livePose.z, livePose.yaw]);

  const distanceM = useMemo(() => {
    const dx = stop.beaconPos[0] - livePose.x;
    const dz = stop.beaconPos[2] - livePose.z;
    return Math.hypot(dx, dz);
  }, [stop, livePose.x, livePose.z]);

  if (!active) return null;

  const [userMx, userMy] = worldToMini(livePose.x, livePose.z);
  const facingAligned = Math.abs(bearingDeg) <= 28;
  const needCrouchFirst = stop.mechanic === "crouch_reveal" && heightMode === "adult" && !isCurrentVisited;

  function toggleMission(id: OrienteeringStopId) {
    setPickedMissions((cur) => {
      if (cur.includes(id)) return cur.length > 1 ? cur.filter((x) => x !== id) : cur;
      return [...cur, id].slice(-3);
    });
  }

  return (
    <div className="ori-layer" aria-label="指领罗盘 4D 感官亲子微定向">
      {/* ==================== TOP LIQUID GLASS SENSORY COMPASS BAR ==================== */}
      <header className="ori-top-bar">
        <div className="ori-glass ori-compass-pill">
          <span
            className={`ori-needle-wrap ${facingAligned ? "aligned" : ""}`}
            title={`目标方位偏角 ${bearingDeg}°`}
          >
            <Compass size={16} style={{ transform: `rotate(${bearingDeg}deg)` }} />
          </span>
          <div className="ori-clue-copy">
            <div className="ori-clue-meta">
              <span className="ori-stop-chip">
                {stop.code}/06 · {stop.zoneLabel} · {stop.elevationLabel}
              </span>
              <span className="ori-sensory-tag">{stop.sensoryKind}</span>
              <span className="ori-dist-tag">
                {distanceM < 1.1 ? "已抵达点位" : `距目标约 ${distanceM.toFixed(1)}m`}
              </span>
            </div>
            <p>{stop.clue}</p>
          </div>
        </div>

        <div className="ori-top-controls">
          <div className="ori-glass ori-height-switch" role="group" aria-label="孩子与成人身高视角切换">
            <button
              type="button"
              className={heightMode === "child" ? "active" : ""}
              onClick={() => onToggleHeight("child")}
              title="蹲到 84cm 幼儿真实视角"
            >
              孩子视角 84cm
            </button>
            <button
              type="button"
              className={heightMode === "adult" ? "active" : ""}
              onClick={() => onToggleHeight("adult")}
              title="站起恢复 170cm 成人视角"
            >
              成人 170cm
            </button>
          </div>

          <button
            type="button"
            className="ori-glass ori-icon-btn"
            onClick={onToggleMute}
            title={muted ? "开启自然轻声效" : "静音"}
            aria-label={muted ? "开启声音" : "静音"}
          >
            {muted ? <VolumeX size={15} /> : <Volume2 size={15} />}
          </button>

          {visited.length > 0 && (
            <button
              type="button"
              className="ori-glass ori-pill-btn accent"
              onClick={onOpenJournal}
            >
              <MapIcon size={14} />
              <span>手账与藏宝卡 ({visited.length}/6)</span>
            </button>
          )}

          <button type="button" className="ori-glass ori-pill-btn" onClick={onExit}>
            <X size={14} />
            <span>退出微定向</span>
          </button>
        </div>
      </header>

      {/* ==================== FLOATING SCHEMA & STORY INSIGHT CARD (TOP RIGHT, ROW 2) ==================== */}
      <div className="ori-mid-row">
        {!journalOpen && (
          <aside className="ori-glass ori-insight-card" aria-live="polite">
            <div className="ori-insight-head">
              <span className="ori-schema-pill">{stop.schemaTag}</span>
              <small>{stop.bookRef}</small>
            </div>
            <h3>{stop.insightTitle}</h3>
            <p>{stop.insightBody}</p>
            {needCrouchFirst && (
              <div className="ori-crouch-hint">
                <Eye size={14} />
                <span>当前在 170cm 站姿视角，银洞点标呈半隐状态——点击下方「蹲到 84cm 孩子视角」立刻解锁！</span>
              </div>
            )}
            {stop.id === "purple_slide" && ballCount > 0 && (
              <div className="ori-ball-note">
                <Sparkles size={14} />
                <span>已滚落 {ballCount} 颗原木小球！这就是孩子痴迷的「轨迹图式」重力小实验。</span>
              </div>
            )}
            {isCurrentVisited && (
              <div className="ori-punched-badge">
                <CheckCircle2 size={14} />
                <span>电子指卡已打卡 · 今晚可聊：{stop.homePrompt}</span>
              </div>
            )}
          </aside>
        )}
      </div>

      {/* ==================== BOTTOM ROW: ACTION DOCK + 1:1 LIVE MINI RADAR (ZERO COLLISION) ==================== */}
      {!journalOpen && (
        <div className="ori-bottom-row">
          <div className="ori-bottom-spacer" aria-hidden="true" />
          <div className="ori-bottom-bar">
            <div className="ori-glass ori-action-dock">
              <div className="ori-step-dots" role="tablist" aria-label="定向点位自由选路">
                {ORIENTEERING_STOPS.map((item) => {
                  const done = visited.includes(item.id);
                  const cur = item.id === currentStopId;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      role="tab"
                      aria-selected={cur}
                      className={`ori-dot ${cur ? "current" : ""} ${done ? "done" : ""}`}
                      onClick={() => onSelectStop(item.id)}
                      title={`${item.code} ${item.title}`}
                    >
                      {done ? "✓" : item.order}
                    </button>
                  );
                })}
              </div>

              <div className="ori-action-buttons">
                {needCrouchFirst ? (
                  <button
                    type="button"
                    className="ori-cta primary"
                    onClick={() => onToggleHeight("child")}
                  >
                    <Eye size={15} />
                    <span>蹲到 84cm 孩子视角（显形点标）</span>
                  </button>
                ) : (
                  <>
                    {stop.secondaryActionLabel && stop.mechanic === "slide_experiment" && (
                      <button
                        type="button"
                        className="ori-cta soft"
                        disabled={sliding}
                        onClick={onSecondaryAction}
                      >
                        <Sparkles size={15} />
                        <span>{stop.secondaryActionLabel}</span>
                      </button>
                    )}
                    <button
                      type="button"
                      className={`ori-cta ${isCurrentVisited ? "done-btn" : "primary"}`}
                      disabled={sliding}
                      onClick={onPrimaryAction}
                    >
                      <Footprints size={15} />
                      <span>
                        {sliding
                          ? "加速俯冲滑行中…"
                          : isCurrentVisited && stopIdx < ORIENTEERING_STOPS.length - 1
                            ? `前往下一站：${ORIENTEERING_STOPS[stopIdx + 1].zoneLabel} →`
                            : isCurrentVisited && stopIdx === ORIENTEERING_STOPS.length - 1
                              ? "查看轨迹手账与明日藏宝卡 →"
                              : stop.actionLabel}
                      </span>
                    </button>
                  </>
                )}
              </div>
            </div>
          </div>

          <section className={`ori-glass ori-minimap ${mapExpanded ? "open" : "compact"}`} aria-label="1:1 实时俯视定向小地图">
            <header className="ori-minimap-head">
              <span>
                <MapIcon size={13} /> 1:1 俯视活地图 · {visited.length}/6
              </span>
              <button
                type="button"
                className="ori-mini-toggle"
                onClick={() => setMapExpanded((v) => !v)}
                aria-label={mapExpanded ? "收起小地图" : "展开小地图"}
              >
                {mapExpanded ? <Minimize2 size={12} /> : <Maximize2 size={12} />}
              </button>
            </header>
            {mapExpanded && (
              <svg className="ori-minimap-svg" viewBox="0 0 260 118" role="img" aria-label="户外滑梯与教室入口平面位置图">
                {/* Outdoor vs Indoor band */}
                <rect x="4" y="4" width="252" height="72" rx="8" fill="rgba(232, 241, 226, 0.72)" />
                <rect x="4" y="76" width="252" height="38" rx="8" fill="rgba(246, 240, 228, 0.76)" />
                <line x1="8" y1="76" x2="252" y2="76" stroke="#9eb3a3" strokeDasharray="4 3" strokeWidth="1.2" />
                <text x="12" y="15" fontSize="7" fill="#5e7668">户外大型玩具 (22.1m)</text>
                <text x="12" y="108" fontSize="7" fill="#7c6e58">教室室内（露台门）</text>

                {/* Schematic exact footprint */}
                <line x1={worldToMini(9.15, 12.7)[0]} y1={worldToMini(9.15, 12.7)[1]} x2={worldToMini(4.6, 12.7)[0]} y2={worldToMini(4.6, 12.7)[1]} stroke="#7a3b65" strokeWidth="7" strokeLinecap="round" />
                <line x1={worldToMini(2.6, 12.7)[0]} y1={worldToMini(2.6, 12.7)[1]} x2={worldToMini(-6.3, 12.7)[0]} y2={worldToMini(-6.3, 12.7)[1]} stroke="#dfd0a0" strokeWidth="6" strokeLinecap="round" />
                <line x1={worldToMini(-6.3, 12.7)[0]} y1={worldToMini(-6.3, 12.7)[1]} x2={worldToMini(-9.5, 13.5)[0]} y2={worldToMini(-9.5, 13.5)[1]} stroke="#b27cd9" strokeWidth="9" strokeLinecap="round" />
                <line x1={worldToMini(-9.5, 13.5)[0]} y1={worldToMini(-9.5, 13.5)[1]} x2={worldToMini(-12.4, 12.1)[0]} y2={worldToMini(-12.4, 12.1)[1]} stroke="#dfd0a0" strokeWidth="5.5" strokeLinecap="round" />
                <line x1={worldToMini(-2.02, 12.1)[0]} y1={worldToMini(-2.02, 12.1)[1]} x2={worldToMini(-2.02, 10.36)[0]} y2={worldToMini(-2.02, 10.36)[1]} stroke="#743091" strokeWidth="5" strokeLinecap="round" />
                <circle cx={worldToMini(6.65, 10.95)[0]} cy={worldToMini(6.65, 10.95)[1]} r="10.5" fill="#95b468" stroke="#fff" strokeWidth="1" />
                <circle cx={worldToMini(3.63, 12.7)[0]} cy={worldToMini(3.63, 12.7)[1]} r="7.5" fill="#63274e" stroke="#e6b84c" strokeWidth="1.2" />
                <circle cx={worldToMini(-2.94, 12.7)[0]} cy={worldToMini(-2.94, 12.7)[1]} r="8.5" fill="#f0ead2" stroke="#c8bfa4" strokeWidth="1.2" />

                {/* Walked golden trajectory */}
                {pathTrail.length > 1 && (
                  <polyline
                    fill="none"
                    stroke="#ee9636"
                    strokeWidth="2"
                    strokeDasharray="3 2"
                    points={pathTrail.map(([px, pz]) => worldToMini(px, pz).join(",")).join(" ")}
                  />
                )}

                {/* 6 clickable waypoints */}
                {ORIENTEERING_STOPS.map((st) => {
                  const [sx, sy] = worldToMini(st.beaconPos[0], st.beaconPos[2]);
                  const done = visited.includes(st.id);
                  const cur = st.id === currentStopId;
                  return (
                    <g key={st.id} style={{ cursor: "pointer" }} onClick={() => onSelectStop(st.id)}>
                      {cur && <circle cx={sx} cy={sy} r="9" fill="rgba(238, 123, 56, 0.28)" />}
                      <circle
                        cx={sx}
                        cy={sy}
                        r={cur ? 6.2 : 5}
                        fill={done ? "#3f8d62" : cur ? "#ee7b38" : "#9aa89e"}
                        stroke="#fff"
                        strokeWidth="1.3"
                      />
                      <text x={sx} y={sy + 2.3} fontSize="6.2" fontWeight="700" fill="#fff" textAnchor="middle">
                        {st.order}
                      </text>
                    </g>
                  );
                })}

                {/* Live parent position dot */}
                <circle cx={userMx} cy={userMy} r="4.5" fill="#2f5d46" stroke="#fff" strokeWidth="1.5" />
              </svg>
            )}
          </section>
        </div>
      )}

      {/* ==================== COMPLETION JOURNAL & TOMORROW TREASURE CARD MODAL ==================== */}
      {journalOpen && (
        <div className="ori-modal-backdrop" role="dialog" aria-modal="true" aria-label="滑梯微定向手账与明日藏宝卡">
          <div className="ori-glass ori-journal-sheet">
            <header className="ori-journal-head">
              <div>
                <span className="ori-eyebrow">指领罗盘 · 4D 感官亲子微定向手账</span>
                <h2>
                  {childName ? `陪${childName}探秘滑梯完成` : "户外大型玩具微定向完成"}（已打卡 {visited.length}/6 站）
                </h2>
              </div>
              <button type="button" className="ori-icon-btn" onClick={onCloseJournal} aria-label="关闭手账">
                <X size={16} />
              </button>
            </header>

            <div className="ori-journal-grid">
              {/* Left: Unlocked Schemas + Real Child Outdoor Moment */}
              <div className="ori-journal-col">
                <section className="ori-j-card">
                  <h4>你刚用孩子的身高解码了这些成长图式</h4>
                  <div className="ori-schema-grid">
                    {ORIENTEERING_STOPS.map((st) => {
                      const done = visited.includes(st.id);
                      return (
                        <div key={st.id} className={`ori-schema-tile ${done ? "done" : ""}`}>
                          <span>{st.code} · {st.schemaTag}</span>
                          <small>{done ? "✓ 已亲身体验" : "点击可补玩"}</small>
                        </div>
                      );
                    })}
                  </div>
                </section>

                <section className="ori-j-card">
                  <h4>{realMoment ? "真实成长瞬间关联" : "0–3 岁户外运动发展贴士"}</h4>
                  {realMoment ? (
                    <div className="ori-real-moment">
                      {realMoment.photoUrl && <img src={realMoment.photoUrl} alt={realMoment.title} />}
                      <div>
                        <strong>{realMoment.title}</strong>
                        <small>{[realMoment.date, realMoment.activity].filter(Boolean).join(" · ")}</small>
                        <p>{realMoment.snippet}</p>
                      </div>
                    </div>
                  ) : (
                    <p className="ori-honest-tip">
                      当前档案暂未匹配到户外滑梯专项照片记录（按实事求是原则不虚构）。结合《0—3岁回应式课程》第8/10章：重复爬筒、滚球、踩光斑与滑梯停顿，正是在同时发展前庭平衡、空间图式与自我效能感。
                    </p>
                  )}
                </section>
              </div>

              {/* Right: Tomorrow's Printable Treasure Orienteering Card Builder */}
              <div className="ori-journal-col">
                <section className="ori-j-card highlight">
                  <h4>生成「明天给{childName || "宝贝"}的滑梯藏宝定向卡」</h4>
                  <p className="ori-muted">
                    挑选 2–3 个小任务导出绘本风 PNG 卡片——今晚睡前给孩子看，明天入园 TA 会兴冲冲自己跑去“接任务”，轻松化解分离情绪！
                  </p>
                  <div className="ori-mission-picks">
                    {ORIENTEERING_STOPS.map((st) => {
                      const on = pickedMissions.includes(st.id);
                      return (
                        <button
                          key={st.id}
                          type="button"
                          className={`ori-mission-chip ${on ? "selected" : ""}`}
                          onClick={() => toggleMission(st.id)}
                        >
                          <b>{on ? "✓" : "+"} {st.code}</b> {st.missionSummary}
                        </button>
                      );
                    })}
                  </div>
                  <label className="ori-whisper-label">
                    留给明天的一句悄悄话（会印在藏宝卡底部）
                    <textarea
                      rows={2}
                      maxLength={90}
                      value={whisper}
                      onChange={(e) => setWhisper(e.target.value)}
                    />
                  </label>
                  <div className="ori-journal-actions">
                    <button
                      type="button"
                      className="ori-cta primary"
                      onClick={() => {
                        downloadTreasureCardPng({
                          childName: childName || "宝贝",
                          selectedStopIds: pickedMissions,
                          visited,
                          whisper,
                          pathTrail,
                        });
                        setSavedNotice("已导出高清「明日滑梯藏宝定向卡」PNG，可直接存手机给孩子看！");
                      }}
                    >
                      <Download size={15} />
                      <span>导出明日藏宝定向卡 (PNG)</span>
                    </button>
                    <button
                      type="button"
                      className={`ori-cta soft ${starLit ? "lit" : ""}`}
                      onClick={onLightStar}
                    >
                      <Star size={15} />
                      <span>{starLit ? "已点亮勇敢小星 ★" : "给 TA 点亮勇敢小星"}</span>
                    </button>
                  </div>
                  {savedNotice && <p className="ori-saved-msg">{savedNotice}</p>}
                </section>
              </div>
            </div>

            <footer className="ori-journal-foot">
              <button type="button" className="ori-cta soft" onClick={onCloseJournal}>
                继续在滑梯里自由探索
              </button>
              <button type="button" className="ori-cta" onClick={onExit}>
                完成并退出微定向
              </button>
            </footer>
          </div>
        </div>
      )}
    </div>
  );
}
