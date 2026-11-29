import { useState } from "react";
import {
  Activity,
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  HeartHandshake,
  Image as ImageIcon,
  Pause,
  Play,
  Sparkles,
  Tv,
  X,
} from "lucide-react";
import type { TvChannel, TvFeed } from "./officeData";

const CHANNELS: { id: TvChannel; code: string; label: string; short: string }[] = [
  { id: "radar", code: "CH 01", label: "今日班况与照护雷达", short: "今日雷达" },
  { id: "moments", code: "CH 02", label: "班级精彩瞬间展播", short: "精彩瞬间" },
  { id: "theater", code: "CH 03", label: "回应性照护每日一练", short: "照护一练" },
];

export function ClassroomTvDrawer({
  className,
  feed,
  channel,
  autoCycle,
  momentIndex,
  onSelectChannel,
  onToggleAutoCycle,
  onMomentIndexChange,
  onOpenCare,
  onOpenDaily,
  onOpenGrowth,
  onOpenObservation,
  onOpenSystemActivity,
  onClose,
}: {
  className: string;
  feed: TvFeed | null;
  channel: TvChannel;
  autoCycle: boolean;
  momentIndex: number;
  onSelectChannel: (ch: TvChannel) => void;
  onToggleAutoCycle: () => void;
  onMomentIndexChange: (next: number) => void;
  onOpenCare: () => void;
  onOpenDaily: () => void;
  onOpenGrowth: () => void;
  onOpenObservation: (id: string) => void;
  onOpenSystemActivity: () => void;
  onClose: () => void;
}) {
  const [showAnswer, setShowAnswer] = useState(false);
  const moments = feed?.moments || [];
  const activeMoment = moments.length ? moments[((momentIndex % moments.length) + moments.length) % moments.length] : null;
  const challenge = feed?.challenge || null;

  return (
    <aside className="office-tv-drawer" aria-label="氧气教室墙面智慧大屏控制">
      <header className="tv-drawer-head">
        <div>
          <span className="tv-eyebrow">
            <Tv size={13} /> 氧气智慧班牌 · 教室墙面实时同步
          </span>
          <h3>{className} · 墙面大屏</h3>
        </div>
        <div className="tv-head-actions">
          <button
            type="button"
            className={`tv-cycle-btn ${autoCycle ? "on" : ""}`}
            onClick={onToggleAutoCycle}
            title={autoCycle ? "暂停自动轮播频道" : "开启每 9 秒自动轮播"}
          >
            {autoCycle ? <Pause size={13} /> : <Play size={13} />}
            {autoCycle ? "自动轮播" : "已定格"}
          </button>
          <button type="button" className="icon-close" onClick={onClose} aria-label="关闭大屏控制">
            <X size={16} />
          </button>
        </div>
      </header>

      <div className="tv-channel-tabs" role="tablist" aria-label="选择电视大屏频道">
        {CHANNELS.map((c) => (
          <button
            key={c.id}
            type="button"
            role="tab"
            aria-selected={channel === c.id}
            className={channel === c.id ? "active" : ""}
            onClick={() => onSelectChannel(c.id)}
          >
            <small>{c.code}</small>
            <span>{c.short}</span>
            {c.id === "radar" && (feed?.alert_count || 0) > 0 && (
              <b className="tv-dot-badge">{feed?.alert_count}</b>
            )}
          </button>
        ))}
      </div>

      <div className="tv-drawer-body">
        {channel === "radar" && (
          <div className="tv-section">
            <div className="tv-kpi-row">
              <div className="tv-kpi">
                <small>今日已录</small>
                <strong>
                  {feed ? `${feed.today_logged}/${feed.total_children}` : "—"}
                </strong>
              </div>
              <div className="tv-kpi">
                <small>待审观察</small>
                <strong>{feed?.pending_observations ?? 0} 条</strong>
              </div>
              <div className={`tv-kpi ${(feed?.alert_count || 0) > 0 ? "alert" : ""}`}>
                <small>连续异常关注</small>
                <strong>{feed?.alert_count ?? 0} 位</strong>
              </div>
            </div>

            {feed && feed.alerts.length > 0 ? (
              <div className="tv-alert-list">
                <div className="tv-subhead">
                  <Activity size={14} /> 近 7 日连续趋势提醒（建议离园主动沟通）
                </div>
                {feed.alerts.map((a) => (
                  <article key={a.child_id} className={`tv-alert-row ${a.priority}`}>
                    <div>
                      <strong>{a.child_name}</strong>
                      <span className={`tv-pill ${a.priority}`}>
                        {a.priority === "high" ? "连续多日" : "今日关注"}
                      </span>
                    </div>
                    <p>{a.focus}</p>
                  </article>
                ))}
              </div>
            ) : (
              <p className="tv-muted">近 7 天全班进食、午睡与情绪节律平稳，暂无连续异常提醒。</p>
            )}

            <div className="tv-actions">
              <button type="button" className="button primary" onClick={onOpenCare}>
                <HeartHandshake size={15} /> 打开回应性照护 · 异常雷达 <ArrowUpRight size={14} />
              </button>
              <button type="button" className="button" onClick={onOpenDaily}>
                查看今日班况
              </button>
            </div>
          </div>
        )}

        {channel === "moments" && (
          <div className="tv-section">
            {activeMoment ? (
              <>
                <div className="tv-moment-card">
                  <img src={activeMoment.photo_url} alt={activeMoment.title} />
                  <div className="tv-moment-meta">
                    <span className="tv-zone-pill">{activeMoment.activity}</span>
                    <time>{activeMoment.day}</time>
                  </div>
                  <h4>
                    {activeMoment.child_name} · {activeMoment.title}
                  </h4>
                  <blockquote>“{activeMoment.quote}”</blockquote>
                </div>
                {moments.length > 1 && (
                  <div className="tv-pager">
                    <button
                      type="button"
                      className="button small"
                      onClick={() => onMomentIndexChange((momentIndex - 1 + moments.length) % moments.length)}
                    >
                      <ChevronLeft size={14} /> 上一张
                    </button>
                    <span>
                      {(momentIndex % moments.length) + 1} / {moments.length}
                    </span>
                    <button
                      type="button"
                      className="button small"
                      onClick={() => onMomentIndexChange((momentIndex + 1) % moments.length)}
                    >
                      下一张 <ChevronRight size={14} />
                    </button>
                  </div>
                )}
                <div className="tv-actions">
                  <button
                    type="button"
                    className="button primary"
                    onClick={() => onOpenObservation(activeMoment.id)}
                  >
                    <ImageIcon size={15} /> 打开这条学习故事 <ArrowUpRight size={14} />
                  </button>
                  <button type="button" className="button" onClick={onOpenGrowth}>
                    查看成长手册
                  </button>
                </div>
              </>
            ) : (
              <p className="tv-muted">暂无带照片的已确认观察记录，确认一条带图观察后将自动轮播上屏。</p>
            )}
          </div>
        )}

        {channel === "theater" && (
          <div className="tv-section">
            {challenge ? (
              <>
                <div className="tv-challenge-card">
                  <div className="tv-moment-meta">
                    <span className="tv-case-pill">{challenge.code}</span>
                    <span className="tv-zone-pill">{challenge.scene}</span>
                  </div>
                  <h4>{challenge.title}</h4>
                  <p className="tv-cue">
                    <b>现场非语言信号：</b>
                    {challenge.behavior_cue}
                  </p>
                  <p className="tv-decode">
                    <b>行为解码要点：</b>
                    {challenge.decode_note}
                  </p>
                  <button
                    type="button"
                    className="text-button"
                    onClick={() => setShowAnswer((v) => !v)}
                  >
                    <Sparkles size={14} /> {showAnswer ? "收起失败 vs 成功对照" : "展开西湖失败 ❌ vs 成功 ✅ 对照"}
                  </button>
                  {showAnswer && (
                    <div className="tv-contrast">
                      <div className="fail">
                        <b>❌ 常见失败做法</b>
                        <p>{challenge.failed_practice}</p>
                      </div>
                      <div className="success">
                        <b>✅ 回应性成功做法</b>
                        <p>{challenge.success_practice}</p>
                      </div>
                    </div>
                  )}
                </div>
                <div className="tv-actions">
                  <button type="button" className="button primary" onClick={onOpenCare}>
                    <Sparkles size={15} /> 进入回应性照护完整演练与五步教研 <ArrowUpRight size={14} />
                  </button>
                </div>
              </>
            ) : (
              <p className="tv-muted">正在加载今日托育情境挑战…</p>
            )}
          </div>
        )}
      </div>

      <footer className="tv-drawer-foot">
        <small>墙面大屏与教师工作台实时联动，切台后 实景教室画面同步更新。</small>
        <button type="button" className="text-button" onClick={onOpenSystemActivity}>
          查看系统运行动态
        </button>
      </footer>
    </aside>
  );
}
