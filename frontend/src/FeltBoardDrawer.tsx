import { useEffect, useRef, useState } from "react";
import {
  ArrowUpRight,
  BookOpen,
  ImagePlus,
  Loader2,
  Minus,
  MousePointerClick,
  Pin,
  Plus,
  Sparkles,
  StickyNote,
  Trash2,
  X,
} from "lucide-react";
import { api, Observation, patch, post } from "./api";
import type { FeltPin } from "./officeData";
import type { GhostPinDraft } from "./officeWorld3d";

type FeltBoardPayload = {
  period: string;
  theme: string;
  pins: FeltPin[];
  localOnly: boolean;
};

type HttpError = Error & { status?: number };
const isUnmountedRoute = (err: unknown) => {
  const status = (err as HttpError)?.status;
  return status === 404 || status === 405;
};

export const MAX_FELT_PINS = 24;
const STORAGE_PREFIX = "jianya-felt-pins:";
const NOTE_COLORS = [
  { hex: "#FFF8E6", label: "暖米" },
  { hex: "#EBF4EC", label: "嫩芽" },
  { hex: "#EDF2FA", label: "晨雾" },
  { hex: "#F9EEF0", label: "陶粉" },
  { hex: "#F2EEF9", label: "淡紫" },
] as const;

const SIZE_PRESETS = [
  { scale: 0.75, label: "小" },
  { scale: 1.0, label: "标准" },
  { scale: 1.35, label: "大" },
  { scale: 1.65, label: "特大" },
] as const;

const clampPinScale = (val: number) => Number(Math.min(1.85, Math.max(0.55, val)).toFixed(2));

const LINK_LABELS: Record<string, string> = {
  observation: "观察记录",
  growth: "成长手册",
  research: "班级教研",
  care: "回应性照护",
  daily: "今日班况",
};

function currentMonthPeriod() {
  const parts = new Intl.DateTimeFormat("en-CA", {
    year: "numeric",
    month: "2-digit",
    timeZone: "Asia/Shanghai",
  }).formatToParts(new Date());
  const y = parts.find((p) => p.type === "year")?.value || "2026";
  const m = parts.find((p) => p.type === "month")?.value || "01";
  return `${y}-${m}`;
}

function readLocalPins(classId: string): FeltPin[] {
  try {
    const raw = localStorage.getItem(STORAGE_PREFIX + classId);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.slice(0, MAX_FELT_PINS) : [];
  } catch {
    return [];
  }
}

function writeLocalPins(classId: string, pins: FeltPin[]) {
  try {
    localStorage.setItem(STORAGE_PREFIX + classId, JSON.stringify(pins.slice(0, MAX_FELT_PINS)));
  } catch {
    throw new Error("浏览器本地存储空间不足，请先摘下旧照片或选用更小的图片");
  }
}

async function resizeImageToDataUrl(file: File, maxDim = 680): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("无法读取所选图片"));
      el.src = url;
    });
    const ratio = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
    const w = Math.max(1, Math.round(img.width * ratio));
    const h = Math.max(1, Math.round(img.height * ratio));
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("浏览器暂不支持图片处理");
    ctx.drawImage(img, 0, 0, w, h);
    return canvas.toDataURL("image/jpeg", 0.74);
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function loadFeltBoard(classId: string, signal?: AbortSignal): Promise<FeltBoardPayload> {
  try {
    const res = await api<{ period: string; theme: string; pins: FeltPin[] }>(
      `/office/felt-board?class_id=${encodeURIComponent(classId)}`,
      { signal },
    );
    return {
      period: res.period || currentMonthPeriod(),
      theme: res.theme || "",
      pins: (res.pins || []).slice(0, MAX_FELT_PINS),
      localOnly: false,
    };
  } catch (err) {
    if (signal?.aborted) throw err;
    if (isUnmountedRoute(err)) {
      return {
        period: currentMonthPeriod(),
        theme: "",
        pins: readLocalPins(classId),
        localOnly: true,
      };
    }
    throw err;
  }
}

function nextAutoSpot(pins: FeltPin[], wall: "right" | "left" = "right"): { x: number; y: number } {
  const wallPins = pins.filter((p) => (p.wall || "right") === wall);
  const grid = [
    { x: 0.20, y: 0.28 },
    { x: 0.50, y: 0.28 },
    { x: 0.80, y: 0.30 },
    { x: 0.20, y: 0.70 },
    { x: 0.50, y: 0.70 },
    { x: 0.80, y: 0.70 },
    { x: 0.35, y: 0.48 },
    { x: 0.65, y: 0.48 },
  ];
  for (const spot of grid) {
    const occupied = wallPins.some((p) => Math.hypot(p.x - spot.x, p.y - spot.y) < 0.14);
    if (!occupied) return spot;
  }
  return {
    x: Number((0.18 + ((wallPins.length * 0.23) % 0.66)).toFixed(2)),
    y: Number((0.24 + ((wallPins.length * 0.31) % 0.52)).toFixed(2)),
  };
}

export function FeltBoardDrawer({
  classId,
  className,
  canEdit,
  activeWall,
  onSwitchWall,
  monthTheme,
  onThemeChange,
  pins,
  localOnly,
  selectedPinId,
  observations,
  placementTrigger,
  onStartPlacing,
  onPlacementDone,
  onPinsChange,
  onOpenPinLink,
  onOpenGrowth,
  onClose,
  notice,
}: {
  classId: string;
  className: string;
  canEdit: boolean;
  activeWall: "right" | "left";
  onSwitchWall: (wall: "right" | "left") => void;
  monthTheme: string;
  onThemeChange?: (nextTheme: string) => void;
  pins: FeltPin[];
  localOnly: boolean;
  selectedPinId?: string | null;
  observations: Observation[];
  placementTrigger?: { x: number; y: number; wall: "right" | "left"; scale: number; nonce: number } | null;
  onStartPlacing: (draft: GhostPinDraft, wall: "right" | "left") => void;
  onPlacementDone: () => void;
  onPinsChange: (pins: FeltPin[], localOnly: boolean) => void;
  onOpenPinLink: (pin: FeltPin) => void;
  onOpenGrowth: () => void;
  onClose: () => void;
  notice: (msg: string, error?: boolean) => void;
}) {
  const [mode, setMode] = useState<"record" | "photo" | "note">("record");
  const [editingTheme, setEditingTheme] = useState(false);
  const [themeDraft, setThemeDraft] = useState(monthTheme);
  const [themeBusy, setThemeBusy] = useState(false);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [color, setColor] = useState<string>(NOTE_COLORS[0].hex);
  const [pinScale, setPinScale] = useState<number>(1.0);
  const [linkKind, setLinkKind] = useState<FeltPin["link_kind"]>("");
  const [linkId, setLinkId] = useState("");
  const [selectedObsId, setSelectedObsId] = useState("");
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [photoPreview, setPhotoPreview] = useState("");
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const lastHandledNonce = useRef(0);
  const activeClassRef = useRef(classId);
  const resizeTimers = useRef<Record<string, number>>({});

  useEffect(() => {
    activeClassRef.current = classId;
    Object.values(resizeTimers.current).forEach((t) => window.clearTimeout(t));
    resizeTimers.current = {};
    setTitle("");
    setBody("");
    setPinScale(1.0);
    setSelectedObsId("");
    setLinkKind("");
    setLinkId("");
    setPhotoFile(null);
    setPhotoPreview((prev) => {
      if (prev.startsWith("blob:")) URL.revokeObjectURL(prev);
      return "";
    });
  }, [classId]);

  useEffect(() => {
    return () => {
      Object.values(resizeTimers.current).forEach((t) => window.clearTimeout(t));
    };
  }, []);

  useEffect(() => {
    return () => {
      if (photoPreview.startsWith("blob:")) URL.revokeObjectURL(photoPreview);
    };
  }, [photoPreview]);

  const confirmedObs = observations
    .filter((o) => o.stage === "confirmed")
    .slice(0, 20);

  function buildValidatedDraft(): {
    kind: FeltPin["kind"];
    title: string;
    body: string;
    color: string;
    linkKind: FeltPin["link_kind"];
    linkId: string;
    imageUrl?: string;
  } | null {
    if (pins.length >= MAX_FELT_PINS) {
      notice(`毛毡墙最多张贴 ${MAX_FELT_PINS} 张贴片，请先摘下旧贴片`, true);
      return null;
    }
    let pinTitle = title.trim();
    let pinBody = body.trim();
    let pinLinkKind: FeltPin["link_kind"] = linkKind || "";
    let pinLinkId = linkId;

    if (mode === "photo" && !photoFile) {
      notice("请先选择一张教室或活动照片", true);
      return null;
    }
    if (mode === "note" && !pinTitle && !pinBody) {
      notice("请填写便签标题或主题说明", true);
      return null;
    }
    if (mode === "record") {
      if (selectedObsId) {
        const obs = confirmedObs.find((o) => o.id === selectedObsId);
        if (obs) {
          pinTitle = pinTitle || `${obs.child_name} · ${obs.title}`;
          pinBody = pinBody || obs.activity || "点击直达完整观察记录";
          pinLinkKind = "observation";
          pinLinkId = obs.id;
        }
      } else if (pinLinkKind) {
        pinTitle = pinTitle || `${className || "本班"} · ${LINK_LABELS[pinLinkKind]}`;
        pinBody = pinBody || "点击墙面卡片直达对应工作台页面";
      } else {
        notice("请选择一条观察记录，或选择一个工作台页面", true);
        return null;
      }
    }
    return {
      kind: mode,
      title: pinTitle,
      body: pinBody,
      color: mode === "photo" ? "#FFFFFF" : color,
      linkKind: pinLinkKind,
      linkId: pinLinkId,
      imageUrl: mode === "photo" ? photoPreview : undefined,
    };
  }

  function pickPhoto(file: File | undefined) {
    if (!file) return;
    if (file.size > 12 * 1024 * 1024) {
      notice("毛毡墙照片须小于 12MB", true);
      return;
    }
    if (pins.length >= MAX_FELT_PINS) {
      notice(`毛毡墙最多张贴 ${MAX_FELT_PINS} 张贴片，请先摘下旧贴片`, true);
      return;
    }
    if (photoPreview.startsWith("blob:")) URL.revokeObjectURL(photoPreview);
    const nextUrl = URL.createObjectURL(file);
    const nextTitle = title.trim() || file.name.replace(/\.[^.]+$/, "").slice(0, 24);
    setPhotoFile(file);
    setPhotoPreview(nextUrl);
    if (!title.trim()) setTitle(nextTitle);

    // Immediately let the uploaded Polaroid follow the teacher's cursor on the active 3D felt wall!
    if (canEdit) {
      onStartPlacing(
        {
          kind: "photo",
          title: nextTitle,
          body: body.trim(),
          color: "#FFFFFF",
          scale: pinScale,
          imageUrl: nextUrl,
        },
        activeWall,
      );
    }
  }

  function startWallPlacement() {
    if (!canEdit || busy) return;
    const draft = buildValidatedDraft();
    if (!draft) return;
    onStartPlacing(
      {
        kind: draft.kind,
        title: draft.title,
        body: draft.body,
        color: draft.color,
        scale: pinScale,
        imageUrl: draft.imageUrl,
      },
      activeWall,
    );
  }

  async function commitPinAt(x: number, y: number, wall: "right" | "left" = activeWall, scaleOverride?: number) {
    if (!canEdit || busy) return;
    const draft = buildValidatedDraft();
    if (!draft) {
      onPlacementDone();
      return;
    }

    setBusy(true);
    const requestClass = classId;
    const finalScale = clampPinScale(scaleOverride ?? pinScale);
    const tilt = Number((((pins.length % 3) - 1) * 0.032).toFixed(3));
    try {
      let mediaId: string | undefined;
      let imageUrl: string | undefined;
      let useLocal = localOnly;

      if (draft.kind === "photo" && photoFile) {
        if (!useLocal) {
          try {
            const fd = new FormData();
            fd.append("file", photoFile);
            const uploaded = await api<{ id: string; url: string }>(
              `/office/felt-board/media?class_id=${encodeURIComponent(classId)}`,
              { method: "POST", body: fd },
            );
            mediaId = uploaded.id;
            imageUrl = uploaded.url;
          } catch (err) {
            if (isUnmountedRoute(err)) {
              useLocal = true;
            } else {
              throw err;
            }
          }
        }
        if (useLocal) {
          imageUrl = await resizeImageToDataUrl(photoFile);
        }
      }

      let created: FeltPin;
      if (!useLocal) {
        try {
          created = await post<FeltPin>("/office/felt-board/pins", {
            class_id: classId,
            kind: draft.kind,
            wall,
            title: draft.title,
            body: draft.body,
            color: draft.color,
            x,
            y,
            scale: finalScale,
            tilt,
            media_id: mediaId || null,
            link_kind: draft.linkKind,
            link_id: draft.linkId,
          });
        } catch (err) {
          if (isUnmountedRoute(err)) {
            useLocal = true;
            if (draft.kind === "photo" && photoFile && !imageUrl) {
              imageUrl = await resizeImageToDataUrl(photoFile);
            }
            created = {
              id: `local-${crypto.randomUUID()}`,
              kind: draft.kind,
              wall,
              title: draft.title,
              body: draft.body,
              color: draft.color,
              x,
              y,
              scale: finalScale,
              tilt,
              image_url: imageUrl,
              link_kind: draft.linkKind,
              link_id: draft.linkId,
              created_at: new Date().toISOString(),
            };
          } else {
            throw err;
          }
        }
      } else {
        created = {
          id: `local-${crypto.randomUUID()}`,
          kind: draft.kind,
          wall,
          title: draft.title,
          body: draft.body,
          color: draft.color,
          x,
          y,
          scale: finalScale,
          tilt,
          image_url: imageUrl,
          link_kind: draft.linkKind,
          link_id: draft.linkId,
          created_at: new Date().toISOString(),
        };
      }

      const nextPins = [created, ...pins].slice(0, MAX_FELT_PINS);
      if (useLocal) {
        writeLocalPins(requestClass, nextPins);
      }
      if (activeClassRef.current !== requestClass) return;
      onPinsChange(nextPins, useLocal);
      setTitle("");
      setBody("");
      setPhotoFile(null);
      if (photoPreview.startsWith("blob:")) URL.revokeObjectURL(photoPreview);
      setPhotoPreview("");
      setSelectedObsId("");
      setLinkKind("");
      setLinkId("");
      notice(wall === "left" ? "已钉在左侧毛毡墙上" : "已钉在右侧毛毡墙上");
    } catch (err) {
      notice((err as Error).message || "张贴未保存，请检查后重试", true);
    } finally {
      setBusy(false);
      onPlacementDone();
    }
  }

  // Triggered the instant the teacher clicks directly on either 3D wool-felt wall!
  useEffect(() => {
    if (!placementTrigger || placementTrigger.nonce === lastHandledNonce.current) return;
    lastHandledNonce.current = placementTrigger.nonce;
    setPinScale(clampPinScale(placementTrigger.scale));
    void commitPinAt(placementTrigger.x, placementTrigger.y, placementTrigger.wall, placementTrigger.scale);
  }, [placementTrigger]);

  function resizePin(pin: FeltPin, rawScale: number) {
    if (!canEdit) return;
    const nextScale = clampPinScale(rawScale);
    const requestClass = classId;
    const nextPins = pins.map((item) => (item.id === pin.id ? { ...item, scale: nextScale } : item));
    const isLocalPin = localOnly || pin.id.startsWith("local-");
    if (isLocalPin) {
      try {
        writeLocalPins(requestClass, nextPins);
      } catch (err) {
        notice((err as Error).message || "本地存储空间不足", true);
        return;
      }
    }
    onPinsChange(nextPins, localOnly);
    if (!isLocalPin) {
      if (resizeTimers.current[pin.id]) {
        window.clearTimeout(resizeTimers.current[pin.id]);
      }
      resizeTimers.current[pin.id] = window.setTimeout(async () => {
        delete resizeTimers.current[pin.id];
        try {
          await patch(`/office/felt-board/pins/${encodeURIComponent(pin.id)}`, { scale: nextScale });
        } catch (err) {
          if (isUnmountedRoute(err)) {
            writeLocalPins(requestClass, nextPins);
          } else {
            notice((err as Error).message || "保存尺寸失败，请重试", true);
          }
        }
      }, 220);
    }
  }

  async function removePin(pin: FeltPin) {
    if (!canEdit || busy) return;
    setBusy(true);
    try {
      const isLocalPin = localOnly || pin.id.startsWith("local-");
      if (!isLocalPin) {
        try {
          await api(`/office/felt-board/pins/${encodeURIComponent(pin.id)}`, {
            method: "DELETE",
          });
        } catch (err) {
          if (!isUnmountedRoute(err)) {
            throw err;
          }
        }
      }
      const nextPins = pins.filter((item) => item.id !== pin.id);
      if (isLocalPin) {
        writeLocalPins(classId, nextPins);
      }
      onPinsChange(nextPins, localOnly);
      notice("已从毛毡墙摘下");
    } catch (err) {
      notice((err as Error).message || "摘下失败，请稍后重试", true);
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    setThemeDraft(monthTheme);
  }, [monthTheme]);

  async function saveInlineTheme() {
    if (!canEdit || themeBusy) return;
    setThemeBusy(true);
    try {
      const res = await api<{ theme: string }>("/office/felt-board/theme", {
        method: "PUT",
        body: JSON.stringify({ class_id: classId, theme: themeDraft.trim() }),
      });
      onThemeChange?.(res.theme);
      setEditingTheme(false);
      notice("本月班级主题已更新，已同步至《幼儿成长册》与 教室毛毡墙");
    } catch (err) {
      notice((err as Error).message || "更新本月主题失败", true);
    } finally {
      setThemeBusy(false);
    }
  }

  return (
    <aside className="felt-board-drawer" aria-label="毛毡主题墙布置面板">
      <button
        type="button"
        className="scene-panel-close"
        aria-label="关闭毛毡墙面板"
        onClick={onClose}
      >
        <X size={17} />
      </button>

      <header className="felt-drawer-head">
        <span className="office-eyebrow">教室与工作台同步</span>
        <h2>毛毡主题墙</h2>
        <p>主题与《幼儿成长册》共用同一份数据；精选观察钉上墙后，点击墙面卡片可直达原记录。</p>
      </header>

      <div className="felt-theme-sync">
        {editingTheme ? (
          <div className="felt-theme-inline-edit">
            <input
              type="text"
              maxLength={120}
              value={themeDraft}
              placeholder="输入本月全班共享主题…"
              onChange={(e) => setThemeDraft(e.target.value)}
            />
            <div className="felt-theme-inline-btns">
              <button type="button" className="button small primary" disabled={themeBusy} onClick={() => void saveInlineTheme()}>
                {themeBusy ? "保存中…" : "保存并同步"}
              </button>
              <button type="button" className="text-button" onClick={() => { setEditingTheme(false); setThemeDraft(monthTheme); }}>
                取消
              </button>
            </div>
          </div>
        ) : (
          <>
            <div>
              <small>本月全班主题 · 同步自幼儿成长册</small>
              <strong>{monthTheme || "尚未设定本月主题"}</strong>
            </div>
            <div className="felt-theme-actions">
              {canEdit && (
                <button type="button" className="felt-theme-link" onClick={() => setEditingTheme(true)}>
                  修改主题
                </button>
              )}
              <button type="button" className="felt-theme-link" onClick={onOpenGrowth}>
                成长册 <ArrowUpRight size={12} />
              </button>
            </div>
          </>
        )}
      </div>

      {localOnly && (
        <p className="felt-local-hint" role="status">
          当前服务尚未启用云端毛毡墙接口，贴片暂存于本机浏览器预览。
        </p>
      )}

      <div className="felt-drawer-scroll">
        {canEdit && (
          <section className="felt-compose-card">
            <div className="felt-mode-tabs" role="tablist" aria-label="张贴内容类型">
              <button
                type="button"
                role="tab"
                aria-selected={mode === "record"}
                className={mode === "record" ? "active" : ""}
                onClick={() => setMode("record")}
              >
                <BookOpen size={14} /> 精选观察上墙
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={mode === "photo"}
                className={mode === "photo" ? "active" : ""}
                onClick={() => setMode("photo")}
              >
                <ImagePlus size={14} /> 贴照片
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={mode === "note"}
                className={mode === "note" ? "active" : ""}
                onClick={() => setMode("note")}
              >
                <StickyNote size={14} /> 贴便签
              </button>
            </div>

            {mode === "photo" && (
              <div className="felt-photo-picker">
                <input
                  ref={fileRef}
                  type="file"
                  accept="image/*"
                  hidden
                  onChange={(e) => {
                    pickPhoto(e.target.files?.[0]);
                    e.target.value = "";
                  }}
                />
                {photoPreview ? (
                  <button
                    type="button"
                    className="felt-photo-preview"
                    onClick={() => fileRef.current?.click()}
                    title="点击更换照片"
                  >
                    <img src={photoPreview} alt="待张贴照片预览" />
                    <span>点击更换</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    className="felt-photo-drop"
                    onClick={() => fileRef.current?.click()}
                  >
                    <ImagePlus size={20} />
                    <strong>上传照片，直接移动鼠标钉上墙</strong>
                    <small>选完照片会立刻跟随鼠标，在毛毡墙点一下就钉好</small>
                  </button>
                )}
              </div>
            )}

            {mode === "record" && (
              <div className="felt-record-picker">
                <label>
                  <span>选择已确认观察记录</span>
                  <select
                    value={selectedObsId}
                    onChange={(e) => {
                      const id = e.target.value;
                      setSelectedObsId(id);
                      if (id) {
                        const found = confirmedObs.find((o) => o.id === id);
                        if (found) {
                          setTitle(`${found.child_name} · ${found.title}`);
                          setBody(found.activity || "");
                          setLinkKind("observation");
                          setLinkId(found.id);
                        }
                      }
                    }}
                  >
                    <option value="">或下方直接关联一个工作台页面…</option>
                    {confirmedObs.map((obs) => (
                      <option key={obs.id} value={obs.id}>
                        {obs.child_name} · {obs.title.slice(0, 24)}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            )}

            <div className="felt-fields">
              <input
                type="text"
                maxLength={60}
                placeholder={
                  mode === "photo"
                    ? "照片标题（选填，如：搭建区的小桥）"
                    : mode === "record"
                      ? "卡片标题（留空则自动使用记录标题）"
                      : "主题 / 疑问标题（如：秋叶去哪儿了？）"
                }
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
              {mode !== "photo" && (
                <textarea
                  rows={2}
                  maxLength={240}
                  placeholder="补充一句观察亮点、环创提示或儿童原话……"
                  value={body}
                  onChange={(e) => setBody(e.target.value)}
                />
              )}

              <details className="felt-advanced">
                <summary>
                  位置、墙面与大小设置 · {activeWall === "left" ? "左侧墙" : "右侧主墙"} · {Math.round(pinScale * 100)}%
                </summary>
                <div className="felt-advanced-body">
                  <div className="felt-wall-switch" role="group" aria-label="选择张贴墙面">
                    <span>墙面</span>
                    <div className="felt-wall-pills">
                      <button
                        type="button"
                        aria-pressed={activeWall === "right"}
                        className={activeWall === "right" ? "active" : ""}
                        onClick={() => onSwitchWall("right")}
                      >
                        右侧主墙
                      </button>
                      <button
                        type="button"
                        aria-pressed={activeWall === "left"}
                        className={activeWall === "left" ? "active" : ""}
                        onClick={() => onSwitchWall("left")}
                      >
                        左侧作品墙
                      </button>
                    </div>
                  </div>
                  <div className="felt-meta-row">
                    {mode !== "photo" && (
                      <div className="felt-colors" aria-label="便签底色">
                        {NOTE_COLORS.map((swatch) => (
                          <button
                            type="button"
                            key={swatch.hex}
                            title={swatch.label}
                            aria-label={`便签颜色：${swatch.label}`}
                            aria-pressed={color === swatch.hex}
                            className={color === swatch.hex ? "chosen" : ""}
                            style={{ background: swatch.hex }}
                            onClick={() => setColor(swatch.hex)}
                          />
                        ))}
                      </div>
                    )}
                    <select
                      aria-label="点击墙面卡片跳转页面"
                      value={selectedObsId ? "observation" : linkKind || ""}
                      disabled={!!selectedObsId}
                      onChange={(e) => {
                        setLinkKind(e.target.value as FeltPin["link_kind"]);
                        setLinkId("");
                      }}
                    >
                      <option value="">仅墙面展示（不跳转）</option>
                      <option value="growth">点击跳转 · 幼儿成长册</option>
                      <option value="research">点击跳转 · 班级教研</option>
                      <option value="care">点击跳转 · 回应性照护</option>
                      <option value="daily">点击跳转 · 今日班况</option>
                    </select>
                  </div>
                  <div className="felt-size-control">
                    <div className="felt-size-head">
                      <span>贴片尺寸</span>
                      <strong>{Math.round(pinScale * 100)}%</strong>
                    </div>
                    <div className="felt-size-presets">
                      {SIZE_PRESETS.map((preset) => (
                        <button
                          key={preset.label}
                          type="button"
                          className={Math.abs(pinScale - preset.scale) < 0.05 ? "active" : ""}
                          onClick={() => setPinScale(preset.scale)}
                        >
                          {preset.label}
                        </button>
                      ))}
                      <input
                        type="range"
                        min={0.6}
                        max={1.8}
                        step={0.05}
                        value={pinScale}
                        aria-label="调节新贴片尺寸"
                        onChange={(e) => setPinScale(clampPinScale(Number(e.target.value)))}
                      />
                    </div>
                  </div>
                </div>
              </details>

              <div className="felt-action-row">
                <button
                  type="button"
                  className="button primary felt-submit"
                  disabled={busy}
                  onClick={() => {
                    const spot = nextAutoSpot(pins, activeWall);
                    void commitPinAt(spot.x, spot.y, activeWall, pinScale);
                  }}
                >
                  {busy ? <Loader2 size={15} className="spin" /> : <Pin size={15} />}
                  一键钉上{activeWall === "left" ? "左侧" : "右侧"}毛毡墙
                </button>
                <button
                  type="button"
                  className="felt-quick-auto"
                  disabled={busy}
                  onClick={startWallPlacement}
                >
                  <MousePointerClick size={13} /> 自选墙面位置
                </button>
              </div>
            </div>
          </section>
        )}

        <section className="felt-pin-list">
          <div className="felt-list-head">
            <h3>墙上现有贴片</h3>
            <span>
              {pins.length} / {MAX_FELT_PINS}
            </span>
          </div>
          {pins.length === 0 ? (
            <div className="felt-empty">
              <Sparkles size={20} />
              <p>毛毡墙正空着，上传一张照片或写张便签，点一下就能钉在墙上。</p>
            </div>
          ) : (
            <ul>
              {pins.map((pin) => (
                <li
                  key={pin.id}
                  className={selectedPinId === pin.id ? "highlighted" : ""}
                >
                  {pin.kind === "photo" && pin.image_url ? (
                    <img
                      className="felt-pin-thumb"
                      src={pin.image_url}
                      alt={pin.title || "毛毡墙照片"}
                    />
                  ) : (
                    <span
                      className="felt-pin-swatch"
                      style={{ background: pin.color || "#FFF8E6" }}
                    >
                      {pin.kind === "record" ? <BookOpen size={14} /> : <Pin size={14} />}
                    </span>
                  )}
                  <div className="felt-pin-copy">
                    <strong>
                      {pin.title || "未命名贴片"}{" "}
                      <small className="felt-wall-tag">{pin.wall === "left" ? "左侧墙" : "右侧墙"}</small>
                    </strong>
                    {pin.body && <p>{pin.body}</p>}
                    {canEdit && (
                      <div className="felt-pin-resize" aria-label={`调节 ${pin.title || "贴片"} 大小`}>
                        <button
                          type="button"
                          aria-label="缩小"
                          onClick={() => resizePin(pin, (pin.scale ?? 1.0) - 0.15)}
                        >
                          <Minus size={11} />
                        </button>
                        <input
                          type="range"
                          min={0.6}
                          max={1.8}
                          step={0.05}
                          value={pin.scale ?? 1.0}
                          aria-label="贴片缩放比例"
                          onChange={(e) => resizePin(pin, Number(e.target.value))}
                        />
                        <button
                          type="button"
                          aria-label="放大"
                          onClick={() => resizePin(pin, (pin.scale ?? 1.0) + 0.15)}
                        >
                          <Plus size={11} />
                        </button>
                        <span>{Math.round((pin.scale ?? 1.0) * 100)}%</span>
                      </div>
                    )}
                    {pin.link_kind && (
                      <button
                        type="button"
                        className="felt-jump-btn"
                        onClick={() => onOpenPinLink(pin)}
                      >
                        打开{LINK_LABELS[pin.link_kind] || "关联页面"} <ArrowUpRight size={12} />
                      </button>
                    )}
                  </div>
                  {canEdit && (
                    <button
                      type="button"
                      className="felt-remove-btn"
                      aria-label={`摘下 ${pin.title || "贴片"}`}
                      disabled={busy}
                      onClick={() => removePin(pin)}
                    >
                      <Trash2 size={14} />
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </aside>
  );
}
