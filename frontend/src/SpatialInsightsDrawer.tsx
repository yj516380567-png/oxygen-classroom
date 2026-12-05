import { useMemo, useState } from "react";
import {
  ArrowDownRight,
  ArrowUpRight,
  Flame,
  MessageSquarePlus,
  Network,
  Sparkles,
  Users,
  X,
} from "lucide-react";
import {
  DEFAULT_ZONES,
  PARTEN_META,
  ZONE_LABEL_MAP,
  type ClassroomZoneId,
  type PartenStage,
  type PeerEdge,
  type PeerNode,
  type SpatialAnalytics,
  type ZoneDiagnostic,
} from "./spatialIntelligence";

type Props = {
  open: boolean;
  initialTab: "heatmap" | "social";
  analytics: SpatialAnalytics;
  onClose: () => void;
  onObservation: (id: string) => void;
  onChildArchive: (childId: string) => void;
  onAskAgent: (skillId: "curator" | "interpreter" | "observer" | "care_aide", prompt: string) => void;
};

const ZONE_COLOR_MAP: Record<ClassroomZoneId, string> = Object.fromEntries(
  DEFAULT_ZONES.map((z) => [z.id, z.color]),
) as Record<ClassroomZoneId, string>;

export function SpatialInsightsDrawer({
  open,
  initialTab,
  analytics,
  onClose,
  onObservation,
  onChildArchive,
  onAskAgent,
}: Props) {
  const [tab, setTab] = useState<"heatmap" | "social">(initialTab);
  const [selectedZoneId, setSelectedZoneId] = useState<ClassroomZoneId | null>(null);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);

  // Sync active tab when opened via lens switcher
  useMemo(() => {
    setTab(initialTab);
  }, [initialTab]);

  const diagList = analytics.zoneDiagnostics;
  const activeZone: ZoneDiagnostic | null =
    diagList.find((z) => z.id === selectedZoneId) || diagList[0] || null;

  const { sociogram } = analytics;
  const svgLayout = useMemo(() => {
    const cx = 210;
    const cy = 152;
    const nodes = sociogram.nodes;
    const count = Math.max(1, nodes.length);
    const pos = new Map<string, { x: number; y: number; r: number }>();
    nodes.forEach((n, idx) => {
      const angle = -Math.PI / 2 + (idx * Math.PI * 2) / count;
      const ringR = count > 10 ? (idx % 2 === 0 ? 116 : 86) : 104;
      const x = cx + Math.cos(angle) * ringR;
      const y = cy + Math.sin(angle) * ringR;
      const r = 13 + Math.min(9, n.degree * 2.5 + Math.min(3, n.obsCount));
      pos.set(n.childId, { x, y, r });
    });
    return { cx, cy, pos };
  }, [sociogram.nodes]);

  const activeNode: PeerNode | null =
    sociogram.nodes.find((n) => n.childId === selectedNodeId) || null;
  const activeEdge: PeerEdge | null =
    sociogram.edges.find((e) => e.id === selectedEdgeId) || null;

  if (!open) return null;

  const hotZones = diagList.filter((z) => z.status === "hot");
  const coldZones = diagList.filter((z) => z.status === "cold");
  const avgDepth = diagList.filter((z) => z.count > 0).length
    ? Math.round(
        diagList.filter((z) => z.count > 0).reduce((s, z) => s + z.engagementDepth, 0) /
          diagList.filter((z) => z.count > 0).length,
      )
    : 0;

  return (
    <aside
      role="dialog"
      aria-label="空间教育深度诊断抽屉"
      style={{
        position: "fixed",
        top: "var(--office-drawer-top, 68px)",
        right: 16,
        bottom: 18,
        width: "min(560px, calc(100vw - 32px))",
        zIndex: 48,
        display: "flex",
        flexDirection: "column",
        borderRadius: 20,
        background: "rgba(252, 250, 245, 0.96)",
        backdropFilter: "blur(22px)",
        boxShadow: "0 20px 60px rgba(32, 44, 36, 0.18), 0 0 0 1px rgba(176, 158, 130, 0.28)",
        overflow: "hidden",
        color: "#1e3228",
      }}
    >
      {/* Header */}
      <div
        style={{
          padding: "14px 18px",
          borderBottom: "1px solid rgba(176, 158, 130, 0.22)",
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          background: "linear-gradient(180deg, rgba(247,243,234,0.95), rgba(252,250,245,0.9))",
        }}
      >
        <div>
          <div style={{ fontSize: 15, fontWeight: 700, color: "#1d382b", display: "flex", alignItems: "center", gap: 6 }}>
            <Sparkles size={16} color="#2f6b4f" />
            学前教育循证空间诊断
          </div>
          <div style={{ fontSize: 12, color: "#5e7265", marginTop: 2 }}>
            基于 {analytics.filteredObservations.length} 条已确认观察 · 覆盖 {analytics.eligibleChildren.length} 位幼儿
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          style={{
            border: "none",
            background: "rgba(44, 72, 56, 0.08)",
            borderRadius: 10,
            width: 32,
            height: 32,
            display: "grid",
            placeItems: "center",
            cursor: "pointer",
            color: "#2c4838",
          }}
          aria-label="关闭诊断面板"
        >
          <X size={16} />
        </button>
      </div>

      {/* Tab Switcher */}
      <div
        style={{
          display: "flex",
          gap: 8,
          padding: "10px 16px",
          borderBottom: "1px solid rgba(176, 158, 130, 0.18)",
          background: "rgba(246, 242, 234, 0.55)",
        }}
      >
        <button
          type="button"
          onClick={() => setTab("heatmap")}
          style={{
            flex: 1,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            gap: 6,
            padding: "8px 12px",
            borderRadius: 12,
            border: tab === "heatmap" ? "1px solid #2f6b4f" : "1px solid rgba(170,156,134,0.28)",
            background: tab === "heatmap" ? "#2f6b4f" : "#fffdf8",
            color: tab === "heatmap" ? "#fff" : "#2f4739",
            fontWeight: 650,
            fontSize: 13,
            cursor: "pointer",
          }}
        >
          <Flame size={15} />
          七大区角深度投入热力
        </button>
        <button
          type="button"
          onClick={() => setTab("social")}
          style={{
            flex: 1,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            gap: 6,
            padding: "8px 12px",
            borderRadius: 12,
            border: tab === "social" ? "1px solid #2f6b4f" : "1px solid rgba(170,156,134,0.28)",
            background: tab === "social" ? "#2f6b4f" : "#fffdf8",
            color: tab === "social" ? "#fff" : "#2f4739",
            fontWeight: 650,
            fontSize: 13,
            cursor: "pointer",
          }}
        >
          <Network size={15} />
          班本同伴共学图谱 (Sociogram)
        </button>
      </div>

      {/* Body */}
      <div style={{ flex: 1, overflowY: "auto", padding: "14px 16px 20px" }}>
        {tab === "heatmap" ? (
          <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
            {/* Top KPI Summary */}
            <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 10 }}>
              <div style={{ background: "#f3f8f2", border: "1px solid #d5e4d4", borderRadius: 14, padding: "10px 12px" }}>
                <div style={{ fontSize: 11, color: "#556e5f" }}>高频活跃区角</div>
                <div style={{ fontSize: 17, fontWeight: 750, color: "#23533a", marginTop: 2 }}>
                  {hotZones.length ? hotZones.map((z) => z.label.replace("区", "")).join("·") : "分布均衡"}
                </div>
              </div>
              <div style={{ background: "#fdf6ec", border: "1px solid #ecd9bc", borderRadius: 14, padding: "10px 12px" }}>
                <div style={{ fontSize: 11, color: "#7b623d" }}>冷清待激活区角</div>
                <div style={{ fontSize: 17, fontWeight: 750, color: "#9c5c22", marginTop: 2 }}>
                  {coldZones.length} 个{coldZones.length > 0 ? ` (${coldZones[0].label.replace("区", "")}等)` : ""}
                </div>
              </div>
              <div style={{ background: "#f5f4f8", border: "1px solid #dedbe6", borderRadius: 14, padding: "10px 12px" }}>
                <div style={{ fontSize: 11, color: "#5d5a6e" }}>平均探究投入深度</div>
                <div style={{ fontSize: 17, fontWeight: 750, color: "#3d3a54", marginTop: 2 }}>
                  {avgDepth > 0 ? `${avgDepth} / 100` : "待积累"}
                </div>
              </div>
            </div>

            {/* 7 Zone Cards Grid */}
            <div style={{ display: "grid", gridTemplateColumns: "repeat(2, 1fr)", gap: 9 }}>
              {diagList.map((z) => {
                const isSel = activeZone?.id === z.id;
                return (
                  <button
                    key={z.id}
                    type="button"
                    onClick={() => setSelectedZoneId(z.id)}
                    style={{
                      textAlign: "left",
                      padding: "11px 12px",
                      borderRadius: 14,
                      border: isSel ? `2px solid ${z.color}` : "1px solid rgba(176,158,130,0.28)",
                      background: isSel ? "#ffffff" : "rgba(255,253,248,0.8)",
                      cursor: "pointer",
                      boxShadow: isSel ? "0 6px 18px rgba(38,60,46,0.09)" : "none",
                    }}
                  >
                    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
                      <span style={{ display: "flex", alignItems: "center", gap: 6, fontWeight: 700, fontSize: 13.5, color: "#1d3529" }}>
                        <span style={{ width: 9, height: 9, borderRadius: 99, background: z.color }} />
                        {z.label}
                      </span>
                      <span
                        style={{
                          fontSize: 11,
                          fontWeight: 650,
                          padding: "2px 7px",
                          borderRadius: 99,
                          background:
                            z.status === "hot"
                              ? "#fdecd7"
                              : z.status === "cold"
                                ? "#edf1f4"
                                : "#e7f3ea",
                          color:
                            z.status === "hot"
                              ? "#9c5419"
                              : z.status === "cold"
                                ? "#5a6b78"
                                : "#245c3e",
                        }}
                      >
                        {z.engagementLabel}
                      </span>
                    </div>

                    <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", marginTop: 8 }}>
                      <span style={{ fontSize: 19, fontWeight: 800, color: "#213c2e" }}>
                        {z.count} <span style={{ fontSize: 11, fontWeight: 500, color: "#65796c" }}>条记录</span>
                      </span>
                      {z.momDeltaPct !== null && (
                        <span
                          style={{
                            fontSize: 11,
                            fontWeight: 650,
                            display: "inline-flex",
                            alignItems: "center",
                            color: z.momDeltaPct >= 0 ? "#2c734e" : "#a95232",
                          }}
                        >
                          {z.momDeltaPct >= 0 ? <ArrowUpRight size={13} /> : <ArrowDownRight size={13} />}
                          环比 {z.momDeltaPct >= 0 ? `+${z.momDeltaPct}%` : `${z.momDeltaPct}%`}
                        </span>
                      )}
                    </div>

                    {/* Coverage bar */}
                    <div style={{ marginTop: 7 }}>
                      <div style={{ display: "flex", justifyContent: "space-between", fontSize: 11, color: "#64786b", marginBottom: 3 }}>
                        <span>覆盖 {z.uniqueChildren}/{z.totalEligible} 人</span>
                        <span>深度 {z.engagementDepth}</span>
                      </div>
                      <div style={{ height: 5, borderRadius: 99, background: "#e8e3d8", overflow: "hidden" }}>
                        <div
                          style={{
                            width: `${Math.min(100, Math.max(z.count > 0 ? 12 : 0, z.coveragePct))}%`,
                            height: "100%",
                            borderRadius: 99,
                            background: z.color,
                          }}
                        />
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Active Zone Prescription Detail Panel */}
            {activeZone && (
              <div
                style={{
                  background: "#ffffff",
                  border: "1px solid rgba(176,158,130,0.32)",
                  borderRadius: 16,
                  padding: "14px 15px",
                  boxShadow: "0 8px 24px rgba(34,54,42,0.06)",
                }}
              >
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                  <div style={{ fontWeight: 750, fontSize: 14.5, color: "#1d382a" }}>
                    「{activeZone.label}」环创诊断与材料投放处方
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      onAskAgent(
                        "curator",
                        `请针对我班「${activeZone.label}」（近阶段 ${activeZone.count} 条记录、覆盖 ${activeZone.uniqueChildren}/${activeZone.totalEligible} 人、投入深度 ${activeZone.engagementDepth}/100、状态：${activeZone.engagementLabel}）生成一份基于《3-6岁指南》的下周环创材料微调与观察焦点教研方案。`,
                      )
                    }
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 5,
                      padding: "6px 11px",
                      borderRadius: 99,
                      border: "none",
                      background: "#2f6b4f",
                      color: "#fff",
                      fontSize: 12,
                      fontWeight: 650,
                      cursor: "pointer",
                    }}
                  >
                    <MessageSquarePlus size={13} />
                    发起环创教研
                  </button>
                </div>

                {activeZone.topClues.length > 0 && (
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 10 }}>
                    {activeZone.topClues.map((clue) => (
                      <span
                        key={clue}
                        style={{
                          fontSize: 11.5,
                          padding: "3px 9px",
                          borderRadius: 99,
                          background: "#eef5ef",
                          color: "#27573d",
                          fontWeight: 600,
                        }}
                      >
                        高频线索 · {clue}
                      </span>
                    ))}
                  </div>
                )}

                <div style={{ marginTop: 11, display: "flex", flexDirection: "column", gap: 7 }}>
                  {activeZone.prescriptions.map((tip, i) => (
                    <div
                      key={i}
                      style={{
                        fontSize: 12.5,
                        lineHeight: 1.55,
                        padding: "8px 11px",
                        borderRadius: 11,
                        background: "#faf7f0",
                        borderLeft: `3px solid ${activeZone.color}`,
                        color: "#33473b",
                      }}
                    >
                      <strong>建议 {i + 1}：</strong>
                      {tip}
                    </div>
                  ))}
                </div>

                {activeZone.sampleQuotes.length > 0 && (
                  <div style={{ marginTop: 12 }}>
                    <div style={{ fontSize: 12, fontWeight: 650, color: "#586e60", marginBottom: 6 }}>
                      真实观察证据摘录（点击查看全文）
                    </div>
                    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                      {activeZone.sampleQuotes.map((sq) => (
                        <button
                          key={sq.obsId}
                          type="button"
                          onClick={() => onObservation(sq.obsId)}
                          style={{
                            textAlign: "left",
                            padding: "8px 10px",
                            borderRadius: 10,
                            border: "1px solid #e4dfd2",
                            background: "#fffdf9",
                            cursor: "pointer",
                          }}
                        >
                          <div style={{ fontSize: 12, fontWeight: 700, color: "#224634" }}>
                            {sq.childName} · 《{sq.title}》 <span style={{ fontWeight: 400, color: "#76877c" }}>{sq.day}</span>
                          </div>
                          <div style={{ fontSize: 12, color: "#4e6156", marginTop: 2 }}>“{sq.quote}”</div>
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        ) : (
          /* TAB 2: Interactive Child-to-Child Peer Sociogram + Parten Stages */
          <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
            {/* Parten 4-Stage Social Play Distribution */}
            <div
              style={{
                background: "#fff",
                border: "1px solid rgba(176,158,130,0.28)",
                borderRadius: 16,
                padding: "12px 14px",
              }}
            >
              <div style={{ fontSize: 13, fontWeight: 700, color: "#213c2e", marginBottom: 8 }}>
                帕顿（Parten）幼儿社会性游戏发展层级分布（纯发展视角，不贴标签）
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 8 }}>
                {(["solo", "parallel", "associative", "cooperative"] as PartenStage[]).map((st) => (
                  <div
                    key={st}
                    style={{
                      padding: "8px 9px",
                      borderRadius: 11,
                      background: "#faf7f1",
                      borderTop: `3px solid ${PARTEN_META[st].color}`,
                    }}
                  >
                    <div style={{ fontSize: 11, fontWeight: 650, color: "#4e6256" }}>{PARTEN_META[st].label}</div>
                    <div style={{ fontSize: 18, fontWeight: 800, color: "#1d382a", marginTop: 2 }}>
                      {sociogram.stageCounts[st]} <span style={{ fontSize: 11, fontWeight: 500 }}>人</span>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Interactive SVG Sociogram */}
            <div
              style={{
                background: "#fffdf9",
                border: "1px solid rgba(176,158,130,0.3)",
                borderRadius: 16,
                padding: "10px 12px",
              }}
            >
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 4 }}>
                <span style={{ fontSize: 12.5, fontWeight: 700, color: "#213c2e" }}>
                  班本同伴共学关系图谱（点击任意幼儿圆点或连线查看真实证据）
                </span>
                <span style={{ fontSize: 11, color: "#687a6e" }}>
                  {sociogram.edges.length} 条实证互动
                </span>
              </div>
              <svg viewBox="0 0 420 304" style={{ width: "100%", height: "auto", display: "block" }}>
                {/* Subtle orbital ring */}
                <circle cx={svgLayout.cx} cy={svgLayout.cy} r={108} fill="none" stroke="rgba(168,154,130,0.22)" strokeDasharray="4 4" />
                {/* Evidence-backed peer edges */}
                {sociogram.edges.map((edge) => {
                  const p1 = svgLayout.pos.get(edge.sourceId);
                  const p2 = svgLayout.pos.get(edge.targetId);
                  if (!p1 || !p2) return null;
                  const isSel = selectedEdgeId === edge.id;
                  const isConnected = selectedNodeId === edge.sourceId || selectedNodeId === edge.targetId;
                  const mx = (p1.x + p2.x) / 2 + (svgLayout.cx - (p1.x + p2.x) / 2) * 0.24;
                  const my = (p1.y + p2.y) / 2 + (svgLayout.cy - (p1.y + p2.y) / 2) * 0.24;
                  return (
                    <path
                      key={edge.id}
                      d={`M ${p1.x} ${p1.y} Q ${mx} ${my} ${p2.x} ${p2.y}`}
                      fill="none"
                      stroke={isSel ? "#c96f2d" : isConnected ? "#2f7854" : "#b89b6e"}
                      strokeWidth={Math.min(6, 1.8 + edge.weight * 1.1)}
                      strokeOpacity={isSel || isConnected ? 0.92 : 0.52}
                      style={{ cursor: "pointer" }}
                      onClick={() => {
                        setSelectedEdgeId(edge.id);
                        setSelectedNodeId(null);
                      }}
                    />
                  );
                })}
                {/* Child nodes */}
                {sociogram.nodes.map((node) => {
                  const pt = svgLayout.pos.get(node.childId);
                  if (!pt) return null;
                  const isSel = selectedNodeId === node.childId;
                  const fill = ZONE_COLOR_MAP[node.primaryZone] || "#8ea896";
                  return (
                    <g
                      key={node.childId}
                      style={{ cursor: "pointer" }}
                      onClick={() => {
                        setSelectedNodeId(node.childId);
                        setSelectedEdgeId(null);
                      }}
                    >
                      {isSel && (
                        <circle cx={pt.x} cy={pt.y} r={pt.r + 5} fill="none" stroke="#2f6b4f" strokeWidth={2.5} />
                      )}
                      <circle cx={pt.x} cy={pt.y} r={pt.r} fill={fill} stroke="#fffdf8" strokeWidth={2.2} />
                      <text
                        x={pt.x}
                        y={pt.y + 3.5}
                        textAnchor="middle"
                        fontSize="10.5"
                        fontWeight="700"
                        fill="#ffffff"
                      >
                        {node.name.slice(-2)}
                      </text>
                    </g>
                  );
                })}
              </svg>
            </div>

            {/* Drill-down Card for selected Edge OR Node */}
            {activeEdge && (
              <div style={{ background: "#fff", border: "1.5px solid #d49b57", borderRadius: 14, padding: "12px 14px" }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <div style={{ fontWeight: 750, fontSize: 13.5, color: "#1f3a2c" }}>
                    共学搭档：{activeEdge.sourceName} ↔ {activeEdge.targetName}
                    <span style={{ marginLeft: 8, fontSize: 11.5, color: "#8a5a24", fontWeight: 600 }}>
                      {PARTEN_META[activeEdge.partenStage].label} · 实证 {activeEdge.weight} 次
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      onAskAgent(
                        "curator",
                        `请结合 ${activeEdge.sourceName} 与 ${activeEdge.targetName} 在「${activeEdge.zones.map((z) => ZONE_LABEL_MAP[z]).join("、")}」的共玩记录，为这对搭档设计 2 条延伸合作挑战支架。`,
                      )
                    }
                    style={{
                      border: "none",
                      background: "#2f6b4f",
                      color: "#fff",
                      borderRadius: 99,
                      padding: "4px 10px",
                      fontSize: 11.5,
                      cursor: "pointer",
                    }}
                  >
                    出延伸支架
                  </button>
                </div>
                <div style={{ marginTop: 8, display: "flex", flexDirection: "column", gap: 6 }}>
                  {activeEdge.evidence.map((ev) => (
                    <button
                      key={ev.obsId}
                      type="button"
                      onClick={() => onObservation(ev.obsId)}
                      style={{
                        textAlign: "left",
                        padding: "7px 10px",
                        borderRadius: 9,
                        border: "1px solid #e6dfd2",
                        background: "#faf7f0",
                        cursor: "pointer",
                      }}
                    >
                      <div style={{ fontSize: 12, fontWeight: 700, color: "#244736" }}>
                        [{ZONE_LABEL_MAP[ev.zone]}] 《{ev.title}》 · {ev.day}
                      </div>
                      <div style={{ fontSize: 11.5, color: "#52655a", marginTop: 2 }}>“{ev.quote}”</div>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {activeNode && (
              <div style={{ background: "#fff", border: "1.5px solid #2f6b4f", borderRadius: 14, padding: "12px 14px" }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <div>
                    <span style={{ fontWeight: 750, fontSize: 14, color: "#1d382a" }}>{activeNode.name}</span>
                    <span style={{ marginLeft: 8, fontSize: 11.5, padding: "2px 8px", borderRadius: 99, background: "#eaf4ec", color: "#27583e" }}>
                      {activeNode.partenLabel}
                    </span>
                  </div>
                  <div style={{ display: "flex", gap: 6 }}>
                    <button
                      type="button"
                      onClick={() => onChildArchive(activeNode.childId)}
                      style={{
                        border: "1px solid #b9cbbd",
                        background: "#f4f9f5",
                        color: "#224d36",
                        borderRadius: 99,
                        padding: "4px 10px",
                        fontSize: 11.5,
                        cursor: "pointer",
                      }}
                    >
                      打开成长档案
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        onAskAgent(
                          "curator",
                          `请为当前处于「${activeNode.partenLabel}」、常驻「${ZONE_LABEL_MAP[activeNode.primaryZone]}」的 ${activeNode.name} 设计温和的同伴共学搭桥微方案。`,
                        )
                      }
                      style={{
                        border: "none",
                        background: "#2f6b4f",
                        color: "#fff",
                        borderRadius: 99,
                        padding: "4px 10px",
                        fontSize: 11.5,
                        cursor: "pointer",
                      }}
                    >
                      生成搭桥方案
                    </button>
                  </div>
                </div>
                <div style={{ fontSize: 12, color: "#556a5d", marginTop: 6 }}>
                  已确认观察 {activeNode.obsCount} 条 · 实证同伴联结 {activeNode.degree} 位 · 常驻区角：{ZONE_LABEL_MAP[activeNode.primaryZone]}
                </div>
              </div>
            )}

            {/* 3 Curated ECE Insight Cards */}
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
              <div style={{ background: "#f4f9f3", border: "1px solid #d5e4d4", borderRadius: 14, padding: "11px 12px" }}>
                <div style={{ fontSize: 12.5, fontWeight: 700, color: "#23523a", display: "flex", alignItems: "center", gap: 5 }}>
                  <Users size={14} /> 稳定共学搭档
                </div>
                {sociogram.corePairs.length > 0 ? (
                  <div style={{ marginTop: 7, display: "flex", flexDirection: "column", gap: 5 }}>
                    {sociogram.corePairs.slice(0, 3).map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => {
                          setSelectedEdgeId(p.id);
                          setSelectedNodeId(null);
                        }}
                        style={{
                          textAlign: "left",
                          fontSize: 12,
                          padding: "5px 8px",
                          borderRadius: 8,
                          border: "1px solid #d7e5d7",
                          background: "#fff",
                          cursor: "pointer",
                          color: "#223f30",
                        }}
                      >
                        <strong>{p.sourceName} & {p.targetName}</strong> · {p.zones.map((z) => ZONE_LABEL_MAP[z]).join("/")}
                      </button>
                    ))}
                  </div>
                ) : (
                  <div style={{ fontSize: 11.5, color: "#65796c", marginTop: 6 }}>
                    待积累更多同批次或多人互动观察后自动显现。
                  </div>
                )}
              </div>

              <div style={{ background: "#faf6ee", border: "1px solid #e8dcc5", borderRadius: 14, padding: "11px 12px" }}>
                <div style={{ fontSize: 12.5, fontWeight: 700, color: "#7c5422" }}>
                  跨区联结者 (Social Bridge)
                </div>
                {sociogram.bridges.length > 0 ? (
                  <div style={{ marginTop: 7, display: "flex", flexWrap: "wrap", gap: 6 }}>
                    {sociogram.bridges.map((b) => (
                      <button
                        key={b.childId}
                        type="button"
                        onClick={() => {
                          setSelectedNodeId(b.childId);
                          setSelectedEdgeId(null);
                        }}
                        style={{
                          fontSize: 12,
                          padding: "4px 9px",
                          borderRadius: 99,
                          border: "1px solid #dec9a4",
                          background: "#fff",
                          cursor: "pointer",
                          color: "#6b481d",
                          fontWeight: 650,
                        }}
                      >
                        {b.name}（连 {b.degree} 人）
                      </button>
                    ))}
                  </div>
                ) : (
                  <div style={{ fontSize: 11.5, color: "#7c6a50", marginTop: 6 }}>
                    跨 2 个以上区角且联结多位同伴的孩子会在此高亮，可邀为材料分享小使者。
                  </div>
                )}
              </div>
            </div>

            {sociogram.quietSoloScaffolds.length > 0 && (
              <div style={{ background: "#fff", border: "1px solid rgba(176,158,130,0.28)", borderRadius: 14, padding: "11px 13px" }}>
                <div style={{ fontSize: 12.5, fontWeight: 700, color: "#284838", marginBottom: 7 }}>
                  独处 / 平行期温和搭桥提示
                </div>
                <div style={{ display: "flex", flexDirection: "column", gap: 7 }}>
                  {sociogram.quietSoloScaffolds.slice(0, 3).map(({ node, tip }) => (
                    <div
                      key={node.childId}
                      style={{
                        fontSize: 12,
                        lineHeight: 1.5,
                        padding: "7px 10px",
                        borderRadius: 10,
                        background: "#f8f6f0",
                        color: "#3d5246",
                      }}
                    >
                      {tip}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </aside>
  );
}
