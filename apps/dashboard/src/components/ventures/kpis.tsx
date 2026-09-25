"use client";

import { ArrowDown, ArrowUp, CircleDollarSign, Gauge, Minus, Plus, Scale, TrendingDown, TrendingUp, UserPlus, Users, Wallet } from "lucide-react";
import { motion } from "motion/react";
import type { ReactNode } from "react";
import { useI18n } from "@/i18n/client";
import type { MetricsSnapshot } from "@/lib/types";
import { cn } from "../ui/primitives";
import { rise } from "./shared";

type Kind = "usd" | "count" | "ratio" | "rate";

interface KpiDef {
  key: "mrr" | "users" | "signups" | "cac" | "ltv" | "ltvCac" | "churn";
  icon: ReactNode;
  kind: Kind;
  upIsGood: boolean;
  pick: (m: MetricsSnapshot) => number | null;
}

const ratio = (m: MetricsSnapshot) => (m.ltvUsd != null && m.cacUsd != null && m.cacUsd > 0 ? m.ltvUsd / m.cacUsd : null);

const KPIS: KpiDef[] = [
  { key: "mrr", icon: <TrendingUp />, kind: "usd", upIsGood: true, pick: (m) => m.mrrUsd },
  { key: "users", icon: <Users />, kind: "count", upIsGood: true, pick: (m) => m.activeUsers },
  { key: "signups", icon: <UserPlus />, kind: "count", upIsGood: true, pick: (m) => m.signups },
  { key: "cac", icon: <CircleDollarSign />, kind: "usd", upIsGood: false, pick: (m) => m.cacUsd },
  { key: "ltv", icon: <Wallet />, kind: "usd", upIsGood: true, pick: (m) => m.ltvUsd },
  { key: "ltvCac", icon: <Scale />, kind: "ratio", upIsGood: true, pick: ratio },
  { key: "churn", icon: <TrendingDown />, kind: "rate", upIsGood: false, pick: (m) => m.churnRate },
];

/** Seven unit-economics tiles; each compares with the previous snapshot when both values exist. */
export function KpiStrip({ latest, previous, onRecord }: { latest: MetricsSnapshot | null; previous: MetricsSnapshot | null; onRecord: () => void }) {
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 2xl:grid-cols-7">
      {KPIS.map((k, i) => (
        <motion.div key={k.key} {...rise(i + 1)} className={cn(i === KPIS.length - 1 && "col-span-2 sm:col-span-1")}>
          <KpiTile def={k} value={latest ? k.pick(latest) : null} prev={previous ? k.pick(previous) : null} prevAt={previous?.capturedAt ?? null} onRecord={onRecord} />
        </motion.div>
      ))}
    </div>
  );
}

function KpiTile({ def, value, prev, prevAt, onRecord }: { def: KpiDef; value: number | null; prev: number | null; prevAt: string | null; onRecord: () => void }) {
  const { t, f } = useI18n();
  const label = t(`ventures:kpi.${def.key}`);
  const fmt = (v: number) => (def.kind === "usd" ? f.usdCompact(v) : def.kind === "count" ? f.compact(v) : def.kind === "ratio" ? `${f.number(v)}×` : f.percent(v));

  if (value === null) {
    return (
      <button
        type="button"
        onClick={onRecord}
        className="group flex h-full min-h-[118px] w-full flex-col rounded-[var(--radius-panel)] border border-dashed border-line-strong bg-surface-1/40 p-4 text-start transition-colors hover:border-accent-line hover:bg-accent-soft"
      >
        <span className="flex w-full items-center justify-between gap-2">
          <span className="truncate text-[12px] text-ink-3">{label}</span>
          <span className="grid h-6 w-6 shrink-0 place-items-center rounded-md text-ink-4 [&>svg]:h-3.5 [&>svg]:w-3.5">{def.icon}</span>
        </span>
        <span className="mt-auto flex items-center gap-1.5 pt-4 text-[12.5px] font-medium text-ink-3">
          <Gauge className="h-3.5 w-3.5" />
          {t("ventures:kpi.notMeasured")}
        </span>
        <span className="mt-1 flex items-center gap-1 text-[11px] text-ink-4 transition-colors group-hover:text-accent">
          <Plus className="h-3 w-3" />
          {t("ventures:kpi.record")}
        </span>
      </button>
    );
  }

  let delta: ReactNode = <span className="text-[11px] text-ink-4">{t("ventures:kpi.noPrevious")}</span>;
  if (prev !== null) {
    const diff = value - prev;
    if (Math.abs(diff) < 1e-9) {
      delta = (
        <span className="inline-flex items-center gap-1 text-[11.5px] text-ink-3">
          <Minus className="h-3 w-3" />
          {t("ventures:kpi.flat")}
        </span>
      );
    } else {
      const good = diff > 0 === def.upIsGood;
      const Icon = diff > 0 ? ArrowUp : ArrowDown;
      const sign = diff > 0 ? "+" : "−";
      const text =
        def.kind === "rate"
          ? t("ventures:kpi.pp", { value: `${sign}${f.number(Math.abs(diff) * 100)}` })
          : prev !== 0
            ? `${sign}${f.percent(Math.abs(diff / prev))}`
            : `${sign}${fmt(Math.abs(diff))}`;
      delta = (
        <span className={cn("inline-flex items-center gap-1 text-[11.5px] font-medium", good ? "text-good-ink" : "text-critical-ink")} title={prevAt ? t("ventures:kpi.vsDate", { date: f.date(prevAt) }) : undefined}>
          <Icon className="h-3 w-3" aria-hidden />
          <span className="tabular" dir="ltr">
            {text}
          </span>
          <span className="sr-only">{good ? t("ventures:kpi.better") : t("ventures:kpi.worse")}</span>
        </span>
      );
    }
  }

  return (
    <div className="panel flex h-full min-h-[118px] flex-col p-4">
      <div className="flex items-center justify-between gap-2">
        <span className="truncate text-[12px] text-ink-3">{label}</span>
        <span className="grid h-6 w-6 shrink-0 place-items-center rounded-md bg-surface-2 text-ink-3 [&>svg]:h-3.5 [&>svg]:w-3.5">{def.icon}</span>
      </div>
      <div className="num mt-3 truncate text-[24px] font-semibold leading-none text-ink-1">{fmt(value)}</div>
      <div className="mt-auto pt-3">
        {delta}
        {prev !== null && prevAt && <div className="mt-0.5 truncate text-[10.5px] text-ink-4">{t("ventures:kpi.vsDate", { date: f.date(prevAt) })}</div>}
      </div>
    </div>
  );
}
