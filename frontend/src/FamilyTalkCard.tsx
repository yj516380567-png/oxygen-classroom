import { useEffect, useState } from "react";
import { Check, Copy, Home, Lock, MessageCircleHeart } from "lucide-react";
import type { Observation } from "./api";
import { buildFamilyTalkCard } from "./spatialIntelligence";
import { ParentCoachModal } from "./ParentCoachModal";

export function FamilyTalkCard({
  observation,
  consented,
  compact = false,
  notice,
}: {
  observation: Observation;
  consented: boolean;
  compact?: boolean;
  notice?: (msg: string, error?: boolean) => void;
}) {
  const [copied, setCopied] = useState(false);
  const [coachOpen, setCoachOpen] = useState(false);

  useEffect(() => {
    if (!copied) return;
    const t = window.setTimeout(() => setCopied(false), 2000);
    return () => window.clearTimeout(t);
  }, [copied]);

  if (!consented) return null;

  const card = buildFamilyTalkCard(observation);

  async function copyCard() {
    if (!consented) return;
    try {
      await navigator.clipboard.writeText(card.copyText);
      setCopied(true);
      notice?.("已复制亲子对话卡，可直接粘贴发给家长");
    } catch {
      notice?.("请选中下方对话文字手动复制", true);
    }
  }

  return (
    <>
      <section className={`family-talk-card ${compact ? "compact" : ""}`} aria-label={card.headline}>
        <header className="family-talk-head">
          <div>
            <span className="family-talk-badge">
              <MessageCircleHeart size={13} /> 亲子共读脚手架
            </span>
            <h4>{card.headline}</h4>
          </div>
          <div className="family-talk-actions">
            <button
              type="button"
              className="button small"
              title="进入仅本人可见的私密陪练舱，先和虚拟家长演练一遍沟通"
              onClick={() => setCoachOpen(true)}
            >
              <Lock size={13} /> 先演练一遍
            </button>
            <button
              type="button"
              className={`button small ${copied ? "copied" : ""}`}
              onClick={copyCard}
            >
              {copied ? <Check size={14} /> : <Copy size={14} />}
              {copied ? "已复制" : "复制给家长"}
            </button>
          </div>
        </header>
        <p className="family-talk-intro">{card.warmIntro}</p>
        <ol className="family-talk-questions">
          {card.questions.map((q, idx) => (
            <li key={idx}>{q}</li>
          ))}
        </ol>
        <footer className="family-talk-tip">
          <Home size={13} />
          <span>{card.homeTip}</span>
        </footer>
      </section>

      {coachOpen && (
        <ParentCoachModal
          classId={observation.class_id}
          extraContext={`当前关联观察：${observation.activity} · ${observation.title}（${observation.analysis?.story?.notice || observation.notes || ""}）`}
          evidences={[
            {
              ref: `#OBS-${observation.id.slice(0, 6).toUpperCase()}`,
              kind: "observation",
              id: observation.id,
              title: observation.title,
              activity: observation.activity,
              snippet: observation.analysis?.story?.notice || observation.notes || "",
            },
          ]}
          onClose={() => setCoachOpen(false)}
          notice={notice}
        />
      )}
    </>
  );
}
