import { useBulkRecords } from "./BulkRecords";
import { useEffect, useRef, useState } from "react";
import { actualModel, ModelSelection, TaskModelFields, TaskModelReceipt } from "./WorkspaceTools";
import {
  ArrowRight,
  CheckCircle2,
  FileText,
  Loader2,
  Mic,
  Send,
  ShieldCheck,
  Sparkles,
  Upload,
  Users,
} from "lucide-react";
import { api, post, User } from "./api";
import { Dialog, Empty, Tag } from "./visuals";

type Fields = {
  health: string[];
  health_other: string;
  temperature_morning: string;
  temperature_noon: string;
  emotion: string[];
  emotion_other: string;
  meals: Record<string, { amount: string; service: string; note: string }>;
  sleep_duration: string;
  sleep_state: string[];
  sleep_other: string;
  toilet: string;
  stool_count: number | null;
  activities: string[];
};
type Measurement = "temperature_morning" | "temperature_noon" | "stool_count";
type RecordRow = {
  id: string | null;
  child_id: string;
  name: string;
  code: string;
  version: number;
  attendance: string;
  fields: Fields;
  measurements: Record<Measurement, string>;
  notes: string;
};
type Guardian = {
  id: string;
  name: string;
  relationship: string;
  enabled: boolean;
  verified: boolean;
  version: number;
};
type Family = {
  child_id: string;
  name: string;
  code: string;
  guardians: Guardian[];
};
type Connection = {
  status: string;
  sender: string;
  error: string;
  available: boolean;
  authorization: { user_code?: string; verification_uri?: string };
};
type Document = RecordRow & {
  url: string;
  recipients: Guardian[];
  issues: string[];
};
type Delivery = {
  id: string;
  child_id: string;
  recipient_name: string;
  status: string;
  error: string;
  retryable: boolean;
  attempts: number;
};
type Batch = {
  id: string;
  class_id: string;
  day: string;
  teacher_id: string;
  version: number;
  review_hash: string;
  status: string;
  resend: boolean;
  deliveries: Delivery[];
  snapshot: {
    documents: Document[];
    absent: string[];
    blockers: string[];
    teacher_name: string;
    resend_reason?: string;
    selected_child_ids?: string[] | null;
  };
};
type Extraction = {
  extraction_id: string;
  day: string;
  original: string;
  versions?: Record<string, number>;
  summary?: { present: number; absent: number };
  model_selection?: ModelSelection;
  model_snapshot?: ModelSelection;
  model_used?: string;
  effort_used?: string;
  updates: {
    child_id: string;
    name: string;
    evidence: string;
    fields: Partial<Fields>;
    attendance: string | null;
    attendance_source?: "teacher" | "default" | "saved";
    preview_fields?: Fields;
    prefills?: Partial<Record<Measurement, string | number>>;
    notes: string;
  }[];
  questions: string[];
};
type Voice = {
  id: string;
  status: string;
  segments: { start: number; end: number; text: string }[];
  url?: string;
  error?: string;
  created_at?: string;
};
type Props = {
  classId: string;
  user: User;
  view: "daily" | "logs";
  initialDay?: string;
  onNavigate: (page: "home" | "daily" | "logs") => void;
  onObservation: (id: string) => void;
  notice: (message: string, error?: boolean) => void;
};
const labels: Record<string, string> = {
  review: "待审核",
  approved: "已审核",
  queued: "排队中",
  sending: "发送中",
  sent: "发送成功",
  partial: "待处理",
  superseded: "内容已更新",
  history: "历史草稿",
  pending: "待发送",
  inflight: "发送中",
  submitted: "已受理",
  unknown: "状态待核实",
  failed: "失败",
  duplicate: "同日已处理",
};
const measurements: [Measurement, string][] = [
  ["temperature_morning", "晨检体温"],
  ["temperature_noon", "午检体温"],
  ["stool_count", "大便次数"],
];
const today = () =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
const choices = {
  health: ["正常", "咳嗽", "腹泻", "呕吐", "其他"],
  emotion: ["愉悦", "兴奋", "伤心", "焦虑", "哭闹", "其他"],
  sleep_state: ["安稳", "入睡困难", "翻来覆去", "睡中哭闹", "出汗过多", "磨牙"],
  activities: [
    "对活动有兴趣并积极主动参与各种活动",
    "愿意在老师陪同下参与一部分活动",
    "遇到困难能主动向同伴或老师求助",
    "乐意用语言表述活动相关的问题，并尝试解决问题",
  ],
};

export function DailyWorkbench({
  classId,
  user,
  view,
  initialDay,
  onNavigate,
  onObservation,
  notice,
}: Props) {
  const [day, setDay] = useState(() => initialDay || today());
  const [modelSelection, setModelSelection] = useState<ModelSelection>({});
  useEffect(() => { if (initialDay) setDay(initialDay); }, [initialDay]);
  const [records, setRecords] = useState<RecordRow[]>([]);
  const [selectedIds, setSelectedIds] = useState<string[] | null>(null);
  const loadSequence = useRef(0);
  const [families, setFamilies] = useState<Family[]>([]);
  const [batches, setBatches] = useState<Batch[]>([]);
  const [connection, setConnection] = useState<Connection | null>(null);
  const [selected, setSelected] = useState<RecordRow | null>(null);
  const [batch, setBatch] = useState<Batch | null>(null);
  const [text, setText] = useState("");
  const [extraction, setExtraction] = useState<Extraction | null>(null);
  const [busy, setBusy] = useState("");
  const [voice, setVoice] = useState<Voice | null>(null);
  const [recording, setRecording] = useState(false);
  const [showFamilies, setShowFamilies] = useState(false);
  const [loadError, setLoadError] = useState("");
  const recorder = useRef<MediaRecorder | null>(null);
  const mediaStream = useRef<MediaStream | null>(null);
  const recordingTimeout = useRef<ReturnType<typeof setTimeout> | null>(null);
  const active = useRef(true);
  const fileInput = useRef<HTMLInputElement>(null);
  async function load() {
    const sequence = ++loadSequence.current;
    try {
      const [rows, familyRows, batchRows, state, voices] = await Promise.all([
        api<RecordRow[]>(`/daily/records?class_id=${classId}&day=${day}`),
        api<Family[]>(`/daily/guardians?class_id=${classId}`),
        api<Batch[]>(`/daily/batches?class_id=${classId}`),
        api<Connection>("/daily/connection"),
        api<Voice[]>(`/daily/voices?class_id=${classId}`),
      ]);
      if (!active.current || sequence !== loadSequence.current) return;
      setRecords(rows);
      setSelectedIds((previous) => previous ?? rows.map((row) => row.child_id));
      setFamilies(familyRows);
      setBatches(batchRows);
      setConnection(state);
      setVoice((previous) => previous || voices[0] || null);
      setLoadError("");
    } catch (error) {
      setLoadError((error as Error).message);
    }
  }
  useEffect(() => {
    active.current = true;
    load();
    return () => {
      active.current = false;
    };
  }, [classId, day]);
  useEffect(
    () => () => {
      if (recordingTimeout.current) clearTimeout(recordingTimeout.current);
      if (recorder.current?.state === "recording") recorder.current.stop();
      mediaStream.current?.getTracks().forEach((track) => track.stop());
    },
    [],
  );
  useEffect(() => {
    if (connection?.status !== "authorizing") return;
    const timer = setInterval(
      () =>
        api<Connection>("/daily/connection")
          .then(setConnection)
          .catch(() => {}),
      2000,
    );
    return () => clearInterval(timer);
  }, [connection?.status]);
  useEffect(() => {
    if (!voice || !["queued", "processing"].includes(voice.status)) return;
    const timer = setInterval(
      () =>
        api<Voice>(`/daily/voice/${voice.id}`)
          .then(setVoice)
          .catch(() => {}),
      2000,
    );
    return () => clearInterval(timer);
  }, [voice?.id, voice?.status]);
  useEffect(() => {
    if (!batches.some((item) => ["queued", "sending"].includes(item.status)))
      return;
    const timer = setInterval(load, 2500);
    return () => clearInterval(timer);
  }, [
    batches.some((item) => ["queued", "sending"].includes(item.status)),
    day,
  ]);
  const bulkDaily = useBulkRecords({
    classId, day, entries:records.filter(row=>row.version>0).map(row=>({
      id:row.child_id, version:row.version, kind:"daily", label:`${day} · ${row.name}`,
    })), action:"批量清空实录", impact:"所选幼儿的当天实录清空，出勤恢复待确认。已发送日志的回执仍可查看。",
    refresh:()=>load(), notice, disabled:!!busy,
  });

  async function task(name: string, action: () => Promise<void>) {
    setBusy(name);
    try {
      await action();
    } catch (error) {
      notice((error as Error).message, true);
    } finally {
      setBusy("");
    }
  }
  async function uploadVoice(file: File) {
    await task("正在保存录音", async () => {
      const form = new FormData();
      form.append("file", file);
      setVoice(
        await api<Voice>(`/daily/voice?class_id=${classId}`, {
          method: "POST",
          body: form,
        }),
      );
    });
  }
  async function recordVoice() {
    if (recording) {
      recorder.current?.stop();
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      mediaStream.current = stream;
      const mime = ["audio/webm;codecs=opus", "audio/mp4"].find((type) =>
        MediaRecorder.isTypeSupported(type),
      );
      const value = new MediaRecorder(
        stream,
        mime ? { mimeType: mime } : undefined,
      );
      const chunks: BlobPart[] = [];
      recorder.current = value;
      value.ondataavailable = (event) => {
        if (event.data.size) chunks.push(event.data);
      };
      value.onstop = () => {
        stream.getTracks().forEach((track) => track.stop());
        if (recordingTimeout.current) clearTimeout(recordingTimeout.current);
        setRecording(false);
        if (active.current && chunks.length)
          uploadVoice(
            new File(
              chunks,
              `班况录音.${value.mimeType.includes("mp4") ? "m4a" : "webm"}`,
              { type: value.mimeType },
            ),
          );
      };
      value.start(1000);
      setRecording(true);
      recordingTimeout.current = setTimeout(() => {
        if (value.state === "recording") value.stop();
      }, 178000);
    } catch {
      notice("请允许使用麦克风，也可以上传录音文件", true);
    }
  }
  async function openLogBatch(logDay: string, childIds: string[] | null, resend = false, reason = "") {
    setBatch(await post<Batch>("/daily/batches", {
      class_id: classId,
      day: logDay,
      request_key: crypto.randomUUID(),
      resend,
      reason,
      child_ids: childIds,
    }));
    await load();
  }
  async function generate(resend = false, reason = "") {
    await task("正在生成原版日志", () => openLogBatch(day, selectedIds, resend, reason));
  }
  async function applyLogDraft(previewWord = false) {
    if (!extraction) return;
    await task("保存已核对草稿", async () => {
      const versions = extraction.versions ?? Object.fromEntries(records.map((row) => [row.child_id, row.version]));
      setRecords(await post<RecordRow[]>(`/daily/extractions/${extraction.extraction_id}/apply`, { versions }));
      setExtraction(null);
      notice("已采纳生活观察日志草稿");
      if (previewWord) await openLogBatch(extraction.day, null);
    });
  }
  const present = records.filter((row) => row.attendance === "present").length;
  const unconfirmed = records.filter((row) => row.attendance === "unconfirmed").length;
  const selectedCount = records.filter((row) => selectedIds?.includes(row.child_id) ?? true).length;
  const missing = records.filter(
    (row) =>
      row.attendance === "present" &&
      Object.values(row.measurements).includes("pending"),
  ).length;
  if (loadError)
    return (
      <section className="panel daily-error">
        <p>{loadError}</p>
        <button className="button" onClick={load}>
          重新加载
        </button>
      </section>
    );
  return (
    <div className="daily-workbench">
      <div className="daily-entries">
        <button
          className={view === "daily" ? "selected" : ""}
          onClick={() => onNavigate("daily")}
        >
          <span className="entry-icon blue">
            <Users size={21} />
          </span>
          <div>
            <strong>今日班况</strong>
            <small>出勤与生活实录</small>
          </div>
          <ArrowRight size={17} />
        </button>
        <button onClick={() => onNavigate("home")}>
          <span className="entry-icon green">
            <Sparkles size={21} />
          </span>
          <div>
            <strong>儿童观察与成长</strong>
            <small>证据、罗盘与支持</small>
          </div>
          <ArrowRight size={17} />
        </button>
        <button
          className={view === "logs" ? "selected" : ""}
          onClick={() => onNavigate("logs")}
        >
          <span className="entry-icon peach">
            <FileText size={21} />
          </span>
          <div>
            <strong>家园日志</strong>
            <small>预览、核对与发送</small>
          </div>
          <ArrowRight size={17} />
        </button>
      </div>
      {view === "daily" ? (
        <>
          <section className="panel daily-capture">
            <div className="daily-section-head">
              <div>
                <span className="eyebrow">班级一日生活</span>
                <h2>把今天发生的事，先记下来</h2>
                <p>可以先说全班情况，再补充缺勤和个别孩子的变化。</p>
              </div>
              <label>
                记录日期
                <input
                  aria-label="生活记录日期"
                  type="date"
                  disabled={!!busy || recording}
                  value={day}
                  onChange={(event) => setDay(event.target.value)}
                />
              </label>
            </div>
            <textarea
              aria-label="今日班况描述"
              placeholder="例如，某某今天请假，其他小朋友都正常。某某午餐吃了半份，午睡一个小时。"
              value={text}
              onChange={(event) => setText(event.target.value)}
            />
            {voice && (
              <div className="voice-result">
                <b>
                  {voice.status === "ready"
                    ? "转写待核对"
                    : voice.status === "failed"
                      ? "录音已保留"
                      : "本地转写中"}
                </b>
                {voice.created_at && (
                  <p>
                    最近录音{" "}
                    {new Date(voice.created_at).toLocaleString("zh-CN", {
                      timeZone: "Asia/Shanghai",
                    })}
                  </p>
                )}
                {voice.url && <audio controls src={voice.url} />}
                <p className="helper">
                  班况录音作为全班共享记录保存，幼儿退出时清理关联的原录音。
                </p>
                {voice.segments?.map((segment, index) => (
                  <p key={index}>
                    <small>{segment.start.toFixed(1)}秒</small> {segment.text}
                  </p>
                ))}
                {voice.error && <p>{voice.error}</p>}
                {voice.status === "ready" && (
                  <button
                    className="button"
                    onClick={() =>
                      setText((previous) =>
                        `${previous}\n${voice.segments.map((item) => item.text).join("")}`.trim(),
                      )
                    }
                  >
                    加入描述并核对文字
                  </button>
                )}
                {voice.status === "failed" && (
                  <button
                    className="button"
                    onClick={() =>
                      task("重新转写", async () => {
                        await post(`/daily/voice/${voice.id}/retry`, {});
                        setVoice({ ...voice, status: "queued" });
                      })
                    }
                  >
                    重试转写
                  </button>
                )}
              </div>
            )}
            <div className="daily-capture-actions">
              <div>
                <button
                  className={`button ${recording ? "recording" : ""}`}
                  disabled={!!busy}
                  onClick={recordVoice}
                >
                  <Mic size={16} />
                  {recording ? "结束录音" : "说一说"}
                </button>
                <button
                  className="button"
                  disabled={!!busy || recording}
                  onClick={() => fileInput.current?.click()}
                >
                  <Upload size={16} />
                  上传录音
                </button>
                <input
                  ref={fileInput}
                  type="file"
                  accept="audio/*"
                  hidden
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    if (file) uploadVoice(file);
                    event.target.value = "";
                  }}
                />
              </div>
              <button
                className="button primary"
                disabled={!!busy || !text.trim() || recording}
                onClick={() => task("AI正在整理", async () => {
                  const result = await post<Omit<Extraction, "original">>("/daily/extract", {
                    class_id: classId,
                    day,
                    text,
                    class_log: true,
                    model_selection: modelSelection,
                  });
                  setExtraction({ ...result, original: text });
                })}
              >
                {busy === "AI正在整理" ? (
                  <Loader2 size={16} className="spin" />
                ) : (
                  <Sparkles size={16} />
                )}
                整理全班日志草稿
              </button>
            </div>
            <TaskModelFields classId={classId} capability="daily" selection={modelSelection}
              onChange={setModelSelection} disabled={!!busy || user.role==="viewer"}/>
          </section>
          <div className="daily-summary">
            <span>
              <b>{records.length}</b>名幼儿
            </span>
            <span>
              <b>{present}</b>名已确认到园
            </span>
            <span>
              <b>{missing}</b>名有实录待补
            </span>
            <span>
              <b>
                {records.filter((row) => row.attendance === "absent").length}
              </b>
              名缺勤
            </span>
          </div>
          <section className="panel daily-roster">
            <div className="daily-section-head">
              <div>
                <h2>逐人核对生活记录</h2>
                <p>体温和次数以教师实际记录为准，其余默认项同批审核。</p>
              </div>
              <div className="daily-toolbar">
                {records.length > 0 && unconfirmed > 0 ? (
                  <button
                    className="button"
                    disabled={!!busy}
                    onClick={() =>
                      task("确认出勤", async () => {
                        setRecords(
                          await post<RecordRow[]>("/daily/attendance", {
                            class_id: classId,
                            day,
                            versions: Object.fromEntries(
                              records.map((row) => [row.child_id, row.version]),
                            ),
                          }),
                        );
                        notice("已将待确认幼儿标为到园，既有缺勤记录保持不变");
                      })
                    }
                  >
                    {unconfirmed === records.length ? "确认全班到园" : `将待确认标为到园（${unconfirmed}）`}
                  </button>
                ) : records.length > 0 ? (
                  <span className="tag green">
                    {present === records.length ? "全班已确认到园" : `已核对出勤 · 到园 ${present} 名`}
                  </span>
                ) : null}
                <button
                  className="button primary"
                  disabled={!!busy || !present || selectedCount === 0}
                  onClick={() => generate()}
                >
                  <FileText size={16} />
                  生成所选日志（{selectedCount}）
                </button>
              </div>
            </div>
            {["teacher","reviewer","admin"].includes(user.role) && bulkDaily.controls}
            <div className="daily-table-wrap">
              <table className="daily-table">
                <thead>
                  <tr>
                    {bulkDaily.enabled && <th>清空选择</th>}
                    <th>
                      <label className="daily-select-all">
                        <input
                          type="checkbox"
                          ref={(element) => {
                            if (element)
                              element.indeterminate =
                                selectedCount > 0 && selectedCount < records.length;
                          }}
                          aria-label="全选或取消全选本批日志幼儿"
                          checked={records.length > 0 && selectedCount === records.length}
                          onChange={(event) =>
                            setSelectedIds(event.target.checked ? records.map((row) => row.child_id) : [])
                          }
                        />
                        本批选择
                      </label>
                    </th>
                    <th>幼儿</th>
                    <th>出勤</th>
                    <th>晨检</th>
                    <th>午检</th>
                    <th>大便次数</th>
                    <th>生活片段</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {records.map((row) => (
                    <tr key={row.child_id}>
                      {bulkDaily.enabled && <td>{bulkDaily.checkbox(row.child_id)}</td>}
                      <td>
                        <input
                          aria-label={`选择${row.name}生成日志`}
                          type="checkbox"
                          checked={selectedIds?.includes(row.child_id) ?? true}
                          onChange={(event) =>
                            setSelectedIds((previous) =>
                              event.target.checked
                                ? [...(previous || []), row.child_id]
                                : (previous || []).filter(
                                    (id) => id !== row.child_id,
                                  ),
                            )
                          }
                        />
                      </td>
                      <td>
                        <span className="child-code">{row.code}</span>
                        <b>{row.name}</b>
                      </td>
                      <td>
                        <Tag
                          color={
                            row.attendance === "present" ? "green" : "amber"
                          }
                        >
                          {
                            (
                              {
                                present: "到园",
                                absent: "缺勤",
                                unconfirmed: "待确认",
                              } as Record<string, string>
                            )[row.attendance]
                          }
                        </Tag>
                      </td>
                      {measurements.map(([field]) => (
                        <td key={field}>
                          {row.measurements[field] === "measured" ? (
                            `${row.fields[field]}${field === "stool_count" ? "次" : "℃"}`
                          ) : row.measurements[field] === "unmeasured" ? (
                            "未测／未观察"
                          ) : (
                            <span className="pending-text">待补</span>
                          )}
                        </td>
                      ))}
                      <td className="note-cell">{row.notes || "待记录"}</td>
                      <td>
                        <button
                          className="text-button"
                          onClick={() => setSelected(structuredClone(row))}
                        >
                          填写
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      ) : (
        <>
          <section className="panel connection-panel">
            <div>
              <span className="eyebrow">钉钉连接</span>
              <h2>
                <ShieldCheck size={22} />
                本人钉钉连接
              </h2>
              <p>
                发送教师 {connection?.sender || user.name} ·{" "}
                {
                  (
                    {
                      ready: "已连接",
                      disconnected: "待授权",
                      authorizing: "等待本人授权",
                      error: "需要重新授权",
                      expired: "授权已过期",
                    } as Record<string, string>
                  )[connection?.status || "disconnected"]
                }
              </p>
              <p className="helper">
                {connection?.error || "每位教师独立授权后，核验本班家长关系。"}
              </p>
            </div>
            <div className="daily-toolbar">
              <button
                className="button"
                disabled={!!busy}
                onClick={() => setShowFamilies(true)}
              >
                查看家长绑定
              </button>
              <button
                className="button"
                disabled={!!busy || connection?.status !== "ready"}
                onClick={() =>
                  task("正在核验家长", async () => {
                    const result = await post<{ verified: number }>(
                      "/daily/connection/verify",
                      { class_id: classId },
                    );
                    await load();
                    notice(
                      `已核验${result.verified}个家长账号，请重新生成预览`,
                    );
                  })
                }
              >
                核验家长
              </button>
              <button
                className="button primary"
                disabled={
                  !!busy ||
                  !connection?.available ||
                  connection?.status === "authorizing"
                }
                onClick={() =>
                  task("发起本人授权", async () =>
                    setConnection(
                      await post<Connection>("/daily/connection/authorize", {}),
                    ),
                  )
                }
              >
                本人钉钉授权
              </button>
            </div>
            {connection?.status === "authorizing" && (
              <div className="authorization-box">
                <p>请本人在钉钉页面核对学校、账号和授权内容。</p>
                {connection.authorization.user_code && (
                  <strong>{connection.authorization.user_code}</strong>
                )}
                {connection.authorization.verification_uri ? (
                  <a
                    className="button"
                    href={connection.authorization.verification_uri}
                    target="_blank"
                    rel="noreferrer"
                  >
                    打开钉钉授权页
                  </a>
                ) : (
                  <span>正在获取授权入口…</span>
                )}
              </div>
            )}
          </section>
          <section className="panel batch-list">
            <div className="daily-section-head">
              <div>
                <h2>家园日志批次</h2>
                <p>逐人核对附件与收件人，发送后按回执追踪。</p>
              </div>
              <button className="button" onClick={() => onNavigate("daily")}>
                返回今日班况
                <ArrowRight size={16} />
              </button>
            </div>
            {!batches.length ? (
              <Empty
                title="还没有日志批次"
                text="完成今日记录后，生成第一批原版日志。"
              />
            ) : (
              batches.map((item) => (
                <button
                  className="batch-row"
                  key={item.id}
                  onClick={() => setBatch(item)}
                >
                  <span className="batch-icon">
                    <FileText size={23} />
                  </span>
                  <div>
                    <strong>{item.day} 生活观察日志</strong>
                    <p>
                      {item.snapshot.teacher_name} ·{" "}
                      {item.snapshot.documents.length}份附件 · 缺勤
                      {item.snapshot.absent.length}名
                    </p>
                  </div>
                  <Tag color={item.status === "sent" ? "green" : "amber"}>
                    {labels[item.status] || item.status}
                  </Tag>
                  <ArrowRight size={17} />
                </button>
              ))
            )}
          </section>
        </>
      )}
      {busy && (
        <div className="daily-busy" role="status">
          <Loader2 size={16} className="spin" />
          {busy}
        </div>
      )}
      {selected && (
        <RecordEditor
          row={selected}
          busy={!!busy}
          day={day}
          canEdit={["teacher","reviewer","admin"].includes(user.role)}
          onClose={() => setSelected(null)}
          onClear={(row) =>
            task("清空本日实录", async () => {
              await api(`/daily/records/${row.child_id}?day=${day}&version=${row.version}`, {method:"DELETE"});
              setSelected(null);
              await load();
              notice("本日实录已清空，待教师补录");
            })
          }
          onSave={(row) =>
            task("保存生活记录", async () => {
              await api(`/daily/records/${row.child_id}?day=${day}`, {
                method: "PUT",
                body: JSON.stringify(row),
              });
              setSelected(null);
              await load();
              notice("记录已保存，相关旧预览需重新生成");
            })
          }
          onObservation={(row) =>
            task("转为观察证据", async () => {
              await api(`/daily/records/${row.child_id}?day=${day}`, {
                method: "PUT",
                body: JSON.stringify(row),
              });
              setSelected(null);
              const result = await post<{ observation_id: string }>(
                `/daily/records/${row.child_id}/observation?day=${day}`,
                {},
              );
              setSelected(null);
              await load();
              onObservation(result.observation_id);
            })
          }
        />
      )}
      {extraction && (
        <Dialog
          title="核对生活观察日志"
          subtitle="确认到园、缺勤和个别覆盖项后，可逐人预览原版 Word。"
          onClose={() => setExtraction(null)}
        >
          <div className="dialog-body extraction-preview">
            <blockquote>{extraction.original}</blockquote>
            <TaskModelReceipt selection={extraction.model_selection} snapshot={extraction.model_snapshot}
              actual={{daily: actualModel({model: extraction.model_used, reasoning_effort: extraction.effort_used})}}/>
            {extraction.summary && <p><strong>{extraction.summary.present} 名拟到园 · {extraction.summary.absent} 名缺勤</strong></p>}
            {extraction.updates.some((item) => Object.keys(item.prefills ?? {}).length > 0) &&
              <p className="muted">随机预填仅供草稿核对。正式日志的体温和大便次数请填写实际记录，或明确标记未测、未观察。</p>}
            {extraction.questions.map((question) => <p className="pending-text" key={question}>{question}</p>)}
            {!extraction.updates.length && !extraction.questions.length && <p>还没有可整理的内容，请补充本班情况。</p>}
            {extraction.updates.map((item) => (
              <div className="extraction-card" key={item.child_id}>
                <h3>{item.name}</h3>
                {item.evidence && <p>依据原话“{item.evidence}”</p>}
                {item.attendance && (
                  <p>出勤 {item.attendance === "absent" ? "缺勤 · 跳过 Word 生成" : "到园"}
                    {item.attendance_source === "default" && " · 未报告缺勤，待核对"}</p>
                )}
                <FieldSummary fields={item.fields} />
                {item.notes && <p>生活片段 {item.notes}</p>}
                {item.attendance === "present" && item.preview_fields && <details>
                  <summary>查看整份日志</summary>
                  <FieldSummary fields={item.preview_fields} />
                </details>}
                {measurements.map(([field, label]) => item.prefills?.[field] !== undefined && <p className="pending-text" key={field}>
                  {label} {item.prefills[field]}{field === "stool_count" ? "次" : "℃"} · 随机预填，待核对
                </p>)}
              </div>
            ))}
          </div>
          <footer className="dialog-footer">
            <button
              type="button"
              className="button"
              disabled={!!busy}
              onClick={() => setExtraction(null)}
            >
              {extraction.questions.length ? "返回补充原话" : "取消"}
            </button>
            <button
              className="button primary"
              disabled={!!busy || !extraction.updates.length || !!extraction.questions.length}
              onClick={() => void applyLogDraft()}
            >
              <CheckCircle2 size={16} />
              采纳草稿
            </button>
            {!!extraction.summary?.present && <button className="button primary"
              disabled={!!busy || !!extraction.questions.length} onClick={() => void applyLogDraft(true)}>
              <FileText size={16} /> 采纳并预览 Word
            </button>}
          </footer>
        </Dialog>
      )}
      {batch && (
        <BatchPreview
          initial={batch}
          currentUser={user.id}
          busy={!!busy}
          onClose={() => setBatch(null)}
          notice={notice}
          onChanged={load}
          task={task}
        />
      )}
      {showFamilies && (
        <Dialog
          title="班级家长绑定"
          subtitle="原有关系已导入，核验状态以当前教师账号为准。"
          onClose={() => setShowFamilies(false)}
        >
          <div className="dialog-body family-list">
            {families.map((family) => (
              <div key={family.child_id}>
                <strong>
                  {family.code} · {family.name}
                </strong>
                {!family.guardians.length ? (
                  <p className="pending-text">
                    姓名差异待管理员核对，家长关系待绑定
                  </p>
                ) : (
                  family.guardians.map((guardian) => (
                    <p key={guardian.id}>
                      {guardian.name} · {guardian.relationship}{" "}
                      <Tag
                        color={
                          guardian.verified && guardian.enabled
                            ? "green"
                            : "amber"
                        }
                      >
                        {!guardian.enabled
                          ? "已停用"
                          : guardian.verified
                            ? "本人账号已核验"
                            : "待本人账号核验"}
                      </Tag>
                      {user.role === "admin" && (
                        <button
                          className="text-button"
                          onClick={() =>
                            task("更新家长绑定", async () => {
                              await api(`/daily/guardians/${guardian.id}`, {
                                method: "PATCH",
                                body: JSON.stringify({
                                  version: guardian.version,
                                  enabled: !guardian.enabled,
                                }),
                              });
                              await load();
                            })
                          }
                        >
                          {guardian.enabled ? "停用" : "启用"}
                        </button>
                      )}
                    </p>
                  ))
                )}
              </div>
            ))}
          </div>
        </Dialog>
      )}
    </div>
  );
}

function FieldSummary({ fields }: { fields: Partial<Fields> }) {
  const names: Record<string, string> = {
    health: "身体情况",
    health_other: "身体补充",
    temperature_morning: "晨检体温",
    temperature_noon: "午检体温",
    emotion: "情绪",
    emotion_other: "情绪补充",
    meals: "饮食",
    sleep_duration: "午睡时长",
    sleep_state: "睡眠状态",
    sleep_other: "睡眠补充",
    toilet: "如厕",
    stool_count: "大便次数",
    activities: "活动表现",
  };
  function display(value: unknown): string {
    if (value === null || value === "") return "留空";
    if (Array.isArray(value)) return value.join("、") || "留空";
    if (typeof value === "object")
      return Object.entries(value as Record<string, unknown>)
        .map(
          ([key, item]) =>
            `${({ amount: "饮食量", service: "照护", note: "备注" } as Record<string, string>)[key] || key} ${display(item)}`,
        )
        .join("，");
    return String(value);
  }
  return (
    <dl className="field-summary">
      {Object.entries(fields).map(([field, value]) => (
        <div key={field}>
          <dt>{names[field] || field}</dt>
          <dd>{display(value)}</dd>
        </div>
      ))}
    </dl>
  );
}

function RecordEditor({
  row,
  busy,
  day,
  canEdit,
  onClose,
  onClear,
  onSave,
  onObservation,
}: {
  row: RecordRow;
  busy: boolean;
  day: string;
  canEdit: boolean;
  onClose: () => void;
  onClear: (row: RecordRow) => void;
  onSave: (row: RecordRow) => void;
  onObservation: (row: RecordRow) => void;
}) {
  const [draft, setDraft] = useState(row);
  const [confirmClear, setConfirmClear] = useState(false);
  const rememberedValues = useRef<Record<Measurement, string | number | null>>({
    temperature_morning: row.fields.temperature_morning,
    temperature_noon: row.fields.temperature_noon,
    stool_count: row.fields.stool_count,
  });
  function sanitizedDraft(): RecordRow {
    const nextFields = { ...draft.fields };
    for (const [field] of measurements) {
      if (draft.measurements[field] !== "measured") {
        (nextFields as Record<string, unknown>)[field] =
          field === "stool_count" ? null : "";
      }
    }
    return { ...draft, fields: nextFields };
  }
  function change(field: keyof Fields, value: Fields[keyof Fields]) {
    setDraft((previous) => ({
      ...previous,
      fields: { ...previous.fields, [field]: value },
    }));
  }
  return (
    <Dialog
      title={`${row.name}的生活记录`}
      subtitle="数值按实际记录填写，未测或未观察可明确标记。"
      onClose={onClose}
    >
      <div className="dialog-body daily-record-form">
        <label>
          出勤
          <select
            value={draft.attendance}
            onChange={(event) =>
              setDraft({ ...draft, attendance: event.target.value })
            }
          >
            <option value="unconfirmed">待确认</option>
            <option value="present">到园</option>
            <option value="absent">缺勤</option>
          </select>
        </label>
        <div className="measurement-grid">
          {measurements.map(([field, name]) => {
            const unmeasured = draft.measurements[field] === "unmeasured";
            return (
              <label key={field}>
                {name}
                <select
                  aria-label={`${name}来源`}
                  value={draft.measurements[field]}
                  onChange={(event) => {
                    const nextSource = event.target.value;
                    const restored =
                      nextSource === "measured"
                        ? rememberedValues.current[field] ?? (field === "stool_count" ? null : "")
                        : field === "stool_count"
                          ? null
                          : "";
                    setDraft({
                      ...draft,
                      measurements: {
                        ...draft.measurements,
                        [field]: nextSource,
                      },
                      fields: {
                        ...draft.fields,
                        [field]: restored,
                      },
                    });
                  }}
                >
                  <option value="pending">待补实际记录</option>
                  <option value="measured">教师实录</option>
                  <option value="unmeasured">明确未测／未观察</option>
                </select>
                {!unmeasured && (
                  <input
                    aria-label={name}
                    type="number"
                    step={field === "stool_count" ? "1" : "0.1"}
                    min="0"
                    value={draft.fields[field] ?? ""}
                    placeholder={field === "stool_count" ? "直接填次数（含0）" : "直接填体温，如 36.5"}
                    onChange={(event) => {
                      const raw = event.target.value;
                      const parsed =
                        field === "stool_count"
                          ? raw === ""
                            ? null
                            : Number(raw)
                          : raw;
                      rememberedValues.current[field] = parsed;
                      setDraft((previous) => ({
                        ...previous,
                        measurements: {
                          ...previous.measurements,
                          [field]: raw === "" ? "pending" : "measured",
                        },
                        fields: {
                          ...previous.fields,
                          [field]: parsed,
                        },
                      }));
                    }}
                  />
                )}
              </label>
            );
          })}
        </div>
        <p className="helper">直接填写数值会自动标记为教师实录；以下默认草稿可按实际勾选。</p>
        {(["health", "emotion"] as const).map((field) => {
          const otherKey = field === "health" ? "health_other" : "emotion_other";
          const showOther =
            draft.fields[field].includes("其他") ||
            Boolean(draft.fields[otherKey]);
          return (
            <fieldset key={field}>
              <legend>{field === "health" ? "身体情况" : "情绪"}</legend>
              <div className="option-checks">
                {choices[field].map((option) => (
                  <label key={option}>
                    <input
                      type="checkbox"
                      checked={draft.fields[field].includes(option)}
                      onChange={(event) => {
                        let next = event.target.checked
                          ? [...draft.fields[field], option]
                          : draft.fields[field].filter(
                              (value) => value !== option,
                            );
                        if (field === "health" && event.target.checked)
                          next =
                            option === "正常"
                              ? ["正常"]
                              : next.filter((value) => value !== "正常");
                        change(field, next);
                      }}
                    />
                    {option}
                  </label>
                ))}
              </div>
              {showOther && (
                <input
                  className="conditional-field"
                  aria-label={`${field === "health" ? "身体" : "情绪"}补充说明`}
                  maxLength={6}
                  placeholder="其他说明，最多6字"
                  value={draft.fields[otherKey]}
                  onChange={(event) => change(otherKey, event.target.value)}
                />
              )}
            </fieldset>
          );
        })}
        <fieldset>
          <legend>饮食</legend>
          {Object.entries(draft.fields.meals).map(([meal, value]) => (
            <div className="meal-row" key={meal}>
              <b>{meal}</b>
              <select
                aria-label={`${meal}饮食量`}
                value={value.amount}
                onChange={(event) =>
                  change("meals", {
                    ...draft.fields.meals,
                    [meal]: { ...value, amount: event.target.value },
                  })
                }
              >
                <option>达到基本量</option>
                <option>未达到基本量</option>
              </select>
              <select
                aria-label={`${meal}照护方式`}
                value={value.service}
                onChange={(event) =>
                  change("meals", {
                    ...draft.fields.meals,
                    [meal]: { ...value, service: event.target.value },
                  })
                }
              >
                <option>自主</option>
                <option>老师帮助</option>
              </select>
              <input
                aria-label={`${meal}备注`}
                maxLength={4}
                placeholder="备注4字内"
                value={value.note}
                onChange={(event) =>
                  change("meals", {
                    ...draft.fields.meals,
                    [meal]: { ...value, note: event.target.value },
                  })
                }
              />
            </div>
          ))}
        </fieldset>
        <label>
          午睡时长
          <select
            value={draft.fields.sleep_duration}
            onChange={(event) => {
              change("sleep_duration", event.target.value);
              if (event.target.value === "未午睡")
                setDraft((previous) => ({
                  ...previous,
                  fields: {
                    ...previous.fields,
                    sleep_duration: "未午睡",
                    sleep_state: [],
                  },
                }));
            }}
          >
            {[
              "2小时以上",
              "1.5至2小时",
              "1至1.5小时",
              "0.5至1小时",
              "未午睡",
            ].map((option) => (
              <option key={option}>{option}</option>
            ))}
          </select>
        </label>
        {draft.fields.sleep_duration !== "未午睡" && (
          <fieldset className="conditional-field">
            <legend>睡眠状态</legend>
            <div className="option-checks">
              {choices.sleep_state.map((option) => (
                <label key={option}>
                  <input
                    type="checkbox"
                    checked={draft.fields.sleep_state.includes(option)}
                    onChange={(event) =>
                      change(
                        "sleep_state",
                        event.target.checked
                          ? [...draft.fields.sleep_state, option]
                          : draft.fields.sleep_state.filter(
                              (value) => value !== option,
                            ),
                      )
                    }
                  />
                  {option}
                </label>
              ))}
            </div>
            <input
              aria-label="午睡补充说明"
              maxLength={6}
              placeholder="午睡补充（选填，最多6字）"
              value={draft.fields.sleep_other}
              onChange={(event) => change("sleep_other", event.target.value)}
            />
          </fieldset>
        )}
        <label>
          如厕
          <select
            value={draft.fields.toilet}
            onChange={(event) => change("toilet", event.target.value)}
          >
            {["独立完成如厕", "有主动尝试的意愿", "在老师的帮助下完成"].map(
              (option) => (
                <option key={option}>{option}</option>
              ),
            )}
          </select>
        </label>
        <fieldset>
          <legend>活动表现</legend>
          <div className="option-checks vertical">
            {choices.activities.map((option) => (
              <label key={option}>
                <input
                  type="checkbox"
                  checked={draft.fields.activities.includes(option)}
                  onChange={(event) =>
                    change(
                      "activities",
                      event.target.checked
                        ? [...draft.fields.activities, option]
                        : draft.fields.activities.filter(
                            (value) => value !== option,
                          ),
                    )
                  }
                />
                {option}
              </label>
            ))}
          </div>
        </fieldset>
        <label>
          生活片段
          <textarea
            value={draft.notes}
            onChange={(event) =>
              setDraft({ ...draft, notes: event.target.value })
            }
            placeholder="记录孩子的具体行为、原话与教师回应"
          />
        </label>
        {canEdit && row.version > 0 && confirmClear && (
          <div className="record-delete-box conditional-field" role="alert">
            <p>清空 {row.name} {day} 的出勤、生活字段和备注，恢复为待记录。已发送的家园日志和回执仍可查看。</p>
            <div className="button-row">
              <button className="button" disabled={busy} onClick={() => setConfirmClear(false)}>取消</button>
              <button className="button danger" disabled={busy} onClick={() => onClear(row)}>确认清空实录</button>
            </div>
          </div>
        )}
      </div>
      <footer className="dialog-footer">
        <div>
          {canEdit && row.version > 0 && !confirmClear && (
            <button
              type="button"
              className="text-button danger"
              disabled={busy}
              onClick={() => setConfirmClear(true)}
            >
              清空本日实录
            </button>
          )}
        </div>
        <div className="button-row">
          <button
            className="button"
            disabled={!canEdit || busy || confirmClear || !draft.notes.trim()}
            onClick={() => onObservation(sanitizedDraft())}
          >
            保存并转为观察证据
          </button>
          <button
            className="button primary"
            disabled={!canEdit || busy || confirmClear}
            onClick={() => onSave(sanitizedDraft())}
          >
            保存记录
          </button>
        </div>
      </footer>
    </Dialog>
  );
}

function BatchPreview({
  initial,
  currentUser,
  busy,
  onClose,
  notice,
  onChanged,
  task,
}: {
  initial: Batch;
  currentUser: string;
  busy: boolean;
  onClose: () => void;
  notice: Props["notice"];
  onChanged: () => Promise<void>;
  task: (name: string, action: () => Promise<void>) => Promise<void>;
}) {
  const [batch, setBatch] = useState(initial);
  const [index, setIndex] = useState(0);
  const [confirmed, setConfirmed] = useState(false);
  const [previewImage, setPreviewImage] = useState("");
  const [previewNotice, setPreviewNotice] = useState("");
  const [resendReason, setResendReason] = useState("");
  const [resolveId, setResolveId] = useState("");
  const [resolveEvidence, setResolveEvidence] = useState("");
  const [resolveState, setResolveState] = useState("sent");
  const document = batch.snapshot.documents[index];
  const blocked =
    batch.snapshot.blockers.length > 0 ||
    batch.snapshot.documents.some((item) => item.issues.length > 0);
  useEffect(() => {
    setConfirmed(false);
    setPreviewImage("");
  }, [index]);
  useEffect(() => {
    return () => {
      if (previewImage) URL.revokeObjectURL(previewImage);
    };
  }, [previewImage]);
  useEffect(() => {
    if (!["queued", "sending", "partial"].includes(batch.status)) return;
    const timer = setInterval(
      () =>
        api<Batch>(`/daily/batches/${batch.id}`)
          .then(setBatch)
          .catch(() => {}),
      2500,
    );
    return () => clearInterval(timer);
  }, [batch.status, batch.id]);
  return (
    <Dialog
      title={`${batch.day} 家园日志预览`}
      subtitle={`${batch.snapshot.teacher_name} · ${batch.snapshot.documents.length}份Word · ${labels[batch.status]}`}
      onClose={onClose}
    >
      <div className="dialog-body batch-preview">
        {batch.status === "history" && (
          <div className="daily-warning">
            历史草稿保留原始数值与来源，请对照当时资料追溯。
          </div>
        )}
        {batch.snapshot.absent.length > 0 && (
          <p>缺勤跳过 {batch.snapshot.absent.join("、")}</p>
        )}
        {batch.snapshot.blockers.map((issue, number) => (
          <p className="pending-text" key={number}>
            {issue}
          </p>
        ))}
        <div className="batch-document-tabs">
          {batch.snapshot.documents.map((item, number) => (
            <button
              className={index === number ? "active" : ""}
              key={item.child_id}
              onClick={() => setIndex(number)}
            >
              {item.name}
              {item.issues.length > 0 && <i />}
            </button>
          ))}
        </div>
        {document && (
          <div className="batch-document">
            <div className="daily-section-head">
              <h3>{document.name}</h3>
              <div className="daily-toolbar">
                <a className="button" href={document.url}>
                  下载Word
                </a>
                <button
                  className="button"
                  disabled={busy}
                  aria-pressed={Boolean(previewImage)}
                  onClick={() => {
                    if (previewImage) {
                      setPreviewImage("");
                      setPreviewNotice("");
                      return;
                    }
                    void task("正在读取打印版式", async () => {
                      const response = await fetch(
                        `${document.url}/preview-image`,
                        {
                          credentials: "include",
                        },
                      );
                      if (!response.ok) {
                        const data = await response.json();
                        throw new Error(data.detail || "预览暂未完成");
                      }
                      setPreviewNotice(
                        decodeURIComponent(
                          response.headers.get("X-Preview-Notice") || "",
                        ),
                      );
                      setPreviewImage(
                        URL.createObjectURL(await response.blob()),
                      );
                    });
                  }}
                >
                  {previewImage ? "收起打印版式" : "查看打印版式"}
                </button>
              </div>
            </div>
            <p>
              本份收件人{" "}
              {document.recipients
                .map((item) => `${item.name}（${item.relationship}）`)
                .join("、") || "待核对"}
            </p>
            {document.issues.map((issue, number) => (
              <p className="pending-text" key={number}>
                {issue}
              </p>
            ))}
            <p className="helper">
              记录来源{" "}
              {measurements
                .map(
                  ([field, name]) =>
                    `${name} ${({ measured: "教师实录", unmeasured: "教师明确未测或未观察", pending: "待补", random_prefill: "历史随机预填", teacher: "原教师说明" } as Record<string, string>)[document.measurements[field]] || "历史来源待核对"}`,
                )
                .join(" · ")}
            </p>
            <FieldSummary fields={document.fields} />
            {previewImage && previewNotice && (
              <p className="helper">{previewNotice}</p>
            )}
            {previewImage && (
              <img
                className="document-preview-image"
                alt="原版日志打印预览"
                src={previewImage}
              />
            )}
          </div>
        )}
        {batch.resend && (
          <p className="daily-warning">
            本批为重发，原因 {batch.snapshot.resend_reason}
          </p>
        )}
        {["review", "approved"].includes(batch.status) && (
          <div className="batch-approval">
            <label>
              <input
                type="checkbox"
                checked={confirmed}
                onChange={(event) => setConfirmed(event.target.checked)}
              />
              我已逐人核对本批完整内容、附件版式和全部收件人
            </label>
            <button
              className="button primary"
              disabled={
                busy ||
                blocked ||
                !confirmed ||
                batch.teacher_id !== currentUser
              }
              onClick={() =>
                task("提交本人发送队列", async () => {
                  let approved = batch;
                  if (batch.status === "review")
                    approved = await post<Batch>(
                      `/daily/batches/${batch.id}/approve`,
                      {
                        version: batch.version,
                        review_hash: batch.review_hash,
                        confirmed: true,
                      },
                    );
                  setBatch(approved);
                  const queued = await post<Batch>(
                    `/daily/batches/${batch.id}/send`,
                    {
                      version: approved.version,
                      review_hash: approved.review_hash,
                      confirmed: true,
                    },
                  );
                  setBatch(queued);
                  await onChanged();
                  notice("已提交发送队列，可关闭页面后查看回执");
                })
              }
            >
              <Send size={16} />
              本人确认并发送
            </button>
            {blocked && (
              <p className="helper">
                先补齐实录、出勤与家长核验事项，再生成新预览。
              </p>
            )}
          </div>
        )}
        {batch.deliveries.length > 0 && (
          <section className="delivery-results">
            <h3>逐项发送回执</h3>
            {batch.deliveries.map((item) => (
              <div key={item.id}>
                <strong>
                  {
                    batch.snapshot.documents.find(
                      (doc) => doc.child_id === item.child_id,
                    )?.name
                  }{" "}
                  → {item.recipient_name}
                </strong>
                <Tag color={item.status === "sent" ? "green" : "amber"}>
                  {labels[item.status] || item.status}
                </Tag>
                {item.error && <p>{item.error}</p>}
                {["unknown", "submitted"].includes(item.status) && (
                  <button
                    className="text-button"
                    disabled={busy}
                    onClick={() =>
                      task("查询钉钉回执", async () => {
                        setBatch(
                          await post<Batch>(
                            `/daily/deliveries/${item.id}/check`,
                            {},
                          ),
                        );
                        await onChanged();
                      })
                    }
                  >
                    查询回执
                  </button>
                )}
                {["unknown", "submitted"].includes(item.status) &&
                  item.id !== resolveId && (
                    <button
                      className="text-button"
                      onClick={() => setResolveId(item.id)}
                    >
                      登记钉钉核实结果
                    </button>
                  )}
                {item.status === "failed" && item.retryable && (
                  <button
                    className="text-button"
                    disabled={busy}
                    onClick={() =>
                      task("重试该项发送", async () => {
                        setBatch(
                          await post<Batch>(
                            `/daily/deliveries/${item.id}/retry`,
                            {},
                          ),
                        );
                        await onChanged();
                      })
                    }
                  >
                    重试此项
                  </button>
                )}
                {item.id === resolveId && (
                  <div className="receipt-resolution">
                    <select
                      value={resolveState}
                      onChange={(event) => setResolveState(event.target.value)}
                    >
                      <option value="sent">已从钉钉确认发送成功</option>
                      <option value="failed">已从钉钉确认未发送</option>
                    </select>
                    <input
                      placeholder="填写实际核实依据，至少8字"
                      value={resolveEvidence}
                      onChange={(event) =>
                        setResolveEvidence(event.target.value)
                      }
                    />
                    <button
                      className="button"
                      disabled={busy || resolveEvidence.trim().length < 8}
                      onClick={() =>
                        task("保存核实结果", async () => {
                          setBatch(
                            await post<Batch>(
                              `/daily/deliveries/${item.id}/resolve`,
                              {
                                status: resolveState,
                                evidence: resolveEvidence,
                              },
                            ),
                          );
                          setResolveId("");
                          setResolveEvidence("");
                          await onChanged();
                        })
                      }
                    >
                      保存核实记录
                    </button>
                  </div>
                )}
              </div>
            ))}
          </section>
        )}
        {["sent", "partial", "superseded"].includes(batch.status) &&
          batch.teacher_id === currentUser && (
            <div className="resend-controls">
              <label>
                修订或重发原因
                <input
                  value={resendReason}
                  onChange={(event) => setResendReason(event.target.value)}
                  placeholder="说明需要重新审核发送的原因"
                />
              </label>
              <button
                className="button"
                disabled={busy || resendReason.trim().length < 4}
                onClick={() =>
                  task("生成重发预览", async () => {
                    const result = await post<Batch>("/daily/batches", {
                      class_id: batch.class_id,
                      day: batch.day,
                      request_key: crypto.randomUUID(),
                      resend: true,
                      reason: resendReason,
                      child_ids: batch.snapshot.selected_child_ids,
                    });
                    setBatch(result);
                    setConfirmed(false);
                    await onChanged();
                  })
                }
              >
                重新生成并核对
              </button>
            </div>
          )}
      </div>
    </Dialog>
  );
}
