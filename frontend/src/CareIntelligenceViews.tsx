import { useEffect, useState } from "react";
import {
  AlertTriangle,
  BookOpenCheck,
  Check,
  CheckCircle2,
  ClipboardCopy,
  Compass,
  HeartHandshake,
  Loader2,
  MessageSquareHeart,
  Search,
  Sparkles,
  Users,
  X,
} from "lucide-react";
import { api, post } from "./api";

export type CareCase = {
  id: string;
  code: string;
  region_tag: string;
  title: string;
  scene: string;
  age: string;
  domains: string[];
  keywords?: string[];
  behavior_cue: string;
  failed_practice: string;
  success_practice: string;
  key_phrase: string;
  decode_note: string;
  match_reason?: string;
};

export type CareSchema = {
  id: string;
  name: string;
  english: string;
  book_title: string;
  book_chapter: string;
  piaget_process: string;
  evidence: string;
  core_meaning: string;
  avoid_misread: string;
  material_scaffold: string;
};

export type BookFigure = {
  id: string;
  code: string;
  title: string;
  chapter: string;
  book_title: string;
  summary: string;
  star_use: string;
};

export type StarDraft = {
  s?: string;
  t?: string;
  a?: string;
  r?: string;
};

export type SeminarPack = {
  title: string;
  framework: string;
  domains: string[];
  schemas?: CareSchema[];
  book_figures?: BookFigure[];
  star: StarDraft;
  five_steps: {
    step: string;
    name: string;
    ai_support: string;
    human_lead: string;
  }[];
  contrast_table: {
    case_code: string;
    case_title: string;
    failed: string;
    success: string;
    decode_note: string;
  }[];
  focus_questions: string[];
  strategy_checklist: string[];
  matched_cases: CareCase[];
  human_boundary: string;
  mode: string;
  model: string;
};

type TrendDay = {
  day: string;
  under_meals: string[];
  meal_ok: boolean;
  sleep_duration: string;
  sleep_state: string[];
  unsettled_sleep: boolean;
  emotion: string[];
  distress: boolean;
  health: string[];
  health_abnormal: boolean;
  max_temp: number | null;
  stool_count: number | null;
  notes: string;
};

type RadarFlag = {
  kind: string;
  severity: "high" | "medium";
  label: string;
  streak_days: number;
  detail: string;
};

export type RadarAlert = {
  child_id: string;
  child_name: string;
  child_code: string;
  priority: "high" | "medium";
  flags: RadarFlag[];
  trend_days: TrendDay[];
  recent_moment: string;
  recent_care_count: number;
  pending_reaction_count: number;
  suggested_focus: string;
};

type SteadyChild = {
  child_id: string;
  child_name: string;
  child_code: string;
  days_logged: number;
  latest_day: string;
  latest_note: string;
  recent_moment: string;
  pending_reaction_count: number;
};

export type RadarResponse = {
  summary: {
    window_days: number;
    latest_day: string;
    total_children: number;
    today_logged: number;
    alert_children: number;
    high_priority_count: number;
    pending_reaction_count: number;
  };
  weekly_rhythm: {
    daily_log_ratio: string;
    week_care_count: number;
    felt_pins_count: number;
    month_handbook_ratio: string;
    month_period: string;
  };
  alerts: RadarAlert[];
  steady_children: SteadyChild[];
  human_boundary: string;
};

type PickupDraft = {
  child_name: string;
  spoken_script: string;
  wechat_draft: string;
  home_question: string;
  warm_tips: string[];
  human_boundary: string;
  mode: string;
  model: string;
};

const ALL_DOMAINS = ["全部", "社会情感", "认知", "生活", "语言", "动作"];

function seminarToMarkdown(pack: SeminarPack): string {
  const lines = [
    `# ${pack.title}`,
    `> 框架：${pack.framework}`,
    `> 五类初筛：${pack.domains.join(" / ")}`,
    ...(pack.schemas?.length
      ? [`> 疑似行为图式：${pack.schemas.map((s) => `${s.name}（${s.english}，${s.book_chapter}）`).join("；")}`]
      : []),
    ...(pack.book_figures?.length
      ? [`> 书中理论图示：${pack.book_figures.map((f) => `${f.code}《${f.title}》（${f.chapter}）`).join("；")}`]
      : []),
    "",
    "## STAR 典型事件骨架",
    `- **S（情境）**：${pack.star.s || ""}`,
    `- **T（非语言线索与意图）**：${pack.star.t || ""}`,
    `- **A（回应做法）**：${pack.star.a || ""}`,
    `- **R（幼儿反应与跟进）**：${pack.star.r || ""}`,
    "",
    "## 上城区五步闭环研讨流程",
    ...pack.five_steps.map(
      (s) => `- **${s.step} ${s.name}**\n  - 助手准备：${s.ai_support}\n  - 教师主导：${s.human_lead}`,
    ),
    "",
    "## 失败做法 vs 成功做法对照",
    ...pack.contrast_table.map(
      (c) =>
        `### ${c.case_code} · ${c.case_title}\n- ❌ 常见失败做法：${c.failed}\n- ✅ 回应性成功做法：${c.success}\n- 行为解码要点：${c.decode_note}`,
    ),
    "",
    "## 现场教研追问清单（由教师团队深度讨论）",
    ...pack.focus_questions.map((q, i) => `${i + 1}. ${q}`),
    "",
    "## 明日班级策略清单（草稿）",
    ...pack.strategy_checklist.map((s) => `- [ ] ${s}`),
    "",
    `> 人机边界提示：${pack.human_boundary}`,
  ];
  return lines.join("\n");
}

export function SeminarPackModal({
  pack,
  onClose,
  onStartRoundtable,
}: {
  pack: SeminarPack;
  onClose: () => void;
  onStartRoundtable?: (topic: string) => void;
}) {
  const [copied, setCopied] = useState(false);

  async function copyAll() {
    try {
      await navigator.clipboard.writeText(seminarToMarkdown(pack));
      setCopied(true);
      setTimeout(() => setCopied(false), 2400);
    } catch {
      setCopied(false);
    }
  }

  return (
    <div className="care-modal-backdrop" role="dialog" aria-modal="true" aria-label={pack.title}>
      <div className="care-modal-sheet">
        <header className="care-modal-header">
          <div>
            <span className="care-eyebrow">{pack.framework}</span>
            <h3>{pack.title}</h3>
            <div className="care-domain-row">
              {pack.domains.map((d) => (
                <span key={d} className="care-domain-pill">
                  {d}
                </span>
              ))}
              <span className="care-mode-pill">
                {pack.mode === "ai" ? "教研助手已整理" : "杭州教研模板已生成"}
              </span>
            </div>
          </div>
          <div className="button-row">
            <button type="button" className="button" onClick={() => void copyAll()}>
              {copied ? <Check size={15} /> : <ClipboardCopy size={15} />}
              {copied ? "已复制研讨提纲" : "复制完整提纲"}
            </button>
            {onStartRoundtable && (
              <button
                type="button"
                className="button primary"
                onClick={() => onStartRoundtable(pack.title)}
              >
                <Users size={15} /> 去实景教室预演
              </button>
            )}
            <button type="button" className="button" onClick={onClose} aria-label="关闭">
              <X size={16} />
            </button>
          </div>
        </header>

        <div className="care-boundary-callout">
          <HeartHandshake size={16} />
          <span>{pack.human_boundary}</span>
        </div>

        <div className="care-modal-body">
          <section className="care-seminar-block">
            <h4>典型事件证据框架</h4>
            <div className="care-star-grid">
              <div className="care-star-cell">
                <b>S · 情境与背景</b>
                <p>{pack.star.s}</p>
              </div>
              <div className="care-star-cell">
                <b>T · 行为线索与意图</b>
                <p>{pack.star.t}</p>
              </div>
              <div className="care-star-cell">
                <b>A · 回应动作</b>
                <p>{pack.star.a}</p>
              </div>
              <div className="care-star-cell">
                <b>R · 幼儿反馈与追踪</b>
                <p>{pack.star.r}</p>
              </div>
            </div>
            {(!!pack.schemas?.length || !!pack.book_figures?.length) && (
              <div className="care-seminar-anchors">
                {!!pack.schemas?.length && (
                  <div className="care-seminar-anchor-row">
                    <strong>识别的行为图式：</strong>
                    {pack.schemas.map((sc) => (
                      <span key={sc.id} className="care-schema-pill">
                        {sc.name}（{sc.english}） · {sc.book_chapter}
                      </span>
                    ))}
                  </div>
                )}
                {!!pack.book_figures?.length && (
                  <div className="care-seminar-anchor-row">
                    <strong>书中理论图示：</strong>
                    {pack.book_figures.map((fg) => (
                      <span key={fg.id} className="care-figure-pill">
                        {fg.code}《{fg.title}》 · {fg.chapter}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            )}
          </section>

          <section className="care-seminar-block">
            <h4>五步闭环研讨流程（助手做准备 · 教师主导追问）</h4>
            <ol className="care-five-steps">
              {pack.five_steps.map((st) => (
                <li key={st.step}>
                  <span className="care-step-num">{st.step}</span>
                  <div>
                    <strong>{st.name}</strong>
                    <p className="care-step-ai">
                      <em>智能体准备：</em>
                      {st.ai_support}
                    </p>
                    <p className="care-step-human">
                      <em>教师必须做：</em>
                      {st.human_lead}
                    </p>
                  </div>
                </li>
              ))}
            </ol>
          </section>

          <section className="care-seminar-block">
            <h4>西湖区式「失败做法 vs 成功做法」对照表</h4>
            <div className="care-contrast-list">
              {pack.contrast_table.map((row) => (
                <article key={row.case_code} className="care-contrast-card">
                  <header>
                    <span className="care-case-code">{row.case_code}</span>
                    <strong>{row.case_title}</strong>
                  </header>
                  <div className="care-contrast-cols">
                    <div className="care-col-fail">
                      <span>❌ 常见失败做法</span>
                      <p>{row.failed}</p>
                    </div>
                    <div className="care-col-success">
                      <span>✅ 回应性成功做法</span>
                      <p>{row.success}</p>
                    </div>
                  </div>
                  <p className="care-decode-line">
                    <b>行为解码要点：</b>
                    {row.decode_note}
                  </p>
                </article>
              ))}
            </div>
          </section>

          <div className="care-seminar-two-col">
            <section className="care-seminar-block">
              <h4>现场追问与分歧议题</h4>
              <ol className="care-bullets">
                {pack.focus_questions.map((q, idx) => (
                  <li key={idx}>{q}</li>
                ))}
              </ol>
            </section>
            <section className="care-seminar-block">
              <h4>明日策略清单（草稿）</h4>
              <ul className="care-checklist">
                {pack.strategy_checklist.map((item, idx) => (
                  <li key={idx}>
                    <CheckCircle2 size={15} />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </section>
          </div>
        </div>
      </div>
    </div>
  );
}

export function CareAnomalyRadarPanel({
  classId,
  radar,
  loading,
  canEdit,
  onRefresh,
  onJumpDaily,
  onJumpGrowth,
  onJump3D,
  onStartCareForChild,
}: {
  classId: string;
  radar: RadarResponse | null;
  loading: boolean;
  canEdit: boolean;
  onRefresh: () => void;
  onJumpDaily?: () => void;
  onJumpGrowth?: () => void;
  onJump3D?: () => void;
  onStartCareForChild: (childId: string, scene: string, seedText: string) => void;
}) {
  const [activeChild, setActiveChild] = useState<string>("");
  const [teacherTouch, setTeacherTouch] = useState("");
  const [drafts, setDrafts] = useState<Record<string, PickupDraft>>({});
  const [editedText, setEditedText] = useState<Record<string, string>>({});
  const [draftBusy, setDraftBusy] = useState("");
  const [copiedId, setCopiedId] = useState("");
  const [err, setErr] = useState("");

  async function generateDraft(childId: string) {
    setDraftBusy(childId);
    setErr("");
    try {
      const res = await post<PickupDraft>("/care/pickup-draft", {
        class_id: classId,
        child_id: childId,
        day: radar?.summary.latest_day,
        teacher_touch: teacherTouch.trim(),
      });
      setDrafts((prev) => ({ ...prev, [childId]: res }));
      setEditedText((prev) => ({ ...prev, [childId]: res.wechat_draft }));
      setActiveChild(childId);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setDraftBusy("");
    }
  }

  async function copyDraft(childId: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(childId);
      setTimeout(() => setCopiedId(""), 2200);
    } catch {
      setCopiedId("");
    }
  }

  if (loading && !radar) {
    return (
      <section className="care-card care-empty-state">
        <Loader2 className="spin" size={20} />
        <p>正在扫描近 7 日一日照护日志，识别连续进食、午睡与情绪趋势…</p>
      </section>
    );
  }

  if (!radar) {
    return (
      <section className="care-card care-empty-state">
        <p>暂时未能读取近 7 日照护雷达。</p>
        <button type="button" className="button" onClick={onRefresh}>
          重新扫描
        </button>
      </section>
    );
  }

  return (
    <div className="care-radar-wrap">
      {/* 上城区三层节律数据条 */}
      <section className="care-rhythm-bar" aria-label="上城区一日一志一周一板一月一精彩">
        <div className="care-rhythm-item" onClick={onJumpDaily} role={onJumpDaily ? "button" : undefined} tabIndex={onJumpDaily ? 0 : undefined}>
          <span className="care-rhythm-kicker">一日一志 · 今日班况</span>
          <strong>{radar.weekly_rhythm.daily_log_ratio} 位已记录</strong>
          <small>扫描近 {radar.summary.window_days} 天至 {radar.summary.latest_day}</small>
        </div>
        <div className="care-rhythm-item" onClick={onJump3D} role={onJump3D ? "button" : undefined} tabIndex={onJump3D ? 0 : undefined}>
          <span className="care-rhythm-kicker">一周一板 · 照护与上墙</span>
          <strong>
            {radar.weekly_rhythm.week_care_count} 条照护 · {radar.weekly_rhythm.felt_pins_count} 张上墙
          </strong>
          <small>点击回到教室毛毡墙</small>
        </div>
        <div className="care-rhythm-item" onClick={onJumpGrowth} role={onJumpGrowth ? "button" : undefined} tabIndex={onJumpGrowth ? 0 : undefined}>
          <span className="care-rhythm-kicker">一月一精彩 · 成长手册</span>
          <strong>{radar.weekly_rhythm.month_handbook_ratio} 位已定稿</strong>
          <small>{radar.weekly_rhythm.month_period} 全班成长数据已打通</small>
        </div>
        <div className="care-rhythm-action">
          <button type="button" className="button" onClick={onRefresh} disabled={loading}>
            {loading ? <Loader2 className="spin" size={14} /> : <Compass size={14} />}
            重新扫描趋势
          </button>
        </div>
      </section>

      <div className="care-boundary-callout">
        <MessageSquareHeart size={16} />
        <span>{radar.human_boundary}</span>
      </div>

      {err && (
        <p className="care-feedback care-error" role="alert">
          {err}
        </p>
      )}

      {/* 异常提醒主列表 */}
      <section className="care-card">
        <header className="care-section-head">
          <div>
            <h2>
              <AlertTriangle size={18} />
              近 {radar.summary.window_days} 天连续异常雷达
              <span className="care-count-badge">
                {radar.alerts.length} 位建议主动沟通
              </span>
            </h2>
            <small>
              自动对比每位幼儿近一周的进餐、午睡、情绪与晨午检日志，标出连续变化并生成去模板化的离园沟通草稿。
            </small>
          </div>
        </header>

        {!radar.alerts.length ? (
          <p className="care-all-clear">
            近 {radar.summary.window_days} 天全班幼儿进食、午睡与情绪节律平稳，暂未检出连续异常。
          </p>
        ) : (
          <div className="care-alert-grid">
            {radar.alerts.map((item) => {
              const draft = drafts[item.child_id];
              const isOpen = activeChild === item.child_id;
              const primaryKind = item.flags[0]?.kind;
              const mappedScene =
                primaryKind === "meal_drop"
                  ? "进餐"
                  : primaryKind === "nap_change"
                    ? "午睡与起床"
                    : primaryKind === "emotion_shift"
                      ? "情绪与安抚"
                      : "其他";
              return (
                <article
                  key={item.child_id}
                  className={`care-alert-card priority-${item.priority}`}
                >
                  <div className="care-alert-top">
                    <div className="care-alert-identity">
                      <strong>{item.child_name}</strong>
                      <span className={`care-priority-pill ${item.priority}`}>
                        {item.priority === "high" ? "连续多日关注" : "今日主动沟通"}
                      </span>
                      {item.pending_reaction_count > 0 && (
                        <span className="care-mini-tag">
                          {item.pending_reaction_count} 条待补回应
                        </span>
                      )}
                    </div>
                    <div className="button-row">
                      <button
                        type="button"
                        className="button"
                        onClick={() =>
                          onStartCareForChild(
                            item.child_id,
                            mappedScene,
                            `${item.flags.map((f) => f.label).join("，")}。${item.flags[0]?.detail || ""}`,
                          )
                        }
                      >
                        转入照护循证
                      </button>
                      {canEdit && (
                        <button
                          type="button"
                          className="button primary"
                          disabled={draftBusy === item.child_id}
                          onClick={() => {
                            if (draft) {
                              setActiveChild(isOpen ? "" : item.child_id);
                            } else {
                              void generateDraft(item.child_id);
                            }
                          }}
                        >
                          {draftBusy === item.child_id ? (
                            <Loader2 className="spin" size={14} />
                          ) : (
                            <Sparkles size={14} />
                          )}
                          {draft ? (isOpen ? "收起离园草稿" : "查看离园草稿") : "生成离园反馈草稿"}
                        </button>
                      )}
                    </div>
                  </div>

                  <ul className="care-flag-list">
                    {item.flags.map((fl, idx) => (
                      <li key={idx} className={`flag-${fl.severity}`}>
                        <b>{fl.label}</b>
                        <span>{fl.detail}</span>
                      </li>
                    ))}
                  </ul>

                  {/* 近 5 日趋势微条 */}
                  {!!item.trend_days.length && (
                    <div className="care-trend-strip" aria-label="近五日照护趋势">
                      {item.trend_days.map((d) => (
                        <div key={d.day} className="care-trend-day">
                          <time>{d.day.slice(5)}</time>
                          <span className={d.meal_ok ? "ok" : "warn"}>
                            餐:{d.meal_ok ? "达标" : "偏少"}
                          </span>
                          <span className={d.unsettled_sleep || d.sleep_duration === "未午睡" || d.sleep_duration === "0.5至1小时" ? "warn" : "ok"}>
                            睡:{d.sleep_duration.replace("至", "-").replace("小时", "h") || "常规"}
                          </span>
                          <span className={d.distress ? "warn" : "ok"}>
                            情:{d.emotion[0] || "平稳"}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}

                  {item.recent_moment && (
                    <p className="care-moment-quote">
                      <b>真实闪光锚点（防模板化）：</b>
                      {item.recent_moment}
                    </p>
                  )}

                  {isOpen && draft && (
                    <div className="care-pickup-box">
                      <div className="care-pickup-touch">
                        <label>
                          加入今天你的真实陪伴细节（选填，让家长感受到温度）
                          <div className="care-touch-row">
                            <input
                              type="text"
                              value={teacherTouch}
                              onChange={(e) => setTeacherTouch(e.target.value)}
                              placeholder="例如：午睡前我蹲下来抱了他两分钟，他主动把小熊递给我"
                            />
                            <button
                              type="button"
                              className="button"
                              disabled={draftBusy === item.child_id}
                              onClick={() => void generateDraft(item.child_id)}
                            >
                              融入重写
                            </button>
                          </div>
                        </label>
                      </div>

                      <div className="care-pickup-cols">
                        <div className="care-pickup-col">
                          <header>
                            <strong>门口当面轻声说（口头提词）</strong>
                            <button
                              type="button"
                              className="text-button"
                              onClick={() => void copyDraft(item.child_id + "-s", draft.spoken_script)}
                            >
                              {copiedId === item.child_id + "-s" ? "已复制" : "复制"}
                            </button>
                          </header>
                          <p>{draft.spoken_script}</p>
                        </div>

                        <div className="care-pickup-col">
                          <header>
                            <strong>微信一对一反馈草稿（请教师润色后发送）</strong>
                            <button
                              type="button"
                              className="text-button"
                              onClick={() =>
                                void copyDraft(
                                  item.child_id + "-w",
                                  editedText[item.child_id] ?? draft.wechat_draft,
                                )
                              }
                            >
                              {copiedId === item.child_id + "-w" ? "已复制" : "复制"}
                            </button>
                          </header>
                          <textarea
                            rows={5}
                            value={editedText[item.child_id] ?? draft.wechat_draft}
                            onChange={(e) =>
                              setEditedText((prev) => ({
                                ...prev,
                                [item.child_id]: e.target.value,
                              }))
                            }
                          />
                        </div>
                      </div>

                      <p className="care-home-q">
                        <b>家园平等共探一问：</b>
                        {draft.home_question}
                      </p>
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* 平稳幼儿快速温暖反馈 */}
      {!!radar.steady_children.length && (
        <details className="care-card care-steady-drawer">
          <summary>
            <strong>其余 {radar.steady_children.length} 位近期节律平稳幼儿</strong>
            <small>也可随时基于孩子真实瞬间生成非模板离园分享草稿</small>
          </summary>
          <div className="care-steady-grid">
            {radar.steady_children.map((ch) => {
              const draft = drafts[ch.child_id];
              return (
                <div key={ch.child_id} className="care-steady-chip">
                  <div>
                    <strong>{ch.child_name}</strong>
                    <small>{ch.recent_moment ? ch.recent_moment.slice(0, 36) + "…" : ch.latest_note || "近期节律平稳"}</small>
                  </div>
                  {canEdit && (
                    <button
                      type="button"
                      className="button"
                      disabled={draftBusy === ch.child_id}
                      onClick={() => void generateDraft(ch.child_id)}
                    >
                      {draftBusy === ch.child_id ? <Loader2 className="spin" size={13} /> : "生成温暖分享"}
                    </button>
                  )}
                  {draft && activeChild === ch.child_id && (
                    <div className="care-steady-draft">
                      <p>{draft.wechat_draft}</p>
                      <button
                        type="button"
                        className="text-button"
                        onClick={() => void copyDraft(ch.child_id, draft.wechat_draft)}
                      >
                        {copiedId === ch.child_id ? "已复制 ✓" : "复制草稿"}
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </details>
      )}
    </div>
  );
}

export function CaseLibraryPanel({
  classId,
  scenes,
  onUseCaseAsQuestion,
  onGenerateSeminarForCase,
  seminarBusy,
}: {
  classId: string;
  scenes: readonly string[];
  onUseCaseAsQuestion: (c: CareCase) => void;
  onGenerateSeminarForCase: (c: CareCase) => void;
  seminarBusy: boolean;
}) {
  const [cases, setCases] = useState<CareCase[]>([]);
  const [scene, setScene] = useState("全部");
  const [domain, setDomain] = useState("全部");
  const [q, setQ] = useState("");
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    const params = new URLSearchParams({ class_id: classId });
    if (scene !== "全部") params.set("scene", scene);
    if (domain !== "全部") params.set("domain", domain);
    if (q.trim()) params.set("q", q.trim());
    api<{ cases: CareCase[] }>("/care/cases?" + params.toString(), { signal: controller.signal })
      .then((res) => {
        if (!controller.signal.aborted) {
          setCases(res.cases);
          setErr("");
        }
      })
      .catch((e) => {
        if (!controller.signal.aborted) setErr((e as Error).message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [classId, scene, domain, q]);

  return (
    <section className="care-card care-case-library">
      <header className="care-section-head">
        <div>
          <h2>
            <BookOpenCheck size={19} />
            杭州托育经典案例库（失败 vs 成功对照）
          </h2>
          <small>
            融汇西湖区《托育照护胜任力提升操作指引》、钱塘/临平行为解码与上城区五步闭环教研，支持一键生成教研研讨包。
          </small>
        </div>
      </header>

      <div className="care-library-filters">
        <label className="care-search-box">
          <Search size={15} />
          <input
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="搜索行为信号：如 卷窗帘、推碗、踢腿、抢玩具、哭声…"
          />
        </label>
        <select value={scene} onChange={(e) => setScene(e.target.value)} aria-label="按照护情境筛选">
          <option value="全部">全部情境</option>
          {scenes.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
        <div className="care-domain-filter" role="group" aria-label="按五类初筛筛选">
          {ALL_DOMAINS.map((d) => (
            <button
              key={d}
              type="button"
              className={domain === d ? "active" : ""}
              onClick={() => setDomain(d)}
            >
              {d}
            </button>
          ))}
        </div>
      </div>

      {err && <p className="care-feedback care-error">{err}</p>}
      {loading && <p className="muted">正在检索杭州托育经典案例库…</p>}
      {!loading && !cases.length && <p className="muted">没有匹配的案例，换个行为关键词试试。</p>}

      <div className="care-case-grid">
        {cases.map((c) => (
          <article key={c.id} className="care-contrast-card">
            <header>
              <div className="care-case-badges">
                <span className="care-case-code">{c.code}</span>
                <span className="care-region-tag">{c.region_tag}</span>
                <span className="care-mini-tag">{c.scene}</span>
                {c.domains.map((d) => (
                  <span key={d} className="care-domain-pill">
                    {d}
                  </span>
                ))}
              </div>
              <h3>{c.title}</h3>
            </header>
            <p className="care-cue-line">
              <b>典型非语言线索：</b>
              {c.behavior_cue}
            </p>
            <div className="care-contrast-cols">
              <div className="care-col-fail">
                <span>❌ 常见失败做法</span>
                <p>{c.failed_practice}</p>
              </div>
              <div className="care-col-success">
                <span>✅ 回应性成功做法</span>
                <p>{c.success_practice}</p>
              </div>
            </div>
            <p className="care-decode-line">
              <b>行为解码：</b>
              {c.decode_note}
            </p>
            <p className="care-phrase-line">
              <b>参考话术：</b>“{c.key_phrase}”
            </p>
            <div className="button-row">
              <button type="button" className="button" onClick={() => onUseCaseAsQuestion(c)}>
                套用到照护提问
              </button>
              <button
                type="button"
                className="button primary"
                disabled={seminarBusy}
                onClick={() => onGenerateSeminarForCase(c)}
              >
                {seminarBusy ? <Loader2 className="spin" size={14} /> : <Users size={14} />}
                生成五步闭环教研包
              </button>
            </div>
          </article>
        ))}
      </div>
    </section>
  );
}
