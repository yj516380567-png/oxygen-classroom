import { ReactNode, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Clock3,
  Database,
  ExternalLink,
  HardDrive,
  Play,
  RefreshCw,
  RotateCcw,
  UploadCloud,
  XCircle,
} from "lucide-react";
import { post } from "./api";

export type SyncDetail = {
  saved_local: boolean;
  stage?: string;
  status: string;
  setup: string;
  simulated?: boolean;
  in_table: "yes" | "no" | "pending" | "uncertain" | "withdrawn";
  key: string;
  revision: number | null;
  uncertain_revision: number | null;
  updated_at: string | null;
  error: string;
  allow_retry: boolean;
  table_url: string;
  next_action: string;
  can_trigger: boolean;
};

export type DemoRehearsalRemoteRow = {
  record_id: string;
  key: string;
  revision: string;
  state: string;
  title: string;
  day: string;
  child: string;
};

export type DemoRehearsalState = {
  available: boolean;
  active: boolean;
  next_outcome: string;
  outcome_labels: Record<string, string>;
  remote_tables: Record<"care" | "observation" | "action", DemoRehearsalRemoteRow[]>;
};

export type SyncBucket = "local" | "pending" | "uncertain" | "synced" | "failed" | "other";
export type SyncTone = "local" | "pending" | "uncertain" | "synced" | "failed" | "muted";

export function syncBucket(status?: string): SyncBucket {
  switch (status) {
    case "not_requested":
    case "not_queued":
    case "withdrawn":
    case "demo":
    case "unbound":
    case "paused":
    case "invalid":
      return "local";
    case "pending":
    case "sending":
    case "check":
      return "pending";
    case "unknown":
      return "uncertain";
    case "synced":
      return "synced";
    case "failed":
      return "failed";
    default:
      return "other";
  }
}

export function syncShortLabel(status?: string): string {
  switch (status) {
    case "not_requested":
    case "not_queued":
      return "仅本地 · 未入表";
    case "pending":
      return "待同步";
    case "sending":
      return "正在写入钉钉表";
    case "check":
      return "正在回读核对";
    case "unknown":
      return "远端待核实";
    case "synced":
      return "已入钉钉表";
    case "failed":
      return "同步未完成";
    case "withdrawn":
      return "仅本地 · 表中已撤回";
    case "demo":
      return "体验班 · 仅存本机";
    case "paused":
      return "仅本地 · 同步已暂停";
    case "unbound":
      return "仅本地 · 未绑定钉钉表";
    case "invalid":
      return "仅本地 · 字段待核对";
    case "draft_stage":
      return "草稿已存本机";
    case "consent_required":
      return "仅本机 · 授权未生效";
    default:
      return "待核对";
  }
}

export function syncTone(status?: string): SyncTone {
  switch (status) {
    case "synced":
      return "synced";
    case "pending":
    case "sending":
    case "check":
      return "pending";
    case "unknown":
      return "uncertain";
    case "failed":
      return "failed";
    case "not_requested":
    case "not_queued":
    case "withdrawn":
    case "demo":
    case "paused":
    case "unbound":
    case "invalid":
      return "local";
    default:
      return "muted";
  }
}

export function describeLocalSave(kind: "care" | "observation", detail: SyncDetail): string {
  if (kind === "observation" && detail.status === "draft_stage") {
    return "草稿已保存在本机工作台（尚未完成专业审核归档）";
  }
  if (kind === "observation") {
    return "已审核并保存在本机工作台";
  }
  return "已保存在本机工作台";
}

export function describeRemoteTable(kind: "care" | "observation", detail: SyncDetail): string {
  const tableLabel = kind === "care" ? "本班照护钉钉表" : "本班观察档案钉钉表";
  const prefix = detail.simulated ? "体验班模拟" : "";
  const rev = detail.revision ? `（第 ${detail.revision} 版）` : "";
  const uRev = detail.uncertain_revision ? `第 ${detail.uncertain_revision} 版` : "上一笔写入";
  switch (detail.status) {
    case "synced":
      return `已写入${prefix}${tableLabel}，并按业务编号和版本回读一致${rev}`;
    case "pending":
      return `尚未确认入表，已加入${prefix}同步队列等待写入${rev}`;
    case "sending":
      return `正在写入${prefix}${tableLabel}并准备回读核对${rev}`;
    case "check":
      return `正在按业务编号和版本回读${prefix}${tableLabel}核实`;
    case "unknown":
      return detail.allow_retry
        ? `已回读${prefix}${tableLabel}，暂未查到对应业务编号（${uRev}未落地）`
        : `写入回执中断，${prefix}${tableLabel}可能已写入${uRev}，本地尚未回读确认`;
    case "failed":
      return `未写入${prefix}${tableLabel}（写入前校验失败）`;
    case "not_requested":
      return `尚未同步（当前仅保存在工作台，未勾选入表）`;
    case "not_queued":
      return `尚未加入同步队列（历史已归档记录，仅保存在本机工作台）`;
    case "withdrawn":
      return `已在${prefix}${tableLabel}标记撤回，当前仅保留本机工作台记录`;
    case "draft_stage":
      return "尚未入表（需先由老师确认并归档）";
    case "consent_required":
      return "不写入钉钉表（该幼儿采集授权未生效或已撤回）";
    case "demo":
      return "体验班默认仅保存在本机，未连接真实钉钉表";
    case "paused":
      return `${tableLabel}同步当前处于暂停状态，未触发写入`;
    case "unbound":
      return `当前班级尚未绑定${tableLabel}`;
    case "invalid":
      return `${tableLabel}字段配置待核对，暂未写入`;
    default:
      return "状态待核对";
  }
}

export function describeNextStep(kind: "care" | "observation", detail: SyncDetail): string {
  switch (detail.next_action) {
    case "queue":
      if (!detail.can_trigger) {
        return kind === "observation"
          ? "请由班级管理员在「数据管理 → 钉钉同步」补同步本条观察。"
          : "请由原记录教师或管理员开启本条记录的钉钉同步。";
      }
      return kind === "care"
        ? "如需写入本班钉钉表，点右侧「同步到钉钉表」即可入队。"
        : "记录已归档在工作台，点右侧「补同步到钉钉表」即可加入队列。";
    case "run_demo_sync":
      return "已进入体验班模拟队列：点右侧「执行模拟入表」查看写入与按版本回读结果。";
    case "refresh":
      return "系统正在队列中自动处理，稍候点「刷新状态」确认是否已回读入表。";
    case "check":
      if (!detail.can_trigger) {
        return "切勿重复新建记录，请联系班级管理员点击「回读核对钉钉」。";
      }
      return "切勿重复新建！请先点「回读核对钉钉」，按业务编号和版本核对同一行是否已写入。";
    case "retry_after_check":
      if (!detail.can_trigger) {
        return "已确认远端无该行，请联系班级管理员重新写入。";
      }
      return "回读已确认远端尚未写入，可安全点「确认未入表，重新写入」。";
    case "retry":
      if (!detail.can_trigger) {
        return "同步前校验未通过，请联系班级管理员核对配置后重新同步。";
      }
      return "远端未写入，核对上方提示后点「重新同步」再试。";
    case "open_table":
      return "工作台与钉钉表已核对一致，无需重复操作；如需查看云端记录可打开钉钉表。";
    case "enable_demo_rehearsal":
      return "可点右侧「开启体验班模拟演练」，用合成数据体验 4 种同步状态和回读核对。";
    case "open_sync_panel":
      return "点右侧「打开钉钉同步管理」查看本班表格绑定或同步开关状态。";
    case "review_first":
      return "先核对记录内容并点底部「确认并归档」，归档后才会同步到钉钉表。";
    default:
      return detail.status === "synced"
        ? "已保存在工作台并回读入表一致，无需额外操作。"
        : "当前无需在钉钉侧执行额外操作。";
  }
}

export function SyncStatusBadge({
  detail,
  status,
  compact = false,
}: {
  detail?: SyncDetail | null;
  status?: string;
  compact?: boolean;
}) {
  const code = detail?.status || status || "";
  const tone = syncTone(code);
  const label = syncShortLabel(code);
  const iconSize = compact ? 12 : 13;
  const icon =
    tone === "synced" ? (
      <CheckCircle2 size={iconSize} />
    ) : tone === "pending" ? (
      <Clock3 size={iconSize} />
    ) : tone === "uncertain" ? (
      <AlertTriangle size={iconSize} />
    ) : tone === "failed" ? (
      <XCircle size={iconSize} />
    ) : (
      <HardDrive size={iconSize} />
    );
  return (
    <span className={`sync-pill sync-pill-${tone} ${compact ? "compact" : ""}`} title={label}>
      {icon}
      <span>{label}</span>
    </span>
  );
}

export function SyncStatusCard({
  kind,
  detail,
  busy = false,
  onQueue,
  onCheck,
  onRetryAfterCheck,
  onRetryFailed,
  onRunDemoSync,
  onRefresh,
  onOpenSyncPanel,
  onEnableDemoRehearsal,
  extraActions,
}: {
  kind: "care" | "observation";
  detail: SyncDetail;
  busy?: boolean;
  onQueue?: () => void;
  onCheck?: () => void;
  onRetryAfterCheck?: () => void;
  onRetryFailed?: () => void;
  onRunDemoSync?: () => void;
  onRefresh?: () => void;
  onOpenSyncPanel?: () => void;
  onEnableDemoRehearsal?: () => void;
  extraActions?: ReactNode;
}) {
  const [confirmRetry, setConfirmRetry] = useState(false);
  const tone = syncTone(detail.status);

  return (
    <div className={`sync-status-card sync-card-${tone}`} role="region" aria-label="钉钉同步状态">
      <div className="sync-card-head">
        <div className="sync-card-badges">
          <SyncStatusBadge detail={detail} />
          {detail.simulated && <span className="sync-sim-badge">体验班模拟回执</span>}
        </div>
        <small className="sync-card-meta">
          业务编号 {detail.key}
          {detail.revision ? ` · 第 ${detail.revision} 版` : ""}
          {detail.uncertain_revision && detail.status === "unknown"
            ? `（待核实第 ${detail.uncertain_revision} 版）`
            : ""}
        </small>
      </div>

      <dl className="sync-card-facts">
        <div>
          <dt>本地保存</dt>
          <dd>{describeLocalSave(kind, detail)}</dd>
        </div>
        <div>
          <dt>钉钉入表</dt>
          <dd>
            {describeRemoteTable(kind, detail)}
            {detail.error && <span className="sync-card-error">{detail.error}</span>}
          </dd>
        </div>
      </dl>

      <div className="sync-card-next">
        <p>
          <strong>下一步：</strong>
          {describeNextStep(kind, detail)}
        </p>
        <div className="button-row sync-card-actions">
          {detail.next_action === "queue" && detail.can_trigger && onQueue && (
            <button type="button" className="button small primary" disabled={busy} onClick={onQueue}>
              <UploadCloud size={14} />
              {kind === "care" ? "同步到钉钉表" : "补同步到钉钉表"}
            </button>
          )}
          {detail.next_action === "run_demo_sync" && onRunDemoSync && (
            <button type="button" className="button small primary" disabled={busy} onClick={onRunDemoSync}>
              <Play size={14} />
              执行模拟入表
            </button>
          )}
          {detail.next_action === "check" && detail.can_trigger && onCheck && (
            <button type="button" className="button small primary" disabled={busy} onClick={onCheck}>
              <RefreshCw size={14} />
              回读核对钉钉
            </button>
          )}
          {detail.next_action === "retry_after_check" && detail.can_trigger && onRetryAfterCheck && (
            <>
              {confirmRetry ? (
                <>
                  <button
                    type="button"
                    className="button small primary"
                    disabled={busy}
                    onClick={() => {
                      setConfirmRetry(false);
                      onRetryAfterCheck();
                    }}
                  >
                    确认立即重新写入
                  </button>
                  <button
                    type="button"
                    className="button small"
                    disabled={busy}
                    onClick={() => setConfirmRetry(false)}
                  >
                    取消
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  className="button small primary"
                  disabled={busy}
                  onClick={() => setConfirmRetry(true)}
                >
                  <RotateCcw size={14} />
                  确认未入表，重新写入
                </button>
              )}
              {onCheck && (
                <button type="button" className="button small" disabled={busy} onClick={onCheck}>
                  再次回读
                </button>
              )}
            </>
          )}
          {detail.next_action === "retry" && detail.can_trigger && onRetryFailed && (
            <button type="button" className="button small primary" disabled={busy} onClick={onRetryFailed}>
              <RotateCcw size={14} />
              重新同步
            </button>
          )}
          {detail.next_action === "enable_demo_rehearsal" && detail.can_trigger && onEnableDemoRehearsal && (
            <button type="button" className="button small primary" disabled={busy} onClick={onEnableDemoRehearsal}>
              <Play size={14} />
              开启体验班模拟演练
            </button>
          )}
          {(detail.next_action === "refresh" || detail.next_action === "run_demo_sync") && onRefresh && (
            <button type="button" className="button small" disabled={busy} onClick={onRefresh}>
              <RefreshCw size={14} />
              刷新状态
            </button>
          )}
          {detail.table_url && (
            <a className="button small" href={detail.table_url} target="_blank" rel="noreferrer">
              <ExternalLink size={14} />
              打开钉钉表
            </a>
          )}
          {onOpenSyncPanel && detail.status !== "draft_stage" && (
            <button type="button" className="text-button" disabled={busy} onClick={onOpenSyncPanel}>
              <Database size={13} />
              打开钉钉同步管理
            </button>
          )}
          {extraActions}
        </div>
      </div>
    </div>
  );
}

export function DemoRehearsalBar({
  classId,
  rehearsal,
  focusKind = "all",
  busy = false,
  onChanged,
  notice,
  onOpenSyncPanel,
}: {
  classId: string;
  rehearsal?: DemoRehearsalState | null;
  focusKind?: "care" | "observation" | "all";
  busy?: boolean;
  onChanged: () => Promise<void> | void;
  notice: (message: string, isError?: boolean) => void;
  onOpenSyncPanel?: () => void;
}) {
  const [working, setWorking] = useState(false);
  if (!rehearsal?.available) return null;
  const query = `?class_id=${encodeURIComponent(classId)}`;
  const disabled = busy || working;

  async function runAction(fn: () => Promise<unknown>, okText: string) {
    setWorking(true);
    try {
      await fn();
      notice(okText);
      await onChanged();
    } catch (err) {
      notice((err as Error).message, true);
    } finally {
      setWorking(false);
    }
  }

  if (!rehearsal.active) {
    return (
      <div className="sync-rehearsal-bar inactive">
        <div>
          <strong>体验班模拟钉钉回执（离线安全演练）</strong>
          <p>
            当前为体验班仅本机模式。开启后将加载 4 种同步状态合成样例（仅本地、待同步、远端已写但本地待核实、已同步），不连接真实钉钉表。
          </p>
        </div>
        <div className="button-row">
          <button
            type="button"
            className="button small primary"
            disabled={disabled}
            onClick={() =>
              void runAction(
                () => post(`/table-sync/demo-rehearsal/enable${query}`, {}),
                "已开启体验班模拟钉钉演练，并加载 4 种同步状态合成样例。",
              )
            }
          >
            <Play size={14} />
            开启 4 状态模拟演练
          </button>
        </div>
      </div>
    );
  }

  const remoteRows =
    focusKind === "all"
      ? [
          ...rehearsal.remote_tables.observation.map((r) => ({ ...r, tableName: "观察档案表" })),
          ...rehearsal.remote_tables.care.map((r) => ({ ...r, tableName: "照护记录表" })),
        ]
      : (rehearsal.remote_tables[focusKind] || []).map((r) => ({
          ...r,
          tableName: focusKind === "care" ? "照护记录表" : "观察档案表",
        }));

  return (
    <div className="sync-rehearsal-bar active">
      <div className="sync-rehearsal-top">
        <div>
          <span className="sync-sim-badge">体验班模拟回执已开启 · 仅本机仿真</span>
          <p>
            点击记录旁的下一步按钮，可验证“按业务编号与版本回读同一行”、去重、权限校验、明确失败和写入结果未知。
          </p>
        </div>
        <div className="button-row">
          <label className="sync-rehearsal-select">
            <span>下次模拟回执</span>
            <select
              aria-label="下次模拟回执情景"
              value={rehearsal.next_outcome}
              disabled={disabled}
              onChange={(event) => {
                const outcome = event.target.value;
                void runAction(
                  () => post(`/table-sync/demo-rehearsal/mode${query}`, { outcome }),
                  `已切换下次模拟回执：${rehearsal.outcome_labels[outcome] || outcome}`,
                );
              }}
            >
              {Object.entries(rehearsal.outcome_labels).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            className="button small"
            disabled={disabled}
            onClick={() =>
              void runAction(
                () => post(`/table-sync/demo-rehearsal/reset${query}`, {}),
                "已重置体验班 4 种同步状态合成样例与模拟钉钉表。",
              )
            }
          >
            <RotateCcw size={13} />
            重置 4 状态样例
          </button>
          {onOpenSyncPanel && (
            <button type="button" className="button small" disabled={disabled} onClick={onOpenSyncPanel}>
              <Database size={13} />
              钉钉同步总览
            </button>
          )}
        </div>
      </div>

      <details className="sync-remote-inspector">
        <summary>
          查看模拟钉钉多维表当前已入表记录（{remoteRows.length} 行 · 按业务编号与版本对账）
        </summary>
        {remoteRows.length ? (
          <div className="sync-remote-table-wrap">
            <table className="sync-remote-table">
              <thead>
                <tr>
                  <th>表名</th>
                  <th>业务编号 (key)</th>
                  <th>版本</th>
                  <th>表内状态</th>
                  <th>日期 / 摘要</th>
                </tr>
              </thead>
              <tbody>
                {remoteRows.map((row) => (
                  <tr key={`${row.tableName}-${row.record_id}`}>
                    <td>{row.tableName}</td>
                    <td>
                      <code>{row.key}</code>
                    </td>
                    <td>v{row.revision || "?"}</td>
                    <td>{row.state}</td>
                    <td>
                      {row.day ? `${row.day} · ` : ""}
                      {row.title || "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="muted">当前模拟钉钉表暂无记录。</p>
        )}
      </details>
    </div>
  );
}
