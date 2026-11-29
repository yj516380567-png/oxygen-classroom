import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowUpRight,
  Check,
  Copy,
  Loader2,
  MessageSquarePlus,
  Send,
  ShieldCheck,
  Sprout,
  X,
} from "lucide-react";
import type { Child, Observation } from "./api";
import {
  concludeDiscussion,
  startDiscussion,
  type DiscussionEvidence,
  type DiscussionSession,
  formatModelBadge,
  speakerMeta,
  stepDiscussion,
} from "./discussionStore";

type Props = {
  child: Child;
  observations: Observation[];
  onOpenObservation?: (id: string) => void;
  onClose: () => void;
  notice?: (msg: string, error?: boolean) => void;
};

const COMPASS_SECTORS = [
  { id: "explore", name: "主动探究", color: "#d5936a" },
  { id: "express", name: "多元表达", color: "#e2b775" },
  { id: "cooperate", name: "合作交往", color: "#8ca684" },
  { id: "body", name: "身体与自我照料", color: "#83a4a4" },
  { id: "think", name: "反思与问题解决", color: "#8c95b4" },
  { id: "belong", name: "安全感与归属", color: "#b08b9f" },
];

export function ChildGrowthMeeting({
  child,
  observations,
  onOpenObservation,
  onClose,
  notice,
}: Props) {
  const consented = child.consent && !child.withdrawn;
  const childConfirmedObs = useMemo(
    () =>
      consented
        ? observations
            .filter((o) => o.child_id === child.id && o.stage === "confirmed")
            .sort((a, b) => Date.parse(b.observed_at) - Date.parse(a.observed_at))
        : [],
    [consented, observations, child.id],
  );

  const [session, setSession] = useState<DiscussionSession | null>(null);
  const [busy, setBusy] = useState(false);
  const [followup, setFollowup] = useState("");
  const [checkedPoints, setCheckedPoints] = useState<string[]>([]);
  const [copiedSummary, setCopiedSummary] = useState(false);

  const localEvidences = useMemo<DiscussionEvidence[]>(() => {
    return childConfirmedObs.slice(0, 10).map((obs) => ({
      ref: `#OBS-${obs.id.slice(0, 6).toUpperCase()}`,
      kind: "observation",
      id: obs.id,
      date: obs.observed_at.slice(0, 10),
      title: obs.title,
      activity: obs.activity,
      snippet: obs.analysis?.story?.notice || obs.analysis?.notice || obs.notes || "",
      clues: (obs.analysis?.interpretations || []).map((i) => i.clue).slice(0, 4),
    }));
  }, [childConfirmedObs]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopImmediatePropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  useEffect(() => {
    if (!consented) return;
    let active = true;
    setBusy(true);
    startDiscussion(child.class_id, {
      mode: "child_review",
      anchor_kind: "child",
      anchor_id: child.id,
      topic: `${child.name} · 近期跨情境个体成长观察会`,
      participant_ids: ["recognize", "research", "respond"],
      localSnapshot: {
        anchor_kind: "child",
        anchor_id: child.id,
        child: { id: child.id, name: child.name, code: child.code },
        low_evidence: childConfirmedObs.length < 2,
        evidences: localEvidences,
      },
    }, (created) => { if (active) setSession(created); })
      .then((created) => {
        if (!active) return;
        setSession(created);
        const seed = created.turns
          .filter((t) => t.speaker_kind === "agent")
          .flatMap((t) => (t.structured?.next_checks || []).slice(0, 1));
        setCheckedPoints(seed);
      })
      .catch((err) => {
        if (active) notice?.((err as Error).message || "启动个体成长观察会失败", true);
      })
      .finally(() => {
        if (active) setBusy(false);
      });
    return () => {
      active = false;
    };
  }, [child.id, child.class_id, child.name, child.code, consented]);

  async function handleStep(customMsg?: string) {
    if (!session || busy) return;
    const msg = (customMsg ?? followup).trim();
    setBusy(true);
    try {
      const res = await stepDiscussion(child.class_id, session, {
        teacher_message: msg,
      });
      setSession(res.session);
      setFollowup("");
    } catch (err) {
      notice?.((err as Error).message || "深挖讨论失败", true);
    } finally {
      setBusy(false);
    }
  }

  function togglePoint(pt: string) {
    setCheckedPoints((prev) =>
      prev.includes(pt) ? prev.filter((x) => x !== pt) : [...prev, pt],
    );
  }

  async function handleAdoptAndCopy() {
    if (!session || busy) return;
    setBusy(true);
    try {
      const res = await concludeDiscussion(child.class_id, session, {
        adopted_points: checkedPoints,
        writeback_kind: "support_note",
      });
      setSession(res.session);
      const actions = checkedPoints.length ? checkedPoints : res.decision.action_items || [];
      const text = [
        `【个体成长观察会 · ${child.name}（${child.code}）】`,
        `依据记录：${localEvidences.map((e) => `${e.ref} ${e.title}`).join("；") || "待补充近期观察"}`,
        `教师采纳支持重点：\n${actions.map((a) => `- ${a}`).join("\n")}`,
        "注：基于可见行为线索整理，不做分数评定或横向比较。",
      ].join("\n\n");
      try {
        await navigator.clipboard.writeText(text);
        setCopiedSummary(true);
        setTimeout(() => setCopiedSummary(false), 2000);
      } catch {
        // clipboard optional
      }
      notice?.("已收束个体成长观察会并复制结论，可直接粘贴进本月成长手册");
    } catch (err) {
      notice?.((err as Error).message || "收束观察会失败", true);
    } finally {
      setBusy(false);
    }
  }

  const evidenceLookup = useMemo(() => {
    const map = new Map<string, DiscussionEvidence>();
    for (const ev of session?.context_snapshot?.evidences || localEvidences) {
      map.set(ev.ref, ev);
    }
    return map;
  }, [session?.context_snapshot?.evidences, localEvidences]);

  // Group latest round agent turns into the 3 perspective columns (识主任 / 教研老师 / 励主任)
  const latestRound = session?.round_count || 1;
  const latestAgentColumns = useMemo(() => {
    if (!session) return [];
    const roundTurns = session.turns.filter(
      (t) => t.speaker_kind === "agent" && t.round_no === latestRound,
    );
    return roundTurns.length ? roundTurns : session.turns.filter((t) => t.speaker_kind === "agent").slice(-3);
  }, [session, latestRound]);

  const teacherTurns = useMemo(
    () => (session?.turns || []).filter((t) => t.speaker_kind === "teacher"),
    [session?.turns],
  );

  const sectorStats = useMemo(() => {
    if (session?.context_snapshot?.sector_counts?.length) {
      return session.context_snapshot.sector_counts;
    }
    return COMPASS_SECTORS.map((s) => ({
      ...s,
      count: childConfirmedObs.filter((o) =>
        (o.analysis?.interpretations || []).some((it) => it.clue && it.clue.length > 0),
      ).length
        ? Math.min(childConfirmedObs.length, 1)
        : 0,
    }));
  }, [session?.context_snapshot?.sector_counts, childConfirmedObs]);

  const lowEvidence =
    session?.context_snapshot?.low_evidence ?? childConfirmedObs.length < 2;

  return (
    <div
      className="growth-meeting-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={`${child.name} 个体成长观察会`}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="growth-meeting-shell">
        <header className="growth-meeting-head">
          <div className="growth-meeting-title">
            <span className="growth-meeting-badge">
              <Sprout size={14} /> 暖木档案室 · 个体成长观察会
            </span>
            <h2>
              {consented ? `${child.name}（${child.code}）` : "授权待确认"}
              <small>已调取 {childConfirmedObs.length} 条已确认观察记录</small>
            </h2>
          </div>
          <div className="growth-meeting-ethics">
            <ShieldCheck size={14} /> 仅看个体纵向变化 · 零打分、零横向排名、零贴标签
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="关闭成长观察会">
            <X size={18} />
          </button>
        </header>

        {!consented ? (
          <div className="growth-meeting-empty">
            <AlertTriangle size={24} />
            <strong>该幼儿尚未完成家长知情同意或已撤回授权</strong>
            <p>遵循园所隐私边界，未获授权幼儿的记录不可进入多伙伴观察会。</p>
          </div>
        ) : (
          <div className="growth-meeting-body">
            {/* Evidence Ribbon + 6-Sector Coverage Counts (ZERO scores/rankings) */}
            <section className="growth-evidence-ribbon" aria-label="本轮调取的真实观察记录">
              <div className="ribbon-chips">
                <span className="ribbon-label">真实证据线索：</span>
                {localEvidences.length > 0 ? (
                  localEvidences.slice(0, 6).map((ev) => (
                    <button
                      key={ev.ref}
                      type="button"
                      className="evidence-chip is-link"
                      onClick={() => onOpenObservation?.(ev.id)}
                      title={`打开原始观察记录：${ev.title}`}
                    >
                      {ev.ref} · {ev.title.slice(0, 12)}
                      <ArrowUpRight size={11} />
                    </button>
                  ))
                ) : (
                  <span className="muted">当前暂无已确认观察记录</span>
                )}
              </div>
              <div className="sector-count-strip" aria-label="六领域观察覆盖次数">
                {sectorStats.map((sec) => (
                  <span key={sec.id} className="sector-count-pill">
                    <i style={{ background: sec.color }} />
                    {sec.name} <b>{sec.count}次</b>
                  </span>
                ))}
              </div>
            </section>

            {lowEvidence && (
              <div className="low-evidence-banner" role="status">
                <AlertTriangle size={14} />
                <span>
                  当前已确认观察记录少于 2 条，伙伴们不会下阶段性定论，以下重点帮助你明确下周补充观察的切入点。
                </span>
              </div>
            )}

            {teacherTurns.length > 0 && (
              <div className="meeting-teacher-notes">
                {teacherTurns.map((t) => (
                  <div key={t.id} className="discussion-teacher-bubble">
                    <span className="teacher-bubble-tag">第 {t.round_no} 轮 · 教师补充</span>
                    <p>{t.content}</p>
                  </div>
                ))}
              </div>
            )}

            {/* 3 Ceramic Multi-Perspective Evidence Columns */}
            {busy && !session ? (
              <div className="growth-meeting-loading">
                <Loader2 size={18} className="spin" /> 正在汇聚识主任、教研老师与励主任的跨情境证据视角…
              </div>
            ) : (
              <div className="growth-columns-grid">
                {latestAgentColumns.map((turn) => {
                  const meta = speakerMeta(turn.speaker_id, turn.speaker_name);
                  return (
                    <article key={turn.id} className="growth-column-card">
                      <header className="turn-card-head">
                        <span className="agent-dot" style={{ background: meta.color }} />
                        <div>
                          <strong>{turn.speaker_name}</strong>
                          <small className="turn-stance">{turn.stance_label}</small>
                        </div>
                        {formatModelBadge(turn.model_used) && (
                          <span className="ai-model-pill">✦ {formatModelBadge(turn.model_used)}</span>
                        )}
                        <span className="turn-round">第 {turn.round_no} 轮</span>
                      </header>

                      {turn.structured?.evidence_refs && turn.structured.evidence_refs.length > 0 && (
                        <div className="evidence-chip-row">
                          {turn.structured.evidence_refs.map((ref) => {
                            const ev = evidenceLookup.get(ref);
                            const clickable = ev?.kind === "observation" && Boolean(onOpenObservation);
                            return (
                              <button
                                key={ref}
                                type="button"
                                className={`evidence-chip ${clickable ? "is-link" : ""}`}
                                disabled={!clickable}
                                onClick={() => clickable && ev && onOpenObservation?.(ev.id)}
                              >
                                {ref}
                              </button>
                            );
                          })}
                        </div>
                      )}

                      <p className="turn-position">
                        {turn.structured?.position || turn.content}
                      </p>

                      {turn.structured?.differs_from && (
                        <div className="differs-callout">
                          <AlertTriangle size={13} />
                          <span>
                            <strong>互补/分歧：</strong>
                            {turn.structured.differs_from}
                          </span>
                        </div>
                      )}

                      {turn.structured?.next_checks && turn.structured.next_checks.length > 0 && (
                        <div className="turn-checks">
                          {turn.structured.next_checks.map((item) => {
                            const checked = checkedPoints.includes(item);
                            return (
                              <label key={item} className={`turn-check-item ${checked ? "is-checked" : ""}`}>
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() => togglePoint(item)}
                                />
                                <span>{item}</span>
                              </label>
                            );
                          })}
                        </div>
                      )}
                    </article>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {consented && (
          <footer className="growth-meeting-footer">
            <div className="interject-row">
              <input
                type="text"
                value={followup}
                onChange={(e) => setFollowup(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey && followup.trim() && !busy) {
                    e.preventDefault();
                    void handleStep();
                  }
                }}
                placeholder="补充近两周生活/游戏细节，或向三位伙伴追问具体问题（不设轮次上限）…"
              />
              <button
                type="button"
                className="icon-btn primary"
                disabled={busy || !session || !followup.trim()}
                onClick={() => void handleStep()}
                aria-label="发送补充并深挖一轮"
              >
                <Send size={14} />
              </button>
            </div>

            <div className="growth-meeting-actions">
              <button
                type="button"
                className="button small"
                disabled={busy || !session}
                onClick={() => void handleStep("")}
              >
                {busy ? <Loader2 size={13} className="spin" /> : <MessageSquarePlus size={13} />}
                继续深挖一轮（当前第 {latestRound} 轮）
              </button>
              <button
                type="button"
                className="button primary small"
                disabled={busy || !session}
                onClick={() => void handleAdoptAndCopy()}
              >
                {copiedSummary ? <Check size={13} /> : <Copy size={13} />}
                {copiedSummary
                  ? "已复制采纳结论 · 可直接贴入成长手册"
                  : `采纳已选 ${checkedPoints.length} 条 · 复制汇入本月成长手册`}
              </button>
            </div>
          </footer>
        )}
      </div>
    </div>
  );
}
