import { useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  FileAudio,
  FileImage,
  Film,
  Loader2,
  Mic,
  Plus,
  RefreshCw,
  ShieldCheck,
  Square,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import {
  Analysis,
  Asset,
  Child,
  Mask,
  Observation,
  Segment,
  api,
  dateLabel,
  post,
  stageLabels,
  submissionView,
} from "./api";
import { Dialog, Tag } from "./visuals";
import { LearningStory, StoryEvidence } from "./LearningStory";
import { FamilyTalkCard } from "./FamilyTalkCard";
import { DualBuddyPanel } from "./DualBuddyPanel";
import { cleanActivityLabel } from "./spatialIntelligence";
import { observationModels, TaskModelReceipt } from "./WorkspaceTools";
import { tableSyncLabels } from "./WorkspaceData";
import { SyncStatusBadge, SyncStatusCard, type SyncDetail } from "./SyncStatus";

type Notice = (message: string, error?: boolean) => void;

const blankAnalysis = (): Analysis => ({
  facts: [],
  interpretations: [],
  supports: [],
  quotes: [],
  story: { notice: "", recognize: "", respond: "" },
});
const iconFor = (kind: string) =>
  kind === "video" ? (
    <Film size={20} />
  ) : kind === "audio" ? (
    <FileAudio size={20} />
  ) : (
    <FileImage size={20} />
  );

export function NewObservation({
  children,
  onClose,
  onCreated,
  notice,
}: {
  children: Child[];
  onClose: () => void;
  onCreated: (id: string) => void;
  notice: Notice;
}) {
  const [childId, setChildId] = useState("");
  const [notes, setNotes] = useState("");
  const [subjectHint, setSubjectHint] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [label, setLabel] = useState("");
  const saved = useRef<Observation | null>(null);
  const uploadedFiles = useRef(new Set<string>());
  const requestKey = useRef(crypto.randomUUID());
  const fileInput = useRef<HTMLInputElement>(null);
  const recorder = useRef<MediaRecorder | null>(null);
  const stream = useRef<MediaStream | null>(null);
  const recordingTimer = useRef<ReturnType<typeof setInterval> | null>(null);
  const [recording, setRecording] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  useEffect(
    () => () => {
      if (recorder.current?.state === "recording") recorder.current.stop();
      stream.current?.getTracks().forEach((track) => track.stop());
      if (recordingTimer.current) clearInterval(recordingTimer.current);
    },
    [],
  );
  async function recordVoice() {
    if (recording) {
      recorder.current?.stop();
      return;
    }
    if (files.length >= 10) return notice("每条观察最多添加10份材料", true);
    if (
      !navigator.mediaDevices?.getUserMedia ||
      typeof MediaRecorder === "undefined"
    )
      return notice("当前浏览器暂不支持直接录音，可以上传手机录音文件", true);
    try {
      stream.current = await navigator.mediaDevices.getUserMedia({
        audio: true,
      });
      const mime = ["audio/webm;codecs=opus", "audio/mp4"].find((type) =>
        MediaRecorder.isTypeSupported(type),
      );
      const value = new MediaRecorder(
        stream.current,
        mime ? { mimeType: mime } : undefined,
      );
      recorder.current = value;
      const chunks: BlobPart[] = [];
      value.ondataavailable = (event) => {
        if (event.data.size) chunks.push(event.data);
      };
      value.onstop = () => {
        stream.current?.getTracks().forEach((track) => track.stop());
        if (recordingTimer.current) clearInterval(recordingTimer.current);
        setRecording(false);
        const extension = value.mimeType.includes("mp4") ? "m4a" : "webm";
        const file = new File(chunks, `观察语音-${Date.now()}.${extension}`, {
          type: value.mimeType,
        });
        if (file.size > 0)
          setFiles((previous) => [...previous, file].slice(0, 10));
      };
      value.start(1000);
      setRecordingSeconds(0);
      setRecording(true);
      const startedAt = Date.now();
      recordingTimer.current = setInterval(() => {
        const seconds = Math.floor((Date.now() - startedAt) / 1000);
        setRecordingSeconds(seconds);
        if (seconds >= 179 && value.state === "recording") value.stop();
      }, 500);
    } catch {
      stream.current?.getTracks().forEach((track) => track.stop());
      notice(
        "麦克风尚未获准使用，可以在浏览器中允许麦克风，或上传录音文件",
        true,
      );
    }
  }
  async function save() {
    if (!childId || (!notes.trim() && !files.length))
      return notice("请选择幼儿，并添加素材或一段真实观察说明", true);
    setBusy(true);
    try {
      setLabel("保存观察记录");
      let row = saved.current;
      if (!row) {
        row = await post<Observation>("/observations", {
          request_key: requestKey.current,
          child_id: childId,
          auto_draft: true,
          notes,
          subject_hint: subjectHint.trim(),
        });
        saved.current = row;
      }
      for (let index = 0; index < files.length; index++) {
        const fileKey = `${files[index].name}:${files[index].size}:${files[index].lastModified}`;
        if (uploadedFiles.current.has(fileKey)) continue;
        setLabel(`上传材料 ${index + 1}/${files.length}`);
        const form = new FormData();
        form.append("file", files[index]);
        row = await api<Observation>(
          `/observations/${row.id}/assets?version=${row.version}`,
          { method: "POST", body: form },
        );
        saved.current = row;
        uploadedFiles.current.add(fileKey);
      }
      await post(`/observations/${row.id}/prepare`, { version: row.version });
      notice(
        files.length
          ? "材料已保存，后台正在处理，关闭页面后仍会继续"
          : "观察已保存，请核对脱敏文字",
      );
      onCreated(row.id);
    } catch (error) {
      notice((error as Error).message, true);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog
      title="记录一次观察"
      subtitle="选好幼儿，添加照片、录音或短视频，AI整理后由你审核。"
      onClose={() => {
        if (!busy) onClose();
      }}
      wide
    >
      <div className="step-track">
        <span className="active">
          <b>1</b>选择幼儿
        </span>
        <i />
        <span>
          <b>2</b>上传素材
        </span>
        <i />
        <span>
          <b>3</b>AI整理与审核
        </span>
      </div>
      <div className="dialog-body new-record">
        <label>
          观察对象
          <select
            value={childId}
            onChange={(event) => setChildId(event.target.value)}
            disabled={!!saved.current}
            required
          >
            <option value="" disabled>
              请选择观察幼儿
            </option>
            {children
              .filter((child) => !child.withdrawn)
              .map((child) => (
                <option
                  key={child.id}
                  value={child.id}
                  disabled={!child.consent}
                >
                  {child.name} · {child.code}
                  {!child.consent ? " · 待授权" : ""}
                </option>
              ))}
          </select>
        </label>
        <p className="helper">
          标题、活动情境和观察描述由AI根据素材生成，审核时可修改。
        </p>
        <input
          ref={fileInput}
          type="file"
          multiple
          className="sr-only"
          accept=".jpg,.jpeg,.png,.webp,.mp4,.mov,.mp3,.m4a,.wav,.webm,.ogg"
          onChange={(event) => {
            const incoming = Array.from(event.target.files || []);
            if (incoming.some((file) => file.size > 100 * 1024 * 1024))
              return notice("单份材料须小于100MB", true);
            setFiles((previous) => [...previous, ...incoming].slice(0, 10));
            event.target.value = "";
          }}
        />
        <button
          className="upload-zone"
          onClick={() => fileInput.current?.click()}
          disabled={busy}
        >
          <span>
            <Upload size={23} />
          </span>
          <strong>添加照片、语音或短视频</strong>
          <small>最多10份材料 · 音视频3分钟以内 · 单份100MB以内</small>
        </button>
        <div className="button-row voice-entry">
          <button
            className={`button ${recording ? "primary" : ""}`}
            disabled={busy}
            onClick={recordVoice}
          >
            {recording ? <Square size={15} /> : <Mic size={16} />}
            {recording ? "结束录音" : "录一段观察语音"}
          </button>
          <small className="muted">
            {recording
              ? `${Math.floor(recordingSeconds / 60)
                  .toString()
                  .padStart(
                    2,
                    "0",
                  )}:${(recordingSeconds % 60).toString().padStart(2, "0")} / 03:00`
              : "支持教师口述与已获授权的幼儿原话"}
          </small>
        </div>
        {files.length > 0 && (
          <div className="file-list">
            {files.map((file, index) => (
              <div key={index}>
                <FileImage size={17} />
                <span>{file.name}</span>
                <small>
                  {uploadedFiles.current.has(
                    `${file.name}:${file.size}:${file.lastModified}`,
                  )
                    ? "已上传"
                    : `${(file.size / 1024 / 1024).toFixed(1)} MB`}
                </small>
                <button
                  className="icon-button"
                  aria-label={`移除${file.name}`}
                  disabled={
                    busy ||
                    uploadedFiles.current.has(
                      `${file.name}:${file.size}:${file.lastModified}`,
                    )
                  }
                  onClick={() =>
                    setFiles((previous) =>
                      previous.filter((_, i) => i !== index),
                    )
                  }
                >
                  <X size={16} />
                </button>
              </div>
            ))}
          </div>
        )}
        <details className="observation-supplement">
          <summary>补充说明（选填）</summary>
          <label>
            画面中的观察对象
            <input
              placeholder="多人画面可补充位置或衣着，例如左侧穿蓝色上衣的幼儿"
              value={subjectHint}
              maxLength={1000}
              onChange={(event) => setSubjectHint(event.target.value)}
              disabled={!!saved.current}
            />
          </label>
          <label>
            教师补充
            <textarea
              rows={3}
              placeholder="可补充画面外的真实情况，也可以直接描述观察经过。"
              value={notes}
              maxLength={20000}
              onChange={(event) => setNotes(event.target.value)}
              disabled={!!saved.current}
            />
          </label>
        </details>
        <p className="helper">
          <ShieldCheck size={16} />
          材料保存后进入隐私校对，确认后才会用于外部模型分析。
        </p>
      </div>
      <footer className="dialog-footer">
        <span>
          {saved.current
            ? "记录已保存，重试会复用原记录"
            : "核对素材后，由AI整理观察草稿"}
        </span>
        <button
          className="button primary"
          disabled={
            busy || recording || !childId || (!notes.trim() && !files.length)
          }
          onClick={save}
        >
          {busy ? (
            <Loader2 className="spin" size={17} />
          ) : (
            <ArrowRight size={17} />
          )}
          {busy ? label : "下一步 核对素材"}
        </button>
      </footer>
    </Dialog>
  );
}

function AssetPrivacy({
  row,
  asset,
  onSaved,
  onBack,
  notice,
}: {
  row: Observation;
  asset: Asset;
  onSaved: (row: Observation) => void;
  onBack: () => void;
  notice: Notice;
}) {
  const [frameIndex, setFrameIndex] = useState(0);
  const [masks, setMasks] = useState<Mask[][]>(
    asset.frames.map((frame) => structuredClone(frame.masks)),
  );
  const [segments, setSegments] = useState<Segment[]>(
    structuredClone(asset.transcript),
  );
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [start, setStart] = useState<{ x: number; y: number } | null>(null);
  const [draft, setDraft] = useState<Mask | null>(null);
  function point(event: React.PointerEvent<HTMLDivElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    return {
      x: Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width)),
      y: Math.min(1, Math.max(0, (event.clientY - rect.top) / rect.height)),
    };
  }
  async function save() {
    if (!confirmed) return notice("请确认画面和转写已完成隐私校对", true);
    setBusy(true);
    try {
      const updated = await post<Observation>(`/assets/${asset.id}/privacy`, {
        version: row.version,
        masks,
        transcript: segments,
        confirmed,
      });
      onSaved(updated);
      notice("这份材料的隐私校对已保存");
    } catch (error) {
      notice((error as Error).message, true);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="privacy-editor">
      <button className="text-button" onClick={onBack}>
        <ArrowLeft size={16} />
        返回观察记录
      </button>
      <h3>{asset.filename}</h3>
      <p className="muted">
        {asset.frames.length
          ? "画面初始全部遮挡。清除后，可拖动框选需要遮挡的人脸、姓名或其他身份线索，再逐张检查。"
          : "逐句回听并校对转写，确认说话人，移除姓名等身份信息。"}
      </p>
      {asset.frames.length > 0 && (
        <>
          <div className="frame-tabs">
            {asset.frames.map((frame, index) => (
              <button
                key={index}
                className={index === frameIndex ? "active" : ""}
                onClick={() => setFrameIndex(index)}
              >
                {asset.kind === "image" ? "照片" : `${frame.time.toFixed(1)}秒`}
              </button>
            ))}
          </div>
          <div
            className="mask-canvas"
            onPointerDown={(event) => {
              event.currentTarget.setPointerCapture(event.pointerId);
              setStart(point(event));
              setDraft(null);
            }}
            onPointerMove={(event) => {
              if (start) {
                const end = point(event);
                setDraft({
                  x: Math.min(start.x, end.x),
                  y: Math.min(start.y, end.y),
                  width: Math.abs(start.x - end.x),
                  height: Math.abs(start.y - end.y),
                });
              }
            }}
            onPointerUp={() => {
              if (draft && draft.width > 0.01 && draft.height > 0.01)
                setMasks((previous) =>
                  previous.map((items, index) =>
                    index === frameIndex ? [...items, draft] : items,
                  ),
                );
              setStart(null);
              setDraft(null);
            }}
          >
            <img
              src={asset.frames[frameIndex].raw_url}
              alt="教师核对的原始画面"
              draggable={false}
            />
            {[...masks[frameIndex], ...(draft ? [draft] : [])].map(
              (mask, index) => (
                <span
                  key={index}
                  className="privacy-mask"
                  style={{
                    left: `${mask.x * 100}%`,
                    top: `${mask.y * 100}%`,
                    width: `${mask.width * 100}%`,
                    height: `${mask.height * 100}%`,
                  }}
                />
              ),
            )}
          </div>
          <div className="button-row">
            <button
              className="button small"
              onClick={() =>
                setMasks((previous) =>
                  previous.map((items, index) =>
                    index === frameIndex ? [] : items,
                  ),
                )
              }
            >
              清除本张遮挡
            </button>
            <button
              className="button small"
              onClick={() =>
                setMasks((previous) =>
                  previous.map((items, index) =>
                    index === frameIndex
                      ? [{ x: 0, y: 0, width: 1, height: 1 }]
                      : items,
                  ),
                )
              }
            >
              本张全部遮挡
            </button>
            <small className="muted">逐张核对后保存</small>
          </div>
        </>
      )}
      {asset.kind !== "image" && (
        <>
          <h4>逐句校对原话</h4>
          {asset.kind === "video" ? (
            <video src={asset.url} controls preload="metadata" />
          ) : (
            <audio src={asset.url} controls preload="metadata" />
          )}
          {segments.length === 0 && (
            <p className="helper">
              当前尚无自动转写。可以人工补录，或配置本地语音服务后重试预处理。
            </p>
          )}
          {segments.map((segment, index) => (
            <div className="transcript-line" key={index}>
              <label>
                说话人
                <select
                  value={segment.speaker}
                  onChange={(event) =>
                    setSegments((previous) =>
                      previous.map((item, i) =>
                        i === index
                          ? {
                              ...item,
                              speaker: event.target.value,
                              confirmed: false,
                            }
                          : item,
                      ),
                    )
                  }
                >
                  {["待教师确认", "幼儿", "教师口述", "同伴"].map((value) => (
                    <option key={value}>{value}</option>
                  ))}
                </select>
              </label>
              <div className="form-grid">
                <label>
                  开始秒数
                  <input
                    type="number"
                    min="0"
                    max={asset.duration}
                    value={segment.start}
                    onChange={(event) =>
                      setSegments((previous) =>
                        previous.map((item, i) =>
                          i === index
                            ? { ...item, start: Number(event.target.value) }
                            : item,
                        ),
                      )
                    }
                  />
                </label>
                <label>
                  结束秒数
                  <input
                    type="number"
                    min="0"
                    max={asset.duration}
                    value={segment.end}
                    onChange={(event) =>
                      setSegments((previous) =>
                        previous.map((item, i) =>
                          i === index
                            ? { ...item, end: Number(event.target.value) }
                            : item,
                        ),
                      )
                    }
                  />
                </label>
              </div>
              <textarea
                value={segment.text}
                placeholder="填写听清并核对的原话"
                onChange={(event) =>
                  setSegments((previous) =>
                    previous.map((item, i) =>
                      i === index
                        ? {
                            ...item,
                            text: event.target.value,
                            confirmed: false,
                          }
                        : item,
                    ),
                  )
                }
              />
              <div className="button-row">
                <label className="checkbox">
                  <input
                    type="checkbox"
                    checked={segment.confirmed}
                    onChange={(event) =>
                      setSegments((previous) =>
                        previous.map((item, i) =>
                          i === index
                            ? { ...item, confirmed: event.target.checked }
                            : item,
                        ),
                      )
                    }
                  />
                  已回听并校对本句
                </label>
                <button
                  className="text-button danger"
                  onClick={() =>
                    setSegments((previous) =>
                      previous.filter((_, i) => i !== index),
                    )
                  }
                >
                  移除此句
                </button>
              </div>
            </div>
          ))}
          <button
            className="text-button"
            onClick={() =>
              setSegments((previous) => [
                ...previous,
                {
                  start: 0,
                  end: asset.duration,
                  text: "",
                  speaker: "幼儿",
                  confirmed: false,
                },
              ])
            }
          >
            <Plus size={16} />
            添加一句原话
          </button>
        </>
      )}
      <label className="checkbox privacy-consent">
        <input
          type="checkbox"
          checked={confirmed}
          onChange={(event) => setConfirmed(event.target.checked)}
        />
        {asset.frames.length
          ? "我已逐张核对画面，遮挡可识别身份的内容，并校对需要使用的原话。"
          : "我已核对需要使用的原话及说话人，并清除可识别身份的信息。"}
      </label>
      <button
        className="button primary"
        onClick={save}
        disabled={busy || !confirmed}
      >
        {busy ? (
          <Loader2 className="spin" size={17} />
        ) : (
          <ShieldCheck size={17} />
        )}
        保存校对结果
      </button>
    </div>
  );
}

export function ObservationDetail({
  id,
  children: roster,
  canEdit,
  onClose,
  onChanged,
  notice,
  onRegenerate,
  onOpenSyncPanel,
}: {
  id: string;
  children: Child[];
  canEdit: boolean;
  onClose: () => void;
  onChanged: () => void;
  notice: Notice;
  onRegenerate: (batchId: string) => void;
  onOpenSyncPanel?: () => void;
}) {
  const [row, setRow] = useState<Observation | null>(null);
  const [analysis, setAnalysis] = useState<Analysis>(blankAnalysis());
  const [privacyAsset, setPrivacyAsset] = useState<string | null>(null);
  const [privacyCheck, setPrivacyCheck] = useState(false);
  const [busy, setBusy] = useState(false);
  const [deleteCheck, setDeleteCheck] = useState(false);
  const [editingEvidence, setEditingEvidence] = useState(false);
  const [editTitle, setEditTitle] = useState("");
  const [editNotes, setEditNotes] = useState("");
  const started = useRef(Date.now());
  function apply(next: Observation) {
    setRow(next);
    setAnalysis({ ...blankAnalysis(), ...structuredClone(next.analysis) });
  }
  useEffect(() => {
    let active = true;
    api<Observation>(`/observations/${id}`)
      .then((value) => {
        if (active) apply(value);
      })
      .catch((error) => notice(error.message, true));
    return () => {
      active = false;
    };
  }, [id]);
  const processing =
    row?.stage === "processing" &&
    row.jobs?.some((job) => ["queued", "running"].includes(job.status));
  useEffect(() => {
    if (!processing) return;
    const timer = window.setInterval(() => {
      api<Observation>(`/observations/${id}`)
        .then((next) => {
          apply(next);
          if (next.stage !== "processing") onChanged();
        })
        .catch((error) => notice(error.message, true));
    }, 1800);
    return () => window.clearInterval(timer);
  }, [id, processing]);
  async function reloadDetail() {
    const fresh = await api<Observation>(`/observations/${id}`);
    apply(fresh);
    return fresh;
  }
  async function mutate(path: string, body: unknown, onDone?: (next: Observation) => void) {
    setBusy(true);
    try {
      const next = await post<Observation>(path, body);
      apply(next);
      onChanged();
      onDone?.(next);
    } catch (error) {
      notice((error as Error).message, true);
    } finally {
      setBusy(false);
    }
  }
  async function runSyncAction(fn: () => Promise<any>, describe: (res: any) => string) {
    setBusy(true);
    try {
      const res = await fn();
      await reloadDetail();
      onChanged();
      notice(describe(res));
    } catch (error) {
      notice((error as Error).message, true);
    } finally {
      setBusy(false);
    }
  }
  async function generateDraft() {
    if (!row) return;
    setBusy(true);
    try {
      let current = row;
      if (!current.privacy_confirmed && !current.original_media) {
        current = await post<Observation>(`/observations/${id}/privacy`, {
          version: current.version,
          confirmed: true,
        });
        apply(current);
      }
      apply(
        await post<Observation>(`/observations/${id}/analyze`, {
          version: current.version,
        }),
      );
      onChanged();
    } catch (error) {
      notice((error as Error).message, true);
    } finally {
      setBusy(false);
    }
  }
  const latestJob = row?.jobs?.[0];
  const privacyEditing = row?.assets.find((asset) => asset.id === privacyAsset);
  const regenerateRequest = useRef(crypto.randomUUID());
  async function regenerate() {
    if (!row) return;
    setBusy(true);
    try {
      const next = await post<{batch_id:string}>(`/observations/${row.id}/regenerate`, {
        version:row.version,request_key:regenerateRequest.current,configure:true,
      });
      onRegenerate(next.batch_id);onChanged();
    } catch(error) { notice((error as Error).message,true); }
    finally { setBusy(false); }
  }
  function openEvidenceEdit() {
    if (!row) return;
    setEditTitle(row.title);
    setEditNotes(row.notes);
    setEditingEvidence(true);
  }
  async function saveEvidence() {
    if (!row) return;
    setBusy(true);
    try {
      apply(
        await api<Observation>(`/observations/${id}`, {
          method: "PATCH",
          body: JSON.stringify({
            version: row.version,
            title: editTitle,
            notes: editNotes,
            display_opt_in: false,
          }),
        }),
      );
      setEditingEvidence(false);
      onChanged();
      notice("原始记录已更新，请重新校对材料");
    } catch (error) {
      notice((error as Error).message, true);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog
      title={row?.title || "打开观察记录"}
      subtitle={
        row
          ? `${row.child_name} · ${cleanActivityLabel(row.activity, row.title, row.notes)} · ${dateLabel(row.observed_at)}`
          : "正在读取材料"
      }
      onClose={onClose}
      wide
    >
      {!row ? (
        <div className="loading">
          <Loader2 className="spin" />
          正在读取
        </div>
      ) : (
        <>
          <div className="detail-meta">
            <Tag color={row.stage === "confirmed" ? "green" : "amber"}>
              {stageLabels[row.stage]}
            </Tag>
            {row.stage === "confirmed" && !submissionView && (
              <SyncStatusBadge detail={row.table_sync_detail} status={row.table_sync} compact />
            )}
            <span>{row.source}</span>
          </div>
          <div className="dialog-body">
            {editingEvidence ? (
              <div className="story-editor">
                <button
                  className="text-button"
                  onClick={() => setEditingEvidence(false)}
                >
                  <ArrowLeft size={16} />
                  返回观察记录
                </button>
                <label>
                  观察标题
                  <input
                    value={editTitle}
                    maxLength={200}
                    onChange={(event) => setEditTitle(event.target.value)}
                  />
                </label>
                <label>
                  教师原始记录
                  <textarea
                    rows={8}
                    value={editNotes}
                    onChange={(event) => setEditNotes(event.target.value)}
                  />
                </label>
                <p className="helper">
                  更新原始材料后会重新进入隐私校对与审核。
                </p>
                <button
                  className="button primary"
                  onClick={saveEvidence}
                  disabled={busy || !editTitle.trim()}
                >
                  保存原始记录
                </button>
              </div>
            ) : privacyEditing ? (
              <AssetPrivacy
                key={privacyEditing.id}
                row={row}
                asset={privacyEditing}
                notice={notice}
                onBack={() => setPrivacyAsset(null)}
                onSaved={(next) => {
                  apply(next);
                  setPrivacyAsset(null);
                  onChanged();
                }}
              />
            ) : (
              <>
                {processing && (
                  <div className="job-progress">
                    <Loader2 className="spin" size={21} />
                    <div>
                      <strong>{latestJob?.phase || "后台处理中"}</strong>
                      <p>材料已保存，可以关闭此页，稍后继续。</p>
                      <progress value={latestJob?.progress || 5} max="100" />
                    </div>
                  </div>
                )}
                {latestJob?.status === "failed" && (
                  <div className="error-panel">
                    <strong>处理需要重试</strong>
                    <p>{latestJob.error}</p>
                    <button
                      className="button small"
                      disabled={busy}
                      onClick={() =>
                        mutate(
                          `/observations/${id}/${latestJob.kind === "prepare" ? "prepare" : "analyze"}`,
                          { version: row.version },
                        )
                      }
                    >
                      <RefreshCw size={15} />
                      重试这个任务
                    </button>
                  </div>
                )}
                {canEdit && !submissionView && row.original_media && ["draft","privacy_review"].includes(row.stage) && (
                  <div className="privacy-section">
                    <h3>观察素材</h3>
                    <StoryEvidence observation={row} assets={row.assets} analysis={analysis} notes={row.notes}/>
                    <button className="text-button" onClick={openEvidenceEdit}>修改观察标题或原始文字</button>
                    <div className="button-row">
                      {row.assets.some(asset=>asset.status!=="ready")?
                        <button className="button primary" disabled={busy}
                          onClick={()=>mutate(`/observations/${id}/prepare`,{version:row.version})}>处理照片和音视频</button>:
                        <button className="button primary" disabled={busy} onClick={generateDraft}>智能整理</button>}
                    </div>
                  </div>
                )}
                {canEdit && !submissionView && !row.original_media && ["draft", "privacy_review"].includes(row.stage) && (
                  <div className="privacy-section">
                    <h3>
                      <ShieldCheck size={21} />
                      发送前核对材料
                    </h3>
                    <p className="muted">
                      请确认模型将接收的文字及去标识画面。
                    </p>
                    <div className="safe-notes">
                      <small>脱敏文字预览</small>
                      <p>
                        {row.safe_notes ||
                          row.notes ||
                          "本次以照片或音视频为主要材料。"}
                      </p>
                    </div>
                    <button className="text-button" onClick={openEvidenceEdit}>
                      修改观察标题或原始文字
                    </button>
                    {row.assets.map((asset) => (
                      <div className="asset-row" key={asset.id}>
                        {iconFor(asset.kind)}
                        <div>
                          <strong>{asset.filename}</strong>
                          <small>
                            {asset.status === "ready"
                              ? asset.privacy_reviewed
                                ? "已校对"
                                : "待隐私校对"
                              : "待预处理"}
                            {asset.duration > 0
                              ? ` · ${asset.duration.toFixed(1)}秒`
                              : ""}
                          </small>
                        </div>
                        <button
                          className="button small"
                          disabled={asset.status !== "ready"}
                          onClick={() => setPrivacyAsset(asset.id)}
                        >
                          校对材料
                        </button>
                      </div>
                    ))}
                    {(row.stage === "draft" ||
                      row.assets.some(
                        (asset) =>
                          asset.status !== "ready" ||
                          (["audio", "video"].includes(asset.kind) &&
                            !asset.transcript.length),
                      )) && (
                      <button
                        className="button"
                        disabled={busy}
                        onClick={() =>
                          mutate(`/observations/${id}/prepare`, {
                            version: row.version,
                          })
                        }
                      >
                        {row.stage === "draft"
                          ? "开始预处理"
                          : "重新处理音视频"}
                      </button>
                    )}
                    <label className="checkbox">
                      <input
                        type="checkbox"
                        checked={privacyCheck || row.privacy_confirmed}
                        onChange={(event) =>
                          setPrivacyCheck(event.target.checked)
                        }
                      />
                      已检查文字和画面中的身份信息，确认可用于分析。
                    </label>
                    <div className="button-row">
                      <button
                        className="button primary"
                        disabled={
                          busy ||
                          !(privacyCheck || row.privacy_confirmed) ||
                          row.assets.some(
                            (asset) =>
                              !asset.privacy_reviewed ||
                              asset.status !== "ready",
                          )
                        }
                        onClick={generateDraft}
                      >
                        <ArrowRight size={16} />
                        确认素材并由AI整理
                      </button>
                    </div>
                  </div>
                )}
                {["review", "confirmed"].includes(row.stage) && (
                  <div className="obs-detail-grid">
                    <div className="obs-detail-main">
                      {!submissionView && (row.table_sync_detail || row.table_sync) && (() => {
                        const detail: SyncDetail = row.table_sync_detail || {
                          saved_local: true,
                          stage: row.stage,
                          status: row.table_sync || "demo",
                          setup: row.table_sync || "demo",
                          simulated: false,
                          in_table: row.table_sync === "synced" ? "yes" : row.table_sync === "unknown" ? "uncertain" : ["pending", "sending", "check"].includes(row.table_sync || "") ? "pending" : "no",
                          key: `observation:${row.id}`,
                          revision: null,
                          uncertain_revision: null,
                          updated_at: null,
                          error: "",
                          allow_retry: false,
                          table_url: "",
                          next_action: "none",
                          can_trigger: false,
                        };
                        return (
                          <SyncStatusCard
                            kind="observation"
                            detail={detail}
                            busy={busy}
                            onQueue={() =>
                              void runSyncAction(
                                () => post(`/table-sync/observation/${row.id}/check`, {}),
                                () =>
                                  detail.simulated
                                    ? "已加入体验班模拟同步队列（待同步），可点「执行模拟入表」查看结果。"
                                    : "已加入本班观察档案钉钉同步队列（待同步）。",
                              )
                            }
                            onCheck={() =>
                              void runSyncAction(
                                () => post(`/table-sync/observation/${row.id}/check`, {}),
                                (res) =>
                                  res?.status === "synced"
                                    ? "按业务编号与版本回读一致，已确认入钉钉表（未产生重复行）。"
                                    : res?.status === "unknown" && res?.allow_retry
                                      ? "回读确认钉钉表尚无此行，现在可点「确认未入表，重新写入」。"
                                      : res?.error
                                        ? `回读结果：${res.error}`
                                        : "已提交钉钉回读核对。",
                              )
                            }
                            onRetryAfterCheck={() =>
                              void runSyncAction(
                                () => post(`/table-sync/observation/${row.id}/check?retry=true`, {}),
                                () => "已重新加入钉钉同步队列（待同步）。",
                              )
                            }
                            onRetryFailed={() =>
                              void runSyncAction(
                                () => post(`/table-sync/observation/${row.id}/check`, {}),
                                () => "已重新加入钉钉同步队列（待同步）。",
                              )
                            }
                            onRunDemoSync={() =>
                              void runSyncAction(
                                () =>
                                  post(`/table-sync/demo-rehearsal/run?class_id=${encodeURIComponent(row.class_id)}`, {
                                    kind: "observation",
                                    identifier: row.id,
                                  }),
                                (res) =>
                                  !res?.processed
                                    ? "当前状态已最新。"
                                    : res.status === "synced"
                                      ? "模拟写入成功，并已按业务编号和版本回读一致（已入钉钉表）。"
                                      : res.status === "unknown"
                                        ? `模拟进入待核实：${res.error || "请先点「回读核对钉钉」"}`
                                        : res.status === "failed"
                                          ? `模拟明确失败（未写入钉钉表）：${res.error || "请核对权限或字段"}`
                                          : "已执行模拟同步步骤。",
                              )
                            }
                            onEnableDemoRehearsal={() =>
                              void runSyncAction(
                                () =>
                                  post(
                                    `/table-sync/demo-rehearsal/enable?class_id=${encodeURIComponent(row.class_id)}`,
                                    {},
                                  ),
                                () => "已开启体验班模拟回执演练，可演练 4 种同步状态。",
                              )
                            }
                            onRefresh={() =>
                              void runSyncAction(
                                () => Promise.resolve(),
                                () => "已刷新最新同步状态。",
                              )
                            }
                            onOpenSyncPanel={
                              onOpenSyncPanel
                                ? () => {
                                    onClose();
                                    onOpenSyncPanel();
                                  }
                                : undefined
                            }
                          />
                        );
                      })()}
                      <LearningStory observation={row} value={analysis} onChange={setAnalysis} readOnly={!canEdit}/>
                      {!row.provenance.research_version&&<p className="story-version-note">这份原稿由早期规则生成。下方“按新版重新生成”会采用原研究的27个观测点，原稿仍保留。</p>}
                      <StoryEvidence observation={row} assets={row.assets} analysis={analysis} notes={submissionView?(row.safe_notes||""):row.notes}/>
                      <TaskModelReceipt selection={row.provenance.model_selection}
                        snapshot={row.provenance.model_snapshot} actual={observationModels(row)}/>
                      <div className="story-regenerate"><div><strong>用原研究重新整理这份素材</strong><p>保留当前原稿，生成一份关联草稿，再由你确认。</p></div><button className="button" disabled={busy||submissionView} onClick={regenerate}><RefreshCw size={16}/>调整配置并重新生成</button></div>
                    </div>
                    <aside className="obs-detail-aside" aria-label="教研与家园延伸">
                      {roster.some((c) => c.id === row.child_id && c.consent && !c.withdrawn) && (
                        <DualBuddyPanel
                          classId={row.class_id}
                          anchorKind="observation"
                          anchorId={row.id}
                          topic={`${cleanActivityLabel(row.activity, row.title, row.notes)} · ${row.title}`}
                          childMeta={{
                            id: row.child_id,
                            name: row.child_name,
                            code: roster.find((c) => c.id === row.child_id)?.code || "",
                          }}
                          evidences={[
                            {
                              ref: `#OBS-${row.id.slice(0, 6).toUpperCase()}`,
                              kind: "observation",
                              id: row.id,
                              title: row.title,
                              activity: cleanActivityLabel(row.activity, row.title, row.notes),
                              snippet: analysis.story?.notice || row.notes || "",
                            },
                          ]}
                          canEdit={canEdit && !submissionView}
                          adoptLabel="结束讨论 · 采纳并写入支持计划"
                          onAdopt={({ actions }) => {
                            if (!actions.length) return;
                            setAnalysis((cur) => ({
                              ...cur,
                              supports: [
                                ...(cur.supports || []),
                                {
                                  title: "双搭子教研采纳支持",
                                  suggestion: actions.join("；"),
                                  question: "明日对应时段跟进观察：幼儿是否出现新的自主调节或同伴互动线索？",
                                  strategy: "双视角快评采纳",
                                },
                              ],
                            }));
                          }}
                          notice={notice}
                        />
                      )}
                      <FamilyTalkCard
                        observation={{ ...row, analysis }}
                        consented={Boolean(
                          roster.find((c) => c.id === row.child_id && c.consent && !c.withdrawn),
                        )}
                        notice={notice}
                      />
                    </aside>
                  </div>
                )}
              </>
            )}
          </div>
          {!privacyEditing && !editingEvidence && (
            <footer className="dialog-footer">
              {canEdit&&<div>
                {deleteCheck ? (
                  <span className="delete-confirm">
                    确认删除 {row.child_name} 的这条记录和关联材料？其他记录仍在使用的共享素材会保留。{" "}
                    <button
                      className="text-button danger"
                      disabled={busy}
                      onClick={async () => {
                        setBusy(true);
                        try {
                          await api(`/observations/${id}?version=${row.version}`, {
                            method: "DELETE",
                          });
                          onChanged();
                          onClose();
                          notice("记录和关联材料已删除");
                        } catch (error) {
                          notice((error as Error).message, true);
                        } finally {
                          setBusy(false);
                        }
                      }}
                    >
                      确认删除
                    </button>
                    <button
                      className="text-button"
                      onClick={() => setDeleteCheck(false)}
                    >
                      取消
                    </button>
                  </span>
                ) : (
                  <button
                    className="text-button muted"
                    onClick={() => setDeleteCheck(true)}
                  >
                    <Trash2 size={15} />
                    删除记录
                  </button>
                )}
              </div>}
              <div className="button-row">
                {canEdit&&["review", "confirmed"].includes(row.stage) && (
                  <button
                    className="button primary"
                    disabled={busy}
                    onClick={() =>
                      mutate(
                        `/observations/${id}/review`,
                        {
                          version: row.version,
                          analysis,
                          review_seconds: Math.min(
                            86400,
                            Math.round((Date.now() - started.current) / 1000),
                          ),
                          display_opt_in: row.display_opt_in,
                        },
                        (next) => {
                          const syncTag = next.table_sync ? tableSyncLabels[next.table_sync] : "";
                          const baseMsg = row.stage === "confirmed" ? "已保存审核修订到工作台" : "已确认并归档到工作台";
                          notice(syncTag ? `${baseMsg} · 钉钉状态：${syncTag}` : baseMsg);
                        },
                      )
                    }
                  >
                    {busy ? (
                      <Loader2 className="spin" size={17} />
                    ) : (
                      <Check size={17} />
                    )}
                    {row.stage === "confirmed" ? "保存审核修订" : "确认并归档"}
                  </button>
                )}
              </div>
            </footer>
          )}
        </>
      )}
    </Dialog>
  );
}
