import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { BookOpen, Glasses, Sprout } from "lucide-react";
import { api, post, type Child } from "./api";
import ChildPocketWorld from "./ChildPocketWorld";
import type { BookEdition } from "./growthBookData";
import type { OrienteeringRealMoment } from "./OrienteeringHud";
import { TourOverlay, type TourFocusTarget } from "./ParentTourOverlay";
import "./office.css";
import "./family-experience.css";

const Classroom = lazy(() => import("./OfficeScene3D"));
const root = "/family/books";
const noRecords: [] = [];
const familyScene = { data: null, desks: {}, working: null, pending: null, activity: "", activityDetail: "" };

export default function FamilyReading() {
  const [config, setConfig] = useState<{ enabled: boolean; corp_id: string }>();
  const [books, setBooks] = useState<BookEdition[]>();
  const [selected, setSelected] = useState<BookEdition>();
  const [signedOut, setSignedOut] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [tour, setTour] = useState(false);
  const [orienteering, setOrienteering] = useState<{ active: boolean; realMoment: OrienteeringRealMoment | null }>({
    active: false,
    realMoment: null,
  });
  const [openPrintMode, setOpenPrintMode] = useState(false);
  const [focus, setFocus] = useState<{ target: TourFocusTarget; nonce: number }>();
  const vrHeadOffsetRef = useRef({ yaw: 0, pitch: 0 });
  const vrPoseHandlerRef = useRef<((pose: { dYaw: number; dPitch: number }) => void) | null>(null);

  async function load(signal?: AbortSignal) {
    try {
      const data = await api<BookEdition[]>(root, { signal });
      if (!signal?.aborted) {
        setBooks(data);
        setSignedOut(false);
      }
    } catch (issue) {
      if (signal?.aborted) return;
      if ((issue as Error & { status?: number }).status === 401) setSignedOut(true);
      else setError((issue as Error).message);
    }
  }

  useEffect(() => {
    const controller = new AbortController();
    void api<NonNullable<typeof config>>("/family/config", { signal: controller.signal }).then((data) => {
      if (controller.signal.aborted) return;
      setConfig(data);
      if (data.enabled) void load(controller.signal);
    }).catch((issue: Error) => {
      if (!controller.signal.aborted) setError(issue.message);
    });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (!selected) return;
    const controller = new AbortController();
    const verify = () => void api(`${root}/${selected.id}`, { signal: controller.signal }).catch((issue: Error) => {
      if (controller.signal.aborted || ![401, 403, 404].includes((issue as Error & { status?: number }).status ?? 0)) return;
      setSelected(undefined);
      setTour(false);
      setError("这本成长书的阅读权限已变更。");
      void load();
    });
    const timer = window.setInterval(verify, 20000);
    window.addEventListener("focus", verify);
    return () => {
      controller.abort();
      window.clearInterval(timer);
      window.removeEventListener("focus", verify);
    };
  }, [selected?.id]);

  async function login() {
    if (!config?.enabled || busy) return;
    setBusy(true);
    setError("");
    try {
      const dd = await import("dingtalk-jsapi");
      const code = await new Promise<string>((resolve, reject) => {
        const fail = () => reject(new Error("请在钉钉中打开学校发送的成长书入口。"));
        const timer = window.setTimeout(fail, 10000);
        dd.ready(() => {
          dd.runtime.permission.requestAuthCode({ corpId: config.corp_id })
            .then((result) => { clearTimeout(timer); resolve(result.code); })
            .catch(() => { clearTimeout(timer); fail(); });
        });
        dd.error(() => { clearTimeout(timer); fail(); });
      });
      await post("/family/auth/dingtalk", { code });
      await load();
    } catch (issue) {
      setError((issue as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function read(id: string) {
    setBusy(true);
    setError("");
    try {
      setSelected(await api<BookEdition>(`${root}/${id}`));
    } catch (issue) {
      setError((issue as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function logout() {
    try {
      await post("/family/auth/logout", {});
      setBooks(undefined);
      setSelected(undefined);
      setSignedOut(true);
    } catch (issue) {
      setError((issue as Error).message);
    }
  }

  const reduced = document.documentElement.dataset.reducedMotion === "true";
  if (selected?.content) {
    const child: Child = { id: selected.id, class_id: "", code: "", name: selected.child_name || "孩子",
      consent: true, display_consent: true, withdrawn: false };
    if (tour) return <div className="family-tour-stage scene-mode">
      <Suspense fallback={<p role="status">正在打开沉浸空间教室…</p>}>
        <Classroom roles={noRecords} handoffs={noRecords} reduced={reduced} connected={false} pending={0} vrTour={!orienteering.active}
          vrHeadOffsetRef={vrHeadOffsetRef} onVrPose={(pose) => vrPoseHandlerRef.current?.(pose)}
          layoutTool="move" selectedLayoutZone={null} onSelectLayoutZone={() => {}} lighting="morning" blocked={false}
          focusTarget={focus?.target} focusNonce={focus?.nonce} onSelect={() => {}} snapshot={familyScene} onSpaceSelect={() => {}}
          orienteeringActive={orienteering.active}
          orienteeringChildName={child.name}
          orienteeringRealMoment={orienteering.realMoment}
          onOrienteeringChange={(next) => setOrienteering((cur) => ({ ...cur, active: next }))} />
      </Suspense>
      {!orienteering.active && (
        <TourOverlay route={`/family/books/${selected.id}`} onClose={() => setTour(false)}
          vrHeadOffsetRef={vrHeadOffsetRef} vrPoseHandlerRef={vrPoseHandlerRef}
          openBook={() => { setOpenPrintMode(false); setTour(false); }}
          openPrintBook={() => { setOpenPrintMode(true); setTour(false); }}
          onStartOrienteering={({ realMoment }) => setOrienteering({ active: true, realMoment })}
          onFocusStop={(target) => setFocus((previous) => ({ target, nonce: (previous?.nonce ?? 0) + 1 }))} />
      )}
    </div>;
    return <ChildPocketWorld child={child} book={selected} observations={noRecords} reduced={reduced}
      initialPrintMode={openPrintMode}
      onClose={() => { setOpenPrintMode(false); setSelected(undefined); }} notice={setError}
      actions={<button type="button" className="gb-action-btn primary" onClick={() => { setOpenPrintMode(false); setFocus(undefined); setTour(true); }}>
        <Glasses size={15} /> 空间漫游
      </button>} />;
  }

  return <main className="family-reading">
    <header><Sprout size={24} /><h1>氧气教室 · 成长书</h1>
      {books && <button type="button" onClick={() => void logout()}>退出</button>}
    </header>
    {error && <p role="alert">{error}</p>}
    {!config && !error && <p role="status">正在打开成长书…</p>}
    {config && !config.enabled && <p>家长阅读入口尚未开放。</p>}
    {signedOut && <button type="button" className="button primary" disabled={busy} onClick={() => void login()}>
      {busy ? "正在验证…" : "通过钉钉登录"}
    </button>}
    {books?.length === 0 && <p>老师发布成长书后，会显示在这里。</p>}
    {books?.map((book) => <button type="button" key={book.id} className="family-library-book" disabled={busy} onClick={() => void read(book.id)}>
      <BookOpen size={24} /><span><strong>{book.title}</strong><small>{book.child_name} · {book.start} 至 {book.end}</small></span>
    </button>)}
  </main>;
}
