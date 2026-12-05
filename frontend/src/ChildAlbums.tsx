import { useEffect, useState } from "react";
import { Camera, ChevronLeft, ChevronRight, Film, ImagePlus, Images, ScanFace, UserRound } from "lucide-react";
import { api, dateLabel } from "./api";
import { Dialog } from "./visuals";
import "./child-albums.css";

type Kind = "photo" | "frame" | "face";
type AlbumImage = {
  id: string;
  kind: Kind;
  time: number | null;
  box: { x: number; y: number; width: number; height: number } | null;
  url: string;
};
type Entry = {
  id: string;
  source: "batch" | "observation";
  media_id: string;
  parent_id: string;
  observed_at: string;
  filename: string;
  child_id: string | null;
  suggested_id: string | null;
  state: "mapped" | "observation" | "reviewed" | "pending";
  revision: string;
  thumbnail: string;
  images: AlbumImage[];
};
type AlbumState = {
  matching_enabled: boolean;
  pending: number;
  albums: { child_id: string; name: string; code: string; enrolled: boolean; count: number; cover: string | null }[];
  items: Entry[];
  total: number;
  page_size: number;
};

const kinds = { photo: "照片", frame: "视频截帧", face: "人脸截帧" };
const states = { mapped: "观察中已核对", observation: "已审核观察关联", reviewed: "老师已核验", pending: "待核验" };
const kindIcons = { photo: Camera, frame: Film, face: ScanFace };

function Cover({ url, fallback }: { url: string | null; fallback: "child" | "media" }) {
  const [failed, setFailed] = useState(false);
  return url && !failed
    ? <img src={url} alt="" loading="lazy" onError={() => setFailed(true)} />
    : fallback === "child" ? <UserRound size={24} aria-hidden="true" /> : <Images size={26} aria-hidden="true" />;
}

function Preview({ image }: { image: AlbumImage }) {
  const [failed, setFailed] = useState(false);
  const box = image.box;
  if (failed) return <p className="child-album-empty" role="status">{image.kind === "face"
    ? "这份素材没有可单独截取的清晰人脸，可以切回代表画面核验。"
    : "此画面暂不可用，请检查来源记录。"}</p>;
  return <div className="child-album-preview">
    <div>
      <img src={image.url} alt={kinds[image.kind]} onError={() => setFailed(true)} />
      {box && <span aria-label="待核对人物范围" role="img" style={{
        left: `${box.x * 100}%`, top: `${box.y * 100}%`, width: `${box.width * 100}%`, height: `${box.height * 100}%`,
      }} />}
    </div>
  </div>;
}

function imageLabel(image: AlbumImage) {
  return `${kinds[image.kind]}${image.time === null ? "" : ` · ${image.time.toFixed(1)} 秒`}`;
}

export function ChildAlbums({ classId, covered, onUpload, onIdentity, onSource, notice }: {
  classId: string;
  covered: boolean;
  onUpload: () => void;
  onIdentity: () => void;
  onSource: (source: Entry["source"], id: string) => void;
  notice: (message: string, error?: boolean) => void;
}) {
  const root = `/child-album/${encodeURIComponent(classId)}`;
  const [data, setData] = useState<AlbumState>();
  const [childId, setChildId] = useState("");
  const [kind, setKind] = useState<Kind | "">("");
  const [offset, setOffset] = useState(0);
  const [reload, setReload] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [entry, setEntry] = useState<Entry>();
  const [imageId, setImageId] = useState("");
  const [targetId, setTargetId] = useState("");
  const [remove, setRemove] = useState<"remove_image" | "remove_entry">();
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (covered) return;
    const controller = new AbortController();
    const query = new URLSearchParams({ offset: String(offset) });
    if (childId) query.set("child_id", childId);
    if (kind) query.set("kind", kind);
    setError("");
    setLoading(true);
    api<AlbumState>(`${root}?${query}`, { signal: controller.signal }).then((result) => {
      if (controller.signal.aborted) return;
      if (offset && result.items.length === 0) {
        setOffset(Math.max(0, Math.ceil(result.total / result.page_size) * result.page_size - result.page_size));
        return;
      }
      setData(result);
    }).catch((reason: Error) => {
      if (!controller.signal.aborted) setError(reason.message);
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [childId, covered, kind, offset, reload, root]);

  const activeAlbum = data?.albums.find((album) => album.child_id === childId);
  const names = new Map(data?.albums.map((album) => [album.child_id, album.name]));
  const image = entry?.images.find((item) => item.id === imageId);

  function chooseAlbum(id: string) {
    setChildId(id);
    setKind("");
    setOffset(0);
  }

  function open(item: Entry) {
    setEntry(item);
    setTargetId(item.child_id || item.suggested_id || "");
    setImageId((item.images.find((img) => kind ? img.kind === kind : img.kind !== "face") || item.images[0]).id);
    setRemove(undefined);
  }

  async function edit(action: "assign" | "remove_image" | "remove_entry") {
    if (!entry || busy) return;
    setBusy(true);
    try {
      const path = [entry.source, entry.media_id, entry.id].map(encodeURIComponent).join("/");
      await api(`${root}/${path}`, { method: "PATCH", body: JSON.stringify({
        revision: entry.revision, action, child_id: action === "assign" ? targetId : undefined,
        image_id: action === "remove_image" ? imageId : undefined,
      }) });
      notice(action === "assign" ? `已归入${names.get(targetId) || "所选幼儿"}的相册` : "已从相册移除");
      setEntry(undefined);
      setReload((value) => value + 1);
    } catch (reason) {
      notice((reason as Error).message, true);
      if ((reason as { status?: number }).status === 409) {
        setEntry(undefined);
        setReload((value) => value + 1);
      }
    } finally {
      setBusy(false);
    }
  }

  return <section className="child-album-workspace" aria-label="幼儿相册">
    <div className="child-album-toolbar">
      <p><ScanFace size={17} aria-hidden="true" />{data?.matching_enabled ? "本地人脸匹配已开启" : "老师可手动核验素材"}
        {data && <span> · {data.albums.filter((album) => album.enrolled).length} 名幼儿已建档</span>}</p>
      <div>
        <button type="button" className="button" onClick={onIdentity}>管理人脸建档</button>
        <button type="button" className="button primary" onClick={onUpload}><ImagePlus size={16} /> 导入观察素材</button>
      </div>
    </div>

    <div className="child-album-folders" aria-label="相册目录">
      <button type="button" className="child-album-folder pending" aria-pressed={!childId} onClick={() => chooseAlbum("")}>
        <span className="child-album-cover"><ScanFace size={25} aria-hidden="true" /></span>
        <span><strong>待核验</strong><small>{data ? `${data.pending} 份素材` : "识别建议与未匹配画面"}</small></span>
      </button>
      {data?.albums.map((album) => <button type="button" key={album.child_id} className="child-album-folder"
        aria-pressed={childId === album.child_id} onClick={() => chooseAlbum(album.child_id)}>
        <span className="child-album-cover"><Cover key={album.cover} url={album.cover} fallback="child" /></span>
        <span><strong>{album.name}</strong><small>{album.count} 份 · {album.enrolled ? "已建档" : "未建档"}</small></span>
      </button>)}
    </div>

    <div className="child-album-library">
      <div className="child-album-heading">
        <div><h2>{activeAlbum ? `${activeAlbum.name}的相册` : "待核验"}</h2>
          {!activeAlbum && <p>核对框里的人，选好姓名后归入对应相册。</p>}</div>
        <div className="child-album-filters" role="group" aria-label="素材类型">
          {(["", "photo", "frame", "face"] as const).map((value) => <button type="button" key={value}
            aria-pressed={kind === value} onClick={() => { setKind(value); setOffset(0); }}>{value ? kinds[value] : "全部"}</button>)}
        </div>
      </div>
      {error && <div className="child-album-empty" role="alert"><p>{error}</p>
        <button className="button" type="button" onClick={() => setReload((value) => value + 1)}>重试</button></div>}
      {loading && <p className="child-album-empty" role="status">正在打开相册…</p>}
      {!loading && !error && data && <>
        {!data.items.length && <p className="child-album-empty">{kind ? "这个目录里暂时没有这类素材。"
          : activeAlbum ? "这本相册还没有素材。核验后归入这里，已审核观察里的照片也会在这里显示。"
            : "暂时没有需要核验的素材。导入观察照片或视频，处理完成后可在这里查看。"}</p>}
        <div className="child-album-grid">
          {data.items.map((item) => {
            const first = item.images.find((img) => kind ? img.kind === kind : img.kind !== "face") || item.images[0];
            const Icon = kindIcons[first.kind];
            const url = kind === "face" ? `${first.url}?thumbnail=true` : item.thumbnail;
            return <button type="button" className="child-album-tile" key={item.id} onClick={() => open(item)}>
              <span className="child-album-tile-image"><Cover key={url} url={url} fallback="media" />
                <span className="child-album-kind"><Icon size={14} /> {imageLabel(first)}</span></span>
              <span className="child-album-tile-meta">
                <strong>{item.child_id ? item.filename : item.suggested_id
                  ? `建议姓名 · ${names.get(item.suggested_id)}` : "等待老师确认姓名"}</strong>
                <small>{dateLabel(item.observed_at, true)} · {states[item.state]}</small>
              </span>
            </button>;
          })}
        </div>
        {data.total > data.page_size && <nav className="child-album-pager" aria-label="相册分页">
          <button className="button" type="button" aria-label="上一页" disabled={offset === 0}
            onClick={() => setOffset(offset - data.page_size)}><ChevronLeft size={17} /></button>
          <span>{offset + 1}–{Math.min(data.total, offset + data.page_size)} / {data.total}</span>
          <button className="button" type="button" aria-label="下一页" disabled={offset + data.page_size >= data.total}
            onClick={() => setOffset(offset + data.page_size)}><ChevronRight size={17} /></button>
        </nav>}
      </>}
    </div>

    {entry && image && <Dialog title={entry.child_id ? `${names.get(entry.child_id)}的素材` : "核验人物"} wide
      subtitle={`${entry.filename} · ${dateLabel(entry.observed_at)}`} onClose={() => { if (!busy) setEntry(undefined); }}>
      <div className="child-album-detail">
        <Preview key={image.id} image={image} />
        {entry.images.length > 1 && <div className="child-album-filters" role="group" aria-label="素材画面">
          {entry.images.map((item) => <button type="button" key={item.id} disabled={busy} aria-pressed={item.id === imageId}
            onClick={() => { setImageId(item.id); setRemove(undefined); }}>{imageLabel(item)}</button>)}
        </div>}
        <div className="child-album-check">
          <label>这是谁？
            <select value={targetId} disabled={busy} onChange={(event) => { setTargetId(event.target.value); setRemove(undefined); }}>
              <option value="">选择本班幼儿</option>
              {data?.albums.map((album) => <option key={album.child_id} value={album.child_id}>{album.name}</option>)}
            </select>
          </label>
          <button type="button" className="button primary" disabled={busy || !targetId || entry.child_id === targetId}
            onClick={() => void edit("assign")}>{entry.child_id ? "保存更正" : "确认归入相册"}</button>
        </div>
        {entry.suggested_id && !entry.child_id && <p className="muted">系统建议为{names.get(entry.suggested_id)}，请看画面确认。</p>}
        <div className="child-album-actions">
          <button type="button" className="button" disabled={busy} onClick={() => { setEntry(undefined); onSource(entry.source, entry.parent_id); }}>查看来源</button>
          <button type="button" className="button danger" disabled={busy} onClick={() => setRemove("remove_image")}>移除此画面</button>
          {entry.images.length > 1 && <button type="button" className="button danger" disabled={busy} onClick={() => setRemove("remove_entry")}>移出整份素材</button>}
        </div>
        {remove && <div className="record-delete-box">
          <p>{remove === "remove_entry" ? "这份素材的所有画面会从相册移除。" : "当前画面会从相册移除。"} 原始观察素材仍可在来源中查看。</p>
          <button type="button" className="button danger" disabled={busy} onClick={() => void edit(remove)}>确认移除</button>
          <button type="button" className="button" disabled={busy} onClick={() => setRemove(undefined)}>取消</button>
        </div>}
      </div>
    </Dialog>}
  </section>;
}
