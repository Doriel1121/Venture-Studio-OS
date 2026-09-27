"use client";

import { AnimatePresence, motion } from "motion/react";
import { ArrowUpRight, CheckCircle2, FileSearch, Gavel, Lightbulb, ListChecks, OctagonAlert, ScanLine, ShieldAlert, ShieldCheck, Sparkles, SquareTerminal, XCircle } from "lucide-react";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useI18n } from "@/i18n/client";
import type { MessageKey } from "@/i18n/translator";
import { AGENT_META } from "@/lib/agents";
import type { AgentInfo, Approval, CriticVerdict } from "@/lib/types";
import { AgentAvatar, RelativeTime, ScoreRing, StatusPill } from "../ui/domain";
import { ButtonLink, EmptyState, cn } from "../ui/primitives";
import { taskState, type StageView } from "./run-model";
import { StatePill } from "./stage-timeline";

const humanize = (id: string) => id.replace(/[_-]+/g, " ").replace(/^\w/, (c) => c.toUpperCase());

/** QA verdicts (failing sandbox checks) are stored as validation reviews flagged `qa: true`. */
const isQa = (v: CriticVerdict) => (v as CriticVerdict & { qa?: boolean }).qa === true;

/** "`pnpm test` exited with 1:\n<output tail>" → parts. Unparseable issues keep their text as output. */
function parseCheck(issue: string): { command: string | null; exitCode: string | null; output: string } {
  const m = /^`([^`]+)` exited with (-?\d+):?\n?([\s\S]*)$/.exec(issue);
  if (!m) return { command: null, exitCode: null, output: issue };
  return { command: m[1]!, exitCode: m[2]!, output: m[3]!.replace(/^\n+|\s+$/g, "") };
}

export function ReviewTheater({ stage, taskId, onSelectTask, agent }: { stage: StageView; taskId: string | null; onSelectTask: (id: string) => void; agent: AgentInfo | null }) {
  const { t } = useI18n();
  const task = stage.tasks.find((x) => x.id === taskId) ?? stage.tasks[stage.tasks.length - 1] ?? null;
  const reviews = useMemo(() => [...(task?.reviews ?? [])].sort((a, b) => (a.round ?? 0) - (b.round ?? 0) || a.attempt - b.attempt), [task]);
  const [idx, setIdx] = useState(Math.max(0, reviews.length - 1));
  useEffect(() => setIdx(Math.max(0, reviews.length - 1)), [task?.id, reviews.length]);
  const verdict = reviews[idx] ?? null;
  const threshold = agent?.rubric.passThreshold ?? 7.5;
  const decisions = task ? stage.approvals.filter((a) => a.taskId === task.id).sort((a, b) => a.createdAt.localeCompare(b.createdAt)) : [];
  const color = AGENT_META[stage.role].color;

  return (
    <section className="panel ring-glow overflow-hidden" aria-live="polite">
      <div
        className="pointer-events-none absolute inset-x-0 top-0 h-40 opacity-60"
        style={{ background: `radial-gradient(60% 100% at 15% 0%, color-mix(in oklab, ${color} 22%, transparent), transparent 70%)` }}
        aria-hidden
      />
      <header className="relative flex flex-col gap-4 px-5 pt-5 sm:px-6 lg:flex-row lg:items-start lg:justify-between">
        <div className="flex min-w-0 items-start gap-3.5">
          <AgentAvatar role={stage.role} size={48} active={stage.state === "running" || stage.state === "in_review"} />
          <div className="min-w-0">
            <div className="eyebrow mb-1">{t("runs:theater.eyebrow")}</div>
            <h2 className="font-display text-[19px] font-medium leading-snug tracking-tight text-ink-1">
              {t(`agentTitle.${stage.role}` as MessageKey)}
            </h2>
            {task && (
              <p className="mt-1 line-clamp-2 text-[13px] text-ink-3" dir="auto">
                {task.title}
              </p>
            )}
          </div>
        </div>
        {task && (
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <StatePill state={taskState(task)} />
            <span className="rounded-full border border-line-strong px-2 py-0.5 text-[11.5px] tabular text-ink-2">
              {t("runs:theater.attemptsOf", { used: task.attempts, max: task.maxAttempts })}
            </span>
            <span className="rounded-full border border-line-strong px-2 py-0.5 text-[11.5px] tabular text-ink-2">{t("runs:theater.passMark", { score: threshold.toFixed(1) })}</span>
          </div>
        )}
      </header>

      <div className="relative px-5 pb-6 pt-5 sm:px-6">
        {stage.tasks.length > 1 && (
          <div className="-mx-1 mb-5 flex gap-2 overflow-x-auto px-1 pb-1" role="tablist" aria-label={t("runs:theater.workItems")}>
            {stage.tasks.map((x, i) => (
              <button
                key={x.id}
                role="tab"
                aria-selected={x.id === task?.id}
                onClick={() => onSelectTask(x.id)}
                className={cn(
                  "flex min-h-10 shrink-0 items-center gap-2 rounded-full border px-3.5 text-[12.5px] transition-colors",
                  x.id === task?.id ? "border-accent-line bg-accent-soft text-ink-1" : "border-line-strong text-ink-3 hover:text-ink-1",
                )}
              >
                <span className="tabular text-ink-4">#{i + 1}</span>
                <span className="max-w-[220px] truncate" dir="auto">
                  {x.title.replace(/^[^:]+:\s*/, "")}
                </span>
              </button>
            ))}
          </div>
        )}

        {!task ? (
          <EmptyState icon={<ScanLine className="h-5 w-5" />} title={t("runs:theater.notStarted")} hint={t("runs:theater.notStartedHint")} />
        ) : (
          <>
            {task.error && (
              <div className="mb-5 flex items-start gap-3 rounded-2xl border border-critical/30 bg-critical/10 p-4 text-[13px] text-critical-ink">
                <OctagonAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
                <span dir="auto" className="min-w-0 break-words">
                  {task.error}
                </span>
              </div>
            )}

            {reviews.length === 0 ? (
              <EmptyState
                icon={<ShieldCheck className="h-5 w-5" />}
                title={t("runs:theater.noVerdicts")}
                hint={taskState(task) === "running" || taskState(task) === "queued" ? t("runs:theater.noVerdictsWorking") : t("runs:theater.noVerdictsHint")}
              />
            ) : (
              <>
                <AttemptStrip reviews={reviews} idx={idx} onPick={setIdx} threshold={threshold} />
                <AnimatePresence mode="wait">
                  {verdict && (
                    <motion.div
                      key={`${task.id}-${idx}`}
                      initial={{ opacity: 0, y: 10 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -6 }}
                      transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
                    >
                      <VerdictView verdict={verdict} agent={agent} threshold={threshold} />
                    </motion.div>
                  )}
                </AnimatePresence>
              </>
            )}

            <Decisions decisions={decisions} />
          </>
        )}
      </div>
    </section>
  );
}

function AttemptStrip({ reviews, idx, onPick, threshold }: { reviews: CriticVerdict[]; idx: number; onPick: (i: number) => void; threshold: number }) {
  const { t } = useI18n();
  return (
    <div className="-mx-1 mb-6 flex gap-2 overflow-x-auto px-1 pb-1" role="tablist" aria-label={t("runs:theater.attempts")}>
      {reviews.map((r, i) => {
        const active = i === idx;
        const qa = isQa(r);
        const Icon = qa ? SquareTerminal : r.source === "validation" ? FileSearch : r.passed ? ShieldCheck : ShieldAlert;
        const tone = qa ? "var(--critical-ink)" : r.passed ? "var(--good-ink)" : r.weightedScore >= threshold * 0.66 ? "var(--warning)" : "var(--critical-ink)";
        return (
          <button
            key={`${r.round ?? 0}-${r.attempt}-${i}`}
            role="tab"
            aria-selected={active}
            onClick={() => onPick(i)}
            className={cn(
              "group relative flex min-h-[52px] shrink-0 items-center gap-3 rounded-2xl border px-3.5 py-2 text-start transition-all",
              active ? "border-line-strong bg-surface-3" : "border-line bg-surface-inset/40 hover:border-line-strong",
            )}
          >
            <Icon className="h-4 w-4 shrink-0" style={{ color: tone }} aria-hidden />
            <span>
              <span className="block text-[12.5px] font-medium text-ink-1">
                {(r.round ?? 0) > 0 ? t("runs:theater.attemptRound", { attempt: r.attempt, round: r.round ?? 0 }) : t("runs:theater.attempt", { attempt: r.attempt })}
              </span>
              <span className="block text-[11px] text-ink-3">
                {qa ? t("runs:verdict.qa") : r.source === "validation" ? t("runs:verdict.validation") : t("runs:verdict.critic")} · {qa ? t("runs:rec.status.failed") : r.passed ? t("runs:verdict.passed") : t("runs:verdict.failed")}
              </span>
            </span>
            {qa ? (
              <XCircle className="ms-1 h-4 w-4 text-critical-ink" aria-hidden />
            ) : (
              <span className="num ms-1 text-[17px] font-semibold tabular text-ink-1">{r.weightedScore.toFixed(1)}</span>
            )}
            {active && <motion.span layoutId="attempt-underline" className="absolute inset-x-3 -bottom-px h-[2px] rounded-full bg-accent" />}
          </button>
        );
      })}
    </div>
  );
}

function QaView({ verdict }: { verdict: CriticVerdict }) {
  const { t } = useI18n();
  const source = verdict.blockingIssues.length ? verdict.blockingIssues : verdict.validationIssues ?? [];
  const checks = source.map(parseCheck);
  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-4 rounded-2xl border border-critical/30 bg-critical/[0.07] p-5 sm:flex-row sm:items-start">
        <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl border border-critical/35 bg-critical/15 text-critical-ink">
          <SquareTerminal className="h-5 w-5" aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-critical/30 bg-critical/10 px-2.5 py-1 text-[12px] font-medium text-critical-ink">
              <XCircle className="h-3.5 w-3.5" aria-hidden />
              {t("runs:verdict.qaFailed")}
            </span>
            <span className="rounded-full border border-line-strong px-2 py-0.5 text-[11.5px] tabular text-ink-2">{t("runs:verdict.qaCommands", { count: checks.length })}</span>
          </div>
          <p className="mt-2.5 text-[13px] leading-relaxed text-ink-2">{t("runs:verdict.qaHint")}</p>
          {verdict.summary && (
            <p className="mt-1.5 text-[12.5px] leading-relaxed text-ink-3" dir="auto">
              {verdict.summary}
            </p>
          )}
        </div>
      </div>

      <ol className="space-y-3">
        {checks.map((c, i) => (
          <li key={i} className="overflow-hidden rounded-2xl border border-line-strong bg-[#07080c]">
            <div className="flex items-center justify-between gap-3 border-b border-white/[0.06] bg-white/[0.02] px-4 py-2.5" dir="ltr">
              <code className="min-w-0 truncate font-mono text-[12.5px] text-ink-1">
                <span className="select-none text-ink-4">$ </span>
                {c.command ?? "sandbox"}
              </code>
              {c.exitCode !== null && (
                <span className="shrink-0 rounded-full border border-critical/30 bg-critical/10 px-2 py-px font-mono text-[11px] text-critical-ink">{t("runs:verdict.qaExit", { code: c.exitCode })}</span>
              )}
            </div>
            <div className="px-4 pb-1 pt-2 text-[10.5px] uppercase tracking-[0.12em] text-ink-4">{t("runs:verdict.qaOutput")}</div>
            {c.output ? (
              <pre className="max-h-72 overflow-auto whitespace-pre-wrap break-words px-4 pb-4 text-start font-mono text-[12px] leading-relaxed text-ink-2" dir="ltr" tabIndex={0}>
                {c.output}
              </pre>
            ) : (
              <p className="px-4 pb-4 text-[12px] text-ink-4">{t("runs:verdict.qaNoOutput")}</p>
            )}
          </li>
        ))}
      </ol>

      <Findings icon={<ListChecks className="h-4 w-4 text-warning" />} title={t("runs:verdict.qaFixes")} items={verdict.requiredChanges} tone="warning" />
    </div>
  );
}

function VerdictView({ verdict, agent, threshold }: { verdict: CriticVerdict; agent: AgentInfo | null; threshold: number }) {
  const { t } = useI18n();
  if (isQa(verdict)) return <QaView verdict={verdict} />;
  const rubric = agent?.rubric.criteria ?? [];
  const byId = new Map(verdict.criteria.map((c) => [c.criterionId, c]));
  const rows = [
    ...rubric.filter((c) => byId.has(c.id)).map((c) => ({ id: c.id, description: c.description, weight: c.weight as number | null, blocking: c.blocking, ...byId.get(c.id)! })),
    ...verdict.criteria.filter((c) => !rubric.some((r) => r.id === c.criterionId)).map((c) => ({ id: c.criterionId, description: "", weight: null as number | null, blocking: false, ...c })),
  ];
  const totalWeight = rows.reduce((s, r) => s + (r.weight ?? 0), 0);

  return (
    <div className="grid gap-6 lg:grid-cols-[260px_minmax(0,1fr)] xl:gap-8">
      <div className="flex flex-col items-center gap-4 rounded-2xl border border-line bg-surface-inset/50 p-5 text-center lg:items-stretch lg:text-start">
        <div className="flex items-center gap-4 lg:flex-col lg:items-start">
          <ScoreRing score={verdict.weightedScore} threshold={threshold} size={96} />
          <div className="space-y-2 text-start">
            <span
              className={cn(
                "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[12px] font-medium",
                verdict.passed ? "border-good/30 bg-good/10 text-good-ink" : "border-critical/30 bg-critical/10 text-critical-ink",
              )}
            >
              {verdict.passed ? <CheckCircle2 className="h-3.5 w-3.5" aria-hidden /> : <XCircle className="h-3.5 w-3.5" aria-hidden />}
              {verdict.passed ? t("runs:verdict.passed") : t("runs:verdict.failed")}
            </span>
            <div className="flex items-center gap-1.5 text-[12px] text-ink-2">
              {verdict.source === "validation" ? <FileSearch className="h-3.5 w-3.5 text-ink-3" aria-hidden /> : <ShieldCheck className="h-3.5 w-3.5" style={{ color: AGENT_META.critic.color }} aria-hidden />}
              {verdict.source === "validation" ? t("runs:verdict.validationLong") : t("runs:verdict.criticLong")}
            </div>
            <div className="text-[11.5px] text-ink-3">{t("runs:verdict.weighted")}</div>
          </div>
        </div>
        {verdict.summary && (
          <p className="text-[13.5px] leading-relaxed text-ink-2" dir="auto">
            {verdict.summary}
          </p>
        )}
      </div>

      <div className="min-w-0">
        {rows.length > 0 ? (
          <>
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h3 className="eyebrow">{t("runs:verdict.criteria")}</h3>
              <div className="flex items-center gap-4 text-[11.5px] text-ink-3">
                <span className="flex items-center gap-1.5">
                  <span className="h-3 w-0 border-s-2 border-dashed border-ink-2" aria-hidden />
                  {t("runs:verdict.threshold", { score: threshold.toFixed(1) })}
                </span>
                <span className="flex items-center gap-1.5">
                  <OctagonAlert className="h-3.5 w-3.5 text-warning" aria-hidden />
                  {t("runs:verdict.blocking")}
                </span>
              </div>
            </div>
            <ul className="space-y-3.5">
              {rows.map((r, i) => (
                <CriterionBar key={r.id} i={i} label={humanize(r.id)} description={r.description} rationale={r.rationale} score={r.score} weightShare={r.weight && totalWeight ? r.weight / totalWeight : null} blocking={r.blocking} threshold={threshold} />
              ))}
            </ul>
          </>
        ) : (
          <div className="rounded-2xl border border-dashed border-line-strong p-5 text-[13px] text-ink-3">{t("runs:verdict.noCriteria")}</div>
        )}
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:col-span-2">
        <Findings icon={<OctagonAlert className="h-4 w-4 text-critical-ink" />} title={t("runs:verdict.blockingIssues")} items={verdict.blockingIssues} tone="critical" />
        <Findings icon={<ListChecks className="h-4 w-4 text-warning" />} title={t("runs:verdict.requiredChanges")} items={verdict.requiredChanges} tone="warning" />
        {verdict.validationIssues?.length > 0 && <Findings icon={<FileSearch className="h-4 w-4 text-warning" />} title={t("runs:verdict.validationIssues")} items={verdict.validationIssues} tone="warning" />}
        <Findings icon={<Sparkles className="h-4 w-4 text-good-ink" />} title={t("runs:verdict.strengths")} items={verdict.strengths} tone="good" />
        <Findings icon={<Lightbulb className="h-4 w-4 text-accent" />} title={t("runs:verdict.lessons")} items={verdict.lessonsForAgent} tone="accent" />
      </div>
    </div>
  );
}

function CriterionBar({
  i,
  label,
  description,
  rationale,
  score,
  weightShare,
  blocking,
  threshold,
}: {
  i: number;
  label: string;
  description: string;
  rationale: string;
  score: number;
  weightShare: number | null;
  blocking: boolean;
  threshold: number;
}) {
  const { t, f } = useI18n();
  const color = score >= threshold ? "var(--good-ink)" : score >= 5 ? "var(--warning)" : "var(--critical-ink)";
  const below = score < threshold;
  return (
    <li className="group">
      <div className="flex items-baseline justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2">
          {blocking && (
            <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-warning/30 bg-warning/10 px-1.5 py-px text-[10.5px] font-medium text-warning" title={t("runs:verdict.blockingHint")}>
              <OctagonAlert className="h-3 w-3" aria-hidden />
              <span className="sr-only sm:not-sr-only">{t("runs:verdict.blocking")}</span>
            </span>
          )}
          <span className="truncate text-[13px] font-medium text-ink-1" title={description || undefined} dir="ltr">
            {label}
          </span>
        </div>
        <div className="flex shrink-0 items-baseline gap-2">
          {weightShare !== null && <span className="text-[11px] tabular text-ink-4">{t("runs:verdict.weight", { share: f.percent(weightShare) })}</span>}
          <span className="num text-[14px] font-semibold tabular text-ink-1">{score.toFixed(1)}</span>
          {below && blocking && <span className="sr-only">{t("runs:verdict.belowBlocking")}</span>}
        </div>
      </div>
      <div className="relative mt-1.5 h-2 rounded-full bg-surface-3" dir="ltr" role="img" aria-label={`${label}: ${score.toFixed(1)} / 10`}>
        <motion.div
          className="absolute inset-y-0 left-0 rounded-full"
          style={{ background: color }}
          initial={{ width: 0 }}
          animate={{ width: `${Math.max(0, Math.min(10, score)) * 10}%` }}
          transition={{ delay: 0.04 * i, duration: 0.8, ease: [0.22, 1, 0.36, 1] }}
        />
        <span className="absolute -inset-y-1 w-0 border-s-2 border-dashed border-ink-2/80" style={{ left: `${threshold * 10}%` }} aria-hidden />
      </div>
      {rationale && (
        <p className="mt-1.5 line-clamp-2 text-[12px] leading-relaxed text-ink-3 group-hover:line-clamp-none" dir="auto">
          {rationale}
        </p>
      )}
    </li>
  );
}

function Findings({ icon, title, items, tone }: { icon: ReactNode; title: string; items: string[]; tone: "critical" | "warning" | "good" | "accent" }) {
  const { t } = useI18n();
  const border = { critical: "border-critical/25", warning: "border-warning/25", good: "border-good/25", accent: "border-accent-line" }[tone];
  return (
    <div className={cn("rounded-2xl border bg-surface-inset/40 p-4", items.length ? border : "border-line")}>
      <h4 className="mb-2.5 flex items-center gap-2 text-[13px] font-medium text-ink-1">
        {icon}
        {title}
        <span className="rounded-full bg-surface-3 px-1.5 text-[10.5px] tabular text-ink-2">{items.length}</span>
      </h4>
      {items.length === 0 ? (
        <p className="text-[12.5px] text-ink-4">{t("runs:verdict.none")}</p>
      ) : (
        <ul className="space-y-2">
          {items.map((x, i) => (
            <li key={i} className="flex gap-2 text-[13px] leading-relaxed text-ink-2" dir="auto">
              <span className="mt-[9px] h-1 w-1 shrink-0 rounded-full bg-ink-4" aria-hidden />
              <span className="min-w-0 break-words">{x}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Decisions({ decisions }: { decisions: Approval[] }) {
  const { t, f } = useI18n();
  return (
    <div className="mt-8">
      <h3 className="eyebrow mb-3 flex items-center gap-2">
        <Gavel className="h-3.5 w-3.5" aria-hidden />
        {t("runs:decisions.title")}
      </h3>
      {decisions.length === 0 ? (
        <p className="rounded-2xl border border-dashed border-line-strong px-4 py-4 text-[13px] text-ink-3">{t("runs:decisions.none")}</p>
      ) : (
        <ol className="space-y-3">
          {decisions.map((a) => (
            <li key={a.id} className={cn("rounded-2xl border p-4", a.status === "pending" ? "border-warning/35 bg-warning/[0.06]" : "border-line bg-surface-inset/40")}>
              <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2 text-[11.5px]">
                    <span className="rounded-full border border-line-strong px-2 py-px text-ink-2">{t(`approval.${a.type}` as MessageKey)}</span>
                    <StatusPill status={a.status} />
                    {a.payload?.escalation && <span className="rounded-full border border-critical/30 bg-critical/10 px-2 py-px text-critical-ink">{t("runs:decisions.escalation")}</span>}
                    <span className="text-ink-3">
                      {a.decidedAt ? (
                        <>
                          {t("runs:decisions.decided")} <RelativeTime date={a.decidedAt} />
                        </>
                      ) : (
                        <>
                          {t("runs:decisions.requested")} <RelativeTime date={a.createdAt} />
                        </>
                      )}
                    </span>
                  </div>
                  <div className="mt-2 text-[14px] font-medium leading-snug text-ink-1" dir="auto">
                    {a.title}
                  </div>
                  {a.amountUsd !== null && <div className="mt-1 text-[12.5px] text-ink-2">{f.usd(a.amountUsd)}</div>}
                  {a.decisionNote && (
                    <blockquote className="mt-2.5 border-s-2 border-accent-line ps-3 text-[13px] leading-relaxed text-ink-2" dir="auto">
                      <span className="eyebrow mb-1 block">{t("runs:decisions.note")}</span>
                      {a.decisionNote}
                    </blockquote>
                  )}
                </div>
                {a.status === "pending" && (
                  <ButtonLink href={`/approvals?id=${a.id}`} variant="primary" size="sm" className="shrink-0 self-start">
                    {t("runs:decisions.review")}
                    <ArrowUpRight className="h-3.5 w-3.5 rtl:-scale-x-100" aria-hidden />
                  </ButtonLink>
                )}
              </div>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

