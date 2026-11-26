import { useEffect, useState } from "react";
import { post } from "./api";
import { Dialog } from "./visuals";

export type BulkEntry = {
  id: string;
  version: number;
  kind: "observation" | "task" | "batch" | "archive-batch" | "daily";
  label: string;
};

export function useBulkRecords({
  classId, entries, day, action, impact, refresh, notice, disabled, inlineConfirm,
}: {
  classId: string; entries: BulkEntry[]; day?: string; action: string; impact: string;
  refresh: () => void | Promise<void>; notice: (message: string, error?: boolean) => void; disabled?: boolean; inlineConfirm?: boolean;
}) {
  const [enabled, setEnabled] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [pending, setPending] = useState<BulkEntry[]>([]);
  const [busy, setBusy] = useState(false);
  const visible = entries.filter(entry => selected.includes(entry.id));
  useEffect(()=>{
    setSelected([]); setPending([]); setEnabled(false);
  }, [classId, day]);

  function checkbox(id: string) {
    const row = entries.find(entry=>entry.id===id);
    if (!enabled) return null;
    return <input type="checkbox" className="bulk-checkbox" aria-label={row ? `批量选择 ${row.label}` : "本条暂不可批量处理"}
      disabled={!row || busy || disabled} checked={selected.includes(id)}
      onChange={event=>setSelected(current=>event.target.checked ? [...current,id] : current.filter(value=>value!==id))}/>;
  }

  async function apply() {
    setBusy(true);
    try {
      const result = await post<{count:number}>("/record-management/remove", {
        class_id:classId, day, entries:pending.map(({id,version,kind})=>({id,version,kind})),
      });
      setPending([]); setSelected([]); setEnabled(false);
      notice(`已处理 ${result.count} 项`);
      await refresh();
    } catch (error) { notice((error as Error).message, true); }
    finally { setBusy(false); }
  }

  const confirmBody = <><p>{impact}</p><p>共 {pending.length} 项，请核对后确认。</p>
    <ul>{pending.map(entry=><li key={entry.id}>{entry.label}{entry.kind==="archive-batch" ? " · 移出看板" : ""}</li>)}</ul></>;
  const confirmButtons = <>
    <button type="button" className="button" disabled={busy} onClick={()=>setPending([])}>取消</button>
    <button type="button" className="button danger" disabled={busy} onClick={apply}>{busy?"正在处理…":"确认"}</button>
  </>;
  const controls = entries.length > 0 && <div className="bulk-controls">
    <button type="button" className={`button ${enabled ? "" : "subtle"}`} disabled={busy || disabled} onClick={()=>{
      setEnabled(!enabled);setSelected([]);
    }}>{enabled ? "退出批量操作" : action}</button>
    {enabled && <>
      <label className="checkbox"><input type="checkbox" disabled={busy || disabled}
        checked={entries.length>0 && visible.length===entries.length}
        onChange={event=>setSelected(event.target.checked ? entries.map(entry=>entry.id) : [])}/>全选当前列表</label>
      <button type="button" className="button danger" disabled={busy || disabled || visible.length<1 || visible.length>100}
        onClick={()=>setPending(visible)}>{action}（{visible.length}）</button>
      {visible.length>100 && <small>每次最多处理 100 项，请减少选中项。</small>}
    </>}
    {pending.length>0 && (inlineConfirm ?
      <section className="record-delete-box" role="alert">{confirmBody}<div className="button-row">{confirmButtons}</div></section> :
      <Dialog title={action} onClose={()=>{if(!busy)setPending([]);}}>
        <div className="dialog-body">{confirmBody}</div>
        <div className="dialog-footer">{confirmButtons}</div>
      </Dialog>)}
  </div>;
  return {checkbox, controls, enabled};
}
