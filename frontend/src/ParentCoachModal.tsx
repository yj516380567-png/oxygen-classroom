import { useEffect, useRef, useState } from "react";
import {
  Check,
  Copy,
  Lightbulb,
  Loader2,
  Lock,
  MessageCircleHeart,
  Mic,
  Send,
  ShieldCheck,
  Sparkles,
  X,
} from "lucide-react";
import {
  concludeDiscussion,
  createDiscussion,
  type DiscussionEvidence,
  type DiscussionSession,
  formatModelBadge,
  PARENT_SCENARIOS,
  stepDiscussion,
} from "./discussionStore";

type Props = {
  classId: string;
  initialScenarioId?: string;
  extraContext?: string;
  evidences?: DiscussionEvidence[];
  onClose: () => void;
  notice?: (msg: string, error?: boolean) => void;
};

export function ParentCoachModal({
  classId,
  initialScenarioId = "anxious_conflict",
  extraContext = "",
  evidences = [],
  onClose,
  notice,
}: Props) {
  const [scenarioId, setScenarioId] = useState(initialScenarioId);
  const [customScenario, setCustomScenario] = useState("");
  const [session, setSession] = useState<DiscussionSession | null>(null);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  const [replyInput, setReplyInput] = useState("");
  const [listening, setListening] = useState(false);
  const [copiedCard, setCopiedCard] = useState(false);
  const chatEndRef = useRef<HTMLDivElement>(null);

  async function startScenario(nextScenarioId: string, customTopic = "") {
    setScenarioId(nextScenarioId);
    setBusy(true);
    setErrorMsg("");
    try {
      const created = await createDiscussion(classId, {
        mode: "parent_coach",
        visibility: "private",
        anchor_kind: "reflection",
        persona_preset: nextScenarioId,
        topic: nextScenarioId === "custom" ? customTopic.trim() : "",
        extra_context: extraContext,
        auto_start: true,
        localSnapshot: { evidences },
      });
      setSession(created);
    } catch (err) {
      const msg = (err as Error).message || "启动家长沟通陪练失败";
      setErrorMsg(msg);
      notice?.(msg, true);
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    void startScenario(initialScenarioId);
  }, [classId, initialScenarioId]);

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
    chatEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [session?.turns.length]);

  async function sendReply() {
    if (!session || !replyInput.trim() || busy) return;
    setBusy(true);
    setErrorMsg("");
    try {
      const res = await stepDiscussion(classId, session, {
        teacher_message: replyInput.trim(),
      });
      setSession(res.session);
      setReplyInput("");
    } catch (err) {
      const msg = (err as Error).message || "发送回应失败";
      setErrorMsg(msg);
      notice?.(msg, true);
    } finally {
      setBusy(false);
    }
  }

  async function generateFinalCard() {
    if (!session || busy) return;
    setBusy(true);
    try {
      const res = await concludeDiscussion(classId, session, {
        writeback_kind: "talk_card",
      });
      setSession(res.session);
      notice?.("已生成最终温和沟通话术卡，仅本人可见");
    } catch (err) {
      notice?.((err as Error).message || "生成话术卡失败", true);
    } finally {
      setBusy(false);
    }
  }

  function startVoice() {
    const SpeechRec = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SpeechRec) {
      notice?.("当前浏览器暂不支持实时语音转文字，请直接输入文字练习");
      return;
    }
    const rec = new SpeechRec();
    rec.lang = "zh-CN";
    rec.interimResults = false;
    setListening(true);
    rec.onresult = (ev: any) => {
      const text = ev?.results?.[0]?.[0]?.transcript || "";
      if (text) setReplyInput((prev) => (prev ? `${prev} ${text}` : text));
    };
    rec.onerror = () => setListening(false);
    rec.onend = () => setListening(false);
    rec.start();
  }

  async function copyTalkCard() {
    const card = session?.decision?.talk_card;
    if (!card) return;
    const text = [card.opening, card.fact_bridge, card.home_action].filter(Boolean).join("\n\n");
    try {
      await navigator.clipboard.writeText(text);
      setCopiedCard(true);
      setTimeout(() => setCopiedCard(false), 1800);
      notice?.("已复制最终温和沟通话术，可直接发给家长");
    } catch {
      notice?.("复制失败，请手动选中复制", true);
    }
  }

  const chatTurns = (session?.turns || []).filter((t) => t.speaker_kind !== "coach");
  const latestCoach = [...(session?.turns || [])]
    .reverse()
    .find((t) => t.speaker_kind === "coach");
  const finalCard = session?.decision?.talk_card;

  return (
    <div
      className="coach-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="家长沟通私密陪练舱"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="coach-modal-shell">
        <header className="coach-modal-head">
          <div className="coach-modal-title">
            <span className="coach-badge">
              <MessageCircleHeart size={14} /> 家长沟通陪练舱
            </span>
            <h2>先演练一遍，从容回应家长关切</h2>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="关闭陪练舱">
            <X size={18} />
          </button>
        </header>

        <div className="privacy-lock-banner" role="status">
          <Lock size={14} />
          <span>
            <strong>教师个人私密练习空间</strong> · 仅本人可见，绝不进入班级公开记录、成长手册或任何园务考核
          </span>
          <ShieldCheck size={14} />
        </div>

        <div className="coach-scenario-bar" role="tablist" aria-label="选择虚拟家长情境">
          {PARENT_SCENARIOS.map((sc) => (
            <button
              key={sc.id}
              type="button"
              role="tab"
              aria-selected={scenarioId === sc.id}
              className={`coach-scenario-pill ${scenarioId === sc.id ? "active" : ""}`}
              disabled={busy}
              onClick={() => void startScenario(sc.id)}
            >
              <strong>{sc.title}</strong>
              <small>{sc.summary}</small>
            </button>
          ))}
        </div>

        <div className="coach-custom-row">
          <input
            type="text"
            value={customScenario}
            onChange={(e) => setCustomScenario(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && customScenario.trim() && !busy) {
                e.preventDefault();
                void startScenario("custom", customScenario);
              }
            }}
            placeholder="或输入自定义家长情境（如：家长投诉孩子裤子湿了没及时换 / 追问为什么没发照片）…"
            disabled={busy}
          />
          <button
            type="button"
            className="button small"
            disabled={busy || !customScenario.trim()}
            onClick={() => void startScenario("custom", customScenario)}
          >
            <Sparkles size={13} /> 生成自定义情境演练
          </button>
        </div>

        {errorMsg && (
          <div className="coach-error-banner" role="alert">
            {errorMsg}
          </div>
        )}

        <div className="coach-workspace">
          {/* Left: Simulated Parent Dialogue */}
          <section className="coach-chat-pane" aria-label="模拟家长对话区">
            <div className="coach-chat-stream">
              {chatTurns.map((turn) => {
                const badge = formatModelBadge(turn.model_used);
                return (
                  <div
                    key={turn.id}
                    className={`coach-bubble ${turn.speaker_kind === "teacher" ? "is-teacher" : "is-parent"}`}
                  >
                    <header>
                      <strong>{turn.speaker_name}</strong>
                      {turn.stance_label && <small>{turn.stance_label}</small>}
                      {badge && <span className="ai-model-pill">✦ {badge}</span>}
                    </header>
                    <p>{turn.content}</p>
                  </div>
                );
              })}
              {busy && (
                <div className="coach-typing">
                  <Loader2 size={14} className="spin" /> 正在调用 AI 实时生成家长真实回应与励主任点评…
                </div>
              )}
              <div ref={chatEndRef} />
            </div>

            <div className="coach-input-bar">
              <textarea
                rows={2}
                value={replyInput}
                onChange={(e) => setReplyInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey && replyInput.trim() && !busy) {
                    e.preventDefault();
                    void sendReply();
                  }
                }}
                placeholder="试着先接住家长的情绪，再同步一个客观现场片段（Enter 发送，不限轮次）…"
                disabled={busy}
              />
              <div className="coach-input-actions">
                <button
                  type="button"
                  className={`icon-btn ${listening ? "is-listening" : ""}`}
                  onClick={startVoice}
                  title="语音练习回应"
                  aria-label="语音练习回应"
                >
                  <Mic size={15} />
                </button>
                <button
                  type="button"
                  className="button primary small"
                  disabled={busy || !replyInput.trim()}
                  onClick={() => void sendReply()}
                >
                  <Send size={13} /> 发送回应
                </button>
              </div>
            </div>
          </section>

          {/* Right: Director Li Live Coaching Whisper Cards */}
          <aside className="coach-sidebar" aria-label="场外沟通教练实时建议">
            <div className="coach-sidebar-head">
              <Sparkles size={14} />
              <strong>场外沟通教练 · 励主任</strong>
              <span>第 {session?.round_count || 1} 轮实时拆解</span>
            </div>

            {latestCoach?.structured ? (
              <div className="coach-cards">
                {latestCoach.structured.parent_need && (
                  <article className="coach-whisper-card">
                    <h4>家长背后真实诉求</h4>
                    <p>{latestCoach.structured.parent_need}</p>
                  </article>
                )}

                {latestCoach.structured.response_review && (
                  <article className="coach-whisper-card">
                    <h4>本轮回应拆解</h4>
                    <p>{latestCoach.structured.response_review}</p>
                  </article>
                )}

                {latestCoach.structured.suggested_lines &&
                  latestCoach.structured.suggested_lines.length > 0 && (
                    <article className="coach-whisper-card highlight">
                      <h4>
                        <Lightbulb size={13} /> 推荐共情与落地句（点击填入试说）
                      </h4>
                      <div className="coach-suggest-list">
                        {latestCoach.structured.suggested_lines.map((line, idx) => (
                          <button
                            key={idx}
                            type="button"
                            className="coach-suggest-btn"
                            onClick={() =>
                              setReplyInput((prev) => (prev ? `${prev} ${line}` : line))
                            }
                          >
                            “{line}”
                          </button>
                        ))}
                      </div>
                    </article>
                  )}

                {latestCoach.structured.watch_out && (
                  <article className="coach-whisper-card warn">
                    <h4>避坑提醒</h4>
                    <p>{latestCoach.structured.watch_out}</p>
                  </article>
                )}
              </div>
            ) : null}

            {finalCard && finalCard.opening && (
              <section className="coach-final-card" aria-label="最终温和话术卡">
                <header>
                  <strong>
                    <Check size={14} /> 最终温和沟通话术卡
                  </strong>
                  <button type="button" className="button small" onClick={() => void copyTalkCard()}>
                    {copiedCard ? <Check size={13} /> : <Copy size={13} />}
                    {copiedCard ? "已复制" : "复制给家长"}
                  </button>
                </header>
                <dl>
                  <div>
                    <dt>共情开场</dt>
                    <dd>{finalCard.opening}</dd>
                  </div>
                  <div>
                    <dt>事实同步</dt>
                    <dd>{finalCard.fact_bridge}</dd>
                  </div>
                  <div>
                    <dt>家园落地</dt>
                    <dd>{finalCard.home_action}</dd>
                  </div>
                  {finalCard.boundary_note && (
                    <div>
                      <dt>专业底线</dt>
                      <dd>{finalCard.boundary_note}</dd>
                    </div>
                  )}
                </dl>
              </section>
            )}

            <button
              type="button"
              className="button primary coach-conclude-btn"
              disabled={busy || !session}
              onClick={() => void generateFinalCard()}
            >
              {busy ? <Loader2 size={14} className="spin" /> : <Check size={14} />}
              结束演练 · 一键生成最终温和话术卡
            </button>
          </aside>
        </div>
      </div>
    </div>
  );
}
