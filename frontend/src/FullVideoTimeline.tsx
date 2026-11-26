import { useRef } from "react";
import { submissionView } from "./api";
import { actualModel } from "./WorkspaceTools";

export type VideoTimeline = {
  complete: boolean;
  expected: number;
  segments: {
    start: number;
    end: number;
    frames: number[];
    context: string;
    events: { time: number; frame_times: number[]; text: string }[];
    provider?: { model?: string; reasoning_effort?: string };
  }[];
};

export function isVideoFile(file: File) {
  return file.type.startsWith("video/") || /\.(mp4|mov)$/i.test(file.name) || (!file.type && /\.webm$/i.test(file.name));
}

function timeLabel(seconds: number, precision = 0) {
  const scale = 10 ** precision;
  const rounded = Math.round(seconds * scale) / scale;
  const minutes = Math.floor(rounded / 60);
  const remainder = rounded - minutes * 60;
  const suffix = remainder.toFixed(precision).padStart(precision ? precision + 3 : 2, "0");
  return `${minutes}:${suffix}`;
}

export function FullVideoTimeline({name, url, report}: {name: string; url: string; report: VideoTimeline}) {
  const player = useRef<HTMLVideoElement>(null);
  const preview = useRef<HTMLDetailsElement>(null);
  const provider = [...new Set(report.segments.map(segment=>actualModel(segment.provider)).filter(Boolean))].join(" / ");
  const frames = report.segments.reduce((total,segment)=>total+segment.frames.length,0);
  const events = report.segments.reduce((total,segment)=>total+segment.events.length,0);
  function seek(time: number) {
    if (preview.current) preview.current.open = true;
    const video = player.current;
    if (!video) return;
    const position = () => { video.currentTime = time; };
    if (video.readyState) position();
    else video.addEventListener("loadedmetadata", position, {once:true});
  }
  return <section className="video-timeline">
    <header>
      <h3>{name}</h3>
      <p>{report.complete ? "已处理整段时间线" : `已完成 ${report.segments.length}/${report.expected} 个时间区间`} ·
        {frames} 张关键画面 · {events} 条可核对事件{provider && ` · ${provider}`}</p>
    </header>
    {!submissionView&&<details ref={preview}><summary>查看原视频</summary>
      <video ref={player} src={url} controls preload="none" playsInline />
    </details>}
    <ol className="video-timeline-segments">
      {report.segments.map(segment=><li key={segment.start}>
        <h4>{timeLabel(segment.start)}–{timeLabel(segment.end)} <small>{segment.frames.length} 张画面</small></h4>
        {segment.context && <p>{segment.context}</p>}
        {segment.events.length ? <ul>
          {segment.events.map((event,index)=><li key={`${event.time}-${index}`}>
            <button className="text-button" disabled={submissionView} onClick={()=>seek(event.time)} title="跳到这处证据">
              {timeLabel(event.time,1)}
            </button>
            <span>{event.text}</span>
          </li>)}
        </ul> : <p className="muted">{segment.frames.length ? "这一段未提取到明确的行为。" : "这一段没有可用的观察画面。"}</p>}
      </li>)}
    </ol>
  </section>;
}
