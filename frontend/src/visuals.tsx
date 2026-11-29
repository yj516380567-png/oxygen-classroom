import { ArrowUpRight, Compass as CompassIcon, Plus, X } from "lucide-react";
import { ReactNode, useEffect, useRef } from "react";
import { Sector } from "./api";
import {
  OXYGEN_WORDMARK_D,
  OXYGEN_WORDMARK_RATIO,
  OXYGEN_WORDMARK_VIEWBOX,
} from "./oxygenWordmarkPath";

/** Direction A — Modern Geometric Breathing O₂ Emblem (forest orb + layered mist-aqua crescents + warm ochre dot) */
export function CompassMark({ size = 36 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 44 44"
      fill="none"
      aria-hidden="true"
      className="o2-brand-mark"
    >
      <circle cx="21.4" cy="21.8" r="15.8" fill="#b4e0d4" className="o2-ring-outer" />
      <circle cx="19.3" cy="20.1" r="13.8" fill="#88cbb9" className="o2-ring-mid" />
      <circle cx="17.1" cy="18.4" r="11.5" fill="#1e5641" className="o2-ring-core" />
      <circle cx="36.2" cy="35.8" r="3.4" fill="#dfa54e" className="o2-dot-sun" />
    </svg>
  );
}

/** Bespoke Q-rounded vector wordmark for "氧气教室" (adapts cleanly to light & dark themes via currentColor) */
export function OxygenWordmark({ height = 20 }: { height?: number }) {
  const width = Math.round(height * OXYGEN_WORDMARK_RATIO * 10) / 10;
  return (
    <svg
      width={width}
      height={height}
      viewBox={OXYGEN_WORDMARK_VIEWBOX}
      fill="none"
      role="img"
      aria-label="氧气教室"
      className="o2-wordmark"
    >
      <path fillRule="evenodd" fill="currentColor" d={OXYGEN_WORDMARK_D} />
    </svg>
  );
}

/** Unified Option-A Brand Lockup: Geometric O₂ Emblem + Q-rounded 氧气教室 + hairline OPC pill + ONE PERSON CLASS */
export function OxygenBrandLockup({
  variant = "topbar",
  classPill,
}: {
  variant?: "topbar" | "sidebar" | "hero";
  classPill?: string;
}) {
  const markSize = variant === "hero" ? 56 : variant === "sidebar" ? 34 : 36;
  const wordHeight = variant === "hero" ? 28 : variant === "sidebar" ? 17 : 18.5;
  return (
    <span className={`o2-lockup o2-lockup-${variant}`}>
      <CompassMark size={markSize} />
      <span className="o2-lockup-type">
        <span className="o2-lockup-top">
          <OxygenWordmark height={wordHeight} />
          <em className="o2-opc-pill">OPC</em>
        </span>
        <small className="o2-lockup-sub">ONE PERSON CLASS</small>
      </span>
      {classPill && (
        <>
          <i className="o2-lockup-sep" aria-hidden="true" />
          <span className="office-class-pill">{classPill}</span>
        </>
      )}
    </span>
  );
}

function polar(cx: number, cy: number, r: number, angle: number) {
  return [
    cx + r * Math.cos((angle * Math.PI) / 180),
    cy + r * Math.sin((angle * Math.PI) / 180),
  ];
}

export function GrowthCompass({sectors,selected=0,onSelect,compact=false}:{sectors:Sector[];selected?:number;onSelect?:(id:number)=>void;compact?:boolean}) {
 const ring=(start:number,end:number,outer:number,inner:number)=>{
  const [x1,y1]=polar(200,200,outer,start),[x2,y2]=polar(200,200,outer,end),[x3,y3]=polar(200,200,inner,end),[x4,y4]=polar(200,200,inner,start);
  return `M${x1},${y1} A${outer},${outer} 0 0 1 ${x2},${y2} L${x3},${y3} A${inner},${inner} 0 0 0 ${x4},${y4}Z`;
 };
 return <svg viewBox="0 0 400 400" className={`growth-compass ${compact?'compact':''}`} role="img" aria-label="指领性罗盘，六组十二条发展线索；扇区编号不是分数">
  {sectors.map((sector,i)=>{
   const start=-90+i*60,end=start+60,[nx,ny]=polar(200,200,88,start+30);
   return <g key={sector.id} className={onSelect?'compass-sector clickable':'compass-sector'} role={onSelect?'button':undefined} tabIndex={onSelect?0:undefined} aria-label={`${sector.name}，观察记录覆盖${sector.count??0}条`} onClick={()=>onSelect?.(sector.id)} onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();onSelect?.(sector.id);}}}>
    <path d={ring(start,end,110,63)} fill={sector.color} opacity={selected&&selected!==sector.id?0.3:1}/>
    {sector.clues.map((clue,j)=>{const a=start+j*30,[tx,ty]=polar(200,200,143,a+15);return <g key={clue}><path d={ring(a,a+30,177,110)} fill={sector.color} opacity={selected&&selected!==sector.id?0.12:0.3} stroke="#fff" strokeWidth="1.4"/><text x={tx} y={ty+4} textAnchor="middle" fontSize="13" fill="#35443c">{clue}</text></g>;})}
    <text x={nx} y={ny+5} textAnchor="middle" fontSize="19" fill={sector.id===4?'#69532a':'#fff'}>{sector.id}</text>
    {selected===sector.id&&<path d={ring(start,end,184,180)} fill={sector.color}/>}
   </g>;
  })}
  <circle cx="200" cy="200" r="61" fill="#fffefb"/>
  <text x="200" y="194" textAnchor="middle" fontSize="14" fill="#324e3e">儿童发展</text><text x="200" y="215" textAnchor="middle" fontSize="14" fill="#324e3e">评价线索</text>
 </svg>;
}

export function BlockScene({
  variant = 0,
  large = false,
}: {
  variant?: number;
  large?: boolean;
}) {
  const colors = [
    ["#d8ba86", "#e8d8b6", "#a8b8a0"],
    ["#c8a992", "#e3c9b0", "#a2b5b7"],
    ["#acbda7", "#d9dab2", "#c4ae8a"],
    ["#d9a88d", "#ecd9ab", "#9eada0"],
  ][variant % 4];
  return (
    <svg
      viewBox="0 0 240 170"
      className={`block-scene ${large ? "large" : ""}`}
      aria-hidden="true"
    >
      <ellipse cx="124" cy="141" rx="99" ry="15" fill="#152d23" opacity=".08" />
      <path d="M30 124 126 150 220 122 123 95Z" fill={colors[1]} />
      <path d="M30 124v9l96 26v-9Z" fill={colors[0]} />
      <path d="m126 150 94-28v9l-94 28Z" fill={colors[2]} />
      <path d="M57 77 79 69 97 74 76 83Z" fill={colors[1]} />
      <path d="M57 77v45l19 5V83Z" fill={colors[0]} />
      <path d="m76 83 21-9v45l-21 8Z" fill={colors[2]} />
      <path d="m151 69 21-7 19 5-21 8Z" fill={colors[1]} />
      <path d="M151 69v45l19 5V75Z" fill={colors[0]} />
      <path d="m170 75 21-8v45l-21 7Z" fill={colors[2]} />
      <path d="m43 62 132-41 36 12-133 40Z" fill={colors[1]} />
      <path d="M43 62v16l35 12V73Z" fill={colors[0]} />
      <path d="m78 73 133-40v16L78 90Z" fill={colors[2]} />
      <path d="m108 119 24-8 26 8-25 8Z" fill="#e7b957" />
      <path d="M108 119v13l25 8v-13Z" fill="#d29d3c" />
      <path d="m133 127 25-8v13l-25 8Z" fill="#bf8e38" />
      <circle cx="208" cy="58" r="10" fill={colors[0]} opacity=".7" />
      <circle cx="31" cy="103" r="7" fill={colors[2]} opacity=".75" />
    </svg>
  );
}

export function Dialog({
  title,
  subtitle,
  children,
  onClose,
  wide = false,
}: {
  title: string;
  subtitle?: string;
  children: ReactNode;
  onClose: () => void;
  wide?: boolean;
}) {
  const dialogRef = useRef<HTMLElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    const previousFocus = document.activeElement as HTMLElement | null;
    const focusables = () =>
      Array.from(
        dialogRef.current?.querySelectorAll<HTMLElement>(
          'button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex="0"]',
        ) || [],
      ).filter((element) => element.offsetParent !== null);
    const elements = focusables();
    const initial =
      elements.find((element) => !element.classList.contains("danger")) ||
      elements[0];
    initial?.focus();
    const handler = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        closeRef.current();
      }
      if (event.key !== "Tab") return;
      const list = focusables();
      const first = list[0];
      const last = list[list.length - 1];
      if (!first) return;
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", handler);
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", handler);
      document.body.style.overflow = previous;
      previousFocus?.focus();
    };
  }, []);
  return (
    <div
      className="modal-backdrop"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={`dialog ${wide ? "wide" : ""}`}
      >
        <header className="dialog-header">
          <div>
            <span className="eyebrow">班级工作台</span>
            <h2>{title}</h2>
            {subtitle && <p>{subtitle}</p>}
          </div>
          <button type="button" className="icon-button" onClick={onClose} aria-label="关闭">
            <X size={21} />
          </button>
        </header>
        {children}
      </section>
    </div>
  );
}

export function Empty({
  title,
  text,
  action,
}: {
  title: string;
  text: string;
  action?: ReactNode;
}) {
  return (
    <div className="empty">
      <span className="empty-icon">
        <CompassIcon size={28} />
      </span>
      <h3>{title}</h3>
      <p>{text}</p>
      {action}
    </div>
  );
}

export function SectionTitle({
  title,
  subtitle,
  action,
  onAction,
}: {
  title: string;
  subtitle?: string;
  action?: string;
  onAction?: () => void;
}) {
  return (
    <div className="section-title">
      <div>
        <h2>{title}</h2>
        {subtitle && <p>{subtitle}</p>}
      </div>
      {action && (
        <button className="text-button" onClick={onAction}>
          {action}
          <ArrowUpRight size={16} />
        </button>
      )}
    </div>
  );
}

export function Tag({
  children,
  color = "green",
}: {
  children: ReactNode;
  color?: string;
}) {
  return <span className={`tag ${color}`}>{children}</span>;
}

export function AddButton({ onClick }: { onClick: () => void }) {
  return (
    <button className="button primary" onClick={onClick}>
      <Plus size={18} />
      记录一次观察
    </button>
  );
}
