"use client";

import {
  AlertOctagon,
  Award,
  Ban,
  Box,
  CheckCircle2,
  ChevronDown,
  CircleDashed,
  Eye,
  FileCheck2,
  FlaskConical,
  Gauge,
  Hand,
  Hourglass,
  KeyRound,
  Loader2,
  OctagonX,
  Power,
  Radio,
  ShieldX,
  TrendingUp,
  Undo2,
  UserCheck,
  UserX,
  XCircle,
  Zap,
  type LucideIcon,
} from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useTransition, type ComponentProps } from "react";
import { useI18n } from "@/i18n/client";
import type { MessageKey, Translate } from "@/i18n/translator";
import { Select } from "../ui/interactive";
import { cn } from "../ui/primitives";
import type { ActionDecision, ActionStatus, AutonomyMode, KillSwitchState, ToolRisk, VentureRef } from "./types";

export const rise = (i: number) => ({ initial: { opacity: 0, y: 14 }, animate: { opacity: 1, y: 0 }, transition: { delay: 0.05 * i, duration: 0.6, ease: [0.22, 1, 0.36, 1] as const } });

// ─── Risk ────────────────────────────────────────────────────────────────────

export const RISK_META: Record<ToolRisk, { icon: LucideIcon; color: string }> = {
  read: { icon: Eye, color: "var(--accent-2)" },
  sandbox: { icon: Box, color: "var(--accent)" },
  reversible: { icon: Undo2, color: "var(--warning)" },
  irreversible: { icon: AlertOctagon, color: "var(--serious)" },
  forbidden: { icon: Ban, color: "var(--critical-ink)" },
};

function Tinted({ color, icon: Icon, label, className, title, spin }: { color: string; icon: LucideIcon; label: string; className?: string; title?: string; spin?: boolean }) {
  return (
    <span
      title={title}
      className={cn("inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-2 py-0.5 text-[11.5px] font-medium text-ink-1", className)}
      style={{ borderColor: `color-mix(in oklab, ${color} 38%, transparent)`, background: `color-mix(in oklab, ${color} 11%, transparent)` }}
    >
      <Icon className={cn("h-3.5 w-3.5 shrink-0", spin && "animate-spin")} style={{ color }} aria-hidden />
      {label}
    </span>
  );
}

export function RiskChip({ risk, className, escalatedFrom }: { risk: ToolRisk; className?: string; escalatedFrom?: ToolRisk | null }) {
  const { t } = useI18n();
  const m = RISK_META[risk];
  const escalated = escalatedFrom && escalatedFrom !== risk;
  return (
    <Tinted
      color={m.color}
      icon={m.icon}
      label={escalated ? `${t(`governance:risk.${risk}` as MessageKey)} ↑` : t(`governance:risk.${risk}` as MessageKey)}
      title={escalated ? t("governance:risk.escalatedFrom", { from: t(`governance:risk.${escalatedFrom}` as MessageKey) }) : undefined}
      className={className}
    />
  );
}

// ─── Autonomy modes ──────────────────────────────────────────────────────────

export const MODE_META: Record<AutonomyMode, { icon: LucideIcon; color: string }> = {
  never: { icon: Ban, color: "var(--critical-ink)" },
  always_ask: { icon: Hand, color: "var(--warning)" },
  earned_trust: { icon: TrendingUp, color: "var(--accent)" },
  auto: { icon: Zap, color: "var(--good-ink)" },
};

export function ModeChip({ mode, className }: { mode: AutonomyMode; className?: string }) {
  const { t } = useI18n();
  const m = MODE_META[mode];
  return <Tinted color={m.color} icon={m.icon} label={t(`governance:mode.${mode}` as MessageKey)} className={className} />;
}

// ─── Decisions & statuses ────────────────────────────────────────────────────

export const DECISION_META: Record<ActionDecision, { icon: LucideIcon; color: string }> = {
  auto_policy: { icon: Zap, color: "var(--good-ink)" },
  auto_trust: { icon: Award, color: "var(--good-ink)" },
  ceo_approved: { icon: UserCheck, color: "var(--good-ink)" },
  gate_approved: { icon: FileCheck2, color: "var(--good-ink)" },
  ceo_rejected: { icon: UserX, color: "var(--critical-ink)" },
  denied_policy: { icon: Ban, color: "var(--critical-ink)" },
  denied_guard: { icon: ShieldX, color: "var(--critical-ink)" },
  denied_kill_switch: { icon: Power, color: "var(--critical-ink)" },
  denied_role: { icon: KeyRound, color: "var(--critical-ink)" },
  denied_rate_limit: { icon: Gauge, color: "var(--warning)" },
};

export function DecisionChip({ decision, status, className }: { decision: ActionDecision | null; status?: ActionStatus; className?: string }) {
  const { t } = useI18n();
  if (!decision) {
    const waiting = status === "awaiting_approval";
    return <Tinted color={waiting ? "var(--warning)" : "var(--ink-3)"} icon={waiting ? Hand : Hourglass} label={t(waiting ? "governance:decision.awaiting" : "governance:decision.pending")} className={className} />;
  }
  const m = DECISION_META[decision];
  return <Tinted color={m.color} icon={m.icon} label={t(`governance:decision.${decision}` as MessageKey)} className={className} />;
}

const STATUS_META: Record<ActionStatus, { icon: LucideIcon; color: string; spin?: boolean }> = {
  proposed: { icon: CircleDashed, color: "var(--ink-3)" },
  awaiting_approval: { icon: Hand, color: "var(--warning)" },
  approved: { icon: CheckCircle2, color: "var(--accent)" },
  denied: { icon: XCircle, color: "var(--critical-ink)" },
  executing: { icon: Loader2, color: "var(--accent)", spin: true },
  succeeded: { icon: CheckCircle2, color: "var(--good-ink)" },
  failed: { icon: OctagonX, color: "var(--critical-ink)" },
  rolled_back: { icon: Undo2, color: "var(--warning)" },
};

export function ActionStatusChip({ status, className }: { status: ActionStatus; className?: string }) {
  const { t } = useI18n();
  const m = STATUS_META[status] ?? STATUS_META.proposed;
  return <Tinted color={m.color} icon={m.icon} label={t(`governance:actionStatus.${status}` as MessageKey)} spin={m.spin} className={className} />;
}

export function ExecModeBadge({ mode, className }: { mode: string; className?: string }) {
  const { t } = useI18n();
  const live = mode === "live";
  return <Tinted color={live ? "var(--good-ink)" : "var(--accent-2)"} icon={live ? Radio : FlaskConical} label={t(live ? "governance:exec.live" : "governance:exec.mock")} className={className} />;
}

export function GenericChip({ label, color, icon, className, spin }: { label: string; color: string; icon: LucideIcon; className?: string; spin?: boolean }) {
  return <Tinted color={color} icon={icon} label={label} className={className} spin={spin} />;
}

// ─── Trust reason (the orchestrator speaks English; the dashboard translates the known shapes) ──

export function trustReason(t: Translate, reason: string): string {
  let m: RegExpExecArray | null;
  if ((m = /^track record (\d+)\/(\d+)/.exec(reason))) return t("governance:trust.reason.record", { streak: m[1]!, threshold: m[2]! });
  if ((m = /^cooling down .*\((\d+)h\)/.exec(reason))) return t("governance:trust.reason.cooldown", { hours: m[1]! });
  if ((m = /^daily automatic limit reached \((\d+)\)/.exec(reason))) return t("governance:trust.reason.daily", { n: m[1]! });
  if ((m = /^periodic human re-confirmation \(every (\d+)/.exec(reason))) return t("governance:trust.reason.reconfirm", { n: m[1]! });
  if ((m = /^earned trust: (\d+) consecutive .*threshold (\d+)/.exec(reason))) return t("governance:trust.reason.earned", { streak: m[1]!, threshold: m[2]! });
  return reason;
}

/** "default" | "studio:tool:x" | "venture:risk:y" → human label. */
export function policySourceLabel(t: Translate, source: string): string {
  if (source === "default") return t("governance:source.default");
  const [owner, ...rest] = source.split(":");
  const scope = rest.join(":");
  return `${t(owner === "venture" ? "governance:source.venture" : "governance:source.studio")} · ${scopeLabel(t, scope)}`;
}

export function scopeLabel(t: Translate, scope: string): string {
  if (scope === "*") return t("governance:scope.all");
  const [kind, value] = [scope.slice(0, scope.indexOf(":")), scope.slice(scope.indexOf(":") + 1)];
  if (kind === "risk") return t("governance:scope.riskOf", { risk: t(`governance:risk.${value}` as MessageKey) });
  if (kind === "category") return t("governance:scope.categoryOf", { category: t(`governance:category.${value}` as MessageKey) });
  return value;
}

// ─── Form bits ───────────────────────────────────────────────────────────────

export function SelectBox({ className, ...props }: ComponentProps<"select">) {
  return (
    <div className={cn("relative min-w-0", className)}>
      <Select {...props} className="pe-9" />
      <ChevronDown className="pointer-events-none absolute end-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-3" aria-hidden />
    </div>
  );
}

/** Updates search params in place (filters live in the URL so views are shareable and server-rendered). */
export function useUrlParams() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [pending, start] = useTransition();
  const update = (patch: Record<string, string | null | undefined>) => {
    const next = new URLSearchParams(params.toString());
    for (const [k, v] of Object.entries(patch)) {
      if (!v) next.delete(k);
      else next.set(k, v);
    }
    const s = next.toString();
    start(() => router.replace(s ? `${pathname}?${s}` : pathname, { scroll: false }));
  };
  return { update, pending, params };
}

export function VentureSelect({ ventures, value, onChange, allLabel, className }: { ventures: VentureRef[]; value: string; onChange: (v: string) => void; allLabel: string; className?: string }) {
  const { t } = useI18n();
  return (
    <SelectBox aria-label={t("governance:venture.label")} value={value} onChange={(e) => onChange(e.target.value)} className={className}>
      <option value="">{allLabel}</option>
      {ventures.map((v) => (
        <option key={v.id} value={v.id}>
          {v.name}
        </option>
      ))}
    </SelectBox>
  );
}

// ─── Kill-switch banner (shown on every governance page while engaged) ──────

export function KillBanner({ state }: { state: KillSwitchState }) {
  const { t, f } = useI18n();
  if (!state.engaged) return null;
  return (
    <div role="alert" className="sticky top-2 z-30 overflow-hidden rounded-2xl border border-critical/50 bg-[color-mix(in_oklab,var(--critical)_22%,var(--surface-1))] px-4 py-3 shadow-[0_18px_50px_-20px_var(--critical)] backdrop-blur-xl sm:px-5">
      <div
        className="pointer-events-none absolute inset-0 opacity-40"
        style={{ background: "repeating-linear-gradient(135deg, color-mix(in oklab, var(--critical) 28%, transparent) 0 10px, transparent 10px 22px)" }}
        aria-hidden
      />
      <div className="relative flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="pulse-dot shrink-0 text-critical-ink" aria-hidden />
        <Power className="h-4 w-4 shrink-0 text-critical-ink" aria-hidden />
        <span className="text-[13.5px] font-semibold text-ink-1">{t("governance:banner.title")}</span>
        <span className="min-w-0 text-[13px] text-ink-1/90">
          {state.reason ? <span dir="auto">“{state.reason}”</span> : t("governance:banner.noReason")}
          {state.changedAt && <span className="text-ink-2"> · {f.dateTime(state.changedAt)}</span>}
        </span>
      </div>
    </div>
  );
}
