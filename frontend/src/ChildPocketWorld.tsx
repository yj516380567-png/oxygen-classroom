import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  Blocks,
  CheckCircle2,
  ChevronRight,
  Compass,
  Heart,
  Image as ImageIcon,
  Leaf,
  Palette,
  Play,
  Printer,
  SlidersHorizontal,
  Sparkles,
  Sprout,
  Users,
  X,
} from "lucide-react";
import { type Child, type Observation } from "./api";
import { ChildGrowthMeeting } from "./ChildGrowthMeeting";
import { FamilyTalkCard } from "./FamilyTalkCard";
import { GrowthBookPrintView } from "./GrowthBookPrintView";
import {
  buildGrowthBookModel,
  type BookEdition,
  type BookImageOrigin,
  type BookMoment,
  type GalleryArtifact,
  type TerritoryId,
} from "./growthBookData";
import "./growth-book.css";

type Props = {
  child: Child;
  book: BookEdition;
  actions?: React.ReactNode;
  observations: Observation[];
  reduced: boolean;
  initialPrintMode?: boolean;
  onClose: () => void;
  onOpenObservation?: (obsId: string) => void;
  notice: (msg: string, error?: boolean) => void;
};

type BookView = "magazine" | "river" | "map" | "gallery";
type MapSubTab = "stories" | "discoveries" | "next";

const TERRITORY_ICON: Record<TerritoryId, typeof Leaf> = {
  nature: Leaf,
  blocks: Blocks,
  creative: Palette,
  social: Users,
};

const TERRITORY_ORDER: TerritoryId[] = ["nature", "blocks", "creative", "social"];

function BookPhoto({ src, className, origin, ...props }: React.ImgHTMLAttributes<HTMLImageElement> & { origin?: BookImageOrigin }) {
  if (!src) return <span className={`gb-photo-empty ${className || ""}`} role="img" aria-label="暂无配图"><ImageIcon size={21} /></span>;
  const image = <img src={src} className={className} {...props} />;
  return origin === "illustration" ? <span className="gb-generated-photo">{image}<span className="gb-image-origin">AI 情境插图</span></span> : image;
}

export default function ChildPocketWorld({
  child,
  book,
  actions,
  observations,
  reduced,
  initialPrintMode = false,
  onClose,
  onOpenObservation,
  notice,
}: Props) {
  const consented = child.consent && !child.withdrawn;
  const model = useMemo(() => buildGrowthBookModel(child, book, observations), [child, book, observations]);

  const [view, setView] = useState<BookView>("magazine");
  const [printPreviewOpen, setPrintPreviewOpen] = useState(initialPrintMode);
  const [selectedMomentId, setSelectedMomentId] = useState<string>(
    () => model.moments[model.moments.length - 1]?.id ?? "",
  );
  const [activeTerritory, setActiveTerritory] = useState<TerritoryId>(model.magazine.featuredTerritories[0] || "nature");
  const [mapSubTab, setMapSubTab] = useState<MapSubTab>("stories");
  const [galleryFilter, setGalleryFilter] = useState<TerritoryId | "all">("all");
  const [meetingOpen, setMeetingOpen] = useState(false);

  // Interactive Before/After comparison curtain slider in Growth River
  const [curtainOpen, setCurtainOpen] = useState(false);
  const [curtainPos, setCurtainPos] = useState(50);

  // Parallax states (Magazine Hero Scroll + Island 3-Layer Depth Parallax)
  const [heroScroll, setHeroScroll] = useState(0);
  const [parallax, setParallax] = useState({ x: 0, y: 0 });
  const magScrollRef = useRef<HTMLDivElement>(null);
  const riverStripRef = useRef<HTMLDivElement>(null);
  const riverDrag = useRef<{ active: boolean; startX: number; scrollLeft: number; moved: boolean }>({
    active: false,
    startX: 0,
    scrollLeft: 0,
    moved: false,
  });

  // Warm Gallery / Story Lightbox
  const [lightbox, setLightbox] = useState<{
    title: string;
    date: string;
    territoryName: string;
    photo: string;
    photoOrigin?: BookImageOrigin;
    quote: string;
    teacherNote: string;
    discovery?: string;
    nextStep?: string;
    clues?: string[];
    realObs?: Observation;
  } | null>(null);

  // Reset per-child state cleanly when switching children
  useEffect(() => {
    setSelectedMomentId(model.moments[model.moments.length - 1]?.id ?? "");
    setActiveTerritory(model.magazine.featuredTerritories[0] || "nature");
    setMapSubTab("stories");
    setGalleryFilter("all");
    setLightbox(null);
    setCurtainOpen(false);
  }, [child.id, model]);

  // Escape closes print preview -> lightbox -> curtain -> meeting -> whole book cleanly
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (meetingOpen) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (printPreviewOpen) setPrintPreviewOpen(false);
      else if (lightbox) setLightbox(null);
      else if (curtainOpen) setCurtainOpen(false);
      else onClose();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose, meetingOpen, printPreviewOpen, lightbox, curtainOpen]);

  const activeMoment =
    model.moments.find((m) => m.id === selectedMomentId) ||
    model.moments[model.moments.length - 1];
  const activeMomentIdx = Math.max(
    0,
    model.moments.findIndex((m) => m.id === activeMoment?.id),
  );
  const activeTerritoryProfile = model.territories[activeTerritory];

  const filteredArtifacts = useMemo(
    () =>
      galleryFilter === "all"
        ? model.artifacts
        : model.artifacts.filter((a) => a.territory === galleryFilter),
    [model.artifacts, galleryFilter],
  );

  function jumpToTerritory(id: TerritoryId) {
    setActiveTerritory(id);
    setMapSubTab("stories");
    setView("map");
  }

  function openMomentLightbox(m: BookMoment) {
    setLightbox({
      title: m.title,
      date: m.shortDate,
      territoryName: model.territories[m.territory].name,
      photo: m.photo,
      photoOrigin: m.photoOrigin,
      quote: m.quote,
      teacherNote: m.teacherNote,
      discovery: m.discovery,
      nextStep: m.nextStep,
      clues: m.clues,
      realObs: m.realObs,
    });
  }

  function openArtifactLightbox(art: GalleryArtifact) {
    const linked = art.realObsId
      ? observations.find((o) => o.id === art.realObsId)
      : undefined;
    setLightbox({
      title: art.title,
      date: art.date,
      territoryName: art.territoryName,
      photo: art.photo,
      photoOrigin: art.photoOrigin,
      quote: art.quote,
      teacherNote: art.caption,
      realObs: linked,
    });
  }

  function handleIslandMove(e: React.PointerEvent<HTMLDivElement>) {
    if (reduced) return;
    const rect = e.currentTarget.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const nx = ((e.clientX - rect.left) / rect.width - 0.5) * 2;
    const ny = ((e.clientY - rect.top) / rect.height - 0.5) * 2;
    setParallax({ x: Number(nx.toFixed(3)), y: Number(ny.toFixed(3)) });
  }

  return (
    <div
      className="gb-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={`氧气教室 · ${child.name}的成长书`}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className={`gb-shell ${reduced ? "is-reduced" : ""}`}>
        {/* Ambient Seasonal Floating Watercolor Motes (pure CSS, disabled in reduced motion) */}
        {!reduced && (
          <div className="gb-ambient-leaves" aria-hidden="true">
            <span className="gb-mote gb-mote-1" />
            <span className="gb-mote gb-mote-2" />
            <span className="gb-mote gb-mote-3" />
            <span className="gb-mote gb-mote-4" />
          </div>
        )}

        {/* ==================== EDITORIAL TOP NAVIGATION ==================== */}
        <header className="gb-topbar">
          <div className="gb-brand">
            <span className="gb-brand-mark" aria-hidden="true">
              <Sprout size={18} />
            </span>
            <div className="gb-brand-text">
              <strong>
                氧气教室 · {consented ? `${child.name}的成长书` : "我的成长书"}
              </strong>
            </div>
          </div>

          {consented && (
            <nav className="gb-nav-pills" role="tablist" aria-label="成长书章节">
              {(
                [
                  { id: "magazine", label: "成长杂志" },
                  { id: "river", label: "成长时间河" },
                  { id: "map", label: "兴趣地图" },
                  { id: "gallery", label: "作品收藏" },
                ] as { id: BookView; label: string }[]
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={view === tab.id}
                  className={view === tab.id ? "active" : ""}
                  onClick={() => setView(tab.id)}
                >
                  {tab.label}
                </button>
              ))}
            </nav>
          )}

          <div className="gb-topbar-actions">
            {actions}
            {consented && (
              <button
                type="button"
                className="gb-action-btn"
                title="按板块逐页打印或导出 PDF"
                onClick={() => setPrintPreviewOpen(true)}
              >
                <Printer size={14} /> <span>分页打印</span>
              </button>
            )}
            {consented && onOpenObservation && <button type="button" className="gb-action-btn"
              onClick={() => setMeetingOpen(true)}><Users size={14} /> <span>成长观察会</span></button>}
            <button
              type="button"
              className="gb-close-btn"
              onClick={onClose}
              aria-label="关闭成长书"
            >
              <X size={18} />
            </button>
          </div>
        </header>

        {/* ==================== CONSENT PRIVACY GATE ==================== */}
        {!consented ? (
          <div className="gb-unconsented">
            <Sprout size={34} />
            <h3>采集授权待确认</h3>
            <p>遵循幼儿隐私保护红线，仅对已授权且未撤回的幼儿呈现个人成长书。</p>
          </div>
        ) : (
          <div className="gb-stage-body">
            {/* ==================== TAB 1: 成长杂志 ==================== */}
            {view === "magazine" && (
              <div
                ref={magScrollRef}
                className="gb-view gb-magazine-view"
                onScroll={(e) => {
                  if (!reduced) setHeroScroll(Math.min(120, e.currentTarget.scrollTop));
                }}
              >
                {/* Full-Bleed Atmospheric Magazine Cover with Parallax + Torn Paper Edge */}
                <section className={`gb-mag-hero${model.magazine.heroPhoto ? "" : " gb-mag-hero--text"}`}>
                  {model.magazine.heroPhoto && <div
                    className="gb-mag-hero-bg"
                    style={{
                      backgroundImage: `url("${model.magazine.heroPhoto}")`,
                      transform: reduced ? undefined : `translate3d(0, ${heroScroll * 0.24}px, 0) scale(${1.02 + heroScroll * 0.0003})`,
                    }}
                  />}
                  {model.magazine.heroPhoto && <div className="gb-mag-hero-veil" />}
                  <div className="gb-mag-hero-copy">
                    <span className="gb-mag-issue">{model.magazine.issueLabel}</span>
                    {model.magazine.heroPhotoOrigin === "illustration" && <span className="gb-cover-origin">AI 情境插图</span>}
                    <h1>{model.magazine.title}</h1>
                    <div className="gb-mag-hero-ctas">
                      <button
                        type="button"
                        className="gb-hero-pill"
                        onClick={() => setView("map")}
                      >
                        <Compass size={14} /> 漫步 {child.name} 的兴趣地图 <ArrowRight size={13} />
                      </button>
                      <button
                        type="button"
                        className="gb-hero-pill ghost"
                        onClick={() => setView("river")}
                      >
                        沿着成长时间河回看
                      </button>
                    </div>
                  </div>
                  {/* Organic Hand-Torn Cream Paper Deckle Edge */}
                  <svg
                    className="gb-torn-edge"
                    viewBox="0 0 1440 58"
                    preserveAspectRatio="none"
                    aria-hidden="true"
                  >
                    <path
                      d="M0,34 Q68,16 142,29 T296,24 T456,31 T618,18 T784,28 T948,20 T1110,30 T1278,19 T1440,28 L1440,58 L0,58 Z"
                      fill="#faf6ee"
                    />
                  </svg>
                </section>

                {/* Magazine Paper Spread */}
                <section className="gb-mag-spread">
                  <div className="gb-mag-left">
                    {/* Featured Interests Growing Here */}
                    <div className="gb-section-head">
                      <button
                        type="button"
                        className="gb-section-link"
                        onClick={() => setView("map")}
                      >
                        <span>最近的兴趣在这里生长</span>
                        <ChevronRight size={16} />
                      </button>
                    </div>
                    <div className="gb-interest-trio">
                      {model.magazine.featuredTerritories.map((tid, idx) => {
                        const t = model.territories[tid];
                        return (
                          <button
                            key={tid}
                            type="button"
                            className="gb-interest-mini"
                            style={{ animationDelay: `${idx * 75}ms` }}
                            onClick={() => jumpToTerritory(tid)}
                          >
                            <div className="gb-interest-mini-img">
                              <BookPhoto src={t.photo} origin={t.photoOrigin} alt={t.name} loading="lazy" />
                            </div>
                            <strong>{t.name}</strong>
                            <small>（{t.shortDesc}）</small>
                          </button>
                        );
                      })}
                    </div>

                    {/* Then vs Now Quick Contrast Card */}
                    <div
                      className="gb-mag-then-now"
                      role="button"
                      tabIndex={0}
                      onClick={() => {
                        setView("river");
                        setCurtainOpen(true);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          setView("river");
                          setCurtainOpen(true);
                        }
                      }}
                    >
                      <div className="gb-mag-tn-head">
                        <h3>两段观察对照</h3>
                        <span>
                          拉帘细看变化 <ArrowUpRight size={13} />
                        </span>
                      </div>
                      <div className="gb-mag-tn-body">
                        <div className="gb-mag-tn-col">
                          <img
                            className="gb-tn-leaf-thumb"
                            src={model.thenNow.thenPhoto}
                            alt="那时候"
                          />
                          <div>
                            <strong>那时候</strong>
                            <p>{model.thenNow.thenText}</p>
                          </div>
                        </div>
                        <span className="gb-tn-arrow" aria-hidden="true">
                          <ArrowRight size={18} />
                        </span>
                        <div className="gb-mag-tn-col">
                          <img
                            className="gb-tn-leaf-thumb is-now"
                            src={model.thenNow.nowPhoto}
                            alt="现在"
                          />
                          <div>
                            <strong>现在</strong>
                            <p>{model.thenNow.nowText}</p>
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Right Column: Teacher Observation + Editable Parent Echo with Polaroid */}
                  <div className="gb-mag-right">
                    <article className="gb-teacher-note-card">
                      <header>
                        <span className="gb-note-icon">
                          <BookOpen size={15} />
                        </span>
                        <h3>老师的观察</h3>
                      </header>
                      <p>{model.magazine.teacherObservation}</p>
                    </article>

                    {/* If child has a real confirmed observation, surface instant bedtime talk card */}
                    {onOpenObservation && model.primaryRealObs && (
                      <div className="gb-mag-real-talk">
                        <FamilyTalkCard
                          observation={model.primaryRealObs}
                          consented={consented}
                          notice={notice}
                          compact
                        />
                      </div>
                    )}
                  </div>
                </section>
              </div>
            )}

            {/* ==================== TAB 2: 成长时间河 ==================== */}
            {view === "river" && (
              <div className="gb-view gb-river-view">
                {/* Delicate Watercolor Botanical Corner Sprig */}
                <img
                  className="gb-corner-sprig"
                  src={model.botanicalSprig}
                  alt=""
                  aria-hidden="true"
                />

                <header className="gb-river-header">
                  <h2>{child.name}的成长时间河</h2>
                  <p>沿着生活中的真实片段，看见{child.name}的好奇、探索与思考如何一步步流淌生长。</p>
                </header>

                {/* Animated Emerald Phase River Bar */}
                <div className="gb-river-phases" aria-label="成长阶段进度">
                  <div className="gb-river-line-track">
                    <div
                      className="gb-river-line-fill"
                      style={{
                        width: `${((activeMomentIdx + 0.5) / Math.max(1, model.moments.length)) * 100}%`,
                      }}
                    />
                  </div>
                  <div className="gb-river-phase-labels">
                    {model.riverPhases.map((phase) => {
                      const isCurrent = activeMoment?.monthGroup === phase.key;
                      return (
                        <button
                          key={phase.key}
                          type="button"
                          className={`gb-phase-dot ${isCurrent ? "active" : ""}`}
                          onClick={() => {
                            const match = model.moments.find((m) => m.monthGroup === phase.key);
                            if (match) setSelectedMomentId(match.id);
                          }}
                        >
                          <span>{phase.label}</span>
                          <i aria-hidden="true" />
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Draggable Horizontal Polaroid Moment Cards */}
                <div
                  ref={riverStripRef}
                  className="gb-river-strip"
                  onPointerDown={(e) => {
                    const el = riverStripRef.current;
                    if (!el) return;
                    riverDrag.current = {
                      active: true,
                      startX: e.clientX,
                      scrollLeft: el.scrollLeft,
                      moved: false,
                    };
                  }}
                  onPointerMove={(e) => {
                    if (!riverDrag.current.active || !riverStripRef.current) return;
                    const dx = e.clientX - riverDrag.current.startX;
                    if (Math.abs(dx) > 6) riverDrag.current.moved = true;
                    riverStripRef.current.scrollLeft = riverDrag.current.scrollLeft - dx;
                  }}
                  onPointerUp={() => {
                    riverDrag.current.active = false;
                  }}
                  onPointerLeave={() => {
                    riverDrag.current.active = false;
                  }}
                >
                  {model.moments.map((moment, idx) => {
                    const active = moment.id === activeMoment?.id;
                    return (
                      <article
                        key={moment.id}
                        className={`gb-river-card ${active ? "active" : ""} ${moment.isReal ? "is-real" : ""}`}
                        style={{ animationDelay: `${idx * 65}ms` }}
                        onClick={() => {
                          if (riverDrag.current.moved) return;
                          setSelectedMomentId(moment.id);
                        }}
                      >
                        <div className="gb-river-card-top">
                          <span className="gb-date-pill">{moment.shortDate}</span>
                          {moment.isReal && <span className="gb-real-pill">本班实录</span>}
                        </div>
                        <div className="gb-river-card-photo">
                          <BookPhoto src={moment.photo} origin={moment.photoOrigin} alt={moment.title} loading="lazy" draggable={false} />
                          <button
                            type="button"
                            className="gb-photo-zoom"
                            aria-label={`查看大图：${moment.title}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              setSelectedMomentId(moment.id);
                              openMomentLightbox(moment);
                            }}
                          >
                            <Sparkles size={12} /> 细看
                          </button>
                        </div>
                        <h4>{moment.title}</h4>
                        <p>{moment.quote}</p>
                      </article>
                    );
                  })}
                </div>

                {/* Bottom 3-Column Insight Strip (Then vs Now + Teacher Interpretation + Multi-Photo Evidence) */}
                <section className="gb-river-bottom">
                  {/* Col 1: Then vs Now with Interactive Curtain Slider Toggle */}
                  {model.moments.length > 1 && <div className="gb-river-panel gb-then-now-panel">
                    <div className="gb-panel-head">
                      <h3>两段观察对照</h3>
                      <button
                        type="button"
                        className="gb-curtain-btn"
                        onClick={() => setCurtainOpen((v) => !v)}
                      >
                        <SlidersHorizontal size={12} /> {curtainOpen ? "并排看" : "拉帘对照"}
                      </button>
                    </div>

                    {curtainOpen ? (
                      <div className="gb-curtain-stage">
                        <div className="gb-curtain-frame">
                          <BookPhoto
                            src={model.thenNow.nowPhoto}
                            origin={model.thenNow.nowPhotoOrigin}
                            alt={model.thenNow.nowLabel}
                            className="gb-curtain-img"
                          />
                          <div
                            className="gb-curtain-overlay"
                            style={{ clipPath: `inset(0 ${100 - curtainPos}% 0 0)` }}
                          >
                            <BookPhoto
                              src={model.thenNow.thenPhoto}
                              origin={model.thenNow.thenPhotoOrigin}
                              alt={model.thenNow.thenLabel}
                              className="gb-curtain-img"
                            />
                          </div>
                          <div className="gb-curtain-divider" style={{ left: `${curtainPos}%` }}>
                            <span />
                          </div>
                          <span className="gb-curtain-tag left">{model.thenNow.thenLabel}</span>
                          <span className="gb-curtain-tag right">{model.thenNow.nowLabel}</span>
                        </div>
                        <input
                          type="range"
                          min={8}
                          max={92}
                          value={curtainPos}
                          aria-label="拖动对比那时候与现在"
                          onChange={(e) => setCurtainPos(Number(e.target.value))}
                        />
                      </div>
                    ) : (
                      <div className="gb-then-now-circles">
                        <div className="gb-tn-circle-item">
                          <BookPhoto src={model.thenNow.thenPhoto} origin={model.thenNow.thenPhotoOrigin} alt="那时候" />
                          <strong>{model.thenNow.thenLabel}</strong>
                          <p>{model.thenNow.thenText}</p>
                        </div>
                        <span className="gb-tn-mid-arrow" aria-hidden="true">
                          <ArrowRight size={18} />
                        </span>
                        <div className="gb-tn-circle-item">
                          <BookPhoto src={model.thenNow.nowPhoto} origin={model.thenNow.nowPhotoOrigin} alt="现在" />
                          <strong>{model.thenNow.nowLabel}</strong>
                          <p>{model.thenNow.nowText}</p>
                        </div>
                      </div>
                    )}
                  </div>}

                  {/* Col 2: Dynamic Teacher Interpretation for Selected Moment */}
                  <div className="gb-river-panel gb-interp-panel" key={activeMoment?.id}>
                    <div className="gb-panel-head">
                      <h3>
                        <BookOpen size={15} /> 老师的解读
                      </h3>
                      <span className="gb-moment-badge">{activeMoment?.shortDate}</span>
                    </div>
                    <p>{activeMoment?.teacherNote || model.thenNow.teacherInsight}</p>
                    <div className="gb-clues-pills">
                      {(activeMoment?.clues || ["好奇", "探究", "表达"]).map((clue) => (
                        <span key={clue}>✦ {clue}</span>
                      ))}
                    </div>
                  </div>

                  {/* Col 3: Interactive Stacked Evidence Fan Deck */}
                  <div className="gb-river-panel gb-evidence-panel">
                    <div className="gb-panel-head">
                      <h3>
                        <ImageIcon size={15} /> 相关证据
                      </h3>
                      <button
                        type="button"
                        className="gb-curtain-btn"
                        onClick={() => activeMoment && openMomentLightbox(activeMoment)}
                      >
                        放大查看
                      </button>
                    </div>
                    <div
                      className="gb-evidence-fan"
                      role="button"
                      tabIndex={0}
                      onClick={() => activeMoment && openMomentLightbox(activeMoment)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          if (activeMoment) openMomentLightbox(activeMoment);
                        }
                      }}
                    >
                      {model.moments.slice(-3).map((ev, i) => (
                        <div key={ev.id} className={`gb-fan-card gb-fan-${i}`}>
                          <BookPhoto src={ev.photo} origin={ev.photoOrigin} alt={ev.title} loading="lazy" />
                          {i === 1 && (
                            <span className="gb-fan-play" aria-hidden="true">
                              <Play size={13} />
                            </span>
                          )}
                        </div>
                      ))}
                    </div>
                    <small className="gb-evidence-hint">
                      悬停展开原始瞬间 · 点击放大细看故事与原始证据
                    </small>
                  </div>
                </section>
              </div>
            )}

            {/* ==================== TAB 3: 兴趣地图 (WATERCOLOR MINIATURE ISLAND!) ==================== */}
            {view === "map" && (
              <div className="gb-view gb-map-view">
                {/* Left: 3-Layer Depth-Parallax Interactive Watercolor Island */}
                <section
                  className="gb-map-stage"
                  onPointerMove={handleIslandMove}
                  onPointerLeave={() => setParallax({ x: 0, y: 0 })}
                  style={
                    {
                      "--px": parallax.x,
                      "--py": parallax.y,
                    } as React.CSSProperties
                  }
                >
                  <div className="gb-map-heading">
                    <h2>
                      {child.name}的
                      <br />
                      兴趣成长地图
                    </h2>
                    <p>
                      每一次好奇、尝试与深入，都在一张张兴趣的路径上生长，串联起{child.name}独特的学习方式。
                    </p>
                  </div>

                  {/* Interactive Layered Watercolor Diorama */}
                  <div className="gb-island-canvas">
                    {/* Layer 1: Seamless Hand-Painted Botanical Watercolor Terrain */}
                    <img
                      className="gb-island-base"
                      src={model.islandImage}
                      alt={`${child.name}的兴趣成长水彩地图`}
                      draggable={false}
                    />

                    {/* Layer 2: Animated Glowing Dashed Footpaths from Center to All 4 Territories */}
                    <svg
                      className="gb-island-paths"
                      viewBox="0 0 100 100"
                      preserveAspectRatio="none"
                      aria-hidden="true"
                    >
                      {TERRITORY_ORDER.map((tid) => {
                        const t = model.territories[tid];
                        const isActive = tid === activeTerritory;
                        const d = `M 50 53 Q ${t.pathControl.cx} ${t.pathControl.cy} ${t.islandPin.x} ${t.islandPin.y}`;
                        return (
                          <g key={tid}>
                            <path
                              d={d}
                              fill="none"
                              stroke={isActive ? t.accent : "rgba(130, 114, 88, 0.42)"}
                              strokeWidth={isActive ? 0.75 : 0.42}
                              strokeDasharray="1.6 1.4"
                              strokeLinecap="round"
                              className={isActive ? "gb-path-active" : ""}
                            />
                            {isActive && !reduced && (
                              <circle r="1.1" fill={t.accent} className="gb-path-orb">
                                <animateMotion dur="2.6s" repeatCount="indefinite" path={d} />
                              </circle>
                            )}
                          </g>
                        );
                      })}
                    </svg>

                    {/* Layer 3A: Center Child Portrait Medallion */}
                    <div className="gb-island-center">
                      <div className="gb-center-aura" />
                      <div className="gb-center-avatar">
                        <BookPhoto src={model.portraitPhoto} alt={child.name} />
                      </div>
                      <span className="gb-center-ribbon">{child.name}的兴趣世界</span>
                    </div>

                    {/* Layer 3B: 4 Interactive Territory Nodes + Tilted Polaroid Cards */}
                    {TERRITORY_ORDER.map((tid) => {
                      const t = model.territories[tid];
                      const Icon = TERRITORY_ICON[tid];
                      const isActive = tid === activeTerritory;
                      return (
                        <div key={tid} className="gb-territory-layer">
                          {/* Floating Territory Sign Card */}
                          <button
                            type="button"
                            className={`gb-territory-pin ${isActive ? "active" : ""}`}
                            style={{
                              left: `${t.islandPin.x}%`,
                              top: `${t.islandPin.y}%`,
                              "--t-accent": t.accent,
                            } as React.CSSProperties}
                            onClick={() => {
                              setActiveTerritory(tid);
                              setMapSubTab("stories");
                            }}
                          >
                            <span className="gb-pin-icon">
                              <Icon size={14} />
                            </span>
                            <span className="gb-pin-copy">
                              <strong>{t.name}</strong>
                              <small>{t.subtitle}</small>
                            </span>
                          </button>

                          {/* Floating Tilted Polaroid Snapshot */}
                          <button
                            type="button"
                            className={`gb-island-polaroid ${isActive ? "active" : ""}`}
                            style={{
                              left: `${t.polaroidPos.x}%`,
                              top: `${t.polaroidPos.y}%`,
                              "--tilt": `${t.polaroidPos.tilt}deg`,
                            } as React.CSSProperties}
                            aria-label={`探索${t.name}`}
                            onClick={() => {
                              setActiveTerritory(tid);
                              setMapSubTab("stories");
                            }}
                          >
                            <BookPhoto src={t.photo} origin={t.photoOrigin} alt={t.name} loading="lazy" />
                            {isActive && <i className="gb-polaroid-spark" aria-hidden="true" />}
                          </button>
                        </div>
                      );
                    })}
                  </div>

                  {/* Mobile/Quick Territory Switch Chips */}
                  <div className="gb-map-quickbar" role="tablist" aria-label="切换兴趣领地">
                    {TERRITORY_ORDER.map((tid) => {
                      const t = model.territories[tid];
                      const Icon = TERRITORY_ICON[tid];
                      return (
                        <button
                          key={tid}
                          type="button"
                          role="tab"
                          aria-selected={activeTerritory === tid}
                          className={activeTerritory === tid ? "active" : ""}
                          onClick={() => {
                            setActiveTerritory(tid);
                            setMapSubTab("stories");
                          }}
                        >
                          <Icon size={13} /> {t.name}
                        </button>
                      );
                    })}
                  </div>
                </section>

                {/* Right: Spring-Animated Territory Detail Panel */}
                <aside
                  className="gb-map-drawer"
                  key={activeTerritory}
                  aria-label={`${activeTerritoryProfile.name}详情`}
                >
                  <div className="gb-drawer-head">
                    <span
                      className="gb-drawer-icon"
                      style={{
                        background: activeTerritoryProfile.softBg,
                        color: activeTerritoryProfile.accent,
                      }}
                    >
                      {(() => {
                        const Icon = TERRITORY_ICON[activeTerritory];
                        return <Icon size={20} />;
                      })()}
                    </span>
                    <div className="gb-drawer-title">
                      <div className="gb-drawer-title-row">
                        <h3>{activeTerritoryProfile.name}</h3>
                        {activeTerritoryProfile.badge && (
                          <span className="gb-core-badge">{activeTerritoryProfile.badge}</span>
                        )}
                      </div>
                      <p>{activeTerritoryProfile.tagline}</p>
                    </div>
                  </div>

                  {/* 3 Sub-Tabs: 成长故事 | 我的发现 | 下一步可以做 */}
                  <div className="gb-drawer-subtabs" role="tablist">
                    {(
                      [
                        { id: "stories", label: "成长故事" },
                        { id: "discoveries", label: "我的发现" },
                        { id: "next", label: "下一步可以做" },
                      ] as { id: MapSubTab; label: string }[]
                    ).map((sub) => (
                      <button
                        key={sub.id}
                        type="button"
                        role="tab"
                        aria-selected={mapSubTab === sub.id}
                        className={mapSubTab === sub.id ? "active" : ""}
                        onClick={() => setMapSubTab(sub.id)}
                      >
                        {sub.label}
                      </button>
                    ))}
                  </div>

                  {/* Sub-Tab Content */}
                  <div className="gb-drawer-content">
                    {mapSubTab === "stories" && (
                      <div className="gb-story-list">
                        {activeTerritoryProfile.stories.map((story) => (
                          <button
                            key={story.id}
                            type="button"
                            className="gb-story-row"
                            onClick={() => openMomentLightbox(story)}
                          >
                            <div className="gb-story-thumb">
                              <BookPhoto src={story.photo} origin={story.photoOrigin} alt={story.title} loading="lazy" />
                              <span className="gb-thumb-play" aria-hidden="true">
                                <Play size={11} />
                              </span>
                            </div>
                            <div className="gb-story-meta">
                              <div className="gb-story-date-row">
                                <time>{story.shortDate}</time>
                                {story.isReal && <span className="gb-real-pill tiny">真实观察</span>}
                              </div>
                              <strong>{story.title}</strong>
                              <p>{story.quote}</p>
                            </div>
                          </button>
                        ))}
                      </div>
                    )}

                    {mapSubTab === "discoveries" && (
                      <div className="gb-discovery-list">
                        {activeTerritoryProfile.stories.map((story) => (
                          <div key={story.id} className="gb-discovery-card">
                            <div className="gb-discovery-head">
                              <Sparkles size={14} />
                              <strong>{story.title}</strong>
                              <time>{story.shortDate}</time>
                            </div>
                            <p>{story.discovery}</p>
                            <div className="gb-clues-pills">
                              {story.clues.map((c) => (
                                <span key={c}>✦ {c}</span>
                              ))}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}

                    {mapSubTab === "next" && (
                      <div className="gb-next-list">
                        {activeTerritoryProfile.stories.map((story) => (
                          <div key={story.id} className="gb-next-card">
                            <strong>延续「{story.title}」</strong>
                            <p>{story.nextStep}</p>
                          </div>
                        ))}
                      </div>
                    )}

                    {/* Persistent Bottom Support Cards: Teacher Support + Family Support Checklist */}
                    <div className="gb-support-stack">
                      <div className="gb-support-box">
                        <h4>
                          <BookOpen size={14} /> 老师的观察与支持
                        </h4>
                        <p>{activeTerritoryProfile.teacherSupport}</p>
                      </div>
                      <div className="gb-support-box warm">
                        <h4>
                          <Heart size={14} /> 家庭可以这样支持
                        </h4>
                        <ul>
                          {activeTerritoryProfile.familySupports.map((tip) => (
                            <li key={tip}>
                              <CheckCircle2 size={14} />
                              <span>{tip}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    </div>
                  </div>
                </aside>
              </div>
            )}

            {/* ==================== TAB 4: 作品收藏 ==================== */}
            {view === "gallery" && (
              <div className="gb-view gb-gallery-view">
                <header className="gb-gallery-head">
                  <div>
                    <h2>{child.name}的作品与瞬间收藏馆</h2>
                    <p>每一张随手画下的猜想、每一座搭起来的小屋，都是成长最珍贵的原件。</p>
                  </div>
                  <div className="gb-gallery-filters" role="tablist" aria-label="按兴趣筛选作品">
                    <button
                      type="button"
                      role="tab"
                      aria-selected={galleryFilter === "all"}
                      className={galleryFilter === "all" ? "active" : ""}
                      onClick={() => setGalleryFilter("all")}
                    >
                      全部收藏 ({model.artifacts.length})
                    </button>
                    {TERRITORY_ORDER.map((tid) => (
                      <button
                        key={tid}
                        type="button"
                        role="tab"
                        aria-selected={galleryFilter === tid}
                        className={galleryFilter === tid ? "active" : ""}
                        onClick={() => setGalleryFilter(tid)}
                      >
                        {model.territories[tid].name}
                      </button>
                    ))}
                  </div>
                </header>

                {!filteredArtifacts.length && <p className="family-empty">这一栏暂无照片或配图。</p>}
                <div className="gb-gallery-grid">
                  {filteredArtifacts.map((art, idx) => (
                    <figure
                      key={art.id}
                      className={`gb-gallery-card ${art.isReal ? "is-real" : ""}`}
                      style={{
                        animationDelay: `${idx * 55}ms`,
                        "--card-tilt": `${(idx % 2 === 0 ? -1 : 1) * (0.6 + (idx % 3) * 0.45)}deg`,
                      } as React.CSSProperties}
                      onClick={() => openArtifactLightbox(art)}
                    >
                      <div className="gb-gallery-photo">
                        <BookPhoto src={art.photo} alt={art.title} loading="lazy" />
                        {art.photoOrigin !== "illustration" && <span className="gb-gallery-kind">{art.kind}</span>}
                      </div>
                      <figcaption>
                        <div className="gb-gallery-meta">
                          <strong>{art.title}</strong>
                          <time>{art.date}</time>
                        </div>
                        <p>{art.caption}</p>
                      </figcaption>
                    </figure>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* ==================== WARM STORY & ARTIFACT LIGHTBOX ==================== */}
      {lightbox && (
        <div
          className="gb-lightbox-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label={lightbox.title}
          onClick={(e) => {
            if (e.target === e.currentTarget) setLightbox(null);
          }}
        >
          <div className="gb-lightbox-card">
            <button
              type="button"
              className="gb-lightbox-close"
              onClick={() => setLightbox(null)}
              aria-label="关闭大图"
            >
              <X size={18} />
            </button>
            <div className="gb-lightbox-media">
              <BookPhoto src={lightbox.photo} origin={lightbox.photoOrigin} alt={lightbox.title} />
            </div>
            <div className="gb-lightbox-copy">
              <div className="gb-lightbox-tags">
                <span className="gb-date-pill">{lightbox.territoryName}</span>
                <time>{lightbox.date}</time>
              </div>
              <h3>{lightbox.title}</h3>
              <blockquote>「{lightbox.quote}」</blockquote>
              <div className="gb-lightbox-block">
                <small>老师的看见与解读</small>
                <p>{lightbox.teacherNote}</p>
              </div>
              {lightbox.discovery && (
                <div className="gb-lightbox-block">
                  <small>孩子的真实发现</small>
                  <p>{lightbox.discovery}</p>
                </div>
              )}
              {lightbox.nextStep && (
                <div className="gb-lightbox-block warm">
                  <small>下一步可以这样支持</small>
                  <p>{lightbox.nextStep}</p>
                </div>
              )}
              {lightbox.realObs && onOpenObservation && (
                <button
                  type="button"
                  className="gb-action-btn primary gb-lightbox-cta"
                  onClick={() => {
                    const id = lightbox.realObs!.id;
                    setLightbox(null);
                    onClose();
                    onOpenObservation(id);
                  }}
                >
                  查看教师完整学习故事与原始素材 <ArrowUpRight size={15} />
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Live Generative AI Individual Child Growth Meeting */}
      {meetingOpen && onOpenObservation && (
        <ChildGrowthMeeting
          child={child}
          observations={observations}
          onOpenObservation={(obsId) => {
            setMeetingOpen(false);
            onClose();
            onOpenObservation(obsId);
          }}
          onClose={() => setMeetingOpen(false)}
          notice={notice}
        />
      )}

      {/* Page-by-Page A4 Printable Book Preview & PDF Export */}
      {consented && printPreviewOpen && (
        <GrowthBookPrintView
          child={child}
          book={book}
          model={model}
          onClose={() => setPrintPreviewOpen(false)}
        />
      )}
    </div>
  );
}
