import { useEffect, useState } from "react";
import { ArrowRight, Check, Loader2, Play, Plus, X } from "lucide-react";
import { officePartnerFor, officePartners } from "./officeData";
import { loadClassAgents, runAgentCollaboration, type CollaborationResponse, type StudioAgent } from "./studioStore";

type Props = {
  classId: string;
  canEdit: boolean;
  notice: (message: string, error?: boolean) => void;
  onSimulateHandoffs?: (pairs: { source: string; target: string }[]) => void;
};

export function AgentStudioPanel({ classId, canEdit, notice, onSimulateHandoffs }: Props) {
  const [agents, setAgents] = useState<StudioAgent[]>([]);
  const [chain, setChain] = useState<string[]>([]);
  const [input, setInput] = useState("");
  const [includeKnowledge, setIncludeKnowledge] = useState(true);
  const [result, setResult] = useState<CollaborationResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const { agents: allAgents } = await loadClassAgents(classId);
        if (cancelled) return;
        const available = officePartners.flatMap((partner) => {
          const role = allAgents.find((agent) => agent.id === partner.roleId && agent.enabled)
            ?? allAgents.find((agent) => officePartnerFor(agent.id) === partner && agent.enabled);
          return role ? [{ ...role, name: partner.name }] : [];
        });
        setAgents(available);
        setChain(available.slice(0, 3).map((agent) => agent.id));
      } catch (issue) {
        if (!cancelled) setError((issue as Error).message);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    return () => { cancelled = true; };
  }, [classId]);

  async function start() {
    if (!canEdit || running || !chain.length || input.trim().length < 2) return;
    setRunning(true);
    setResult(null);
    setError("");
    try {
      const response = await runAgentCollaboration(classId, chain, input.trim(), includeKnowledge, agents);
      setResult(response);
      if (!response.localPreview) {
        onSimulateHandoffs?.(response.steps.flatMap((step) =>
          step.handoff_to ? [{ source: step.agent_id, target: step.handoff_to }] : [],
        ));
      }
    } catch (issue) {
      setError((issue as Error).message || "发起接力失败");
    } finally {
      setRunning(false);
    }
  }

  if (loading) return <p role="status">正在读取岗位…</p>;
  const byId = new Map(agents.map((agent) => [agent.id, agent]));

  return (
    <section className="studio-collab-panel hub-collab">
      <p className="muted">按选定顺序处理同一份任务，每位伙伴接着上一位的结果继续。</p>
      <div className="studio-chain-builder">
        <small>接力顺序</small>
        <ol className="studio-chain-flow">
          {chain.map((id, index) => (
            <li className="studio-chain-node" key={id}>
              {index > 0 && <ArrowRight size={13} className="chain-arrow" />}
              <span className="chain-pill">
                <b>{index + 1}. {byId.get(id)?.name}</b>
                <button type="button" disabled={running} aria-label={`移出${byId.get(id)?.name ?? "该岗位"}`}
                  onClick={() => setChain((previous) => previous.filter((item) => item !== id))}>
                  <X size={12} />
                </button>
              </span>
            </li>
          ))}
        </ol>
        <div className="studio-check-pills">
          {agents.map((agent) => {
            const included = chain.includes(agent.id);
            return (
              <button key={agent.id} type="button" className={included ? "active" : ""}
                aria-pressed={included} disabled={running} onClick={() => setChain((previous) =>
                  included ? previous.filter((id) => id !== agent.id) : [...previous, agent.id],
                )}>
                {included ? <Check size={12} /> : <Plus size={12} />} {agent.name}
              </button>
            );
          })}
        </div>
      </div>
      <label className="studio-full-field">
        协作任务说明
        <textarea rows={3} value={input} disabled={running} onChange={(event) => setInput(event.target.value)}
          placeholder="例如：整理本周的观察证据、分析学习线索，再写一段家园周报。" />
      </label>
      <div className="studio-collab-controls">
        <label className="checkbox">
          <input type="checkbox" checked={includeKnowledge} disabled={running}
            onChange={(event) => setIncludeKnowledge(event.target.checked)} />
          参考本班知识库
        </label>
        <button type="button" className="button primary"
          disabled={!canEdit || running || !chain.length || input.trim().length < 2} onClick={start}>
          {running ? <Loader2 className="spin" size={15} /> : <Play size={14} />}
          {running ? "正在依次处理…" : "启动多伙伴接力"}
        </button>
      </div>
      {(error || result?.error) && <p className="office-error" role="alert">{error || result?.error}</p>}
      {result && (
        <section className="studio-collab-result" aria-live="polite">
          {result.localPreview && <p className="muted">当前为接力预览。</p>}
          {result.knowledge_used.length > 0 && <p>参考资料：{result.knowledge_used.join("、")}</p>}
          <ol className="studio-collab-steps">
            {result.steps.map((step, index) => (
              <li key={step.agent_id}>
                <header><strong>第 {index + 1} 步 · {byId.get(step.agent_id)?.name ?? step.agent_name}</strong></header>
                <p>{step.output}</p>
              </li>
            ))}
          </ol>
          {result.final_output && (
            <button type="button" className="button small" onClick={async () => {
              try {
                await navigator.clipboard.writeText(result.final_output ?? "");
                notice("已复制接力成果");
              } catch {
                notice("复制失败，请选中文字复制", true);
              }
            }}>复制接力成果</button>
          )}
        </section>
      )}
    </section>
  );
}
