"use client";

import { ArrowLeft, ArrowUpRight, CircleDollarSign, Clapperboard, FileText, Hammer, OctagonAlert, OctagonX, Quote, Rocket, RotateCw, TrendingUp } from "lucide-react";
import { motion } from "motion/react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState, useTransition, type ReactNode } from "react";
import { cancelRun, retryRun } from "@/app/actions";
import { useI18n } from "@/i18n/client";
import type { MessageKey } from "@/i18n/translator";
import type { AgentEvent, AgentInfo, AgentRole, RunDetail } from "@/lib/types";
import { RecordingGallery } from "../media/recording-player";
import type { Asset } from "../media/types";
import { useShell } from "../shell/shell-context";
import { AgentAvatar, RelativeTime, ScoreRing, StatusPill } from "../ui/domain";
import { Dialog, useToast } from "../ui/interactive";
import { Button, EmptyState, Meter, Panel, cn } from "../ui/primitives";
import { RunFailureCard } from "./run-failure";
import { RunActivity } from "./run-activity";
import { RunLiveStatus } from "./run-live-status";
import { CodeDelivery } from "./code-delivery";
import { BuildProgress } from "./build-progress";
import { ACTIVE_RUN, DEFAULT_COST_CAP, formatDuration, stagesOf, type StageView } from "./run-model";
import { ReviewTheater } from "./review-theater";
import { StageTimeline } from "./stage-timeline";

const rise = (i: number) => ({ initial: { opacity: 0, y: 14 }, animate: { opacity: 1, y: 0 }, transition: { delay: 0.05 * i, duration: 0.6, ease: [0.22, 1, 0.36, 1] as const } });

function defaultSelection(stages: StageView[]): { role: AgentRole | null; taskId: string | null } {
  const urgent = stages.find((s) => ["awaiting", "failed", "in_review", "running"].includes(s.state));
  const pick = urgent ?? [...stages].reverse().find((s) => s.tasks.length > 0) ?? stages[0];
  if (!pick) return { role: null, taskId: null };
  const task = pick.tasks.find((t) => ["awaiting_approval", "failed", "in_review", "running"].includes(t.status)) ?? pick.tasks[pick.tasks.length - 1];
  return { role: pick.role, taskId: task?.id ?? null };
}

export function MissionDetail({ run, agents, events, recordings, renderedAt }: { run: RunDetail; agents: AgentInfo[]; events: AgentEvent[]; recordings: Asset[] | null; renderedAt: number }) {
  const { t, f, locale } = useI18n();
  const { ventures } = useShell();
  const active = ACTIVE_RUN.has(run.status);
  const [now, setNow] = useState(renderedAt);
  // Ticks while the mission can still change (also counts down an automatic retry of a failed run).
  useEffect(() => {
    if (!active && !(run.status === "failed" && run.failure?.nextRetryAt)) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [active, run.status, run.failure?.nextRetryAt]);

  const stages = useMemo(() => stagesOf(run, now), [run, now]);
  const [sel, setSel] = useState(() => defaultSelection(stagesOf(run, renderedAt)));
  const selectedStage = stages.find((s) => s.role === sel.role) ?? null;
  const agentOf = (role: AgentRole) => agents.find((a) => a.role === role) ?? null;
  const threshold = (role: AgentRole) => agentOf(role)?.rubric.passThreshold ?? 7.5;

  // Latest "what is the agent doing" line per role, from this run's events.
  const liveLines = useMemo(() => {
    const m = new Map<string, AgentEvent>();
    for (const e of events) if (e.agentRole && e.type !== "llm.call" && !m.has(e.agentRole)) m.set(e.agentRole, e);
    return m;
  }, [events]);

  const venture = ventures.find((v) => v.id === run.productId);
  const cap = run.input?.costLimitUsd ?? DEFAULT_COST_CAP;
  const reviewed = run.tasks.filter((x) => x.reviews?.length);
  const firstPass = reviewed.length ? reviewed.filter((x) => x.reviews.some((r) => r.passed && r.attempt === 1 && (r.round ?? 0) === 0)).length / reviewed.length : null;
  const scores = stages.map((s) => s.bestScore).filter((x): x is number => x !== null);
  const avgScore = scores.length ? scores.reduce((a, b) => a + b, 0) / scores.length : null;
  const totalAttempts = run.tasks.reduce((s, x) => s + x.attempts, 0);
  const done = stages.filter((s) => s.state === "completed").length;
  const startMs = run.startedAt ? new Date(run.startedAt).getTime() : null;
  const elapsed = startMs === null ? null : (run.finishedAt ? new Date(run.finishedAt).getTime() : active ? now : new Date(run.updatedAt).getTime()) - startMs;
  const pending = run.approvals.filter((a) => a.status === "pending");
  const GraphIcon = run.graph === "growth" ? TrendingUp : run.graph === "release" ? Rocket : Hammer;
  // QA recordings belong to missions that ship code; a growth mission only shows them if some exist.
  const showRecordings = run.graph !== "growth" || (recordings?.length ?? 0) > 0;

  return (
    <div className="space-y-6 lg:space-y-8">
      <motion.div {...rise(0)}>
        <Link href="/runs" className="inline-flex min-h-10 items-center gap-1.5 text-[13px] text-ink-3 hover:text-ink-1">
          <ArrowLeft className="h-4 w-4 rtl:-scale-x-100" aria-hidden />
          {t("runs:detail.back")}
        </Link>
      </motion.div>

      {/* ─── Header ─── */}
      <motion.section {...rise(1)} className="panel ring-glow relative overflow-hidden p-5 sm:p-7">
        <div className="relative grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px] lg:gap-10">
          <div className="min-w-0">
            <div className="eyebrow mb-3 flex flex-wrap items-center gap-2">
              <span>{t("runs:detail.eyebrow")}</span>
              <span className="text-ink-4">/</span>
              {venture ? (
                <Link href={`/ventures/${venture.id}`} className="hover:text-ink-1">
                  {venture.name}
                </Link>
              ) : (
                <span>—</span>
              )}
            </div>
            <h1 className="font-display text-[24px] font-medium leading-[1.15] tracking-tight text-ink-1 sm:text-[30px]" dir="auto">
              {t("runs:detail.title", { graph: t(`graph.${run.graph}` as MessageKey) })}
              {venture && <span className="text-ink-3"> · {venture.name}</span>}
            </h1>
            <MissionBrief goal={run.goal} />
            <div className="mt-4 flex flex-wrap items-center gap-2 text-[12.5px]">
              <StatusPill status={run.status} />
              <span className="inline-flex items-center gap-1.5 rounded-full border border-line-strong px-2 py-0.5 text-ink-2">
                <GraphIcon className="h-3.5 w-3.5" aria-hidden />
                {t("runs:detail.workflow", { graph: t(`graph.${run.graph}` as MessageKey) })}
              </span>
              <span className="text-ink-3">
                {t("runs:detail.started")} {run.startedAt ? <RelativeTime date={run.startedAt} /> : "—"}
              </span>
              {run.finishedAt && (
                <span className="text-ink-3">
                  · {t("runs:detail.finished")} <RelativeTime date={run.finishedAt} />
                </span>
              )}
            </div>
            <div className="mt-4">
              <RunLiveStatus run={run} events={events} now={now} />
            </div>
            {run.input?.options?.instructions && (
              <div className="mt-5 flex gap-3 rounded-2xl border border-line bg-surface-inset/50 p-4 text-[13.5px] leading-relaxed text-ink-2">
                <Quote className="h-4 w-4 shrink-0 text-ink-4 rtl:-scale-x-100" aria-hidden />
                <div className="min-w-0">
                  <div className="eyebrow mb-1">{t("runs:detail.instructions")}</div>
                  <p dir="auto" className="break-words">
                    {run.input.options.instructions}
                  </p>
                </div>
              </div>
            )}
            <div className="mt-5 flex flex-wrap gap-2">
              <RunActions runId={run.id} status={run.status} />
              {pending[0] && (
                <Link
                  href={`/approvals?id=${pending[0].id}`}
                  className="inline-flex h-10 items-center gap-2 rounded-full border border-warning/35 bg-warning/10 px-4 text-sm font-medium text-warning hover:bg-warning/15"
                >
                  {t("runs:detail.awaitingYou", { count: pending.length })}
                  <ArrowUpRight className="h-4 w-4 rtl:-scale-x-100" aria-hidden />
                </Link>
              )}
            </div>
          </div>

          <div className="space-y-4 rounded-2xl border border-line bg-surface-inset/60 p-4 sm:p-5">
            <div>
              <div className="flex items-center justify-between text-[12px] text-ink-3">
                <span className="flex items-center gap-1.5">
                  <CircleDollarSign className="h-3.5 w-3.5" aria-hidden />
                  {t("runs:detail.spend")}
                </span>
                <span className="tabular">{f.percent(cap > 0 ? run.spentUsd / cap : 0)}</span>
              </div>
              <div className="mt-2 flex items-baseline gap-1.5">
                <span className="num text-[28px] font-semibold leading-none text-ink-1">{f.usd(run.spentUsd)}</span>
                <span className="text-[12.5px] text-ink-3">{t("runs:detail.ofCap", { cap: f.usd(cap) })}</span>
              </div>
              <Meter value={run.spentUsd} max={cap} className="mt-3" />
            </div>
            <div className="grid grid-cols-2 gap-3 border-t border-line pt-4">
              <Stat label={t("runs:detail.stages")} value={`${done}/${stages.length}`} />
              <Stat label={t("runs:detail.elapsed")} value={elapsed === null ? "—" : formatDuration(elapsed, locale)} />
              <Stat label={t("runs:detail.attempts")} value={f.number(totalAttempts)} />
              <Stat label={t("runs:detail.firstPass")} value={firstPass === null ? "—" : f.percent(firstPass)} />
            </div>
            <div className="flex items-center gap-3 border-t border-line pt-4">
              <ScoreRing score={avgScore} size={48} />
              <div className="text-[12px] leading-snug text-ink-3">
                <div className="text-[13px] font-medium text-ink-1">{t("runs:detail.avgScore")}</div>
                {t("runs:detail.avgScoreHint")}
              </div>
            </div>
          </div>
        </div>

        {run.status === "failed" && run.failure ? (
          <div className="relative mt-6">
            <RunFailureCard run={run} />
          </div>
        ) : (
          run.error && (
            <div className="relative mt-6 flex items-start gap-3 rounded-2xl border border-critical/35 bg-critical/10 p-4" role="alert">
              <OctagonAlert className="mt-0.5 h-4 w-4 shrink-0 text-critical-ink" aria-hidden />
              <div className="min-w-0">
                <div className="text-[13.5px] font-medium text-critical-ink">{t("runs:detail.errorTitle")}</div>
                <p className="mt-1 break-words font-mono text-[12.5px] leading-relaxed text-ink-2" dir="ltr">
                  {run.error}
                </p>
              </div>
            </div>
          )
        )}
      </motion.section>

      {/* ─── Stage timeline ─── */}
      <motion.section {...rise(2)}>
        <div className="mb-4 flex items-end justify-between gap-4">
          <div>
            <div className="eyebrow mb-1.5">{t("runs:timeline.eyebrow")}</div>
            <h2 className="font-display text-[19px] font-medium tracking-tight text-ink-1">{t("runs:timeline.title")}</h2>
          </div>
          <p className="hidden text-[12.5px] text-ink-3 sm:block">{t("runs:timeline.hint")}</p>
        </div>
        {stages.length === 0 ? (
          <EmptyState title={t("runs:timeline.empty")} />
        ) : (
          <StageTimeline stages={stages} selected={{ role: sel.role ?? "", taskId: sel.taskId }} onSelect={(role, taskId) => setSel({ role, taskId })} threshold={threshold} liveLines={liveLines} />
        )}
      </motion.section>

      {selectedStage && (
        <motion.div {...rise(3)} id="theater">
          <ReviewTheater stage={selectedStage} taskId={sel.taskId} onSelectTask={(taskId) => setSel({ role: selectedStage.role, taskId })} agent={agentOf(selectedStage.role)} />
        </motion.div>
      )}

      {run.graph !== "growth" && run.artifacts.some((a) => a.type === "code_change") && (
        <motion.div {...rise(3)} id="delivery" className="grid items-start gap-6 xl:grid-cols-12">
          <div className="xl:col-span-7">
            <CodeDelivery runId={run.id} />
          </div>
          <div className="xl:col-span-5">
            <BuildProgress productId={run.productId} ventureName={venture?.name ?? ""} active={active} />
          </div>
        </motion.div>
      )}

      <div className="grid items-start gap-6 xl:grid-cols-12">
        <motion.div {...rise(4)} className="xl:col-span-7">
          <Panel
            eyebrow={
              <span className="flex items-center gap-2">
                {active && <span className="pulse-dot text-good-ink" style={{ width: 6, height: 6 }} aria-hidden />}
                {t("runs:activity.eyebrow")}
              </span>
            }
            title={t("runs:activity.title")}
            bodyClassName="max-h-[560px] overflow-y-auto"
          >
            <RunActivity runId={run.id} initial={events} />
          </Panel>
        </motion.div>
        <motion.div {...rise(5)} className="xl:col-span-5">
          <Panel eyebrow={t("runs:artifacts.eyebrow")} title={t("runs:artifacts.title")}>
            {run.artifacts.length === 0 ? (
              <EmptyState icon={<FileText className="h-5 w-5" />} title={t("runs:artifacts.empty")} hint={t("runs:artifacts.emptyHint")} />
            ) : (
              <ul className="space-y-2.5">
                {run.artifacts.map((a) => {
                  const role = run.tasks.find((x) => x.id === a.taskId)?.agentRole;
                  return (
                    <li key={a.id}>
                      <Link href={`/artifacts/${a.id}`} className="group flex items-center gap-3 rounded-2xl border border-line bg-surface-inset/50 p-3.5 transition-colors hover:border-accent-line hover:bg-accent-soft">
                        {role ? <AgentAvatar role={role} size={34} /> : <FileText className="h-5 w-5 text-ink-3" />}
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2 text-[11px] text-ink-3">
                            <span>{t(`artifact.${a.type}` as MessageKey)}</span>
                            <span className="tabular">· v{a.version}</span>
                          </div>
                          <div className="mt-1 line-clamp-2 text-[13.5px] font-medium leading-snug text-ink-1" dir="auto">
                            {a.metadata?.summaryTitle ?? a.title}
                          </div>
                        </div>
                        {typeof a.metadata?.weightedScore === "number" && <ScoreRing score={a.metadata.weightedScore} size={38} threshold={role ? threshold(role) : 7.5} />}
                        <ArrowUpRight className="h-4 w-4 shrink-0 text-ink-4 transition-colors group-hover:text-accent rtl:-scale-x-100" aria-hidden />
                      </Link>
                    </li>
                  );
                })}
              </ul>
            )}
          </Panel>
        </motion.div>
      </div>

      {showRecordings && (
        <motion.div {...rise(6)} id="recordings">
          <Panel
            eyebrow={
              <span className="flex items-center gap-2">
                <Clapperboard className="h-3.5 w-3.5" aria-hidden />
                {t("runs:rec.eyebrow")}
              </span>
            }
            title={t("runs:rec.title")}
          >
            <p className="-mt-1 mb-5 max-w-[70ch] text-[13px] leading-relaxed text-ink-3">{t("runs:rec.subtitle")}</p>
            <RecordingGallery assets={recordings} />
          </Panel>
        </motion.div>
      )}
    </div>
  );
}

/** The mission's goal is a full brief (problem, audience, constraints): two lines, expandable. */
function MissionBrief({ goal }: { goal: string }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const long = goal.length > 180;
  return (
    <div className="mt-2.5 max-w-[80ch]">
      <div className="eyebrow mb-1">{t("runs:detail.brief")}</div>
      <p dir="auto" className={cn("text-[13.5px] leading-relaxed text-ink-2", !open && long && "line-clamp-2")}>
        {goal}
      </p>
      {long && (
        <button type="button" onClick={() => setOpen((v) => !v)} className="mt-1 text-[12.5px] font-medium text-accent hover:underline">
          {open ? t("runs:detail.showLess") : t("runs:detail.showMore")}
        </button>
      )}
    </div>
  );
}

function Stat({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div>
      <div className="text-[11.5px] text-ink-3">{label}</div>
      <div className="num mt-1 text-[17px] font-semibold tabular text-ink-1">{value}</div>
    </div>
  );
}

function RunActions({ runId, status }: { runId: string; status: string }) {
  const { t } = useI18n();
  const toast = useToast();
  const router = useRouter();
  const [confirm, setConfirm] = useState(false);
  const [busy, start] = useTransition();

  const run = (kind: "cancel" | "retry") =>
    start(async () => {
      const res = kind === "cancel" ? await cancelRun(runId) : await retryRun(runId);
      if (res.ok) {
        toast({ title: kind === "cancel" ? t("runs:actions.cancelled") : t("runs:actions.retried"), tone: kind === "cancel" ? "default" : "good" });
        setConfirm(false);
        router.refresh();
      } else {
        toast({ title: t("runs:actions.failed"), body: res.error, tone: "critical" });
      }
    });

  return (
    <>
      {ACTIVE_RUN.has(status) && (
        <Button variant="danger" onClick={() => setConfirm(true)} disabled={busy}>
          <OctagonX className="h-4 w-4" aria-hidden />
          {t("runs:actions.cancel")}
        </Button>
      )}
      {status === "failed" && (
        <Button variant="primary" onClick={() => run("retry")} disabled={busy}>
          <RotateCw className={cn("h-4 w-4", busy && "animate-spin")} aria-hidden />
          {busy ? t("runs:actions.retrying") : t("runs:actions.retry")}
        </Button>
      )}
      <Dialog
        open={confirm}
        onClose={() => setConfirm(false)}
        title={t("runs:actions.confirmTitle")}
        description={t("runs:actions.confirmBody")}
        size="sm"
        footer={
          <>
            <Button variant="ghost" onClick={() => setConfirm(false)} data-autofocus>
              {t("runs:actions.keep")}
            </Button>
            <Button variant="danger" onClick={() => run("cancel")} disabled={busy}>
              {busy ? t("runs:actions.cancelling") : t("runs:actions.confirm")}
            </Button>
          </>
        }
      >
        <p className="text-[13.5px] leading-relaxed text-ink-2">{t("runs:actions.confirmDetail")}</p>
      </Dialog>
    </>
  );
}

