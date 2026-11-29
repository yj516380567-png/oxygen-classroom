import { useEffect, useRef, useState } from "react";
import {
  Activity,
  BookOpen,
  BookOpenCheck,
  CheckCircle2,
  HeartHandshake,
  Loader2,
  Mic,
  MicOff,
  Paperclip,
  Plus,
  ShieldAlert,
  Sparkles,
  Users,
} from "lucide-react";
import { api, patch, post, submissionView, type Child } from "./api";
import { DualBuddyPanel } from "./DualBuddyPanel";
import {
  CareAnomalyRadarPanel,
  CaseLibraryPanel,
  SeminarPackModal,
  type CareCase,
  type RadarResponse,
  type SeminarPack,
  type StarDraft,
} from "./CareIntelligenceViews";
import "./care.css";

const scenes = ["入托与过渡", "进餐", "午睡与起床", "如厕与清洁", "情绪与安抚", "同伴交往", "游戏与交流", "其他"] as const;
const ages = ["未填写", "0—11个月", "12—23个月", "24—36个月"] as const;
const domainsCatalog = ["社会情感", "认知", "生活", "语言", "动作"] as const;
const fields = [
  ["signals", "可见可听的信号"], ["interpretation", "辅助线索参考"],
  ["action", "建议做法"], ["phrase", "参考话术"], ["followup", "下一次观察"],
] as const;

const quickPrompts = [
  {
    label: "站着不动 · 反复卷窗帘",
    scene: "入托与过渡",
    age: "24—36个月",
    text: "集体听故事环节时，孩子站在窗边不动，反复把窗帘布料卷在身上又松开，眼神时不时偷看大家。",
  },
  {
    label: "进餐转头推碗又摸勺",
    scene: "进餐",
    age: "12—23个月",
    text: "午餐时我递勺过去他立刻转头推碗，停下来两秒后他又自己伸手去抓餐盘边的小勺。",
  },
  {
    label: "换尿不湿踢腿抗拒",
    scene: "如厕与清洁",
    age: "12—23个月",
    text: "区域游戏刚玩到一半抱他去换尿不湿，一躺上护理台就用力踢腿大哭不配合。",
  },
  {
    label: "建构区抢小车要推同伴",
    scene: "同伴交往",
    age: "24—36个月",
    text: "两个孩子同时抓着一辆木头小车不松手，他急得举手想推旁边的同伴。",
  },
];

const syncLabels: Record<string,string> = {
  not_requested: "仅工作台", pending: "待同步", sending: "正在同步", check: "正在读回核对",
  synced: "已同步钉钉", unknown: "同步待核实", failed: "同步未完成",
  unbound: "等待绑定钉钉", invalid: "钉钉字段待核对", paused: "钉钉同步暂停", demo: "体验班仅本机",
};
const memoryLabels: Record<string,string> = {
  ready: "已查询钉钉历史", partial: "部分钉钉历史可读",
  unbound: "钉钉历史未绑定，已查询工作台记录",
  unavailable: "钉钉历史暂不可读，已查询工作台记录",
};
const mediaLabels: Record<string,string> = {
  analyzed: "已分析素材画面", pending_review: "素材已保留，审核副本后可用于生成",
  unavailable: "素材已保留，画面分析暂不可用", demo: "体验班展示书稿参考",
};

export type MemoryRef = {id:string;day:string;kind:string;title:string;source:string;record_id:string;url:string};
type CareMedia = {id:string;kind:"image"|"video";duration:number;url:string;copy_url:string;copy_revision:string;reviewed:boolean};
type MediaEvidence = {id:string;media_id:string;second:number;kind:string;revision?:string};
type Hypothesis = {id:string;label:string;detail:string;check_tip:string};
type Question = {scene:string;age:string;question:string;child_id:string};
type Suggestions = Record<(typeof fields)[number][0],string>;
type Answer = Suggestions & {
  source:string;chapter:string;mode:"ai"|"method"|"urgent";model:string;suggestion_id?:string;
  evidence?:MediaEvidence[];memory?:MemoryRef[];memory_status?:string;media_status?:string;
  domains?:string[];nonverbal_cues?:string[];hypotheses?:Hypothesis[];star?:StarDraft;
  matched_cases?:CareCase[];human_boundary?:string;
};
type Draft = Question & Suggestions & {
  day:string;guidance:string;response:string;reaction:string;suggestion_id?:string;sync?:boolean;
  domains:string[];teacher_intent:string;star:StarDraft;matched_case_ids:string[];
};
type RecordRow = Draft & {
  id:string;version:number;sync_state:string;editable:boolean;allow_retry:boolean;can_resync?:boolean;
  attachments:CareMedia[];evidence:MediaEvidence[];memory:MemoryRef[];reference:string;child_name:string;
  matched_cases?:CareCase[];
};
type RecordPage = {records:RecordRow[];has_more:boolean;sync_setup:string;table_url?:string};
type Mask = {x:number;y:number;width:number;height:number};
type CareSubTab = "evidence" | "radar" | "cases";

const today = () => new Intl.DateTimeFormat("sv-SE",{timeZone:"Asia/Shanghai"}).format(new Date());
const emptyQuestion = ():Question => ({scene:scenes[0],age:ages[0],question:"",child_id:""});
const labelMedia = (media:CareMedia) => media.kind==="image"?"照片":"视频";
const pending = (row:RecordRow) => ["pending","sending","check"].includes(row.sync_state);

export function MemorySources({items,onOpen}: {items:MemoryRef[];onOpen?:(item:MemoryRef)=>void}) {
  if (!items.length) return null;
  return <ul className="care-source-list">{items.map(item=><li key={item.id}>
    <span>{item.day} · {item.title} · {item.source}</span>
    {item.record_id && onOpen && ["observation","care"].includes(item.kind) &&
      <button type="button" className="text-button" onClick={()=>onOpen(item)}>打开记录</button>}
    {item.url&&<a href={item.url} target="_blank" rel="noreferrer">打开钉钉表</a>}
  </li>)}</ul>;
}

function Preview({media,copy=false,second}: {media:CareMedia;copy?:boolean;second?:number}) {
  const url=copy?media.copy_url:media.url;
  return media.kind==="image"?<img className="care-preview" src={url} alt={copy?"审核用照片副本":"照护照片"} loading="lazy"/>:
    <video className="care-preview" src={url+(second!=null?"#t="+second:"")} controls playsInline preload="metadata"/>;
}

function MediaReview({media,onChanged,onError,canEdit}: {
  media:CareMedia;onChanged:(media:CareMedia)=>void;onError:(error:string)=>void;canEdit:boolean;
}) {
  const rawVideo=useRef<HTMLVideoElement>(null);
  const frameArea=useRef<HTMLDivElement>(null);
  const start=useRef<{x:number;y:number}|null>(null);
  const [frame,setFrame]=useState("");
  const [masks,setMasks]=useState<Mask[]>([]);
  const [drawing,setDrawing]=useState<Mask|null>(null);
  const [busy,setBusy]=useState(false);
  const [seen,setSeen]=useState(false);

  const point = (e:React.PointerEvent) => {
    const box=frameArea.current!.getBoundingClientRect();
    return {x:Math.min(1,Math.max(0,(e.clientX-box.left)/box.width)),
      y:Math.min(1,Math.max(0,(e.clientY-box.top)/box.height))};
  };
  function draw(e:React.PointerEvent) {
    if (!start.current) return null;
    const now=point(e),base=start.current;
    return {x:Math.min(base.x,now.x),y:Math.min(base.y,now.y),width:Math.abs(base.x-now.x),height:Math.abs(base.y-now.y)};
  }
  function capture() {
    const video=rawVideo.current;
    if (!video || !video.videoWidth) return;
    video.pause();
    const canvas=document.createElement("canvas");
    canvas.width=video.videoWidth;canvas.height=video.videoHeight;
    canvas.getContext("2d")?.drawImage(video,0,0);
    setFrame(canvas.toDataURL("image/jpeg",.85));
  }
  async function send(path:string,body:unknown) {
    setBusy(true);onError("");
    try { const value=await post<CareMedia>("/care-media/"+media.id+path,body);onChanged(value);setSeen(false); }
    catch(error){onError((error as Error).message);}
    finally{setBusy(false);}
  }

  return <details className="care-media-review">
    <summary>{labelMedia(media)} · {media.reviewed?"副本已审核":media.copy_url?"副本待审核":"原素材已保存"}</summary>
    {canEdit?<div className="care-media-body">
      {media.kind==="video"&&<>
        <video ref={rawVideo} className="care-preview" src={media.url} controls playsInline preload="metadata"/>
        <button type="button" className="button" onClick={capture}>选取当前画面标记遮挡</button>
      </>}
      {(media.kind==="image"||frame)&&<div ref={frameArea} className="care-mask-area"
        onPointerDown={e=>{if(media.reviewed||busy||masks.length>=20)return;start.current=point(e);e.currentTarget.setPointerCapture(e.pointerId);}}
        onPointerMove={e=>{if(start.current)setDrawing(draw(e));}}
        onPointerUp={e=>{const mask=draw(e);start.current=null;setDrawing(null);if(mask&&mask.width>.01&&mask.height>.01)setMasks(list=>[...list,mask]);}}
        onPointerCancel={()=>{start.current=null;setDrawing(null);}}>
        <img src={media.kind==="image"?media.url:frame} alt="原素材，可拖出矩形遮挡" draggable={false}/>
        {[...masks,...(drawing?[drawing]:[])].map((mask,index)=><i key={index} style={{
          left:mask.x*100+"%",top:mask.y*100+"%",width:mask.width*100+"%",height:mask.height*100+"%",
        }}/>)}
      </div>}
      {!media.reviewed&&<div className="button-row">
        <button type="button" className="button" disabled={busy} onClick={()=>void send("/copy",{masks})}>制作审核副本</button>
        {!!masks.length&&<button type="button" className="text-button" onClick={()=>setMasks(previous=>previous.slice(0,-1))}>撤销最后一处遮挡</button>}
      </div>}
      {!media.copy_url&&<small>拖动框选需要遮挡的人脸和姓名。视频遮挡应用到全段，副本会移除声音。</small>}
      {media.copy_url&&<div className="care-copy">
        <Preview media={media} copy/>
        {media.reviewed?
          <button type="button" className="button" disabled={busy} onClick={()=>void send("/review",{revision:media.copy_revision,reviewed:false})}>撤回副本审核</button>:
          <>
            <label className="care-inline"><input type="checkbox" checked={seen} onChange={e=>setSeen(e.target.checked)}/>我已核对整份副本，确认可用于智能分析和本班钉钉表</label>
            <button type="button" className="button primary" disabled={!seen||busy} onClick={()=>void send("/review",{revision:media.copy_revision,reviewed:true})}>审核通过</button>
          </>}
      </div>}
    </div>:<Preview media={media}/>}
  </details>;
}

export function ResponsiveCare({
  classId,
  children,
  canEdit,
  admin,
  initialRecord,
  onSource,
  originals = false,
  onJumpDaily,
  onJumpGrowth,
  onJump3D,
}: {
  classId: string;
  children: Child[];
  canEdit: boolean;
  admin: boolean;
  initialRecord?: string;
  originals?: boolean;
  onSource?: (entry: MemoryRef) => void;
  onJumpDaily?: () => void;
  onJumpGrowth?: () => void;
  onJump3D?: () => void;
}) {
  const [subTab, setSubTab] = useState<CareSubTab>("evidence");
  const [question, setQuestion] = useState(emptyQuestion);
  const [media, setMedia] = useState<CareMedia[]>([]);
  const [draftMedia, setDraftMedia] = useState<CareMedia[]>([]);
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [confirmedIntent, setConfirmedIntent] = useState("");
  const [selectedDomains, setSelectedDomains] = useState<string[]>([]);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [editing, setEditing] = useState<RecordRow | null>(null);
  const [records, setRecords] = useState<RecordRow[]>([]);
  const [setup, setSetup] = useState("");
  const [table, setTable] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const [focus, setFocus] = useState(initialRecord || "");
  const [working, setWorking] = useState("");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [confirmRetry, setConfirmRetry] = useState("");
  const [radar, setRadar] = useState<RadarResponse | null>(null);
  const [radarLoading, setRadarLoading] = useState(false);
  const [seminarPack, setSeminarPack] = useState<SeminarPack | null>(null);
  const [seminarBusy, setSeminarBusy] = useState(false);
  const [dictating, setDictating] = useState(false);
  const speechRef = useRef<any>(null);
  const key = useRef(crypto.randomUUID());
  const editor = useRef<HTMLFormElement>(null);
  const query = "class_id=" + encodeURIComponent(classId);
  const allowed = children.filter(child => child.consent && !child.withdrawn);
  const hasInput = question.question.trim().length >= 3 || !!media.length;

  async function refresh(offset = 0, signal?: AbortSignal) {
    const filtering = (waiting ? "&waiting=true" : "") + (focus ? "&record_id=" + encodeURIComponent(focus) : "");
    const response = await api<RecordPage>("/care?" + query + filtering + "&offset=" + offset, { signal });
    if (signal?.aborted) return;
    setRecords(previous => offset ? [...previous, ...response.records.filter(row => !previous.some(item => item.id === row.id))] : response.records);
    setSetup(response.sync_setup);
    setTable(response.table_url || "");
    setHasMore(response.has_more);
    setLoaded(true);
  }

  async function refreshRadar(signal?: AbortSignal) {
    setRadarLoading(true);
    try {
      const data = await api<RadarResponse>("/care/radar?" + query + "&days=7", { signal });
      if (!signal?.aborted) setRadar(data);
    } catch (e) {
      if (!signal?.aborted) setError((e as Error).message);
    } finally {
      if (!signal?.aborted) setRadarLoading(false);
    }
  }

  useEffect(() => {
    const controller = new AbortController();
    void refresh(0, controller.signal).catch(e => { if (!controller.signal.aborted) setError(e.message); });
    return () => controller.abort();
  }, [classId, waiting, focus]);

  useEffect(() => {
    const controller = new AbortController();
    void refreshRadar(controller.signal);
    return () => controller.abort();
  }, [classId]);

  const hasPending = records.some(pending);
  useEffect(() => {
    if (!hasPending) return;
    const controller = new AbortController();
    const timer = window.setInterval(() => void refresh(0, controller.signal).catch(() => {}), 3500);
    return () => { clearInterval(timer); controller.abort(); };
  }, [classId, waiting, focus, hasPending]);

  useEffect(() => {
    return () => {
      try { speechRef.current?.stop?.(); } catch {}
    };
  }, []);

  function toggleVoiceDictation() {
    if (dictating) {
      try { speechRef.current?.stop?.(); } catch {}
      setDictating(false);
      return;
    }
    const SpeechRec = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SpeechRec) {
      setError("当前浏览器暂不支持在线语音转写，可直接打字或上传录音/视频素材。");
      return;
    }
    try {
      const rec = new SpeechRec();
      rec.lang = "zh-CN";
      rec.continuous = true;
      rec.interimResults = false;
      rec.onresult = (event: any) => {
        const transcript = Array.from(event.results)
          .slice(event.resultIndex)
          .map((r: any) => r[0]?.transcript || "")
          .join("");
        if (transcript.trim()) {
          setQuestion(cur => ({
            ...cur,
            question: cur.question ? `${cur.question}${cur.question.endsWith("。") ? "" : "，"}${transcript.trim()}` : transcript.trim(),
          }));
        }
      };
      rec.onerror = () => {
        setDictating(false);
      };
      rec.onend = () => {
        setDictating(false);
      };
      speechRef.current = rec;
      rec.start();
      setDictating(true);
      setError("");
      setMessage("正在语音速记，口述当时看见的动作或声音，再次点击按钮即可结束。");
    } catch {
      setDictating(false);
      setError("无法启动麦克风语音速记，请检查浏览器麦克风权限。");
    }
  }

  function changeQuestion(values: Partial<Question>) {
    if (values.child_id !== undefined && values.child_id !== question.child_id) setMedia([]);
    setQuestion(current => ({ ...current, ...values }));
    setAnswer(null);
    setConfirmedIntent("");
    setSelectedDomains([]);
  }

  function changedMedia(asset: CareMedia, inDraft = false) {
    const setter = inDraft ? setDraftMedia : setMedia;
    setter(values => values.map(value => value.id === asset.id ? asset : value));
    setMedia(values => values.map(value => value.id === asset.id ? asset : value));
    setRecords(values => values.map(row => ({ ...row, attachments: row.attachments.map(value => value.id === asset.id ? asset : value) })));
    if (records.some(row => row.attachments.some(value => value.id === asset.id))) void refresh().catch(() => {});
  }

  async function add(files: File[], inDraft = false) {
    const child = inDraft ? draft?.child_id : question.child_id;
    const current = inDraft ? draftMedia : media;
    if (!child) { setError("请选择幼儿后再添加素材"); return; }
    if (current.length + files.length > 6) { setError("每条照护记录最多添加6份照片或视频"); return; }
    setWorking("upload"); setError("");
    try {
      for (const file of files) {
        const form = new FormData();
        form.set("file", file);
        const value = await api<CareMedia>("/care-media?" + query + "&child_id=" + encodeURIComponent(child), { method: "POST", body: form });
        (inDraft ? setDraftMedia : setMedia)(previous => previous.some(item => item.id === value.id) ? previous : [...previous, value]);
      }
      if (!inDraft) setAnswer(null);
    } catch (e) { setError((e as Error).message); }
    finally { setWorking(""); }
  }

  async function ask() {
    if (!hasInput || !question.child_id) return;
    setWorking("ask"); setError(""); setMessage("");
    try {
      const res = await post<Answer>("/care/ask", { class_id: classId, ...question, media_ids: media.map(item => item.id) });
      setAnswer(res);
      setSelectedDomains(res.domains || []);
      setConfirmedIntent("");
    } catch (e) { setError((e as Error).message); }
    finally { setWorking(""); }
  }

  function toggleDomain(tag: string, inDraft = false) {
    if (inDraft) {
      if (!draft) return;
      const cur = draft.domains || [];
      const next = cur.includes(tag) ? cur.filter(x => x !== tag) : [...cur, tag].slice(0, 3);
      changeDraft({ domains: next });
    } else {
      setSelectedDomains(cur => cur.includes(tag) ? cur.filter(x => x !== tag) : [...cur, tag].slice(0, 3));
    }
  }

  function startRecord() {
    key.current = crypto.randomUUID();
    setFocus(""); setEditing(null); setConfirmDelete(false); setError(""); setMessage("");
    setDraftMedia(media);
    const guidance = answer ? [answer.source, answer.chapter].filter(Boolean).join(" · ") : "";
    const activeDomains = selectedDomains.length ? selectedDomains : (answer?.domains || []);
    const starDraft: StarDraft = {
      s: answer?.star?.s || `${question.scene}（${question.age}）：${question.question}`,
      t: confirmedIntent
        ? `可见信号：${answer?.signals || question.question}；教师确认意图：${confirmedIntent}`
        : answer?.star?.t || "",
      a: answer?.star?.a || answer?.action || "",
      r: answer?.star?.r || "",
    };
    setDraft({
      ...question,
      day: today(),
      signals: answer?.signals || "",
      interpretation: answer?.interpretation || "",
      action: answer?.action || "",
      phrase: answer?.phrase || "",
      followup: answer?.followup || "",
      guidance,
      response: "",
      reaction: "",
      suggestion_id: answer?.suggestion_id,
      domains: activeDomains,
      teacher_intent: confirmedIntent,
      star: starDraft,
      matched_case_ids: (answer?.matched_cases || []).map(c => c.id),
    });
    requestAnimationFrame(() => editor.current?.scrollIntoView({ block: "nearest", behavior: "smooth" }));
  }

  function editRecord(row: RecordRow) {
    setEditing(row);
    setDraft({
      ...row,
      child_id: row.child_id || "",
      domains: row.domains || [],
      teacher_intent: row.teacher_intent || "",
      star: row.star || {},
      matched_case_ids: row.matched_case_ids || [],
    });
    setDraftMedia(row.attachments);
    setConfirmDelete(false); setError(""); setMessage("");
    requestAnimationFrame(() => editor.current?.scrollIntoView({ block: "nearest", behavior: "smooth" }));
  }

  const changeDraft = (values: Partial<Draft>) => setDraft(current => current && ({ ...current, ...values }));

  async function save() {
    if (!draft || working) return;
    setWorking("save"); setError(""); setMessage("");
    try {
      const body = { ...draft, child_id: draft.child_id || null, media_ids: draftMedia.map(item => item.id), class_id: classId };
      const row = editing
        ? await patch<RecordRow>("/care/" + editing.id, { ...body, version: editing.version })
        : await post<RecordRow>("/care", { ...body, request_key: key.current });
      setRecords(current => waiting && row.reaction ? current.filter(item => item.id !== row.id) : [row, ...current.filter(item => item.id !== row.id)]);
      if (!editing) {
        setQuestion({ ...emptyQuestion(), child_id: question.child_id, scene: question.scene, age: question.age });
        setMedia([]);
        setAnswer(null);
        setConfirmedIntent("");
        setSelectedDomains([]);
      }
      setDraft(null); setEditing(null);
      setMessage(row.reaction ? "已保存照护记录（含五类初筛与教师意图确认）。" : "已保存，可稍后在「待补幼儿回应」里补记孩子反应。");
      await Promise.all([refresh().catch(() => {}), refreshRadar().catch(() => {})]);
    } catch (e) { setError((e as Error).message); }
    finally { setWorking(""); }
  }

  async function remove() {
    if (!editing) return;
    setWorking("delete"); setError("");
    try {
      await api("/care/" + editing.id + "?" + query + "&version=" + editing.version, { method: "DELETE" });
      setDraft(null); setEditing(null); setConfirmDelete(false); setFocus("");
      setMessage("已移除工作台记录，钉钉副本进入撤回核对。");
      await Promise.all([refresh(), refreshRadar()]);
    } catch (e) { setError((e as Error).message); }
    finally { setWorking(""); }
  }

  async function check(row: RecordRow, retry = false, resync = false) {
    setWorking("check"); setError(""); setConfirmRetry("");
    try { await post("/table-sync/care/" + row.id + (resync ? "/resync" : "/check?retry=" + retry), {}); await refresh(); }
    catch (e) { setError((e as Error).message); }
    finally { setWorking(""); }
  }

  async function openSeminarPack(payload: {
    record_id?: string;
    child_id?: string;
    scene?: string;
    age?: string;
    question?: string;
    signals?: string;
    teacher_intent?: string;
    action?: string;
    response?: string;
    reaction?: string;
    followup?: string;
    domains?: string[];
  }) {
    setSeminarBusy(true); setError("");
    try {
      const pack = await post<SeminarPack>("/care/seminar-pack", {
        class_id: classId,
        ...payload,
      });
      setSeminarPack(pack);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSeminarBusy(false);
    }
  }

  function picker(inDraft: boolean) {
    const hasChild = Boolean(inDraft ? draft?.child_id : question.child_id);
    const disabled = !!working || !canEdit || !hasChild;
    return <div className="care-upload">
      <label className={`care-upload-btn ${disabled ? "disabled" : ""}`}>
        <Paperclip size={15} />
        <span>{working === "upload" ? "正在上传素材…" : "添加照片或视频"}</span>
        <input type="file" multiple accept="image/jpeg,image/png,image/webp,video/*"
          disabled={disabled}
          onChange={event => { void add(Array.from(event.target.files || []), inDraft); event.target.value = ""; }} />
      </label>
      {!inDraft && canEdit && (
        <button
          type="button"
          className={`button ${dictating ? "primary" : ""}`}
          disabled={!!working}
          onClick={toggleVoiceDictation}
        >
          {dictating ? <MicOff size={15} /> : <Mic size={15} />}
          {dictating ? "停止语音速记" : "语音速记"}
        </button>
      )}
      {canEdit && !hasChild && <small className="care-upload-hint">请先选择幼儿后添加素材</small>}
    </div>;
  }

  function assets(list: CareMedia[], inDraft = false, removable = false) {
    return <div className="care-attachments">{list.map(asset => <div key={asset.id}>
      {submissionView ? (asset.copy_url && <Preview media={asset} copy />) : originals ?
        <details><summary>{labelMedia(asset)}</summary><Preview media={asset} /></details> :
        <MediaReview media={asset} canEdit={canEdit} onChanged={value => changedMedia(value, inDraft)} onError={setError} />}
      {removable && <button type="button" className="text-button" onClick={() => { (inDraft ? setDraftMedia : setMedia)(items => items.filter(i => i.id !== asset.id)); if (!inDraft) setAnswer(null); }}>从本记录移除{labelMedia(asset)}</button>}
    </div>)}</div>;
  }

  function evidence(items: MediaEvidence[], list: CareMedia[]) {
    return items.length > 0 && <div className="care-evidence">{items.map(item => {
      const asset = list.find(value => value.id === item.media_id);
      const sameCopy = !!asset?.copy_url && (submissionView || !!item.revision && item.revision === asset.copy_revision);
      return asset && (!submissionView || sameCopy) && <details key={item.id}><summary>{labelMedia(asset)} {item.second ? item.second + " 秒" : "观察依据"}</summary>
        <Preview media={asset} copy={sameCopy} second={item.second} /></details>;
    })}</div>;
  }

  const childOptions = () => <><option value="">请选择幼儿</option>{allowed.map(child => <option key={child.id} value={child.id}>{child.name}</option>)}</>;
  const alertCount = radar?.summary.alert_children ?? 0;

  return <section className="care-workbench" aria-label="托班回应性照护">
    {/* 顶部三视图切换 + 人机边界宣言 */}
    <div className="care-mode-bar">
      <div className="care-subtabs" role="tablist" aria-label="回应性照护核心场景">
        <button
          type="button"
          role="tab"
          aria-selected={subTab === "evidence"}
          className={subTab === "evidence" ? "active" : ""}
          onClick={() => setSubTab("evidence")}
        >
          <HeartHandshake size={15} />
          循证观察与 STAR
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={subTab === "radar"}
          className={subTab === "radar" ? "active" : ""}
          onClick={() => setSubTab("radar")}
        >
          <Activity size={15} />
          异常雷达与离园反馈
          {alertCount > 0 && <span className="care-tab-badge">{alertCount}</span>}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={subTab === "cases"}
          className={subTab === "cases" ? "active" : ""}
          onClick={() => setSubTab("cases")}
        >
          <BookOpenCheck size={15} />
          杭州案例库与五步教研
        </button>
      </div>
      <div className="care-principle-pill" title="高频发生 × 输入可结构化 × 输出仅为草稿或提示">
        <Sparkles size={14} />
        <span>助手负责循证初筛、趋势预警与案例对照 · 意图解读与情感回应归教师</span>
      </div>
    </div>

    {error && <p className="care-feedback care-error" role="alert">{error}</p>}
    {message && <p className="care-feedback" role="status">{message}</p>}

    {subTab === "radar" && (
      <CareAnomalyRadarPanel
        classId={classId}
        radar={radar}
        loading={radarLoading}
        canEdit={canEdit}
        onRefresh={() => void refreshRadar()}
        onJumpDaily={onJumpDaily}
        onJumpGrowth={onJumpGrowth}
        onJump3D={onJump3D}
        onStartCareForChild={(childId, scene, seedText) => {
          setQuestion({ child_id: childId, scene, age: "24—36个月", question: seedText });
          setAnswer(null);
          setSubTab("evidence");
          setMessage("已将异常雷达线索带入「循证观察与 STAR」，可直接生成照护对照与教研包。");
        }}
      />
    )}

    {subTab === "cases" && (
      <CaseLibraryPanel
        classId={classId}
        scenes={scenes}
        seminarBusy={seminarBusy}
        onUseCaseAsQuestion={(c) => {
          const fallbackChild = question.child_id || allowed[0]?.id || "";
          setQuestion({
            child_id: fallbackChild,
            scene: scenes.includes(c.scene as any) ? c.scene : scenes[0],
            age: ages.includes(c.age as any) ? c.age : "24—36个月",
            question: c.behavior_cue,
          });
          setAnswer(null);
          setSubTab("evidence");
          setMessage(`已带入「${c.code}」现场线索，可直接点击「获取循证与 STAR 初稿」演练。`);
        }}
        onGenerateSeminarForCase={(c) => {
          void openSeminarPack({
            scene: c.scene,
            age: ages.includes(c.age as any) ? c.age : "24—36个月",
            question: c.behavior_cue,
            signals: c.behavior_cue,
            teacher_intent: c.decode_note,
            action: c.success_practice,
            domains: c.domains,
          });
        }}
      />
    )}

    {subTab === "evidence" && (
      <>
        <div className="care-top">
          <form className="care-card care-question" onSubmit={event => { event.preventDefault(); void ask(); }}>
            <h2><HeartHandshake size={19} />现场照护速记与循证整理</h2>
            <div className="care-fields">
              <label>幼儿<select value={question.child_id} onChange={e => changeQuestion({ child_id: e.target.value })}
                disabled={!!working || !canEdit}>{childOptions()}</select></label>
              <label>照护情境<select value={question.scene} onChange={e => changeQuestion({ scene: e.target.value })}>{scenes.map(scene => <option key={scene}>{scene}</option>)}</select></label>
              <label>月龄段<select value={question.age} onChange={e => changeQuestion({ age: e.target.value })}>{ages.map(age => <option key={age}>{age}</option>)}</select></label>
            </div>
            {canEdit && (
              <div className="care-chips" aria-label="高频托班非语言情境示例">
                {quickPrompts.map(sample => (
                  <button
                    key={sample.label}
                    type="button"
                    onClick={() => {
                      const cid = question.child_id || allowed[0]?.id || "";
                      setQuestion({ child_id: cid, scene: sample.scene, age: sample.age, question: sample.text });
                      setAnswer(null);
                    }}
                  >
                    + {sample.label}
                  </button>
                ))}
              </div>
            )}
            <label>看见了什么动作、眼神、声音？（支持语音速记、照片或视频）
              <textarea value={question.question} onChange={e => changeQuestion({ question: e.target.value })} rows={4}
                maxLength={1600} disabled={!!working || !canEdit} placeholder="尽量描述可核对的行为事实，如“站着不动”“反复卷窗帘”“递勺时转头推碗”……" />
            </label>
            {canEdit && picker(false)}
            {assets(media, false, true)}
            <div className="button-row">
              <button className="button primary" disabled={!!working || !canEdit || !question.child_id || !hasInput}>
                {working === "ask" && <Loader2 className="spin" size={16} />}
                {working === "ask" ? "正在整理循证与案例" : working === "upload" ? "正在上传素材" : "获取循证与 STAR 初稿"}
              </button>
              {canEdit && !draft && <button type="button" className="button" onClick={startRecord} disabled={!!working || !question.child_id || !hasInput}>
                <Plus size={16} />记入照护档案</button>}
            </div>
          </form>

          <article className={"care-card care-answer" + (answer?.mode === "urgent" ? " care-urgent" : "")} aria-live="polite">
            <header className="care-answer-head">
              <h2>
                循证初筛与案例对照
                {answer && <span className="tag">{answer.mode === "ai" ? "辅助初筛草稿" : answer.mode === "urgent" ? "现场安全优先" : "书稿 + 杭州案例"}</span>}
              </h2>
              {answer && answer.mode !== "urgent" && (
                <button
                  type="button"
                  className="button"
                  disabled={seminarBusy}
                  onClick={() =>
                    void openSeminarPack({
                      child_id: question.child_id || undefined,
                      scene: question.scene,
                      age: question.age,
                      question: question.question,
                      signals: answer.signals,
                      teacher_intent: confirmedIntent,
                      action: answer.action,
                      followup: answer.followup,
                      domains: selectedDomains.length ? selectedDomains : answer.domains,
                    })
                  }
                >
                  {seminarBusy ? <Loader2 className="spin" size={14} /> : <Users size={14} />}
                  生成五步闭环教研包
                </button>
              )}
            </header>

            {answer ? (
              <div className="care-answer-stack">
                {/* 1. 五类初筛标签 + 非语言线索 */}
                <div className="care-screening-bar">
                  <div>
                    <small>五类领域初筛（可点击微调）</small>
                    <div className="care-domain-row">
                      {domainsCatalog.map(tag => {
                        const active = selectedDomains.includes(tag);
                        return (
                          <button
                            key={tag}
                            type="button"
                            className={`care-domain-toggle ${active ? "active" : ""}`}
                            onClick={() => toggleDomain(tag, false)}
                          >
                            {active ? "✓ " : ""}{tag}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                  {!!answer.nonverbal_cues?.length && (
                    <div>
                      <small>提取的非语言行为证据</small>
                      <div className="care-cue-chips">
                        {answer.nonverbal_cues.map(cue => (
                          <span key={cue} className="care-cue-chip">{cue}</span>
                        ))}
                      </div>
                    </div>
                  )}
                </div>

                {/* 2. 显性人机边界：教师意图确认门禁 */}
                {answer.mode !== "urgent" && !!answer.hypotheses?.length && (
                  <div className={`care-intent-gate ${confirmedIntent.trim() ? "confirmed" : ""}`}>
                    <div className="care-intent-head">
                      <strong>
                        {confirmedIntent.trim() ? <CheckCircle2 size={16} /> : <ShieldAlert size={16} />}
                        教师意图确认（不能外包给 AI）
                      </strong>
                      <span className="care-intent-status">
                        {confirmedIntent.trim() ? "教师已确认意图" : "请由老师勾选或写下判断"}
                      </span>
                    </div>
                    <small>{answer.human_boundary}</small>
                    <div className="care-hypothesis-list">
                      {answer.hypotheses.map(h => {
                        const chosen = confirmedIntent.startsWith(h.label);
                        return (
                          <button
                            key={h.id}
                            type="button"
                            className={`care-hypothesis-card ${chosen ? "selected" : ""}`}
                            onClick={() => setConfirmedIntent(`${h.label}：${h.detail}`)}
                          >
                            <b>{h.label}</b>
                            <span>{h.detail}</span>
                            <em>核实提示：{h.check_tip}</em>
                          </button>
                        );
                      })}
                    </div>
                    <label className="care-intent-input">
                      我的最终意图判断（点选上方假设可微调，或直接输入现场观察判断）
                      <textarea
                        rows={2}
                        value={confirmedIntent}
                        onChange={e => setConfirmedIntent(e.target.value)}
                        placeholder="例如：结合他刚才眼神明亮、反复对称折叠窗帘，判断更偏「包裹图式探索」而非困倦。"
                      />
                    </label>
                  </div>
                )}

                {/* 3. 核心回应建议五栏 */}
                <dl>
                  {fields.filter(([k]) => answer[k]).map(([k, label]) => (
                    <div key={k}><dt>{label}</dt><dd>{answer[k]}</dd></div>
                  ))}
                </dl>

                {/* 4. STAR 典型事件初稿 */}
                {answer.star && (answer.star.s || answer.star.t) && (
                  <details className="care-star-details" open>
                    <summary>查看 典型事件结构初稿（可直接归档/教研）</summary>
                    <div className="care-star-grid compact">
                      <div className="care-star-cell"><b>S 情境</b><p>{answer.star.s}</p></div>
                      <div className="care-star-cell"><b>T 线索与意图</b><p>{confirmedIntent ? `教师确认：${confirmedIntent}` : answer.star.t}</p></div>
                      <div className="care-star-cell"><b>A 回应参考</b><p>{answer.star.a}</p></div>
                      <div className="care-star-cell"><b>R 反应与追踪</b><p>{answer.star.r}</p></div>
                    </div>
                  </details>
                )}

                {/* 5. 最相似的杭州/西湖区经典案例对照 */}
                {!!answer.matched_cases?.length && (
                  <details className="care-cases-details" open>
                    <summary>最相似的 {answer.matched_cases.length} 个杭州经典案例（失败 ❌ vs 成功 ✅ 对照）</summary>
                    <div className="care-contrast-list compact">
                      {answer.matched_cases.map(c => (
                        <div key={c.id} className="care-contrast-card mini">
                          <header>
                            <span className="care-case-code">{c.code}</span>
                            <strong>{c.title}</strong>
                            {c.match_reason && <small>{c.match_reason}</small>}
                          </header>
                          <div className="care-contrast-cols">
                            <div className="care-col-fail"><span>❌ 失败做法</span><p>{c.failed_practice}</p></div>
                            <div className="care-col-success"><span>✅ 成功做法</span><p>{c.success_practice}</p></div>
                          </div>
                        </div>
                      ))}
                    </div>
                  </details>
                )}

                {!!answer.media_status && mediaLabels[answer.media_status] && <small>{mediaLabels[answer.media_status]}</small>}
                {evidence(answer.evidence || [], media)}
                {!!answer.memory_status && memoryLabels[answer.memory_status] && <p className="muted">{memoryLabels[answer.memory_status]}</p>}
                <MemorySources items={answer.memory || []} onOpen={onSource} />
                <details><summary><BookOpen size={15} />查看书稿依据</summary><p>{answer.source}<br />{answer.chapter}</p></details>
              </div>
            ) : (
              <p className="care-answer-empty">
                {working === "ask"
                  ? "正在进行五类非语言初筛、STAR 构稿与杭州经典案例检索…"
                  : "输入或口述现场观察片段（也可点选左侧快捷示例），立即获得五类初筛、多假设教师确认卡、STAR 初稿与西湖区失败/成功对照案例。"}
              </p>
            )}
          </article>
        </div>

        {(question.question.trim().length >= 3 || draft) && (
          <DualBuddyPanel
            classId={classId}
            anchorKind={editing ? "care" : "free"}
            anchorId={editing?.id || ""}
            topic={`${draft?.scene || question.scene} · ${(draft?.question || question.question).slice(0, 48)}`}
            childMeta={(() => {
              const cid = draft?.child_id || question.child_id;
              const ch = allowed.find((c) => c.id === cid);
              return ch ? { id: ch.id, name: ch.name, code: ch.code } : null;
            })()}
            evidences={[
              {
                ref: editing ? `#CARE-${editing.id.slice(0, 6).toUpperCase()}` : "#CARE-DRAFT",
                kind: "care",
                id: editing?.id || "draft",
                title: `${draft?.scene || question.scene}（${draft?.age || question.age}）`,
                snippet: draft?.question || question.question || answer?.signals || "",
              },
            ]}
            canEdit={canEdit}
            adoptLabel="结束讨论 · 采纳并写入建议做法"
            onAdopt={({ actions }) => {
              const joined = actions.join("；");
              if (!joined) return;
              if (draft) {
                changeDraft({ action: draft.action ? `${draft.action}\n${joined}` : joined });
              } else {
                key.current = crypto.randomUUID();
                setDraft({
                  ...question,
                  day: today(),
                  signals: answer?.signals || "",
                  interpretation: answer?.interpretation || "",
                  action: joined,
                  phrase: answer?.phrase || "",
                  followup: answer?.followup || "",
                  guidance: answer ? [answer.source, answer.chapter].filter(Boolean).join(" · ") : "双搭子照护研讨",
                  response: "",
                  reaction: "",
                  suggestion_id: answer?.suggestion_id,
                  domains: selectedDomains.length ? selectedDomains : (answer?.domains || []),
                  teacher_intent: confirmedIntent,
                  star: answer?.star || {},
                  matched_case_ids: (answer?.matched_cases || []).map(c => c.id),
                });
              }
              setMessage("已将双搭子采纳建议写入照护「建议做法」，请核对后保存。");
            }}
            notice={(msg, err) => (err ? setError(msg) : setMessage(msg))}
          />
        )}

        {draft && <form ref={editor} className="care-card care-record" onSubmit={event => { event.preventDefault(); void save(); }}>
          <h2>{editing ? "修改照护记录" : "归档照护记录（含五类初筛与意图确认）"}</h2>
          <div className="care-fields">
            <label>幼儿<select value={draft.child_id} disabled={!!editing?.child_id || !!draftMedia.length || !!working}
              onChange={e => changeDraft({ child_id: e.target.value })}>{childOptions()}</select></label>
            <label>日期<input type="date" value={draft.day} required onChange={e => changeDraft({ day: e.target.value })} /></label>
            <label>照护情境<select value={draft.scene} onChange={e => changeDraft({ scene: e.target.value })}>{scenes.map(scene => <option key={scene}>{scene}</option>)}</select></label>
            <label>月龄段<select value={draft.age} onChange={e => changeDraft({ age: e.target.value })}>{ages.map(age => <option key={age}>{age}</option>)}</select></label>
          </div>
          <div>
            <small className="care-field-label">五类领域标签</small>
            <div className="care-domain-row">
              {domainsCatalog.map(tag => (
                <button
                  key={tag}
                  type="button"
                  className={`care-domain-toggle ${draft.domains.includes(tag) ? "active" : ""}`}
                  onClick={() => toggleDomain(tag, true)}
                >
                  {draft.domains.includes(tag) ? "✓ " : ""}{tag}
                </button>
              ))}
            </div>
          </div>
          <label>现场行为描述（事实）<textarea rows={2} value={draft.question} maxLength={1600} onChange={e => changeDraft({ question: e.target.value })} /></label>
          <label>教师确认意图（专业解读 · 由教师判断）
            <textarea rows={2} value={draft.teacher_intent} maxLength={1200}
              placeholder="写下你结合孩子近期状态确认的意图判断（例如：更像包裹图式探索 / 午睡前疲倦安抚）"
              onChange={e => changeDraft({ teacher_intent: e.target.value })} />
          </label>
          <div className="care-fields">{fields.map(([field, label]) => <label key={field}>{label}
            <textarea value={draft[field]} rows={3} maxLength={field === "phrase" ? 800 : 1600}
              onChange={e => changeDraft({ [field]: e.target.value })} /></label>)}
            <label>教师实际做法<textarea value={draft.response} rows={3} maxLength={2000}
              placeholder="可先保存，有空时再补记" onChange={e => changeDraft({ response: e.target.value })} /></label>
            <label>幼儿实际回应<textarea value={draft.reaction} rows={3} maxLength={1600}
              placeholder="可先留空，之后在「待补幼儿回应」里补写" onChange={e => changeDraft({ reaction: e.target.value })} /></label>
          </div>
          {picker(true)}
          {assets(draftMedia, true, true)}
          {draft.guidance && <details><summary>本次参考来源</summary><p>{draft.guidance}</p></details>}
          {(setup === "ready" || setup === "paused") && <label className="care-inline">
            <input type="checkbox" checked={draft.sync ?? true} onChange={e => changeDraft({ sync: e.target.checked })} />同步到本班钉钉表
          </label>}
          {confirmDelete && <p className="care-feedback care-error">移除后，已同步内容也会在钉钉标记撤回。</p>}
          <div className="button-row">
            {confirmDelete ? <button type="button" className="button danger" onClick={() => void remove()} disabled={!!working}>确认移除</button> :
              <button className="button primary" disabled={!!working || (!draftMedia.length && draft.question.trim().length < 3)}>保存照护记录</button>}
            <button type="button" className="button" disabled={!!working} onClick={() => { if (confirmDelete) { setConfirmDelete(false); return; } setDraft(null); setEditing(null); }}>取消</button>
            {editing && !confirmDelete && <button type="button" className="text-button danger" onClick={() => setConfirmDelete(true)}>移除记录</button>}
          </div>
        </form>}

        <section className="care-card care-history">
          <header>
            <div><h2>照护记录档案</h2><small>{setup === "ready" ? "本班钉钉表已绑定" : syncLabels[setup] || "正在读取连接"}</small></div>
            <div className="button-row">{table && <a className="button" href={table} target="_blank" rel="noreferrer">班级钉钉表</a>}
              <button className="button" onClick={() => void refresh().catch(e => setError(e.message))}>刷新</button></div>
          </header>
          <div className="button-row">
            <button type="button" className={"button" + (!waiting && !focus ? " primary" : "")} onClick={() => { setWaiting(false); setFocus(""); }}>全部记录</button>
            <button type="button" className={"button" + (waiting ? " primary" : "")} onClick={() => { setWaiting(true); setFocus(""); }}>待补幼儿回应</button>
          </div>
          {!records.length && <p>{loaded ? (waiting ? "目前没有待补幼儿回应的记录。" : "当前没有照护记录。") : "正在读取记录。"}</p>}
          {records.map(row => <details key={row.id} open={focus === row.id ? true : undefined}>
            <summary>
              <strong>{row.child_name || "未关联幼儿"} · {row.scene}</strong>
              <time>{row.day}</time>
              <span>{row.question || "素材提问"}</span>
              <small>{row.reaction ? "已补幼儿回应" : "待补幼儿回应"} · {syncLabels[row.sync_state] || row.sync_state}</small>
            </summary>
            {!!row.domains?.length && (
              <div className="care-domain-row" style={{ marginTop: 10 }}>
                {row.domains.map(d => <span key={d} className="care-domain-pill">{d}</span>)}
                {row.teacher_intent && <span className="care-intent-pill">✓ 教师已确认意图</span>}
              </div>
            )}
            {row.teacher_intent && (
              <p className="care-record-intent">
                <b>教师确认意图：</b>{row.teacher_intent}
              </p>
            )}
            <dl>{([...fields, ["response", "教师实际做法"], ["reaction", "幼儿实际回应"]] as const).map(([field, label]) => row[field] &&
              <div key={field}><dt>{label}</dt><dd>{row[field]}</dd></div>)}</dl>
            {(row.reference || row.guidance) && <p>{row.reference || row.guidance}</p>}
            <MemorySources items={row.memory} onOpen={onSource} />
            {evidence(row.evidence, row.attachments)}
            {assets(row.attachments)}
            <div className="button-row">
              <button
                type="button"
                className="button"
                disabled={seminarBusy}
                onClick={() => void openSeminarPack({ record_id: row.id })}
              >
                <Users size={14} /> 生成五步闭环教研包
              </button>
              {admin && row.can_resync && <button className="button" disabled={!!working} onClick={() => void check(row, false, true)}>补同步原片</button>}
              {row.editable && canEdit && <button className="button" disabled={!!working} onClick={() => editRecord(row)}>{row.reaction ? "编辑记录" : "补幼儿回应"}</button>}
              {admin && setup === "ready" && row.sync_state === "unknown" && <button className="button" disabled={!!working} onClick={() => void check(row)}>核对钉钉</button>}
              {admin && setup === "ready" && row.sync_state === "failed" && <button className="button" disabled={!!working} onClick={() => void check(row)}>重新同步</button>}
              {admin && row.allow_retry && (confirmRetry === row.id ?
                <button className="button" onClick={() => void check(row, true)}>确认重试</button> :
                <button className="button" onClick={() => setConfirmRetry(row.id)}>核对后重试</button>)}
            </div>
          </details>)}
          {hasMore && <button className="button" onClick={() => void refresh(records.length).catch(e => setError(e.message))}>查看更早记录</button>}
        </section>
      </>
    )}

    {seminarPack && (
      <SeminarPackModal
        pack={seminarPack}
        onClose={() => setSeminarPack(null)}
        onStartRoundtable={onJump3D ? () => {
          setSeminarPack(null);
          onJump3D();
        } : undefined}
      />
    )}
  </section>;
}
