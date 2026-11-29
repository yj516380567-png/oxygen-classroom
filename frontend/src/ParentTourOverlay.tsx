import { useEffect, useMemo, useRef, useState } from "react";
import {
  BookOpen,
  ChevronLeft,
  ChevronRight,
  Pause,
  Play,
  Sparkles,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import type { Child, Observation } from "./api";
import {
  buildFamilyTalkCard,
  cleanActivityLabel,
  mapActivityToZone,
  ZONE_LABEL_MAP,
  type ClassroomZoneId,
} from "./spatialIntelligence";

export type TourFocusTarget = "diorama" | "archive" | "outdoor" | `zone:${ClassroomZoneId}`;

type TourStop = {
  id: string;
  badge: string;
  title: string;
  target: TourFocusTarget;
  narration: string;
  childQuote?: string;
  clue?: string;
  homeQuestion?: string;
  obsId?: string;
};

type Props = {
  open: boolean;
  teacherName: string;
  childrenList: Child[];
  observations: Observation[];
  onClose: () => void;
  onFocusStop: (target: TourFocusTarget) => void;
  onOpenPocketWorld: (childId: string) => void;
  onOpenObservation: (obsId: string) => void;
};

export function ParentTourOverlay({
  open,
  teacherName,
  childrenList,
  observations,
  onClose,
  onFocusStop,
  onOpenPocketWorld,
  onOpenObservation,
}: Props) {
  const consented = useMemo(
    () => childrenList.filter((c) => c.consent && !c.withdrawn),
    [childrenList],
  );
  const defaultChildId = useMemo(() => {
    const withObs = consented.find((c) =>
      observations.some((o) => o.stage === "confirmed" && o.child_id === c.id),
    );
    return withObs?.id || consented[0]?.id || "";
  }, [consented, observations]);

  const [childId, setChildId] = useState(defaultChildId);
  const [stepIdx, setStepIdx] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [muted, setMuted] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    if (!childId && defaultChildId) setChildId(defaultChildId);
  }, [childId, defaultChildId]);

  const child = consented.find((c) => c.id === childId) || consented[0] || null;

  const stops: TourStop[] = useMemo(() => {
    if (!child) return [];
    const childObs = observations
      .filter((o) => o.stage === "confirmed" && o.child_id === child.id)
      .slice(0, 4);
    const teacherCall = teacherName ? `${teacherName}老师` : "班主任老师";

    const list: TourStop[] = [
      {
        id: "welcome",
        badge: "家长伴游 · 第 1 站",
        title: `欢迎来到氧气教室，跟我一起看看${child.name}在园的一天`,
        target: "diorama",
        narration: `${child.name}的爸爸妈妈您好，我是${teacherCall}！今天我带着您慢慢逛一逛我们班的室内七大区角和阳光户外庭院，看看${child.name}最近最投入的探索瞬间。`,
      },
    ];

    if (childObs.length > 0) {
      childObs.forEach((obs, idx) => {
        const zone = mapActivityToZone(obs.activity, obs.title, obs.notes);
        const zName = ZONE_LABEL_MAP[zone];
        const activity = cleanActivityLabel(obs.activity, obs.title, obs.notes);
        const quote = obs.analysis?.quotes?.[0]?.text || "";
        const clue = obs.analysis?.interpretations?.[0]?.clue || "";
        const noticeText = (obs.analysis?.story?.notice || obs.notes || "").replace(/\s+/g, " ").trim();
        const talk = buildFamilyTalkCard(obs);
        list.push({
          id: `obs-${obs.id}`,
          badge: `第 ${idx + 2} 站 · ${zName}`,
          title: `在「${activity}」里：《${obs.title}》`,
          target: zone === "sports" ? "outdoor" : `zone:${zone}`,
          narration: `我们现在来到了${zName}。在这里，我记录下了${child.name}的「${obs.title}」。${noticeText.slice(0, 88)}${quote ? ` 当时孩子还认真地说了一句：“${quote}”。` : ""}`,
          childQuote: quote || undefined,
          clue: clue || undefined,
          homeQuestion: talk.questions[0],
          obsId: obs.id,
        });
      });
    } else {
      list.push({
        id: "outdoor-walk",
        badge: "第 2 站 · 阳光户外体能庭院",
        title: `走出折叠玻璃门，看看每天奔跑攀爬的阳光草坪`,
        target: "outdoor",
        narration: `推开教室南侧的折叠玻璃门就是我们的阳光木平台与体能草坪，每天孩子们都在平衡木、踏脚石和木质滑梯上自由舒展身体。`,
      });
    }

    list.push({
      id: "archive-finale",
      badge: `终点站 · 玻璃幼儿档案室`,
      title: `${child.name}的专属成长档案盒（已珍藏 ${childObs.length} 份故事）`,
      target: "archive",
      narration: `最后我们来到教室北侧的暖光玻璃档案室，${child.name}每一次专注探索、童言妙语和作品都被用心珍藏在专属档案盒里。今晚回家不妨和宝贝轻松聊聊今天的故事吧！`,
    });
    return list;
  }, [child, observations, teacherName]);

  const currentStop = stops[stepIdx] || stops[0] || null;

  // Trigger 3D camera glide & warm teacher-voice Web Speech narration whenever stop changes
  useEffect(() => {
    if (!open || !currentStop) return;
    onFocusStop(currentStop.target);

    const synth = typeof window !== "undefined" ? window.speechSynthesis : null;
    if (synth) synth.cancel();

    if (playing && !muted && synth) {
      try {
        const utter = new SpeechSynthesisUtterance(currentStop.narration);
        utter.lang = "zh-CN";
        utter.rate = 0.96;
        utter.pitch = 1.04;
        const voices = synth.getVoices();
        const zhVoice = voices.find((v) => /zh|cmn|chinese/i.test(v.lang));
        if (zhVoice) utter.voice = zhVoice;
        synth.speak(utter);
      } catch {
        // Ignore speech synthesis errors on headless browsers
      }
    }

    if (timerRef.current) window.clearTimeout(timerRef.current);
    if (playing && stepIdx < stops.length - 1) {
      timerRef.current = window.setTimeout(() => {
        setStepIdx((i) => Math.min(stops.length - 1, i + 1));
      }, 9500);
    }

    return () => {
      if (timerRef.current) window.clearTimeout(timerRef.current);
    };
  }, [open, currentStop?.id, playing, muted, stepIdx, stops.length]);

  useEffect(() => {
    if (!open && typeof window !== "undefined" && window.speechSynthesis) {
      window.speechSynthesis.cancel();
    }
  }, [open]);

  if (!open || !currentStop || !child) return null;

  return (
    <div
      role="region"
      aria-label="家长端班主任声音伴游漫游"
      style={{
        position: "fixed",
        left: "50%",
        bottom: 20,
        transform: "translateX(-50%)",
        width: "min(740px, calc(100vw - 32px))",
        zIndex: 54,
        borderRadius: 22,
        background: "rgba(253, 250, 244, 0.95)",
        backdropFilter: "blur(20px)",
        boxShadow: "0 20px 56px rgba(24, 38, 30, 0.24), 0 0 0 1px rgba(186, 166, 134, 0.36)",
        padding: "14px 18px 16px",
        color: "#1e3429",
      }}
    >
      {/* Top Bar: Teacher Narration Badge + Child Selector + Audio & Close */}
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <span
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 5,
              padding: "4px 10px",
              borderRadius: 99,
              background: "#2f6b4f",
              color: "#fff",
              fontSize: 11.5,
              fontWeight: 700,
            }}
          >
            <Sparkles size={12} /> 班主任声音伴游
          </span>
          <select
            aria-label="选择伴游幼儿"
            value={child.id}
            onChange={(e) => {
              setChildId(e.target.value);
              setStepIdx(0);
            }}
            style={{
              padding: "4px 10px",
              borderRadius: 99,
              border: "1px solid #d4c9b6",
              background: "#fff",
              fontSize: 12,
              fontWeight: 650,
              color: "#223f30",
            }}
          >
            {consented.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name} 的在园一日
              </option>
            ))}
          </select>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <button
            type="button"
            onClick={() => setMuted((m) => !m)}
            title={muted ? "开启班主任语音播报" : "静音"}
            style={{
              border: "1px solid #d6ccba",
              background: "#fff",
              borderRadius: 9,
              width: 30,
              height: 30,
              display: "grid",
              placeItems: "center",
              cursor: "pointer",
              color: "#2d4c3b",
            }}
          >
            {muted ? <VolumeX size={14} /> : <Volume2 size={14} />}
          </button>
          <button
            type="button"
            onClick={() => setPlaying((p) => !p)}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 4,
              padding: "5px 10px",
              borderRadius: 9,
              border: "1px solid #2f6b4f",
              background: playing ? "#eef7f0" : "#2f6b4f",
              color: playing ? "#21573b" : "#fff",
              fontSize: 12,
              fontWeight: 650,
              cursor: "pointer",
            }}
          >
            {playing ? <Pause size={13} /> : <Play size={13} />}
            {playing ? "暂停漫游" : "继续漫游"}
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="退出家长伴游"
            style={{
              border: "none",
              background: "rgba(44,72,56,0.08)",
              borderRadius: 9,
              width: 30,
              height: 30,
              display: "grid",
              placeItems: "center",
              cursor: "pointer",
              color: "#2c4838",
            }}
          >
            <X size={15} />
          </button>
        </div>
      </div>

      {/* Main Story Card */}
      <div style={{ marginTop: 10 }}>
        <div style={{ fontSize: 11.5, fontWeight: 700, color: "#8c612b" }}>
          {currentStop.badge} · {stepIdx + 1} / {stops.length}
        </div>
        <div style={{ fontSize: 16, fontWeight: 800, color: "#1a3527", marginTop: 2 }}>
          {currentStop.title}
        </div>
        <div style={{ fontSize: 13, lineHeight: 1.62, color: "#364c40", marginTop: 6 }}>
          {currentStop.narration}
        </div>

        {(currentStop.childQuote || currentStop.homeQuestion) && (
          <div style={{ display: "grid", gridTemplateColumns: currentStop.childQuote && currentStop.homeQuestion ? "1fr 1fr" : "1fr", gap: 8, marginTop: 9 }}>
            {currentStop.childQuote && (
              <div style={{ padding: "8px 11px", borderRadius: 11, background: "#f2f8f3", borderLeft: "3px solid #2f6b4f", fontSize: 12 }}>
                <strong style={{ color: "#21553a" }}>💬 孩子在园真实童言：</strong>
                <span style={{ color: "#2e4639" }}>“{currentStop.childQuote}”</span>
              </div>
            )}
            {currentStop.homeQuestion && (
              <div style={{ padding: "8px 11px", borderRadius: 11, background: "#fbf6ec", borderLeft: "3px solid #cf9448", fontSize: 12 }}>
                <strong style={{ color: "#8c571c" }}>🏡 今晚亲子开聊：</strong>
                <span style={{ color: "#4d4131" }}>{currentStop.homeQuestion}</span>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Bottom Step Controls */}
      <div style={{ marginTop: 12, display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
        <div style={{ display: "flex", gap: 5 }}>
          {stops.map((st, idx) => (
            <button
              key={st.id}
              type="button"
              onClick={() => setStepIdx(idx)}
              aria-label={`跳转到第 ${idx + 1} 站`}
              style={{
                width: idx === stepIdx ? 24 : 8,
                height: 8,
                borderRadius: 99,
                border: "none",
                background: idx === stepIdx ? "#2f6b4f" : "#d4cab8",
                cursor: "pointer",
                transition: "all 0.2s",
              }}
            />
          ))}
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 7 }}>
          {currentStop.obsId && (
            <button
              type="button"
              onClick={() => onOpenObservation(currentStop.obsId!)}
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 4,
                padding: "5px 11px",
                borderRadius: 99,
                border: "1px solid #c6d6ca",
                background: "#fff",
                color: "#25553b",
                fontSize: 12,
                fontWeight: 650,
                cursor: "pointer",
              }}
            >
              <BookOpen size={13} /> 看完整故事
            </button>
          )}
          {stepIdx === stops.length - 1 && (
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenPocketWorld(child.id);
              }}
              style={{
                padding: "5px 12px",
                borderRadius: 99,
                border: "none",
                background: "#2f6b4f",
                color: "#fff",
                fontSize: 12,
                fontWeight: 700,
                cursor: "pointer",
              }}
            >
              打开 {child.name}的成长口袋世界 →
            </button>
          )}
          <button
            type="button"
            disabled={stepIdx === 0}
            onClick={() => setStepIdx((i) => Math.max(0, i - 1))}
            style={{
              border: "1px solid #d4cab8",
              background: "#fff",
              borderRadius: 9,
              padding: "4px 9px",
              display: "inline-flex",
              alignItems: "center",
              gap: 2,
              fontSize: 12,
              cursor: stepIdx === 0 ? "not-allowed" : "pointer",
              opacity: stepIdx === 0 ? 0.45 : 1,
            }}
          >
            <ChevronLeft size={14} /> 上一站
          </button>
          <button
            type="button"
            disabled={stepIdx >= stops.length - 1}
            onClick={() => setStepIdx((i) => Math.min(stops.length - 1, i + 1))}
            style={{
              border: "none",
              background: "#2f6b4f",
              color: "#fff",
              borderRadius: 9,
              padding: "4px 10px",
              display: "inline-flex",
              alignItems: "center",
              gap: 2,
              fontSize: 12,
              fontWeight: 650,
              cursor: stepIdx >= stops.length - 1 ? "not-allowed" : "pointer",
              opacity: stepIdx >= stops.length - 1 ? 0.45 : 1,
            }}
          >
            下一站 <ChevronRight size={14} />
          </button>
        </div>
      </div>
    </div>
  );
}
