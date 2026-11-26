import {useEffect,useState} from 'react';
import {ArrowRight,CalendarDays,CheckCircle2,Files,Users,Video} from 'lucide-react';
import {api,stageLabels} from './api';

type Overview={class_name:string;class_children:number;declared:null|{started_on:string;teacher_count:number;material_count:number;material_scope:string;reported_by:string;reported_at:string;source_note:string};current_system:{record_count:number;archived_count:number;media_count:number};recent:{id:string;title:string;child_code:string;stage:string;observed_at:string}[]};
export function ApplicationOverview({classId,onOpen,onRecord}:{classId:string;onOpen:(id:string)=>void;onRecord:()=>void}){
 const [value,setValue]=useState<Overview|null>(null);const [error,setError]=useState('');
 useEffect(()=>{api<Overview>(`/application-overview?class_id=${classId}`).then(setValue).catch(e=>setError(e.message));},[classId]);
 if(!value)return <div className="panel">{error||'正在读取应用概览'}</div>;
 const total=value.declared;
 return <div className="application-overview">
  <section className="overview-intro panel"><div><span className="eyebrow">MIYA CLASSROOM · SMART COMPASS</span><h2>{value.class_name}教师专属工作台</h2><p>从观察材料出发，由AI整理完整结果，教师最后一次审核。</p></div><div className="overview-source">应用统计来源<br/><strong>{total?'负责人填报累计':'待负责人填写'}</strong></div></section>
  <div className="overview-metrics">
   <section><CalendarDays size={23}/><span>开始应用</span><strong>{total?total.started_on.replaceAll('-','.'):'待填写'}</strong><small>本次申报起始时间</small></section>
   <section><Users size={23}/><span>参与教师</span><strong>{total?.teacher_count??'待填写'}<em>{total?'人':''}</em></strong><small>负责人填报参与人数</small></section>
   <section><Users size={23}/><span>班级幼儿</span><strong>{value.class_children}<em>名</em></strong><small>当前班级基础资料</small></section>
   <section className="overview-total"><Files size={23}/><span>累计形成材料</span><strong>{total?.material_count??'待填写'}<em>{total?'份':''}</em></strong><small>{total?.material_scope||'统计口径待填写'}</small></section>
  </div>
  <section className="overview-process panel"><span className="eyebrow">教师的日常使用</span><h2>一份素材，也能看见多位孩子</h2><div className="overview-flow">{['上传照片、录音或视频','在画面上对应幼儿姓名','AI分别生成完整记录','修改后整批确认'].map((text,i)=><div key={text}><b>{i+1}</b><span>{text}</span>{i<3&&<ArrowRight size={16}/>}</div>)}</div><div className="overview-capabilities">{['注意 识别 回应','六扇区 12条线索','一名幼儿一份档案','班级教学支持'].map(text=><span key={text}><CheckCircle2 size={15}/>{text}</span>)}</div></section>
  <section className="overview-records panel"><div className="section-title"><div><h2>当前独立工作台中的观察材料</h2><p>已保存{value.current_system.record_count}条观察 · 已接入{value.current_system.media_count}份原始素材</p></div><button className="button" onClick={onRecord}><Video size={16}/>记录一次观察</button></div>{value.recent.map(record=><button className="overview-record" onClick={()=>onOpen(record.id)} key={record.id}><div><strong>{record.title}</strong><span>幼儿{record.child_code} · {stageLabels[record.stage]||record.stage}</span></div><ArrowRight size={18}/></button>)}<p className="overview-stat-note">累计材料采用{total?.reported_by||'负责人'}填报数据，口径为{total?.material_scope||'观察记录与家园日志'}；当前独立工作台记录按本机数据库列示。</p></section>
 </div>;
}
