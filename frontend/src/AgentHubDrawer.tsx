import { useEffect, useRef, useState, type ReactNode } from "react";
import { AgentStudioPanel } from "./AgentStudioPanel";
import { officePartners, type OfficeSkillId } from "./officeData";
import {
  BookOpen,
  Check,
  ChevronDown,
  ChevronRight,
  Clock,
  Copy,
  Database,
  FileCode2,
  MessageSquare,
  Pin,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { api, patch, post } from "./api";
import { EvolutionPanel, MessageCorrection, loadEveningStatus, type AgentHubTab, type ChatFeedback, type EveningStatus } from "./SkillEvolution";

export type SkillItem = {
  id: OfficeSkillId;
  slug: string;
  name: string;
  title: string;
  badge: string;
  avatar_color: string;
  mapped_roles: string[];
  workflow: string;
  prompt_text: string;
  default_prompt_text: string;
  is_customized: boolean;
  mounted_kb_groups: string[];
  default_kb_groups: string[];
  mounted_entry_count: number;
  enabled: boolean;
};

export type KbGroupItem = {
  id: string;
  name: string;
  description: string;
  count: number;
  custom: boolean;
};

export type KbHit = {
  id: string;
  title: string;
  group: string;
  source: string;
  score: number;
  mounted: boolean;
  custom: boolean;
  matched_terms: string[];
  excerpt: string;
};

export type ChatThread = {
  id: string;
  class_id: string;
  skill_id: OfficeSkillId;
  skill_name: string;
  skill_color: string;
  title: string;
  mounted_kb_groups: string[];
  pinned: boolean;
  message_count: number;
  last_preview: string;
  updated_at: string;
};

export type ChatMessage = {
  id: string;
  thread_id: string;
  role: "user" | "assistant";
  skill_id: string;
  content: string;
  kb_hits: KbHit[];
  codex_call_id: string;
  feedback?: ChatFeedback | null;
  metadata: {
    model?: string;
    provider?: string;
    duration_ms?: number;
    usage?: Record<string, number>;
    suggested_followups?: string[];
    mounted_kb_groups?: string[];
    daily_preview?: {
      day: string;
      present_count: number;
      absent_count: number;
      override_count: number;
      absent: { name: string; reason: string }[];
      present: {
        child_id: string;
        name: string;
        has_override: boolean;
        overrides: string[];
        temperature_morning: string;
        temperature_morning_source: string;
        temperature_noon: string;
        temperature_noon_source: string;
        stool_count: number | null;
        stool_source: string;
        sleep_duration: string;
      }[];
      questions: string[];
      warnings: string[];
      confirm_tip: string;
    };
  };
  created_at: string;
};

export type CodexLogItem = {
  id: string;
  business_id: string;
  role: string;
  skill_id: string;
  skill_name: string;
  phase: string;
  status: string;
  provider: string;
  model: string;
  duration_ms: number;
  usage: Record<string, number>;
  error: string;
  prompt_snapshot: string;
  kb_hits: KbHit[];
  response_text: string;
  created_at: string;
};

const conversationExamples: Record<OfficeSkillId, string[]> = {
  observer: ["帮我整理这段游戏速记，保留孩子的动作、材料和原话。"],
  interpreter: ["孩子搭桥时反复换材料，请结合观察证据给出一个支持建议。"],
  care_aide: ["帮我整理今天的午睡、饮食和离园沟通要点。"],
  curator: ["根据这周的观察记录，帮我梳理下周区角材料的调整方向。"],
};

type Props = {
  open: boolean;
  classId: string;
  canEdit: boolean;
  initialTab?: AgentHubTab;
  eveningStatus?: EveningStatus;
  onEveningStatus: (status: EveningStatus) => void;
  initialSkillId?: OfficeSkillId;
  initialPrompt?: string;
  onClose: () => void;
  onJumpDaily?: () => void;
  onOpenObservationInput: () => void;
  onSimulateHandoffs?: (pairs: { source: string; target: string }[]) => void;
  renderRoleModels: (skillId: OfficeSkillId) => ReactNode;
  notice: (msg: string, error?: boolean) => void;
};

export function AgentHubDrawer({
  open,
  classId,
  canEdit,
  initialTab = "chat",
  eveningStatus,
  onEveningStatus,
  initialSkillId,
  initialPrompt = "",
  onClose,
  onJumpDaily,
  onOpenObservationInput,
  onSimulateHandoffs,
  renderRoleModels,
  notice,
}: Props) {
  const [tab, setTab] = useState<AgentHubTab>(initialTab);
  const [feedbackTags, setFeedbackTags] = useState<string[]>([]);
  const [skillRevision, setSkillRevision] = useState(0);
  const [skills, setSkills] = useState<SkillItem[]>([]);
  const [kbGroups, setKbGroups] = useState<KbGroupItem[]>([]);
  const [threads, setThreads] = useState<ChatThread[]>([]);
  const [activeThreadId, setActiveThreadId] = useState<string>("");
  const [chatSkillId, setChatSkillId] = useState<OfficeSkillId>(initialSkillId ?? "observer");
  const [messagesByThread, setMessagesByThread] = useState<Record<string, ChatMessage[]>>({});
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [sending, setSending] = useState(false);
  const [referenceRecent, setReferenceRecent] = useState(false);
  const [loadingThreads, setLoadingThreads] = useState(true);
  const [creating, setCreating] = useState(false);
  const selectionVersion = useRef(0);
  const sendInFlight = useRef(false);
  const activeThread = threads.find((thread) => thread.id === activeThreadId);
  const messages = messagesByThread[activeThreadId] ?? [];
  const draftKey = activeThreadId || chatSkillId;
  const draft = drafts[draftKey] ?? "";
  const setDraft = (value: string) => setDrafts((previous) => ({ ...previous, [draftKey]: value }));

  function selectThread(thread: ChatThread | undefined, skillId?: OfficeSkillId) {
    selectionVersion.current += 1;
    setActiveThreadId(thread?.id ?? "");
    setChatSkillId(thread?.skill_id ?? skillId ?? initialSkillId ?? "observer");
  }
  const [kbPanelOpen, setKbPanelOpen] = useState(false);
  const [expandedHits, setExpandedHits] = useState<Record<string, boolean>>({});

  // Skill editor state
  const [editSkillId, setEditSkillId] = useState<OfficeSkillId>(initialSkillId ?? "observer");
  const [editPrompt, setEditPrompt] = useState("");
  const [editKb, setEditKb] = useState<string[]>([]);
  const [savingSkill, setSavingSkill] = useState(false);
  const [kbQuery, setKbQuery] = useState("");
  const [kbTestHits, setKbTestHits] = useState<KbHit[]>([]);
  const [kbSearching, setKbSearching] = useState(false);

  // Codex logs state
  const [logs, setLogs] = useState<CodexLogItem[]>([]);
  const [logFilter, setLogFilter] = useState<string>("");
  const [expandedLogId, setExpandedLogId] = useState<string>("");
  const [loadingLogs, setLoadingLogs] = useState(false);

  const [logRevision, setLogRevision] = useState(0);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [modelConfigOpen, setModelConfigOpen] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    setLoadingThreads(true);
    Promise.all([
      api<{ skills: SkillItem[]; kb_groups: KbGroupItem[] }>(
        `/office/skills?class_id=${encodeURIComponent(classId)}`, { signal: controller.signal },
      ),
      api<{ threads: ChatThread[] }>(
        `/office/chat/threads?class_id=${encodeURIComponent(classId)}`, { signal: controller.signal },
      ),
    ]).then(([catalog, history]) => {
      if (controller.signal.aborted) return;
      setSkills(catalog.skills);
      setKbGroups(catalog.kb_groups);
      setThreads(history.threads);
      const first = initialSkillId
        ? history.threads.find((thread) => thread.skill_id === initialSkillId)
        : history.threads[0];
      selectThread(first, initialSkillId);
      if (initialPrompt) {
        setDrafts((previous) => ({ ...previous, [first?.id ?? initialSkillId ?? "observer"]: initialPrompt }));
      }
    }).catch((issue: Error) => {
      if (!controller.signal.aborted) notice(issue.message || "加载智能体中枢失败", true);
    }).finally(() => {
      if (!controller.signal.aborted) setLoadingThreads(false);
    });
    return () => controller.abort();
  }, [classId, initialSkillId, initialPrompt]);

  useEffect(() => {
    if (!activeThreadId || tab !== "chat") return;
    const controller = new AbortController();
    api<{ messages: ChatMessage[]; feedback_tag_options: string[] }>(
      `/office/chat/threads/${activeThreadId}/messages`, { signal: controller.signal },
    ).then(({ messages: loaded, feedback_tag_options }) => {
      if (controller.signal.aborted) return;
      setFeedbackTags(feedback_tag_options);
      setMessagesByThread((previous) => {
        const merged = new Map(loaded.map((message) => [message.id, message]));
        for (const message of previous[activeThreadId] ?? []) {
          const stored = merged.get(message.id);
          merged.set(message.id, stored?.feedback ? stored : message);
        }
        return { ...previous, [activeThreadId]: [...merged.values()] };
      });
    }).catch((issue: Error) => {
      if (!controller.signal.aborted) notice(issue.message || "加载会话失败", true);
    });
    return () => controller.abort();
  }, [activeThreadId, tab]);

  useEffect(() => {
    if (!skillRevision) return;
    const controller = new AbortController();
    api<{ skills: SkillItem[] }>(`/office/skills?class_id=${encodeURIComponent(classId)}`, { signal: controller.signal })
      .then(({ skills: updated }) => { if (!controller.signal.aborted) setSkills(updated); })
      .catch((issue: Error) => { if (!controller.signal.aborted) notice(issue.message, true); });
    return () => controller.abort();
  }, [classId, skillRevision]);

  useEffect(() => {
    if (tab !== "logs") return;
    const controller = new AbortController();
    setLoadingLogs(true);
    const query = new URLSearchParams({ class_id: classId, limit: "40" });
    if (logFilter) query.set("role", logFilter);
    api<{ logs: CodexLogItem[] }>(`/office/codex-logs?${query}`, { signal: controller.signal })
      .then(({ logs: items }) => {
        if (!controller.signal.aborted) setLogs(items);
      })
      .catch((issue: Error) => {
        if (!controller.signal.aborted) notice(issue.message || "加载调用记录失败", true);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoadingLogs(false);
      });
    return () => controller.abort();
  }, [tab, classId, logFilter, logRevision]);

  // Sync Skill editor fields when switching selected skill
  useEffect(() => {
    const sk = skills.find((s) => s.id === editSkillId);
    if (sk) {
      setEditPrompt(sk.prompt_text);
      setEditKb(sk.mounted_kb_groups);
    }
  }, [editSkillId, skills]);

  async function createThread(skillId: OfficeSkillId, title = "新对话") {
    const created = await post<ChatThread>("/office/chat/threads", {
      class_id: classId,
      skill_id: skillId,
      title,
    });
    setThreads((previous) => [created, ...previous]);
    return created;
  }

  async function createNewThread() {
    if (!canEdit || creating || loadingThreads || sending) return;
    const version = selectionVersion.current;
    setCreating(true);
    try {
      const created = await createThread(chatSkillId);
      if (version === selectionVersion.current) selectThread(created);
    } catch (issue) {
      notice((issue as Error).message, true);
    } finally {
      setCreating(false);
    }
  }

  async function handleSendMessage(overrideText?: string) {
    const content = (overrideText ?? draft).trim();
    if (!content || sendInFlight.current || loadingThreads || creating || !canEdit) return;
    sendInFlight.current = true;
    setSending(true);
    setDraft("");
    let thread = activeThread;
    try {
      if (!thread) {
        const version = selectionVersion.current;
        thread = await createThread(chatSkillId, content.slice(0, 22));
        if (version === selectionVersion.current) selectThread(thread);
      }
      const threadId = thread.id;
      const result = await post<{ thread: ChatThread; user_message: ChatMessage; assistant_message: ChatMessage }>(
        `/office/chat/threads/${threadId}/messages`, { content, reference_recent: referenceRecent },
      );
      setMessagesByThread((previous) => {
        const merged = new Map((previous[threadId] ?? []).map((message) => [message.id, message]));
        merged.set(result.user_message.id, result.user_message);
        merged.set(result.assistant_message.id, result.assistant_message);
        return { ...previous, [threadId]: [...merged.values()] };
      });
      setThreads((previous) => [result.thread, ...previous.filter((item) => item.id !== threadId)]);
    } catch (issue) {
      const key = thread?.id ?? draftKey;
      setDrafts((previous) => ({ ...previous, [key]: previous[key] || content }));
      notice((issue as Error).message, true);
    } finally {
      sendInFlight.current = false;
      setSending(false);
    }
  }

  async function toggleThreadKbGroup(groupId: string) {
    const activeThread = threads.find((t) => t.id === activeThreadId);
    if (!activeThread || !canEdit) return;
    const cur = activeThread.mounted_kb_groups || [];
    const next = cur.includes(groupId) ? cur.filter((g) => g !== groupId) : [...cur, groupId];
    try {
      const updated = await patch<ChatThread>(`/office/chat/threads/${activeThread.id}`, {
        mounted_kb_groups: next,
      });
      setThreads((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
    } catch (err) {
      notice((err as Error).message, true);
    }
  }

  function switchThreadSkill(skillId: OfficeSkillId) {
    if (skillId !== chatSkillId) selectThread(threads.find((thread) => thread.skill_id === skillId), skillId);
  }

  async function removeThread(tid: string) {
    if (!canEdit || sending) return;
    const version = selectionVersion.current;
    try {
      await api(`/office/chat/threads/${tid}`, { method: "DELETE" });
      setThreads((previous) => previous.filter((thread) => thread.id !== tid));
      if (activeThreadId === tid && selectionVersion.current === version) {
        const remaining = threads.find((thread) => thread.id !== tid && thread.skill_id === chatSkillId);
        selectThread(remaining, chatSkillId);
      }
    } catch (err) {
      notice((err as Error).message, true);
    }
  }

  async function togglePinThread(th: ChatThread) {
    if (!canEdit) return;
    try {
      const updated = await patch<ChatThread>(`/office/chat/threads/${th.id}`, { pinned: !th.pinned });
      setThreads((prev) =>
        [...prev.map((t) => (t.id === updated.id ? updated : t))].sort(
          (a, b) => Number(b.pinned) - Number(a.pinned) || b.updated_at.localeCompare(a.updated_at),
        ),
      );
    } catch (err) {
      notice((err as Error).message, true);
    }
  }

  async function saveSkillConfig() {
    if (!canEdit || savingSkill) return;
    setSavingSkill(true);
    try {
      const updated = await api<SkillItem>(`/office/skills/${editSkillId}`, {
        method: "PUT",
        body: JSON.stringify({
          class_id: classId,
          prompt_text: editPrompt,
          mounted_kb_groups: editKb,
        }),
      });
      setSkills((prev) => prev.map((s) => (s.id === updated.id ? updated : s)));
      notice(`「${updated.name}」提示词与挂载知识库已保存，工作台全部生成任务立即生效！`);
    } catch (err) {
      notice((err as Error).message, true);
    } finally {
      setSavingSkill(false);
    }
  }

  async function resetSkillConfig() {
    if (!canEdit) return;
    try {
      const updated = await post<SkillItem>(`/office/skills/${editSkillId}/reset?class_id=${encodeURIComponent(classId)}`, {});
      setSkills((prev) => prev.map((s) => (s.id === updated.id ? updated : s)));
      setEditPrompt(updated.prompt_text);
      setEditKb(updated.mounted_kb_groups);
      notice(`已恢复「${updated.name}」默认岗位规范`);
    } catch (err) {
      notice((err as Error).message, true);
    }
  }

  async function runKbTestSearch() {
    if (!kbQuery.trim()) return;
    setKbSearching(true);
    try {
      const res = await post<{ hits: KbHit[] }>("/office/skills/kb-search", {
        class_id: classId,
        query: kbQuery.trim(),
        mounted_groups: editKb,
        limit: 6,
      });
      setKbTestHits(res.hits || []);
    } catch (err) {
      notice((err as Error).message, true);
    } finally {
      setKbSearching(false);
    }
  }

  function inspectCodexCall(callId: string) {
    setTab("logs");
    setExpandedLogId(callId);
    setLogFilter("");
    setLogRevision((value) => value + 1);
  }

  if (!open) return null;

  const fallbackSkill = skills.find((skill) => skill.id === chatSkillId);
  const chatPartner = officePartners.find((partner) => partner.skillId === chatSkillId);
  const activeMountedGroups = activeThread?.mounted_kb_groups ?? fallbackSkill?.mounted_kb_groups ?? [];
  const editSkill = skills.find((skill) => skill.id === editSkillId);
  const activeMountedCount = kbGroups
    .filter((g) => activeMountedGroups.includes(g.id))
    .reduce((acc, g) => acc + g.count, 0);

  return (
    <div
      className="oxygen-hub-backdrop"
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.stopPropagation();
          onClose();
        }
      }}
      role="dialog"
      aria-modal="true"
      aria-label="氧气教室智能体中枢"
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 62,
        background: "rgba(22, 30, 26, 0.36)",
        backdropFilter: "blur(6px)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: 16,
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="oxygen-hub"
        style={{
          width: "min(1120px, 100%)",
          height: "min(84vh, 780px)",
          borderRadius: 22,
          background: "#faf8f3",
          boxShadow: "0 28px 80px rgba(18, 28, 22, 0.28), 0 0 0 1px rgba(178, 162, 134, 0.35)",
          display: "flex",
          flexDirection: "column",
          overflow: "hidden",
          color: "#1e3328",
        }}
      >
        {/* Top Navigation Header */}
        <div
          className="oxygen-hub-header"
          style={{
            padding: "13px 18px",
            borderBottom: "1px solid rgba(176,160,134,0.24)",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            background: "linear-gradient(180deg, #f5f0e6, #faf8f3)",
            gap: 12,
          }}
        >
          <div className="oxygen-hub-heading" style={{ display: "flex", alignItems: "center", gap: 12 }}>
            <div style={{ fontWeight: 800, fontSize: 15.5, color: "#1c3829", display: "flex", alignItems: "center", gap: 7 }}>
              <Sparkles size={17} color="#2f6b4f" />
              氧气教室 · 智能体中枢
            </div>
            <nav aria-label="中枢页面" className="oxygen-hub-nav" style={{ display: "flex", gap: 6, background: "rgba(44,72,56,0.07)", padding: 4, borderRadius: 12 }}>
              {[
                { id: "chat", label: "伙伴对话", icon: MessageSquare },
                { id: "skills", label: "岗位配置", icon: BookOpen },
                { id: "evolution", label: "梦笔提案", icon: Sparkles },
                { id: "logs", label: "调用记录", icon: FileCode2 },
              ].map((item) => {
                const Icon = item.icon;
                const active = tab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setTab(item.id as AgentHubTab)}
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 5,
                      padding: "6px 12px",
                      borderRadius: 9,
                      border: "none",
                      background: active ? "#2f6b4f" : "transparent",
                      color: active ? "#fff" : "#354c3f",
                      fontWeight: 650,
                      fontSize: 12.5,
                      cursor: "pointer",
                    }}
                  >
                    <Icon size={14} />
                    {item.label}
                    {item.id === "evolution" && !!eveningStatus?.pending_proposals &&
                      <span className="evolution-badge" aria-label={`${eveningStatus.pending_proposals} 条待审批`}>{eveningStatus.pending_proposals}</span>}
                  </button>
                );
              })}
            </nav>
          </div>
          <button
            type="button"
            onClick={onClose}
            style={{
              border: "none",
              background: "rgba(44,72,56,0.08)",
              width: 32,
              height: 32,
              borderRadius: 10,
              display: "grid",
              placeItems: "center",
              cursor: "pointer",
              color: "#2b4637",
            }}
            autoFocus
            aria-label="关闭智能体中枢"
          >
            <X size={16} />
          </button>
        </div>

        {/* TAB 1: Multi-Session Oxygen Classroom Agent Chat */}
        {tab === "chat" && (
          <div className="oxygen-hub-columns oxygen-hub-chat" style={{ flex: 1, minHeight: 0 }}>
            {/* Left Thread Sidebar */}
            <div
              style={{
                borderRight: "1px solid rgba(176,160,134,0.22)",
                background: "#f4f0e7",
                display: "flex",
                flexDirection: "column",
                minHeight: 0,
              }}
            >
              <div style={{ padding: 12 }}>
                <button
                  type="button"
                  onClick={() => void createNewThread()}
                  disabled={!canEdit || loadingThreads || creating || sending}
                  style={{
                    width: "100%",
                    padding: "9px 12px",
                    borderRadius: 12,
                    border: "none",
                    background: "#2f6b4f",
                    color: "#fff",
                    fontWeight: 700,
                    fontSize: 13,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    gap: 6,
                    cursor: canEdit ? "pointer" : "not-allowed",
                  }}
                >
                  <Plus size={15} /> 新建对话
                </button>
              </div>
              <div style={{ flex: 1, overflowY: "auto", padding: "0 10px 12px", display: "flex", flexDirection: "column", gap: 6 }}>
                {threads.map((th) => {
                  const sel = th.id === activeThreadId;
                  return (
                    <div
                      key={th.id}
                      onClick={() => selectThread(th)}
                      style={{
                        padding: "9px 10px",
                        borderRadius: 12,
                        background: sel ? "#ffffff" : "transparent",
                        border: sel ? "1px solid rgba(47,107,79,0.35)" : "1px solid transparent",
                        cursor: "pointer",
                        boxShadow: sel ? "0 3px 10px rgba(32,54,42,0.06)" : "none",
                      }}
                    >
                      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 4 }}>
                        <span style={{ fontSize: 12.5, fontWeight: 700, color: "#1f392b", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                          {th.pinned ? "📌 " : ""}{th.title}
                        </span>
                        <div style={{ display: "flex", gap: 3 }}>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              void togglePinThread(th);
                            }}
                            title="置顶"
                            style={{ border: "none", background: "transparent", cursor: "pointer", color: th.pinned ? "#b97728" : "#89988e", padding: 2 }}
                          >
                            <Pin size={12} />
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              void removeThread(th.id);
                            }}
                            title="删除会话"
                            style={{ border: "none", background: "transparent", cursor: "pointer", color: "#9c7e74", padding: 2 }}
                          >
                            <Trash2 size={12} />
                          </button>
                        </div>
                      </div>
                      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginTop: 4, fontSize: 11, color: "#687b6f" }}>
                        <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                          <span style={{ width: 7, height: 7, borderRadius: 99, background: th.skill_color }} />
                          {th.skill_name}
                        </span>
                        <span>{th.message_count} 条</span>
                      </div>
                    </div>
                  );
                })}
                {threads.length === 0 && (
                  <div style={{ padding: 16, textAlign: "center", fontSize: 12, color: "#6e7f74" }}>
                    点击上方「新建对话」，可以同时开多条话题分别与 4 位伙伴多轮交流。
                  </div>
                )}
              </div>
            </div>

            {/* Right Active Conversation Stream */}
            <div style={{ display: "flex", flexDirection: "column", minHeight: 0, background: "#fdfcf8" }}>
              {/* Skill selector + Explicit KB Mounting Strip */}
              <div
                style={{
                  padding: "10px 16px",
                  borderBottom: "1px solid rgba(176,160,134,0.2)",
                  display: "flex",
                  flexWrap: "wrap",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 8,
                  background: "#f8f5ee",
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                  <span style={{ fontSize: 12, color: "#617467", fontWeight: 600 }}>对话岗位：</span>
                  {skills.map((sk) => {
                    const active = chatSkillId === sk.id;
                    return (
                      <button
                        key={sk.id}
                        type="button"
                        onClick={() => switchThreadSkill(sk.id)}
                        aria-pressed={active}
                        style={{
                          padding: "4px 10px",
                          borderRadius: 99,
                          border: active ? "1px solid #2f6b4f" : "1px solid #d9d1c2",
                          background: active ? "#2f6b4f" : "#fff",
                          color: active ? "#fff" : "#30493b",
                          fontSize: 12,
                          fontWeight: 650,
                          cursor: "pointer",
                        }}
                      >
                        {sk.name}
                      </button>
                    );
                  })}
                </div>
                <button
                  type="button"
                  onClick={() => setKbPanelOpen((v) => !v)}
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 5,
                    padding: "5px 11px",
                    borderRadius: 99,
                    border: "1px solid #8eb89d",
                    background: "#ebf6ee",
                    color: "#22573b",
                    fontSize: 12,
                    fontWeight: 700,
                    cursor: "pointer",
                  }}
                >
                  <Database size={13} />
                  已挂载 {activeMountedGroups.length} 组 · {activeMountedCount} 条知识库
                  {kbPanelOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                </button>
                {chatSkillId === "observer" && canEdit && (
                  <button type="button" className="button small" onClick={onOpenObservationInput}>
                    上传观察素材
                  </button>
                )}
              </div>

              {/* Explicit KB Checkboxes Drawer */}
              {kbPanelOpen && (
                <div
                  style={{
                    padding: "10px 16px",
                    background: "#f1f7f1",
                    borderBottom: "1px solid #d4e4d6",
                    display: "flex",
                    flexWrap: "wrap",
                    gap: 7,
                  }}
                >
                  {kbGroups.map((g) => {
                    const checked = activeMountedGroups.includes(g.id);
                    return (
                      <button
                        key={g.id}
                        type="button"
                        onClick={() => void toggleThreadKbGroup(g.id)}
                        style={{
                          display: "inline-flex",
                          alignItems: "center",
                          gap: 5,
                          padding: "4px 10px",
                          borderRadius: 99,
                          border: checked ? "1px solid #2f6b4f" : "1px solid #c9d5cb",
                          background: checked ? "#2f6b4f" : "#fff",
                          color: checked ? "#fff" : "#3a5244",
                          fontSize: 11.5,
                          fontWeight: 600,
                          cursor: "pointer",
                        }}
                      >
                        {checked && <Check size={12} />}
                        {g.name} ({g.count})
                      </button>
                    );
                  })}
                </div>
              )}

              {/* Messages */}
              <div style={{ flex: 1, overflowY: "auto", padding: "14px 18px", display: "flex", flexDirection: "column", gap: 14 }}>
                {messages.length === 0 && (
                  <div style={{ margin: "auto", maxWidth: 520, textAlign: "center", padding: "24px 12px" }}>
                    <div style={{ fontSize: 16, fontWeight: 750, color: "#1f3c2d" }}>与{chatPartner?.name ?? "教室伙伴"}对话</div>
                    <div style={{ fontSize: 12.5, color: "#5e7265", marginTop: 6, lineHeight: 1.6 }}>
                      可先查看本次会话挂载的资料，也可以从下面的示例开始。
                    </div>
                    <div style={{ display: "flex", flexWrap: "wrap", gap: 8, justifyContent: "center", marginTop: 14 }}>
                      {conversationExamples[chatSkillId].map((ex) => (
                        <button
                          key={ex}
                          type="button"
                          onClick={() => setDraft(ex)}
                          style={{
                            padding: "7px 12px",
                            borderRadius: 12,
                            border: "1px solid #ddd4c3",
                            background: "#fff",
                            color: "#2b4638",
                            fontSize: 12,
                            cursor: "pointer",
                          }}
                        >
                          {ex}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {messages.map((m) => {
                  const isUser = m.role === "user";
                  const hitOpen = Boolean(expandedHits[m.id]);
                  const preview = m.metadata?.daily_preview;
                  return (
                    <div
                      key={m.id}
                      style={{
                        display: "flex",
                        flexDirection: "column",
                        alignItems: isUser ? "flex-end" : "flex-start",
                        flexShrink: 0,
                      }}
                    >
                      <div
                        style={{
                          maxWidth: "86%",
                          padding: "11px 14px",
                          borderRadius: isUser ? "16px 16px 4px 16px" : "16px 16px 16px 4px",
                          background: isUser ? "#2f6b4f" : "#ffffff",
                          color: isUser ? "#ffffff" : "#1f3429",
                          border: isUser ? "none" : "1px solid rgba(176,160,134,0.28)",
                          fontSize: 13.5,
                          lineHeight: 1.65,
                          whiteSpace: "pre-wrap",
                          boxShadow: isUser ? "none" : "0 4px 14px rgba(32,48,38,0.05)",
                        }}
                      >
                        {m.content}

                        {/* Fused Miya Daily-Log High-Automation Preview Card */}
                        {preview && (
                          <div
                            style={{
                              marginTop: 12,
                              padding: "11px 12px",
                              borderRadius: 12,
                              background: "#f7faf6",
                              border: "1px solid #cce0cd",
                            }}
                          >
                            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                              <strong style={{ fontSize: 12.5, color: "#1e4b34" }}>
                                📋 米芽班《生活观察日志》全自动批次预览（{preview.day}）
                              </strong>
                              {onJumpDaily && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    onClose();
                                    onJumpDaily();
                                  }}
                                  style={{
                                    border: "none",
                                    background: "#2f6b4f",
                                    color: "#fff",
                                    borderRadius: 99,
                                    padding: "4px 10px",
                                    fontSize: 11.5,
                                    fontWeight: 650,
                                    cursor: "pointer",
                                  }}
                                >
                                  去今日班况确认出表 ↗
                                </button>
                              )}
                            </div>
                            <div style={{ fontSize: 12, color: "#435d4e", marginTop: 5 }}>
                              到园 <strong>{preview.present_count}</strong> 人 · 缺勤跳过 <strong>{preview.absent_count}</strong> 人 · 异常覆盖 <strong>{preview.override_count}</strong> 人
                            </div>
                            {preview.present.filter((p) => p.has_override).slice(0, 5).map((p) => (
                              <div key={p.child_id} style={{ fontSize: 11.5, marginTop: 5, padding: "5px 8px", borderRadius: 8, background: "#fff", border: "1px solid #dde8dd" }}>
                                <strong>{p.name}</strong>：{p.overrides.join("；")}
                                <div style={{ color: "#687b6f", marginTop: 2 }}>
                                  晨检 {p.temperature_morning || "留空"}（{p.temperature_morning_source}） · 午检 {p.temperature_noon || "留空"}（{p.temperature_noon_source}） · 大便 {p.stool_count ?? "留空"}（{p.stool_source}）
                                </div>
                              </div>
                            ))}
                            <div style={{ fontSize: 11, color: "#6a7b70", marginTop: 6 }}>{preview.confirm_tip}</div>
                          </div>
                        )}

                        {/* Visible KB Citation Attribution + Codex Log Jump */}
                        {!isUser && (
                          <div style={{ marginTop: 10, paddingTop: 8, borderTop: "1px dashed #e2dcd0", display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
                            <button
                              type="button"
                              onClick={() => setExpandedHits((p) => ({ ...p, [m.id]: !p[m.id] }))}
                              style={{
                                display: "inline-flex",
                                alignItems: "center",
                                gap: 4,
                                padding: "3px 9px",
                                borderRadius: 99,
                                border: "1px solid #a8ccb2",
                                background: "#eef8f0",
                                color: "#215a3c",
                                fontSize: 11.5,
                                fontWeight: 650,
                                cursor: "pointer",
                              }}
                            >
                              <Database size={12} />
                              本次命中知识库 {m.kb_hits?.length || 0} 条
                              {hitOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                            </button>
                            {m.metadata?.duration_ms ? (
                              <span style={{ fontSize: 11, color: "#76877c", display: "inline-flex", alignItems: "center", gap: 3 }}>
                                <Clock size={11} /> {(m.metadata.duration_ms / 1000).toFixed(2)} 秒 · {m.metadata.model || "local-skill"}
                              </span>
                            ) : null}
                            {m.codex_call_id && (
                              <button
                                type="button"
                                onClick={() => inspectCodexCall(m.codex_call_id)}
                                style={{
                                  marginLeft: "auto",
                                  border: "none",
                                  background: "transparent",
                                  color: "#2f6b4f",
                                  fontSize: 11.5,
                                  fontWeight: 650,
                                  cursor: "pointer",
                                  textDecoration: "underline",
                                }}
                              >
                                查看调用详情
                              </button>
                            )}
                          </div>
                        )}

                        {!isUser && hitOpen && (m.kb_hits?.length || 0) > 0 && (
                          <div style={{ marginTop: 8, display: "flex", flexDirection: "column", gap: 6 }}>
                            {m.kb_hits.map((h) => (
                              <div
                                key={h.id}
                                style={{
                                  fontSize: 11.5,
                                  padding: "7px 9px",
                                  borderRadius: 9,
                                  background: "#f7faf7",
                                  border: "1px solid #d7e6d9",
                                }}
                              >
                                <div style={{ display: "flex", justifyContent: "space-between", fontWeight: 700, color: "#224a36" }}>
                                  <span>《{h.title}》 · {h.group}</span>
                                  <span style={{ color: "#2f7854" }}>
                                    {h.mounted ? "✓ 已挂载加权 · " : ""}分值 {h.score}
                                  </span>
                                </div>
                                <div style={{ color: "#55685d", marginTop: 2 }}>{h.excerpt}</div>
                                {h.matched_terms?.length > 0 && (
                                  <div style={{ color: "#6a7e72", marginTop: 2 }}>
                                    命中词：{h.matched_terms.join("、")} ｜ 来源：{h.source}
                                  </div>
                                )}
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                      {!isUser && <MessageCorrection messageId={m.id} feedback={m.feedback} tags={feedbackTags} canEdit={canEdit}
                        notice={notice} onSaved={(feedback) => {
                          setMessagesByThread((previous) => ({
                            ...previous,
                            [m.thread_id]: (previous[m.thread_id] ?? []).map((message) =>
                              message.id === m.id ? { ...message, feedback } : message),
                          }));
                          void loadEveningStatus(classId).then(onEveningStatus).catch(() => {});
                        }} />}
                    </div>
                  );
                })}
              </div>

              <label className="button-row" style={{ padding: "8px 16px", fontSize: 12 }}>
                <input type="checkbox" checked={referenceRecent}
                  onChange={(event) => setReferenceRecent(event.target.checked)} />
                参考本人同班、同岗位的近期对话
              </label>
              <div style={{ padding: "12px 16px", borderTop: "1px solid rgba(176,160,134,0.22)", display: "flex", gap: 8, background: "#faf8f3" }}>
                <textarea
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                      e.preventDefault();
                      void handleSendMessage();
                    }
                  }}
                  placeholder="输入观察片段、班况口述或教研提问…"
                  rows={2}
                  style={{
                    flex: 1,
                    minWidth: 0,
                    borderRadius: 12,
                    border: "1px solid #d8cfc0",
                    padding: "9px 12px",
                    fontSize: 13.5,
                    resize: "none",
                    background: "#fff",
                    color: "#1e3228",
                    outline: "none",
                  }}
                />
                <button
                  type="button"
                  disabled={loadingThreads || creating || sending || !draft.trim() || !canEdit}
                  onClick={() => void handleSendMessage()}
                  style={{
                    padding: "0 18px",
                    borderRadius: 12,
                    border: "none",
                    background: sending || !draft.trim() ? "#b5c4ba" : "#2f6b4f",
                    color: "#fff",
                    fontWeight: 700,
                    fontSize: 13.5,
                    display: "inline-flex",
                    alignItems: "center",
                    flexShrink: 0,
                    gap: 6,
                    cursor: sending || !draft.trim() ? "not-allowed" : "pointer",
                  }}
                >
                  <Send size={15} />
                  {sending ? "思考中…" : "发送"}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* TAB 2: 4 Clean Zero-JSON Skills + Explicit KB Mounting + Live Hybrid Search Tester */}
        {tab === "skills" && (
          <div className="oxygen-hub-columns oxygen-hub-roles" style={{ flex: 1, minHeight: 0 }}>
            <div style={{ borderRight: "1px solid rgba(176,160,134,0.22)", background: "#f4f0e7", padding: 12, display: "flex", flexDirection: "column", gap: 8, overflowY: "auto" }}>
              <div style={{ fontSize: 12, fontWeight: 700, color: "#5c6f63", padding: "0 4px" }}>
                选择岗位
              </div>
              {skills.map((sk) => {
                const active = sk.id === editSkillId;
                return (
                  <button
                    key={sk.id}
                    type="button"
                    onClick={() => setEditSkillId(sk.id)}
                    style={{
                      textAlign: "left",
                      padding: "11px 12px",
                      borderRadius: 14,
                      border: active ? "1.5px solid #2f6b4f" : "1px solid rgba(176,160,134,0.28)",
                      background: active ? "#ffffff" : "#faf7f0",
                      cursor: "pointer",
                    }}
                  >
                    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                      <span style={{ fontWeight: 750, fontSize: 13.5, color: "#1d382a" }}>{sk.name}</span>
                      <span style={{ fontSize: 10.5, padding: "2px 7px", borderRadius: 99, background: sk.is_customized ? "#fdebd2" : "#e8f2ea", color: sk.is_customized ? "#98591c" : "#255b3e", fontWeight: 700 }}>
                        {sk.is_customized ? "已自定义" : "默认配置"}
                      </span>
                    </div>
                    <div style={{ fontSize: 11.5, color: "#5c7064", marginTop: 4 }}>{sk.title}</div>
                    <div style={{ fontSize: 11, color: "#2d6a4d", marginTop: 6, fontWeight: 600 }}>
                      已挂载 {sk.mounted_kb_groups.length} 组 · {sk.mounted_entry_count} 条知识
                    </div>
                  </button>
                );
              })}
            </div>

            <div style={{ overflowY: "auto", padding: "16px 20px", display: "flex", flexDirection: "column", gap: 14 }}>
              {editSkill && (
                <>
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
                    <div>
                      <div style={{ fontSize: 16, fontWeight: 800, color: "#1c382a" }}>
                        {editSkill.name}
                      </div>
                      <div style={{ fontSize: 12, color: "#5e7265", marginTop: 2 }}>
                        {editSkill.title}
                      </div>
                    </div>
                    <div style={{ display: "flex", gap: 8 }}>
                      <button
                        type="button"
                        onClick={() => void resetSkillConfig()}
                        disabled={!canEdit}
                        style={{
                          display: "inline-flex",
                          alignItems: "center",
                          gap: 5,
                          padding: "7px 12px",
                          borderRadius: 10,
                          border: "1px solid #d2c9b8",
                          background: "#fff",
                          color: "#4d5f54",
                          fontSize: 12.5,
                          fontWeight: 650,
                          cursor: "pointer",
                        }}
                      >
                        <RotateCcw size={13} /> 恢复默认
                      </button>
                      <button
                        type="button"
                        onClick={() => void saveSkillConfig()}
                        disabled={!canEdit || savingSkill}
                        style={{
                          display: "inline-flex",
                          alignItems: "center",
                          gap: 5,
                          padding: "7px 15px",
                          borderRadius: 10,
                          border: "none",
                          background: "#2f6b4f",
                          color: "#fff",
                          fontSize: 12.5,
                          fontWeight: 700,
                          cursor: "pointer",
                        }}
                      >
                        <Check size={14} /> {savingSkill ? "保存中…" : "保存并全工作台生效"}
                      </button>
                    </div>
                  </div>

                  {/* Layer 1: Clean Natural-Language Prompt Editor */}
                  <div>
                    <div style={{ fontSize: 12.5, fontWeight: 700, color: "#2b4738", marginBottom: 6 }}>
                      岗位提示词
                    </div>
                    <textarea
                      value={editPrompt}
                      onChange={(e) => setEditPrompt(e.target.value)}
                      rows={10}
                      style={{
                        width: "100%",
                        boxSizing: "border-box",
                        borderRadius: 14,
                        border: "1px solid #d8cfc0",
                        padding: "12px 14px",
                        fontSize: 13,
                        lineHeight: 1.65,
                        background: "#fff",
                        color: "#1e3228",
                        fontFamily: "inherit",
                      }}
                    />
                  </div>

                  {/* Layer 2: Explicit Selectable KB Group Mounting */}
                  <div style={{ background: "#f4f9f3", border: "1px solid #d2e4d3", borderRadius: 14, padding: "12px 14px" }}>
                    <div style={{ fontSize: 12.5, fontWeight: 750, color: "#205138", marginBottom: 8 }}>
                      此岗位默认参考的知识库
                    </div>
                    <div style={{ display: "flex", flexWrap: "wrap", gap: 7 }}>
                      {kbGroups.map((g) => {
                        const checked = editKb.includes(g.id);
                        return (
                          <button
                            key={g.id}
                            type="button"
                            onClick={() =>
                              setEditKb((prev) =>
                                prev.includes(g.id) ? prev.filter((x) => x !== g.id) : [...prev, g.id],
                              )
                            }
                            title={g.description}
                            style={{
                              display: "inline-flex",
                              alignItems: "center",
                              gap: 5,
                              padding: "5px 11px",
                              borderRadius: 99,
                              border: checked ? "1px solid #2f6b4f" : "1px solid #c9d6cc",
                              background: checked ? "#2f6b4f" : "#fff",
                              color: checked ? "#fff" : "#354d40",
                              fontSize: 12,
                              fontWeight: 650,
                              cursor: "pointer",
                            }}
                          >
                            {checked && <Check size={12} />}
                            {g.name} · {g.count}条
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <details className="hub-settings-fold" onToggle={(event) => setModelConfigOpen(event.currentTarget.open)}>
                    <summary>模型配置</summary>
                    {modelConfigOpen && renderRoleModels(editSkillId)}
                  </details>
                  <details className="hub-settings-fold" onToggle={(event) => {
                    if (event.currentTarget.open) setAdvancedOpen(true);
                  }}>
                    <summary>高级 · 多伙伴接力</summary>
                    {advancedOpen && <AgentStudioPanel classId={classId} canEdit={canEdit}
                      notice={notice} onSimulateHandoffs={onSimulateHandoffs} />}
                  </details>

                  {/* Live Hybrid KB Retrieval Tester */}
                  <div style={{ background: "#fff", border: "1px solid #dfd6c7", borderRadius: 14, padding: "12px 14px" }}>
                    <div style={{ fontSize: 12.5, fontWeight: 750, color: "#213c2e", marginBottom: 8 }}>
                      知识库检索测试
                    </div>
                    <div style={{ display: "flex", gap: 8 }}>
                      <input
                        value={kbQuery}
                        onChange={(e) => setKbQuery(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") void runKbTestSearch();
                        }}
                        placeholder="输入任意场景测试命中效果，如：孩子搭桥总是塌下来 / 午睡25分钟 / 分离哭闹"
                        style={{
                          flex: 1,
                          padding: "8px 12px",
                          borderRadius: 10,
                          border: "1px solid #d5ccbc",
                          fontSize: 13,
                        }}
                      />
                      <button
                        type="button"
                        onClick={() => void runKbTestSearch()}
                        disabled={kbSearching}
                        style={{
                          display: "inline-flex",
                          alignItems: "center",
                          gap: 5,
                          padding: "8px 14px",
                          borderRadius: 10,
                          border: "none",
                          background: "#2f6b4f",
                          color: "#fff",
                          fontSize: 12.5,
                          fontWeight: 700,
                          cursor: "pointer",
                        }}
                      >
                        <Search size={14} /> {kbSearching ? "检索中…" : "测试命中"}
                      </button>
                    </div>
                    {kbTestHits.length > 0 && (
                      <div style={{ marginTop: 10, display: "flex", flexDirection: "column", gap: 7 }}>
                        {kbTestHits.map((h) => (
                          <div
                            key={h.id}
                            style={{
                              padding: "8px 10px",
                              borderRadius: 10,
                              background: h.mounted ? "#f3faf4" : "#faf8f4",
                              border: h.mounted ? "1px solid #b5d8be" : "1px solid #e4ddd0",
                              fontSize: 12,
                            }}
                          >
                            <div style={{ display: "flex", justifyContent: "space-between", fontWeight: 700, color: "#1f4733" }}>
                              <span>《{h.title}》 · [{h.group}]</span>
                              <span style={{ color: "#2b6f4d" }}>
                                {h.mounted ? "✓ 已挂载 ×2.5 · " : ""}相关分 {h.score}
                              </span>
                            </div>
                            <div style={{ color: "#52655a", marginTop: 3 }}>{h.excerpt}</div>
                            <div style={{ fontSize: 11, color: "#6c7f73", marginTop: 3 }}>
                              命中词：{h.matched_terms.join("、") || "主题匹配"} ｜ 出处：{h.source}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </>
              )}
            </div>
          </div>
        )}

        {/* TAB 3: Full Verifiable Codex Call Transcript Center */}
        {tab === "evolution" && <EvolutionPanel classId={classId} canEdit={canEdit} notice={notice}
          onStatus={onEveningStatus} onPromptChanged={() => setSkillRevision((value) => value + 1)}
          onSimulateHandoffs={onSimulateHandoffs} />}

        {tab === "logs" && (
          <div style={{ flex: 1, display: "flex", flexDirection: "column", minHeight: 0 }}>
            <div
              style={{
                padding: "10px 18px",
                borderBottom: "1px solid rgba(176,160,134,0.2)",
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 8,
                background: "#f6f2e9",
              }}
            >
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                {[
                  { id: "", label: "全部调用" },
                  { id: "observer", label: "观察记录员" },
                  { id: "interpreter", label: "成长解读官" },
                  { id: "care_aide", label: "照护与家园助手" },
                  { id: "curator", label: "教研与档案管家" },
                ].map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => {
                      setLogFilter(f.id);
                      setExpandedLogId("");
                    }}
                    style={{
                      padding: "5px 11px",
                      borderRadius: 99,
                      border: logFilter === f.id ? "1px solid #2f6b4f" : "1px solid #d4cbb9",
                      background: logFilter === f.id ? "#2f6b4f" : "#fff",
                      color: logFilter === f.id ? "#fff" : "#344b3e",
                      fontSize: 12,
                      fontWeight: 650,
                      cursor: "pointer",
                    }}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={() => setLogRevision((value) => value + 1)}
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 5,
                  padding: "5px 11px",
                  borderRadius: 9,
                  border: "1px solid #cfc6b5",
                  background: "#fff",
                  color: "#334b3d",
                  fontSize: 12,
                  cursor: "pointer",
                }}
              >
                <RefreshCw size={13} /> {loadingLogs ? "刷新中…" : "刷新记录"}
              </button>
            </div>

            <div style={{ flex: 1, overflowY: "auto", padding: "14px 18px", display: "flex", flexDirection: "column", gap: 10 }}>
              {logs.length === 0 && (
                <div style={{ textAlign: "center", padding: 36, color: "#6a7d71", fontSize: 13 }}>
                  暂无调用记录。
                </div>
              )}
              {logs.map((log) => {
                const openCard = expandedLogId === log.id;
                const totalTokens = log.usage?.totalTokens || log.usage?.total_tokens || 0;
                return (
                  <div
                    key={log.id}
                    style={{
                      background: "#ffffff",
                      border: openCard ? "1.5px solid #2f6b4f" : "1px solid rgba(176,160,134,0.3)",
                      borderRadius: 14,
                      overflow: "hidden",
                      flexShrink: 0,
                    }}
                  >
                    <button
                      type="button"
                      onClick={() => setExpandedLogId(openCard ? "" : log.id)}
                      style={{
                        width: "100%",
                        textAlign: "left",
                        padding: "11px 14px",
                        border: "none",
                        background: openCard ? "#f3f8f3" : "#fff",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: 10,
                        cursor: "pointer",
                      }}
                    >
                      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                        <span style={{ fontSize: 11.5, fontWeight: 700, padding: "2px 8px", borderRadius: 99, background: "#e7f2ea", color: "#21573b" }}>
                          {log.skill_name}
                        </span>
                        <span style={{ fontWeight: 700, fontSize: 13, color: "#1d3528" }}>{log.phase || "模型调用"}</span>
                        <span style={{ fontSize: 11.5, color: "#687a6e" }}>
                          耗时 {(log.duration_ms / 1000).toFixed(2)} 秒
                          {totalTokens ? ` · ${totalTokens} 个词元` : ""}
                        </span>
                        {log.kb_hits?.length > 0 && (
                          <span style={{ fontSize: 11, padding: "1px 7px", borderRadius: 99, background: "#eef7ef", color: "#2b6e4c", fontWeight: 650 }}>
                            命中知识 {log.kb_hits.length} 条
                          </span>
                        )}
                      </div>
                      <span style={{ fontSize: 11.5, color: "#76877c" }}>
                        {log.created_at ? new Date(log.created_at).toLocaleString("zh-CN", { hour12: false }) : ""}
                      </span>
                    </button>

                    {openCard && (
                      <div style={{ padding: "12px 14px", borderTop: "1px solid #e6e0d4", display: "flex", flexDirection: "column", gap: 10 }}>
                        {log.kb_hits?.length > 0 && (
                          <div>
                            <div style={{ fontSize: 12, fontWeight: 700, color: "#23553b", marginBottom: 4 }}>
                              挂载命中的知识库条目（{log.kb_hits.length} 条）
                            </div>
                            <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                              {log.kb_hits.map((h) => (
                                <span key={h.id} style={{ fontSize: 11.5, padding: "3px 8px", borderRadius: 8, background: "#f2f8f3", border: "1px solid #cfe2d2", color: "#26513b" }}>
                                  《{h.title}》（{h.group} · 分 {h.score}）
                                </span>
                              ))}
                            </div>
                          </div>
                        )}

                        {log.model && <small>执行模型：{log.model}</small>}
                        <div>
                          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 4 }}>
                            <span style={{ fontSize: 12, fontWeight: 700, color: "#364b3e" }}>脱敏指令</span>
                            <button
                              type="button"
                              onClick={() => {
                                void navigator.clipboard?.writeText(log.prompt_snapshot || "");
                                notice("已复制脱敏指令");
                              }}
                              style={{ border: "none", background: "transparent", color: "#2f6b4f", fontSize: 11.5, cursor: "pointer", display: "inline-flex", alignItems: "center", gap: 3 }}
                            >
                              <Copy size={12} /> 复制
                            </button>
                          </div>
                          <pre
                            style={{
                              margin: 0,
                              padding: 10,
                              borderRadius: 10,
                              background: "#f8f6f0",
                              border: "1px solid #e4ddd0",
                              fontSize: 11.5,
                              maxHeight: 180,
                              overflowY: "auto",
                              whiteSpace: "pre-wrap",
                              wordBreak: "break-word",
                              color: "#32443a",
                            }}
                          >
                            {log.prompt_snapshot || "（历史记录暂无快照，新建任务与对话均会自动完整留痕）"}
                          </pre>
                        </div>

                        <div>
                          <div style={{ fontSize: 12, fontWeight: 700, color: "#364b3e", marginBottom: 4 }}>
                            模型返回原文
                          </div>
                          <pre
                            style={{
                              margin: 0,
                              padding: 10,
                              borderRadius: 10,
                              background: "#f3f8f4",
                              border: "1px solid #d5e5d8",
                              fontSize: 11.5,
                              maxHeight: 200,
                              overflowY: "auto",
                              whiteSpace: "pre-wrap",
                              wordBreak: "break-word",
                              color: "#223b2e",
                            }}
                          >
                            {log.response_text || log.error || "（无正文返回）"}
                          </pre>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
