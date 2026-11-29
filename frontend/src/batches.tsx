import { useBulkRecords } from "./BulkRecords";
import { useEffect, useRef, useState } from 'react';
import { Check, FileUp, Loader2, Mic, Plus, ScanFace, Sparkles, Square, UserCheck, Users, X } from 'lucide-react';
import { Analysis, api, Child, Observation, patch, post, Mask, Asset, submissionView } from './api';
import { Dialog } from './visuals';
import { FullVideoTimeline, isVideoFile, VideoTimeline } from "./FullVideoTimeline";
import { LearningStory, StoryEvidence } from './LearningStory';
import { actualModel, hasVisualFiles, ModelSelection, observationModels, TaskModelFields, TaskModelReceipt } from './WorkspaceTools';
import { tableSyncLabels } from './WorkspaceData';

type Person={id:string;child_id:string|null;suggested_child_id?:string;suggested_confidence?:number;manual:boolean;ambiguous:boolean;boxes:{frame:number;box:Mask}[]};
type FaceIdentityStatus={configured:boolean;enabled:boolean;admin:boolean;entries:Record<string,{aliases:string[];enrolled:boolean}>};
type Notice=(message:string,error?:boolean)=>void;
type Media=Asset & {people:Person[];work_only:boolean;whole_video_subject?:boolean;full_video?:VideoTimeline|null};
type EvidenceDiagnostic={reason:'ready'|'unmapped'|'short_video'|'no_events';tracks:number;usable_frames:number;
  submitted_frames:number;supplemental_frames:number;event_count:number;can_supplement:boolean};
type BatchItem={id:string;child_id:string;child_name:string;status:string;error:string;diagnostic?:EvidenceDiagnostic|null;observation:Observation|null};
type Batch={original_media?:boolean;id:string;class_id:string;version:number;stage:string;notes:string;child_ids:string[];created_at:string;
  source_observation_id?:string;source_version?:number;text_child_ids?:string[];model_selection?:ModelSelection;model_snapshot?:ModelSelection;
  media_provider?:{model?:string;reasoning_effort?:string};
  media:Media[];items:BatchItem[];jobs:{id:string;kind:string;status:string;progress:number;phase:string;error:string}[]};
type Recent={id:string;stage:string;created_at:string;count:number;title:string};
type Props={classId:string;children:Child[];canEdit:boolean;initialId?:string|null;onClose:()=>void;onChanged:()=>void;onCreated:(id:string)=>void;notice:Notice};
const labels:Record<string,string>={draft:'待补充',mapping:'待对应姓名',processing:'正在整理',review:'待统一审核',timeline:'全片分析完成',confirmed:'已归档',manual:'待补充处理'};

export function BatchObservation({classId,children,canEdit,initialId,onClose,onChanged,onCreated,notice}:Props){
 const [batch,setBatch]=useState<Batch|null>(null);
 const batchRef=useRef<Batch|null>(null);
 const [recent,setRecent]=useState<Recent[]>([]);
 const [notes,setNotes]=useState('');
 const [modelSelection,setModelSelection]=useState<ModelSelection>({});
 const [reconfigure,setReconfigure]=useState(false);
 const [remove,setRemove]=useState<{kind:'record'|'batch'|'hide';id:string;version:number;name?:string}|null>(null);
 const [files,setFiles]=useState<File[]>([]);
 const [childIds,setChildIds]=useState<string[]>([]);
 const [mapping,setMapping]=useState<Record<string,string>>({});
 const [works,setWorks]=useState<string[]>([]);
 const [wholeSubjects,setWholeSubjects]=useState<string[]>([]);
 const [drafts,setDrafts]=useState<Record<string,Analysis>>({});
 const [selected,setSelected]=useState<string[]>([]);
 const [activeChild,setActiveChild]=useState<string>('');
 const [busy,setBusy]=useState(false); const [label,setLabel]=useState('');
 const [faceStatus,setFaceStatus]=useState<FaceIdentityStatus|null>(null);
 const [faceBusy,setFaceBusy]=useState(false);
 const [enrollTargetId,setEnrollTargetId]=useState('');
 const enrollInputRef=useRef<HTMLInputElement>(null);
 const [requestKey]=useState(()=>crypto.randomUUID());
 const uploadDone=useRef(new Set<string>());
 const input=useRef<HTMLInputElement>(null);
 const recorder=useRef<MediaRecorder|null>(null); const stream=useRef<MediaStream|null>(null);
 const [recording,setRecording]=useState(false); const [seconds,setSeconds]=useState(0);
 const timer=useRef<ReturnType<typeof setInterval>|null>(null); const started=useRef(Date.now());
 const eligible=children.filter(c=>c.consent&&!c.withdrawn);
 function apply(value:Batch){
  const previous=batchRef.current;
  const available=value.items.filter(item=>item.status!=='removed');
  const ready=available.filter(item=>item.status==='review'&&item.observation?.stage==='review').map(item=>item.observation!.id);
  const previouslyReady=new Set(previous?.items.filter(item=>item.status==='review').map(item=>item.observation?.id));
  const previousVersions=new Map(previous?.items.flatMap(item=>item.observation ? [[item.observation.id,item.observation.version] as const] : []));
  const eligibleIds = new Set(eligible.map(child=>child.id));
  const candidates = value.media.flatMap(m=>m.people).map(person=>{
   const suggestion = person.suggested_child_id;
   const matched = person.child_id || (suggestion && eligibleIds.has(suggestion) &&
    (!value.child_ids.length || value.child_ids.includes(suggestion)) ? suggestion : "");
   return [person.id,matched] as const;
  });
  const inferred = [...(value.text_child_ids || []), ...candidates.map(([,id])=>id)]
    .filter(id=>eligibleIds.has(id));
  batchRef.current=value;setBatch(value);
  setChildIds(value.child_ids.length ? value.child_ids : [...new Set(inferred)]);
  setNotes(value.notes);
  if(previous?.id!==value.id||value.jobs.some(job=>job.kind==='analyze'))setModelSelection(value.model_selection||{});
  setActiveChild(current=>available.some(item=>item.id===current)?current:available[0]?.id||'');
  setMapping(Object.fromEntries(candidates));
  setWorks(value.media.filter(m=>m.work_only).map(m=>m.id));
  setWholeSubjects(value.media.filter(m=>m.whole_video_subject).map(m=>m.id));
  setDrafts(current=>Object.fromEntries(available.flatMap(item=>{
   const row=item.observation;
   if(!row)return [];
   const preserved=previous?.id===value.id&&previousVersions.get(row.id)===row.version;
   return [[row.id,preserved&&current[row.id]?current[row.id]:structuredClone(row.analysis)]];
  })));
  setSelected(current=>ready.filter(id=>previous?.id!==value.id||!previouslyReady.has(id)||current.includes(id)));
 }
 async function open(id:string){setBusy(true);try{apply(await api<Batch>(`/observation-batches/${id}`));}catch(e){notice((e as Error).message,true);}finally{setBusy(false);}}
 async function refreshFaces(){
  try{
   const st=await api<FaceIdentityStatus>(`/identities?class_id=${encodeURIComponent(classId)}`);
   setFaceStatus(st);
  }catch{
   setFaceStatus(null);
  }
 }
 async function bootstrapFaces(){
  setFaceBusy(true);
  try{
   const res=await post<{ok:boolean;learned:string[];skipped:string[];total_enrolled:number}>('/identities/bootstrap-from-confirmed',{class_id:classId});
   await refreshFaces();
   if(res.learned.length){
    notice(`已自动学习 ${res.learned.join('、')} 的清晰人脸（当前共 ${res.total_enrolled} 名已建档）`);
    if(batch?.stage==='mapping') await autoMatchFaces();
   }else{
    notice(res.total_enrolled>0?`当前已有 ${res.total_enrolled} 名幼儿建档；如需新增，可在下方直接上传单人照片或点击「记住 ta 的脸」`:'历史已确认记录中暂未检测到新的清晰单人正脸，可在下方为幼儿上传 1 张清晰照片建档');
   }
  }catch(e){notice((e as Error).message,true);}
  finally{setFaceBusy(false);}
 }
 async function enrollChildPhotos(childId:string,photoList:FileList|null){
  if(!childId||!photoList?.length)return;
  setFaceBusy(true);
  try{
   const form=new FormData();
   form.append('consent_reference','班内监护人采集授权已生效');
   Array.from(photoList).slice(0,5).forEach(f=>form.append('photos',f));
   await api(`/identities/${encodeURIComponent(childId)}/enrollment`,{method:'POST',body:form});
   await refreshFaces();
   const nm=eligible.find(c=>c.id===childId)?.name||'该幼儿';
   notice(`已完成「${nm}」的本地加密人脸建档，上传素材时将自动识别`);
   if(batch?.stage==='mapping') await autoMatchFaces();
  }catch(e){notice((e as Error).message,true);}
  finally{setFaceBusy(false);}
 }
 async function autoMatchFaces(){
  if(!batch)return;
  setFaceBusy(true);
  try{
   const res=await post<{matched:number;enrolled_count:number;batch:Batch}>(`/observation-batches/${batch.id}/auto-match-faces`,{});
   apply(res.batch);
   if(res.matched>0){
    notice(`人脸识别完成：已自动匹配 ${res.matched} 处人物画面，请快速核对`);
   }else if(res.enrolled_count===0){
    notice('当前班级还没有已建档的幼儿人脸，先点「从历史观察学习」或上传 1 张照片建档吧');
   }else{
    notice('当前画面暂未匹配到高置信度正脸（可能为背影或侧脸），可手动选择并点「记住 ta 的脸」补充角度');
   }
  }catch(e){notice((e as Error).message,true);}
  finally{setFaceBusy(false);}
 }
 async function rememberFaceFromBatch(mediaId:string,personId:string,childId:string){
  if(!batch||!childId)return;
  setFaceBusy(true);
  try{
   const res=await post<{ok:boolean;child_name:string;samples:number}>(`/identities/${encodeURIComponent(childId)}/enroll-from-batch`,{batch_id:batch.id,media_id:mediaId,person_id:personId});
   await refreshFaces();
   notice(`已记住「${res.child_name}」的人脸特征（共 ${res.samples} 组本地加密样本），下次上传将自动认出`);
  }catch(e){notice((e as Error).message,true);}
  finally{setFaceBusy(false);}
 }
 useEffect(()=>{
  if(initialId) void open(initialId);
  void refreshFaces();
  api<Recent[]>(`/observation-batches?class_id=${classId}`).then(setRecent).catch(e=>notice(e.message,true));
  return()=>{recorder.current?.stop();stream.current?.getTracks().forEach(t=>t.stop());if(timer.current)clearInterval(timer.current);};
 },[classId,initialId]);
 const active=batch?.jobs.find(j=>['queued','running'].includes(j.status));
 useEffect(()=>{
  if(!batch||!active)return;
  let mounted=true, polling=false;
  const handle=window.setInterval(async()=>{
   if(polling)return;
   polling=true;
   try{
    const value=await api<Batch>(`/observation-batches/${batch.id}`);
    if(!mounted)return;
    apply(value);
    if(value.stage!=='processing')onChanged();
   }catch(e){if(mounted)notice((e as Error).message,true);}
   finally{polling=false;}
  },1600);
  return()=>{mounted=false;clearInterval(handle);};
 },[batch?.id,active?.id]);
 function toggleChild(id:string){setChildIds(ids=>ids.includes(id)?ids.filter(x=>x!==id):[...ids,id]);}
 function addFiles(list:FileList|null){
  if(!list)return;
  const next=[...files,...Array.from(list)];
  if(next.length>10)return notice('每批最多添加10份素材',true);
  if(next.some(f=>f.size>100*1024*1024))return notice('单份素材不能超过100MB',true);
  setFiles(next);
 }
 async function record(){
  if(recording){recorder.current?.stop();return;}
  try{
   const source=await navigator.mediaDevices.getUserMedia({audio:true});stream.current=source;
   const mime=['audio/webm;codecs=opus','audio/mp4','audio/webm'].find(v=>MediaRecorder.isTypeSupported(v));
   const value=new MediaRecorder(source,mime?{mimeType:mime}:undefined);recorder.current=value;
   const chunks:BlobPart[]=[];value.ondataavailable=e=>{if(e.data.size)chunks.push(e.data);};
   value.onstop=()=>{const extension=value.mimeType.includes('mp4')?'m4a':'webm';
    setFiles(previous=>[...previous,new File(chunks,`教师观察口述-${Date.now()}.${extension}`,{type:value.mimeType})].slice(0,10));
    source.getTracks().forEach(t=>t.stop());setRecording(false);if(timer.current)clearInterval(timer.current);};
   value.start();setSeconds(0);setRecording(true);const time=Date.now();
   timer.current=setInterval(()=>{const elapsed=Math.floor((Date.now()-time)/1000);setSeconds(elapsed);if(elapsed>=179&&value.state==='recording')value.stop();},500);
  }catch{notice('无法使用麦克风，可以上传录音或填写观察说明',true);}
 }
 async function createAndPrepare(){
  setBusy(true);
  try{
   let row=batchRef.current;
   if(!row){setLabel('保存本批素材');row=await post<Batch>('/observation-batches',{request_key:requestKey,class_id:classId,notes,child_ids:files.some(isVideoFile)?[]:childIds,model_selection:modelSelection});apply(row);}
   for(let i=0;i<files.length;i++){
    const file=files[i],key=`${file.name}:${file.size}:${file.lastModified}`;
    if(uploadDone.current.has(key))continue;
    setLabel(`上传素材 ${i+1}/${files.length}`);const body=new FormData();body.append('file',file);
    row=await api<Batch>(`/observation-batches/${row.id}/media?version=${row.version}`,{method:'POST',body});
    apply(row);uploadDone.current.add(key);
   }
   if(row.media.some(media=>media.kind==='video')){
    setLabel('开始分析完整视频');
    apply(await post<Batch>(`/observation-batches/${row.id}/full-video`,{version:row.version,model_selection:modelSelection}));
   }else{
    setLabel('开始本地处理');
    apply(await post<Batch>(`/observation-batches/${row.id}/prepare`,{version:row.version}));
   }
   onChanged();
  }catch(e){notice((e as Error).message,true);}finally{setBusy(false);setLabel('');}
 }
 async function analyzeWhole(){
  if(!batch)return;
  setBusy(true);
  try{
   apply(await post<Batch>(`/observation-batches/${batch.id}/full-video`,{version:batch.version}));
   onChanged();
  }catch(e){notice((e as Error).message,true);}finally{setBusy(false);}
 }
 async function generate(){
  if(!batch)return;setBusy(true);
  try{
   const assignedIds=Object.values(mapping).filter(Boolean);
   const ids=Array.from(new Set([...childIds,...assignedIds]));
   let row=await patch<Batch>(`/observation-batches/${batch.id}/subjects`,{version:batch.version,child_ids:ids,
     people:batch.media.flatMap(m=>m.people.map(p=>({media_id:m.id,person_id:p.id,child_id:mapping[p.id]||null}))),work_only_media_ids:works,whole_video_media_ids:ids.length===1?wholeSubjects:[],notes});
   apply(row);row=await post<Batch>(`/observation-batches/${row.id}/generate`,{version:row.version,model_selection:modelSelection,reconfigure});apply(row);setReconfigure(false);
  }catch(e){notice((e as Error).message,true);}finally{setBusy(false);}
 }
 async function reopen(){
  if(!batch)return;setBusy(true);try{
   let row=await post<Batch>(`/observation-batches/${batch.id}/reopen-subjects`,{version:batch.version});
   if(row.media.some(media=>media.status==='uploaded'))
    row=await post<Batch>(`/observation-batches/${row.id}/prepare`,{version:row.version});
   apply(row);
  }
  catch(e){notice((e as Error).message,true);}finally{setBusy(false);}
 }
 async function recover(){
  if(!batch)return;setBusy(true);try{apply(await post<Batch>(`/observation-batches/${batch.id}/manual-prepare`,{version:batch.version}));}
  catch(e){notice((e as Error).message,true);}finally{setBusy(false);}
 }
 async function recoverSave(mediaId:string,masks:Mask[][],notes:string){
  if(!batch)return;setBusy(true);try{apply(await post<Batch>(`/observation-batches/${batch.id}/manual-privacy`,{version:batch.version,media_id:mediaId,masks,notes}));}
  catch(e){notice((e as Error).message,true);}finally{setBusy(false);}
 }
 async function retry(){
  if(!batch)return;setBusy(true);try{
   const kind=batch.media.some(m=>m.status!=='ready')?'prepare':'generate';
   apply(await post<Batch>(`/observation-batches/${batch.id}/${kind}`,{version:batch.version}));
  }catch(e){notice((e as Error).message,true);}finally{setBusy(false);}
 }
 async function manual(mediaId:string,frame:number,box:Mask){
  if(!batch)return;setBusy(true);try{
   const previous={...mapping},previousIds=[...childIds],previousWorks=[...works],previousNotes=notes,previousWhole=[...wholeSubjects];
   apply(await post<Batch>(`/observation-batches/${batch.id}/people`,{version:batch.version,media_id:mediaId,frame,box}));
   setMapping(value=>({...value,...previous}));setChildIds(previousIds);setWorks(previousWorks);setNotes(previousNotes);setWholeSubjects(previousWhole);
  }catch(e){notice((e as Error).message,true);}finally{setBusy(false);}
 }
 async function approve(archive:boolean,only?:string){
  if(!batch)return;setBusy(true);
  try{
   const ids=only?[only]:archive?selected:batch.items.filter(i=>i.observation&&i.status==='review').map(i=>i.observation!.id);
   const items=batch.items.filter(i=>i.observation&&ids.includes(i.observation.id)).map(i=>({observation_id:i.observation!.id,version:i.observation!.version,analysis:drafts[i.observation!.id]}));
   const row=await api<Batch>(`/observation-batches/${batch.id}/${archive?'review':'drafts'}`,{method:archive?'POST':'PATCH',body:JSON.stringify({
     version:batch.version,request_key:crypto.randomUUID(),review_seconds:Math.min(86400,Math.floor((Date.now()-started.current)/1000)),items})});
   apply(row);onChanged();
   const states = [...new Set(row.items.flatMap(item=>{
    const observation=item.observation;
    return observation?.table_sync&&ids.includes(observation.id) ? [tableSyncLabels[observation.table_sync]] : [];
   }))].filter(Boolean);
   const message=only?'已保存本条修订':archive?`已归档${items.length}份观察记录`:'草稿已保存';
   notice(states.length?`${message} · ${states.join('、')}`:message);
  }catch(e){notice((e as Error).message,true);}finally{setBusy(false);}
 }
 async function confirmRemove(){
  if(!batch||!remove)return;
  setBusy(true);
  try {
   const path=`/observation-batches/${batch.id}`;
   if(remove.kind==='record'){
    await api(`/observations/${remove.id}?version=${remove.version}`,{method:'DELETE'});
    apply(await api<Batch>(path));
   } else if(remove.kind==='hide'){
    await post(path+'/hide',{version:remove.version});onClose();
   } else {
    await api(path+`?version=${remove.version}`,{method:'DELETE'});onClose();
   }
   setRemove(null);onChanged();
   notice(remove.kind==='hide'?'任务已从看板移除':'已删除');
  }catch(e){notice((e as Error).message,true);}finally{setBusy(false);}
 }
 const liveItems=batch?.items.filter(item=>item.status!=='removed')||[];
 const modelLocked=!!batch?.jobs.some(job=>job.kind==='analyze');
 const wholeVideos=batch?.media.filter(media=>media.kind==='video') || [];
 const hasVideo=files.some(isVideoFile)||wholeVideos.length>0;
 const timelineMode=batch?.stage==='timeline'||active?.kind==='full_video'||batch?.jobs[0]?.kind==='full_video'&&batch.stage==='processing';
 const visualMedia=batch?.media.filter(m=>m.kind==="video"||m.kind==="image") || [];
 const mappedIds=new Set(Object.values(mapping).filter(Boolean));
 const hasStandaloneEvidence=!!batch?.media.some(m=>m.kind==="audio") || childIds.length===1&&(!!notes.trim()||works.length>0);
 const wholeCoverage=childIds.length===1&&wholeVideos.some(media=>wholeSubjects.includes(media.id));
 const missingIds=visualMedia.length&&!hasStandaloneEvidence&&!wholeCoverage ? childIds.filter(id=>!mappedIds.has(id)) : [];
 const bulkStories=useBulkRecords({
  classId,entries:liveItems.flatMap(item=>item.observation ? [{
   id:item.observation.id,version:item.observation.version,kind:"observation" as const,
   label:`${item.child_name} · ${item.observation.title}`,
  }] : []),action:"批量删除本批故事",impact:"删除选中的个人故事和关联支持、展示内容。共享素材按引用清理。",
  refresh:async()=>{if(batch)await open(batch.id);onChanged();},notice,disabled:busy||!!active,inlineConfirm:true,
 });
 const canReview=batch?.stage!=='mapping'&&!!batch?.items.some(i=>i.observation&&['review','confirmed'].includes(i.status));
 const confirmedCount=batch?.items.filter(i=>i.status==='confirmed').length||0;
 const pendingCount=batch?.items.filter(i=>i.status==='review').length||0;
 const allArchived=!!liveItems.length&&liveItems.every(i=>i.status==='confirmed');
 const latest=batch?.jobs[0];
 const failed=latest?.status==='failed' ? latest : undefined;
 const unresolved=liveItems.filter(item=>item.status==='failed'||item.status==='insufficient');
 const showDiagnostics=!!batch&&!active&&!timelineMode&&batch.stage!=='mapping'&&(unresolved.length>0||failed?.kind==='analyze');
 const canMapAgain=canEdit&&!confirmedCount;
 const maySupplement=unresolved.some(item=>item.diagnostic?.can_supplement);
 const canRetryEvidence=!!failed||maySupplement||unresolved.some(item=>item.status==='failed'||item.diagnostic?.reason==='no_events');
 const selectedFrames=(id:string)=>visualMedia.reduce((count,media)=>count+new Set(media.people
  .filter(person=>mapping[person.id]===id).flatMap(person=>person.boxes
   .filter(box=>media.frames[box.frame]&&media.frames[box.frame].analysis_usable!==false).map(box=>box.frame))).size,0);
 return <Dialog title={canReview?'学习故事与教师支持计划':timelineMode?'全片观察':'记录一次观察'}
  subtitle={canReview?'阅读完整故事，发现错误直接修改，最后一次确认。':
   '上传完整视频后，系统沿时间线结合画面和语音。对应姓名后，每名幼儿生成一份学习故事。'} onClose={onClose} wide>
  <div className="batch-steps">
   <span className={!batch?'active':''}>1 上传素材</span>
   {hasVideo && <span className={timelineMode?'active':''}>2 全片分析</span>}
   <span className={batch?.stage==='mapping'||canReview||showDiagnostics||active?.kind==='analyze'?'active':''}>
    {hasVideo?'3 个人学习故事（可选）':'2 对应姓名与整理'}
   </span>
  </div>
  <div className="dialog-body batch-body">
  {batch?.source_observation_id&&<p className="story-version-note">这是根据原记录第{batch.source_version}版生成的关联草稿，原稿已保留。确认前可核对完整结果。</p>}
  {(!batch||batch.stage==='draft'||batch.stage==='mapping')&&!canReview&&faceStatus?.configured&&canEdit&&(
   <details className="face-library-bar">
    <summary>
     <span className="face-lib-title">
      <ScanFace size={15}/>
      <strong>本地幼儿人脸识别</strong>
      <em className={faceStatus.enabled?'is-on':''}>
       {faceStatus.enabled
        ? `已启用 · 已建档 ${eligible.filter(c=>faceStatus.entries[c.id]?.enrolled).length}/${eligible.length} 名`
        : '待启用'}
      </em>
     </span>
     <small>100% 本机加密识别 · 照片不出本机 · 自动匹配视频/照片中的小朋友</small>
    </summary>
    <div className="face-lib-body">
     <div className="face-lib-actions">
      <button type="button" className="button" disabled={faceBusy||busy} onClick={bootstrapFaces}>
       {faceBusy?<Loader2 size={14} className="spin"/>:<Sparkles size={14}/>} 从已确认观察自动学习人脸
      </button>
      <div className="face-quick-enroll">
       <select aria-label="选择要建档人脸的幼儿" value={enrollTargetId||eligible[0]?.id||''} onChange={e=>setEnrollTargetId(e.target.value)} disabled={faceBusy}>
        {eligible.map(c=><option key={c.id} value={c.id}>{c.name}{faceStatus.entries[c.id]?.enrolled?'（已建档 ✓）':'（未建档）'}</option>)}
       </select>
       <input ref={enrollInputRef} type="file" multiple accept="image/jpeg,image/png,image/webp" hidden
        onChange={e=>{void enrollChildPhotos(enrollTargetId||eligible[0]?.id||'',e.target.files);e.currentTarget.value='';}}/>
       <button type="button" className="button primary" disabled={faceBusy||!eligible.length} onClick={()=>enrollInputRef.current?.click()}>
        <UserCheck size={14}/> 上传 1–5 张照片建档
       </button>
      </div>
     </div>
    </div>
   </details>
  )}
  {(!batch||batch.stage==='draft')&&!canReview&&<>
   <input ref={input} type="file" multiple accept="image/jpeg,image/png,image/webp,video/mp4,video/quicktime,audio/*,video/webm" hidden onChange={e=>{addFiles(e.target.files);e.target.value='';}}/>
   <button className="upload-zone" onClick={()=>input.current?.click()} disabled={busy}><FileUp size={28}/><strong>添加照片、录音或短视频</strong><span>最多10份 · 音视频3分钟以内 · 单份100MB以内</span></button>
   <div className="batch-upload-list">{files.map((file,i)=><div key={`${file.name}-${i}`}><span>{file.name}</span><button className="icon-button" aria-label={`移除${file.name}`} disabled={busy} onClick={()=>setFiles(v=>v.filter((_,n)=>n!==i))}><X size={15}/></button></div>)}</div>
   <button className="button" onClick={record} disabled={busy||(!recording&&files.length>=10)}>{recording?<Square size={16}/>:<Mic size={16}/>} {recording?`结束录音 · ${seconds}秒`:'说一段教师观察口述'}</button>
   <label className="batch-notes">补充观察说明（选填）<textarea placeholder="可以只上传素材，也可以写下或说出实际观察到的情况。" rows={3} value={notes} disabled={!!batch} onChange={e=>setNotes(e.target.value)}/></label>
   {!hasVideo&&<details open={!files.length}><summary>文字或口述对应的幼儿</summary><p className="muted">照片和视频可以在处理后，直接在画面上对应姓名。</p><div className="batch-children">{eligible.map(c=><label key={c.id} className="checkbox"><input type="checkbox" checked={childIds.includes(c.id)} onChange={()=>toggleChild(c.id)} disabled={!!batch}/>{c.name}</label>)}</div></details>}
   {!batch&&recent.length>0&&<section className="batch-recent"><h3>继续之前的观察</h3>{recent.map(r=><button className="batch-recent-row" key={r.id} onClick={()=>open(r.id)} disabled={busy}><span>{new Date(r.created_at).toLocaleDateString('zh-CN')} · {r.title}</span><small>{labels[r.stage]||r.stage} · {r.count}名</small></button>)}</section>}
  </>}
  {active&&<div className="batch-progress"><Loader2 className="spin" size={32}/><h3>{active.phase}</h3><progress value={active.progress} max={100}/><p>可以关闭页面，稍后从“继续之前的观察”返回。</p></div>}
  {failed?.kind==='full_video'&&!active&&<div className="batch-warning">
    <strong>全片分析已保存到当前进度</strong><p>{failed.error}</p>
    <button className="button" disabled={busy||!canEdit} onClick={analyzeWhole}>继续分析未完成区间</button>
  </div>}
  {!active&&failed&&failed.kind!=='analyze'&&failed.kind!=='full_video'&&<div className="batch-warning"><strong>素材和已有结果已保留</strong><p>{failed.error}</p><button className="button" disabled={busy} onClick={retry}>重试未完成处理</button> <button className="text-button" disabled={busy} onClick={recover}>改用人工补充处理</button></div>}
  {(!canReview||!liveItems.some(item=>item.observation?.analysis.video_context?.length))&&
   wholeVideos.some(media=>media.full_video?.segments.length) && <section className="video-review">
   <h2>全片观察时间线</h2>
   {wholeVideos.flatMap(media=>media.full_video ? [
     <FullVideoTimeline key={media.id} name={media.filename} url={media.url} report={media.full_video}/>,
   ] : [])}
   {!active&&batch?.stage==='timeline'&&canMapAgain&&
    <button className="button" disabled={busy} onClick={reopen}>对应幼儿并生成个人学习故事</button>}
  </section>}
  {batch&&!active&&canEdit&&batch.stage!=='draft'&&failed?.kind!=='full_video'&&wholeVideos.some(media=>!media.full_video?.complete)&&
   <button className="button primary" disabled={busy} onClick={analyzeWhole}>分析完整视频</button>}
  {batch&&!active&&batch.stage==='manual'&&batch.media.filter(m=>m.status==='manual').map(m=><ManualRecovery key={m.id} media={m} busy={busy} originals={batch.original_media} onSave={(masks,text)=>recoverSave(m.id,masks,text)}/>)}
  {batch&&!active&&!canReview&&batch.stage==='mapping'&&batch.media.every(m=>m.status==='ready')&&<>
   <div className="batch-instruction">
    <Users size={22}/>
    <div style={{flex:1}}>
     <h3>{visualMedia.length?"把画面中的人物对应到姓名":"确认文字或口述中的幼儿"}</h3>
     <p>{visualMedia.length?"系统已自动用本地人脸识别尝试匹配；可直接点「一键人脸识别」或手动微调，并点「记住 ta 的脸」越用越准。":"已匹配的姓名可在下方更正。"}</p>
    </div>
    {visualMedia.length>0&&faceStatus?.enabled&&canEdit&&(
     <button type="button" className="button primary" disabled={faceBusy||busy} onClick={autoMatchFaces}>
      {faceBusy?<Loader2 size={15} className="spin"/>:<ScanFace size={15}/>} 一键人脸识别
     </button>
    )}
   </div>
   {batch.media.map(m=><MappingMedia key={m.id} media={m} children={eligible} mapping={mapping}
    enrolledMap={faceStatus?.entries} canLearn={Boolean(faceStatus?.enabled&&canEdit)} faceBusy={faceBusy}
    onRemember={(personId,childId)=>void rememberFaceFromBatch(m.id,personId,childId)}
    onMap={(person,id)=>{setMapping(v=>({...v,[person]:id}));if(id)setChildIds(v=>v.includes(id)?v:[...v,id]);}}
    onManual={(frame,box)=>manual(m.id,frame,box)} busy={busy} workOnly={works.includes(m.id)} onWork={value=>setWorks(v=>value?[...v,m.id]:v.filter(id=>id!==m.id))}/>)}
   <details open={batch.media.every(m=>m.kind==='audio')}><summary>本批观察对象（{childIds.length}名）</summary><div className="batch-children">{eligible.map(c=><label className="checkbox" key={c.id}><input type="checkbox" checked={childIds.includes(c.id)} onChange={()=>toggleChild(c.id)}/>{c.name}</label>)}</div></details>
   {childIds.length===1&&wholeVideos.map(media=><label className="checkbox" key={media.id}>
     <input type="checkbox" checked={wholeSubjects.includes(media.id)} disabled={busy||!canEdit}
       onChange={event=>setWholeSubjects(values=>event.target.checked ? [...values,media.id] : values.filter(id=>id!==media.id))}/>
     「{media.filename}」从头到尾主要观察这名幼儿
   </label>)}
   <label className="batch-notes">补充教师看到的行为（选填）
     <textarea value={notes} rows={2} maxLength={20000} disabled={busy||!canEdit} onChange={event=>setNotes(event.target.value)}/>
   </label>
   {!!childIds.length && <ul className="batch-identity-status">{childIds.map(id=><li key={id}>
     {eligible.find(child=>child.id===id)?.name} · {mappedIds.has(id) ? `已对应 · ${selectedFrames(id)} 张可用画面` : wholeCoverage?"已确认全片观察对象":missingIds.includes(id) ? "未对应到画面人物" : "文字或口述"}
   </li>)}</ul>}
   <p className="muted">视频中选定的人物画面较少时，系统会从所选时刻附近补采。请为确认是同一名幼儿的片段选择同一姓名。</p>
  </>}
  {showDiagnostics&&<section className="batch-warning" aria-label="本批取证结果">
    <strong>{failed?.kind==='analyze'?failed.phase:'本批取证结果'}</strong>
    {failed?.kind==='analyze'&&<p>{failed.error || "材料已保留，可重新处理。"}</p>}
    {unresolved.map(item=><EvidenceStatus key={item.id} item={item}/>)}
    <div className="button-row">
      {canMapAgain&&<button className="button" disabled={busy} onClick={reopen}>返回人物对应</button>}
      {canEdit&&canRetryEvidence&&<button className="button" disabled={busy} onClick={retry}>
        {maySupplement?'补采画面并重新取证':failed?'重试未完成环节':'重新取证'}
      </button>}
    </div>
  </section>}
  {batch&&!active&&canReview&&<>
   {canEdit&&bulkStories.controls}
   <div className="batch-review-title"><div><h3>{allArchived?`本批${confirmedCount}份观察已归档`:confirmedCount?`${confirmedCount}份已归档 · ${pendingCount}份待审核`:`本批${pendingCount}份观察待审核`}</h3><p>发现错误直接修改，最后一次确认即可。</p></div>{canEdit&&pendingCount>0&&<label className="checkbox"><input type="checkbox" checked={!!selected.length&&selected.length===batch.items.filter(i=>i.status==='review').length} onChange={e=>setSelected(e.target.checked?batch.items.filter(i=>i.status==='review'&&i.observation).map(i=>i.observation!.id):[])}/>选择全部待审核</label>}</div>
   {batch.media.some(m=>m.people.length>0)&&<details><summary>查看本批人物与姓名对应</summary>{batch.media.filter(m=>m.people.length>0).map(m=><MappingMedia key={m.id} media={m} children={eligible} mapping={mapping} onMap={()=>{}} onManual={()=>{}} busy={true} workOnly={m.work_only} onWork={()=>{}}/>)}</details>}
   {!showDiagnostics&&canMapAgain&&batch.media.some(m=>m.people.length>0)&&<button className="text-button" disabled={busy} onClick={reopen}>重新对应姓名</button>}
   {bulkStories.enabled&&<div className="batch-children">{liveItems.flatMap(item=>item.observation?[<label className="checkbox" key={item.id}>
     {bulkStories.checkbox(item.observation.id)}{item.child_name}
   </label>]:[])}</div>}
   {liveItems.length>1&&<nav className="story-child-tabs" aria-label="本批幼儿">{liveItems.filter(i=>childIds.includes(i.child_id)).map(item=><button key={item.id} className={(activeChild||liveItems[0]?.id)===item.id?'active':''} onClick={()=>setActiveChild(item.id)}><strong>{item.child_name}</strong><small>{item.status==='confirmed'?'已归档':item.status==='insufficient'?'素材不足':item.status==='failed'?'待重试':'待审核'}{item.observation&&selected.includes(item.observation.id)?' · 已选':''}</small></button>)}</nav>}
   {liveItems.filter(i=>childIds.includes(i.child_id)&&(activeChild?i.id===activeChild:i.id===liveItems[0]?.id)).map(item=>{
    const obs=item.observation;const value=obs?drafts[obs.id]:null;
    return <article className={`batch-child-card ${item.status==='confirmed'?'confirmed':''}`} key={item.id}>
     <header><label className="checkbox"><input type="checkbox" checked={!!obs&&selected.includes(obs.id)} disabled={!canEdit||!obs||item.status==='confirmed'||!['review','confirmed'].includes(item.status)} onChange={e=>obs&&setSelected(ids=>e.target.checked?[...ids,obs.id]:ids.filter(id=>id!==obs.id))}/><strong>{item.child_name}</strong></label><span className="tag">{item.status==='confirmed'?'已归档':item.status==='review'?'待审核':item.status==='insufficient'?'素材不足':'待重试'}</span></header>
     {obs&&value&&<>
      {obs.table_sync&&!submissionView&&<p className="muted">钉钉同步 · {tableSyncLabels[obs.table_sync]}</p>}
      <LearningStory observation={obs} value={value} readOnly={!canEdit} onChange={next=>setDrafts(v=>({...v,[obs.id]:next}))}/>
      <StoryEvidence observation={obs} assets={obs.assets} analysis={value}/>
      {item.status==='confirmed'&&<button className="text-button" onClick={()=>onCreated(obs.id)}>查看成长档案</button>}
      {item.diagnostic&&item.diagnostic.usable_frames>0&&<details className="task-model-fields">
        <summary>查看本次取证</summary><EvidenceStatus item={item}/>
      </details>}
      <TaskModelReceipt selection={obs.provenance.model_selection || batch.model_selection}
        snapshot={obs.provenance.model_snapshot || batch.model_snapshot} actual={observationModels(obs)}/>
      {canEdit&&<div className="button-row">
        {item.status==='confirmed'&&<button className="button" disabled={busy||!value||JSON.stringify(value)===JSON.stringify(obs.analysis)}
          onClick={()=>approve(true,obs.id)}>保存本条修订</button>}
        <button className="text-button danger" disabled={busy} onClick={()=>setRemove({kind:'record',id:obs.id,version:obs.version,name:item.child_name})}>删除本条</button>
      </div>}
     </>}
    </article>;
   })}
  </>}
  {canEdit&&modelLocked&&!active&&!canReview&&batch?.stage==='mapping'&&!reconfigure&&
    <button className="button" disabled={busy} onClick={()=>setReconfigure(true)}>调整本次模型和思考程度</button>}
  {!active&&!canReview&&(!modelLocked||reconfigure)&&(!batch||['draft','mapping'].includes(batch.stage))&&
    <TaskModelFields classId={classId} capability="observation" selection={modelSelection}
      fullVideo={hasVideo&&(!batch||batch.stage==='draft')}
      onChange={setModelSelection} disabled={!canEdit||busy} visual={hasVisualFiles(files)||batch?.media.some(media=>media.kind==='image'||media.kind==='video')}/>}
  {batch&&modelLocked&&!reconfigure&&!canReview&&<TaskModelReceipt selection={batch.model_selection} snapshot={batch.model_snapshot} actual={{media:actualModel(batch.media_provider)}}/>}
  {batch?.items.some(item=>item.status==='removed')&&!liveItems.length&&<p className="muted">本批个人观察都已删除。</p>}
  {remove&&<div className="record-delete-box" role="alert">
    <p>{remove.kind==='record'?`删除 ${remove.name} 的观察及其支持行动和展示素材。仍被其他幼儿使用的共享素材会保留。`:
      remove.kind==='hide'?'从本班任务看板移除这批任务。已归档故事仍在成长档案，未归档故事仍可从观察记录打开。':
      `删除本批未归档任务、${liveItems.filter(item=>item.observation).length} 份草稿和本批素材。`}</p>
    <div className="button-row"><button className="button" disabled={busy} onClick={()=>setRemove(null)}>取消</button>
      <button className="button danger" disabled={busy} onClick={confirmRemove}>{remove.kind==='hide'?'确认移除':'确认删除'}</button></div>
  </div>}
  </div>
  <div className="dialog-footer batch-footer"><span>{busy?label||'正在保存…':active?'后台处理中':canReview?'修改后，一次确认本批选中的完整结果':hasVideo?'全片观察按时间点核对':'对应对象后自动整理'}</span>
   {canEdit&&batch&&!active&&!remove&&<button className="text-button danger" disabled={busy}
     onClick={()=>setRemove({kind:confirmedCount?'hide':'batch',id:batch.id,version:batch.version})}>
     {confirmedCount?'从看板移除本批':'删除本批任务'}
   </button>}
   {canEdit&&!active&&(!batch||batch.stage==='draft')&&!canReview&&<button className="button primary" disabled={busy||recording||(!notes.trim()&&!files.length&&!batch?.media.length)} onClick={createAndPrepare}>{busy?<Loader2 className="spin" size={16}/>:<FileUp size={16}/>}{hasVideo?'上传并分析完整视频':'处理素材并对应姓名'}</button>}
  {canEdit&&batch&&!active&&!canReview&&batch.stage==='mapping'&&batch.media.every(m=>m.status==='ready')&&<button className="button primary" disabled={busy||!childIds.length||missingIds.length>0} onClick={generate}><Users size={17}/>{hasVideo ? "用整段视频生成学习故事" : `AI分别生成 ${childIds.length}份`}</button>}
   {allArchived&&!active&&<button className="button primary" onClick={onClose}><Check size={16}/>完成并返回工作台</button>}
   {canEdit&&canReview&&!allArchived&&!active&&<div className="batch-actions"><button className="button" disabled={busy||!batch?.items.some(i=>i.status==='review')} onClick={()=>approve(false)}>保存草稿</button><button className="button primary" disabled={busy||!selected.length} onClick={()=>approve(true)}>{busy?<Loader2 className="spin" size={16}/>:<Check size={17}/>}确认并归档本批（{selected.length}）</button></div>}
  </div>
 </Dialog>;
}

function EvidenceStatus({item}:{item:BatchItem}){
 const diagnostic=item.diagnostic;
 if(item.status==='failed'||!diagnostic)return <p>{item.child_name} · {item.error}</p>;
 const detail={
  ready:'行为证据已用于这份学习故事。',
  unmapped:'尚未对应画面人物。请点选清楚的画面并对应姓名。',
  short_video:diagnostic.can_supplement?'可用画面较少，可以从对应时间附近补采。':
   '可连续对应的画面较少。请在关键帧中选择该幼儿动作清楚的片段，或补充教师观察。',
  no_events:'模型暂未提取到可核对的行为。可以重新取证，或补充教师看到的动作。',
 }[diagnostic.reason];
 return <div className="batch-evidence-diagnostic">
   <strong>{item.child_name}</strong>
   <p>已对应 {diagnostic.tracks} 段 · 可用 {diagnostic.usable_frames} 帧
     {diagnostic.supplemental_frames>0&&`（含补采 ${diagnostic.supplemental_frames} 帧）`}
     { ` · 模型收到 ${diagnostic.submitted_frames} 帧 · 提取 ${diagnostic.event_count} 条行为`}</p>
   <p>{detail}</p>
 </div>;
}

function trackCaption(media:Media,person:Person){
 const frames=person.boxes.map(box=>media.frames[box.frame]).filter(Boolean).sort((a,b)=>a.time-b.time);
 if(!frames.length)return '待确认';
 const start=frames[0].time.toFixed(1),end=frames[frames.length-1].time.toFixed(1);
 const count=new Set(frames.filter(frame=>frame.analysis_usable!==false).map(frame=>frame.time)).size;
 return `${start===end?start:`${start}–${end}`} 秒 · ${count} 帧可用`;
}

function MappingMedia({media,children,mapping,onMap,onManual,busy,workOnly,onWork,enrolledMap,canLearn,faceBusy,onRemember}:{media:Media;children:Child[];mapping:Record<string,string>;onMap:(person:string,id:string)=>void;onManual:(frame:number,box:Mask)=>void;busy:boolean;workOnly:boolean;onWork:(value:boolean)=>void;enrolledMap?:Record<string,{aliases:string[];enrolled:boolean}>;canLearn?:boolean;faceBusy?:boolean;onRemember?:(personId:string,childId:string)=>void}){
 const [frame,setFrame]=useState(0);const [focused,setFocused]=useState<string|null>(null);const [drawing,setDrawing]=useState(false);
 const [start,setStart]=useState<{x:number;y:number}|null>(null);const [box,setBox]=useState<Mask|null>(null);
 function point(event:React.PointerEvent<HTMLDivElement>){const r=event.currentTarget.getBoundingClientRect();return{x:Math.max(0,Math.min(1,(event.clientX-r.left)/r.width)),y:Math.max(0,Math.min(1,(event.clientY-r.top)/r.height))};}
 return <section className="batch-media-map"><h4>{media.filename}</h4>
  {media.frames.length>0?<>
   <div className="batch-frame-tabs">{media.frames.map((image,index)=>({image,index})).sort((a,b)=>a.image.time-b.image.time)
    .map(({image,index})=><button className={frame===index?'active':''} key={index} onClick={()=>{setFrame(index);setBox(null);setStart(null);}}>
      {image.time.toFixed(1)}秒{image.supplemental?' · 补采':''}
    </button>)}</div>
   <div className={`batch-map-frame ${drawing?'drawing':''}`} onPointerDown={e=>{if(!drawing)return;e.currentTarget.setPointerCapture(e.pointerId);setStart(point(e));setBox(null);}} onPointerMove={e=>{if(!drawing||!start)return;const end=point(e);setBox({x:Math.min(start.x,end.x),y:Math.min(start.y,end.y),width:Math.abs(end.x-start.x),height:Math.abs(end.y-start.y)});}} onPointerUp={()=>setStart(null)}>
    <img src={submissionView?media.frames[frame].safe_url:media.frames[frame].raw_url} alt="仅在班级内用于对应姓名的原始关键画面" draggable={false}/>
    {media.people.flatMap(p=>p.boxes.filter(b=>b.frame===frame).map((b,i)=>{
     const matchedName=children.find(c=>c.id===mapping[p.id])?.name||'';
     const isAuto=Boolean(p.suggested_child_id&&mapping[p.id]===p.suggested_child_id);
     return <button type="button" disabled={busy||drawing} aria-label={`选择画面人物 ${p.id.split('-').pop()}`}
      onClick={()=>{setFocused(p.id);document.getElementById(`mapping-${p.id}`)?.focus();}}
      className={`batch-person-box ${focused===p.id?'focused':''} ${isAuto?'is-face-matched':''}`} key={`${p.id}-${i}`} style={{left:`${b.box.x*100}%`,top:`${b.box.y*100}%`,width:`${b.box.width*100}%`,height:`${b.box.height*100}%`}}><span>{isAuto?'✦ ':''}{p.id.split('-').pop()} {matchedName}</span></button>;
    }))}
    {box&&<div className="batch-person-box manual" style={{left:`${box.x*100}%`,top:`${box.y*100}%`,width:`${box.width*100}%`,height:`${box.height*100}%`}}/>}
   </div>
   <div className="batch-map-tools"><button className="button" disabled={busy} onClick={()=>{setDrawing(v=>!v);setBox(null);}}><Plus size={15}/>{drawing?'取消框选':'漏检了？手动框选'}</button>{drawing&&box&&box.width>.02&&box.height>.02&&<button className="button primary" disabled={busy} onClick={()=>{onManual(frame,box);setDrawing(false);setBox(null);}}>保存框选</button>}</div>
   {drawing&&<p className="muted">在画面上拖动，框住需要记录的幼儿。</p>}
   <div className="batch-person-list">{media.people.map(p=>{
    const chosenId=mapping[p.id]||'';
    const isAuto=Boolean(p.suggested_child_id&&chosenId===p.suggested_child_id);
    const confPct=p.suggested_confidence?Math.min(99,Math.round(p.suggested_confidence*100)):null;
    const isEnrolled=Boolean(chosenId&&enrolledMap?.[chosenId]?.enrolled);
    return <label key={p.id} className="batch-person-row">
     <button type="button" className="text-button" onClick={()=>setFrame(p.boxes[0].frame)}>{p.id.split('-').pop()} · {trackCaption(media,p)}</button>
     <div className="batch-person-controls">
      {isAuto&&<span className="face-auto-pill"><ScanFace size={12}/> 自动识别{confPct?` ${confPct}%`:''}</span>}
      <select id={`mapping-${p.id}`} aria-label={`${p.id.split('-').pop()}对应幼儿`} value={chosenId} onChange={e=>onMap(p.id,e.target.value)} disabled={busy}><option value="">其他人物 / 不记录</option>{children.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select>
      {canLearn&&chosenId&&onRemember&&(
       <button type="button" className="face-remember-btn" disabled={busy||faceBusy}
        title={isEnrolled?'补充这个角度的特征，让识别更准':'记住 ta 的人脸特征，下次自动认出'}
        onClick={e=>{e.preventDefault();onRemember(p.id,chosenId);}}>
        <UserCheck size={12}/> {isEnrolled?'补充角度':'记住 ta 的脸'}
       </button>
      )}
     </div>
    </label>;
   })}</div>
   {!media.people.length&&media.kind==='image'&&<label className="checkbox"><input type="checkbox" checked={workOnly} onChange={e=>onWork(e.target.checked)}/>这是无人物的作品或材料照片（请在下方选一名幼儿）</label>}
   {!media.people.length&&media.kind==='video'&&<p className="muted">没有识别到可对应的人物，请选择关键画面并手动框选。</p>}
  </>:<><audio src={media.url} controls/><p className="muted">录音将按教师口述材料整理，请在下方指定幼儿；无法确认的说话人不会写入个人引语。</p></>}
 </section>;
}

function ManualRecovery({media,busy,onSave,originals}:{media:Media;busy:boolean;originals?:boolean;onSave:(masks:Mask[][],notes:string)=>void}){
 const [frame,setFrame]=useState(0);const [masks,setMasks]=useState<Mask[][]>(()=>media.frames.map(f=>structuredClone(f.masks)));
 const [start,setStart]=useState<{x:number;y:number}|null>(null);const [draft,setDraft]=useState<Mask|null>(null);const [notes,setNotes]=useState('');
 function point(e:React.PointerEvent<HTMLDivElement>){const r=e.currentTarget.getBoundingClientRect();return{x:Math.max(0,Math.min(1,(e.clientX-r.left)/r.width)),y:Math.max(0,Math.min(1,(e.clientY-r.top)/r.height))};}
 if(originals)return <section className="batch-media-map">
  <h3>补充素材信息 · {media.filename}</h3>
  {media.frames[0]&&!submissionView&&<img src={media.frames[0].raw_url} alt="原始观察画面"/>}
  <label>补充文字<textarea value={notes} onChange={e=>setNotes(e.target.value)}/></label>
  <button className="button primary" disabled={busy} onClick={()=>onSave([],notes)}>继续使用原素材</button>
 </section>;
 return <section className="batch-media-map"><h3>人工补充处理 · {media.filename}</h3><p>自动处理未完成时，可以保留遮挡或拖动框选人脸、姓名等身份信息。本份素材保存后再继续生成。</p>
 {media.frames.length>0&&<><div className="batch-frame-tabs">{media.frames.map((f,i)=><button key={i} onClick={()=>setFrame(i)}>{f.time.toFixed(1)}秒</button>)}</div>
 <div className="batch-map-frame drawing" onPointerDown={e=>{e.currentTarget.setPointerCapture(e.pointerId);setStart(point(e));}} onPointerMove={e=>{if(!start)return;const end=point(e);setDraft({x:Math.min(start.x,end.x),y:Math.min(start.y,end.y),width:Math.abs(start.x-end.x),height:Math.abs(start.y-end.y)});}} onPointerUp={()=>{if(draft&&draft.width>.01&&draft.height>.01)setMasks(v=>v.map((row,i)=>i===frame?[...row,draft]:row));setDraft(null);setStart(null);}}>
 <img src={submissionView?media.frames[frame].safe_url:media.frames[frame].raw_url} alt="人工补充去标识画面" draggable={false}/>{[...masks[frame],...(draft?[draft]:[])].map((m,i)=><div className="privacy-mask" key={i} style={{position:'absolute',left:`${m.x*100}%`,top:`${m.y*100}%`,width:`${m.width*100}%`,height:`${m.height*100}%`,background:'#b6c2b3',pointerEvents:'none'}}/>)}</div>
 <button className="text-button" onClick={()=>setMasks(v=>v.map((m,i)=>i===frame?[]:m))}>清除本张遮挡，重新框选</button></>}
 <label className="batch-notes">补充教师观察文字（选填）<textarea rows={3} value={notes} onChange={e=>setNotes(e.target.value)}/></label>
 <button className="button primary" disabled={busy} onClick={()=>onSave(masks,notes)}>保存本份去标识结果</button></section>;
}
