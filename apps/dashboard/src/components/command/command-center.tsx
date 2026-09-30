"use client";

import { ArrowRight, ArrowUpRight, CheckCircle2, CircleDollarSign, Gauge, Hand, Rocket, Sparkles, TrendingUp } from "lucide-react";
import Link from "next/link";
import { motion } from "motion/react";
import { useEffect, useState, type ReactNode } from "react";
import { useI18n } from "@/i18n/client";
import type { MessageKey } from "@/i18n/translator";
import { parseNode } from "@/lib/agents";
import type { Approval, Overview, ProductSummary } from "@/lib/types";
import { AreaChart } from "../charts/charts";
import { ActivityFeed } from "../live/activity-feed";
import { AgentFlow } from "../live/agent-flow";
import { useShell } from "../shell/shell-context";
import { AgentAvatar, RelativeTime, StatusPill } from "../ui/domain";
import { Button, EmptyState, Meter, Panel, cn } from "../ui/primitives";

const rise = (i: number) => ({
  initial: { opacity: 0, y: 18, scale: 0.985 },
  animate: { opacity: 1, y: 0, scale: 1 },
  transition: { delay: 0.05 * i, type: "spring" as const, damping: 26, stiffness: 220 },
});

export function CommandCenter({ overview, ventures, approvals }: { overview: Overview; ventures: ProductSummary[]; approvals: Approval[] }) {
  const { t, f } = useI18n();
  const { openLaunch } = useShell();
  const { totals } = overview;

  return (
    <div className="space-y-5 lg:space-y-6">
      <Hero totals={totals} />

      <NeedsYou approvals={approvals} />

      <motion.div {...rise(2)}>
        <Panel eyebrow={t("command:orbit.eyebrow")} title={t("command:flow.title")} bodyClassName="pt-3 pb-6">
          <AgentFlow working={overview.working} />
        </Panel>
      </motion.div>

      <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
        <StatTile i={3} icon={<TrendingUp />} label={t("command:stat.mrr")} value={f.usdCompact(totals.mrrUsd)} sub={totals.mrrUsd > 0 ? t("command:stat.ventures", { count: totals.products }) : t("command:stat.noMetrics")} />
        <StatTile
          i={4}
          icon={<CircleDollarSign />}
          label={t("command:stat.spend")}
          value={f.usd(totals.spendMonthUsd)}
          sub={t("command:stat.spendOf", { budget: f.usdCompact(totals.budgetMonthUsd) })}
          extra={<Meter value={totals.spendMonthUsd} max={totals.budgetMonthUsd} className="mt-3" />}
        />
        <StatTile i={5} icon={<Rocket />} label={t("command:stat.missions")} value={f.number(totals.activeRuns)} sub={t("command:stat.ventures", { count: totals.products })} />
        <StatTile i={6} icon={<Hand />} label={t("command:stat.decisions")} value={f.number(totals.pendingApprovals)} sub={totals.pendingApprovals ? t("command:summary.decisions", { count: totals.pendingApprovals }) : t("command:summary.noDecisions")} highlight={totals.pendingApprovals > 0} />
      </div>

      <div className="grid gap-5 lg:gap-6 xl:grid-cols-12">
        <motion.div {...rise(7)} className="min-w-0 xl:col-span-7">
          <Panel eyebrow={t("command:spend.eyebrow")} title={t("command:spend.title")}>
            {overview.spendDaily.every((d) => d.usd === 0) ? (
              <EmptyState icon={<Gauge className="h-5 w-5" />} title={t("command:spend.empty")} />
            ) : (
              <AreaChart label={t("command:spend.label")} data={overview.spendDaily.map((d) => ({ x: d.date, y: d.usd }))} formatY={(v) => f.usd(v)} formatX={(x) => f.date(x)} />
            )}
          </Panel>
        </motion.div>
        <motion.div {...rise(8)} className="min-w-0 xl:col-span-5">
          <Panel eyebrow={<span className="flex items-center gap-2"><span className="pulse-dot text-good" style={{ width: 6, height: 6 }} />{t("command:activity.eyebrow")}</span>} title={t("command:activity.title")} bodyClassName="max-h-[420px] overflow-y-auto">
            <ActivityFeed limit={25} emptyTitle={t("command:activity.empty")} emptyHint={t("command:activity.emptyHint")} />
          </Panel>
        </motion.div>
      </div>

      <div className="grid gap-5 lg:gap-6 xl:grid-cols-12">
        <motion.div {...rise(9)} className="min-w-0 xl:col-span-7">
          <Panel eyebrow={t("command:ventures.eyebrow")} title={t("command:ventures.title")} action={<Link href="/ventures" className="rounded-full px-3 py-1.5 text-[12.5px] font-medium text-ink-2 hover:bg-surface-2 hover:text-ink-1">{t("action.viewAll")}</Link>}>
            {ventures.length === 0 ? (
              <EmptyState icon={<Sparkles className="h-5 w-5" />} title={t("command:ventures.empty")} />
            ) : (
              <div className="grid gap-3 sm:grid-cols-2">
                {ventures.map((v) => (
                  <VentureCard key={v.id} v={v} />
                ))}
              </div>
            )}
          </Panel>
        </motion.div>
        <motion.div {...rise(10)} className="min-w-0 xl:col-span-5">
          <Panel eyebrow={t("command:missions.eyebrow")} title={t("command:missions.title")} action={<Link href="/runs" className="rounded-full px-3 py-1.5 text-[12.5px] font-medium text-ink-2 hover:bg-surface-2 hover:text-ink-1">{t("action.viewAll")}</Link>}>
            {overview.recentRuns.length === 0 ? (
              <EmptyState icon={<Rocket className="h-5 w-5" />} title={t("command:missions.empty")} action={<Button variant="primary" size="sm" onClick={() => openLaunch()}>{t("action.newRun")}</Button>} />
            ) : (
              <ul className="-mx-2 space-y-1">
                {overview.recentRuns.map((r) => {
                  const { role, step } = parseNode(r.currentNode);
                  return (
                    <li key={r.id}>
                      <Link href={`/runs/${r.id}`} className="flex items-center gap-3 rounded-2xl px-2 py-2.5 transition-colors hover:bg-surface-2">
                        {role ? <AgentAvatar role={role} size={34} active={r.status === "running"} /> : <span className="grid h-[34px] w-[34px] place-items-center rounded-xl bg-surface-2"><Rocket className="h-3.5 w-3.5 text-ink-3" /></span>}
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-[13.5px] font-medium text-ink-1">{r.goal}</div>
                          <div className="mt-0.5 flex items-center gap-2 text-[11.5px] text-ink-3">
                            <span>{r.productName}</span>
                            <span>·</span>
                            <span>{t(`graph.${r.graph}` as MessageKey)}</span>
                            {role && step && r.status !== "completed" && <span className="hidden sm:inline">· {t("command:missions.at", { step: t(`agent.${role}` as MessageKey) })}</span>}
                          </div>
                        </div>
                        <StatusPill status={r.status} />
                      </Link>
                    </li>
                  );
                })}
              </ul>
            )}
          </Panel>
        </motion.div>
      </div>
    </div>
  );
}

function Hero({ totals }: { totals: Overview["totals"] }) {
  const { t } = useI18n();
  const { openLaunch } = useShell();
  const [greeting, setGreeting] = useState<MessageKey>("command:greeting.evening");
  useEffect(() => {
    const h = new Date().getHours();
    setGreeting(h < 5 ? "command:greeting.night" : h < 12 ? "command:greeting.morning" : h < 18 ? "command:greeting.afternoon" : h < 23 ? "command:greeting.evening" : "command:greeting.night");
  }, []);
  return (
    <motion.section {...rise(0)} className="flex flex-col gap-4 px-1 pt-2 sm:flex-row sm:items-end sm:justify-between">
      <div>
        <h1 className="font-display text-[32px] font-semibold leading-[1.05] tracking-[-0.035em] text-ink-1 sm:text-[44px]">
          {t(greeting)}, <span className="text-gradient">{t("command:ceo")}</span>
        </h1>
        <div className="mt-3 flex flex-wrap items-center gap-2 text-[13px]">
          {totals.pendingApprovals > 0 ? (
            <Link href="/approvals" className="inline-flex items-center gap-1.5 rounded-full bg-warning/12 px-3 py-1.5 font-medium text-warning-ink transition-colors hover:bg-warning/20">
              <Hand className="h-3.5 w-3.5" />
              {t("command:summary.decisions", { count: totals.pendingApprovals })}
            </Link>
          ) : (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-good/10 px-3 py-1.5 font-medium text-good-ink">
              <CheckCircle2 className="h-3.5 w-3.5" />
              {t("command:summary.noDecisions")}
            </span>
          )}
          <span className="inline-flex items-center gap-1.5 rounded-full bg-surface-1 px-3 py-1.5 text-ink-2 shadow-[var(--shadow-sm)] ring-1 ring-line">
            <Rocket className="h-3.5 w-3.5 rtl:-scale-x-100" />
            {totals.activeRuns > 0 ? t("command:summary.missions", { count: totals.activeRuns }) : t("command:summary.noMissions")}
          </span>
        </div>
      </div>
      <Button variant="primary" size="lg" onClick={() => openLaunch()} className="self-start sm:self-auto lg:hidden">
        <Rocket className="h-4 w-4 rtl:-scale-x-100" />
        {t("action.newRun")}
      </Button>
    </motion.section>
  );
}

/** Action-first: decisions waiting on the CEO, as cards you can open in one click. Hidden when the queue is empty. */
function NeedsYou({ approvals }: { approvals: Approval[] }) {
  const { t, f } = useI18n();
  if (approvals.length === 0) return null;
  const shown = approvals.slice(0, 4);
  return (
    <motion.section {...rise(1)} aria-labelledby="needs-title">
      <div className="mb-3 flex items-end justify-between gap-3 px-1">
        <div>
          <div className="eyebrow">{t("command:needs.eyebrow")}</div>
          <h2 id="needs-title" className="font-display text-[20px] font-semibold tracking-[-0.02em] text-ink-1">
            {t("command:needs.title")} <span className="ms-1 rounded-full bg-warning/15 px-2 py-0.5 align-middle text-[12px] font-semibold text-warning-ink tabular">{approvals.length}</span>
          </h2>
        </div>
        {approvals.length > shown.length && (
          <Link href="/approvals" className="inline-flex items-center gap-1 rounded-full px-3 py-1.5 text-[12.5px] font-medium text-ink-2 hover:bg-surface-1 hover:text-ink-1">
            {t("action.viewAll")}
            <ArrowRight className="h-3.5 w-3.5 rtl:-scale-x-100" />
          </Link>
        )}
      </div>
      <div className="-mx-4 flex snap-x snap-mandatory gap-3 overflow-x-auto px-4 pb-2 sm:mx-0 sm:grid sm:grid-cols-2 sm:overflow-visible sm:px-0 sm:pb-0 xl:grid-cols-4">
        {shown.map((a, i) => (
          <motion.div key={a.id} {...rise(i + 1)} className="w-[82%] shrink-0 snap-start sm:w-auto">
            <Link href={`/approvals?id=${a.id}`} className="panel panel-interactive group flex h-full flex-col gap-3 rounded-[22px] p-4">
              <div className="flex items-center gap-2.5">
                <AgentAvatar role={a.requestedBy} size={32} />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[11.5px] text-ink-3">{a.productName}</div>
                  <span className="inline-block rounded-full bg-warning/12 px-2 py-0.5 text-[11px] font-medium text-warning-ink">{t(`approval.${a.type}` as MessageKey)}</span>
                </div>
              </div>
              <div className="line-clamp-2 flex-1 text-[14px] font-medium leading-snug text-ink-1">{a.title}</div>
              <div className="flex items-center justify-between gap-2 text-[11.5px]">
                <span className="flex items-center gap-2">
                  <RelativeTime date={a.createdAt} />
                  {a.amountUsd !== null && <span className="font-medium text-ink-1">{f.usd(a.amountUsd)}</span>}
                </span>
                <span className="grid h-8 w-8 place-items-center rounded-full bg-surface-2 text-ink-2 transition-all duration-300 group-hover:bg-lime group-hover:text-accent-ink">
                  <ArrowUpRight className="h-4 w-4 rtl:-scale-x-100" />
                </span>
              </div>
            </Link>
          </motion.div>
        ))}
      </div>
    </motion.section>
  );
}

function StatTile({ i, icon, label, value, sub, extra, highlight }: { i: number; icon: ReactNode; label: string; value: string; sub?: string; extra?: ReactNode; highlight?: boolean }) {
  return (
    <motion.div {...rise(i)} className={cn("panel p-4 sm:p-5", highlight && "ring-1 ring-warning/40")}>
      <div className="flex items-center justify-between">
        <span className="text-[12.5px] font-medium text-ink-3">{label}</span>
        <span className={cn("grid h-8 w-8 place-items-center rounded-xl bg-surface-2 text-ink-2 [&>svg]:h-4 [&>svg]:w-4", highlight && "bg-warning/12 text-warning-ink")}>{icon}</span>
      </div>
      <div className="num mt-3 text-[28px] leading-none text-ink-1 sm:text-[34px]">{value}</div>
      {sub && <div className="mt-2 truncate text-[12px] text-ink-3">{sub}</div>}
      {extra}
    </motion.div>
  );
}

function VentureCard({ v }: { v: ProductSummary }) {
  const { t, f } = useI18n();
  return (
    <Link href={`/ventures/${v.id}`} className="group block rounded-[20px] bg-surface-2/60 p-4 ring-1 ring-line transition-all duration-300 hover:-translate-y-0.5 hover:bg-surface-1 hover:shadow-[var(--shadow-lift)]">
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-lime font-display text-[15px] font-semibold text-accent-ink">{v.name.slice(0, 1)}</span>
          <div className="min-w-0">
            <div className="truncate text-[14.5px] font-semibold text-ink-1">{v.name}</div>
            <div className="text-[11.5px] text-ink-3">{t(`productStatus.${v.status}` as MessageKey)}</div>
          </div>
        </div>
        <span className="grid h-8 w-8 place-items-center rounded-full text-ink-4 transition-all duration-300 group-hover:bg-lime group-hover:text-accent-ink">
          <ArrowUpRight className="h-4 w-4 rtl:-scale-x-100" />
        </span>
      </div>
      {v.tagline && <p className="mt-3 line-clamp-2 text-[12.5px] leading-relaxed text-ink-2">{v.tagline}</p>}
      <div className="mt-4 flex items-end justify-between gap-3">
        <div>
          <div className="eyebrow">MRR</div>
          <div className="num text-[20px] text-ink-1">{f.usdCompact(v.metrics?.mrrUsd ?? 0)}</div>
        </div>
        <div className="flex flex-wrap justify-end gap-1.5 text-[11px] font-medium">
          {v.activeRuns > 0 && <span className="rounded-full bg-accent-soft px-2 py-0.5 text-ink-1">{t("command:ventures.running", { count: v.activeRuns })}</span>}
          {v.pendingApprovals > 0 && <span className="rounded-full bg-warning/12 px-2 py-0.5 text-warning-ink">{t("command:ventures.pending", { count: v.pendingApprovals })}</span>}
        </div>
      </div>
      <div className="mt-3">
        <Meter value={v.budget.spentUsd} max={v.budget.allocatedUsd} />
        <div className="mt-1.5 text-[11px] text-ink-3">{t("command:ventures.budgetLeft", { amount: f.usd(v.budget.remainingUsd) })}</div>
      </div>
    </Link>
  );
}
