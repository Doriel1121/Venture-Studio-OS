"use client";

import { useI18n } from "@/i18n/client";
import type { MessageKey } from "@/i18n/translator";
import { ModeChip, RISK_META } from "./ui";
import { RISK_ORDER, type AutonomyMode, type AutonomyTool, type ToolRisk } from "./types";

/** The five risk tiers, with the default autonomy and the hard ceiling no configuration can exceed. */
export function RiskTiers({ byRisk, ceilings, tools }: { byRisk: Record<ToolRisk, AutonomyMode>; ceilings: Record<ToolRisk, AutonomyMode>; tools: AutonomyTool[] }) {
  const { t } = useI18n();
  return (
    <section className="panel overflow-hidden">
      <header className="px-5 pt-5 sm:px-6">
        <div className="eyebrow mb-1.5">{t("governance:tiers.eyebrow")}</div>
        <h2 className="font-display text-[19px] font-medium tracking-tight text-ink-1">{t("governance:tiers.title")}</h2>
        <p className="mt-1.5 max-w-3xl text-[13.5px] leading-relaxed text-ink-2">{t("governance:tiers.subtitle")}</p>
      </header>
      <div className="grid gap-3 p-5 sm:grid-cols-2 sm:p-6 lg:grid-cols-5">
        {RISK_ORDER.map((risk, i) => {
          const m = RISK_META[risk];
          const Icon = m.icon;
          const count = tools.filter((x) => x.risk === risk).length;
          return (
            <div key={risk} className="relative flex flex-col overflow-hidden rounded-2xl border border-line bg-surface-inset/50 p-4">
              {/* Escalation ladder: each tier fills one more notch */}
              <div className="flex gap-1" aria-hidden>
                {RISK_ORDER.map((_, j) => (
                  <span key={j} className="h-1 flex-1 rounded-full" style={{ background: j <= i ? m.color : "var(--surface-3)" }} />
                ))}
              </div>
              <div className="mt-4 flex items-center gap-2.5">
                <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl" style={{ background: `color-mix(in oklab, ${m.color} 14%, transparent)` }}>
                  <Icon className="h-[18px] w-[18px]" style={{ color: m.color }} aria-hidden />
                </span>
                <div className="min-w-0">
                  <div className="font-display text-[15px] font-medium text-ink-1">{t(`governance:risk.${risk}` as MessageKey)}</div>
                  <div className="text-[11.5px] text-ink-3">{t("governance:tiers.tools", { count })}</div>
                </div>
              </div>
              <p className="mt-3 text-[12.5px] leading-relaxed text-ink-2">{t(`governance:tiers.${risk}.body` as MessageKey)}</p>
              <p className="mt-2 text-[11.5px] leading-relaxed text-ink-3">{t(`governance:tiers.${risk}.examples` as MessageKey)}</p>
              <dl className="mt-auto space-y-2 pt-4 text-[11.5px]">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <dt className="text-ink-3">{t("governance:tiers.default")}</dt>
                  <dd>
                    <ModeChip mode={byRisk[risk]} />
                  </dd>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <dt className="text-ink-3">{t("governance:tiers.ceiling")}</dt>
                  <dd>
                    <ModeChip mode={ceilings[risk]} />
                  </dd>
                </div>
              </dl>
            </div>
          );
        })}
      </div>
    </section>
  );
}
