import { useEffect, useRef, useState } from "react";
import { Check, PenLine, RotateCcw, Sparkles } from "lucide-react";
import { api, dateLabel, post } from "./api";
import { officePartners, type OfficeSkillId } from "./officeData";
import "./skill-evolution.css";

export type AgentHubTab = "chat" | "skills" | "evolution" | "logs";

export type EveningStatus = {
  pending_proposals: number;
  explicit_feedback_count: number;
  review_edit_count: number;
  recent_chat_count: number;
  oral_correction_count: number;
  new_signal_count: number;
  has_new_signals: boolean;
  skills_with_signals: OfficeSkillId[];
  last_reflected_at: string | null;
  recent_days: number;
  bound_teacher_count: number;
  dingtalk_ready: boolean;
  dingtalk_status: NotificationStatus;
};

type NotificationStatus = "sent" | "partial" | "skipped_not_connected" | "skipped_no_recipients" | "failed" | "unknown" | "not_requested";
type Receipt = { sent_count?: number; bound_count?: number; unknown_count?: number };

type ReflectionResult = {
  created_count: number;
  created_skill_ids: OfficeSkillId[];
  errors: { skill_id: OfficeSkillId; message: string }[];
  dingtalk_status: NotificationStatus;
  dingtalk_receipt: Receipt;
  evening_status: EveningStatus;
};

export type ChatFeedback = { id: string; tags: string[]; comment: string; created_at: string };

type Evidence = {
  source_kind: "chat_explicit" | "chat_oral" | "review_edit";
  tags?: string[];
  comment?: string;
  before?: string;
  after?: string;
};

type Proposal = {
  id: string;
  skill_id: OfficeSkillId;
  status: "pending" | "approved" | "rejected";
  issue_summary: string;
  change_rationale: string;
  expected_effect: string;
  risk_level: "low" | "medium" | "high";
  evidence_items: Evidence[];
  before_prompt: string;
  proposed_prompt: string;
  final_prompt: string;
  diff_lines: { kind: "context" | "remove" | "add"; text: string }[];
  dingtalk_status: NotificationStatus;
  dingtalk_receipt: Receipt;
  reviewed_by_name: string;
  review_note: string;
  created_at: string;
};

type Revision = {
  id: string;
  version_no: number;
  source: "baseline" | "manual_edit" | "reset" | "proposal_approved" | "rollback";
  prompt_text: string;
  editor_name: string;
  note: string;
  created_at: string;
};

type EvolutionData = {
  proposals: Proposal[];
  revisions: Partial<Record<OfficeSkillId, Revision[]>>;
  evening_status: EveningStatus;
};

type Notice = (text: string, error?: boolean) => void;
const root = "/office/evolution";
const revisionLabels = { baseline: "变更前快照", manual_edit: "手动编辑", reset: "恢复默认", proposal_approved: "采纳提案", rollback: "回滚" };
const sourceLabels = { chat_explicit: "对话校正", chat_oral: "口头纠错", review_edit: "审稿改稿" };
const statusLabels = { pending: "待审批", approved: "已采纳", rejected: "已驳回" };
const riskLabels = { low: "低", medium: "中", high: "高" };
const skillName = (skill: string) => officePartners.find((partner) => partner.skillId === skill)?.name ?? skill;

export function loadEveningStatus(classId: string, signal?: AbortSignal) {
  return api<EveningStatus>(`${root}/evening-status?class_id=${encodeURIComponent(classId)}`, { signal });
}

export function reflectSkills(classId: string, triggerMode: "manual" | "evening", force = false, signal?: AbortSignal) {
  return api<ReflectionResult>(`${root}/reflect`, {
    method: "POST", signal, body: JSON.stringify({ class_id: classId, trigger_mode: triggerMode, force, notify_dingtalk: true }),
  });
}

export function notificationMessage(status: NotificationStatus, receipt: Receipt = {}) {
  switch (status) {
    case "sent": return receipt.sent_count ? `已私聊提醒 ${receipt.sent_count} 位教师` : "已发送钉钉私聊提醒";
    case "partial": return receipt.bound_count ? `已提醒 ${receipt.sent_count} / ${receipt.bound_count} 位教师` : "部分教师已收到钉钉提醒";
    case "skipped_not_connected": return "钉钉发送账号尚未授权，可在审批页补发";
    case "skipped_no_recipients": return "本班暂无绑定钉钉的在职教师";
    case "failed": return "钉钉提醒发送失败，可在审批页补发";
    case "unknown": return "钉钉投递有待核实";
    default: return "尚未发送钉钉提醒";
  }
}

export function reflectionMessage(result: ReflectionResult) {
  if (!result.created_count && !result.errors.length) return "今晚没有新的改进线索。";
  const summary = result.created_count ? `已新增 ${result.created_count} 条待审提案。` : "";
  const issues = result.errors.map(({ skill_id, message }) => `${skillName(skill_id)}：${message}`).join("；");
  return `${summary}${result.created_count ? notificationMessage(result.dingtalk_status, result.dingtalk_receipt) + "。" : ""}${issues}`;
}

export function EvolutionCounts({ status, compact = false }: { status: EveningStatus; compact?: boolean }) {
  return <div className={`evolution-counts${compact ? " is-compact" : ""}`}>
    <span>对话 <b>{status.recent_chat_count}</b> 轮</span>
    <span>待复盘校正 <b>{status.explicit_feedback_count}</b> 条</span>
    <span>口头纠错 <b>{status.oral_correction_count}</b> 条</span>
    <span>审稿改稿 <b>{status.review_edit_count}</b> 份</span>
  </div>;
}

export function MessageCorrection({ messageId, feedback, tags, canEdit, onSaved, notice }: {
  messageId: string;
  feedback?: ChatFeedback | null;
  tags: string[];
  canEdit: boolean;
  onSaved: (feedback: ChatFeedback) => void;
  notice: Notice;
}) {
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [comment, setComment] = useState("");
  const [saving, setSaving] = useState(false);
  if (feedback) return <span className="evolution-feedback-saved"><Check size={13} /> 已记入梦笔</span>;
  if (!canEdit) return null;
  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setSaving(true);
    try {
      const saved = await post<ChatFeedback>(`/office/chat/messages/${messageId}/feedback`, { tags: selected, comment: comment.trim() });
      onSaved(saved);
    } catch (error) {
      notice((error as Error).message, true);
    } finally {
      setSaving(false);
    }
  }

  return <div className="evolution-feedback">
    <button type="button" className="evolution-quiet" aria-expanded={open} onClick={() => setOpen(!open)}><PenLine size={13} /> 校正</button>
    {open && <form className="evolution-feedback-form" onSubmit={submit}>
      <div className="evolution-feedback-tags">
        {tags.map((tag) => <button key={tag} type="button" aria-pressed={selected.includes(tag)}
          onClick={() => setSelected((prev) => prev.includes(tag) ? prev.filter((item) => item !== tag) : [...prev, tag])}>{tag}</button>)}
      </div>
      <label>补充意见<textarea value={comment} maxLength={500} rows={2} onChange={(event) => setComment(event.target.value)} /></label>
      <button type="submit" className="evolution-primary" disabled={saving || (!selected.length && !comment.trim())}>{saving ? "正在提交…" : "提交校正"}</button>
    </form>}
  </div>;
}

export function EvolutionPanel({ classId, canEdit, onStatus, onPromptChanged, onSimulateHandoffs, notice }: {
  classId: string; canEdit: boolean; onStatus: (status: EveningStatus) => void;
  onPromptChanged: () => void; onSimulateHandoffs?: (pairs: { source: string; target: string }[]) => void; notice: Notice;
}) {
  const [data, setData] = useState<EvolutionData>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [reflecting, setReflecting] = useState(false);
  const [force, setForce] = useState(false);
  const request = useRef<AbortController | null>(null);
  const path = `${root}/proposals?class_id=${encodeURIComponent(classId)}`;

  async function refresh() {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setError("");
    try {
      const result = await api<EvolutionData>(path, { signal: controller.signal });
      if (controller.signal.aborted) return;
      setData(result);
      onStatus(result.evening_status);
    } catch (issue) {
      if (!controller.signal.aborted) setError((issue as Error).message);
    }
  }

  useEffect(() => {
    void refresh();
    return () => request.current?.abort();
  }, [path]);

  async function act(action: () => Promise<void>) {
    setBusy(true);
    try {
      await action();
      await refresh();
    } catch (issue) {
      notice((issue as Error).message, true);
    } finally {
      setBusy(false);
    }
  }

  function runReflection() {
    void act(async () => {
      setReflecting(true);
      try {
        const result = await reflectSkills(classId, "manual", force);
        onStatus(result.evening_status);
        if (result.created_count) onSimulateHandoffs?.(result.created_skill_ids.map((source) => ({ source, target: "review" })));
        notice(reflectionMessage(result), result.errors.length > 0 && !result.created_count);
      } finally {
        setReflecting(false);
      }
    });
  }

  if (!data) return <div className="evolution-panel" role="status">
    {error ? <>{error} <button type="button" onClick={() => void refresh()}>重试</button></> : "正在读取梦笔提案…"}
  </div>;
  const status = data.evening_status;

  return <div className="evolution-panel">
    <section className="evolution-overview">
      <div className="evolution-row">
        <div>
          <h2>教师校正与复盘</h2>
          <p>近 {status.recent_days} 天 · {status.new_signal_count} 条新信号{status.last_reflected_at && ` · 上次复盘 ${dateLabel(status.last_reflected_at)}`}</p>
        </div>
        {canEdit && <div className="evolution-actions">
          <label className="evolution-force"><input type="checkbox" checked={force} onChange={(event) => setForce(event.target.checked)} /> 强制重新复盘</label>
          <button type="button" className="evolution-primary" disabled={busy} onClick={runReflection}>
            <Sparkles size={15} /> {reflecting ? "正在复盘…" : "整理改进线索"}
          </button>
        </div>}
      </div>
      <EvolutionCounts status={status} />
      <p className="evolution-notification">钉钉 · 本班 {status.bound_teacher_count} 位教师已绑定 · {status.dingtalk_ready ? "已有授权发送账号" : "暂无已登记的发送授权"} · {notificationMessage(status.dingtalk_status)}</p>
    </section>
    {error && <p className="evolution-error" role="alert">{error} <button type="button" onClick={() => void refresh()}>重试</button></p>}
    <h2>提示词提案 <span className="evolution-badge">{status.pending_proposals} 待审</span></h2>
    {!data.proposals.length && <p className="evolution-empty">暂无提示词提案。有校正或审稿改动时，可发起复盘。</p>}
    {[...data.proposals].sort((first, second) => Number(second.status === "pending") - Number(first.status === "pending")).map((proposal) =>
      <ProposalCard key={proposal.id} proposal={proposal} canEdit={canEdit} busy={busy}
        onReview={(action, reviewNote, editedPrompt) => void act(async () => {
          await post(`${root}/proposals/${proposal.id}/review`, {
            action, review_note: reviewNote, ...(editedPrompt !== undefined ? { edited_prompt: editedPrompt } : {}),
          });
          if (action === "approve") onPromptChanged();
          notice(action === "approve" ? "提示词已采纳并同步到岗位工作流" : "提案已驳回");
        })}
        onNotify={() => void act(async () => {
          const result = await post<Proposal>(`${root}/proposals/${proposal.id}/notify`, {});
          notice(notificationMessage(result.dingtalk_status, result.dingtalk_receipt));
        })} />)}
    <details className="evolution-history">
      <summary>提示词版本历史与一键回滚</summary>
      {!Object.keys(data.revisions).length && <p>已有提示词在首次变更时会保存变更前快照。</p>}
      {Object.entries(data.revisions).map(([skill, versions]) => <section key={skill}>
        <h3>{skillName(skill)}</h3>
        {versions.map((version, index) => (
          <details key={version.id} className="evolution-revision">
            <summary>第 {version.version_no} 版 · {revisionLabels[version.source]}{index === 0 && " · 当前"} <small>{dateLabel(version.created_at)} · {version.editor_name}</small></summary>
            {version.note && <p>{version.note}</p>}
            <pre>{version.prompt_text}</pre>
            {canEdit && index > 0 && <button type="button" className="evolution-quiet" disabled={busy} onClick={() => {
              if (!window.confirm(`将${skillName(skill)}恢复到第 ${version.version_no} 版？当前版本仍会保留在历史里。`)) return;
              void act(async () => {
                await post(`${root}/revisions/${version.id}/rollback`, {});
                onPromptChanged();
                notice(`已恢复第 ${version.version_no} 版提示词`);
              });
            }}><RotateCcw size={14} /> 回滚到此版本</button>}
          </details>
        ))}
      </section>)}
    </details>
  </div>;
}

function ProposalCard({ proposal, canEdit, busy, onReview, onNotify }: {
  proposal: Proposal; canEdit: boolean; busy: boolean;
  onReview: (action: "approve" | "reject", note: string, edit?: string) => void; onNotify: () => void;
}) {
  const [edit, setEdit] = useState(false);
  const [text, setText] = useState(proposal.proposed_prompt);
  const [note, setNote] = useState("");
  const pending = proposal.status === "pending";

  return <article className="evolution-card">
    <div className="evolution-row">
      <h3>{skillName(proposal.skill_id)} · {proposal.issue_summary}</h3>
      <span className={pending ? "evolution-badge" : "evolution-reviewed"}>{statusLabels[proposal.status]}</span>
    </div>
    <p>{proposal.change_rationale}</p>
    <p>{proposal.expected_effect} <small>风险 {riskLabels[proposal.risk_level]}</small></p>
    <small>{dateLabel(proposal.created_at)} · {notificationMessage(proposal.dingtalk_status, proposal.dingtalk_receipt)}</small>
    <details className="evolution-evidence">
      <summary>校正依据（{proposal.evidence_items.length}）</summary>
      {proposal.evidence_items.map((item, index) => <div key={index}>
        <b>{sourceLabels[item.source_kind]}</b>
        {item.tags && item.source_kind === "chat_explicit" && <small> {item.tags.join(" · ")}</small>}
        {item.comment && <p>{item.comment}</p>}
        {item.before && <p>改前 · {item.before}</p>}
        {item.after && <p>校正 · {item.after}</p>}
      </div>)}
    </details>
    <details className="evolution-evidence" open={pending ? true : undefined}>
      <summary>提示词改动</summary>
      <div className="evolution-diff" aria-label="提示词修改对比">
        {proposal.diff_lines.map((line, index) => <div key={index} className={`diff-${line.kind}`}>
          <span aria-label={{ add: "新增", remove: "删除", context: "保留" }[line.kind]}>{line.kind === "add" ? "+" : line.kind === "remove" ? "−" : " "}</span>{line.text}
        </div>)}
      </div>
      {proposal.final_prompt && proposal.final_prompt !== proposal.proposed_prompt && <details>
        <summary>查看微调后生效版本</summary><pre>{proposal.final_prompt}</pre>
      </details>}
    </details>
    {pending && canEdit && <div className="evolution-review">
      <button type="button" className="evolution-quiet" aria-expanded={edit} onClick={() => setEdit(!edit)}><PenLine size={14} /> 微调提示词</button>
      {edit && <label>生效提示词<textarea value={text} maxLength={12000} rows={12} onChange={(event) => setText(event.target.value)} /></label>}
      <label>审核备注（选填）<textarea value={note} rows={2} maxLength={1000} onChange={(event) => setNote(event.target.value)} /></label>
      <div className="evolution-actions">
        <button type="button" className="evolution-primary" disabled={busy || (edit && !text.trim())}
          onClick={() => onReview("approve", note, edit ? text : undefined)}>{edit ? "微调后采纳" : "采纳生效"}</button>
        <button type="button" className="evolution-quiet" disabled={busy} onClick={() => onReview("reject", note)}>驳回</button>
        {proposal.dingtalk_status !== "sent" && <button type="button" className="evolution-quiet" disabled={busy} onClick={onNotify}>补发钉钉提醒</button>}
      </div>
    </div>}
    {!pending && <p className="evolution-reviewed">{proposal.reviewed_by_name} {statusLabels[proposal.status]}{proposal.review_note && ` · ${proposal.review_note}`}</p>}
  </article>;
}
