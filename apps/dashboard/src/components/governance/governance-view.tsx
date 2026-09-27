"use client";

import { ArrowUpRight, Loader2 } from "lucide-react";
import Link from "next/link";
import { motion } from "motion/react";
import { useI18n } from "@/i18n/client";
import type { MessageKey } from "@/i18n/translator";
import { SectionTitle } from "../ui/domain";
import { cn } from "../ui/primitives";
import { AutonomyPanel } from "./autonomy";
import { KillSwitchCard } from "./kill-switch";
import { DecisionPipeline } from "./pipeline";
import { RiskTiers } from "./risk-tiers";
import { KillBanner, MODE_META, VentureSelect, rise, useUrlParams } from "./ui";
import { MODE_ORDER, type AutonomyResponse, type VentureRef } from "./types";

export function GovernanceView({ data, productId, ventures }: { data: AutonomyResponse; productId: string | null; ventures: VentureRef[] }) {
  const { t, f } = useI18n();
  const { update, pending } = useUrlParams();
  const counts = Object.fromEntries(MODE_ORDER.map((m) => [m, data.tools.filter((x) => x.effectiveMode === m).length])) as Record<(typeof MODE_ORDER)[number], number>;
  const trusted = data.tools.filter((x) => x.trust?.auto).length;

  return (
    <div className="space-y-6 lg:space-y-8">
      <KillBanner state={data.killSwitch} />

      <motion.div {...rise(0)}>
        <SectionTitle
          eyebrow={t("governance:gov.eyebrow")}
          title={t("governance:gov.title")}
          subtitle={t("governance:gov.subtitle")}
          action={
            <div className="flex w-full items-center gap-2 sm:w-auto">
              {pending && <Loader2 className="h-4 w-4 animate-spin text-ink-3" aria-hidden />}
              <VentureSelect ventures={ventures} value={productId ?? ""} onChange={(v) => update({ venture: v })} allLabel={t("governance:venture.studioWide")} className="w-full sm:w-64" />
            </div>
          }
        />
      </motion.div>

      <motion.div {...rise(1)}>
        <KillSwitchCard state={data.killSwitch} />
      </motion.div>

      {/* Autonomy at a glance: how many tools sit in each mode right now */}
      <motion.section {...rise(2)} className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
        {[...MODE_ORDER].reverse().map((m) => {
          const meta = MODE_META[m];
          const Icon = meta.icon;
          return (
            <div key={m} className="panel relative overflow-hidden p-4 sm:p-5">
              <div className="pointer-events-none absolute -end-10 -top-10 h-32 w-32 rounded-full opacity-[0.12] blur-2xl" style={{ background: meta.color }} aria-hidden />
              <div className="relative flex items-center gap-2 text-[12px] text-ink-3">
                <Icon className="h-4 w-4" style={{ color: meta.color }} aria-hidden />
                {t(`governance:mode.${m}` as MessageKey)}
              </div>
              <div className="num relative mt-2 text-[30px] font-semibold leading-none text-ink-1 sm:text-[36px]">{f.number(counts[m])}</div>
              <div className="relative mt-1.5 text-[11.5px] leading-snug text-ink-3">
                {m === "earned_trust" ? t("governance:glance.trusted", { count: trusted }) : t(`governance:glance.${m}` as MessageKey)}
              </div>
            </div>
          );
        })}
      </motion.section>

      <motion.div {...rise(3)}>
        <DecisionPipeline />
      </motion.div>

      <motion.div {...rise(4)}>
        <RiskTiers byRisk={data.defaults.byRisk} ceilings={data.defaults.ceilings} tools={data.tools} />
      </motion.div>

      <motion.div {...rise(5)} className={cn("transition-opacity", pending && "opacity-60")}>
        <AutonomyPanel data={data} productId={productId} ventures={ventures} />
      </motion.div>

      <div className="flex flex-wrap gap-3 text-[12.5px]">
        <Link href="/trail" className="inline-flex min-h-10 items-center gap-1.5 rounded-full border border-line-strong px-4 text-ink-2 hover:text-ink-1">
          {t("governance:gov.toTrail")}
          <ArrowUpRight className="h-3.5 w-3.5 rtl:-scale-x-100" aria-hidden />
        </Link>
        <Link href="/integrations" className="inline-flex min-h-10 items-center gap-1.5 rounded-full border border-line-strong px-4 text-ink-2 hover:text-ink-1">
          {t("governance:gov.toIntegrations")}
          <ArrowUpRight className="h-3.5 w-3.5 rtl:-scale-x-100" aria-hidden />
        </Link>
      </div>
    </div>
  );
}
