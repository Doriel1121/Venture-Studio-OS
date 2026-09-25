"use client";

import { AlertTriangle, CheckCircle2, CircleDashed, Clock3, Hand, Loader2, OctagonX, PauseCircle, XCircle } from "lucide-react";
import type { ReactNode } from "react";
import { useI18n } from "@/i18n/client";
import type { MessageKey } from "@/i18n/translator";
import { AGENT_META } from "@/lib/agents";
import type { AgentRole } from "@/lib/types";
import { cn } from "./primitives";

type StatusKind = "queued" | "running" | "paused" | "completed" | "failed" | "cancelled" | "in_review" | "awaiting_approval" | "rejected" | "pending" | "approved" | "expired";

const STATUS: Record<StatusKind, { icon: typeof CheckCircle2; color: string; spin?: boolean }> = {
  queued: { icon: CircleDashed, color: "var(--ink-3)" },
  running: { icon: Loader2, color: "var(--accent)", spin: true },
  in_review: { icon: Loader2, color: "var(--agent-critic)", spin: true },
  paused: { icon: Hand, color: "var(--warning)" },
  awaiting_approval: { icon: Hand, color: "var(--warning)" },
  pending: { icon: Clock3, color: "var(--warning)" },
  completed: { icon: CheckCircle2, color: "var(--good-ink)" },
  approved: { icon: CheckCircle2, color: "var(--good-ink)" },
  failed: { icon: OctagonX, color: "var(--critical-ink)" },
  rejected: { icon: XCircle, color: "var(--critical-ink)" },
  cancelled: { icon: PauseCircle, color: "var(--ink-3)" },
  expired: { icon: PauseCircle, color: "var(--ink-3)" },
};

/** Status is always icon + label, never color alone. */
export function StatusPill({ status, className, compact }: { status: string; className?: string; compact?: boolean }) {
  const { t } = useI18n();
  const s = STATUS[status as StatusKind] ?? { icon: AlertTriangle, color: "var(--ink-3)" };
  const Icon = s.icon;
  return (
    <span
      className={cn("inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11.5px] font-medium", className)}
      style={{ color: "var(--ink-1)", borderColor: `color-mix(in oklab, ${s.color} 35%, transparent)`, background: `color-mix(in oklab, ${s.color} 10%, transparent)` }}
    >
      <Icon className={cn("h-3.5 w-3.5 shrink-0", s.spin && "animate-spin")} style={{ color: s.color }} aria-hidden />
      {!compact && t(`status.${status}` as MessageKey)}
    </span>
  );
}

export function AgentAvatar({ role, size = 36, active, className }: { role: AgentRole; size?: number; active?: boolean; className?: string }) {
  const meta = AGENT_META[role];
  const Icon = meta.icon;
  return (
    <span className={cn("relative inline-grid shrink-0 place-items-center rounded-full", className)} style={{ width: size, height: size }}>
      {active && (
        <span className="absolute inset-0 rounded-full" style={{ boxShadow: `0 0 0 2px ${meta.color}`, animation: "pulse-ring 1.8s var(--ease-out) infinite" }} aria-hidden />
      )}
      <span
        className="grid h-full w-full place-items-center rounded-full"
        style={{
          background: `radial-gradient(120% 120% at 30% 20%, color-mix(in oklab, ${meta.color} 55%, white 8%), color-mix(in oklab, ${meta.color} 28%, var(--surface-1)))`,
          boxShadow: `0 0 0 1px color-mix(in oklab, ${meta.color} 45%, transparent), 0 8px 24px -10px ${meta.color}`,
        }}
      >
        <Icon style={{ width: size * 0.45, height: size * 0.45 }} className="text-white/95" aria-hidden />
      </span>
    </span>
  );
}

export function AgentTag({ role, className }: { role: AgentRole; className?: string }) {
  const { t } = useI18n();
  return (
    <span className={cn("inline-flex items-center gap-1.5 text-[12.5px] text-ink-2", className)}>
      <span className="h-2 w-2 rounded-full" style={{ background: AGENT_META[role].color }} aria-hidden />
      {t(`agent.${role}` as MessageKey)}
    </span>
  );
}

export function RelativeTime({ date, className }: { date: string | Date; className?: string }) {
  const { f } = useI18n();
  return (
    // Relative text legitimately differs between server render and hydration ("5 min" vs "6 min").
    <time dateTime={new Date(date).toISOString()} title={f.dateTime(date)} className={cn("tabular text-ink-3", className)} suppressHydrationWarning>
      {f.relative(date)}
    </time>
  );
}

export function Money({ value, compact, className }: { value: number; compact?: boolean; className?: string }) {
  const { f } = useI18n();
  return <span className={className}>{compact ? f.usdCompact(value) : f.usd(value)}</span>;
}

/** Score out of 10 as a small radial gauge (critic verdicts). */
export function ScoreRing({ score, threshold = 7.5, size = 44 }: { score: number | null; threshold?: number; size?: number }) {
  const r = size / 2 - 4;
  const c = 2 * Math.PI * r;
  const v = score ?? 0;
  const color = score === null ? "var(--ink-4)" : v >= threshold ? "var(--good-ink)" : v >= 5 ? "var(--warning)" : "var(--critical-ink)";
  return (
    <span className="relative inline-grid place-items-center" style={{ width: size, height: size }} dir="ltr">
      <svg width={size} height={size} className="-rotate-90">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--surface-3)" strokeWidth={3} />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke={color}
          strokeWidth={3}
          strokeLinecap="round"
          strokeDasharray={`${(v / 10) * c} ${c}`}
          style={{ transition: "stroke-dasharray 900ms var(--ease-out)" }}
        />
      </svg>
      <span className="num absolute text-[12px] font-semibold text-ink-1">{score === null ? "—" : v.toFixed(1)}</span>
    </span>
  );
}

export function SectionTitle({ eyebrow, title, subtitle, action }: { eyebrow?: ReactNode; title: ReactNode; subtitle?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0">
        {eyebrow && <div className="eyebrow mb-2">{eyebrow}</div>}
        <h1 className="font-display text-[28px] font-medium leading-tight tracking-tight text-ink-1 sm:text-[34px]">{title}</h1>
        {subtitle && <p className="mt-2 max-w-2xl text-[14.5px] leading-relaxed text-ink-2">{subtitle}</p>}
      </div>
      {action && <div className="flex shrink-0 flex-wrap gap-2">{action}</div>}
    </div>
  );
}
