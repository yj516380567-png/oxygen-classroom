import { useEffect, useState } from "react";
import { Sparkles } from "lucide-react";
import { api, patch, post } from "./api";
import { LearningMethodsDetails, TeacherGuidanceDetails } from "./LearningStory";

export type ResearchSource = { record_id: string; kind: "observation" | "care" | "daily"; title: string; day: string };
type Suggestion = { title: string; action: string; question: string; evidence_ids: string[] };
type ResearchResult = {
  day: string; start_day?: string; summary?: string; suggestions?: Suggestion[];
  source_meta?: Record<string, ResearchSource>; source_titles?: Record<string, string>;
  metrics?: { covered_children: number; sources_by_kind?: Record<ResearchSource["kind"], number> };
  guidance_references?: Parameters<typeof TeacherGuidanceDetails>[0]["entries"];
  method_references?: Parameters<typeof LearningMethodsDetails>[0]["references"];
};
type Task = { id: string; status: string; version: number; instruction: string; created_at: string; error: string; result: ResearchResult };
type History = { tasks: Task[]; has_more: boolean };
type Edit = { version: number; summary: string; suggestions: Suggestion[] };
const label = { observation: "观察记录", care: "回应性照护", daily: "生活实录" };
const states: Record<string, string> = {
  queued: "等待整理", running: "正在生成", review: "待确认", confirmed: "已确认", failed: "需重试", waiting: "等待模型连接",
};
const today = () => new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Shanghai" }).format(new Date());
function daysBefore(day: string, days: number) {
  const date = new Date(day + "T00:00:00Z");
  date.setUTCDate(date.getUTCDate() - days);
  return date.toISOString().slice(0, 10);
}

export function ClassResearch({ classId, canEdit, onSource }: {
  classId: string; canEdit: boolean; onSource: (entry: ResearchSource) => void;
}) {
  const [range, setRange] = useState("7");
  const [start, setStart] = useState(() => daysBefore(today(), 6));
  const [end, setEnd] = useState(today);
  const [question, setQuestion] = useState("");
  const [history, setHistory] = useState<History>({ tasks: [], has_more: false });
  const [offset, setOffset] = useState(0);
  const [active, setActive] = useState("");
  const [editing, setEditing] = useState<Edit | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const task = history.tasks.find(item => item.id === active) || history.tasks[0];
  const working = task?.status === "queued" || task?.status === "running";
  const base = "/office/tasks";
  const historyPath = "/office/research?class_id=" + encodeURIComponent(classId);
  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const data = await api<History>(historyPath + "&offset=" + offset, { signal: controller.signal });
        if (!controller.signal.aborted) setHistory(data);
      } catch (issue) {
        if (!controller.signal.aborted) setError((issue as Error).message);
      }
    }
    void load();
    const timer = working ? window.setInterval(load, 1800) : undefined;
    return () => { controller.abort(); if (timer !== undefined) window.clearInterval(timer); };
  }, [historyPath, offset, working]);

  function keep(updated: Task) {
    setHistory(old => ({ ...old, tasks: [updated, ...old.tasks.filter(item => item.id !== updated.id)] }));
    setActive(updated.id);
  }
  async function run(operation: () => Promise<Task>) {
    setBusy(true); setError("");
    try { keep(await operation()); setEditing(null); }
    catch (issue) { setError((issue as Error).message); }
    finally { setBusy(false); }
  }
  function submit() {
    const day = range === "custom" ? end : today();
    const first = range === "custom" ? start : daysBefore(day, Number(range) - 1);
    if (!first || !day || first > day) { setError("请填写有效的教研起止日期。"); return; }
    void run(async () => {
      const result = await post<Task>(base, {
        class_id: classId, capability: "research", day, start_day: first, request_key: crypto.randomUUID(),
        instruction: question.trim() || "汇总班级情况，生成下一阶段的教育教学支持策略。",
      });
      setOffset(0);
      return result;
    });
  }
  function update(index: number, field: "title" | "action" | "question", value: string) {
    setEditing(previous => previous && ({
      ...previous, suggestions: previous.suggestions.map((item, i) => i === index ? { ...item, [field]: value } : item),
    }));
  }
  const result = task?.result;
  const counts = result?.metrics?.sources_by_kind;
  const suggestions = editing?.suggestions || result?.suggestions || [];
  const canReview = canEdit && task && ["confirmed", "review"].includes(task.status);
  return <section className="panel class-research">
    <header><h2>班级教研建议</h2></header>
    {canEdit && <form className="research-controls" onSubmit={event => { event.preventDefault(); if (!busy) submit(); }}>
      <label>记录范围<select value={range} onChange={event => setRange(event.target.value)}>
        <option value="7">近 7 天</option><option value="30">近 30 天</option><option value="custom">自选日期</option>
      </select></label>
      {range === "custom" && <>
        <label>开始日期<input type="date" value={start} required onChange={event => setStart(event.target.value)}/></label>
        <label>结束日期<input type="date" value={end} required onChange={event => setEnd(event.target.value)}/></label>
      </>}
      <label className="research-question">本次关注的问题（可选）
        <textarea maxLength={20000} rows={2} value={question} onChange={event => setQuestion(event.target.value)}
          placeholder="例如，怎样支持幼儿在建构区的合作与交流？"/>
      </label>
      <button className="button primary" disabled={busy || working || !!editing}><Sparkles size={16}/>生成班级教研建议</button>
    </form>}
    {error && <p role="alert" className="growth-message error">{error}</p>}
    {task && <div className="research-results">
      <div className="button-row">
        <label>历史教研<select disabled={!!editing} value={task.id} onChange={event => setActive(event.target.value)}>
          {history.tasks.map(item => <option key={item.id} value={item.id}>
            {item.created_at.slice(0, 10)} · {states[item.status] || item.status} · {item.instruction.slice(0, 30)}
          </option>)}
        </select></label>
        {offset > 0 && <button className="button" disabled={!!editing} onClick={() => setOffset(value => value - 20)}>较新记录</button>}
        {history.has_more && <button className="button" disabled={!!editing} onClick={() => setOffset(value => value + 20)}>更早记录</button>}
      </div>
      <p role="status">{result?.start_day && result.start_day + " 至 "}{result?.day} · {states[task.status] || task.status}</p>
      {task.error && <p role="alert">{task.error}</p>}
      {canEdit && ["failed", "waiting"].includes(task.status) && <button className="button" disabled={busy}
        onClick={() => void run(() => post<Task>(base + "/" + task.id + "/retry", { version: task.version }))}>重试本次整理</button>}
      {result?.summary && <>
        <h3>班级发现</h3>
        {editing ? <textarea aria-label="班级发现" value={editing.summary} maxLength={6000}
          onChange={event => setEditing({ ...editing, summary: event.target.value })}/> : <p>{result.summary}</p>}
        {suggestions.length > 0 && <h3>教育教学支持策略</h3>}
        {suggestions.map((item, index) => <article key={index} className="research-strategy">
          {editing ? <>
            <label>建议标题<input value={item.title} maxLength={200} onChange={event => update(index, "title", event.target.value)}/></label>
            <label>具体安排<textarea value={item.action} maxLength={4000} onChange={event => update(index, "action", event.target.value)}/></label>
            <label>下一步观察<textarea value={item.question} maxLength={2000} onChange={event => update(index, "question", event.target.value)}/></label>
          </> : <><h4>{item.title}</h4><p>{item.action}</p><p><strong>下一步观察</strong> {item.question}</p></>}
          <details><summary>对应记录</summary>
            {item.evidence_ids.map(id => {
              const source = result.source_meta?.[id] || { record_id: id, kind: "observation" as const,
                title: result.source_titles?.[id] || "打开观察记录", day: "" };
              return <button key={id} className="text-button" onClick={() => onSource(source)}>
                {source.title} · {label[source.kind]} {source.day}
              </button>;
            })}
          </details>
        </article>)}
        {counts && <p className="muted">{(Object.keys(label) as (keyof typeof label)[]).map(kind =>
          counts[kind] ? label[kind] + " " + counts[kind] + " 条" : "缺少" + label[kind]).join(" · ")} · 覆盖 {result.metrics?.covered_children} 名幼儿</p>}
        <TeacherGuidanceDetails entries={result.guidance_references}/>
        <LearningMethodsDetails references={result.method_references}/>
        {canReview && <div className="button-row">
          {editing ? <>
            <button className="button" disabled={busy} onClick={() => void run(() => patch<Task>(base + "/" + task.id + "/draft", editing))}>保存修改</button>
            <button className="button" disabled={busy} onClick={() => setEditing(null)}>取消修改</button>
          </> : <>
            <button className="button" disabled={busy} onClick={() => setEditing({
              version: task.version, summary: result.summary!, suggestions: structuredClone(suggestions),
            })}>编辑教研建议</button>
            {task.status === "review" && <button className="button primary" disabled={busy || !!counts && !Object.values(counts).some(Boolean)}
              onClick={() => void run(() => post<Task>(base + "/" + task.id + "/approve", { version: task.version }))}>确认采用</button>}
          </>}
        </div>}
      </>}
    </div>}
  </section>;
}
