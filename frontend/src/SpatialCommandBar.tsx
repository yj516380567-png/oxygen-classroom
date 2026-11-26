import { useEffect, useRef, useState } from "react";
import { ArrowRight, BookOpen, Compass, Sparkles, X } from "lucide-react";
import type { Child, Observation } from "./api";
import {
  cleanActivityLabel,
  parseSpatialCommand,
  type SpatialAnalytics,
  type SpatialCommandResult,
  type ZoneLayoutItem,
} from "./spatialIntelligence";

type Props = {
  open: boolean;
  classId: string;
  onClose: () => void;
  childrenList: Child[];
  observations: Observation[];
  analytics: SpatialAnalytics;
  zones: ZoneLayoutItem[];
  onExecute: (result: SpatialCommandResult) => void;
  onOpenPocketWorld: (childId: string) => void;
  onOpenChildArchive: (childId: string) => void;
  onOpenObservation: (obsId: string) => void;
};

export function SpatialCommandBar({
  open,
  classId,
  onClose,
  childrenList,
  observations,
  analytics,
  zones,
  onExecute,
  onOpenPocketWorld,
  onOpenChildArchive,
  onOpenObservation,
}: Props) {
  const [query, setQuery] = useState("");
  const [result, setResult] = useState<SpatialCommandResult | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  // Clear cached query/results whenever class changes or bar closes so private data never persists across switches
  useEffect(() => {
    setQuery("");
    setResult(null);
  }, [classId]);

  useEffect(() => {
    if (!open) {
      setQuery("");
      setResult(null);
      return;
    }
    const t = window.setTimeout(() => inputRef.current?.focus(), 40);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (e.defaultPrevented) return;
        e.preventDefault();
        e.stopImmediatePropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.clearTimeout(t);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [open, onClose]);

  if (!open) return null;

  // Live eligibility guards (strict consent && !withdrawn enforcement even if roster updates while open!)
  const eligibleChildMap = new Map(analytics.eligibleChildren.map((c) => [c.id, c]));
  const eligibleObsMap = new Map(analytics.filteredObservations.map((o) => [o.id, o]));
  const liveMatchedChildren = result
    ? result.matchedChildren.filter((c) => eligibleChildMap.has(c.id))
    : [];
  const liveMatchedObservations = result
    ? result.matchedObservations.filter(
        (o) => eligibleObsMap.has(o.id) && eligibleChildMap.has(o.child_id),
      )
    : [];

  const firstEligible = analytics.eligibleChildren[0];
  const starters = [
    "谁近期还没观察到？",
    "看看区角热力分布",
    "同伴社交连线",
    "回放本学期成长",
    "自定义区角摆位",
    ...(firstEligible ? [`看看 ${firstEligible.name} 的记录`] : []),
  ];

  function submitText(text: string) {
    const clean = text.trim();
    setQuery(clean);
    if (!clean) {
      setResult(null);
      return;
    }
    const res = parseSpatialCommand(clean, childrenList, observations, analytics, zones);
    setResult(res);
    onExecute(res);
    if (res.openFelt || res.openTimeline || res.openLayoutEdit) {
      onClose();
    }
  }

  return (
    <div
      className="spatial-cmd-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="问教室空间指令栏"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="spatial-cmd-panel">
        <form
          className="spatial-cmd-input-row"
          onSubmit={(e) => {
            e.preventDefault();
            submitText(query);
          }}
        >
          <Sparkles size={18} className="spatial-cmd-icon" aria-hidden="true" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="问教室一句话：如“谁最近还没观察到”“看看建构区”“输入幼儿姓名”…"
            aria-label="输入教室空间指令"
          />
          {query && (
            <button
              type="button"
              className="spatial-cmd-clear"
              aria-label="清空输入"
              onClick={() => {
                setQuery("");
                setResult(null);
                inputRef.current?.focus();
              }}
            >
              <X size={14} />
            </button>
          )}
          <button type="submit" className="spatial-cmd-go" aria-label="执行指令">
            <ArrowRight size={15} />
          </button>
          <button type="button" className="spatial-cmd-close" onClick={onClose} aria-label="关闭指令栏">
            <kbd>Esc</kbd>
          </button>
        </form>

        <div className="spatial-cmd-starters">
          {starters.map((s) => (
            <button key={s} type="button" onClick={() => submitText(s)}>
              {s}
            </button>
          ))}
        </div>

        {result && (
          <div className="spatial-cmd-results">
            <p className="spatial-cmd-summary">
              <Compass size={15} aria-hidden="true" />
              <span>{result.summary}</span>
            </p>

            {liveMatchedChildren.length > 0 && (
              <div className="spatial-cmd-group">
                <h4>相关幼儿</h4>
                <div className="spatial-cmd-chips">
                  {liveMatchedChildren.map((child) => (
                    <div key={child.id} className="spatial-cmd-child-card">
                      <div>
                        <strong>{child.name}</strong>
                        <span>{analytics.countsByChild[child.id] || 0} 条观察</span>
                      </div>
                      <div className="spatial-cmd-child-actions">
                        <button
                          type="button"
                          className="primary-mini"
                          onClick={() => {
                            if (!eligibleChildMap.has(child.id)) return;
                            onClose();
                            onOpenPocketWorld(child.id);
                          }}
                        >
                          <Sparkles size={12} /> 口袋世界
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            if (!eligibleChildMap.has(child.id)) return;
                            onClose();
                            onOpenChildArchive(child.id);
                          }}
                        >
                          档案
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {liveMatchedObservations.length > 0 && (
              <div className="spatial-cmd-group">
                <h4>成长证据</h4>
                <ul className="spatial-cmd-obs-list">
                  {liveMatchedObservations.map((obs) => (
                    <li key={obs.id}>
                      <button
                        type="button"
                        onClick={() => {
                          if (!eligibleObsMap.has(obs.id) || !eligibleChildMap.has(obs.child_id)) return;
                          onClose();
                          onOpenObservation(obs.id);
                        }}
                      >
                        <BookOpen size={14} aria-hidden="true" />
                        <span>
                          <strong>{obs.title || "未命名观察"}</strong>
                          <small>
                            {obs.child_name} · {cleanActivityLabel(obs.activity, obs.title, obs.notes)}
                          </small>
                        </span>
                        <em>查看 →</em>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <div className="spatial-cmd-footer">
              <span className="muted">镜头与空间透镜已在背后同步更新</span>
              <button type="button" className="secondary" onClick={onClose}>
                回到 3D 教室查看
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
