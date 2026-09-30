"use client";

import { Boxes, CircleDollarSign, FileText, GitCompareArrows, GitPullRequest, Palette, Rocket, Scale, Siren, Zap, type LucideIcon } from "lucide-react";
import { useI18n } from "@/i18n/client";
import type { MessageKey } from "@/i18n/translator";
import type { Approval, ApprovalType, Task } from "@/lib/types";
import { cn } from "../ui/primitives";

type Tone = "neutral" | "accent" | "warning" | "critical";

/** Visual identity of each approval type. `order` drives the "group by type" ordering (most urgent first). */
export const TYPE_META: Record<ApprovalType, { icon: LucideIcon; tone: Tone; order: number }> = {
  escalation: { icon: Siren, tone: "critical", order: 0 },
  budget: { icon: CircleDollarSign, tone: "warning", order: 1 },
  action: { icon: Zap, tone: "warning", order: 1.5 },
  prd: { icon: FileText, tone: "accent", order: 2 },
  design: { icon: Palette, tone: "accent", order: 3 },
  architecture: { icon: Boxes, tone: "accent", order: 4 },
  pull_request: { icon: GitPullRequest, tone: "accent", order: 5 },
  // A production release is a go / no-go on real users: surfaced right after money and side effects.
  release: { icon: Rocket, tone: "warning", order: 1.75 },
  // What changed in the repository: read before the product decisions that follow from it.
  analysis: { icon: GitCompareArrows, tone: "accent", order: 1.9 },
  other: { icon: Scale, tone: "neutral", order: 6 },
};

const TONES: Record<Tone, string> = {
  neutral: "border-line-strong bg-ink-1/[0.03] text-ink-2",
  accent: "border-accent-line bg-accent-soft text-ink-1",
  warning: "border-warning/30 bg-warning/10 text-warning",
  critical: "border-critical/35 bg-critical/10 text-critical-ink",
};

export function TypeChip({ type, className }: { type: ApprovalType; className?: string }) {
  const { t } = useI18n();
  const meta = TYPE_META[type] ?? TYPE_META.other;
  const Icon = meta.icon;
  return (
    <span className={cn("inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-px text-[11px] font-medium", TONES[meta.tone], className)}>
      <Icon className="h-3 w-3" aria-hidden />
      {t(`approval.${type}` as MessageKey)}
    </span>
  );
}

export const isEscalation = (a: Pick<Approval, "type" | "payload">) => a.type === "escalation" || !!a.payload?.escalation;

/** How many review attempts the agent used: the task knows for sure; the escalation title states it too. */
export function attemptsOf(a: Approval, task: Task | null): number | null {
  if (task?.attempts) return task.attempts;
  const m = /after (\d+) attempts?/i.exec(a.title);
  return m ? Number(m[1]) : null;
}

export function readMinutes(markdown: string) {
  const words = markdown.split(/\s+/).filter(Boolean).length;
  return Math.max(1, Math.round(words / 220));
}

/** Duration between two instants as a long-form unit ("3 hours", "2 días"). */
export function formatDuration(locale: string, fromIso: string, toIso: string) {
  const s = Math.max(0, (new Date(toIso).getTime() - new Date(fromIso).getTime()) / 1000);
  const [value, unit] = s < 3600 ? [Math.max(1, Math.round(s / 60)), "minute"] : s < 86_400 ? [Math.round(s / 3600), "hour"] : [Math.round(s / 86_400), "day"];
  return new Intl.NumberFormat(locale, { style: "unit", unit, unitDisplay: "long" }).format(value);
}

/** Finds a rendered heading by its text inside a container and scrolls it into view. */
export function scrollToHeading(container: HTMLElement | null, text: string) {
  if (!container) return;
  const el = Array.from(container.querySelectorAll<HTMLElement>("h1,h2,h3")).find((h) => h.textContent?.trim() === text.trim());
  el?.scrollIntoView({ behavior: "smooth", block: "start" });
}
