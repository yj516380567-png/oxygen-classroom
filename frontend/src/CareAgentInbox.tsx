import { useEffect, useState } from "react";
import { api, post } from "./api";

type TicketDetails = { child_id: string; scene: string; question: string; age: string };
type Inbox = { url: string | null; admin: boolean; items: { id: string; scene: string; question: string; day: string }[] };

export function CareAgentInbox({ classId, details, onConfirm }: { classId: string; details: TicketDetails; onConfirm: () => void }) {
  const [inbox, setInbox] = useState<Inbox>();
  const [contents, setContents] = useState("");
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const query = "?class_id=" + encodeURIComponent(classId);
  const path = "/care/agent-submissions";

  useEffect(() => {
    const controller = new AbortController();
    setInbox(undefined); setContents(""); setStatus("");
    void api<Inbox>(path + query, { signal: controller.signal })
      .then(value => { if (!controller.signal.aborted) setInbox(value); })
      .catch(() => {});
    return () => controller.abort();
  }, [query]);

  async function run(operation: () => Promise<void>) {
    setBusy(true); setStatus("");
    try { await operation(); }
    catch (issue) { setStatus((issue as Error).message); }
    finally { setBusy(false); }
  }

  if (!inbox?.url) return null;
  return <details className="care-knowledge-sources">
    <summary>钉钉 Agent 照护收件</summary>
    <p><a href={inbox.url} target="_blank" rel="noreferrer">打开照护提交与回执</a></p>
    <div className="button-row">
      <button className="button" type="button" disabled={busy || !details.child_id || details.question.trim().length < 3}
        onClick={() => void run(async () => {
          const day = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Shanghai" }).format(new Date());
          const ticket = await post(path + "/ticket", { class_id: classId, ...details, day });
          setContents(JSON.stringify(ticket, null, 2));
          setStatus("将凭证交给当前授权的本地 Agent，由它写入收件表。");
        })}>为当前速记生成提交凭证</button>
      {inbox.admin && <button className="button" type="button" disabled={busy}
        onClick={() => void run(async () => {
          const result = await post<{ receipt: string }>(path + "/pull" + query, {});
          setInbox(await api<Inbox>(path + query));
          setStatus(result.receipt === "verified" ? "钉钉收件及回执已核对。" : "收件已读取，钉钉回执待核对。");
        })}>接收钉钉提交</button>}
    </div>
    {contents && <textarea aria-label="Agent 提交凭证" readOnly value={contents} rows={6} />}
    {status && <p role="status">{status}</p>}
    <ul>{inbox.items.map(item => <li key={item.id}>
      <span>{item.day} · {item.scene} · {item.question}</span>
      <button className="button" type="button" disabled={busy} onClick={() => void run(async () => {
        await post(path + "/" + encodeURIComponent(item.id) + "/confirm" + query, {});
        setInbox(await api<Inbox>(path + query));
        setStatus("已确认并归入照护记录。");
        onConfirm();
      })}>确认归档</button>
    </li>)}</ul>
  </details>;
}
