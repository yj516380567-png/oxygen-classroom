import { MemorySources } from "./ResponsiveCare";
import { useEffect, useRef, useState } from 'react';
import { BookOpen, Check, Pencil, Plus, X } from 'lucide-react';
import { Analysis, Asset, LearningMethodReferences, Observation, Reference, TeacherGuidance, activityOptions, allClues, api, dateLabel, submissionView, readableObservation } from './api';
import { cleanActivityLabel } from './spatialIntelligence';

type Props={observation:Observation;value:Analysis;onChange:(value:Analysis)=>void;readOnly?:boolean};
const parts=[['notice','注意','我看见你的学习'],['recognize','识别','这些经历里的成长'],['respond','回应','接下来 我们一起']] as const;

export function LearningStory({observation:row,value,onChange,readOnly=false}:Props){
 const [editing,setEditing]=useState(false);
 const [catalog,setCatalog]=useState<Reference[]>([]);
 useEffect(()=>{setEditing(false);},[row.id,row.version,readOnly]);
 useEffect(()=>{api<Reference[]>('/knowledge').then(setCatalog).catch(()=>{});},[]);
 function change(fn:(next:Analysis)=>void){const next=structuredClone(value);fn(next);onChange(next);}
 function record(key:'title'|'activity',text:string){change(v=>{v.record={title:row.title,activity:row.activity,summary:v.story?.notice||v.facts.map(f=>f.text).join('\n'),fact_ids:v.facts.map(f=>f.id),...v.record,[key]:text};});}
 const refs=value.references||[];
 const notes=[...(value.teacher_notes||[]),...(value.notice?[value.notice]:[])];
 const readable=(text:string)=>readableObservation(text,row);
 return <div className="learning-story">
  <header className="learning-story-heading"><div><span className="eyebrow"><BookOpen size={14}/> 孩子的学习故事</span><h2>{value.record?.title||row.title}</h2><p>{row.child_name}<span>·</span>{dateLabel(row.observed_at)}<span>·</span>{cleanActivityLabel(value.record?.activity||row.activity,value.record?.title||row.title,row.notes)}</p></div>
   {!readOnly&&<button className={`button ${editing?'primary':''}`} onClick={()=>setEditing(v=>!v)}>{editing?<Check size={16}/>:<Pencil size={16}/>} {editing?'完成修改':'修改内容'}</button>}
  </header>
  {editing&&<div className="story-meta-editor"><label>故事标题<input value={value.record?.title||row.title} onChange={e=>record('title',e.target.value)}/></label><label>活动情境<select value={value.record?.activity||row.activity} onChange={e=>record('activity',e.target.value)}>{activityOptions.map(a=><option key={a}>{a}</option>)}</select></label></div>}
  <div className="story-pages">{parts.map(([key,title,subtitle],i)=><section className={`story-part story-part-${key}`} key={key}>
   <div className="story-part-heading"><span>0{i+1}</span><div><h3>{title}</h3><small>{subtitle}</small></div></div>
   {editing?<textarea aria-label={title+'正文'} rows={key==='notice'?7:5} value={value.story?.[key]||''} onChange={e=>change(v=>{v.story={...v.story,[key]:e.target.value};if(key==='notice'&&v.record)v.record.summary=e.target.value;})}/>:value.story?.[key]?<p className="story-prose">{readable(value.story[key])}</p>:<p className="story-empty">本段尚未形成内容，可补充材料后重新生成。</p>}
  </section>)}</div>
  <section className="story-support-plan"><div className="story-section-heading"><div><span className="eyebrow">把发现带回教育现场</span><h3>教师支持计划</h3></div><small>建议待实施 · 后续回应另行记录</small></div>
   {value.supports.length?value.supports.map((s,i)=><article className="story-support-item" key={i}>
    <div className="story-support-number">{String(i+1).padStart(2,'0')}</div><div className="story-support-content">
     {editing?<><label>支持行动标题<input value={s.title} onChange={e=>change(v=>{v.supports[i].title=e.target.value;})}/></label><label>支持策略<input value={s.strategy||s.title} onChange={e=>change(v=>{v.supports[i].strategy=e.target.value;})}/></label><label>具体行动<textarea rows={3} value={s.suggestion} onChange={e=>change(v=>{v.supports[i].suggestion=e.target.value;})}/></label></>:<><h4>{s.title}</h4><span className="story-strategy">{s.strategy||'支持方式见具体行动'}</span><p>{s.suggestion}</p></>}
     <div className="story-targets"><small>指向罗盘</small>{editing?<div className="story-target-options">{allClues.map(c=><label className="checkbox" key={c}><input type="checkbox" checked={(s.target_clues||[]).includes(c)} onChange={e=>change(v=>{const old=v.supports[i].target_clues||[];v.supports[i].target_clues=e.target.checked?[...old,c]:old.filter(x=>x!==c);})}/>{c}</label>)}</div>:(s.target_clues||[]).length?s.target_clues!.map(c=><span key={c}>{c}</span>):<span className="muted">原记录未单独标注</span>}</div>
     {editing?<label>后续观察问题<input value={s.question} onChange={e=>change(v=>{v.supports[i].question=e.target.value;})}/></label>:<p className="story-followup"><b>下次观察</b>{s.question}</p>}
     {editing&&<button className="text-button" onClick={()=>change(v=>{v.supports.splice(i,1);})}><X size={14}/>移除这项建议</button>}
    </div>
   </article>):<p className="muted">本次尚未形成具体支持建议。</p>}
   {editing&&value.supports.length<2&&<button className="text-button" onClick={()=>change(v=>{v.supports.push({title:'',suggestion:'',question:''});})}><Plus size={15}/>添加支持行动</button>}
  </section>
  <details className="story-basis"><summary>罗盘依据 · 从具体行为到发展线索</summary><p className="muted">依据研究中的发展线索理解儿童，不用于打分或等级评定。</p>
   {editing&&<details><summary>需要时修改观察事实</summary>{value.facts.map((fact,i)=><label key={fact.id}>事实{i+1}<textarea rows={2} value={readable(fact.text)} onChange={e=>change(v=>{v.facts[i].text=e.target.value;})}/></label>)}</details>}
   {value.interpretations.map((item,i)=>{const relevant=refs.filter(r=>item.knowledge_ids.includes(r.id)||(item.rule_ids||[]).includes(r.id));return <article className="story-basis-item" key={i}>
    {editing?<><label>发展线索<select value={item.clue} onChange={e=>change(v=>{v.interpretations[i]={...v.interpretations[i],clue:e.target.value,knowledge_ids:[],rule_ids:[]};})}>{allClues.map(c=><option key={c}>{c}</option>)}</select></label><label>对应观测点<select value={item.knowledge_ids[0]||''} onChange={e=>change(v=>{v.interpretations[i].knowledge_ids=e.target.value?[e.target.value]:[];v.interpretations[i].rule_ids=[];const ref=catalog.find(r=>r.id===e.target.value);if(ref&&!v.references?.some(r=>r.id===ref.id))v.references=[...(v.references||[]),ref];})}><option value="">请选择具体观测点</option>{catalog.filter(r=>r.clue===item.clue&&r.verified).map(r=><option key={r.id} value={r.id}>{r.quote}</option>)}</select></label><label>教育解读<textarea rows={3} value={item.text} onChange={e=>change(v=>{v.interpretations[i].text=e.target.value;})}/></label></>:<><h4>{item.clue}</h4><p>{item.text}</p></>}
    <div className="story-evidence-chain"><div><small>具体行为</small>{value.facts.filter(f=>item.fact_ids.includes(f.id)).map(f=><p key={f.id}>{readable(f.text)}</p>)}</div><div><small>观测点与出处</small>{relevant.map(r=><p key={r.id}><b>{r.observation_point||r.quote}</b><br/><small>{r.kind==='workflow_rule'?'原工作流规则':r.source}<br/>{r.locator} · {r.version}</small></p>)}</div></div>
    {editing&&<button className="text-button" onClick={()=>change(v=>{v.interpretations.splice(i,1);})}>移除此项解读</button>}
   </article>;})}
   {!value.interpretations.length&&<p className="muted">本次暂无已关联的发展线索。</p>}
   {editing&&value.interpretations.length<3&&<button className="text-button" onClick={()=>change(v=>{v.interpretations.push({clue:'探究',text:'',fact_ids:v.facts.slice(0,1).map(f=>f.id),knowledge_ids:[]});})}><Plus size={15}/>添加一项解读</button>}
  </details>
  {value.history_status&&value.history_status!=="disabled"&&<details className="story-basis">
   <summary>本次参考的幼儿历史</summary>
   {value.history_status!=="ready"&&<p className="muted">部分钉钉历史未读取，工作台记录会标明来源。</p>}
   <MemorySources items={value.historical_context||[]} onOpen={item=>{
     if(item.kind==="care")window.open("/?view=care&care_record="+encodeURIComponent(item.record_id),"_blank","noopener");
     if(item.kind==="observation")window.open("/?view=records&observation="+encodeURIComponent(item.record_id),"_blank","noopener");
   }}/>
  </details>}
  <TeacherGuidanceDetails entries={value.guidance_references}/>
  <LearningMethodsDetails references={value.method_references}/>
  {notes.length>0&&<details className="story-teacher-notes"><summary>教师提示 · {notes.length}项待留意</summary>{notes.map((n,i)=><p key={i}>{n}</p>)}</details>}
 </div>;
}

export function TeacherGuidanceDetails({entries}: {entries?: TeacherGuidance[]}) {
  if (!entries?.length) return null;
  return <details className="story-basis">
    <summary>本次保教参考 · {entries.length}条</summary>
    {entries.map(entry => <article className="story-basis-item" key={entry.id}>
      <h4>{entry.title}</h4>
      <p>{entry.quote}</p>
      <small>{entry.locator} · <a href={entry.url} target="_blank" rel="noreferrer">{entry.source}</a></small>
    </article>)}
  </details>;
}

const methodStages = [
  ['media', '观察取证'],
  ['notice', '注意'],
  ['recognize', '识别'],
  ['respond', '回应与回访'],
  ['research', '班级教研'],
] as const;

export function LearningMethodsDetails({references}: {references?: LearningMethodReferences}) {
  const sections = methodStages.flatMap(([stage, label]) => {
    const entries = references?.[stage];
    return entries?.length ? [{stage, label, entries}] : [];
  });
  if (!sections.length) return null;
  return <details className="story-basis">
    <summary>本次方法参考</summary>
    {sections.map(({stage, label, entries}) => <section key={stage}>
      <h4>{label}</h4>
      {entries.map(entry => <article className="story-basis-item" key={entry.id}>
        <h5>{entry.title}</h5>
        <p>{entry.summary}</p>
        <small>{entry.kind === 'excerpt' ? '原文摘录' : '方法归纳'} · {entry.author} · {entry.edition}<br/>
          {entry.locator} · <a href={entry.url} target="_blank" rel="noreferrer">{entry.source}</a>
        </small>
      </article>)}
    </section>)}
  </details>;
}

export function StoryEvidence({assets,analysis,notes,observation}:{assets:Asset[];analysis:Analysis;notes?:string;observation?:Observation}){
 const videoPlayers=useRef<Record<string,HTMLVideoElement|null>>({});
 function seek(id:string,time:number){
  const video=videoPlayers.current[id];
  if(!video)return;
  const pane=video.closest("details");
  if(pane)pane.open=true;
  const position=()=>{video.currentTime=time;};
  if(video.readyState)position();
  else video.addEventListener("loadedmetadata",position,{once:true});
  video.scrollIntoView({block:"nearest",behavior:"smooth"});
 }
 return <details className="story-basis story-media"><summary>原始素材、时间点与转写</summary>{notes&&<><h4>教师原始补充</h4><p className="story-prose">{notes}</p></>}
  <h4>观察证据</h4>{analysis.facts.map(f=><p key={f.id}>{readableObservation(f.text,observation)}</p>)}
  {analysis.sources?.map(s=><div className="story-source-line" key={s.id}>
    {s.time!==null&&s.media_id&&!submissionView
     ? <button className="text-button" onClick={()=>seek(s.media_id!,s.time!)}>{s.time.toFixed(1)}秒</button>
     : <small>{s.time===null?'教师材料':`${s.time.toFixed(1)}秒`}</small>}
    <span>{readableObservation(s.text,observation)}
      {s.speech_context?.map(cue=><span className="story-speech-cue" key={cue.id}>
        {cue.start.toFixed(1)} 秒 · 机器转写（说话人待核对）{cue.text}
      </span>)}
    </span>
  </div>)}
  {!!analysis.video_context?.length&&<details>
   <summary>全片场景与同期语音</summary>
   <p className="muted">这里保留活动背景。语音来自机器转写，画面中未能对应到幼儿的操作也列在这里。</p>
   {analysis.video_context.map(scene=><section key={scene.media_id+':'+scene.start}>
    <h4>{scene.start.toFixed(0)}–{scene.end.toFixed(0)} 秒</h4>
    {scene.context&&<p>{scene.context}</p>}
    {scene.events.map((event,index)=><div className="story-source-line" key={index}>
     {submissionView?<small>{event.time.toFixed(1)}秒</small>:
      <button className="text-button" onClick={()=>seek(scene.media_id,event.time)}>{event.time.toFixed(1)}秒</button>}
     <span>{event.text}{event.unattributed_speech.map(cue=><span className="story-speech-cue" key={cue.id}>
      {cue.start.toFixed(1)} 秒 · 机器转写（说话人待核对）{cue.text}
     </span>)}</span>
    </div>)}
   </section>)}
  </details>}
  {assets.map(a=><details key={a.id}><summary>{a.filename}</summary>{submissionView?(a.frames.length?<img src={a.frames[0].safe_url} alt="去标识观察画面"/>:null):a.kind==='video'?<video ref={node=>{videoPlayers.current[a.id]=node;}} src={a.url} controls preload="none"/>:a.kind==='audio'?<audio src={a.url} controls/>:<img src={(observation?.original_media?a.frames[0]?.raw_url:a.frames[0]?.safe_url)||a.url} alt="观察材料"/>}{!submissionView&&a.transcript.map((s,i)=><p key={i}><small>{s.start.toFixed(1)}秒 · {s.confirmed?'教师已校对':'机器转写'}</small> {s.text}</p>)}</details>)}
 </details>;
}
