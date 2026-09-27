"use client";

import { ArrowUpRight, CircleDollarSign, Hand, LayoutGrid, LineChart, Plus, Rocket, Rows3, Sparkles, TrendingUp } from "lucide-react";
import { motion } from "motion/react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useI18n } from "@/i18n/client";
import type { MetricsSnapshot, ProductSummary } from "@/lib/types";
import { Sparkline } from "../charts/charts";
import { useShell } from "../shell/shell-context";
import { RelativeTime, SectionTitle } from "../ui/domain";
import { Segmented, Select } from "../ui/interactive";
import { Button, ButtonLink, EmptyState, Meter, cn } from "../ui/primitives";
import { LifecycleLadder, LIFECYCLE, Monogram, VentureStatus, rise } from "./shared";

export type PortfolioVenture = ProductSummary & { history: MetricsSnapshot[]; lastActivityAt: string | null };

type View = "cards" | "table";
type Sort = "activity" | "mrr" | "stage" | "name";
const VIEW_KEY = "vsos.ventures.view";

export function Portfolio({ ventures }: { ventures: PortfolioVenture[] }) {
  const { t, f } = useI18n();
  const router = useRouter();
  const { openNewVenture } = useShell();
  const [view, setView] = useState<View>("cards");
  const [sort, setSort] = useState<Sort>("activity");

  useEffect(() => {
    try {
      const v = localStorage.getItem(VIEW_KEY);
      if (v === "cards" || v === "table") setView(v);
    } catch {}
  }, []);
  const changeView = (v: View) => {
    setView(v);
    try {
      localStorage.setItem(VIEW_KEY, v);
    } catch {}
  };

  const sorted = useMemo(() => {
    const list = [...ventures];
    const ts = (v: PortfolioVenture) => (v.lastActivityAt ? new Date(v.lastActivityAt).getTime() : 0);
    const stage = (v: PortfolioVenture) => LIFECYCLE.indexOf(v.status);
    if (sort === "activity") list.sort((a, b) => b.activeRuns + b.pendingApprovals - (a.activeRuns + a.pendingApprovals) || ts(b) - ts(a));
    if (sort === "mrr") list.sort((a, b) => (b.metrics?.mrrUsd ?? -1) - (a.metrics?.mrrUsd ?? -1));
    if (sort === "stage") list.sort((a, b) => stage(b) - stage(a));
    if (sort === "name") list.sort((a, b) => a.name.localeCompare(b.name));
    return list;
  }, [ventures, sort]);

  const totals = useMemo(
    () => ({
      mrr: ventures.reduce((s, v) => s + (v.metrics?.mrrUsd ?? 0), 0),
      measured: ventures.filter((v) => v.metrics).length,
      spent: ventures.reduce((s, v) => s + v.budget.spentUsd, 0),
      allocated: ventures.reduce((s, v) => s + v.budget.allocatedUsd, 0),
      missions: ventures.reduce((s, v) => s + v.activeRuns, 0),
      decisions: ventures.reduce((s, v) => s + v.pendingApprovals, 0),
    }),
    [ventures],
  );

  return (
    <div className="space-y-6 lg:space-y-8">
      <motion.div {...rise(0)} className="pt-2">
        <SectionTitle
          eyebrow={t("ventures:portfolio.eyebrow")}
          title={
            <>
              {t("ventures:portfolio.titleLead")} <span className="font-serif font-normal italic text-gradient">{t("ventures:portfolio.titleAccent")}</span>
            </>
          }
          subtitle={t("ventures:portfolio.subtitle", { count: ventures.length })}
          action={
            <div className="flex flex-wrap items-center gap-2">
              <ButtonLink href="/intake" variant="primary" size="lg">
                <Plus className="h-4 w-4" />
                {t("nav.intake")}
              </ButtonLink>
              <Button variant="ghost" size="lg" onClick={openNewVenture}>
                {t("ventures:portfolio.quickRegister")}
              </Button>
            </div>
          }
        />
      </motion.div>

      {ventures.length > 0 && (
        <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
          <SummaryTile i={1} icon={<TrendingUp />} label={t("ventures:portfolio.totalMrr")} value={totals.measured ? f.usdCompact(totals.mrr) : "—"} sub={t("ventures:portfolio.measured", { count: totals.measured, total: ventures.length })} />
          <SummaryTile
            i={2}
            icon={<CircleDollarSign />}
            label={t("ventures:portfolio.budgetUsed")}
            value={f.usd(totals.spent)}
            sub={t("ventures:portfolio.ofAllocated", { amount: f.usdCompact(totals.allocated) })}
            extra={<Meter value={totals.spent} max={totals.allocated} className="mt-3" />}
          />
          <SummaryTile i={3} icon={<Rocket />} label={t("ventures:portfolio.activeMissions")} value={f.number(totals.missions)} sub={t("ventures:portfolio.acrossVentures", { count: ventures.length })} />
          <SummaryTile
            i={4}
            icon={<Hand />}
            label={t("ventures:portfolio.pendingDecisions")}
            value={f.number(totals.decisions)}
            sub={totals.decisions > 0 ? t("ventures:portfolio.needsYou") : t("ventures:portfolio.allClear")}
            highlight={totals.decisions > 0}
          />
        </div>
      )}

      <motion.div {...rise(3)} className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 text-[12.5px] text-ink-3">
          <span className="hidden whitespace-nowrap sm:inline">{t("ventures:portfolio.sortBy")}</span>
          <Select value={sort} onChange={(e) => setSort(e.target.value as Sort)} className="h-9 w-auto rounded-full pe-9 text-[13px]" aria-label={t("ventures:portfolio.sortBy")}>
            <option value="activity">{t("ventures:portfolio.sort.activity")}</option>
            <option value="mrr">{t("ventures:portfolio.sort.mrr")}</option>
            <option value="stage">{t("ventures:portfolio.sort.stage")}</option>
            <option value="name">{t("ventures:portfolio.sort.name")}</option>
          </Select>
        </div>
        <Segmented
          value={view}
          onChange={changeView}
          items={[
            { value: "cards", label: <span className="flex items-center gap-1.5 py-1"><LayoutGrid className="h-3.5 w-3.5" />{t("ventures:portfolio.view.cards")}</span> },
            { value: "table", label: <span className="flex items-center gap-1.5 py-1"><Rows3 className="h-3.5 w-3.5" />{t("ventures:portfolio.view.table")}</span> },
          ]}
        />
      </motion.div>

      {ventures.length === 0 ? (
        <EmptyState
          className="py-16"
          icon={<Sparkles className="h-5 w-5" />}
          title={t("ventures:portfolio.empty")}
          hint={t("ventures:portfolio.emptyHint")}
          action={
            <ButtonLink href="/intake" variant="primary" size="sm">
              <Plus className="h-4 w-4" />
              {t("nav.intake")}
            </ButtonLink>
          }
        />
      ) : view === "cards" ? (
        <div className="grid gap-4 md:grid-cols-2 2xl:grid-cols-3">
          {sorted.map((v, i) => (
            <motion.div key={v.id} {...rise(i + 4)}>
              <VentureCard v={v} />
            </motion.div>
          ))}
          <motion.button
            {...rise(sorted.length + 4)}
            onClick={() => router.push("/intake")}
            className="group flex min-h-56 flex-col items-center justify-center gap-3 rounded-[var(--radius-panel)] border border-dashed border-line-strong p-6 text-center transition-colors hover:border-accent-line hover:bg-accent-soft"
          >
            <span className="grid h-12 w-12 place-items-center rounded-2xl bg-surface-2 text-ink-3 transition-colors group-hover:text-accent">
              <Plus className="h-5 w-5" />
            </span>
            <span className="font-display text-[15px] font-medium text-ink-1">{t("ventures:portfolio.addTitle")}</span>
            <span className="max-w-64 text-[12.5px] leading-relaxed text-ink-3">{t("ventures:portfolio.addHint")}</span>
          </motion.button>
        </div>
      ) : (
        <motion.div {...rise(4)}>
          <PortfolioTable ventures={sorted} />
        </motion.div>
      )}
    </div>
  );
}

function SummaryTile({ i, icon, label, value, sub, extra, highlight }: { i: number; icon: ReactNode; label: string; value: string; sub?: string; extra?: ReactNode; highlight?: boolean }) {
  return (
    <motion.div {...rise(i)} className={cn("panel p-4 sm:p-5", highlight && "ring-glow")}>
      <div className="flex items-center justify-between gap-2">
        <span className="truncate text-[12.5px] text-ink-3">{label}</span>
        <span className={cn("grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-surface-2 text-ink-3 [&>svg]:h-3.5 [&>svg]:w-3.5", highlight && "bg-warning/10 text-warning")}>{icon}</span>
      </div>
      <div className="num mt-3 text-[24px] font-semibold leading-none text-ink-1 sm:text-[28px]">{value}</div>
      {sub && <div className="mt-2 truncate text-[12px] text-ink-3">{sub}</div>}
      {extra}
    </motion.div>
  );
}

function VentureCard({ v }: { v: PortfolioVenture }) {
  const { t, f } = useI18n();
  const mrrSeries = v.history.map((m) => m.mrrUsd);
  const hasTrend = mrrSeries.length >= 2 && mrrSeries.some((x) => x !== mrrSeries[0]);
  const first = v.history[0]?.mrrUsd ?? 0;
  const last = v.metrics?.mrrUsd ?? 0;
  const change = hasTrend && first > 0 ? (last - first) / first : null;
  const budgetRatio = v.budget.allocatedUsd > 0 ? v.budget.spentUsd / v.budget.allocatedUsd : 0;

  return (
    <Link href={`/ventures/${v.id}`} className="panel panel-interactive group relative flex h-full flex-col overflow-hidden p-5">
      <span
        className="pointer-events-none absolute -top-24 end-[-60px] h-48 w-48 rounded-full opacity-40 blur-3xl transition-opacity duration-500 group-hover:opacity-70"
        style={{ background: "radial-gradient(circle, color-mix(in oklab, var(--accent) 40%, transparent), transparent 70%)" }}
        aria-hidden
      />
      <div className="relative flex items-start gap-3">
        <Monogram name={v.name} size={44} />
        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-2">
            <h3 className="truncate font-display text-[17px] font-medium tracking-tight text-ink-1">{v.name}</h3>
            <ArrowUpRight className="h-4 w-4 shrink-0 text-ink-4 transition-colors group-hover:text-accent rtl:-scale-x-100" />
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-2">
            <VentureStatus status={v.status} />
            <span className="font-mono text-[11px] text-ink-4" dir="ltr">
              {v.slug}
            </span>
          </div>
        </div>
      </div>

      <p className={cn("relative mt-4 line-clamp-2 min-h-[2.8em] text-[13px] leading-relaxed", v.tagline ? "text-ink-2" : "italic text-ink-4")}>{v.tagline ?? t("ventures:portfolio.noTagline")}</p>

      <LifecycleLadder status={v.status} className="relative mt-4" />

      <div className="relative mt-5 grid grid-cols-[1fr_auto] items-end gap-4">
        <div className="min-w-0">
          <div className="eyebrow">{t("ventures:kpi.mrr")}</div>
          <div className="mt-1 flex items-baseline gap-2">
            <span className="num text-[24px] font-semibold leading-none text-ink-1">{v.metrics ? f.usdCompact(v.metrics.mrrUsd) : "—"}</span>
            {change !== null && (
              <span className={cn("tabular text-[11.5px] font-medium", change >= 0 ? "text-good-ink" : "text-critical-ink")} dir="ltr">
                {change >= 0 ? "▲" : "▼"} {f.percent(Math.abs(change))}
              </span>
            )}
          </div>
          <div className="mt-1 text-[11.5px] text-ink-3">
            {v.metrics ? t("ventures:portfolio.users", { count: v.metrics.activeUsers, value: f.compact(v.metrics.activeUsers) }) : t("ventures:kpi.notMeasured")}
          </div>
        </div>
        <div className="w-28 sm:w-32">
          {hasTrend ? (
            <Sparkline values={mrrSeries} height={40} />
          ) : (
            <div className="flex h-10 items-center justify-center gap-1.5 rounded-lg border border-dashed border-line text-[10.5px] text-ink-4">
              <LineChart className="h-3 w-3" />
              {t("ventures:portfolio.noTrend")}
            </div>
          )}
        </div>
      </div>

      <div className="relative mt-5">
        <div className="mb-1.5 flex items-center justify-between gap-2 text-[11.5px]">
          <span className="text-ink-3">{t("ventures:portfolio.budget")}</span>
          <span className="tabular text-ink-2">
            {f.usd(v.budget.spentUsd)} <span className="text-ink-4">/ {f.usdCompact(v.budget.allocatedUsd)}</span>
          </span>
        </div>
        <Meter value={v.budget.spentUsd} max={v.budget.allocatedUsd} />
        <div className="mt-1.5 text-[11px] text-ink-3">{v.budget.allocatedUsd > 0 ? t("ventures:portfolio.budgetPct", { pct: f.percent(budgetRatio) }) : t("ventures:portfolio.noBudget")}</div>
      </div>

      <div className="relative mt-auto flex flex-wrap items-center gap-2 border-t border-line pt-4 text-[11.5px]">
        <span className={cn("inline-flex items-center gap-1.5 rounded-full px-2.5 py-1", v.activeRuns > 0 ? "bg-accent-soft text-ink-1" : "bg-surface-2 text-ink-3")}>
          <Rocket className="h-3 w-3 rtl:-scale-x-100" />
          {t("ventures:portfolio.missions", { count: v.activeRuns })}
        </span>
        <span className={cn("inline-flex items-center gap-1.5 rounded-full px-2.5 py-1", v.pendingApprovals > 0 ? "bg-warning/10 text-warning" : "bg-surface-2 text-ink-3")}>
          <Hand className="h-3 w-3" />
          {t("ventures:portfolio.decisions", { count: v.pendingApprovals })}
        </span>
        <span className="ms-auto text-ink-3">{v.lastActivityAt ? <RelativeTime date={v.lastActivityAt} /> : t("ventures:portfolio.noActivity")}</span>
      </div>
    </Link>
  );
}

function PortfolioTable({ ventures }: { ventures: PortfolioVenture[] }) {
  const { t, f } = useI18n();
  const cols = [
    t("ventures:table.venture"),
    t("ventures:table.stage"),
    t("ventures:kpi.mrr"),
    t("ventures:table.trend"),
    t("ventures:kpi.users"),
    t("ventures:table.ltvCac"),
    t("ventures:table.budget"),
    t("ventures:table.missions"),
    t("ventures:table.decisions"),
    t("ventures:table.lastActivity"),
  ];
  return (
    <div className="panel overflow-hidden">
      <div className="overflow-x-auto">
        <table className="w-full min-w-[980px] text-[13px]">
          <thead>
            <tr className="border-b border-line text-start">
              {cols.map((c, i) => (
                <th key={c} className={cn("eyebrow whitespace-nowrap px-4 py-3 font-medium", i >= 2 && i !== 3 ? "text-end" : "text-start")}>
                  {c}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {ventures.map((v) => {
              const m = v.metrics;
              const ratio = m?.ltvUsd != null && m?.cacUsd ? m.ltvUsd / m.cacUsd : null;
              const series = v.history.map((x) => x.mrrUsd);
              return (
                <tr key={v.id} className="group transition-colors hover:bg-white/[0.02]">
                  <td className="px-4 py-3">
                    <Link href={`/ventures/${v.id}`} className="flex items-center gap-3">
                      <Monogram name={v.name} size={30} />
                      <span className="min-w-0">
                        <span className="block truncate font-medium text-ink-1 group-hover:text-accent">{v.name}</span>
                        <span className="block max-w-56 truncate text-[11.5px] text-ink-3">{v.tagline ?? "—"}</span>
                      </span>
                    </Link>
                  </td>
                  <td className="px-4 py-3">
                    <VentureStatus status={v.status} />
                  </td>
                  <td className="num px-4 py-3 text-end text-ink-1">{m ? f.usd(m.mrrUsd) : <span className="text-ink-4">—</span>}</td>
                  <td className="w-28 px-4 py-3">{series.length >= 2 ? <Sparkline values={series} height={26} /> : <span className="text-[11.5px] text-ink-4">—</span>}</td>
                  <td className="tabular px-4 py-3 text-end text-ink-2">{m ? f.number(m.activeUsers) : <span className="text-ink-4">—</span>}</td>
                  <td className="tabular px-4 py-3 text-end text-ink-2">{ratio !== null ? `${f.number(ratio)}×` : <span className="text-ink-4">—</span>}</td>
                  <td className="px-4 py-3">
                    <div className="ms-auto w-32">
                      <div className="tabular mb-1 text-end text-[11.5px] text-ink-2">
                        {f.usd(v.budget.spentUsd)} <span className="text-ink-4">/ {f.usdCompact(v.budget.allocatedUsd)}</span>
                      </div>
                      <Meter value={v.budget.spentUsd} max={v.budget.allocatedUsd} />
                    </div>
                  </td>
                  <td className="tabular px-4 py-3 text-end text-ink-1">{v.activeRuns}</td>
                  <td className={cn("tabular px-4 py-3 text-end", v.pendingApprovals > 0 ? "font-medium text-warning" : "text-ink-3")}>{v.pendingApprovals}</td>
                  <td className="whitespace-nowrap px-4 py-3 text-end text-[12px]">{v.lastActivityAt ? <RelativeTime date={v.lastActivityAt} /> : <span className="text-ink-4">—</span>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
