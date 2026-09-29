"use client";

import { Archive, FlaskConical, Hammer, Lightbulb, PauseCircle, Rocket, TrendingUp, type LucideIcon } from "lucide-react";
import { useI18n } from "@/i18n/client";
import type { MessageKey } from "@/i18n/translator";
import type { ArtifactType, AgentRole, ProductStatus } from "@/lib/types";
import { cn } from "../ui/primitives";

/** Subtle entrance used across the ventures pages (same curve as the command center). */
export const rise = (i: number) => ({
  initial: { opacity: 0, y: 14 },
  animate: { opacity: 1, y: 0 },
  transition: { delay: 0.05 * i, duration: 0.6, ease: [0.22, 1, 0.36, 1] as const },
});

const STATUS_META: Record<ProductStatus, { icon: LucideIcon; color: string }> = {
  idea: { icon: Lightbulb, color: "var(--ink-2)" },
  validating: { icon: FlaskConical, color: "var(--agent-researcher)" },
  building: { icon: Hammer, color: "var(--accent)" },
  launched: { icon: Rocket, color: "var(--good-ink)" },
  scaling: { icon: TrendingUp, color: "var(--good-ink)" },
  paused: { icon: PauseCircle, color: "var(--warning)" },
  archived: { icon: Archive, color: "var(--ink-3)" },
};

/** The lifecycle a venture climbs; paused / archived sit outside the ladder. */
export const LIFECYCLE: ProductStatus[] = ["idea", "validating", "building", "launched", "scaling"];

/** Product lifecycle status: icon + label, never color alone. */
export function VentureStatus({ status, className }: { status: ProductStatus; className?: string }) {
  const { t } = useI18n();
  const m = STATUS_META[status] ?? STATUS_META.idea;
  const Icon = m.icon;
  return (
    <span
      className={cn("inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11.5px] font-medium text-ink-1", className)}
      style={{ borderColor: `color-mix(in oklab, ${m.color} 35%, transparent)`, background: `color-mix(in oklab, ${m.color} 10%, transparent)` }}
    >
      <Icon className="h-3.5 w-3.5 shrink-0" style={{ color: m.color }} aria-hidden />
      {t(`productStatus.${status}` as MessageKey)}
    </span>
  );
}

/** Five-step lifecycle ladder (idea → scaling) with the current step lit. */
export function LifecycleLadder({ status, className, showLabels }: { status: ProductStatus; className?: string; showLabels?: boolean }) {
  const { t } = useI18n();
  const idx = LIFECYCLE.indexOf(status);
  const off = idx === -1;
  return (
    <div className={cn("w-full", className)} aria-label={t(`productStatus.${status}` as MessageKey)}>
      <div className="flex gap-1">
        {LIFECYCLE.map((s, i) => (
          <span
            key={s}
            className={cn("h-1 flex-1 rounded-full transition-colors", off ? "bg-surface-3" : i < idx ? "bg-accent/55" : i === idx ? "bg-accent" : "bg-surface-3")}
            style={i === idx && !off ? { boxShadow: "0 0 12px -2px var(--accent)" } : undefined}
          />
        ))}
      </div>
      {showLabels && (
        <div className="mt-2 grid grid-cols-5 gap-1 text-[10.5px]">
          {LIFECYCLE.map((s, i) => (
            <span key={s} className={cn("truncate", i === idx ? "font-medium text-ink-1" : "text-ink-4")}>
              {t(`productStatus.${s}` as MessageKey)}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

/** Letter mark for a venture. */
export function Monogram({ name, size = 40, className }: { name: string; size?: number; className?: string }) {
  return (
    <span
      className={cn("relative grid shrink-0 place-items-center font-display font-semibold text-accent-ink", className)}
      style={{
        width: size,
        height: size,
        borderRadius: size * 0.32,
        fontSize: size * 0.42,
        background: "linear-gradient(135deg, var(--accent), var(--accent-2))",
        boxShadow: "0 12px 40px -14px var(--accent), inset 0 1px 0 rgba(255,255,255,0.35)",
      }}
      aria-hidden
    >
      {name.trim().slice(0, 1).toUpperCase()}
    </span>
  );
}

/** Which agent produces each artifact type (for color + icon). */
export const ARTIFACT_ROLE: Record<ArtifactType, AgentRole> = {
  research_report: "researcher",
  prd: "cpo",
  design_spec: "cdo",
  architecture: "cto",
  code_change: "dev",
  pull_request: "dev",
  campaign: "cmo",
  release_plan: "devops",
  revision_analysis: "analyst",
  incident_fix: "sre",
};

export const ARTIFACT_ORDER: ArtifactType[] = ["research_report", "prd", "design_spec", "architecture", "code_change", "pull_request", "release_plan", "campaign"];

/** "https://github.com/a/b" → "github.com/a/b" */
export function prettyUrl(url: string) {
  try {
    const u = new URL(url);
    return `${u.host.replace(/^www\./, "")}${u.pathname.replace(/\/$/, "")}`;
  } catch {
    return url;
  }
}
