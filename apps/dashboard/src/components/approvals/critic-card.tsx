"use client";

import { CheckCircle2, OctagonX, ShieldCheck, Wrench, XCircle, type LucideIcon } from "lucide-react";
import { useI18n } from "@/i18n/client";
import type { AgentInfo, Approval, Task } from "@/lib/types";
import { ScoreRing } from "../ui/domain";
import { cn } from "../ui/primitives";

type Review = NonNullable<NonNullable<Approval["payload"]>["review"]>;

const scoreColor = (v: number, threshold: number) => (v >= threshold ? "var(--good-ink)" : v >= 5 ? "var(--warning)" : "var(--critical-ink)");

/** The critic's verdict on the artifact: weighted score, pass state, findings and the rubric behind the score. */
export function CriticCard({ review, task, agent }: { review: Review; task: Task | null; agent: AgentInfo | undefined }) {
  const { t, f } = useI18n();
  const threshold = agent?.rubric.passThreshold ?? 7.5;
  const history = (task?.reviews ?? []).filter((r) => r.source === "critic");
  const latest = history.at(-1);
  const rubric = latest?.criteria
    .map((c) => ({ ...c, def: agent?.rubric.criteria.find((d) => d.id === c.criterionId) }))
    .sort((a, b) => (b.def?.weight ?? 0) - (a.def?.weight ?? 0));

  return (
    <section className="panel overflow-hidden">
      <div
        className="pointer-events-none absolute inset-x-0 top-0 h-28 opacity-70"
        style={{ background: `radial-gradient(60% 100% at 0% 0%, color-mix(in oklab, ${review.passed ? "var(--good)" : "var(--critical)"} 14%, transparent), transparent 70%)` }}
        aria-hidden
      />
      <div className="relative space-y-5 p-5 sm:p-6">
        <div className="flex items-center gap-4">
          <ScoreRing score={review.weightedScore} threshold={threshold} size={76} />
          <div>
            <div className="eyebrow flex items-center gap-1.5">
              <ShieldCheck className="h-3.5 w-3.5" style={{ color: "var(--agent-critic)" }} aria-hidden />
              {t("approvals:critic.eyebrow")}
            </div>
            <div
              className={cn(
                "mt-2 inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[12px] font-medium",
                review.passed ? "border-good/30 bg-good/10 text-good-ink" : "border-critical/35 bg-critical/10 text-critical-ink",
              )}
            >
              {review.passed ? <CheckCircle2 className="h-3.5 w-3.5" aria-hidden /> : <XCircle className="h-3.5 w-3.5" aria-hidden />}
              {review.passed ? t("approvals:critic.passed") : t("approvals:critic.escalated")}
            </div>
            <div className="mt-1.5 text-[11.5px] text-ink-3">
              {t("approvals:critic.weighted")} · {t("approvals:critic.threshold", { score: f.number(threshold) })}
            </div>
          </div>
        </div>

        <div className="min-w-0 flex-1 space-y-5">
          <p dir="auto" className="text-start text-[14.5px] leading-relaxed text-ink-1">{review.summary}</p>

          {history.length > 1 && (
            <div>
              <div className="eyebrow mb-2">{t("approvals:critic.attempts")}</div>
              <ol className="flex flex-wrap items-center gap-1.5">
                {history.map((r, i) => (
                  <li key={i} className="flex items-center gap-1.5">
                    {i > 0 && <span className="h-px w-3 bg-line-strong" aria-hidden />}
                    <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface-inset px-2 py-0.5 text-[11.5px] text-ink-2">
                      {r.passed ? <CheckCircle2 className="h-3 w-3 text-good-ink" aria-hidden /> : <XCircle className="h-3 w-3 text-critical-ink" aria-hidden />}
                      {t("approvals:critic.attempt", { n: r.attempt })}
                      <span className="num font-semibold text-ink-1" dir="ltr">{r.weightedScore.toFixed(1)}</span>
                    </span>
                  </li>
                ))}
              </ol>
            </div>
          )}

          <div className="grid gap-3 md:grid-cols-3">
            <Findings icon={OctagonX} color="var(--critical-ink)" title={t("approvals:critic.blocking")} items={review.blockingIssues} />
            <Findings icon={Wrench} color="var(--warning)" title={t("approvals:critic.required")} items={review.requiredChanges} />
            <Findings icon={CheckCircle2} color="var(--good-ink)" title={t("approvals:critic.strengths")} items={review.strengths} />
          </div>

          {rubric && rubric.length > 0 && (
            <div>
              <div className="eyebrow mb-3">{t("approvals:critic.rubric")}</div>
              <ul className="space-y-3">
                {rubric.map((c) => (
                  <li key={c.criterionId}>
                    <div className="flex items-baseline justify-between gap-3">
                      <div className="min-w-0 text-[13px] text-ink-1">
                        <span className="font-mono text-[11.5px] text-ink-3" dir="ltr">{c.criterionId}</span>
                        {c.def && <span className="ms-2 text-ink-4">{t("approvals:critic.weight", { value: `×${f.number(c.def.weight)}` })}</span>}
                        {c.def?.blocking && <span className="ms-2 rounded-full border border-line-strong px-1.5 text-[10.5px] text-ink-3">{t("approvals:critic.blockingCriterion")}</span>}
                      </div>
                      <span className="num shrink-0 text-[13px] font-semibold text-ink-1" dir="ltr">{c.score.toFixed(1)}</span>
                    </div>
                    <div className="mt-1.5 h-1.5 overflow-hidden rounded-full" style={{ background: `color-mix(in oklab, ${scoreColor(c.score, threshold)} 16%, transparent)` }}>
                      <div className="h-full rounded-full transition-[width] duration-700 ease-out" style={{ width: `${(c.score / 10) * 100}%`, background: scoreColor(c.score, threshold) }} />
                    </div>
                    {(c.def?.description || c.rationale) && <p dir="auto" className="mt-1.5 line-clamp-2 text-start text-[12px] leading-relaxed text-ink-3">{c.rationale || c.def?.description}</p>}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

function Findings({ icon: Icon, color, title, items }: { icon: LucideIcon; color: string; title: string; items: string[] }) {
  const { t } = useI18n();
  return (
    <div className="rounded-2xl border border-line bg-surface-inset/60 p-3.5">
      <div className="flex items-center gap-2 text-[12px] font-medium text-ink-2">
        <Icon className="h-3.5 w-3.5 shrink-0" style={{ color }} aria-hidden />
        {title}
        <span className="tabular ms-auto text-[11px] text-ink-4">{items.length}</span>
      </div>
      {items.length === 0 ? (
        <p className="mt-2 text-[12.5px] text-ink-4">{t("approvals:critic.none")}</p>
      ) : (
        <ul className="mt-2 space-y-1.5">
          {items.map((s, i) => (
            <li key={i} className="flex gap-2 text-[12.5px] leading-relaxed text-ink-1">
              <span className="mt-[7px] h-1 w-1 shrink-0 rounded-full" style={{ background: color }} aria-hidden />
              <span dir="auto" className="min-w-0">{s}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
