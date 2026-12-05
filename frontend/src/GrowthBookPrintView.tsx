import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import {
  ArrowLeft,
  ArrowRight,
  Blocks,
  BookOpen,
  Check,
  CheckCircle2,
  Compass,
  Heart,
  Image as ImageIcon,
  Leaf,
  Palette,
  Printer,
  Quote,
  Sparkles,
  Sprout,
  Users,
} from "lucide-react";
import type { Child } from "./api";
import type {
  BookEdition,
  BookImageOrigin,
  BookMoment,
  GalleryArtifact,
  GrowthBookModel,
  TerritoryId,
} from "./growthBookData";

type Props = {
  child: Child;
  book: BookEdition;
  model: GrowthBookModel;
  onClose: () => void;
};

type SectionKey = "cover" | "map_compare" | "stories" | "river" | "gallery_back";

type PrintPageItem = {
  id: string;
  section: SectionKey;
  label: string;
  render: (pageNo: number, totalPages: number) => React.ReactNode;
};

const TERRITORY_ORDER: TerritoryId[] = ["nature", "blocks", "creative", "social"];
const TERRITORY_ICON: Record<TerritoryId, typeof Leaf> = {
  nature: Leaf,
  blocks: Blocks,
  creative: Palette,
  social: Users,
};

const SECTION_META: { key: SectionKey; label: string }[] = [
  { key: "cover", label: "封面与卷首语" },
  { key: "map_compare", label: "兴趣地图与对照" },
  { key: "stories", label: "成长故事板块" },
  { key: "river", label: "成长时间河" },
  { key: "gallery_back", label: "作品收藏与寄语" },
];

function chunk<T>(list: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

function PrintPhoto({
  src,
  origin,
  alt,
  className = "",
}: {
  src?: string;
  origin?: BookImageOrigin;
  alt: string;
  className?: string;
}) {
  if (!src) {
    return (
      <div className={`gbp-photo-fallback ${className}`}>
        <ImageIcon size={24} />
        <span>文字观察记录</span>
      </div>
    );
  }
  return (
    <div className={`gbp-photo-box ${className}`}>
      <img src={src} alt={alt} />
      {origin === "illustration" && <span className="gbp-origin-tag">AI 情境插图</span>}
      {origin === "photo" && <span className="gbp-origin-tag is-real">真实观察</span>}
      {origin === "frame" && <span className="gbp-origin-tag is-real">视频截帧</span>}
    </div>
  );
}

function PageFrame({
  childName,
  bookTitle,
  sectionName,
  pageNo,
  totalPages,
  children,
}: {
  childName: string;
  bookTitle: string;
  sectionName: string;
  pageNo: number;
  totalPages: number;
  children: React.ReactNode;
}) {
  return (
    <div className="gbp-sheet-inner">
      <header className="gbp-running-head">
        <span>
          <Sprout size={12} /> 氧气教室 · {childName}的成长书
        </span>
        <span>{sectionName}</span>
      </header>
      <div className="gbp-sheet-body">{children}</div>
      <footer className="gbp-running-foot">
        <span>{bookTitle}</span>
        <span>
          第 {String(pageNo).padStart(2, "0")} 页 / 共 {String(totalPages).padStart(2, "0")} 页
        </span>
      </footer>
    </div>
  );
}

export function GrowthBookPrintView({ child, book, model, onClose }: Props) {
  const allPages = useMemo<PrintPageItem[]>(() => {
    const pages: PrintPageItem[] = [];
    const bookTitle = model.magazine.title || `${child.name}的成长书`;

    // 1. Cover & Introduction Page
    pages.push({
      id: "cover",
      section: "cover",
      label: "封面与卷首语",
      render: (pageNo, total) => (
        <div className="gbp-sheet-inner gbp-cover-sheet">
          <div className="gbp-cover-top">
            <span className="gbp-brand-pill">
              <Sprout size={14} /> 氧气教室 · 幼儿成长书
            </span>
            <span className="gbp-issue-pill">{model.magazine.issueLabel}</span>
          </div>

          <div className="gbp-cover-visual">
            {model.magazine.heroPhoto ? (
              <PrintPhoto
                src={model.magazine.heroPhoto}
                origin={model.magazine.heroPhotoOrigin}
                alt={bookTitle}
                className="gbp-cover-photo"
              />
            ) : (
              <div className="gbp-cover-art-banner">
                <img src={model.islandImage} alt="" />
              </div>
            )}
          </div>

          <div className="gbp-cover-title-block">
            <p className="gbp-cover-child">{child.name}的阶段成长纪念册</p>
            <h1>{bookTitle}</h1>
            <p className="gbp-cover-period">
              记录时间：{book.start} 至 {book.end} · 共收录 {model.moments.length} 个成长故事板块
            </p>
          </div>

          <section className="gbp-editorial-note">
            <h3>
              <BookOpen size={14} /> 老师的卷首观察导语
            </h3>
            <p>{model.magazine.teacherObservation}</p>
          </section>

          <footer className="gbp-running-foot">
            <span>氧气教室 · 可逐页打印珍藏版</span>
            <span>
              第 {String(pageNo).padStart(2, "0")} 页 / 共 {String(total).padStart(2, "0")} 页
            </span>
          </footer>
        </div>
      ),
    });

    // 2. Interest Map & Then vs Now Page
    pages.push({
      id: "map-compare",
      section: "map_compare",
      label: "兴趣地图与两段观察对照",
      render: (pageNo, total) => (
        <PageFrame
          childName={child.name}
          bookTitle={bookTitle}
          sectionName="兴趣地图与两段观察对照"
          pageNo={pageNo}
          totalPages={total}
        >
          <div className="gbp-sec-heading">
            <h2>
              <Compass size={18} /> 最近的兴趣在这里生长
            </h2>
            <p>围绕孩子在教室里的真实探索轨迹，整理出四大兴趣领地与阶段变化。</p>
          </div>

          <div className="gbp-map-row">
            <div className="gbp-island-card">
              <img src={model.islandImage} alt={`${child.name}的兴趣地图`} />
            </div>
            <div className="gbp-territory-grid">
              {TERRITORY_ORDER.map((tid) => {
                const t = model.territories[tid];
                const Icon = TERRITORY_ICON[tid];
                return (
                  <div
                    key={tid}
                    className="gbp-territory-card"
                    style={{ borderColor: t.accent, background: t.softBg }}
                  >
                    <div className="gbp-territory-head" style={{ color: t.accent }}>
                      <Icon size={14} />
                      <strong>{t.name}</strong>
                      <span>{t.stories.length} 个故事</span>
                    </div>
                    <p>{t.tagline || t.shortDesc}</p>
                  </div>
                );
              })}
            </div>
          </div>

          <section className="gbp-then-now-box">
            <div className="gbp-tn-banner">
              <h3>两段观察对照 · 看见悄悄发生的变化</h3>
              <span>{model.thenNow.teacherInsight}</span>
            </div>
            <div className="gbp-tn-cols">
              <div className="gbp-tn-col">
                <span className="gbp-tn-badge">{model.thenNow.thenLabel || "那时候"}</span>
                <h4>{model.thenNow.thenTitle}</h4>
                <p>{model.thenNow.thenText}</p>
              </div>
              <div className="gbp-tn-arrow" aria-hidden="true">
                <ArrowRight size={18} />
              </div>
              <div className="gbp-tn-col is-now">
                <span className="gbp-tn-badge is-now">{model.thenNow.nowLabel || "现在"}</span>
                <h4>{model.thenNow.nowTitle}</h4>
                <p>{model.thenNow.nowText}</p>
              </div>
            </div>
          </section>
        </PageFrame>
      ),
    });

    // 3. Individual Story Pages — one dedicated A4 page per growth story module!
    model.moments.forEach((moment: BookMoment, index: number) => {
      const territory = model.territories[moment.territory];
      const Icon = TERRITORY_ICON[moment.territory];
      pages.push({
        id: `story-${moment.id}-${index}`,
        section: "stories",
        label: `故事板块 ${index + 1} · ${moment.title}`,
        render: (pageNo, total) => (
          <PageFrame
            childName={child.name}
            bookTitle={bookTitle}
            sectionName={`成长故事板块 · ${territory.name}`}
            pageNo={pageNo}
            totalPages={total}
          >
            <div className="gbp-story-meta">
              <span
                className="gbp-territory-pill"
                style={{ color: territory.accent, background: territory.softBg, borderColor: territory.accent }}
              >
                <Icon size={13} /> {territory.name}
              </span>
              <span className="gbp-meta-pill">{moment.shortDate || moment.date}</span>
              {moment.activity && <span className="gbp-meta-pill">{moment.activity}</span>}
              {moment.isReal && <span className="gbp-meta-pill is-real">真实观察</span>}
            </div>

            <h2 className="gbp-story-title">{moment.title}</h2>

            {moment.photo && (
              <PrintPhoto
                src={moment.photo}
                origin={moment.photoOrigin}
                alt={moment.title}
                className="gbp-story-photo"
              />
            )}

            {moment.quote && (
              <blockquote className="gbp-quote-box">
                <Quote size={14} />
                <span>「{moment.quote}」</span>
              </blockquote>
            )}

            <section className="gbp-story-card">
              <h3>
                <BookOpen size={14} /> 发生的故事与老师的看见
              </h3>
              <p>{moment.teacherNote}</p>
            </section>

            <div className="gbp-two-col">
              <section className="gbp-sub-card">
                <h4>
                  <Sparkles size={13} /> 孩子的真实发现
                </h4>
                <p>{moment.discovery || "孩子在反复尝试中发现了材料和动作之间的关系。"}</p>
                {moment.clues.length > 0 && (
                  <div className="gbp-clue-tags">
                    {moment.clues.map((c, idx) => (
                      <span key={idx}>✦ {c}</span>
                    ))}
                  </div>
                )}
              </section>

              <section className="gbp-sub-card is-warm">
                <h4>
                  <Heart size={13} /> 下一步与家庭陪伴建议
                </h4>
                <p>{moment.nextStep || territory.teacherSupport}</p>
                {(() => {
                  const extraTips = territory.familySupports.filter(
                    (tip) => tip && tip !== (moment.nextStep || territory.teacherSupport),
                  );
                  return extraTips.length > 0 ? (
                    <ul>
                      {extraTips.slice(0, 2).map((tip, idx) => (
                        <li key={idx}>
                          <CheckCircle2 size={11} />
                          <span>{tip}</span>
                        </li>
                      ))}
                    </ul>
                  ) : null;
                })()}
              </section>
            </div>
          </PageFrame>
        ),
      });
    });

    // 4. Growth River Timeline Pages (5 moments per page to guarantee zero clipping)
    const riverChunks = chunk(model.moments, 5);
    riverChunks.forEach((items, chunkIdx) => {
      pages.push({
        id: `river-${chunkIdx}`,
        section: "river",
        label: riverChunks.length > 1 ? `成长时间河 (${chunkIdx + 1}/${riverChunks.length})` : "成长时间河",
        render: (pageNo, total) => (
          <PageFrame
            childName={child.name}
            bookTitle={bookTitle}
            sectionName="成长时间河"
            pageNo={pageNo}
            totalPages={total}
          >
            <div className="gbp-sec-heading">
              <h2>沿着时间河回看每一步成长</h2>
              <p>按时间先后串联起这段时期里被珍藏的每一个关键瞬间。</p>
            </div>

            <ol className="gbp-river-list">
              {items.map((m) => {
                const t = model.territories[m.territory];
                return (
                  <li key={m.id} className="gbp-river-item">
                    <div className="gbp-river-rail">
                      <span className="gbp-river-dot" style={{ background: t.accent }} />
                      <time>{m.shortDate}</time>
                      <small>{t.name}</small>
                    </div>
                    <div className="gbp-river-content">
                      <div className="gbp-river-copy">
                        <strong>{m.title}</strong>
                        {m.quote && <p className="gbp-river-quote">「{m.quote}」</p>}
                        <p>{m.discovery || m.teacherNote}</p>
                      </div>
                      {m.photo && (
                        <div className="gbp-river-thumb">
                          <img src={m.photo} alt={m.title} />
                        </div>
                      )}
                    </div>
                  </li>
                );
              })}
            </ol>
          </PageFrame>
        ),
      });
    });

    // 5. Gallery Artifacts Pages (up to 6 per page)
    const galleryChunks = chunk(model.artifacts, 6);
    galleryChunks.forEach((items: GalleryArtifact[], chunkIdx: number) => {
      pages.push({
        id: `gallery-${chunkIdx}`,
        section: "gallery_back",
        label: galleryChunks.length > 1 ? `作品与瞬间收藏 (${chunkIdx + 1}/${galleryChunks.length})` : "作品与瞬间收藏",
        render: (pageNo, total) => (
          <PageFrame
            childName={child.name}
            bookTitle={bookTitle}
            sectionName="作品与瞬间收藏馆"
            pageNo={pageNo}
            totalPages={total}
          >
            <div className="gbp-sec-heading">
              <h2>{child.name}的作品与瞬间收藏馆</h2>
              <p>每一帧定格的专注眼神和随手完成的作品，都是独一无二的成长原件。</p>
            </div>

            <div className="gbp-gallery-grid">
              {items.map((art) => (
                <figure key={art.id} className="gbp-gallery-card">
                  <PrintPhoto
                    src={art.photo}
                    origin={art.photoOrigin}
                    alt={art.title}
                    className="gbp-gallery-photo"
                  />
                  <figcaption>
                    <div className="gbp-gallery-meta">
                      <strong>{art.title}</strong>
                      <time>{art.date}</time>
                    </div>
                    <p>{art.caption}</p>
                  </figcaption>
                </figure>
              ))}
            </div>
          </PageFrame>
        ),
      });
    });

    // 6. Back Cover / Handwriting Message Page
    const uniqueTips = Array.from(
      new Set(
        TERRITORY_ORDER.flatMap((tid) => model.territories[tid].familySupports).filter(Boolean),
      ),
    ).slice(0, 4);

    pages.push({
      id: "back-cover",
      section: "gallery_back",
      label: "封底 · 家庭陪伴与手写寄语页",
      render: (pageNo, total) => (
        <PageFrame
          childName={child.name}
          bookTitle={bookTitle}
          sectionName="封底寄语与家庭陪伴"
          pageNo={pageNo}
          totalPages={total}
        >
          <div className="gbp-sec-heading">
            <h2>
              <Heart size={18} /> 把教室里的热爱，带回日常陪伴
            </h2>
            <p>打印装订后，下方留白区域欢迎老师和爸爸妈妈亲手写下想对{child.name}说的话。</p>
          </div>

          <section className="gbp-back-tips">
            <h3>本阶段家庭延伸支持清单</h3>
            <ul>
              {uniqueTips.map((tip, idx) => (
                <li key={idx}>
                  <CheckCircle2 size={14} />
                  <span>{tip}</span>
                </li>
              ))}
            </ul>
          </section>

          <section className="gbp-note-lines">
            <h4>老师的本册寄语</h4>
            <div className="gbp-ruled-paper">
              <span />
              <span />
              <span />
              <span />
            </div>
          </section>

          <section className="gbp-note-lines">
            <h4>爸爸妈妈写给{child.name}的话</h4>
            <div className="gbp-ruled-paper">
              <span />
              <span />
              <span />
              <span />
              <span />
            </div>
          </section>

          <div className="gbp-colophon">
            <Sprout size={16} />
            <span>氧气教室 · 用温和而真实的看见，陪伴每一棵小芽慢慢生长</span>
          </div>
        </PageFrame>
      ),
    });

    return pages;
  }, [book.end, book.start, child.name, model]);

  const [selectedIds, setSelectedIds] = useState<string[]>(() => allPages.map((p) => p.id));
  const [soloPageId, setSoloPageId] = useState<string | null>(null);

  useEffect(() => {
    setSelectedIds(allPages.map((p) => p.id));
  }, [allPages]);

  // Add class on body so @media print cleanly hides the app root and prints ONLY the A4 portal pages
  useEffect(() => {
    document.body.classList.add("gb-print-open");
    const onAfterPrint = () => setSoloPageId(null);
    window.addEventListener("afterprint", onAfterPrint);
    return () => {
      document.body.classList.remove("gb-print-open");
      window.removeEventListener("afterprint", onAfterPrint);
    };
  }, []);

  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const printablePages = useMemo(() => {
    if (soloPageId) return allPages.filter((p) => p.id === soloPageId);
    return allPages.filter((p) => selectedSet.has(p.id));
  }, [allPages, selectedSet, soloPageId]);

  function togglePage(id: string) {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  }

  function toggleSection(section: SectionKey) {
    const ids = allPages.filter((p) => p.section === section).map((p) => p.id);
    const allChecked = ids.every((id) => selectedSet.has(id));
    setSelectedIds((prev) => {
      if (allChecked) return prev.filter((id) => !ids.includes(id));
      return Array.from(new Set([...prev, ...ids]));
    });
  }

  function printAllSelected() {
    if (!selectedIds.length) return;
    setSoloPageId(null);
    window.setTimeout(() => window.print(), 40);
  }

  function printSinglePage(pageId: string) {
    setSoloPageId(pageId);
    window.setTimeout(() => window.print(), 60);
  }

  const content = (
    <div className="gb-print-portal" role="dialog" aria-modal="true" aria-label={`${child.name}的成长书分页打印预览`}>
      {/* ==================== SCREEN-ONLY PRINT CONTROLS ==================== */}
      <header className="gbp-toolbar">
        <div className="gbp-toolbar-left">
          <button type="button" className="gbp-btn" onClick={onClose}>
            <ArrowLeft size={15} /> 返回成长书
          </button>
          <div className="gbp-toolbar-title">
            <strong>{child.name}的成长书 · 分页打印预览</strong>
            <small>
              已选 {selectedIds.length} 页（共 {allPages.length} 页 · A4 竖版逐板块分页）
            </small>
          </div>
        </div>

        <div className="gbp-toolbar-right">
          <button
            type="button"
            className="gbp-btn"
            onClick={() =>
              setSelectedIds(selectedIds.length === allPages.length ? [] : allPages.map((p) => p.id))
            }
          >
            {selectedIds.length === allPages.length ? "取消全选" : "全选所有板块"}
          </button>
          <button
            type="button"
            className="gbp-btn primary"
            disabled={!selectedIds.length}
            onClick={printAllSelected}
          >
            <Printer size={15} /> 打印 / 导出 PDF（{selectedIds.length} 页）
          </button>
        </div>
      </header>

      {/* Section quick-filter bar */}
      <div className="gbp-section-bar" role="group" aria-label="按板块勾选打印页">
        <span>按板块勾选：</span>
        {SECTION_META.map((sec) => {
          const secPages = allPages.filter((p) => p.section === sec.key);
          if (!secPages.length) return null;
          const count = secPages.filter((p) => selectedSet.has(p.id)).length;
          const active = count === secPages.length;
          return (
            <button
              key={sec.key}
              type="button"
              className={`gbp-sec-chip${active ? " is-checked" : count > 0 ? " is-partial" : ""}`}
              onClick={() => toggleSection(sec.key)}
            >
              {active && <Check size={12} />}
              <span>{sec.label}</span>
              <small>
                {count}/{secPages.length}
              </small>
            </button>
          );
        })}
      </div>

      {/* ==================== A4 PAGE STACK ==================== */}
      <div className="gbp-pages-scroll">
        {allPages.map((page) => {
          const isIncluded = selectedSet.has(page.id);
          const printIndex = printablePages.findIndex((p) => p.id === page.id);
          const isPrintableNow = printIndex >= 0;
          const isLastPrintable = isPrintableNow && printIndex === printablePages.length - 1;
          const displayNo = isPrintableNow ? printIndex + 1 : allPages.indexOf(page) + 1;
          const displayTotal = isPrintableNow ? printablePages.length : allPages.length;
          return (
            <div
              key={page.id}
              className={`gbp-page-wrap${isIncluded ? "" : " is-excluded"}${isPrintableNow ? " is-printable" : " is-skip-print"}${isLastPrintable ? " is-last-printable" : ""}`}
            >
              <div className="gbp-page-caption-bar">
                <label>
                  <input
                    type="checkbox"
                    checked={isIncluded}
                    onChange={() => togglePage(page.id)}
                  />
                  <span>
                    第 {displayNo} 页 · {page.label}
                  </span>
                </label>
                <button
                  type="button"
                  className="gbp-mini-print-btn"
                  onClick={() => printSinglePage(page.id)}
                >
                  <Printer size={12} /> 仅打印这一页
                </button>
              </div>
              <article className="gbp-a4-sheet">{page.render(displayNo, displayTotal)}</article>
            </div>
          );
        })}
      </div>
    </div>
  );

  return createPortal(content, document.body);
}
