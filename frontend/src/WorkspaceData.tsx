import { useEffect, useState } from "react";
import { api, Child, post } from "./api";

type IdentityState = {
  configured: boolean; enabled: boolean; admin: boolean;
  entries: Record<string, {aliases: string[]; enrolled:boolean}>;
};
type SyncState = {
  configured:boolean; enabled:boolean; admin:boolean; counts:Record<string,number>;
  setup:string; unscheduled:{id:string;title:string}[];
  class_data_bound?:boolean; private_data_bound?:boolean; personal_available?:boolean;
  entries:{kind:string;id:string;status:string;error:string;allow_retry?:boolean;personal?:boolean}[];
};
const syncKinds:Record<string,string> = {
  observation:"观察档案", action:"支持回访", child:"幼儿名册", discussion:"教研讨论",
  discussion_turn:"教研发言", chat:"伙伴对话", chat_message:"对话消息",
};
export const tableSyncLabels:Record<string,string> = {
  pending:"待同步",sending:"同步中",synced:"已同步",check:"正在核实",unknown:"待核实",failed:"连接或配置失败",
  demo:"体验班仅本机归档",unbound:"班级未绑定钉钉表格",paused:"钉钉表格同步已暂停",
  invalid:"钉钉表格字段配置有误",not_queued:"待管理员补同步",
};

export function WorkspaceData({classId, children, notice}: {
  classId:string; children:Child[]; notice:(message:string,error?:boolean)=>void;
}) {
  const [tab,setTab]=useState<"identities"|"table-sync">("identities");
  const [identity,setIdentity]=useState<IdentityState|null>(null);
  const [sync,setSync]=useState<SyncState|null>(null);
  const [childId,setChildId]=useState("");
  const [alias,setAlias]=useState("");
  const [reference,setReference]=useState("");
  const [photos,setPhotos]=useState<File[]>([]);
  const [revoke,setRevoke]=useState(false);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const roster=children.filter(child=>child.consent&&!child.withdrawn);
  const target=roster.find(child=>child.id===childId);
  const enrolled=!!identity?.entries[childId]?.enrolled;
  const query=`?class_id=${encodeURIComponent(classId)}`;

  async function load() {
    setError("");
    try {
      if(tab==="identities") setIdentity(await api<IdentityState>(`/identities${query}`));
      else setSync(await api<SyncState>(`/table-sync${query}`));
    } catch(reason) {setError((reason as Error).message);}
  }
  useEffect(()=>{void load();},[tab,classId]);
  useEffect(()=>{
    setAlias(identity?.entries[childId]?.aliases.join("、") || "");
    setPhotos([]);setReference("");setRevoke(false);
  },[childId,identity]);

  async function action(run:()=>Promise<unknown>,message:string) {
    setBusy(true);
    try {await run();notice(message);await load();}
    catch(reason) {notice((reason as Error).message,true);}
    finally {setBusy(false);}
  }

  function enroll() {
    const body=new FormData();
    body.append("consent_reference",reference.trim());
    photos.forEach(photo=>body.append("photos",photo));
    return api(`/identities/${childId}/enrollment`,{method:"POST",body});
  }

  function syncDataset(personal:boolean, bound:boolean) {
    const scope = personal?"private-data":"class-data";
    return action(
      ()=>post(`/table-sync/${scope}/${bound?"queue":"setup"}${query}`,{}),
      bound?"已检查历史记录并补入同步队列":"已核对表格权限，历史记录已加入同步队列",
    );
  }

  function mayRetry(entry:SyncState["entries"][number]) {
    if (!sync) return false;
    if (entry.personal) return !!sync.private_data_bound;
    if (!sync.admin) return false;
    return ["observation","action"].includes(entry.kind)?sync.enabled:!!sync.class_data_bound;
  }

  return <>
    <nav className="workspace-tool-tabs" aria-label="数据管理">
      <button type="button" aria-pressed={tab==="identities"} onClick={()=>setTab("identities")}>幼儿归类</button>
      <button type="button" aria-pressed={tab==="table-sync"} onClick={()=>setTab("table-sync")}>钉钉同步</button>
      <button type="button" className="text-button" onClick={load}>刷新状态</button>
    </nav>
    {error && <p role="alert">{error}</p>}
    {tab==="identities" && identity && <>
      <p>文字按班内姓名、别名提示观察对象。照片和视频的人脸匹配{identity.enabled?"已启用":"待启用"}。</p>
      <p>人脸建档需要单独的监护人同意，模板由园方本地加密保存。</p>
      <label>幼儿<select value={childId} disabled={busy} onChange={event=>setChildId(event.target.value)}>
        <option value="">请选择</option>
        {roster.map(child=><option key={child.id} value={child.id}>{child.name} · {identity.entries[child.id]?.enrolled?"已建档":"未建档"}</option>)}
      </select></label>
      {target && identity.admin && <div className="identity-editor">
        <label>文字别名（用顿号分隔）<input value={alias} onChange={event=>setAlias(event.target.value)}/></label>
        <button className="button" disabled={busy} onClick={()=>action(()=>api(`/identities/${childId}/aliases`,{
          method:"PUT",body:JSON.stringify({aliases:alias.split(/[、，,]/).map(value=>value.trim()).filter(Boolean)}),
        }),"已保存文字别名")}>保存别名</button>
        {identity.configured && <>
          <label>监护人专项同意记录编号（可选，留空自动使用班内授权）<input value={reference} placeholder="例：2026-班内已签同意书" onChange={event=>setReference(event.target.value)}/></label>
          <label>1–5 张同一幼儿的清晰正面单人照片<input key={childId} type="file" accept="image/*" multiple
            onChange={event=>setPhotos(Array.from(event.target.files || []).slice(0,5))}/></label>
          <button className="button primary" disabled={busy||photos.length<1||photos.length>5}
            onClick={()=>action(enroll,"已保存加密的人脸模板")}>{enrolled?"补充 / 更新人脸建档":"完成人脸建档"}</button>
        </>}
        {enrolled && <>
          {!revoke ? <button className="button danger" disabled={busy} onClick={()=>setRevoke(true)}>撤回人脸建档</button> :
          <div className="record-delete-box"><p>撤回 {target.name} 的人脸模板和自动匹配建议。</p>
            <button className="button danger" disabled={busy} onClick={()=>action(()=>api(`/identities/${childId}/enrollment`,{method:"DELETE"}),"人脸建档已撤回")}>确认撤回</button>
            <button className="button" disabled={busy} onClick={()=>setRevoke(false)}>取消</button>
          </div>}
        </>}
      </div>}
    </>}
    {tab==="table-sync" && sync && <>
      <p>{sync.enabled?"已启用园方钉钉多维表同步":tableSyncLabels[sync.setup]}</p>
      {sync.setup==="demo"?<p>正式班级绑定表格后，可同步已审核的学习故事和支持回访。</p>:
        <p>同步已审核的学习故事、罗盘线索、支持行动和回访。</p>}
      {sync.setup!=="demo" && sync.class_data_bound!==undefined && <div className="workspace-reference-list">
        <div className="button-row">
          <span>班级资料 · {sync.class_data_bound?"已绑定":"待绑定"}</span>
          {sync.admin && <button type="button" className="button" disabled={busy}
            onClick={()=>void syncDataset(false, !!sync.class_data_bound)}>
            {sync.class_data_bound?"补同步班级资料":"创建或关联班级表格"}
          </button>}
        </div>
        <div className="button-row">
          <span>个人对话 · {sync.private_data_bound?"已绑定本人私有表":"待绑定"}</span>
          {sync.personal_available && <button type="button" className="button" disabled={busy}
            onClick={()=>void syncDataset(true, !!sync.private_data_bound)}>
            {sync.private_data_bound?"补同步个人对话":"创建个人私有表"}
          </button>}
        </div>
      </div>}
      <div className="button-row">{Object.entries(sync.counts).map(([key,count])=><span className="tag" key={key}>{tableSyncLabels[key] || "待核对"} {count}</span>)}</div>
      {!!sync.unscheduled.length&&<section className="workspace-reference-list">
        <h3>已归档但未同步</h3>
        {sync.unscheduled.map(item=><div className="button-row" key={item.id}>
          <span>{item.title}</span>
          <button className="button" disabled={busy}
            onClick={()=>action(()=>post(`/table-sync/observation/${item.id}/check`,{}),"已加入钉钉同步队列")}>
            补同步
          </button>
        </div>)}
      </section>}
      <div className="workspace-reference-list">{sync.entries.map(entry=><details key={`${entry.kind}:${entry.id}`}>
        <summary>{entry.personal?"个人 · ":""}{syncKinds[entry.kind] || "同步记录"} · {tableSyncLabels[entry.status] || "待核对"}</summary>
        <p>记录编号 {entry.id}</p>{entry.error&&<p role="status">{entry.error}</p>}
        {mayRetry(entry)&&["unknown","failed"].includes(entry.status)&&<button className="button" disabled={busy}
          onClick={()=>action(()=>post(`/table-sync/${entry.kind}/${entry.id}/check`,{}),"已提交同步处理")}>
          {entry.status==="unknown"?"重新回读":"重新同步"}</button>}
        {mayRetry(entry)&&entry.status==="unknown"&&entry.allow_retry&&<button className="button" disabled={busy}
          onClick={()=>action(()=>post(`/table-sync/${entry.kind}/${entry.id}/check?retry=true`,{}),"已提交核对后的同步")}>按回读结果再同步</button>}
      </details>)}</div>
    </>}
  </>;
}
