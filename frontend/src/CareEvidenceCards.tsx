import { useEffect, useState } from "react";
import { api, post } from "./api";
import type { BookFigure, CareSchema, StarDraft } from "./CareIntelligenceViews";

export type KnowledgeSource = {
  id: string; title: string; section: string; url: string; excerpt: string;
};
type IndexedKnowledge = { indexed_at: string | null; documents: { id: string; title: string; url: string; version: string }[] };
type Card = {
  child_id: string;
  name: string;
  record: {
    day: string; scene: string; question: string; signals: string; response: string; reaction: string;
    followup: string; domains: string[]; star: StarDraft; observed_count?: number | null;
    observed_seconds?: number | null; knowledge_sources?: KnowledgeSource[];
    schemas?: CareSchema[]; book_figures?: BookFigure[];
    evidence: { id: string; second: number; kind: string }[];
  } | null;
};

export function CareKnowledgeSources({ sources = [], title }: { sources?: KnowledgeSource[]; title: string }) {
  if (!sources.length) return null;
  return <details className="care-knowledge-sources">
    <summary>{title} · {sources.length} 条</summary>
    <ul>{sources.map(source => <li key={source.id}>
      <a href={source.url} target="_blank" rel="noreferrer">{source.title}</a>
      {source.section && source.section !== source.title && <small>{source.section}</small>}
      <p>{source.excerpt}</p>
    </li>)}</ul>
  </details>;
}

export function CareKnowledgeStatus({ classId, admin }: { classId: string; admin: boolean }) {
  const [value, setValue] = useState<IndexedKnowledge>();
  const [unavailable, setUnavailable] = useState(false);
  const [updating, setUpdating] = useState(false);
  const [message, setMessage] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    setValue(undefined);
    setUnavailable(false);
    void api<IndexedKnowledge>("/care/knowledge?class_id=" + encodeURIComponent(classId), { signal: controller.signal })
      .then(setValue)
      .catch(() => { if (!controller.signal.aborted) setUnavailable(true); });
    return () => controller.abort();
  }, [classId]);
  if (unavailable) return <p className="muted">暂时无法读取知识索引状态。</p>;
  if (!value) return null;
  return <details className="care-knowledge-sources">
    <summary>氧气教室知识索引 · {value.documents.length ? value.documents.length + " 篇可检索" : "待导入"}</summary>
    {value.indexed_at && <p>索引时间 {new Date(value.indexed_at).toLocaleString("zh-CN", { timeZone: "Asia/Shanghai" })}</p>}
    {admin && value.documents.length > 0 && <button className="button" type="button" disabled={updating}
      onClick={() => {
        setUpdating(true); setMessage("");
        void post<IndexedKnowledge>("/care/knowledge/refresh?class_id=" + encodeURIComponent(classId), {})
          .then(next => { setValue(next); setMessage("已按钉钉正文更新索引。"); })
          .catch(issue => setMessage(issue.message)).finally(() => setUpdating(false));
      }}>{updating ? "正在读回钉钉正文…" : "从钉钉更新索引"}</button>}
    {message && <p role="status">{message}</p>}
    <ul>{value.documents.map(doc => <li key={doc.id}>
      <a href={doc.url} target="_blank" rel="noreferrer">{doc.title}</a>
      <small>索引版本 {doc.version.slice(0, 8)}</small>
    </li>)}</ul>
  </details>;
}

function pairs(card?: Card) {
  const row = card?.record;
  if (!row) return [];
  const measurements = [
    row.observed_count != null ? `${row.observed_count} 次` : "",
    row.observed_seconds != null ? `${row.observed_seconds} 秒` : "",
  ].filter(Boolean);
  const times = row.evidence.filter(item => item.kind === "video").map(item => `${item.second} 秒`);
  const schemaRef = row.schemas?.length
    ? row.schemas.map(sc => sc.name).join(" / ")
    : "";
  const primaryFigure = row.book_figures?.[0]
    ? `${row.book_figures[0].code} ${row.book_figures[0].title}`
    : "";
  return [
    { label: "现场观察", reference: schemaRef || row.domains.join("、") || "现场线索", text: row.signals || row.question,
      value: measurements.join(" · ") || "待观察", note: times.length ? "素材时间点 " + times.join("、") : "" },
    { label: "教师回应", reference: primaryFigure || "回应方式", text: row.response, value: row.response ? "已记录" : "待观察", note: "" },
    { label: "幼儿反应", reference: row.domains.join("、") || "下次观察", text: row.reaction, value: row.reaction ? "已记录" : "待观察", note: row.followup },
  ];
}

export function CareEvidenceCards({ classId }: { classId: string }) {
  const [cards, setCards] = useState<Card[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [position, setPosition] = useState({ child: 0, item: 0 });
  const [mode, setMode] = useState<"single" | "group">("single");
  const [playing, setPlaying] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    setCards([]); setSelected([]); setPosition({ child: 0, item: 0 }); setPlaying(false); setError("");
    void api<{ cards: Card[] }>("/care/cards?class_id=" + encodeURIComponent(classId), { signal: controller.signal })
      .then(value => { if (!controller.signal.aborted) setCards(value.cards); })
      .catch(issue => { if (!controller.signal.aborted) setError(issue.message); });
    return () => controller.abort();
  }, [classId]);

  const card = cards[position.child];
  const facts = pairs(card);
  const group = cards.map((candidate, index) => candidate.record && selected.includes(candidate.child_id) ? index : -1)
    .filter(index => index >= 0);
  useEffect(() => {
    if (!playing || !cards.length) return;
    const timer = window.setInterval(() => {
      setPosition(current => {
        const total = pairs(cards[current.child]).length;
        if (current.item + 1 < total) return { ...current, item: current.item + 1 };
        if (mode === "single") return { ...current, item: 0 };
        return { child: group[(group.indexOf(current.child) + 1) % group.length] ?? current.child, item: 0 };
      });
    }, 4500);
    return () => window.clearInterval(timer);
  }, [playing, mode, cards, selected]);

  function move(direction: number) {
    const roster = mode === "group" && group.length ? group : cards.map((_, index) => index);
    const current = roster.indexOf(position.child);
    setPosition({ child: roster[(current < 0 ? 0 : current + direction + roster.length) % roster.length], item: 0 });
  }

  if (error) return <p role="alert">{error}</p>;
  if (!card) return <p role="status">暂无可展示的幼儿循证卡。</p>;
  const active = facts[position.item];
  return <section className="care-circled-card" aria-label="幼儿循证卡">
    <h2>{card.name} · 循证卡</h2>
    <div className="care-circled-controls">
      <label>幼儿<select value={position.child} onChange={event => {
        setPlaying(false); setPosition({ child: Number(event.target.value), item: 0 });
      }}>{cards.map((item, index) => <option key={item.child_id} value={index}>{item.name}</option>)}</select></label>
      <label>播放范围<select value={mode} onChange={event => {
        setPlaying(false); setMode(event.target.value === "group" ? "group" : "single");
      }}><option value="single">单人循环</option><option value="group">全班循环</option></select></label>
      <button className="button" type="button" onClick={() => move(-1)}>上一张</button>
      <button className="button" type="button" onClick={() => move(1)}>下一张</button>
      <button className="button primary" type="button" disabled={mode === "group" ? !group.length : !card.record}
        onClick={() => {
          if (!playing && mode === "group" && !group.includes(position.child)) {
            setPosition({ child: group[0], item: 0 });
          }
          setPlaying(!playing);
        }}>{playing ? "暂停播放" : "开始播放"}</button>
    </div>
    {mode === "group" && <fieldset className="care-circled-controls"><legend>加入轮播</legend>
      {cards.map(item => <label key={item.child_id}><input type="checkbox" disabled={!item.record}
        checked={selected.includes(item.child_id)} onChange={event => {
          setPlaying(false);
          setSelected(current => event.target.checked ? [...current, item.child_id] : current.filter(id => id !== item.child_id));
        }} />{item.name}</label>)}
    </fieldset>}
    {!card.record ? <p>待补录照护观察。</p> : <div className="care-circled-columns">
      <article aria-label="学习故事">
        <h3>学习故事</h3><p>{card.record.day} · {card.record.scene}</p>
        {facts.map((fact, index) => <p key={fact.label} className={index === position.item ? "care-evidence-active" : ""}>
          <strong>{fact.label}</strong> {fact.text || "待观察"}
        </p>)}
        <dl>{(["s", "t", "a", "r"] as const).map((key, index) => <div key={key}>
          <dt>{["S 情境", "T 线索", "A 回应", "R 反应"][index]}</dt><dd>{card.record?.star[key] || "待补录"}</dd>
        </div>)}</dl>
      </article>
      <div aria-label="圆形证据图">
        <h3>发展循证</h3>
        <div className="care-evidence-circle">
          <div className="care-evidence-pair"><span>现场事实</span><span>发展参照</span></div>
          {facts.map((fact, index) => <button key={fact.label} type="button" className="care-evidence-pair"
            aria-pressed={index === position.item} onClick={() => setPosition(current => ({ ...current, item: index }))}>
            <span><strong>{fact.value}</strong><br />{fact.label}</span><span>{fact.reference}</span>
          </button>)}
        </div>
        {active?.note && <p aria-live="polite">{active.note}</p>}
        {(!!card.record.schemas?.length || !!card.record.book_figures?.length) && (
          <div className="care-card-anchors">
            {!!card.record.schemas?.length && (
              <div className="care-card-anchor-group">
                <small>书中行为图式（Schemas）</small>
                {card.record.schemas.map(sc => (
                  <p key={sc.id}>
                    <span className="care-schema-pill">{sc.name} · {sc.english}</span>{" "}
                    <span>{sc.book_chapter}</span>
                  </p>
                ))}
              </div>
            )}
            {!!card.record.book_figures?.length && (
              <div className="care-card-anchor-group">
                <small>《0—3岁婴幼儿发展与回应式课程设计》对应图示</small>
                {card.record.book_figures.map(fg => (
                  <p key={fg.id}>
                    <span className="care-figure-pill">{fg.code}</span>{" "}
                    <strong>{fg.title}</strong>（{fg.chapter}）
                  </p>
                ))}
              </div>
            )}
          </div>
        )}
        <CareKnowledgeSources sources={card.record.knowledge_sources} title="已引用出处" />
      </div>
    </div>}
  </section>;
}
