import { useState } from "react";
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronUp,
  Loader2,
  MessageSquarePlus,
  Send,
  Sparkles,
  Users,
} from "lucide-react";
import {
  concludeDiscussion,
  startDiscussion as openDiscussion,
  type DiscussionAnchorKind,
  type DiscussionEvidence,
  type DiscussionSession,
  formatModelBadge,
  speakerMeta,
  stepDiscussion,
} from "./discussionStore";

type Props = {
  classId: string;
  anchorKind: DiscussionAnchorKind;
  anchorId: string;
  topic: string;
  evidences: DiscussionEvidence[];
  childMeta?: { id: string; name: string; code: string } | null;
  canEdit: boolean;
  adoptLabel?: string;
  onAdopt?: (payload: { summary: string; actions: string[] }) => void;
  notice?: (msg: string, error?: boolean) => void;
};

const BUDDY_PAIRS = [
  {
    id: "observe-support",
    label: "实师傅 × 励主任",
    hint: "观察事实 vs 支持介入",
    ids: ["notice", "respond"],
  },
  {
    id: "child-safety",
    label: "芽宝视角 × 合规安全官",
    hint: "儿童自主体验 vs 安全底线",
    ids: ["preset_child_voice", "preset_safety_policy"],
  },
];

export function DualBuddyPanel({
  classId,
  anchorKind,
  anchorId,
  topic,
  evidences,
  childMeta,
  canEdit,
  adoptLabel = "结束讨论 · 采纳并写入支持计划",
  onAdopt,
  notice,
}: Props) {
  const [open, setOpen] = useState(false);
  const [pairId, setPairId] = useState(BUDDY_PAIRS[0].id);
  const [session, setSession] = useState<DiscussionSession | null>(null);
  const [busy, setBusy] = useState(false);
  const [interjection, setInterjection] = useState("");
  const [checkedActions, setCheckedActions] = useState<string[]>([]);
  const [adoptedDone, setAdoptedDone] = useState(false);

  const activePair = BUDDY_PAIRS.find((p) => p.id === pairId) || BUDDY_PAIRS[0];

  async function startDiscussion(selectedPairIds = activePair.ids) {
    setOpen(true);
    setBusy(true);
    setAdoptedDone(false);
    try {
      const created = await openDiscussion(classId, {
        mode: "dual",
        anchor_kind: anchorKind,
        anchor_id: anchorId,
        topic: topic || "当前记录双视角快评",
        participant_ids: selectedPairIds,
        localSnapshot: {
          anchor_kind: anchorKind,
          anchor_id: anchorId,
          child: childMeta || null,
          evidences,
        },
      }, setSession);
      setSession(created);
      const initialChecks = created.turns
        .filter((t) => t.speaker_kind === "agent")
        .flatMap((t) => t.structured?.next_checks || [])
        .slice(0, 2);
      setCheckedActions(initialChecks);
    } catch (err) {
      notice?.((err as Error).message || "启动双搭子快评失败", true);
    } finally {
      setBusy(false);
    }
  }

  async function nextRound(customMsg?: string) {
    if (!session) return;
    const msg = (customMsg ?? interjection).trim();
    setBusy(true);
    try {
      const res = await stepDiscussion(classId, session, {
        teacher_message: msg,
        participant_ids: activePair.ids,
      });
      setSession(res.session);
      setInterjection("");
    } catch (err) {
      notice?.((err as Error).message || "深挖讨论失败", true);
    } finally {
      setBusy(false);
    }
  }

  function toggleAction(text: string) {
    setCheckedActions((prev) =>
      prev.includes(text) ? prev.filter((item) => item !== text) : [...prev, text],
    );
  }

  async function handleAdopt() {
    if (!session) return;
    setBusy(true);
    try {
      const res = await concludeDiscussion(classId, session, {
        adopted_points: checkedActions,
        writeback_kind: "support_note",
      });
      setSession(res.session);
      const actions =
        checkedActions.length > 0
          ? checkedActions
          : res.decision.action_items || [];
      onAdopt?.({
        summary: res.decision.summary || "",
        actions,
      });
      setAdoptedDone(true);
      notice?.("已采纳双搭子建议并回填至草稿，记得保存/确认生效");
    } catch (err) {
      notice?.((err as Error).message || "采纳失败", true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="dual-buddy-panel" aria-label="双搭子快评">
      <header className="dual-buddy-head">
        <div className="dual-buddy-title">
          <span className="dual-buddy-badge">
            <Users size={13} /> 双搭子怎么看
          </span>
          <div>
            <strong>{activePair.label}</strong>
            <small>{activePair.hint} · 不迎合、保留分歧、老师随时插话定夺</small>
          </div>
        </div>
        <div className="dual-buddy-head-actions">
          {!session ? (
            <button
              type="button"
              className="button primary small"
              disabled={busy}
              onClick={() => void startDiscussion()}
            >
              {busy ? <Loader2 size={13} className="spin" /> : <Sparkles size={13} />}
              启动双搭子快评
            </button>
          ) : (
            <button
              type="button"
              className="text-button"
              onClick={() => setOpen((v) => !v)}
            >
              {open ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
              {open ? "收起" : `展开（第 ${session.round_count} 轮）`}
            </button>
          )}
        </div>
      </header>

      {open && (
        <div className="dual-buddy-body">
          <div className="dual-buddy-pair-row">
            {BUDDY_PAIRS.map((p) => (
              <button
                key={p.id}
                type="button"
                className={`roundtable-chip ${pairId === p.id ? "is-active" : ""}`}
                disabled={busy}
                onClick={() => {
                  setPairId(p.id);
                  if (session) void startDiscussion(p.ids);
                }}
              >
                {p.label}
              </button>
            ))}
            {session && (
              <span className="dual-buddy-round-tag">
                第 {session.round_count} 轮（不设轮次上限）
              </span>
            )}
          </div>

          {busy && !session && <p role="status">正在打开对话，可以先写下补充内容。</p>}
          {(busy || session) && (
            <>
              <div className="dual-buddy-turns">
                {session?.turns.map((turn) => {
                  if (turn.speaker_kind === "teacher") {
                    return (
                      <div key={turn.id} className="discussion-teacher-bubble">
                        <span className="teacher-bubble-tag">第 {turn.round_no} 轮 · 教师补充信息</span>
                        <p>{turn.content}</p>
                      </div>
                    );
                  }
                  const meta = speakerMeta(turn.speaker_id, turn.speaker_name);
                  return (
                    <article key={turn.id} className="discussion-turn-card compact">
                      <header className="turn-card-head">
                        <span className="agent-dot" style={{ background: meta.color }} />
                        <strong>{turn.speaker_name}</strong>
                        <span className="turn-stance">{turn.stance_label}</span>
                        {formatModelBadge(turn.model_used) && (
                          <span className="ai-model-pill">✦ {formatModelBadge(turn.model_used)}</span>
                        )}
                        <span className="turn-round">R{turn.round_no}</span>
                      </header>
                      <p className="turn-position">
                        {turn.structured?.position || turn.content}
                      </p>
                      {turn.structured?.differs_from && (
                        <div className="differs-callout">
                          <AlertTriangle size={13} />
                          <span>
                            <strong>分歧视角：</strong>
                            {turn.structured.differs_from}
                          </span>
                        </div>
                      )}
                      {turn.structured?.next_checks && turn.structured.next_checks.length > 0 && (
                        <div className="turn-checks">
                          {turn.structured.next_checks.map((item) => {
                            const checked = checkedActions.includes(item);
                            return (
                              <label key={item} className={`turn-check-item ${checked ? "is-checked" : ""}`}>
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() => toggleAction(item)}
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

              <div className="dual-buddy-footer">
                <div className="interject-row">
                  <input
                    type="text"
                    value={interjection}
                    onChange={(e) => setInterjection(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.shiftKey && interjection.trim() && !busy) {
                        e.preventDefault();
                        void nextRound();
                      }
                    }}
                    placeholder="老师插一句：补充背景或追问两位搭子（如：这周已经发生三次类似冲突）…"
                  />
                  <button
                    type="button"
                    className="icon-btn primary"
                    disabled={busy || !session || !interjection.trim()}
                    onClick={() => void nextRound()}
                    aria-label="发送补充并进入下一轮"
                  >
                    <Send size={14} />
                  </button>
                </div>

                <div className="roundtable-pace-row">
                  <button
                    type="button"
                    className="button small"
                    disabled={busy}
                    onClick={() => void nextRound("")}
                  >
                    {busy ? <Loader2 size={13} className="spin" /> : <MessageSquarePlus size={13} />}
                    再深挖一轮
                  </button>
                  {canEdit && onAdopt && (
                    <button
                      type="button"
                      className="button primary small"
                      disabled={busy}
                      onClick={() => void handleAdopt()}
                    >
                      <Check size={13} /> {adoptedDone ? "已写入草稿（可再次更新）" : adoptLabel}
                    </button>
                  )}
                </div>
              </div>
            </>
          )}
        </div>
      )}
    </section>
  );
}
