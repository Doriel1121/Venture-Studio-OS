"use client";

import { CheckCircle2, CircleDashed, Clapperboard, FlaskConical, Gauge, OctagonAlert, PlayCircle, Rocket, ShieldQuestion, TriangleAlert, XCircle, type LucideIcon } from "lucide-react";
import { motion } from "motion/react";
import { useI18n } from "@/i18n/client";
import type { MessageKey } from "@/i18n/translator";
import { AGENT_META } from "@/lib/agents";
import { OutcomePill, RecordingGallery, outcomeOf } from "../media/recording-player";
import type { Asset } from "../media/types";
import { cn } from "../ui/primitives";

/** The subset of the DevOps release plan (`artifact.data`) this view reads. Everything is optional: the plan is agent output. */
interface PlanView {
  mode?: string;
  riskAssessment?: { overallRisk?: string };
  e2ePlan?: { tests?: Array<{ id?: string; path?: string; title?: string; coversRequirementIds?: string[] }> };
  goNoGo?: { decision?: string; rationale?: string; criteria?: Array<{ id?: string; criterion?: string; blocking?: boolean; met?: boolean | null; evidence?: string }>; conditions?: string[] };
}

const DECISION: Record<string, { icon: LucideIcon; cls: string; key: MessageKey }> = {
  go: { icon: Rocket, cls: "border-good/35 bg-good/10 text-good-ink", key: "runs:release.decision.go" },
  go_with_conditions: { icon: TriangleAlert, cls: "border-warning/35 bg-warning/10 text-warning", key: "runs:release.decision.go_with_conditions" },
  no_go: { icon: OctagonAlert, cls: "border-critical/35 bg-critical/10 text-critical-ink", key: "runs:release.decision.no_go" },
};
const RISK: Record<string, string> = { low: "text-good-ink", medium: "text-warning", high: "text-critical-ink" };

const rise = (i: number) => ({ initial: { opacity: 0, y: 12 }, animate: { opacity: 1, y: 0 }, transition: { delay: 0.05 * i, duration: 0.55, ease: [0.22, 1, 0.36, 1] as const } });

function recordingFor(test: { path?: string; title?: string }, recordings: Asset[]): Asset | undefined {
  return recordings.find((a) => {
    const file = typeof a.metadata?.file === "string" ? a.metadata.file.replace(/\\/g, "/") : "";
    const name = typeof a.metadata?.test === "string" ? a.metadata.test : "";
    return (test.path && file && (file.endsWith(test.path) || test.path.endsWith(file))) || (test.title && name && name === test.title);
  });
}

export function ReleaseReadiness({ data, recordings }: { data: Record<string, unknown> | null; recordings: Asset[] | null }) {
  const { t } = useI18n();
  const plan = (data ?? {}) as PlanView;
  const decision = plan.goNoGo?.decision ? DECISION[plan.goNoGo.decision] : undefined;
  const criteria = plan.goNoGo?.criteria ?? [];
  const tests = plan.e2ePlan?.tests ?? [];
  const risk = plan.riskAssessment?.overallRisk;
  const videos = (recordings ?? []).filter((a) => a.kind === "video");
  const color = AGENT_META.devops.color;

  return (
    <div className="space-y-6">
      {(decision || criteria.length > 0) && (
        <motion.section {...rise(0)} className="panel relative overflow-hidden p-5 sm:p-6">
          <div className="pointer-events-none absolute -top-24 start-[-40px] h-60 w-60 rounded-full opacity-20 blur-3xl" style={{ background: color }} aria-hidden />
          <div className="relative grid gap-6 lg:grid-cols-[300px_minmax(0,1fr)] lg:gap-8">
            <div>
              <div className="eyebrow mb-3">{t("runs:release.eyebrow")}</div>
              {decision && (
                <span className={cn("inline-flex items-center gap-2 rounded-2xl border px-3.5 py-2 font-display text-[18px] font-medium", decision.cls)}>
                  <decision.icon className="h-5 w-5" aria-hidden />
                  {t(decision.key)}
                </span>
              )}
              <dl className="mt-4 space-y-2 text-[12.5px]">
                {risk && (
                  <div className="flex items-center gap-2">
                    <Gauge className="h-3.5 w-3.5 text-ink-3" aria-hidden />
                    <dt className="text-ink-3">{t("runs:release.risk")}</dt>
                    <dd className={cn("font-medium", RISK[risk] ?? "text-ink-1")}>{RISK[risk] ? t(`runs:release.risk.${risk}` as MessageKey) : risk}</dd>
                  </div>
                )}
                {(plan.mode === "qa" || plan.mode === "production") && (
                  <div className="flex items-center gap-2">
                    <FlaskConical className="h-3.5 w-3.5 text-ink-3" aria-hidden />
                    <dd className="text-ink-2">{t(`runs:release.mode.${plan.mode}` as MessageKey)}</dd>
                  </div>
                )}
              </dl>
              {plan.goNoGo?.rationale && (
                <p className="mt-4 text-[13px] leading-relaxed text-ink-2" dir="auto">
                  {plan.goNoGo.rationale}
                </p>
              )}
            </div>

            {criteria.length > 0 && (
              <div className="min-w-0">
                <h3 className="eyebrow mb-3">{t("runs:release.criteria")}</h3>
                <ul className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-surface-inset/40">
                  {criteria.map((c, i) => {
                    const state = c.met === true ? "met" : c.met === false ? "notMet" : "pending";
                    const Icon = state === "met" ? CheckCircle2 : state === "notMet" ? XCircle : CircleDashed;
                    const tone = state === "met" ? "text-good-ink" : state === "notMet" ? "text-critical-ink" : "text-ink-3";
                    return (
                      <li key={c.id ?? i} className="flex items-start gap-3 px-4 py-3">
                        <Icon className={cn("mt-0.5 h-4 w-4 shrink-0", tone)} aria-hidden />
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-[13px] font-medium leading-snug text-ink-1" dir="auto">
                              {c.criterion}
                            </span>
                            {c.blocking && <span className="rounded-full border border-warning/30 bg-warning/10 px-1.5 py-px text-[10.5px] font-medium text-warning">{t("runs:release.blocking")}</span>}
                          </div>
                          {c.evidence && (
                            <p className="mt-0.5 text-[12px] leading-relaxed text-ink-3" dir="auto">
                              {c.evidence}
                            </p>
                          )}
                        </div>
                        <span className={cn("shrink-0 text-[11.5px] font-medium", tone)}>{t(`runs:release.${state}` as MessageKey)}</span>
                      </li>
                    );
                  })}
                </ul>
                {(plan.goNoGo?.conditions?.length ?? 0) > 0 && (
                  <div className="mt-3 rounded-2xl border border-warning/25 bg-warning/[0.06] p-4">
                    <div className="mb-2 flex items-center gap-1.5 text-[12.5px] font-medium text-warning">
                      <ShieldQuestion className="h-4 w-4" aria-hidden />
                      {t("runs:release.conditions")}
                    </div>
                    <ul className="space-y-1.5">
                      {plan.goNoGo!.conditions!.map((x, i) => (
                        <li key={i} className="flex gap-2 text-[12.5px] leading-relaxed text-ink-2" dir="auto">
                          <span className="mt-[8px] h-1 w-1 shrink-0 rounded-full bg-warning" aria-hidden />
                          {x}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )}
          </div>
        </motion.section>
      )}

      {tests.length > 0 && (
        <motion.section {...rise(1)} className="panel p-5 sm:p-6">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <h3 className="flex items-center gap-2 font-display text-[16px] font-medium text-ink-1">
              <PlayCircle className="h-4 w-4 text-ink-3" aria-hidden />
              {t("runs:release.tests")}
            </h3>
            <span className="rounded-full bg-surface-3 px-2 py-0.5 text-[11.5px] tabular text-ink-2">{t("runs:release.testsCount", { count: tests.length })}</span>
          </div>
          <ol className="grid gap-2.5 md:grid-cols-2">
            {tests.map((x, i) => {
              const rec = recordingFor(x, videos);
              return (
                <li key={x.id ?? i} className="flex min-w-0 items-start gap-3 rounded-2xl border border-line bg-surface-inset/40 p-3.5">
                  <span className="num grid h-7 w-7 shrink-0 place-items-center rounded-full text-[11.5px] font-semibold text-ink-1" style={{ background: `color-mix(in oklab, ${color} 20%, var(--surface-2))` }}>
                    {i + 1}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="text-[13px] font-medium leading-snug text-ink-1" dir="auto">
                      {x.title}
                    </div>
                    {x.path && (
                      <div className="mt-0.5 truncate font-mono text-[11.5px] text-ink-3" dir="ltr">
                        {x.path}
                      </div>
                    )}
                    {(x.coversRequirementIds?.length ?? 0) > 0 && (
                      <div className="mt-2 flex flex-wrap items-center gap-1">
                        <span className="text-[11px] text-ink-4">{t("runs:release.covers")}</span>
                        {x.coversRequirementIds!.slice(0, 6).map((r) => (
                          <span key={r} className="rounded-md border border-line-strong px-1.5 py-px font-mono text-[10.5px] text-ink-2" dir="ltr">
                            {r}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                  {rec ? (
                    <a href={`#rec-${rec.id}`} className="shrink-0" title={t("runs:release.watch")}>
                      <OutcomePill outcome={outcomeOf(rec)} />
                    </a>
                  ) : (
                    <span className="shrink-0 text-[11px] text-ink-4">{t("runs:release.noRecording")}</span>
                  )}
                </li>
              );
            })}
          </ol>
        </motion.section>
      )}

      <motion.section {...rise(2)} className="panel p-5 sm:p-6">
        <h3 className="mb-4 flex items-center gap-2 font-display text-[16px] font-medium text-ink-1">
          <Clapperboard className="h-4 w-4 text-ink-3" aria-hidden />
          {t("runs:release.recordings")}
        </h3>
        <RecordingGallery assets={recordings} gridClassName="sm:grid-cols-2 xl:grid-cols-3" />
      </motion.section>
    </div>
  );
}
