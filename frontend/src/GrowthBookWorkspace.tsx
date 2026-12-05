import { useEffect, useState } from "react";
import { BookOpen, Sparkles } from "lucide-react";
import { api, post, type Child, type Observation } from "./api";
import ChildPocketWorld from "./ChildPocketWorld";
import type { BookEdition } from "./growthBookData";
import { Dialog } from "./visuals";
import "./family-experience.css";

const root = "/growth-books";
const labels: Record<BookEdition["state"], string> = {
  queued: "等待生成", generating: "正在生成", draft: "待老师预览", published: "已发布",
  withdrawn: "已撤回", superseded: "历史版本", failed: "生成未完成",
};
const inProgress = (book: BookEdition) => book.state === "queued" || book.state === "generating";
const localDay = () => new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Shanghai" }).format(new Date());
type PortraitStatus = { available: boolean; configured: boolean };
const visualHints = {
  needs_portrait: "部分故事缺少原素材，可授权一张人脸参考照后补图。",
  unavailable: "图片生成服务暂未完成。成长书文字和原始素材已保留。",
  partial: "部分插图还未生成，可重试补齐。",
};

export default function GrowthBookWorkspace({ child, observations, canEdit, reduced, onClose, onOpenObservation, notice }: {
  child: Child; observations: Observation[]; canEdit: boolean; reduced: boolean;
  onClose: () => void; onOpenObservation: (id: string) => void; notice: (text: string, error?: boolean) => void;
}) {
  const [selected, setSelected] = useState<BookEdition>();
  const [editions, setEditions] = useState<BookEdition[] | null>(null);
  const [start, setStart] = useState(() => localDay().slice(0, 7) + "-01");
  const [end, setEnd] = useState(localDay);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const [portrait, setPortrait] = useState<PortraitStatus>();
  const [portraitError, setPortraitError] = useState("");
  const [confirmRevoke, setConfirmRevoke] = useState(false);
  const waiting = editions?.some(inProgress) ?? false;
  const canConfigure = canEdit && child.consent && !child.withdrawn;
  const portraitPath = `${root}/portraits/${encodeURIComponent(child.id)}`;

  useEffect(() => {
    const controller = new AbortController();
    let timer: number | undefined;
    async function load() {
      try {
        const result = await api<BookEdition[]>(`${root}?child_id=${encodeURIComponent(child.id)}`, { signal: controller.signal });
        if (controller.signal.aborted) return;
        setEditions(result);
        if (result.some(inProgress)) timer = window.setTimeout(() => void load(), 1800);
      } catch (issue) {
        if (!controller.signal.aborted) setError((issue as Error).message);
      }
    }
    void load();
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [child.id, revision]);

  useEffect(() => {
    const controller = new AbortController();
    setPortrait(undefined);
    setPortraitError("");
    setConfirmRevoke(false);
    if (canConfigure) {
      api<PortraitStatus>(portraitPath, { signal: controller.signal }).then(setPortrait).catch((issue: Error) => {
        if (!controller.signal.aborted) setPortraitError(issue.message);
      });
    }
    return () => controller.abort();
  }, [portraitPath, canConfigure]);

  async function changePortrait(data?: FormData) {
    setBusy(true);
    setPortraitError("");
    try {
      setPortrait(await api<PortraitStatus>(portraitPath, data ? { method: "POST", body: data } : { method: "DELETE" }));
      setConfirmRevoke(false);
      setRevision((value) => value + 1);
      notice(data ? "已保存这名幼儿的人脸参考，可生成新版补图" : "已撤回人脸参考和相关插图");
      return true;
    } catch (issue) {
      setPortraitError((issue as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function create(range: { start: string; end: string }, retryIllustrations = false) {
    setBusy(true);
    setError("");
    try {
      const book = await post<BookEdition>(root, {
        class_id: child.class_id, child_id: child.id, start: range.start, end: range.end, retry_illustrations: retryIllustrations,
      });
      setEditions((previous) => [book, ...(previous ?? []).filter((item) => item.id !== book.id)]);
      setRevision((value) => value + 1);
      if (inProgress(book)) notice("开始根据已确认的观察生成成长书");
      else if (book.state !== "failed") await preview(book.id);
    } catch (issue) {
      setError((issue as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function preview(id: string) {
    setBusy(true);
    setError("");
    try {
      const book = await api<BookEdition>(`${root}/${id}`);
      if (!book.content) throw new Error("观察资料已更新，请重新生成后查看。");
      setSelected(book);
    } catch (issue) {
      setError((issue as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function changePublication(id: string, action: "publish" | "withdraw") {
    setBusy(true);
    setError("");
    try {
      const book = await post<BookEdition>(`${root}/${id}/${action}`, {});
      setSelected(book.content ? book : undefined);
      setRevision((value) => value + 1);
      notice(action === "publish" ? "这版已发布，绑定的家长可以阅读" : "已撤回家长阅读权限");
    } catch (issue) {
      setError((issue as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (selected?.content) {
    return <ChildPocketWorld child={child} book={selected} observations={observations} reduced={reduced}
      onClose={() => { setSelected(undefined); setError(""); }}
      onOpenObservation={onOpenObservation} notice={notice}
      actions={<>
        <details className="family-book-sources">
          <summary>观察依据</summary>
          <ul>{selected.content.stories.map((story, index) => (
            <li key={index}><button type="button" onClick={() => story.source_id && onOpenObservation(story.source_id)}>
              {story.date} · {story.source_title || story.title}
            </button></li>
          ))}</ul>
        </details>
        {canEdit && selected.state === "published" && <button type="button" className="gb-action-btn" disabled={busy}
          onClick={() => void changePublication(selected.id, "withdraw")}>撤回</button>}
        {canEdit && (selected.state === "draft" || selected.state === "withdrawn") && <button type="button"
          className="gb-action-btn primary" disabled={busy} onClick={() => void changePublication(selected.id, "publish")}>发布给家长</button>}
        {error && <span className="family-tour-error" role="alert">{error}</span>}
      </>}
    />;
  }

  return <Dialog title={`${child.name}的成长书`} onClose={onClose}>
    <div className="dialog-body family-book-manager">
      {canConfigure && <form onSubmit={(event) => {
        event.preventDefault();
        void create({ start, end });
      }}>
        <label>开始日期<input type="date" value={start} max={end} required onChange={(event) => setStart(event.target.value)} /></label>
        <label>结束日期<input type="date" value={end} min={start} required onChange={(event) => setEnd(event.target.value)} /></label>
        <button type="submit" className="button primary" disabled={busy || waiting || !start || !end || start > end}>
          <Sparkles size={15} /> 生成成长书
        </button>
      </form>}
      {canConfigure && <details className="family-book-portrait">
        <summary>缺图时用幼儿人脸生成配图{portrait?.configured ? " · 已设置" : ""}</summary>
        <p>成长书优先使用对应观察的照片或视频截帧。缺图时，才把这名幼儿的单人头像和对应故事发送给 OpenAI 生成插图，书中会标注「AI 情境插图」。</p>
        {portrait?.available === false && <p role="status">图片生成服务当前不可用，可先设置人脸参考。</p>}
        {portrait?.configured && <p>更换参考照或撤回授权会移除之前生成的相关插图。</p>}
        <form onSubmit={async (event) => {
          event.preventDefault();
          const form = event.currentTarget;
          if (await changePortrait(new FormData(form))) form.reset();
        }}>
          <label>单人正脸照片<input name="photo" type="file" accept="image/jpeg,image/png,image/webp" required /></label>
          <label>监护人同意记录编号<input name="consent_reference" type="text" maxLength={200} required /></label>
          <label className="family-book-consent">
            <input name="consent_confirmed" type="checkbox" value="true" required />
            <span>监护人已同意把这张幼儿照片交给 OpenAI 生成成长书插图。</span>
          </label>
          <button type="submit" className="button" disabled={busy}>{portrait?.configured ? "更换参考照" : "保存参考照"}</button>
          {portrait?.configured && <button type="button" className="button" disabled={busy}
            onClick={() => setConfirmRevoke(true)}>撤回授权</button>}
        </form>
        {confirmRevoke && <div className="family-book-revoke">
          <p>撤回后，这名幼儿的参考照及相关 AI 插图将移除。</p>
          <button type="button" className="button" disabled={busy} onClick={() => void changePortrait()}>确认撤回</button>
          <button type="button" className="button" disabled={busy} onClick={() => setConfirmRevoke(false)}>取消</button>
        </div>}
        {portraitError && <p className="family-tour-error" role="alert">{portraitError}</p>}
      </details>}
      {waiting && <p role="status">正在整理观察并为缺图的故事配图。可以先关闭，稍后回来预览。</p>}
      {error && <p className="family-tour-error" role="alert">{error}</p>}
      {!editions && !error && <p role="status">正在查找成长书…</p>}
      {editions?.length === 0 && <p>还没有成长书。选好日期后，可根据已确认的观察生成。</p>}
      {editions?.map((edition) => <article className="family-book-version" key={edition.id}>
        <div><strong>{edition.title || "成长书"}</strong><small>{edition.start} 至 {edition.end} · {labels[edition.state]}</small>
          {!inProgress(edition) && edition.visual_status && edition.visual_status !== "ready" && <small>{visualHints[edition.visual_status]}</small>}
        </div>
        {edition.error && <small role="status">{edition.error}</small>}
        {canEdit && edition.state === "failed" && <button type="button" className="button"
          disabled={busy || waiting} onClick={() => void create(edition)}>重试</button>}
        {canConfigure && portrait?.configured && (edition.state === "draft" || edition.state === "published")
          && (!edition.visual_status || edition.visual_status === "needs_portrait") && <button type="button" className="button" disabled={busy || waiting}
            onClick={() => void create(edition)}>生成配图新版</button>}
        {canConfigure && portrait?.configured && edition.state === "draft"
          && (edition.visual_status === "partial" || edition.visual_status === "unavailable") && <button type="button" className="button"
            disabled={busy || waiting} onClick={() => void create(edition, true)}>重试配图</button>}
        {!inProgress(edition) && edition.state !== "failed" && <button type="button" className="button" disabled={busy}
          onClick={() => void preview(edition.id)}><BookOpen size={15} /> 预览</button>}
      </article>)}
    </div>
  </Dialog>;
}
