"use client";

import { Check, Hand, X } from "lucide-react";
import { useI18n } from "@/i18n/client";
import type { MessageKey } from "@/i18n/translator";
import { AGENT_META } from "@/lib/agents";
import type { AgentRole } from "@/lib/types";
import { cn } from "../ui/primitives";
import type { StageState } from "./run-model";

/** Compact pipeline track: one dot per stage in the agent's color; state is carried by fill, ring and glyph. */
export function StageTrack({ stages, className }: { stages: Array<{ role: AgentRole; state: StageState }>; className?: string }) {
  const { t } = useI18n();
  return (
    <ol className={cn("flex items-center", className)} aria-label={t("runs:track.label")}>
      {stages.map((s, i) => {
        const color = AGENT_META[s.role].color;
        const label = `${t(`agent.${s.role}` as MessageKey)} · ${t(`runs:state.${s.state}` as MessageKey)}`;
        const done = s.state === "completed";
        const live = s.state === "running" || s.state === "in_review";
        const bad = s.state === "failed" || s.state === "rejected";
        const muted = s.state === "queued" || s.state === "skipped" || s.state === "cancelled";
        return (
          <li key={`${s.role}-${i}`} className="flex items-center" title={label}>
            {i > 0 && (
              <span
                className="h-px w-3 sm:w-4"
                style={{ background: done || live || s.state === "awaiting" || bad ? `color-mix(in oklab, ${color} 55%, var(--line-strong))` : "var(--line-strong)" }}
                aria-hidden
              />
            )}
            <span className="relative grid h-[18px] w-[18px] place-items-center rounded-full" aria-hidden>
              {live && <span className="absolute inset-0 rounded-full" style={{ boxShadow: `0 0 0 2px ${color}`, animation: "pulse-ring 1.8s var(--ease-out) infinite" }} />}
              <span
                className={cn("grid h-full w-full place-items-center rounded-full border-2", s.state === "skipped" && "border-dashed")}
                style={{
                  borderColor: s.state === "awaiting" ? "var(--warning)" : bad ? "var(--critical-ink)" : muted ? `color-mix(in oklab, ${color} 40%, transparent)` : color,
                  background: done ? color : live ? `color-mix(in oklab, ${color} 35%, transparent)` : s.state === "awaiting" ? "color-mix(in oklab, var(--warning) 18%, transparent)" : "transparent",
                }}
              >
                {done && <Check className="h-2.5 w-2.5 text-white" strokeWidth={3.5} />}
                {s.state === "awaiting" && <Hand className="h-2.5 w-2.5 text-warning" strokeWidth={2.5} />}
                {bad && <X className="h-2.5 w-2.5 text-critical-ink" strokeWidth={3.5} />}
              </span>
            </span>
            <span className="sr-only">{label}</span>
          </li>
        );
      })}
    </ol>
  );
}
