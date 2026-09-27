"use client";

import { FileCheck2, Gauge, Hand, KeyRound, PlayCircle, Power, ScrollText, ShieldAlert, Timer, TrendingUp, type LucideIcon } from "lucide-react";
import { motion } from "motion/react";
import { useI18n } from "@/i18n/client";
import type { MessageKey } from "@/i18n/translator";
import { cn } from "../ui/primitives";

type Effect = "blocks" | "escalates" | "decides" | "asks" | "runs" | "records";

const STEPS: Array<{ id: string; icon: LucideIcon; effect: Effect }> = [
  { id: "validate", icon: FileCheck2, effect: "blocks" },
  { id: "kill", icon: Power, effect: "blocks" },
  { id: "role", icon: KeyRound, effect: "blocks" },
  { id: "guards", icon: ShieldAlert, effect: "blocks" },
  { id: "risk", icon: Gauge, effect: "escalates" },
  { id: "rate", icon: Timer, effect: "blocks" },
  { id: "policy", icon: TrendingUp, effect: "decides" },
  { id: "approval", icon: Hand, effect: "asks" },
  { id: "execute", icon: PlayCircle, effect: "runs" },
  { id: "audit", icon: ScrollText, effect: "records" },
];

const EFFECT_COLOR: Record<Effect, string> = {
  blocks: "var(--critical-ink)",
  escalates: "var(--serious)",
  decides: "var(--accent)",
  asks: "var(--warning)",
  runs: "var(--good-ink)",
  records: "var(--accent-2)",
};

/** "How an action is decided": the ten checks every real-world action passes, in order. */
export function DecisionPipeline() {
  const { t, f } = useI18n();
  return (
    <section className="panel overflow-hidden">
      <header className="flex flex-col gap-2 px-5 pt-5 sm:px-6 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <div className="eyebrow mb-1.5">{t("governance:pipeline.eyebrow")}</div>
          <h2 className="font-display text-[19px] font-medium tracking-tight text-ink-1">{t("governance:pipeline.title")}</h2>
          <p className="mt-1.5 max-w-3xl text-[13.5px] leading-relaxed text-ink-2">{t("governance:pipeline.subtitle")}</p>
        </div>
        <ul className="flex flex-wrap gap-x-4 gap-y-1.5 text-[11.5px] text-ink-3">
          {(["blocks", "asks", "records"] as Effect[]).map((e) => (
            <li key={e} className="flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full" style={{ background: EFFECT_COLOR[e] }} aria-hidden />
              {t(`governance:pipeline.legend.${e}` as MessageKey)}
            </li>
          ))}
        </ul>
      </header>

      <ol className="relative grid gap-3 p-5 sm:grid-cols-2 sm:p-6 xl:grid-cols-5">
        {STEPS.map((s, i) => {
          const Icon = s.icon;
          const color = EFFECT_COLOR[s.effect];
          const you = s.id === "approval";
          return (
            <motion.li
              key={s.id}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.04 * i, duration: 0.5, ease: [0.22, 1, 0.36, 1] }}
              className={cn(
                "relative flex flex-col rounded-2xl border p-4",
                you ? "border-warning/40 bg-warning/[0.07] shadow-[0_14px_40px_-24px_var(--warning)]" : "border-line bg-surface-inset/50",
              )}
            >
              <div className="flex items-center gap-3">
                <span
                  className="relative grid h-10 w-10 shrink-0 place-items-center rounded-xl border"
                  style={{ borderColor: `color-mix(in oklab, ${color} 40%, transparent)`, background: `color-mix(in oklab, ${color} 12%, transparent)` }}
                >
                  <Icon className="h-[18px] w-[18px]" style={{ color }} aria-hidden />
                  <span className="num absolute -end-1.5 -top-1.5 grid h-5 min-w-5 place-items-center rounded-full border border-line-strong bg-surface-2 px-1 text-[10.5px] font-semibold text-ink-1">
                    {f.number(i + 1)}
                  </span>
                </span>
                <div className="min-w-0">
                  <div className="text-[13.5px] font-medium leading-snug text-ink-1">{t(`governance:step.${s.id}.title` as MessageKey)}</div>
                  <div className="mt-0.5 text-[11px] font-medium" style={{ color }}>
                    {t(`governance:pipeline.effect.${s.effect}` as MessageKey)}
                  </div>
                </div>
              </div>
              <p className="mt-3 text-[12.5px] leading-relaxed text-ink-2">{t(`governance:step.${s.id}.body` as MessageKey)}</p>
              {i < STEPS.length - 1 && (
                <span className="pointer-events-none absolute -bottom-2.5 start-9 h-2 w-px bg-line-strong sm:hidden" aria-hidden />
              )}
            </motion.li>
          );
        })}
      </ol>
      <div className="border-t border-line px-5 py-3 text-[12px] leading-relaxed text-ink-3 sm:px-6">{t("governance:pipeline.footer")}</div>
    </section>
  );
}
