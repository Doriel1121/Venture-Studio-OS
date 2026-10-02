"use client";

import { AlertTriangle, ArrowUpRight, CheckCircle2, Clock3, Loader2, PauseCircle, RotateCw, XCircle } from "lucide-react";
import Link from "next/link";
import { useI18n } from "@/i18n/client";
import type { MessageKey } from "@/i18n/translator";
import { AGENT_META } from "@/lib/agents";
import type { AgentEvent, AgentRole, RunDetail } from "@/lib/types";
import { useLive, type LivePulse } from "../live/live-provider";
import { AgentAvatar } from "../ui/domain";
import { cn } from "../ui/primitives";
import { formatDuration } from "./run-model";

/** No pulse or event for this long while running: tell the CEO, honestly, what that means. */
const STALE_MS = 3 * 60_000;
/** A pulse older than this no longer describes the current call. */
const PULSE_FRESH_MS = 90_000;

const humanize = (field: string) => field.replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase();

/**
 * "Is it really running?" A live line for the mission: which agent, what exactly it is producing right now (part 3
 * of 5, correcting 2 issues, Critic reviewing), how much it has written, for how long, and when the last sign of
 * life arrived. Paused, retrying and stopped missions say what happens next.
 */
export function RunLiveStatus({ run, events, now }: { run: RunDetail; events: AgentEvent[]; now: number }) {
  const { t, f, locale } = useI18n();
  const { pulses, state: conn, events: liveEvents } = useLive();
  const pulse = pulses.get(run.id) ?? null;
  const fresh = pulse && now - pulse.receivedAt < PULSE_FRESH_MS ? pulse : null;
  // Newest first: events streamed since the page loaded, then the ones it was rendered with.
  const lastEvent = liveEvents.find((e) => e.runId === run.id) ?? events.find((e) => e.runId === run.id) ?? events[0] ?? null;
  const lastSignal = Math.max(fresh?.receivedAt ?? 0, lastEvent ? new Date(lastEvent.createdAt).getTime() : 0);
  const sinceSignal = lastSignal ? now - lastSignal : null;
  const role = (fresh?.agentRole ?? (run.currentNode?.split(":")[0] as AgentRole | undefined)) || null;
  const pending = run.approvals.find((a) => a.status === "pending");
  const ago = (ms: number) => (ms < 60_000 ? t("runs:live.agoSeconds", { count: Math.max(1, Math.round(ms / 1000)) }) : t("runs:live.agoMinutes", { count: Math.round(ms / 60_000) }));

  let tone: "live" | "warning" | "critical" | "good" | "neutral" = "live";
  let icon = <Loader2 className="h-4 w-4 animate-spin" aria-hidden />;
  let headline: string;
  let detail: string | null = null;
  let action: React.ReactNode = null;

  if (run.status === "queued") {
    headline = t("runs:live.queued");
  } else if (run.status === "running") {
    headline = fresh ? stepText(fresh, t) : t("runs:live.preparing");
    if (fresh) {
      const parts: string[] = [];
      if (fresh.answerChars > 0) parts.push(t("runs:live.tokens", { tokens: f.number(Math.round(fresh.answerChars / 3.5)) }));
      else if (fresh.thinkingChars > 0) parts.push(t("runs:live.reasoning"));
      else if (fresh.phase === "waiting") parts.push(t("runs:live.waitingModel", { model: fresh.model.split(":").slice(1).join(":") || fresh.model }));
      if (fresh.thinkingChars > 0 && fresh.answerChars > 0) parts.push(t("runs:live.thinking", { tokens: f.number(Math.round(fresh.thinkingChars / 3.5)) }));
      parts.push(t("runs:live.forTime", { time: formatDuration(Math.max(0, now - new Date(fresh.startedAt).getTime()), locale) }));
      detail = parts.join(" · ");
    } else if (lastEvent) {
      detail = lastEvent.message;
    }
    if (sinceSignal !== null && sinceSignal > STALE_MS) {
      tone = "warning";
      icon = <AlertTriangle className="h-4 w-4" aria-hidden />;
      detail = t("runs:live.stale", { time: formatDuration(sinceSignal, locale) });
    }
  } else if (run.status === "paused") {
    tone = "warning";
    icon = <PauseCircle className="h-4 w-4" aria-hidden />;
    headline = pending ? t("runs:live.awaiting") : t("runs:live.paused");
    detail = pending ? `${pending.title} · ${t("runs:live.awaitingHint")}` : null;
    if (pending)
      action = (
        <Link href={`/approvals?id=${pending.id}`} className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full bg-warning/15 px-3.5 text-[12.5px] font-medium text-warning hover:bg-warning/25">
          {t("runs:live.review")}
          <ArrowUpRight className="h-3.5 w-3.5 rtl:-scale-x-100" aria-hidden />
        </Link>
      );
  } else if (run.status === "failed") {
    const retryAt = run.failure?.nextRetryAt ? new Date(run.failure.nextRetryAt).getTime() : null;
    if (retryAt && retryAt > now - 30_000) {
      tone = "warning";
      icon = <RotateCw className="h-4 w-4" aria-hidden />;
      headline = retryAt > now ? t("runs:live.retryingIn", { time: formatDuration(retryAt - now, locale) }) : t("runs:live.retryingNow");
      detail = run.failure?.title ?? null;
    } else {
      tone = "critical";
      icon = <XCircle className="h-4 w-4" aria-hidden />;
      headline = t("runs:live.stopped");
      detail = run.failure?.title ?? run.error;
    }
  } else if (run.status === "completed") {
    tone = "good";
    icon = <CheckCircle2 className="h-4 w-4" aria-hidden />;
    headline = t("runs:live.completed");
  } else {
    tone = "neutral";
    icon = <XCircle className="h-4 w-4" aria-hidden />;
    headline = t("runs:live.cancelled");
  }

  const color = role ? AGENT_META[role].color : "var(--accent)";
  const toneClass = {
    live: "border-accent-line bg-accent-soft/40",
    warning: "border-warning/35 bg-warning/10",
    critical: "border-critical/35 bg-critical/10",
    good: "border-good/30 bg-good/[0.07]",
    neutral: "border-line bg-surface-inset/50",
  }[tone];
  const iconClass = { live: "text-accent", warning: "text-warning", critical: "text-critical-ink", good: "text-good-ink", neutral: "text-ink-3" }[tone];
  const showRole = role && ["running", "paused", "queued"].includes(run.status);

  return (
    <div className={cn("relative flex flex-wrap items-center gap-x-4 gap-y-2 overflow-hidden rounded-2xl border px-4 py-3", toneClass)} role="status" aria-live="polite">
      {tone === "live" && <span className="live-sweep pointer-events-none absolute inset-y-0 start-0 w-1/3" style={{ background: `linear-gradient(90deg, transparent, color-mix(in oklab, ${color} 10%, transparent), transparent)` }} aria-hidden />}
      <div className="relative flex min-w-0 flex-1 items-center gap-3">
        {showRole ? <AgentAvatar role={role} size={34} active={run.status === "running"} /> : <span className={cn("grid h-8 w-8 place-items-center", iconClass)}>{icon}</span>}
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-2 text-[13.5px] font-medium text-ink-1">
            {showRole && <span className={iconClass}>{icon}</span>}
            {showRole && <span className="text-ink-2">{t(`agent.${role}` as MessageKey)} ·</span>}
            <span dir="auto">{headline}</span>
          </div>
          {fresh?.step?.kind === "part" && fresh.step.fields?.length && run.status === "running" ? (
            <div className="mt-1 flex flex-wrap gap-1">
              {fresh.step.fields.map((field) => (
                <span key={field} className="rounded-full bg-ink-1/[0.05] px-2 py-px text-[11px] text-ink-2">
                  {humanize(field)}
                </span>
              ))}
            </div>
          ) : null}
          {detail && (
            <div className="mt-0.5 line-clamp-2 text-[12px] leading-snug text-ink-3" dir="auto">
              {detail}
            </div>
          )}
        </div>
      </div>
      <div className="relative flex items-center gap-3">
        {["running", "queued"].includes(run.status) && sinceSignal !== null && (
          <span className="inline-flex items-center gap-1.5 text-[11.5px] text-ink-3" title={conn === "open" ? undefined : t("runs:live.offline")}>
            <span className={cn("h-1.5 w-1.5 rounded-full", conn !== "open" ? "bg-ink-4" : sinceSignal > STALE_MS ? "bg-warning" : "pulse-dot text-good-ink")} aria-hidden />
            <Clock3 className="h-3 w-3" aria-hidden />
            {t("runs:live.updated", { ago: ago(sinceSignal) })}
          </span>
        )}
        {action}
      </div>
    </div>
  );
}

function stepText(p: LivePulse, t: ReturnType<typeof useI18n>["t"]): string {
  switch (p.step?.kind) {
    case "part":
      return t("runs:live.step.part", { part: p.step.part ?? 1, parts: p.step.parts ?? 1 });
    case "revision":
      return t("runs:live.step.revision", { count: p.step.issues ?? 1 });
    case "review":
      return t("runs:live.step.review");
    case "draft":
      return t("runs:live.step.draft");
    default:
      return p.label;
  }
}
