"use client";

import { AnimatePresence, motion } from "motion/react";
import { Activity, CheckCircle2, CircleDollarSign, Hand, OctagonX, Rocket, ShieldAlert, ShieldCheck, SkipForward, Sparkles, Wand2 } from "lucide-react";
import { useMemo, useState } from "react";
import { useI18n } from "@/i18n/client";
import type { MessageKey } from "@/i18n/translator";
import { AGENT_META } from "@/lib/agents";
import type { AgentEvent, AgentRole } from "@/lib/types";
import { useLive } from "../live/live-provider";
import { RelativeTime } from "../ui/domain";
import { Toggle } from "../ui/interactive";
import { EmptyState, cn } from "../ui/primitives";

const ICONS: Record<string, typeof Activity> = {
  "run.queued": Rocket,
  "run.completed": CheckCircle2,
  "run.failed": OctagonX,
  "run.cancelled": OctagonX,
  "stage.started": Sparkles,
  "stage.completed": CheckCircle2,
  "stage.skipped": SkipForward,
  "agent.acting": Wand2,
  "review.passed": ShieldCheck,
  "review.failed": ShieldAlert,
  "approval.requested": Hand,
  "approval.approved": CheckCircle2,
  "approval.rejected": OctagonX,
  "budget.exceeded": CircleDollarSign,
  "llm.call": CircleDollarSign,
};

/**
 * The mission's activity: server history for this run merged with live SSE events
 * (the shared ActivityFeed only sees the global recent window, so older runs would look empty).
 */
export function RunActivity({ runId, initial }: { runId: string; initial: AgentEvent[] }) {
  const { t } = useI18n();
  const { events } = useLive();
  const [calls, setCalls] = useState(false);
  const [role, setRole] = useState<AgentRole | "all">("all");

  const merged = useMemo(() => {
    const byId = new Map<number, AgentEvent>();
    for (const e of initial) byId.set(e.id, e);
    for (const e of events) if (e.runId === runId) byId.set(e.id, e);
    return [...byId.values()].sort((a, b) => b.id - a.id);
  }, [initial, events, runId]);

  const roles = useMemo(() => [...new Set(merged.map((e) => e.agentRole).filter(Boolean) as AgentRole[])].sort((a, b) => AGENT_META[a].order - AGENT_META[b].order), [merged]);
  const list = merged.filter((e) => (calls || e.type !== "llm.call") && (role === "all" || e.agentRole === role)).slice(0, 80);

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="-mx-1 flex gap-1.5 overflow-x-auto px-1">
          {(["all", ...roles] as const).map((r) => (
            <button
              key={r}
              onClick={() => setRole(r)}
              aria-pressed={role === r}
              className={cn(
                "inline-flex min-h-8 shrink-0 items-center gap-1.5 rounded-full border px-2.5 text-[12px] transition-colors",
                role === r ? "border-line-strong bg-surface-3 text-ink-1" : "border-line text-ink-3 hover:text-ink-1",
              )}
            >
              {r !== "all" && <span className="h-2 w-2 rounded-full" style={{ background: AGENT_META[r].color }} aria-hidden />}
              {r === "all" ? t("runs:activity.all") : t(`agent.${r}` as MessageKey)}
            </button>
          ))}
        </div>
        <Toggle checked={calls} onChange={setCalls} label={<span className="text-[12px]">{t("runs:activity.calls")}</span>} />
      </div>
      {list.length === 0 ? (
        <EmptyState icon={<Activity className="h-5 w-5" />} title={t("runs:activity.empty")} hint={t("runs:activity.emptyHint")} />
      ) : (
        <ol className="relative space-y-1">
          <span className="absolute inset-y-2 start-[15px] w-px bg-line" aria-hidden />
          <AnimatePresence initial={false}>
            {list.map((e) => {
              const Icon = ICONS[e.type] ?? Activity;
              const color = e.agentRole ? AGENT_META[e.agentRole].color : "var(--accent)";
              const tone =
                e.type.endsWith("failed") || e.type === "approval.rejected" || e.type === "budget.exceeded"
                  ? "var(--critical-ink)"
                  : e.type === "approval.requested"
                    ? "var(--warning)"
                    : e.type.endsWith("completed") || e.type.endsWith("passed") || e.type === "approval.approved"
                      ? "var(--good-ink)"
                      : "var(--ink-2)";
              return (
                <motion.li key={e.id} layout initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} className="relative flex gap-3 rounded-xl px-1 py-2">
                  <span className="relative z-10 grid h-[30px] w-[30px] shrink-0 place-items-center rounded-full border bg-surface-1" style={{ borderColor: `color-mix(in oklab, ${color} 45%, transparent)` }}>
                    <Icon className="h-3.5 w-3.5" style={{ color: tone }} aria-hidden />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className={cn("break-words text-[13px] leading-snug", e.type === "llm.call" ? "text-ink-3" : "text-ink-2")} dir="auto">
                      {e.message}
                    </p>
                    <div className="mt-0.5 flex items-center gap-2 text-[11px]">
                      {e.agentRole && <span className="text-ink-3">{t(`agent.${e.agentRole}` as MessageKey)}</span>}
                      <RelativeTime date={e.createdAt} />
                    </div>
                  </div>
                </motion.li>
              );
            })}
          </AnimatePresence>
        </ol>
      )}
    </div>
  );
}
