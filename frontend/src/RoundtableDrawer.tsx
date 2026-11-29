import { officePartnerFor } from "./officeData";
import { createClassAgent, updateClassAgent, type StudioAgent } from "./studioStore";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Check,
  Copy,
  Loader2,
  MessageSquarePlus,
  Mic,
  Pin,
  Play,
  RotateCcw,
  Send,
  Sparkles,
  Users,
  X,
} from "lucide-react";
import type { FeltPin, OfficeRole } from "./officeData";
import {
  concludeDiscussion,
  readDiscussion,
  startDiscussion,
  type DiscussionEvidence,
  type DiscussionSession,
  formatModelBadge,
  KINDERGARTEN_ROLE_PRESETS,
  ROUNDTABLE_TOPIC_PRESETS,
  speakerMeta,
  stepDiscussion,
} from "./discussionStore";

type Props = {
  classId: string;
  canEdit: boolean;
  roles: OfficeRole[];
  monthTheme?: string;
  initialTopic?: string;
  customPerspectives: StudioAgent[];
  onPerspectiveChange: (agent: StudioAgent) => void;
  onActiveChange: (participants: string[], activeSpeaker: string | null) => void;
  onPinCreated?: (pin: FeltPin) => void;
  onOpenObservation?: (id: string) => void;
  onClose: () => void;
  notice: (msg: string, error?: boolean) => void;
};

type CandidateAgent = {
  id: string;
  name: string;
  title: string;
  color: string;
  isPerspective?: boolean;
};

export function RoundtableDrawer({
  classId,
  canEdit,
  roles,
  customPerspectives,
  onPerspectiveChange,
  monthTheme,
  initialTopic,
  onActiveChange,
  onPinCreated,
  onOpenObservation,
  onClose,
  notice,
}: Props) {
  const candidates = useMemo<CandidateAgent[]>(() => {
    const out: CandidateAgent[] = roles.map((r) => ({
      id: r.id,
      name: r.name,
      title: r.title,
      color: r.avatar_color || speakerMeta(r.id, r.name).color,
      isPerspective: !officePartnerFor(r.id),
    }));
    const existingNames = new Set(out.map((a) => a.name));
    for (const preset of KINDERGARTEN_ROLE_PRESETS) {
      if (!existingNames.has(preset.name)) {
        out.push({
          id: preset.id,
          name: preset.name,
          title: preset.title,
          color: preset.avatar_color,
          isPerspective: true,
        });
      }
    }
    return out;
  }, [roles]);

  const [topic, setTopic] = useState(
    initialTopic ||
      (monthTheme
        ? `围绕本月主题「${monthTheme}」开展课程与区域调整审议`
        : "自主游戏与一日生活优化：是否调整建构区材料与过渡规则"),
  );
  const [selectedIds, setSelectedIds] = useState<string[]>([
    "notice",
    "coordinator",
    "preset_child_voice",
    "preset_safety_policy",
  ]);
  const [session, setSession] = useState<DiscussionSession | null>(null);
  const [busy, setBusy] = useState(false);
  const [started, setStarted] = useState(false);
  const [roundError, setRoundError] = useState("");
  const inFlight = useRef(false);
  const lastSubmitted = useRef("");
  const [activeSpeaker, setActiveSpeaker] = useState<string | null>(null);
  const [interjection, setInterjection] = useState("");
  const [adoptedPoints, setAdoptedPoints] = useState<string[]>([]);
  const [showConclude, setShowConclude] = useState(false);
  const [teacherDecision, setTeacherDecision] = useState("");
  const [feltWall, setFeltWall] = useState<"right" | "left">("right");
  const [copied, setCopied] = useState(false);
  const [listening, setListening] = useState(false);
  const [perspectiveId, setPerspectiveId] = useState("");
  const [perspectiveName, setPerspectiveName] = useState("");
  const [perspectivePrompt, setPerspectivePrompt] = useState("");
  const [savingPerspective, setSavingPerspective] = useState(false);
  const editingPerspective = customPerspectives.find((agent) => agent.id === perspectiveId);

  function editPerspective(id: string) {
    const chosen = customPerspectives.find((agent) => agent.id === id);
    setPerspectiveId(id);
    setPerspectiveName(chosen?.name ?? "");
    setPerspectivePrompt(chosen?.prompt_text ?? "");
  }

  async function savePerspective(enabled?: boolean) {
    if (savingPerspective || busy || !canEdit) return;
    const name = perspectiveName.trim();
    const prompt = perspectivePrompt.trim();
    if (enabled === undefined && (!name || !prompt)) return;
    setSavingPerspective(true);
    try {
      const result = editingPerspective
        ? await updateClassAgent(classId, editingPerspective.id,
            enabled === undefined ? { name, prompt_text: prompt } : { enabled })
        : await createClassAgent(classId, {
            name, title: "圆桌视角", prompt_text: prompt, handoff_to: [],
            model_id: "", avatar_color: "#8da393", avatar_style: "neat",
          });
      if (result.localOnly) {
        notice("后台连接后才可将此视角加入圆桌", true);
        return;
      }
      onPerspectiveChange(result.agent);
      if (!result.agent.enabled) {
        setSelectedIds((previous) => previous.filter((id) => id !== result.agent.id));
      }
      if (!editingPerspective) editPerspective("");
      notice(enabled === undefined ? "已保存圆桌视角" : enabled ? "已启用圆桌视角" : "已停用圆桌视角");
    } catch (issue) {
      notice((issue as Error).message || "保存圆桌视角失败", true);
    } finally {
      setSavingPerspective(false);
    }
  }
  const streamEndRef = useRef<HTMLDivElement>(null);
  const onActiveChangeRef = useRef(onActiveChange);
  onActiveChangeRef.current = onActiveChange;

  // Sync 3D table-gathering seats & active speaker ring
  useEffect(() => {
    const tableIds = (session?.participant_ids || selectedIds).filter((id) =>
      roles.some((r) => r.id === id && officePartnerFor(r.id)),
    );
    onActiveChangeRef.current(tableIds, activeSpeaker);
  }, [session?.participant_ids, selectedIds, activeSpeaker, roles]);

  useEffect(() => {
    return () => onActiveChangeRef.current([], null);
  }, []);

  useEffect(() => {
    streamEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [session?.turns.length]);

  function toggleParticipant(id: string) {
    setSelectedIds((prev) => {
      if (prev.includes(id)) {
        if (prev.length <= 2) return prev;
        return prev.filter((x) => x !== id);
      }
      if (prev.length >= 5) {
        notice("单场圆桌最多邀请 5 位伙伴，便于高效聚焦讨论");
        return prev;
      }
      return [...prev, id];
    });
  }

  function applyTopicPreset(preset: (typeof ROUNDTABLE_TOPIC_PRESETS)[number]) {
    setTopic(preset.topic);
    const ids = preset.participants.map((id) => officePartnerFor(id)?.roleId ?? id);
    const valid = [...new Set(ids)].filter((id) => candidates.some((c) => c.id === id));
    if (valid.length >= 2) setSelectedIds(valid);
  }

  const sessionId = session?.id;
  useEffect(() => {
    if (!busy || !sessionId) return;
    const controller = new AbortController();
    let timer: number | undefined;
    async function poll() {
      try {
        const updated = await readDiscussion(sessionId!, controller.signal);
        if (!controller.signal.aborted) {
          setSession((current) => current?.id === updated.id &&
            updated.round_count >= current.round_count && updated.turns.length > current.turns.length
            ? updated : current);
        }
      } catch {
        // The submission request owns the error. A progress read can be retried independently.
      }
      if (!controller.signal.aborted) timer = window.setTimeout(poll, 1800);
    }
    void poll();
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [busy, sessionId]);

  async function handleStart() {
    if (inFlight.current || selectedIds.length < 2 || !canEdit || !topic.trim()) return;
    inFlight.current = true;
    lastSubmitted.current = "";
    setStarted(true);
    setBusy(true);
    setRoundError("");
    setActiveSpeaker(selectedIds[0] ?? null);
    try {
      const finished = await startDiscussion(classId, {
        mode: "roundtable",
        anchor_kind: monthTheme ? "theme" : "free",
        topic: topic.trim(),
        participant_ids: selectedIds,
      }, setSession);
      setSession(finished);
      setActiveSpeaker(finished.turns.at(-1)?.speaker_id ?? null);
    } catch (issue) {
      setRoundError((issue as Error).message || "首轮研判启动失败");
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  async function handleNextRound(withMessage?: string) {
    if (!session || inFlight.current || busy || !canEdit) return;
    const draft = interjection;
    const message = (withMessage ?? draft).trim();
    lastSubmitted.current = message;
    inFlight.current = true;
    setBusy(true);
    setRoundError("");
    setActiveSpeaker(session.participant_ids[0] ?? null);
    try {
      const result = await stepDiscussion(classId, session, {
        teacher_message: message,
        participant_ids: selectedIds,
      });
      setSession(result.session);
      if (message && draft.trim() === message) {
        setInterjection((current) => current === draft ? "" : current);
      }
      setActiveSpeaker(result.new_turns.at(-1)?.speaker_id ?? null);
    } catch (issue) {
      setRoundError((issue as Error).message || "本轮研判失败");
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  function toggleAdopt(point: string) {
    setAdoptedPoints((prev) =>
      prev.includes(point) ? prev.filter((p) => p !== point) : [...prev, point],
    );
  }

  async function handleConclude(writeback: "none" | "felt_pin") {
    if (!session) return;
    setBusy(true);
    try {
      const res = await concludeDiscussion(classId, session, {
        teacher_decision: teacherDecision.trim(),
        adopted_points: adoptedPoints,
        writeback_kind: writeback,
        felt_wall: feltWall,
        felt_title: `教研决议 · ${session.topic.slice(0, 26)}`,
      });
      setSession(res.session);
      setShowConclude(false);
      setActiveSpeaker(null);
      if (writeback === "felt_pin" && res.felt_pin) {
        onPinCreated?.(res.felt_pin);
        notice(`已收束教研决议并钉上${feltWall === "left" ? "左侧" : "右侧"}毛毡墙`);
      } else {
        notice("已收束本次方桌教研结论");
      }
    } catch (err) {
      notice((err as Error).message || "收束讨论失败", true);
    } finally {
      setBusy(false);
    }
  }

  function handleVoiceInput() {
    const SpeechRec = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SpeechRec) {
      notice("当前浏览器暂不支持实时语音转文字，可直接打字插话");
      return;
    }
    const rec = new SpeechRec();
    rec.lang = "zh-CN";
    rec.interimResults = false;
    setListening(true);
    rec.onresult = (ev: any) => {
      const text = ev?.results?.[0]?.[0]?.transcript || "";
      if (text) setInterjection((prev) => (prev ? `${prev} ${text}` : text));
    };
    rec.onerror = () => setListening(false);
    rec.onend = () => setListening(false);
    rec.start();
  }

  async function copyDecision() {
    if (!session?.decision?.summary) return;
    const d = session.decision;
    const text = [
      `【氧气教室 · 方桌教研决议】${session.topic}`,
      `结论：${d.summary}`,
      d.action_items?.length ? `采纳动作：\n${d.action_items.map((a) => `- ${a}`).join("\n")}` : "",
      d.preserved_divergences?.length
        ? `保留分歧（待现场观察验证）：\n${d.preserved_divergences.map((a) => `- ${a}`).join("\n")}`
        : "",
    ]
      .filter(Boolean)
      .join("\n\n");
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
      notice("已复制圆桌教研决议");
    } catch {
      notice("复制失败，请手动选中复制", true);
    }
  }

  const evidenceLookup = useMemo(() => {
    const map = new Map<string, DiscussionEvidence>();
    for (const ev of session?.context_snapshot?.evidences || []) {
      map.set(ev.ref, ev);
    }
    return map;
  }, [session?.context_snapshot?.evidences]);

  return (
    <aside className="roundtable-drawer" aria-label="方桌多伙伴圆桌会">
      <header className="roundtable-head">
        <div className="roundtable-title">
          <span className="roundtable-badge">
            <Users size={13} /> 中央方桌 · 多伙伴圆桌会
          </span>
          <h3>{session?.topic || (started ? topic : "邀请虚拟教研团队围桌探讨")}</h3>
        </div>
        <div className="roundtable-head-actions">
          {session && (
            <button
              type="button"
              className="text-button"
              onClick={() => {
                setSession(null);
                setStarted(false);
                setRoundError("");
                setAdoptedPoints([]);
                setTeacherDecision("");
                setShowConclude(false);
                setActiveSpeaker(null);
              }}
              title="重新发起新议题"
            >
              <RotateCcw size={13} /> 新议题
            </button>
          )}
          <button type="button" className="icon-btn" onClick={onClose} aria-label="关闭圆桌会">
            <X size={16} />
          </button>
        </div>
      </header>

      <div className="roundtable-body">
        {!session && started ? (
          <div className="roundtable-stream">
            <p role="status">{busy ? "正在创建讨论、读取班级资料。你可以先写下想法。" : "可以重新尝试，已输入的内容会保留。"}</p>
          </div>
        ) : !session ? (
          <div className="roundtable-setup">
            <p className="roundtable-charter-note">
              <Sparkles size={13} />
              <span>
                不设默认轮次与字数限制，各位伙伴按真实职责客观研判、保留分歧、零客套废话；你可以随时插话或拿定主意收束。
              </span>
            </p>

            <div className="roundtable-field">
              <span className="roundtable-label">高频教研场景一键带入</span>
              <div className="roundtable-preset-row">
                {ROUNDTABLE_TOPIC_PRESETS.map((p) => (
                  <button
                    key={p.label}
                    type="button"
                    className="roundtable-chip"
                    onClick={() => applyTopicPreset(p)}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            </div>

            <label className="roundtable-field">
              <span className="roundtable-label">讨论议题与现场困惑</span>
              <textarea
                rows={3}
                value={topic}
                onChange={(e) => setTopic(e.target.value)}
                placeholder="例如：准备开展《秋天的秘密》主题活动，怎么兼顾孩子兴趣、保教分工和去小学化？"
              />
            </label>

            <div className="roundtable-field">
              <span className="roundtable-label">
                围桌参与视角（已选 {selectedIds.length} / 5 位）
              </span>
              <div className="roundtable-agent-grid">
                {candidates.map((agent) => {
                  const picked = selectedIds.includes(agent.id);
                  return (
                    <button
                      key={agent.id}
                      type="button"
                      className={`roundtable-agent-pill ${picked ? "is-picked" : ""}`}
                      aria-pressed={picked}
                      disabled={busy}
                      onClick={() => toggleParticipant(agent.id)}
                    >
                      <span className="agent-dot" style={{ background: agent.color }} />
                      <span className="roundtable-agent-meta">
                        <strong>{agent.name}</strong>
                        <small>{agent.isPerspective ? "圆桌视角" : "常驻伙伴"}</small>
                      </span>
                      {picked && <Check size={13} />}
                    </button>
                  );
                })}
              </div>
            </div>

            {canEdit && (
              <details className="hub-settings-fold">
                <summary>管理自定义视角</summary>
                <label className="roundtable-field">
                  <span className="roundtable-label">选择视角</span>
                  <select value={perspectiveId} disabled={savingPerspective || busy}
                    onChange={(event) => editPerspective(event.target.value)}>
                    <option value="">新增视角</option>
                    {customPerspectives.map((agent) => (
                      <option key={agent.id} value={agent.id}>{agent.name}{agent.enabled ? "" : "（已停用）"}</option>
                    ))}
                  </select>
                </label>
                <label className="roundtable-field">
                  <span className="roundtable-label">视角名称</span>
                  <input value={perspectiveName} maxLength={24} disabled={savingPerspective || busy}
                    onChange={(event) => setPerspectiveName(event.target.value)} />
                </label>
                <label className="roundtable-field">
                  <span className="roundtable-label">发言时关注什么</span>
                  <textarea value={perspectivePrompt} rows={3} disabled={savingPerspective || busy}
                    onChange={(event) => setPerspectivePrompt(event.target.value)} />
                </label>
                <div className="button-row">
                  <button type="button" className="button small" onClick={() => void savePerspective()}
                    disabled={savingPerspective || busy || !perspectiveName.trim() || !perspectivePrompt.trim()}>
                    {savingPerspective ? "保存中…" : "保存视角"}
                  </button>
                  {editingPerspective && (
                    <button type="button" className="button small" disabled={savingPerspective || busy}
                      onClick={() => void savePerspective(!editingPerspective.enabled)}>
                      {editingPerspective.enabled ? "停用视角" : "启用视角"}
                    </button>
                  )}
                </div>
              </details>
            )}

            <button
              type="button"
              className="button primary roundtable-start-btn"
              disabled={busy || !canEdit || selectedIds.length < 2 || !topic.trim()}
              onClick={() => void handleStart()}
            >
              {busy ? <Loader2 size={15} className="spin" /> : <Play size={15} />}
              召集伙伴入座 · 开始首轮研判
            </button>
          </div>
        ) : (
          <div className="roundtable-stream">
            <div className="roundtable-meta-bar">
              <span>
                已进行 <strong>{session.round_count}</strong> 轮 · {session.participant_ids.length} 位视角参与
              </span>
              {session.localPreview && <span className="tag-soft">本机预览引擎</span>}
              {session.status === "concluded" && <span className="tag-ok">已由教师收束</span>}
            </div>

            {busy && <p className="roundtable-charter-note" role="status">伙伴正在依次研判，你可以先补充想法。</p>}
            {session.turns.map((turn) => {
              if (turn.speaker_kind === "teacher") {
                return (
                  <div key={turn.id} className="discussion-teacher-bubble">
                    <span className="teacher-bubble-tag">第 {turn.round_no} 轮 · 教师插话</span>
                    <p>{turn.content}</p>
                  </div>
                );
              }
              const meta = speakerMeta(turn.speaker_id, turn.speaker_name);
              const isHighlighted = activeSpeaker === turn.speaker_id;
              return (
                <article
                  key={turn.id}
                  className={`discussion-turn-card ${isHighlighted ? "is-speaking" : ""}`}
                  onMouseEnter={() => setActiveSpeaker(turn.speaker_id)}
                >
                  <header className="turn-card-head">
                    <span className="agent-dot" style={{ background: meta.color }} />
                    <strong>{officePartnerFor(turn.speaker_id)?.name ?? turn.speaker_name}</strong>
                    <span className="turn-stance">{turn.stance_label}</span>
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
                            title={ev ? `${ev.title}：${ev.snippet}` : ref}
                            onClick={() => clickable && ev && onOpenObservation?.(ev.id)}
                          >
                            {ref}
                            {ev?.title ? ` · ${ev.title.slice(0, 10)}` : ""}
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
                        <strong>存在分歧：</strong>
                        {turn.structured.differs_from}
                      </span>
                    </div>
                  )}

                  {turn.structured?.next_checks && turn.structured.next_checks.length > 0 && (
                    <div className="turn-checks">
                      {turn.structured.next_checks.map((item) => {
                        const checked = adoptedPoints.includes(item);
                        return (
                          <label key={item} className={`turn-check-item ${checked ? "is-checked" : ""}`}>
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleAdopt(item)}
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

            {session.decision?.summary && (
              <section className="discussion-decision-card" aria-label="圆桌最终决议">
                <header>
                  <strong>
                    <Check size={14} /> 教师定夺 · 教研决议
                  </strong>
                  <button type="button" className="text-button" onClick={() => void copyDecision()}>
                    {copied ? <Check size={13} /> : <Copy size={13} />} {copied ? "已复制" : "复制决议"}
                  </button>
                </header>
                <p>{session.decision.summary}</p>
                {session.decision.action_items && session.decision.action_items.length > 0 && (
                  <ul>
                    {session.decision.action_items.map((a) => (
                      <li key={a}>{a}</li>
                    ))}
                  </ul>
                )}
                {session.decision.preserved_divergences &&
                  session.decision.preserved_divergences.length > 0 && (
                    <div className="decision-divergences">
                      <small>保留分歧（待现场观察验证）：</small>
                      {session.decision.preserved_divergences.map((d) => (
                        <p key={d}>• {d}</p>
                      ))}
                    </div>
                  )}
              </section>
            )}
            <div ref={streamEndRef} />
          </div>
        )}
      </div>

      {(started || session) && (
        <footer className="roundtable-footer">
          {roundError && (
            <p className="office-error" role="alert">
              {roundError}{" "}
              <button type="button" className="text-button" disabled={busy}
                onClick={() => void (session ? handleNextRound(lastSubmitted.current) : handleStart())}>
                重试本轮
              </button>
            </p>
          )}
          {showConclude ? (
            <div className="conclude-box">
              <div className="conclude-head">
                <strong>收束本次教研决议（已勾选 {adoptedPoints.length} 条动作）</strong>
                <button type="button" className="text-button" onClick={() => setShowConclude(false)}>
                  返回继续谈
                </button>
              </div>
              <textarea
                rows={2}
                value={teacherDecision}
                onChange={(e) => setTeacherDecision(e.target.value)}
                placeholder="写下你的最终拍板决定（留空则自动汇总勾选的动作）…"
              />
              <div className="conclude-actions">
                <div className="wall-mini-toggle" role="group" aria-label="上墙位置">
                  <button
                    type="button"
                    aria-pressed={feltWall === "right"}
                    onClick={() => setFeltWall("right")}
                  >
                    钉右墙
                  </button>
                  <button
                    type="button"
                    aria-pressed={feltWall === "left"}
                    onClick={() => setFeltWall("left")}
                  >
                    钉左墙
                  </button>
                </div>
                <button
                  type="button"
                  className="button small"
                  disabled={busy}
                  onClick={() => void handleConclude("none")}
                >
                  仅收束保存
                </button>
                <button
                  type="button"
                  className="button primary small"
                  disabled={busy || !canEdit}
                  onClick={() => void handleConclude("felt_pin")}
                >
                  {busy ? <Loader2 size={13} className="spin" /> : <Pin size={13} />} 收束并钉上毛毡墙
                </button>
              </div>
            </div>
          ) : (
            <>
              <div className="interject-row">
                <input
                  type="text"
                  value={interjection}
                  onChange={(e) => setInterjection(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.nativeEvent.isComposing && !e.shiftKey && interjection.trim() && !busy && session && !roundError) {
                      e.preventDefault();
                      void handleNextRound();
                    }
                  }}
                  placeholder="老师插一句或补充班级真实情况…"
                  aria-label="教师补充想法"
                  autoFocus
                />
                <button
                  type="button"
                  className={`icon-btn ${listening ? "is-listening" : ""}`}
                  onClick={handleVoiceInput}
                  title="语音插话"
                  aria-label="语音插话"
                >
                  <Mic size={15} />
                </button>
                <button
                  type="button"
                  className="icon-btn primary"
                  disabled={busy || !session || !!roundError || !interjection.trim()}
                  onClick={() => void handleNextRound()}
                  title="发送插话并进入下一轮"
                  aria-label="发送插话"
                >
                  <Send size={14} />
                </button>
              </div>
              <div className="roundtable-pace-row">
                <button
                  type="button"
                  className="button small"
                  disabled={busy || !session || !!roundError}
                  onClick={() => void handleNextRound("")}
                >
                  {busy ? <Loader2 size={13} className="spin" /> : <MessageSquarePlus size={13} />}
                  继续深挖一轮
                </button>
                <button
                  type="button"
                  className="button primary small"
                  disabled={busy || !session?.round_count}
                  onClick={() => setShowConclude(true)}
                >
                  <Check size={13} /> 我已拿定主意 · 收束结论
                </button>
              </div>
            </>
          )}
        </footer>
      )}
    </aside>
  );
}
