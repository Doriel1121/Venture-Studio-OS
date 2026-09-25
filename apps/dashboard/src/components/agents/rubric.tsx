"use client";

import { Lock } from "lucide-react";
import { motion } from "motion/react";
import { useI18n } from "@/i18n/client";
import type { AgentInfo } from "@/lib/types";
import { cn } from "../ui/primitives";
import { criterionLabel } from "./labels";

/** Rubric as weighted bars, heaviest first; blocking criteria marked with icon + label. */
export function RubricBars({ rubric, color }: { rubric: AgentInfo["rubric"]; color: string }) {
  const { t, f, locale } = useI18n();
  const criteria = [...rubric.criteria].sort((a, b) => b.weight - a.weight || Number(b.blocking) - Number(a.blocking));
  const total = criteria.reduce((s, c) => s + c.weight, 0) || 1;
  const max = Math.max(...criteria.map((c) => c.weight), 1);

  return (
    <div className="space-y-4">
      {/* Threshold scale */}
      <div className="rounded-2xl border border-line bg-surface-inset/60 p-3.5">
        <div className="flex items-center justify-between text-[12px]">
          <span className="text-ink-3">{t("agents:rubric.threshold")}</span>
          <span className="num text-[15px] font-semibold text-ink-1 tabular">{f.number(rubric.passThreshold)}<span className="text-ink-4">/10</span></span>
        </div>
        <div className="relative mt-2.5 h-1.5 rounded-full bg-surface-3" dir="ltr">
          <div className="absolute inset-y-0 rounded-full" style={{ left: `${rubric.passThreshold * 10}%`, right: 0, background: "color-mix(in oklab, var(--good-ink) 45%, transparent)" }} />
          <div className="absolute -top-1 h-3.5 w-[2px] rounded-full bg-ink-1" style={{ left: `calc(${rubric.passThreshold * 10}% - 1px)` }} />
        </div>
        <div className="mt-1 flex justify-between text-[10.5px] text-ink-4 tabular" dir="ltr">
          <span>0</span>
          <span>5</span>
          <span>10</span>
        </div>
      </div>

      <ul className="space-y-3">
        {criteria.map((c, i) => (
          <motion.li
            key={c.id}
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.03 * i, duration: 0.4, ease: [0.22, 1, 0.36, 1] }}
            title={c.description}
          >
            <div className="flex items-baseline justify-between gap-3">
              <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                <span className="text-[13px] font-medium text-ink-1">{criterionLabel(t, c.id)}</span>
                {c.blocking && (
                  <span className="inline-flex items-center gap-1 rounded-full border border-warning/30 bg-warning/10 px-1.5 py-px text-[10.5px] font-medium text-warning">
                    <Lock className="h-2.5 w-2.5" aria-hidden />
                    {t("agents:rubric.blocking")}
                  </span>
                )}
              </span>
              <span className="shrink-0 text-[11.5px] text-ink-3 tabular">{t("agents:rubric.share", { pct: f.percent(c.weight / total) })}</span>
            </div>
            <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-surface-3/70">
              <motion.div
                className={cn("h-full rounded-full")}
                initial={{ width: 0 }}
                animate={{ width: `${(c.weight / max) * 100}%` }}
                transition={{ delay: 0.05 + 0.03 * i, duration: 0.7, ease: [0.22, 1, 0.36, 1] }}
                style={{
                  background: c.blocking
                    ? color
                    : `color-mix(in oklab, ${color} 55%, var(--surface-3))`,
                }}
              />
            </div>
            {locale === "en" && <p className="mt-1.5 line-clamp-2 text-[12px] leading-relaxed text-ink-3">{c.description}</p>}
          </motion.li>
        ))}
      </ul>
      <p className="flex items-start gap-2 text-[12px] leading-relaxed text-ink-3">
        <Lock className="mt-0.5 h-3 w-3 shrink-0 text-warning" aria-hidden />
        {t("agents:rubric.blockingHint")}
      </p>
    </div>
  );
}
