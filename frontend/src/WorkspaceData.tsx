import { useEffect, useState } from "react";
import { ExternalLink, Play, RefreshCw, RotateCcw, UploadCloud } from "lucide-react";
import { api, Child, post } from "./api";
import { DemoRehearsalBar, DemoRehearsalState, SyncStatusBadge } from "./SyncStatus";

type IdentityState = {
  configured: boolean;
  enabled: boolean;
  admin: boolean;
  entries: Record<string, { aliases: string[]; enrolled: boolean }>;
};

type SyncEntryView = {
  kind: string;
  id: string;
  key?: string;
  title?: string;
  child_name?: string;
  day?: string;
  status: string;
  revision?: number;
  uncertain_revision?: number | null;
  updated_at?: string | null;
  error: string;
  allow_retry?: boolean;
  personal?: boolean;
  table_url?: string;
};

type UnscheduledObservation = {
  id: string;
  title: string;
  child_name?: string;
  day?: string;
  key?: string;
};

type UnscheduledCare = {
  id: string;
  key?: string;
  day: string;
  scene: string;
  child_name?: string;
  title: string;
  waiting_reaction?: boolean;
};

type SyncState = {
  configured: boolean;
  enabled: boolean;
  admin: boolean;
  counts: Record<string, number>;
  setup: string;
  unscheduled: UnscheduledObservation[];
  observation_table_url?: string;
  care_setup?: string;
  care_enabled?: boolean;
  care_counts?: Record<string, number>;
  care_unscheduled?: UnscheduledCare[];
  care_entries?: SyncEntryView[];
  care_table_url?: string;
  class_data_bound?: boolean;
  private_data_bound?: boolean;
  personal_available?: boolean;
  demo_rehearsal?: DemoRehearsalState | null;
  entries: SyncEntryView[];
};

const syncKinds: Record<string, string> = {
  observation: "观察档案",
  action: "支持回访",
  care: "照护记录",
  child: "幼儿名册",
  discussion: "教研讨论",
  discussion_turn: "教研发言",
  chat: "伙伴对话",
  chat_message: "对话消息",
};

export const tableSyncLabels: Record<string, string> = {
  pending: "待同步",
  sending: "正在写入钉钉表",
  synced: "已入钉钉表",
  check: "正在回读核对",
  unknown: "远端待核实",
  failed: "同步未完成",
  withdrawn: "仅本地 · 表中已撤回",
  demo: "体验班仅本机归档",
  unbound: "班级未绑定钉钉表格",
  paused: "钉钉表格同步已暂停",
  invalid: "钉钉表格字段配置有误",
  not_queued: "仅本地 · 待补同步",
  not_requested: "仅本地保存",
};

export function WorkspaceData({
  classId,
  children,
  initialTab,
  onOpenObservation,
  onOpenCare,
  onChanged,
  notice,
}: {
  classId: string;
  children: Child[];
  initialTab?: "identities" | "table-sync";
  onOpenObservation?: (id: string) => void;
  onOpenCare?: (id: string) => void;
  onChanged?: () => void;
  notice: (message: string, error?: boolean) => void;
}) {
  const [tab, setTab] = useState<"identities" | "table-sync">(initialTab || "identities");
  const [identity, setIdentity] = useState<IdentityState | null>(null);
  const [sync, setSync] = useState<SyncState | null>(null);
  const [childId, setChildId] = useState("");
  const [alias, setAlias] = useState("");
  const [reference, setReference] = useState("");
  const [photos, setPhotos] = useState<File[]>([]);
  const [revoke, setRevoke] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirmRetryKey, setConfirmRetryKey] = useState("");
  const [error, setError] = useState("");
  const roster = children.filter((child) => child.consent && !child.withdrawn);
  const target = roster.find((child) => child.id === childId);
  const enrolled = !!identity?.entries[childId]?.enrolled;
  const query = `?class_id=${encodeURIComponent(classId)}`;
  const isDemoRehearsal = !!sync?.demo_rehearsal?.active;

  useEffect(() => {
    if (initialTab) setTab(initialTab);
  }, [initialTab]);

  async function load() {
    setError("");
    try {
      if (tab === "identities") setIdentity(await api<IdentityState>(`/identities${query}`));
      else setSync(await api<SyncState>(`/table-sync${query}`));
    } catch (reason) {
      setError((reason as Error).message);
    }
  }
  useEffect(() => {
    void load();
  }, [tab, classId]);
  useEffect(() => {
    setAlias(identity?.entries[childId]?.aliases.join("、") || "");
    setPhotos([]);
    setReference("");
    setRevoke(false);
  }, [childId, identity]);

  async function action(run: () => Promise<unknown>, message: string | ((res: any) => string)) {
    setBusy(true);
    setConfirmRetryKey("");
    try {
      const result = await run();
      notice(typeof message === "function" ? message(result) : message);
      await load();
      onChanged?.();
    } catch (reason) {
      notice((reason as Error).message, true);
    } finally {
      setBusy(false);
    }
  }

  function enroll() {
    const body = new FormData();
    body.append("consent_reference", reference.trim());
    photos.forEach((photo) => body.append("photos", photo));
    return api(`/identities/${childId}/enrollment`, { method: "POST", body });
  }

  function syncDataset(personal: boolean, bound: boolean) {
    const scope = personal ? "private-data" : "class-data";
    return action(
      () => post(`/table-sync/${scope}/${bound ? "queue" : "setup"}${query}`, {}),
      bound ? "已检查历史记录并补入同步队列" : "已核对表格权限，历史记录已加入同步队列",
    );
  }

  function mayRetry(entry: SyncEntryView) {
    if (!sync) return false;
    if (entry.personal) return !!sync.private_data_bound;
    if (!sync.admin) return false;
    if (entry.kind === "care") return !!sync.care_enabled;
    return ["observation", "action"].includes(entry.kind) ? sync.enabled : !!sync.class_data_bound;
  }

  function formatCheckNotice(res: { status?: string; allow_retry?: boolean; error?: string }, retry: boolean) {
    if (retry) return "已重新加入同步队列（待同步），可点击「执行模拟入表」或等待后台写入。";
    if (res?.status === "synced") return "按业务编号与版本回读一致，已确认入钉钉表（无需重复写入）。";
    if (res?.status === "unknown" && res?.allow_retry) {
      return "回读确认钉钉表尚无此行，现在可以点击「确认未入表，重新写入」。";
    }
    if (res?.error) return `回读结果：${res.error}`;
    return "已提交同步核对处理。";
  }

  function formatDemoRunNotice(res: { processed?: boolean; status?: string; error?: string }) {
    if (!res?.processed) return "当前条目无需处理，已刷新状态。";
    if (res.status === "synced") return "模拟写入成功，并已按业务编号和版本回读一致（已入钉钉表）。";
    if (res.status === "unknown") return `模拟进入待核实：${res.error || "请先点「回读核对钉钉」"}`;
    if (res.status === "failed") return `模拟明确失败（未写入）：${res.error || "请核对配置"}`;
    return "模拟同步步骤已执行，请查看最新状态。";
  }

  function renderEntryCard(entry: SyncEntryView) {
    const entryKey = `${entry.kind}:${entry.id}`;
    const canAct = mayRetry(entry);
    return (
      <details key={entryKey} open={entry.status === "unknown" || entry.status === "failed" ? true : undefined}>
        <summary>
          <span className="sync-entry-summary">
            <SyncStatusBadge status={entry.status} compact />
            <strong>
              {entry.personal ? "个人 · " : ""}
              {syncKinds[entry.kind] || "同步记录"}
              {entry.title ? ` · ${entry.title}` : ""}
            </strong>
            <small className="muted">
              {[entry.child_name, entry.day, entry.revision ? `第 ${entry.revision} 版` : ""].filter(Boolean).join(" · ")}
            </small>
          </span>
        </summary>
        <p className="muted">
          工作台已保存 · 业务编号 <code>{entry.key || entryKey}</code>
          {entry.uncertain_revision && entry.status === "unknown" ? ` · 待核实第 ${entry.uncertain_revision} 版` : ""}
        </p>
        {entry.error && <p className="sync-card-error" role="status">{entry.error}</p>}
        <div className="button-row">
          {isDemoRehearsal && ["pending", "check"].includes(entry.status) && sync?.admin && (
            <button
              type="button"
              className="button small primary"
              disabled={busy}
              onClick={() =>
                void action(
                  () => post(`/table-sync/demo-rehearsal/run${query}`, { kind: entry.kind, identifier: entry.id }),
                  formatDemoRunNotice,
                )
              }
            >
              <Play size={13} />
              执行模拟入表
            </button>
          )}
          {canAct && entry.status === "unknown" && (
            <button
              type="button"
              className={`button small ${entry.allow_retry ? "" : "primary"}`}
              disabled={busy}
              onClick={() =>
                void action(
                  () => post(`/table-sync/${entry.kind}/${entry.id}/check`, {}),
                  (res) => formatCheckNotice(res, false),
                )
              }
            >
              <RefreshCw size={13} />
              {entry.allow_retry ? "再次回读" : "回读核对钉钉"}
            </button>
          )}
          {canAct && entry.status === "unknown" && entry.allow_retry && (
            confirmRetryKey === entryKey ? (
              <>
                <button
                  type="button"
                  className="button small primary"
                  disabled={busy}
                  onClick={() =>
                    void action(
                      () => post(`/table-sync/${entry.kind}/${entry.id}/check?retry=true`, {}),
                      (res) => formatCheckNotice(res, true),
                    )
                  }
                >
                  确认立即重新写入
                </button>
                <button type="button" className="button small" disabled={busy} onClick={() => setConfirmRetryKey("")}>
                  取消
                </button>
              </>
            ) : (
              <button
                type="button"
                className="button small primary"
                disabled={busy}
                onClick={() => setConfirmRetryKey(entryKey)}
              >
                <RotateCcw size={13} />
                确认未入表，重新写入
              </button>
            )
          )}
          {canAct && entry.status === "failed" && (
            <button
              type="button"
              className="button small primary"
              disabled={busy}
              onClick={() =>
                void action(
                  () => post(`/table-sync/${entry.kind}/${entry.id}/check`, {}),
                  "已重新加入同步队列（待同步）",
                )
              }
            >
              <RotateCcw size={13} />
              重新同步
            </button>
          )}
          {entry.kind === "observation" && onOpenObservation && (
            <button type="button" className="button small" onClick={() => onOpenObservation(entry.id)}>
              查看观察记录
            </button>
          )}
          {entry.kind === "care" && onOpenCare && (
            <button type="button" className="button small" onClick={() => onOpenCare(entry.id)}>
              打开照护记录
            </button>
          )}
          {entry.table_url && (
            <a className="button small" href={entry.table_url} target="_blank" rel="noreferrer">
              <ExternalLink size={13} />
              打开钉钉表
            </a>
          )}
        </div>
      </details>
    );
  }

  return (
    <>
      <nav className="workspace-tool-tabs" aria-label="数据管理">
        <button type="button" aria-pressed={tab === "identities"} onClick={() => setTab("identities")}>
          幼儿归类
        </button>
        <button type="button" aria-pressed={tab === "table-sync"} onClick={() => setTab("table-sync")}>
          钉钉同步
        </button>
        <button type="button" className="text-button" onClick={() => void load()}>
          刷新状态
        </button>
      </nav>
      {error && <p role="alert">{error}</p>}
      {tab === "identities" && identity && (
        <>
          <p>文字按班内姓名、别名提示观察对象。照片和视频的人脸匹配{identity.enabled ? "已启用" : "待启用"}。</p>
          <p>人脸建档需要单独的监护人同意，模板由园方本地加密保存。</p>
          <label>
            幼儿
            <select value={childId} disabled={busy} onChange={(event) => setChildId(event.target.value)}>
              <option value="">请选择</option>
              {roster.map((child) => (
                <option key={child.id} value={child.id}>
                  {child.name} · {identity.entries[child.id]?.enrolled ? "已建档" : "未建档"}
                </option>
              ))}
            </select>
          </label>
          {target && identity.admin && (
            <div className="identity-editor">
              <label>
                文字别名（用顿号分隔）
                <input value={alias} onChange={(event) => setAlias(event.target.value)} />
              </label>
              <button
                className="button"
                disabled={busy}
                onClick={() =>
                  void action(
                    () =>
                      api(`/identities/${childId}/aliases`, {
                        method: "PUT",
                        body: JSON.stringify({
                          aliases: alias
                            .split(/[、，,]/)
                            .map((value) => value.trim())
                            .filter(Boolean),
                        }),
                      }),
                    "已保存文字别名",
                  )
                }
              >
                保存别名
              </button>
              {identity.configured && (
                <>
                  <label>
                    监护人专项同意记录编号（可选，留空自动使用班内授权）
                    <input
                      value={reference}
                      placeholder="例：2026-班内已签同意书"
                      onChange={(event) => setReference(event.target.value)}
                    />
                  </label>
                  <label>
                    1–5 张同一幼儿的清晰正面单人照片
                    <input
                      key={childId}
                      type="file"
                      accept="image/*"
                      multiple
                      onChange={(event) => setPhotos(Array.from(event.target.files || []).slice(0, 5))}
                    />
                  </label>
                  <button
                    className="button primary"
                    disabled={busy || photos.length < 1 || photos.length > 5}
                    onClick={() => void action(enroll, "已保存加密的人脸模板")}
                  >
                    {enrolled ? "补充 / 更新人脸建档" : "完成人脸建档"}
                  </button>
                </>
              )}
              {enrolled && (
                <>
                  {!revoke ? (
                    <button className="button danger" disabled={busy} onClick={() => setRevoke(true)}>
                      撤回人脸建档
                    </button>
                  ) : (
                    <div className="record-delete-box">
                      <p>撤回 {target.name} 的人脸模板和自动匹配建议。</p>
                      <button
                        className="button danger"
                        disabled={busy}
                        onClick={() =>
                          void action(
                            () => api(`/identities/${childId}/enrollment`, { method: "DELETE" }),
                            "人脸建档已撤回",
                          )
                        }
                      >
                        确认撤回
                      </button>
                      <button className="button" disabled={busy} onClick={() => setRevoke(false)}>
                        取消
                      </button>
                    </div>
                  )}
                </>
              )}
            </div>
          )}
        </>
      )}

      {tab === "table-sync" && sync && (
        <>
          <DemoRehearsalBar
            classId={classId}
            rehearsal={sync.demo_rehearsal}
            focusKind="all"
            busy={busy}
            onChanged={async () => {
              await load();
              onChanged?.();
            }}
            notice={notice}
          />

          {/* 1. 历史观察与支持回访 */}
          <section className="sync-panel-section" aria-label="观察档案与支持回访同步">
            <h3>
              观察档案与支持回访
              <SyncStatusBadge status={sync.enabled ? "synced" : sync.setup} compact />
              {isDemoRehearsal && <span className="sync-sim-badge">模拟表已连接</span>}
            </h3>
            <p className="muted">
              {sync.enabled
                ? "所有已审核观察均已保存在本机工作台；入队后会按业务编号与版本写入并回读核对钉钉表。"
                : tableSyncLabels[sync.setup] || "当前仅保存在本机工作台。"}
            </p>
            <div className="button-row">
              {!!sync.unscheduled.length && <span className="sync-pill sync-pill-local">仅本地待补同步 {sync.unscheduled.length}</span>}
              {Object.entries(sync.counts).map(([key, count]) => (
                <span className="tag" key={key}>
                  {tableSyncLabels[key] || "待核对"} {count}
                </span>
              ))}
              {sync.observation_table_url && (
                <a className="button small" href={sync.observation_table_url} target="_blank" rel="noreferrer">
                  <ExternalLink size={13} />
                  打开观察档案表
                </a>
              )}
            </div>

            {!!sync.unscheduled.length && (
              <>
                <p className="sync-panel-subhead">已归档在工作台、尚未入钉钉表（{sync.unscheduled.length} 条）</p>
                {sync.unscheduled.map((item) => (
                  <div className="sync-panel-row" key={item.id}>
                    <div className="sync-panel-row-info">
                      <strong>{item.title}</strong>
                      <small>
                        {[item.child_name, item.day, "工作台已归档 · 仅本地未入表"].filter(Boolean).join(" · ")}
                      </small>
                    </div>
                    <div className="button-row">
                      {onOpenObservation && (
                        <button type="button" className="button small" onClick={() => onOpenObservation(item.id)}>
                          查看记录
                        </button>
                      )}
                      <button
                        type="button"
                        className="button small primary"
                        disabled={busy}
                        onClick={() =>
                          void action(
                            () => post(`/table-sync/observation/${item.id}/check`, {}),
                            "已加入钉钉同步队列（待同步）",
                          )
                        }
                      >
                        <UploadCloud size={13} />
                        补同步到钉钉表
                      </button>
                    </div>
                  </div>
                ))}
              </>
            )}

            {!!sync.entries.length && (
              <>
                <p className="sync-panel-subhead">已入队与回读核对明细</p>
                <div className="workspace-reference-list">{sync.entries.map(renderEntryCard)}</div>
              </>
            )}
          </section>

          {/* 2. 回应性照护记录 */}
          <section className="sync-panel-section" aria-label="回应性照护记录同步">
            <h3>
              回应性照护记录
              <SyncStatusBadge status={sync.care_enabled ? "synced" : sync.care_setup || sync.setup} compact />
            </h3>
            <p className="muted">
              {sync.care_enabled
                ? "照护记录默认先保存在本机工作台；勾选或点「同步到钉钉表」后，按业务编号与版本写入并回读核对。"
                : tableSyncLabels[sync.care_setup || sync.setup] || "当前照护记录仅保存在本机工作台。"}
            </p>
            <div className="button-row">
              {!!sync.care_unscheduled?.length && (
                <span className="sync-pill sync-pill-local">仅本地未入表 {sync.care_unscheduled.length}</span>
              )}
              {Object.entries(sync.care_counts || {}).map(([key, count]) => (
                <span className="tag" key={`care-${key}`}>
                  {tableSyncLabels[key] || "待核对"} {count}
                </span>
              ))}
              {sync.care_table_url && (
                <a className="button small" href={sync.care_table_url} target="_blank" rel="noreferrer">
                  <ExternalLink size={13} />
                  打开照护记录表
                </a>
              )}
            </div>

            {!!sync.care_unscheduled?.length && (
              <>
                <p className="sync-panel-subhead">仅本地保存、尚未入钉钉表（{sync.care_unscheduled.length} 条）</p>
                {sync.care_unscheduled.map((item) => (
                  <div className="sync-panel-row" key={item.id}>
                    <div className="sync-panel-row-info">
                      <strong>{item.title}</strong>
                      <small>
                        {[item.child_name || "未关联幼儿", item.day, item.waiting_reaction ? "待补幼儿回应" : "已补幼儿回应", "工作台已保存 · 仅本地"].join(" · ")}
                      </small>
                    </div>
                    <div className="button-row">
                      {onOpenCare && (
                        <button type="button" className="button small" onClick={() => onOpenCare(item.id)}>
                          打开记录
                        </button>
                      )}
                      <button
                        type="button"
                        className="button small primary"
                        disabled={busy}
                        onClick={() =>
                          void action(
                            () => post(`/table-sync/care/${item.id}/queue`, {}),
                            "照护记录已加入钉钉同步队列（待同步）",
                          )
                        }
                      >
                        <UploadCloud size={13} />
                        同步到钉钉表
                      </button>
                    </div>
                  </div>
                ))}
              </>
            )}

            {!!sync.care_entries?.length && (
              <>
                <p className="sync-panel-subhead">照护同步队列与回读明细</p>
                <div className="workspace-reference-list">{sync.care_entries.map(renderEntryCard)}</div>
              </>
            )}
          </section>

          {/* 3. 班级扩展资料与个人私有表（非体验班保留） */}
          {sync.setup !== "demo" && !isDemoRehearsal && sync.class_data_bound !== undefined && (
            <div className="workspace-reference-list">
              <div className="button-row">
                <span>班级资料 · {sync.class_data_bound ? "已绑定" : "待绑定"}</span>
                {sync.admin && (
                  <button
                    type="button"
                    className="button"
                    disabled={busy}
                    onClick={() => void syncDataset(false, !!sync.class_data_bound)}
                  >
                    {sync.class_data_bound ? "补同步班级资料" : "创建或关联班级表格"}
                  </button>
                )}
              </div>
              <div className="button-row">
                <span>个人对话 · {sync.private_data_bound ? "已绑定本人私有表" : "待绑定"}</span>
                {sync.personal_available && (
                  <button
                    type="button"
                    className="button"
                    disabled={busy}
                    onClick={() => void syncDataset(true, !!sync.private_data_bound)}
                  >
                    {sync.private_data_bound ? "补同步个人对话" : "创建个人私有表"}
                  </button>
                )}
              </div>
            </div>
          )}
        </>
      )}
    </>
  );
}
