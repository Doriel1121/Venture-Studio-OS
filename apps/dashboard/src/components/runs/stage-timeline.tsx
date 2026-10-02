"use client";

import { ArrowUpRight, CircleDashed, Clock3, FileText, GitBranch, RotateCcw } from "lucide-react";
import { motion } from "motion/react";
import Link from "next/link";
import { useI18n } from "@/i18n/client";
import type { MessageKey } from "@/i18n/translator";
import { AGENT_META } from "@/lib/agents";
import type { AgentEvent, Task } from "@/lib/types";
import { AgentAvatar, ScoreRing, StatusPill } from "../ui/domain";
import { cn } from "../ui/primitives";
import { STATE_COLOR, bestScore, formatDuration, pillStatus, taskState, type StageState, type StageView } from "./run-model";

export function StatePill({ state, className }: { state: StageState; className?: string }) {
  const { t } = useI18n();
  if (state === "skipped") {
    return (
      <span className={cn("inline-flex items-center gap-1.5 rounded-full border border-dashed border-line-strong px-2 py-0.5 text-[11.5px] font-medium text-ink-2", className)}>
        <CircleDashed className="h-3.5 w-3.5 text-ink-4" aria-hidden />
        {t("runs:state.skipped")}
      </span>
    );
  }
  if (state === "awaiting") {
    return <StatusPill status="paused" className={className} />;
  }
  return <StatusPill status={pillStatus(state)} className={className} />;
}

/** Attempts as pips: filled = used, hollow = remaining budget. */
function AttemptPips({ used, max, color }: { used: number; max: number; color: string }) {
  const n = Math.max(max, used);
  if (n === 0) return null;
  if (n > 4) return null;
  return (
    <span className="inline-flex items-center gap-1" aria-hidden>
      {Array.from({ length: n }, (_, i) => (
        <span key={i} className="h-1.5 w-2 rounded-full" style={{ background: i < used ? color : "var(--surface-3)" }} />
      ))}
    </span>
  );
}

export function StageTimeline({
  stages,
  selected,
  onSelect,
  threshold,
  liveLines,
}: {
  stages: StageView[];
  selected: { role: string; taskId: string | null };
  onSelect: (role: StageView["role"], taskId: string | null) => void;
  threshold: (role: StageView["role"]) => number;
  liveLines: Map<string, AgentEvent>;
}) {
  const { t, locale, dir } = useI18n();

  return (
    // Each card keeps a readable width (the old equal columns squeezed six stages into ~150px each and overflowed);
    // when the stages do not fit the row scrolls sideways instead.
    <ol
      className="relative grid gap-3 lg:snap-x lg:auto-cols-[minmax(232px,1fr)] lg:grid-flow-col lg:gap-4 lg:overflow-x-auto lg:px-1 lg:pb-3 lg:pt-1"
      aria-label={t("runs:timeline.label")}
    >
      {stages.map((s, i) => {
        const meta = AGENT_META[s.role];
        const next = stages[i + 1];
        const isSel = selected.role === s.role;
        const reached = s.state !== "queued" && s.state !== "skipped";
        const flowing = s.state === "completed" && next && next.state !== "queued" && next.state !== "skipped";
        const live = s.state === "running" || s.state === "in_review";
        const lastLine = liveLines.get(s.role);
        const artifact = s.artifacts[0];
        return (
          <motion.li
            key={s.role}
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.06 * i, duration: 0.55, ease: [0.22, 1, 0.36, 1] }}
            className="relative lg:snap-start"
          >
            {/* Connector to the next stage: vertical on mobile, horizontal on desktop. */}
            {next && (
              <>
                <span
                  className="absolute start-[37px] top-[72px] -bottom-3 w-[2px] rounded-full lg:hidden"
                  style={{ background: flowing ? `linear-gradient(to bottom, ${meta.color}, ${AGENT_META[next.role].color})` : "var(--line-strong)", opacity: flowing ? 0.8 : 0.6 }}
                  aria-hidden
                />
                <span
                  className="absolute top-[37px] hidden h-[2px] rounded-full lg:block"
                  style={{
                    insetInlineStart: 72,
                    insetInlineEnd: -18,
                    background: flowing ? `linear-gradient(to ${dir === "rtl" ? "left" : "right"}, ${meta.color}, ${AGENT_META[next.role].color})` : "repeating-linear-gradient(to right, var(--line-strong) 0 6px, transparent 6px 11px)",
                    opacity: flowing ? 0.75 : 1,
                  }}
                  aria-hidden
                />
              </>
            )}

            <div
              className={cn(
                "panel relative h-full p-4 transition-[border-color,box-shadow,transform] duration-300",
                isSel ? "ring-glow" : "hover:border-line-strong",
                !reached && "opacity-75",
              )}
              style={
                isSel
                  ? { borderColor: `color-mix(in oklab, ${meta.color} 45%, transparent)`, boxShadow: `var(--shadow-panel), 0 0 0 1px color-mix(in oklab, ${meta.color} 25%, transparent), 0 24px 60px -30px ${meta.color}` }
                  : s.state === "awaiting"
                    ? { borderColor: "color-mix(in oklab, var(--warning) 35%, transparent)" }
                    : undefined
              }
            >
              <button
                type="button"
                onClick={() => onSelect(s.role, s.tasks[s.tasks.length - 1]?.id ?? null)}
                className="absolute inset-0 z-0 rounded-[inherit]"
                aria-pressed={isSel}
                aria-label={t("runs:timeline.select", { agent: t(`agent.${s.role}` as MessageKey) })}
              />
              <div className="pointer-events-none relative z-[1]">
                <div className="flex items-start gap-3">
                  <span className="relative">
                    <AgentAvatar role={s.role} size={44} active={live} />
                    {s.state === "awaiting" && <span className="absolute -inset-1 rounded-full border-2 border-warning/80" aria-hidden />}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="eyebrow tabular">{String(i + 1).padStart(2, "0")}</div>
                    <div className="truncate font-display text-[15px] font-medium text-ink-1">{t(`agent.${s.role}` as MessageKey)}</div>
                    <div className="line-clamp-2 text-[11.5px] leading-snug text-ink-3">{t(`agentTitle.${s.role}` as MessageKey)}</div>
                  </div>
                </div>

                <div className="mt-3.5 flex flex-wrap items-center gap-2">
                  <StatePill state={s.state} />
                  {s.revisionRounds > 0 && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-surface-2 px-2 py-0.5 text-[11px] text-ink-2">
                      <RotateCcw className="h-3 w-3 rtl:-scale-x-100" aria-hidden />
                      {t("runs:timeline.rounds", { count: s.revisionRounds })}
                    </span>
                  )}
                </div>

                <div className="mt-3.5 flex items-center gap-3">
                <span className="flex shrink-0 flex-col items-center gap-1" title={s.unscored ? t("runs:score.notScoredHint") : undefined}>
                  <ScoreRing score={s.bestScore} threshold={threshold(s.role)} size={46} />
                  {s.unscored && <span className="text-[10.5px] font-medium leading-none text-warning">{t("runs:score.notScored")}</span>}
                </span>
                <dl className="grid min-w-0 flex-1 gap-y-1.5 text-[11.5px]">
                  <div className="flex items-center justify-between gap-2">
                    <dt className="text-ink-4">{t("runs:timeline.attempts")}</dt>
                    <dd className="flex items-center gap-1.5 text-ink-1">
                      <span className="tabular">
                        {s.attemptsUsed}/{s.attemptsMax}
                      </span>
                      <AttemptPips used={s.attemptsUsed} max={s.attemptsMax} color={meta.color} />
                    </dd>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <dt className="text-ink-4">{t("runs:timeline.duration")}</dt>
                    <dd className="flex items-center gap-1 tabular text-ink-1">
                      <Clock3 className="h-3 w-3 text-ink-3" aria-hidden />
                      {s.durationMs === null ? "—" : formatDuration(s.durationMs, locale)}
                    </dd>
                  </div>
                </dl>
                </div>

                {live && lastLine && (
                  <p className="mt-3 line-clamp-2 rounded-lg border border-line bg-surface-inset/60 px-2.5 py-1.5 text-[11.5px] leading-snug text-ink-2" dir="auto">
                    <span className="pulse-dot me-1.5 align-middle" style={{ color: STATE_COLOR[s.state], width: 6, height: 6 }} aria-hidden />
                    {lastLine.message}
                  </p>
                )}
              </div>

              {s.tasks.length > 1 && (
                <ul className="relative z-[1] mt-3.5 space-y-1 border-t border-line pt-3">
                  <li className="eyebrow mb-1.5 flex items-center gap-1.5">
                    <GitBranch className="h-3 w-3" aria-hidden />
                    {t("runs:timeline.workItems", { count: s.tasks.length })}
                  </li>
                  {s.tasks.map((task) => (
                    <WorkItem key={task.id} task={task} active={selected.taskId === task.id} onClick={() => onSelect(s.role, task.id)} threshold={threshold(s.role)} />
                  ))}
                </ul>
              )}

              {artifact && (
                <Link
                  href={`/artifacts/${artifact.id}`}
                  className="relative z-[1] mt-3.5 flex min-h-10 items-center gap-2 rounded-xl border border-line bg-surface-inset/50 px-3 text-[12px] text-ink-2 transition-colors hover:border-accent-line hover:text-ink-1"
                >
                  <FileText className="h-3.5 w-3.5 shrink-0 text-ink-3" aria-hidden />
                  <span className="min-w-0 flex-1 truncate">{t(`artifact.${artifact.type}` as MessageKey)}</span>
                  <span className="tabular text-ink-3">v{artifact.version}</span>
                  <ArrowUpRight className="h-3.5 w-3.5 shrink-0 text-ink-4 rtl:-scale-x-100" aria-hidden />
                </Link>
              )}
            </div>
          </motion.li>
        );
      })}
    </ol>
  );
}

function WorkItem({ task, active, onClick, threshold }: { task: Task; active: boolean; onClick: () => void; threshold: number }) {
  const { t } = useI18n();
  const state = taskState(task);
  const score = bestScore(task.reviews ?? []);
  return (
    <li>
      <button
        type="button"
        onClick={onClick}
        aria-pressed={active}
        className={cn(
          "flex min-h-10 w-full items-center gap-2 rounded-lg px-2 py-1.5 text-start text-[12px] transition-colors",
          active ? "bg-accent-soft text-ink-1" : "text-ink-2 hover:bg-ink-1/[0.04]",
        )}
      >
        <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: STATE_COLOR[state] }} aria-hidden />
        <span className="min-w-0 flex-1 truncate" dir="auto">
          {task.title.replace(/^[^:]+:\s*/, "")}
        </span>
        <span className="sr-only">{t(`runs:state.${state}` as MessageKey)}</span>
        <span className="tabular text-[11px] text-ink-3" style={score !== null && score < threshold ? { color: "var(--warning)" } : undefined}>
          {score === null ? "—" : score.toFixed(1)}
        </span>
      </button>
    </li>
  );
}
