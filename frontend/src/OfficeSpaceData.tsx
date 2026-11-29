import { Archive, ArrowUpRight, BookOpen, Compass, LayoutList, Sparkles, Tv } from "lucide-react";
import { Dialog, GrowthCompass } from "./visuals";
import { useState } from "react";
import {
  type SceneSnapshot,
  type SpaceObject,
  type SpacePlace,
  spaceLabels,
  workflowSteps,
  workflowValues,
} from "./officeData";

const icons: Record<SpacePlace, typeof Archive> = {
  felt: Sparkles,
  archives: Archive,
  workflow: LayoutList,
  coverage: Compass,
};

export function SpaceShortcuts({
  snapshot,
  onSelect,
}: {
  snapshot: SceneSnapshot;
  onSelect: (object: SpaceObject) => void;
}) {
  const feltCount = snapshot.feltPins?.length ?? snapshot.data?.felt_pins?.length ?? 0;
  const counts: Record<SpacePlace, number | null | undefined> = {
    felt: feltCount > 0 ? feltCount : null,
    archives: snapshot.data?.children_archives?.length,
    workflow: snapshot.pending && snapshot.pending > 0 ? snapshot.pending : null,
    coverage: snapshot.data?.window_total,
  };
  const titles: Record<SpacePlace, string> = {
    felt: "布置和查看班级右侧毛毡主题墙",
    archives: "查看本班幼儿个人档案盒",
    workflow: "查看工位处理、待审核与已归档进度",
    coverage: "查看近期成长罗盘观察覆盖",
  };
  return (
    <nav className="office-space-shortcuts" aria-label="教室空间捷径">
      {(Object.keys(spaceLabels) as SpacePlace[]).map((id) => {
        const Icon = icons[id];
        return (
          <button
            type="button"
            key={id}
            title={titles[id]}
            onClick={() => onSelect({ kind: "place", id })}
          >
            <Icon size={14} />
            {spaceLabels[id]}
            {counts[id] != null && <b>{counts[id]}</b>}
          </button>
        );
      })}
      <button
        type="button"
        title="查看与切换教室墙面智慧大屏（今日雷达 / 精彩瞬间 / 照护一练）"
        onClick={() => onSelect({ kind: "activity" })}
      >
        <Tv size={14} />
        智慧大屏
        {(snapshot.data?.tv_feed?.alert_count || 0) > 0 && (
          <b>{snapshot.data?.tv_feed?.alert_count}</b>
        )}
      </button>
    </nav>
  );
}

export function SpaceDataDialog({
  place,
  snapshot,
  stale,
  onSelect,
  onPocketWorld,
  onClose,
  onArchives,
}: {
  place: SpacePlace;
  snapshot: SceneSnapshot;
  stale: boolean;
  onSelect: (object: SpaceObject) => void;
  onPocketWorld?: (childId: string) => void;
  onClose: () => void;
  onArchives: () => void;
}) {
  const data = snapshot.data;
  const [query, setQuery] = useState("");
  const children = (data?.children_archives || []).filter(
    (child) =>
      !query.trim() ||
      [child.name, child.code].some((value) => value.includes(query.trim())),
  );
  const values = workflowValues(snapshot);
  const notes: Record<SpacePlace, string> = {
    felt: "同步自工作台 ·《幼儿成长册》本月全班主题与精选观察上墙",
    archives: data
      ? `同步自工作台 · 本班 ${data.children_archives?.length ?? 0} 位幼儿成长册（点击翻阅绘本成长书）`
      : "同步自工作台 · 按幼儿翻阅成长册与已确认记录",
    workflow: "同步自工作台 · 观察任务、方桌待审核与归档进度",
    coverage: data
      ? `同步自工作台 · 近 ${data.window_days} 天成长罗盘覆盖（${data.window_total} 条已确认观察）`
      : "同步自工作台 · 近 30 天成长罗盘观察覆盖",
  };
  return (
    <Dialog title={spaceLabels[place]} subtitle={notes[place]} onClose={onClose}>
      <div className="dialog-body office-space-dialog">
        {stale && (
          <p className="office-space-message" role="status">
            {data
              ? "同步暂缓，显示最近一次获取的数据。"
              : "暂时无法读取现场数据。"}
          </p>
        )}
        {place === "archives" && (
          <div className="office-archive-roster">
            <label>
              查找幼儿
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="输入姓名或编号"
              />
            </label>
            {children.length ? (
              <ol className="office-archive-list">
                {children.map((entry) => (
                  <li key={entry.id} className={`office-archive-row ${entry.count > 0 ? "has-stories" : ""}`}>
                    <button
                      type="button"
                      className="office-archive-main"
                      onClick={() => {
                        if (entry.available && onPocketWorld) {
                          onClose();
                          onPocketWorld(entry.id);
                        } else {
                          onSelect({ kind: "child-archive", id: entry.id });
                        }
                      }}
                    >
                      <BookOpen size={18} />
                      <span>
                        <strong>{entry.name}</strong>
                        <small>
                          {entry.available
                            ? entry.count > 0
                              ? `${entry.count} 个成长瞬间 · 翻开绘本成长书`
                              : "待发第一芽 · 翻开看看"
                            : "采集授权待确认"}
                        </small>
                      </span>
                    </button>
                    {entry.available && (
                      <button
                        type="button"
                        className="office-pocket-pill"
                        title={`查看 ${entry.name} 的教师档案底稿`}
                        onClick={() => onSelect({ kind: "child-archive", id: entry.id })}
                      >
                        <Archive size={13} />
                        <span>底稿</span>
                      </button>
                    )}
                  </li>
                ))}
              </ol>
            ) : (
              <p>
                {data ? "当前没有匹配的档案盒。" : "正在读取班级名单。"}
              </p>
            )}
          </div>
        )}
        {place === "workflow" && (
          <div className="office-workflow-list">
            {workflowSteps.map((step) => (
              <button
                key={step.id}
                onClick={() => onSelect({ kind: "step", id: step.id })}
                style={{ background: step.color, color: step.strong }}
              >
                <span>{step.label}</span>
                <strong>
                  {values[step.id] ?? "—"}
                  <small>{step.unit}</small>
                </strong>
                <ArrowUpRight size={16} />
              </button>
            ))}
          </div>
        )}
        {place === "coverage" &&
          (data ? (
            <div className="office-coverage-summary">
              <GrowthCompass
                sectors={data.sectors}
                compact
                onSelect={(id) => onSelect({ kind: "sector", id })}
              />
              <div className="office-coverage-list">
                {data.sectors.map((sector) => (
                  <button
                    key={sector.id}
                    onClick={() => onSelect({ kind: "sector", id: sector.id })}
                  >
                    <i style={{ background: sector.color }} />
                    <span>{sector.name}</span>
                    <strong>{sector.count} 条</strong>
                    <ArrowUpRight size={14} />
                  </button>
                ))}
              </div>
              <p>同一条观察可关联多个扇区。点击扇区查看观测点和原始记录。</p>
            </div>
          ) : (
            !stale && <p>正在读取观察覆盖。</p>
          ))}
      </div>
      {place === "archives" && (
        <div className="dialog-footer">
          <button className="button" onClick={onArchives}>
            查看全部已归档观察 <ArrowUpRight size={15} />
          </button>
        </div>
      )}
    </Dialog>
  );
}
