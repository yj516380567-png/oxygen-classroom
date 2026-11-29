import { useEffect, useState } from "react";
import { Archive, ArrowUpRight, BookOpen, Check, ImageIcon, RefreshCw, Sparkles } from "lucide-react";
import { api, post, submissionView, type Child } from "./api";
import { Dialog } from "./visuals";
import "./growth.css";

type HandbookMedia = {id:string;url:string;kind?:"image"|"video";poster?:string;safe_url?:string};
export type GrowthSource = {id:string;record_id:string;day:string;title:string;text:string;kind:string;
  has_video?:boolean;activity?:string;photos:HandbookMedia[];media?:HandbookMedia[];waiting?:boolean};
const kindLabels: Record<string,string> = {
  observation: "观察记录",
  care: "回应照护",
  daily: "一日生活",
  month: "月度手册",
  upload: "手工上传",
};
const mediaEnabledTermSections = new Set(["work", "story", "trail", "change", "projects", "outdoors", "family"]);
type Period = {id:string;start:string;end:string;theme:string;theme_intro?:string;version:number;type:"month"|"term";sections:Record<string,string>};
type Moment = {source_id:string;caption:string;photo_id:string;media_id?:string};
type Domain = {text:string;source_ids:string[]};
type Content = {title:string;text:string;manual:string;source_ids:string[];moments:Moment[];domains:Record<string,Domain>};
type Section = {version:number;state:"empty"|"draft"|"confirmed";content:Content;auto_synced?:boolean};
type Rubric = {version:number;indicators:Record<string,string[]>};
type Data = {period:Period;total:number;progress:Record<string,number>;rubric:Rubric;
  sections?:Record<string,Section>;evidence?:GrowthSource[]};
const dateLocal=()=>new Intl.DateTimeFormat("sv-SE",{timeZone:"Asia/Shanghai"}).format(new Date());
const termLocal=()=>{const [year,month]=dateLocal().split("-").map(Number);return (month<=2?year-1:year)+(month>=9||month<=2?"-fall":"-spring");};
const domains=["健康","科学","语言","艺术","社会"];
const statuses={empty:"等补资料",draft:"待确认",confirmed:"已确认"};
const mediaFor=(source?:GrowthSource)=>(source?.media||source?.photos||[])
  .filter(item=>!submissionView||!!item.safe_url);
const mediaFields=(item:HandbookMedia)=>({media_id:item.id,photo_id:item.kind==="video"?"":item.id});
function MediaPreview({asset}:{asset:HandbookMedia}) {
  return asset.kind==="video"?<video controls playsInline preload="metadata" src={asset.url} poster={asset.poster}
    aria-label="成长记录视频"/>:<img src={submissionView?asset.safe_url:asset.url} alt="成长记录照片" loading="lazy"/>;
}
const put=<T,>(path:string,body:unknown)=>api<T>(path,{method:"PUT",body:JSON.stringify(body)});

export function GrowthHandbook({classId,children,initialChild,initialPeriod,canEdit,admin,onSource,onViewIn3D}: {
  classId:string;children:Child[];initialChild?:string;initialPeriod?:string;canEdit:boolean;admin:boolean;
  onSource:(record:GrowthSource,childId?:string)=>void;
  onViewIn3D?:(target:"felt"|"archive")=>void;
}) {
  const eligible=children.filter(child=>child.consent&&!child.withdrawn);
  const [period,setPeriod]=useState(initialPeriod||dateLocal().slice(0,7));
  const [child,setChild]=useState(initialChild||"");
  const [data,setData]=useState<Data|null>(null);
  const [section,setSection]=useState("");
  const [draft,setDraft]=useState<Content|null>(null);
  const [dirty,setDirty]=useState(false);
  const [busy,setBusy]=useState("");
  const [notice,setNotice]=useState("");
  const [error,setError]=useState("");
  const [sourceOpen,setSourceOpen]=useState(false);
  const [settings,setSettings]=useState(false);
  const [periodForm,setPeriodForm]=useState<Period|null>(null);
  const [rubricForm,setRubricForm]=useState<Rubric|null>(null);
  const isTerm=period.includes("spring")||period.includes("fall");
  const cls="?class_id="+encodeURIComponent(classId);
  const idQuery=cls+"&period="+encodeURIComponent(period);
  const sectionRow=data?.sections?.[section];
  const available=data?.evidence||[];

  useEffect(()=>{
    if (!child&&eligible.length)setChild(eligible[0].id);
  },[classId,eligible.length,child]);
  useEffect(()=>{
    const controller=new AbortController();
    setData(null);setDraft(null);setError("");setNotice("");setDirty(false);
    api<Data>("/growth"+idQuery+(child?"&child_id="+encodeURIComponent(child):""),{signal:controller.signal})
      .then(value=>{if(controller.signal.aborted)return;setData(value);
        setSection(previous=>previous in value.period.sections?previous:Object.keys(value.period.sections)[0]);})
      .catch(issue=>{if(!controller.signal.aborted)setError(issue.message);});
    return ()=>controller.abort();
  },[idQuery,child]);
  useEffect(()=>{
    setDraft(sectionRow?structuredClone(sectionRow.content):null);
    setDirty(false);setSourceOpen(false);
  },[section,sectionRow]);
  useEffect(()=>{
    if(!dirty)return;
    const protect=(event:BeforeUnloadEvent)=>{event.preventDefault();event.returnValue="";};
    window.addEventListener("beforeunload",protect);
    return ()=>window.removeEventListener("beforeunload",protect);
  },[dirty]);

  function change(update:Partial<Content>) {
    setDraft(value=>value?{...value,...update}:value);
    setDirty(true);
  }
  const canSwitch=!busy&&!dirty;
  async function generate() {
    if(!draft||!sectionRow||busy)return;
    setBusy("generate");setError("");setNotice("");
    try {
      const result=await post<{content:Content;mode:string}>(
        "/growth/"+child+"/"+period+"/"+section+"/generate"+cls,{version:sectionRow.version,manual:draft.manual,moments:draft.moments});
      setDraft(result.content);setDirty(true);
      setNotice(result.mode==="ai"?"智能草稿已生成，核对后可保存或确认。":
        result.mode==="insufficient"?"当前资料不足，可先补观察或手工记录。":"已提取可用的原始材料，请核对并补写。");
    }catch(issue){setError((issue as Error).message);}
    finally{setBusy("");}
  }
  async function save(confirm:boolean) {
    if(!draft||!sectionRow||!data||busy)return;
    setBusy("save");setError("");setNotice("");
    try {
      const result=await put<Section>("/growth/"+child+"/"+period+"/"+section+cls,{
        version:sectionRow.version,content:draft,confirm});
      const count=data.progress[section]+Number(result.state==="confirmed")-Number(sectionRow.state==="confirmed");
      setData(current=>current&&({...current,progress:{...current.progress,[section]:count},sections:{...current.sections,[section]:result}}));
      setNotice(confirm?"已确认，班级完成进度已更新。":"草稿已保存。");
    }catch(issue){setError((issue as Error).message);}
    finally{setBusy("");}
  }
  async function syncMonthFromObservations() {
    if (busy || isTerm) return;
    setBusy("sync"); setError(""); setNotice("");
    try {
      const res = await post<{ok:boolean;synced_children:number;synced_moments:number}>("/growth/sync-month" + idQuery, {});
      const refreshed = await api<Data>("/growth" + idQuery + (child ? "&child_id=" + encodeURIComponent(child) : ""));
      setData(refreshed);
      setNotice(
        res.synced_children > 0
          ? `已将全班 ${res.synced_children} 位幼儿本月最新观察与照片同步进成长册（新增 ${res.synced_moments} 个成长瞬间）。`
          : "本月所有已确认观察记录与照片均已同步至成长册。"
      );
    } catch (issue) {
      setError((issue as Error).message);
    } finally {
      setBusy("");
    }
  }
  async function autoMapHandbook(scope: "child" | "class", useAi: boolean) {
    if (busy) return;
    if (scope === "child" && !child) {
      setError("请先选择幼儿");
      return;
    }
    setBusy(scope === "child" ? "automap-child" : "automap-class");
    setError("");
    setNotice("");
    try {
      const res = await post<{
        ok: boolean;
        mode: string;
        mapped_children: number;
        mapped_sections: number;
        mapped_media: number;
        skipped_confirmed: number;
      }>("/growth/auto-map" + idQuery, {
        scope,
        child_id: scope === "child" ? child : null,
        use_ai: useAi,
        overwrite_drafts: true,
      });
      const refreshed = await api<Data>("/growth" + idQuery + (child ? "&child_id=" + encodeURIComponent(child) : ""));
      setData(refreshed);
      setDirty(false);
      const modeLabel = res.mode === "ai" ? "智能提取" : "自动规则映射";
      if (scope === "child") {
        setNotice(
          res.mapped_sections > 0
            ? `${modeLabel}已完成：自动将本学期观察记录、视频分析与照护实录映射进 ${res.mapped_sections} 个板块（关联 ${res.mapped_media} 份照片/视频），已确认板块自动保留。`
            : "当前幼儿可映射板块均已确认或暂无新增资料。"
        );
      } else {
        setNotice(
          `全班批量映射完成：已为 ${res.mapped_children} 位幼儿自动填充 ${res.mapped_sections} 个学期板块草稿（含 ${res.mapped_media} 份影像，跳过 ${res.skipped_confirmed} 个教师已确认板块）。`
        );
      }
    } catch (issue) {
      setError((issue as Error).message);
    } finally {
      setBusy("");
    }
  }
  async function saveSettings() {
    if(!periodForm||busy)return;
    setBusy("settings");setError("");
    try{
      const saved=await put<Period>("/growth/period"+idQuery,{
        version:periodForm.version,
        start:periodForm.start,
        end:periodForm.end,
        theme:periodForm.theme,
        theme_intro:periodForm.theme_intro||"",
      });
      setData(current=>current&&({...current,period:saved}));
      if(admin&&rubricForm&&JSON.stringify(rubricForm.indicators)!==JSON.stringify(data?.rubric.indicators)){
        const rubric=await put<Rubric>("/growth/rubric"+cls,rubricForm);
        setData(current=>current&&({...current,rubric}));
      }
      const refreshed=await api<Data>("/growth"+idQuery+(child?"&child_id="+encodeURIComponent(child):""));
      setData(refreshed);setSettings(false);setNotice("本月班级主题已保存，全班幼儿共享并已同步至 教室毛毡主题墙。");
    }catch(issue){setError((issue as Error).message);}
    finally{setBusy("");}
  }

  function modifyMoment(index:number,values:Partial<Moment>) {
    if(!draft)return;
    change({moments:draft.moments.map((value,n)=>index===n?{...value,...values}:value)});
  }
  function moveMoment(index:number,offset:number) {
    if(!draft)return;
    const next=[...draft.moments];
    [next[index],next[index+offset]]=[next[index+offset],next[index]];
    change({moments:next});
  }
  function addMoment(value:string,index?:number) {
    const source=available.find(item=>item.id===value);
    const media=mediaFor(source)[0];
    if(!draft||!source||!media)return;
    const next={source_id:value,...mediaFields(media),caption:source.text.slice(0,1200)};
    change({moments:index===undefined?[...draft.moments,next]:draft.moments.map(
      (item,n)=>n===index?{...next,caption:item.caption}:item)});
  }
  async function upload(files:File[]) {
    if(!files.length||!draft||!child||busy)return;
    setBusy("upload");setError("");setNotice("");
    const additions:GrowthSource[]=[];
    const remaining=12-draft.moments.length;
    try {
      for(const file of files.slice(0,remaining)) {
        const body=new FormData();
        body.append("file",file);
        additions.push(await api<GrowthSource>("/growth/"+child+"/"+period+"/media"+cls,{method:"POST",body}));
      }
      setNotice(files.length>remaining?"本栏最多放 12 个成长瞬间。":"素材已上传，填写图注后可保存。");
    }catch(issue){setError((issue as Error).message);}
    finally{
      if(additions.length) {
        const unique=[...new Map(additions.map(item=>[item.id,item])).values()];
        setData(current=>current&&({...current,evidence:[...(current.evidence||[]).filter(
          item=>!unique.some(value=>value.id===item.id)),...unique]}));
        const moments=unique.filter(item=>!draft.moments.some(value=>value.source_id===item.id))
          .map(item=>({source_id:item.id,caption:"",...mediaFields(mediaFor(item)[0])}));
        if(moments.length)change({moments:[...draft.moments,...moments]});
      }
      setBusy("");
    }
  }
  function updateDomain(name:string,values:Partial<Domain>) {
    if(!draft)return;
    const old=draft.domains[name]||{text:"",source_ids:[]};
    change({domains:{...draft.domains,[name]:{...old,...values}}});
  }
  const references=new Set([...(draft?.source_ids||[]),...(draft?.moments||[]).map(item=>item.source_id),
    ...Object.values(draft?.domains||{}).flatMap(item=>item.source_ids)]);

  return <section className="growth-workbench">
    <section className="growth-panel">
      <div className="growth-toolbar">
        <div className="button-row"><button className={"button"+(!isTerm?" primary":"")} disabled={!canSwitch}
          onClick={()=>setPeriod(dateLocal().slice(0,7))}>月度手册</button>
          <button className={"button"+(isTerm?" primary":"")} disabled={!canSwitch} onClick={()=>setPeriod(termLocal())}>学期结束</button></div>
        <div className="growth-selectors">
          <label>幼儿<select value={child} disabled={!canSwitch} onChange={event=>setChild(event.target.value)}>
            <option value="">请选择幼儿</option>{eligible.map(item=><option value={item.id} key={item.id}>{item.name}</option>)}
          </select></label>
          {isTerm?<><label>学年<input type="number" min={2000} max={2098} value={period.slice(0,4)} disabled={!canSwitch}
            onChange={e=>{if(/^20\d\d$/.test(e.target.value))setPeriod(e.target.value+"-"+period.split("-")[1]);}}/></label>
            <label>学期<select value={period.split("-")[1]} disabled={!canSwitch} onChange={e=>setPeriod(period.slice(0,4)+"-"+e.target.value)}>
              <option value="fall">秋季学期</option><option value="spring">春季学期</option>
            </select></label></>:<label>月份<input type="month" value={period} disabled={!canSwitch}
              onChange={e=>{if(e.target.value)setPeriod(e.target.value);}}/></label>}
        </div>
      </div>
      {data && !isTerm && (
        <div className="growth-class-theme-card">
          <div className="growth-class-theme-copy">
            <span className="growth-class-theme-badge">
              全班共享主题 · {data.period.id} · 仅需填写 1 次，全班 {data.total} 位幼儿通用并同步至 3D 毛毡墙
            </span>
            <h3>{data.period.theme || "尚未设定本月班级主题"}</h3>
            {data.period.theme_intro && <p>{data.period.theme_intro}</p>}
          </div>
          <div className="growth-class-theme-actions">
            {canEdit && (
              <button type="button" className="button small primary" disabled={!canSwitch} onClick={()=>{
                setPeriodForm(data.period);setRubricForm(structuredClone(data.rubric));setSettings(true);
              }}>编辑本月主题</button>
            )}
            {canEdit && (
              <button type="button" className="button small" disabled={!!busy} onClick={()=>void syncMonthFromObservations()}>
                <RefreshCw size={13} className={busy==="sync"?"spin":""}/> 同步观察入册
              </button>
            )}
            {onViewIn3D && (
              <button type="button" className="button small" onClick={()=>onViewIn3D("felt")}>
                在 3D 毛毡墙查看 <ArrowUpRight size={13}/>
              </button>
            )}
          </div>
        </div>
      )}
      {data && isTerm && (
        <div className="growth-class-theme-card growth-term-ai-card">
          <div className="growth-class-theme-copy">
            <span className="growth-class-theme-badge">
              AI 学期全域智能映射 · {data.period.start} 至 {data.period.end}
            </span>
            <h3>自动从平时观察记录、视频分析、照护实录与月度手册直通 9 大板块</h3>
            <p>
              无需老师逐栏重复填写或手工挑选：打开即可预览系统自动归类的文字与照片/视频，也可一键调用 AI 为当前幼儿或全班 {data.total} 位幼儿批量生成并写入草稿（绝不覆盖已确认板块）。
              {available.length > 0 ? ` 当前幼儿已汇聚 ${available.length} 条本学期真实素材。` : ""}
            </p>
          </div>
          <div className="growth-class-theme-actions">
            {canEdit && child && (
              <button
                type="button"
                className="button small primary"
                disabled={!!busy}
                onClick={() => void autoMapHandbook("child", true)}
              >
                <Sparkles size={13} className={busy === "automap-child" ? "spin" : ""} />
                {busy === "automap-child" ? "正在匹配全册记录…" : "一键匹配幼儿全册记录"}
              </button>
            )}
            {canEdit && (
              <button
                type="button"
                className="button small"
                disabled={!!busy}
                onClick={() => void autoMapHandbook("class", false)}
              >
                <RefreshCw size={13} className={busy === "automap-class" ? "spin" : ""} />
                {busy === "automap-class" ? "正在批量映射全班…" : `一键映射全班 ${data.total} 人`}
              </button>
            )}
            {canEdit && (
              <button
                type="button"
                className="button small"
                disabled={!canSwitch}
                onClick={() => {
                  setPeriodForm(data.period);
                  setRubricForm(structuredClone(data.rubric));
                  setSettings(true);
                }}
              >
                设置学期日期
              </button>
            )}
          </div>
        </div>
      )}
      {data&&<div className="growth-sections" aria-label="幼儿个人栏目">
        {Object.entries(data.period.sections).map(([id,title])=><button key={id} className={section===id?"active":""}
          disabled={!canSwitch&&section!==id} aria-pressed={section===id} onClick={()=>{setSection(id);setNotice("");}}>
          <span>{title}</span><strong>{data.progress[id]}/{data.total}</strong>
          <small>{data.sections?.[id]?.auto_synced?"已自动同步观察":statuses[data.sections?.[id]?.state||"empty"]}</small>
        </button>)}
      </div>}
    </section>
    {notice&&<p className="growth-message" role="status">{notice}</p>}
    {error&&<p className="growth-message error" role="alert">{error}</p>}
    {!data&&!error&&<p className="growth-panel">正在读取手册。</p>}
    {data&&!child&&<p className="growth-panel">选择本班幼儿后可打开个人手册。</p>}
    {draft&&sectionRow&&data&&<section className="growth-panel growth-editor">
      <header><div><h2>{data.period.sections[section]}</h2><small>{statuses[sectionRow.state]}{dirty?" · 有未保存修改":""}</small></div>
        {canEdit&&<div className="button-row">
          {!isTerm&&section!=="moments"&&<button className="button" disabled={!canSwitch} onClick={()=>setSection("moments")}>
            <ImageIcon size={16}/>添加照片或视频</button>}
          <button type="button" className="button" disabled={!!busy} onClick={()=>void generate()}>
            <Sparkles size={16}/>{busy==="generate"?"正在生成":"生成草稿"}</button>
          {dirty&&<button type="button" className="text-button" disabled={!!busy} onClick={()=>{
            setDraft(structuredClone(sectionRow.content));setDirty(false);setNotice("");
          }}>撤销未保存修改</button>}
        </div>}
      </header>
      <fieldset disabled={!canEdit||!!busy}>
        <label>标题<input value={draft.title} maxLength={160} placeholder={data.period.sections[section]}
          onChange={e=>change({title:e.target.value})}/></label>
        {section!=="moments"&&<label>{section==="theme"?"主题导语":"正文"}<textarea value={draft.text} rows={5} maxLength={4500}
          onChange={e=>change({text:e.target.value})}/></label>}
        {section==="review"&&<div className="growth-domain-grid">
          {domains.map(name=>{
            const values=draft.domains[name]||{text:"",source_ids:[]};
            return <article key={name}><h3>{name}</h3>
              <small>{data.rubric.indicators[name]?.length?data.rubric.indicators[name].join("、"):"具体维度和指标待提供"}</small>
              <textarea aria-label={name+"领域描述"} rows={3} maxLength={1500} placeholder="待补观察"
                value={values.text} onChange={e=>updateDomain(name,{text:e.target.value})}/>
              <label>关联依据<select value="" onChange={e=>{if(e.target.value)updateDomain(name,{source_ids:[...values.source_ids,e.target.value]});}}>
                <option value="">选用一条记录</option>
                {available.filter(item=>!values.source_ids.includes(item.id)&&values.source_ids.length<8).map(item=>
                  <option key={item.id} value={item.id}>{item.day} · {item.title}</option>)}
              </select></label>
              {values.source_ids.map(id=><button key={id} type="button" className="text-button" onClick={()=>
                updateDomain(name,{source_ids:values.source_ids.filter(value=>value!==id)})}>移除依据 {available.find(item=>item.id===id)?.title||"资料已变更"}</button>)}
            </article>;
          })}
        </div>}
        {(section==="moments" || draft.moments.length > 0 || (isTerm && mediaEnabledTermSections.has(section))) && (
          <div className="growth-moments-section">
            {section !== "moments" && (
              <div className="growth-moments-header">
                <strong>本栏关联照片与视频（已从平时观察/视频记录自动映射）</strong>
                <small>可直接增删或调整顺序，无需反复翻找原素材</small>
              </div>
            )}
            <div className="growth-moments">
              {draft.moments.length<12&&canEdit&&<div className="growth-media-tools">
                <label className="growth-upload">{busy==="upload"?"正在上传":"上传照片或视频"}
                  <input type="file" multiple accept="image/jpeg,image/png,image/webp,video/*"
                    onChange={e=>{const files=Array.from(e.target.files||[]);e.target.value="";void upload(files);}}/>
                </label>
                <label>从已有记录选择
                  <select value="" onChange={e=>addMoment(e.target.value)}><option value="">选择照片或视频所在的记录</option>
                    {available.filter(entry=>mediaFor(entry).length&&!draft.moments.some(m=>m.source_id===entry.id)).map(entry=>
                      <option key={entry.id} value={entry.id}>{entry.day&&entry.day+" · "}{entry.title}</option>)}
                  </select>
                </label>
              </div>}
              {draft.moments.map((item,index)=>{
                const source=available.find(value=>value.id===item.source_id);
                const choices=mediaFor(source);
                const asset=choices.find(value=>value.id===(item.media_id||item.photo_id));
                const alternatives=available.filter(entry=>mediaFor(entry).length&&!draft.moments.some(m=>m.source_id===entry.id));
                return <article key={item.source_id}>
                  {asset?<MediaPreview asset={asset}/>:<div className="growth-photo-empty">素材待核对</div>}
                  <div><strong>{source?.title||"原始记录需核对"}</strong><small>{source?.day}{source?.has_video?" · 含视频分析":""}</small></div>
                  <label>文字说明<textarea value={item.caption} maxLength={1200} rows={3}
                    onChange={e=>modifyMoment(index,{caption:e.target.value})}/></label>
                  {choices.length>1&&<label>更换同一记录的素材
                    <select value={item.media_id||item.photo_id} onChange={e=>{
                      const selected=choices.find(value=>value.id===e.target.value);
                      if(selected)modifyMoment(index,mediaFields(selected));
                    }}>
                      {choices.map((p,n)=><option key={p.id} value={p.id}>{p.kind==="video"?"视频":"照片"} {n+1}</option>)}</select></label>}
                  {alternatives.length>0&&<label>更换资料
                    <select value="" onChange={e=>addMoment(e.target.value,index)}><option value="">选择其他记录</option>
                      {alternatives.map(entry=><option key={entry.id} value={entry.id}>{entry.day} {entry.title}</option>)}
                    </select></label>}
                  <div className="button-row">
                    <button className="text-button" disabled={index===0} onClick={()=>moveMoment(index,-1)}>前移</button>
                    <button className="text-button" disabled={index===draft.moments.length-1} onClick={()=>moveMoment(index,1)}>后移</button>
                    <button className="text-button" onClick={()=>change({moments:draft.moments.filter(x=>x!==item)})}>移除</button>
                  </div>
                </article>;
              })}
            </div>
          </div>
        )}
        <label>教师补充材料<textarea value={draft.manual} rows={3} maxLength={3200}
          placeholder={section==="fitness"?"只填写实际测量数据、单位及测量日期。":"可补入本栏目还未进入工作台的事实和来源。"}
          onChange={e=>change({manual:e.target.value})}/></label>
      </fieldset>
      <details open={sourceOpen} onToggle={e=>setSourceOpen(e.currentTarget.open)} className="growth-basis">
        <summary>查看依据 · 已引用 {references.size} 条</summary>
        {available.length===0&&<p>本时段没有可提取的记录。</p>}
        {available.slice(0,70).map(item=><article key={item.id} className="growth-source">
          <div>
            <strong>{item.title}</strong>
            <small>
              <span className="growth-kind-badge">{item.has_video ? "视频分析" : (kindLabels[item.kind] || item.kind)}</span>
              {item.day ? " · " + item.day : ""}
              {references.has(item.id)?" · 已引用":""}
            </small>
            <p>{item.text}</p>
          </div>
          {item.kind!=="upload"&&<button className="text-button" onClick={()=>onSource(item,child)}>打开原记录</button>}
          {canEdit&&section!=="moments"&&<label className="growth-reference"><input type="checkbox"
            checked={draft.source_ids.includes(item.id)} disabled={!!busy} onChange={e=>change({
              source_ids:e.target.checked?[...draft.source_ids,item.id].slice(0,20):draft.source_ids.filter(id=>id!==item.id),
            })}/>引用</label>}
        </article>)}
      </details>
      {canEdit&&<div className="button-row">
        <button className="button" disabled={!!busy} onClick={()=>void save(false)}>保存草稿</button>
        <button className="button primary" disabled={!!busy} onClick={()=>void save(true)}><Check size={16}/>确认本栏完成</button>
      </div>}
    </section>}
    {settings&&periodForm&&<Dialog title={isTerm?"学期日期":"月度主题和评价指标"} onClose={()=>setSettings(false)}>
      <div className="dialog-body growth-settings">
        {isTerm?<div className="growth-domain-grid">
          <label>学期开始<input type="date" value={periodForm.start} onChange={e=>setPeriodForm({...periodForm,start:e.target.value})}/></label>
          <label>学期结束<input type="date" value={periodForm.end} onChange={e=>setPeriodForm({...periodForm,end:e.target.value})}/></label>
        </div>:<>
          <p className="muted">本月主题对全班所有幼儿生效，保存后将同步展示在 实景教室右侧毛毡主题墙顶部。</p>
          <label>本月班级主题<input value={periodForm.theme} placeholder="例：秋日里的好奇微光 · 自然与建构" maxLength={160} onChange={e=>setPeriodForm({...periodForm,theme:e.target.value})}/></label>
          <label>全班主题导语（选填，全班共享）<textarea rows={3} maxLength={2400} placeholder="简述本月班级共同探究的线索与方向，所有幼儿的月度手册自动引用……"
            value={periodForm.theme_intro||""} onChange={e=>setPeriodForm({...periodForm,theme_intro:e.target.value})}/></label>
          {admin&&rubricForm&&<details><summary>五大领域指标</summary><p>拿到园方指标后按领域填写，每行一项。</p>
            {domains.map(name=><label key={name}>{name}<textarea rows={2}
              value={(rubricForm.indicators[name]||[]).join("\n")}
              onChange={e=>setRubricForm({...rubricForm,indicators:{...rubricForm.indicators,[name]:e.target.value.split("\n")}})}
              onBlur={()=>setRubricForm(value=>value&&({...value,indicators:{...value.indicators,
                [name]:value.indicators[name].map(x=>x.trim()).filter(Boolean)}}))}/></label>)}</details>}
        </>}
        {error&&<p role="alert" className="growth-message error">{error}</p>}
      </div>
      <div className="dialog-footer"><button className="button primary" disabled={!!busy} onClick={()=>void saveSettings()}>保存设置</button></div>
    </Dialog>}
  </section>;
}

type ArchiveData = {name:string;events:GrowthSource[];periods:{id:string;type:string;confirmed:number;draft:number}[]};

export function ChildArchive({classId,child,onClose,onSource,onHandbook,onPocketWorld}: {
  classId:string;child:Child;onClose:()=>void;onSource:(source:GrowthSource)=>void;onHandbook:(period?:string)=>void;onPocketWorld?:()=>void;
}) {
  const [data,setData]=useState<ArchiveData|null>(null);
  const [error,setError]=useState("");
  useEffect(()=>{
    if(!child.consent)return;
    const controller=new AbortController();
    api<ArchiveData>("/growth/archive/"+encodeURIComponent(child.id)+"?class_id="+encodeURIComponent(classId),
      {signal:controller.signal}).then(setData).catch(issue=>{if(!controller.signal.aborted)setError(issue.message);});
    return ()=>controller.abort();
  },[classId,child.id,child.consent]);
  return <Dialog title={child.consent?child.name+"的档案盒":"幼儿 "+child.code+" 的档案盒"} onClose={onClose}>
    <div className="dialog-body growth-archive">
      {!child.consent&&<p>当前采集授权尚未生效。</p>}
      {error&&<p className="growth-message error" role="alert">{error}</p>}
      {child.consent&&!data&&!error&&<p>正在读取幼儿档案。</p>}
      {data&&<>
        <div className="button-row">
          {onPocketWorld && child.consent && !child.withdrawn && (
            <button className="button primary" onClick={() => { onClose(); onPocketWorld(); }}>
              <Sparkles size={16} /> 家长绘本成长书
            </button>
          )}
          <button className={onPocketWorld ? "button" : "button primary"} onClick={()=>onHandbook()}><BookOpen size={16}/>月度成长手册</button>
          <button className="button" onClick={()=>onHandbook(termLocal())}><Archive size={16}/>本学期资料</button>
        </div>
        {data.periods.length>0&&<div className="growth-periods">{data.periods.map(period=><button className="button" key={period.id}
          onClick={()=>onHandbook(period.id)}>{period.id.replace("fall","秋季").replace("spring","春季")} · 已确认 {period.confirmed}</button>)}</div>}
        <h3>学习故事与照护记录</h3>
        {!data.events.length&&<p>新记录确认后将显示在这里。</p>}
        {data.events.map(item=><button type="button" className="growth-archive-row" key={item.id} onClick={()=>onSource(item)}>
          {mediaFor(item)[0]?.kind==="image"?<MediaPreview asset={mediaFor(item)[0]}/>:
            item.kind==="observation"?<ImageIcon size={17}/>:<HeartIcon/>}
          <span><strong>{item.title}</strong><small>{item.day} · {item.kind==="care"?(item.waiting?"照护 · 待补幼儿回应":"回应性照护"):"学习故事"}</small></span>
        </button>)}
      </>}
    </div>
  </Dialog>;
}

function HeartIcon(){return <span aria-hidden="true">♡</span>;}
