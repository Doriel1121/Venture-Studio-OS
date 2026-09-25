"use client";

import { ArrowUpRight, CircleDollarSign, Gauge, Hand, Inbox, Rocket, Sparkles, TrendingUp } from "lucide-react";
import Link from "next/link";
import { motion } from "motion/react";
import { useEffect, useState, type ReactNode } from "react";
import { useI18n } from "@/i18n/client";
import type { MessageKey } from "@/i18n/translator";
import { AGENT_META, parseNode } from "@/lib/agents";
import type { Approval, Overview, ProductSummary } from "@/lib/types";
import { AreaChart } from "../charts/charts";
import { ActivityFeed } from "../live/activity-feed";
import { AgentOrbit } from "../live/agent-orbit";
import { useShell } from "../shell/shell-context";
import { AgentAvatar, RelativeTime, StatusPill } from "../ui/domain";
import { Button, EmptyState, Meter, Panel, cn } from "../ui/primitives";

const rise = (i: number) => ({ initial: { opacity: 0, y: 14 }, animate: { opacity: 1, y: 0 }, transition: { delay: 0.05 * i, duration: 0.6, ease: [0.22, 1, 0.36, 1] as const } });

export function CommandCenter({ overview, ventures, approvals }: { overview: Overview; ventures: ProductSummary[]; approvals: Approval[] }) {
  const { t, f } = useI18n();
  const { openLaunch } = useShell();
  const { totals } = overview;

  return (
    <div className="space-y-6 lg:space-y-8">
      <Hero totals={totals} />

      <div className="grid items-start gap-6 xl:grid-cols-12">
        <motion.div {...rise(1)} className="min-w-0 xl:col-span-7">
          <Panel
            glow
            eyebrow={t("command:orbit.eyebrow")}
            title={t("command:orbit.title")}
            action={
              <div className="hidden items-center gap-4 text-[11.5px] text-ink-3 sm:flex">
                <span className="flex items-center gap-1.5"><span className="h-px w-5 border-t border-dashed border-accent" />{t("command:orbit.legendFlow")}</span>
                <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full" style={{ background: AGENT_META.critic.color }} />{t("command:orbit.legendReview")}</span>
              </div>
            }
            bodyClassName="pt-2"
          >
            <AgentOrbit working={overview.working} activeMissions={totals.activeRuns} />
          </Panel>
        </motion.div>

        <motion.div {...rise(2)} className="min-w-0 xl:col-span-5">
          <Panel
            eyebrow={t("command:decisions.eyebrow")}
            title={t("command:decisions.title")}
            action={approvals.length > 0 && <Link href="/approvals" className="text-[12.5px] text-ink-3 hover:text-ink-1">{t("action.viewAll")}</Link>}
          >
            {approvals.length === 0 ? (
              <EmptyState icon={<Inbox className="h-5 w-5" />} title={t("command:decisions.empty")} hint={t("command:decisions.emptyHint")} />
            ) : (
              <ul className="space-y-2.5">
                {approvals.slice(0, 5).map((a, i) => (
                  <motion.li key={a.id} {...rise(i)}>
                    <Link href={`/approvals?id=${a.id}`} className="group flex items-start gap-3 rounded-2xl border border-line bg-surface-inset/50 p-3.5 transition-colors hover:border-accent-line hover:bg-accent-soft">
                      <AgentAvatar role={a.requestedBy} size={34} />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 text-[11px]">
                          <span className="rounded-full border border-warning/30 bg-warning/10 px-2 py-px font-medium text-warning">{t(`approval.${a.type}` as MessageKey)}</span>
                          <span className="truncate text-ink-3">{a.productName}</span>
                        </div>
                        <div className="mt-1.5 line-clamp-2 text-[13.5px] font-medium leading-snug text-ink-1">{a.title}</div>
                        <div className="mt-1 flex items-center gap-2 text-[11.5px]">
                          <RelativeTime date={a.createdAt} />
                          {a.amountUsd !== null && <span className="text-ink-2">· {f.usd(a.amountUsd)}</span>}
                        </div>
                      </div>
                      <ArrowUpRight className="mt-1 h-4 w-4 shrink-0 text-ink-4 transition-colors group-hover:text-accent rtl:-scale-x-100" />
                    </Link>
                  </motion.li>
                ))}
              </ul>
            )}
          </Panel>
        </motion.div>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
        <StatTile i={0} icon={<TrendingUp />} label={t("command:stat.mrr")} value={f.usdCompact(totals.mrrUsd)} sub={totals.mrrUsd > 0 ? t("command:stat.ventures", { count: totals.products }) : t("command:stat.noMetrics")} />
        <StatTile
          i={1}
          icon={<CircleDollarSign />}
          label={t("command:stat.spend")}
          value={f.usd(totals.spendMonthUsd)}
          sub={t("command:stat.spendOf", { budget: f.usdCompact(totals.budgetMonthUsd) })}
          extra={<Meter value={totals.spendMonthUsd} max={totals.budgetMonthUsd} className="mt-3" />}
        />
        <StatTile i={2} icon={<Rocket />} label={t("command:stat.missions")} value={f.number(totals.activeRuns)} sub={t("command:stat.ventures", { count: totals.products })} />
        <StatTile i={3} icon={<Hand />} label={t("command:stat.decisions")} value={f.number(totals.pendingApprovals)} sub={totals.pendingApprovals ? t("command:summary.decisions", { count: totals.pendingApprovals }) : t("command:summary.noDecisions")} highlight={totals.pendingApprovals > 0} />
      </div>

      <div className="grid gap-6 xl:grid-cols-12">
        <motion.div {...rise(3)} className="min-w-0 xl:col-span-7">
          <Panel eyebrow={t("command:spend.eyebrow")} title={t("command:spend.title")}>
            {overview.spendDaily.every((d) => d.usd === 0) ? (
              <EmptyState icon={<Gauge className="h-5 w-5" />} title={t("command:spend.empty")} />
            ) : (
              <AreaChart label={t("command:spend.label")} data={overview.spendDaily.map((d) => ({ x: d.date, y: d.usd }))} formatY={(v) => f.usd(v)} formatX={(x) => f.date(x)} />
            )}
          </Panel>
        </motion.div>
        <motion.div {...rise(4)} className="min-w-0 xl:col-span-5">
          <Panel eyebrow={<span className="flex items-center gap-2"><span className="pulse-dot text-good-ink" style={{ width: 6, height: 6 }} />{t("command:activity.eyebrow")}</span>} title={t("command:activity.title")} bodyClassName="max-h-[420px] overflow-y-auto">
            <ActivityFeed limit={25} emptyTitle={t("command:activity.empty")} emptyHint={t("command:activity.emptyHint")} />
          </Panel>
        </motion.div>
      </div>

      <div className="grid gap-6 xl:grid-cols-12">
        <motion.div {...rise(5)} className="min-w-0 xl:col-span-7">
          <Panel eyebrow={t("command:ventures.eyebrow")} title={t("command:ventures.title")} action={<Link href="/ventures" className="text-[12.5px] text-ink-3 hover:text-ink-1">{t("action.viewAll")}</Link>}>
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
        <motion.div {...rise(6)} className="min-w-0 xl:col-span-5">
          <Panel eyebrow={t("command:missions.eyebrow")} title={t("command:missions.title")} action={<Link href="/runs" className="text-[12.5px] text-ink-3 hover:text-ink-1">{t("action.viewAll")}</Link>}>
            {overview.recentRuns.length === 0 ? (
              <EmptyState icon={<Rocket className="h-5 w-5" />} title={t("command:missions.empty")} action={<Button variant="primary" size="sm" onClick={() => openLaunch()}>{t("action.newRun")}</Button>} />
            ) : (
              <ul className="-mx-2 divide-y divide-line">
                {overview.recentRuns.map((r) => {
                  const { role, step } = parseNode(r.currentNode);
                  return (
                    <li key={r.id}>
                      <Link href={`/runs/${r.id}`} className="flex items-center gap-3 rounded-xl px-2 py-3 hover:bg-white/[0.03]">
                        {role ? <AgentAvatar role={role} size={30} active={r.status === "running"} /> : <span className="grid h-[30px] w-[30px] place-items-center rounded-full bg-surface-3"><Rocket className="h-3.5 w-3.5 text-ink-3" /></span>}
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-[13.5px] text-ink-1">{r.goal}</div>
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
    <motion.section {...rise(0)} className="flex flex-col gap-5 pt-2 sm:flex-row sm:items-end sm:justify-between">
      <div>
        <div className="eyebrow mb-3">{t("appName")}</div>
        <h1 className="font-display text-[34px] font-medium leading-[1.05] tracking-tight text-ink-1 sm:text-[48px]">
          {t(greeting)}, <span className="font-serif font-normal italic text-gradient">{t("command:ceo")}</span>
        </h1>
        <p className="mt-3 text-[15px] text-ink-2">
          {totals.pendingApprovals > 0 ? (
            <Link href="/approvals" className="text-warning underline decoration-warning/40 underline-offset-4 hover:decoration-warning">
              {t("command:summary.decisions", { count: totals.pendingApprovals })}
            </Link>
          ) : (
            t("command:summary.noDecisions")
          )}
          <span className="mx-2 text-ink-4">·</span>
          {totals.activeRuns > 0 ? t("command:summary.missions", { count: totals.activeRuns }) : t("command:summary.noMissions")}
        </p>
      </div>
      <Button variant="primary" size="lg" onClick={() => openLaunch()} className="self-start sm:self-auto lg:hidden">
        <Rocket className="h-4 w-4 rtl:-scale-x-100" />
        {t("action.newRun")}
      </Button>
    </motion.section>
  );
}

function StatTile({ i, icon, label, value, sub, extra, highlight }: { i: number; icon: ReactNode; label: string; value: string; sub?: string; extra?: ReactNode; highlight?: boolean }) {
  return (
    <motion.div {...rise(i + 2)} className={cn("panel p-4 sm:p-5", highlight && "ring-glow")}>
      <div className="flex items-center justify-between">
        <span className="text-[12.5px] text-ink-3">{label}</span>
        <span className={cn("grid h-7 w-7 place-items-center rounded-lg bg-surface-2 text-ink-3 [&>svg]:h-3.5 [&>svg]:w-3.5", highlight && "bg-warning/10 text-warning")}>{icon}</span>
      </div>
      <div className="num mt-3 text-[26px] font-semibold leading-none text-ink-1 sm:text-[30px]">{value}</div>
      {sub && <div className="mt-2 truncate text-[12px] text-ink-3">{sub}</div>}
      {extra}
    </motion.div>
  );
}

function VentureCard({ v }: { v: ProductSummary }) {
  const { t, f } = useI18n();
  return (
    <Link href={`/ventures/${v.id}`} className="panel panel-interactive group block p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="grid h-8 w-8 place-items-center rounded-xl text-[13px] font-semibold text-accent-ink" style={{ background: "linear-gradient(135deg, var(--accent), var(--accent-2))" }}>
              {v.name.slice(0, 1)}
            </span>
            <div className="min-w-0">
              <div className="truncate text-[14.5px] font-medium text-ink-1">{v.name}</div>
              <div className="text-[11.5px] text-ink-3">{t(`productStatus.${v.status}` as MessageKey)}</div>
            </div>
          </div>
        </div>
        <ArrowUpRight className="h-4 w-4 text-ink-4 transition-colors group-hover:text-accent rtl:-scale-x-100" />
      </div>
      {v.tagline && <p className="mt-3 line-clamp-2 text-[12.5px] leading-relaxed text-ink-2">{v.tagline}</p>}
      <div className="mt-4 flex items-end justify-between gap-3">
        <div>
          <div className="eyebrow">MRR</div>
          <div className="num text-[18px] font-semibold text-ink-1">{f.usdCompact(v.metrics?.mrrUsd ?? 0)}</div>
        </div>
        <div className="flex flex-wrap justify-end gap-1.5 text-[11px]">
          {v.activeRuns > 0 && <span className="rounded-full bg-accent-soft px-2 py-0.5 text-ink-1">{t("command:ventures.running", { count: v.activeRuns })}</span>}
          {v.pendingApprovals > 0 && <span className="rounded-full bg-warning/10 px-2 py-0.5 text-warning">{t("command:ventures.pending", { count: v.pendingApprovals })}</span>}
        </div>
      </div>
      <div className="mt-3">
        <Meter value={v.budget.spentUsd} max={v.budget.allocatedUsd} />
        <div className="mt-1.5 text-[11px] text-ink-3">{t("command:ventures.budgetLeft", { amount: f.usd(v.budget.remainingUsd) })}</div>
      </div>
    </Link>
  );
}
