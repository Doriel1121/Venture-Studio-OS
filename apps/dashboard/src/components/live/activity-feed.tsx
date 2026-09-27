"use client";

import { AnimatePresence, motion } from "motion/react";
import { Activity, CheckCircle2, CircleDollarSign, FlaskConical, GitPullRequest, Hand, OctagonX, Rocket, ShieldAlert, ShieldCheck, Sparkles, Zap } from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";
import { useI18n } from "@/i18n/client";
import { AGENT_META } from "@/lib/agents";
import type { AgentEvent } from "@/lib/types";
import { RelativeTime } from "../ui/domain";
import { Toggle } from "../ui/interactive";
import { EmptyState, cn } from "../ui/primitives";
import { useLive } from "./live-provider";

const ICONS: Record<string, typeof Activity> = {
  "run.queued": Rocket,
  "run.completed": CheckCircle2,
  "run.failed": OctagonX,
  "run.cancelled": OctagonX,
  "stage.started": Sparkles,
  "stage.completed": CheckCircle2,
  "review.passed": ShieldCheck,
  "review.failed": ShieldAlert,
  "approval.requested": Hand,
  "approval.approved": CheckCircle2,
  "approval.rejected": OctagonX,
  "budget.exceeded": CircleDollarSign,
  "llm.call": CircleDollarSign,
  "qa.failed": FlaskConical,
  "actions.completed": Zap,
  "action.succeeded": Zap,
  "action.failed": OctagonX,
  "action.denied": ShieldAlert,
  "change.recorded": GitPullRequest,
};

/**
 * Live activity stream. Merges server-rendered history with SSE events; optionally scoped
 * to a product or a run. Model calls are hidden by default (they are noisy).
 */
export function ActivityFeed({ productId, runId, limit = 30, className, emptyTitle, emptyHint }: { productId?: string; runId?: string; limit?: number; className?: string; emptyTitle: string; emptyHint?: string }) {
  const { t } = useI18n();
  const { events } = useLive();
  const [calls, setCalls] = useState(false);
  const list = useMemo(
    () =>
      events
        .filter((e) => (!productId || e.productId === productId) && (!runId || e.runId === runId) && (calls || e.type !== "llm.call"))
        .slice(0, limit),
    [events, productId, runId, calls, limit],
  );

  return (
    <div className={className}>
      <div className="mb-3 flex justify-end">
        <Toggle checked={calls} onChange={setCalls} label={<span className="text-[12px]">{t("command:activity.includeCalls")}</span>} />
      </div>
      {list.length === 0 ? (
        <EmptyState icon={<Activity className="h-5 w-5" />} title={emptyTitle} hint={emptyHint} />
      ) : (
        <ol className="relative space-y-1">
          <span className="absolute inset-y-2 start-[15px] w-px bg-line" aria-hidden />
          <AnimatePresence initial={false}>
            {list.map((e) => (
              <motion.li key={e.id} layout initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} className="relative flex gap-3 rounded-xl px-1 py-2">
                <EventIcon event={e} />
                <div className="min-w-0 flex-1">
                  <p className={cn("text-[13px] leading-snug", e.type === "llm.call" ? "text-ink-3" : "text-ink-2")}>
                    {e.runId ? (
                      <Link href={`/runs/${e.runId}`} className="hover:text-ink-1">
                        {e.message}
                      </Link>
                    ) : (
                      e.message
                    )}
                  </p>
                  <RelativeTime date={e.createdAt} className="text-[11px]" />
                </div>
              </motion.li>
            ))}
          </AnimatePresence>
        </ol>
      )}
    </div>
  );
}

function EventIcon({ event }: { event: AgentEvent }) {
  const Icon = ICONS[event.type] ?? Activity;
  const color = event.agentRole ? AGENT_META[event.agentRole].color : "var(--accent)";
  const tone =
    event.type.endsWith("failed") || event.type === "action.denied" || event.type === "approval.rejected" || event.type === "budget.exceeded"
      ? "var(--critical-ink)"
      : event.type === "approval.requested"
        ? "var(--warning)"
        : event.type.endsWith("completed") || event.type.endsWith("passed") || event.type === "approval.approved"
          ? "var(--good-ink)"
          : "var(--ink-2)";
  return (
    <span className="relative z-10 grid h-[30px] w-[30px] shrink-0 place-items-center rounded-full border bg-surface-1" style={{ borderColor: `color-mix(in oklab, ${color} 45%, transparent)` }}>
      <Icon className="h-3.5 w-3.5" style={{ color: tone }} />
    </span>
  );
}
