import { useEffect, useState } from "react";
import { Archive, BookOpen, Check, ImageIcon, Sparkles } from "lucide-react";
import { api, post, submissionView, type Child } from "./api";
import { Dialog } from "./visuals";
import "./growth.css";

type HandbookMedia = {id:string;url:string;kind?:"image"|"video";poster?:string;safe_url?:string};
export type GrowthSource = {id:string;record_id:string;day:string;title:string;text:string;kind:string;
  photos:HandbookMedia[];media?:HandbookMedia[];waiting?:boolean};
type Period = {id:string;start:string;end:string;theme:string;version:number;type:"month"|"term";sections:Record<string,string>};
type Moment = {source_id:string;caption:string;photo_id:string;media_id?:string};
type Domain = {text:string;source_ids:string[]};
type Content = {title:string;text:string;manual:string;source_ids:string[];moments:Moment[];domains:Record<string,Domain>};
type Section = {version:number;state:"empty"|"draft"|"confirmed";content:Content};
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

export function GrowthHandbook({classId,children,initialChild,initialPeriod,canEdit,admin,onSource}: {
  classId:string;children:Child[];initialChild?:string;initialPeriod?:string;canEdit:boolean;admin:boolean;
  onSource:(record:GrowthSource,childId?:string)=>void;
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
      setNotice(result.mode==="ai"?"AI 草稿已生成，核对后可保存或确认。":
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
  async function saveSettings() {
    if(!periodForm||busy)return;
    setBusy("settings");setError("");
    try{
      const saved=await put<Period>("/growth/period"+idQuery,periodForm);
      setData(current=>current&&({...current,period:saved}));
      if(admin&&rubricForm&&JSON.stringify(rubricForm.indicators)!==JSON.stringify(data?.rubric.indicators)){
        const rubric=await put<Rubric>("/growth/rubric"+cls,rubricForm);
        setData(current=>current&&({...current,rubric}));
      }
      const refreshed=await api<Data>("/growth"+idQuery+(child?"&child_id="+encodeURIComponent(child):""));
      setData(refreshed);setSettings(false);setNotice("班级手册设置已保存。");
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
      {data&&<div className="growth-period">
        <span>{data.period.start} 至 {data.period.end}{data.period.theme?" · "+data.period.theme:""}</span>
        {canEdit&&<button type="button" className="button small" disabled={!canSwitch} onClick={()=>{
          setPeriodForm(data.period);setRubricForm(structuredClone(data.rubric));setSettings(true);
        }}>{isTerm?"设置学期日期":"设置本月主题"}</button>}
      </div>}
      {data&&<div className="growth-sections" aria-label="手册栏目">
        {Object.entries(data.period.sections).map(([id,title])=><button key={id} className={section===id?"active":""}
          disabled={!canSwitch&&section!==id} aria-pressed={section===id} onClick={()=>{setSection(id);setNotice("");}}>
          <span>{title}</span><strong>{data.progress[id]}/{data.total}</strong>
          <small>{statuses[data.sections?.[id]?.state||"empty"]}</small>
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
        {section==="moments"&&<div className="growth-moments">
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
              <div><strong>{source?.title||"原始记录需核对"}</strong><small>{source?.day}</small></div>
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
        </div>}
        <label>教师补充材料<textarea value={draft.manual} rows={3} maxLength={3200}
          placeholder={section==="fitness"?"只填写实际测量数据、单位及测量日期。":"可补入本栏目还未进入工作台的事实和来源。"}
          onChange={e=>change({manual:e.target.value})}/></label>
      </fieldset>
      <details open={sourceOpen} onToggle={e=>setSourceOpen(e.currentTarget.open)} className="growth-basis">
        <summary>查看依据 · 已引用 {references.size} 条</summary>
        {available.length===0&&<p>本时段没有可提取的记录。</p>}
        {available.slice(0,70).map(item=><article key={item.id} className="growth-source">
          <div><strong>{item.title}</strong><small>{item.day}{references.has(item.id)?" · 已引用":""}</small>
          <p>{item.text}</p></div>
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
          <label>本月主题<input value={periodForm.theme} maxLength={160} onChange={e=>setPeriodForm({...periodForm,theme:e.target.value})}/></label>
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
              <Sparkles size={16} /> 3D 口袋成长世界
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
