"use client";

import { Cpu, Gauge, LineChart, PiggyBank, Users } from "lucide-react";
import { useMemo } from "react";
import { useI18n } from "@/i18n/client";
import type { MessageKey } from "@/i18n/translator";
import { AGENT_META, ALL_ROLES } from "@/lib/agents";
import type { MetricsSnapshot, ProductDetail, SpendPoint, UsageRow } from "@/lib/types";
import { AreaChart, BarList, StackedColumns } from "../charts/charts";
import { AgentTag } from "../ui/domain";
import { Button, EmptyState, Meter, Panel } from "../ui/primitives";

export function OverviewTab({ product, metrics, spend, usage, onRecord }: { product: ProductDetail; metrics: MetricsSnapshot[]; spend: SpendPoint[]; usage: UsageRow[]; onRecord: () => void }) {
  const { t, f } = useI18n();
  const enough = metrics.length >= 2;

  return (
    <div className="space-y-6">
      <div className="grid gap-6 lg:grid-cols-2">
        <Panel eyebrow={t("ventures:overview.growthEyebrow")} title={t("ventures:kpi.mrr")}>
          {enough ? (
            <AreaChart height={200} label={t("ventures:kpi.mrr")} data={metrics.map((m) => ({ x: m.capturedAt, y: m.mrrUsd }))} formatY={(v) => f.usdCompact(v)} formatX={(x) => f.date(x)} />
          ) : (
            <TrendEmpty count={metrics.length} onRecord={onRecord} icon={<LineChart className="h-5 w-5" />} />
          )}
        </Panel>
        <Panel eyebrow={t("ventures:overview.growthEyebrow")} title={t("ventures:kpi.users")}>
          {enough ? (
            <AreaChart
              height={200}
              color="var(--accent-2)"
              label={t("ventures:kpi.users")}
              data={metrics.map((m) => ({ x: m.capturedAt, y: m.activeUsers }))}
              formatY={(v) => f.compact(v)}
              formatX={(x) => f.date(x)}
            />
          ) : (
            <TrendEmpty count={metrics.length} onRecord={onRecord} icon={<Users className="h-5 w-5" />} />
          )}
        </Panel>
      </div>

      <SpendPanel spend={spend} usage={usage} />

      <BudgetPanel product={product} />
      <UsagePanel usage={usage} />
    </div>
  );
}

function TrendEmpty({ count, onRecord, icon }: { count: number; onRecord: () => void; icon: React.ReactNode }) {
  const { t } = useI18n();
  return (
    <EmptyState
      className="py-8"
      icon={icon}
      title={t("ventures:overview.trendEmpty")}
      hint={t("ventures:overview.trendEmptyHint", { count })}
      action={
        <Button size="sm" variant="secondary" onClick={onRecord}>
          {t("ventures:hero.recordMetrics")}
        </Button>
      }
    />
  );
}

function SpendPanel({ spend, usage }: { spend: SpendPoint[]; usage: UsageRow[] }) {
  const { t, f } = useI18n();
  const total = spend.reduce((s, d) => s + d.total, 0);
  const calls = usage.reduce((s, u) => s + u.calls, 0);
  const series = ALL_ROLES.map((r) => ({ key: r, label: t(`agent.${r}` as MessageKey), color: AGENT_META[r].color }));
  const data = spend.map((d) => ({ x: d.date, values: d.byRole as Record<string, number> }));

  return (
    <Panel
      eyebrow={t("ventures:overview.spendEyebrow")}
      title={t("ventures:overview.spendTitle")}
      action={
        total > 0 && (
          <div className="text-end">
            <div className="num text-[18px] font-semibold text-ink-1">{f.usd(total)}</div>
            <div className="text-[11px] text-ink-3">{t("ventures:overview.last30")}</div>
          </div>
        )
      }
    >
      {total === 0 ? (
        <EmptyState
          className="py-8"
          icon={<Gauge className="h-5 w-5" />}
          title={t("ventures:overview.spendEmpty")}
          hint={calls > 0 ? t("ventures:overview.spendEmptyCalls", { count: calls }) : t("ventures:overview.spendEmptyHint")}
        />
      ) : (
        <StackedColumns label={t("ventures:overview.spendTitle")} data={data} series={series} formatY={(v) => f.usd(v)} formatX={(x) => f.date(x)} />
      )}
    </Panel>
  );
}

function BudgetPanel({ product }: { product: ProductDetail }) {
  const { t, f } = useI18n();
  const b = product.budget;
  const cats = Object.entries(b.spentByCategory)
    .filter(([, v]) => v > 0)
    .sort((a, z) => z[1] - a[1]);
  const known = ["llm", "content", "distribution", "infra", "other"];
  const ratio = b.allocatedUsd > 0 ? b.spentUsd / b.allocatedUsd : 0;

  return (
    <Panel eyebrow={t("ventures:budget.eyebrow", { month: f.date(b.periodStart) })} title={t("ventures:budget.title")}>
      <div className="grid gap-6 md:grid-cols-2 md:gap-8">
      <div>
      <div className="grid grid-cols-3 gap-3">
        {[
          { k: "allocated", v: b.allocatedUsd },
          { k: "spent", v: b.spentUsd },
          { k: "remaining", v: b.remainingUsd },
        ].map((x) => (
          <div key={x.k} className="min-w-0 rounded-xl border border-line bg-surface-inset/50 p-3">
            <div className="truncate text-[11px] text-ink-3">{t(`ventures:budget.${x.k}` as MessageKey)}</div>
            <div className="num mt-1 truncate text-[16px] font-semibold text-ink-1">{f.usdCompact(x.v)}</div>
          </div>
        ))}
      </div>
      <div className="mt-4">
        <Meter value={b.spentUsd} max={b.allocatedUsd} className="h-2" />
        <div className="mt-2 flex justify-between text-[11.5px] text-ink-3">
          <span>{b.allocatedUsd > 0 ? t("ventures:budget.used", { pct: f.percent(ratio) }) : t("ventures:portfolio.noBudget")}</span>
          <span className="tabular">{t("ventures:budget.monthly", { amount: f.usdCompact(b.monthlyBudgetUsd) })}</span>
        </div>
      </div>
      </div>
      <div className="border-t border-line pt-4 md:border-s md:border-t-0 md:ps-8 md:pt-0">
        <div className="eyebrow mb-3">{t("ventures:budget.byCategory")}</div>
        {cats.length === 0 ? (
          <div className="flex items-center gap-2 rounded-xl border border-dashed border-line-strong px-3 py-4 text-[12.5px] text-ink-3">
            <PiggyBank className="h-4 w-4 shrink-0" />
            {t("ventures:budget.noSpend")}
          </div>
        ) : (
          <BarList items={cats.map(([k, v]) => ({ key: k, label: known.includes(k) ? t(`ventures:budget.cat.${k}` as MessageKey) : k, value: v }))} format={(v) => f.usd(v)} />
        )}
      </div>
      </div>
    </Panel>
  );
}

function UsagePanel({ usage }: { usage: UsageRow[] }) {
  const { t, f } = useI18n();
  const rows = useMemo(() => [...usage].sort((a, b) => b.costUsd - a.costUsd || b.calls - a.calls), [usage]);
  const totals = rows.reduce((s, r) => ({ calls: s.calls + r.calls, tokens: s.tokens + r.inputTokens + r.outputTokens, cost: s.cost + r.costUsd }), { calls: 0, tokens: 0, cost: 0 });

  return (
    <Panel eyebrow={t("ventures:usage.eyebrow")} title={t("ventures:usage.title")} className="h-full" bodyClassName="px-0 pb-2 sm:px-0">
      {rows.length === 0 ? (
        <div className="px-5 pb-3 sm:px-6">
          <EmptyState className="py-8" icon={<Cpu className="h-5 w-5" />} title={t("ventures:usage.empty")} />
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[520px] text-[12.5px]">
            <thead>
              <tr className="border-b border-line">
                <th className="eyebrow px-5 py-2.5 text-start font-medium sm:px-6">{t("ventures:usage.agent")}</th>
                <th className="eyebrow px-3 py-2.5 text-start font-medium">{t("ventures:usage.model")}</th>
                <th className="eyebrow px-3 py-2.5 text-end font-medium">{t("ventures:usage.calls")}</th>
                <th className="eyebrow px-3 py-2.5 text-end font-medium">{t("ventures:usage.tokens")}</th>
                <th className="eyebrow px-5 py-2.5 text-end font-medium sm:px-6">{t("ventures:usage.cost")}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {rows.map((r, i) => (
                <tr key={`${r.agentRole}-${r.provider}-${r.model}-${i}`} className="hover:bg-white/[0.02]">
                  <td className="px-5 py-2.5 sm:px-6">{r.agentRole ? <AgentTag role={r.agentRole} /> : <span className="text-ink-3">{t("ventures:usage.studio")}</span>}</td>
                  <td className="px-3 py-2.5">
                    <span className="font-mono text-[11.5px] text-ink-2" dir="ltr">
                      {r.provider}/{r.model}
                    </span>
                  </td>
                  <td className="tabular px-3 py-2.5 text-end text-ink-1">{f.number(r.calls)}</td>
                  <td className="tabular whitespace-nowrap px-3 py-2.5 text-end text-ink-2" title={t("ventures:usage.tokenSplit", { input: f.number(r.inputTokens), output: f.number(r.outputTokens) })}>
                    {f.compact(r.inputTokens + r.outputTokens)}
                    <span className="ms-1.5 text-[10.5px] text-ink-4" dir="ltr">
                      {f.compact(r.inputTokens)}↓ {f.compact(r.outputTokens)}↑
                    </span>
                  </td>
                  <td className="tabular px-5 py-2.5 text-end text-ink-1 sm:px-6">{f.usd(r.costUsd)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-t border-line-strong">
                <td className="px-5 py-2.5 font-medium text-ink-2 sm:px-6" colSpan={2}>
                  {t("ventures:usage.total")}
                </td>
                <td className="tabular px-3 py-2.5 text-end font-medium text-ink-1">{f.number(totals.calls)}</td>
                <td className="tabular px-3 py-2.5 text-end font-medium text-ink-1">{f.compact(totals.tokens)}</td>
                <td className="tabular px-5 py-2.5 text-end font-medium text-ink-1 sm:px-6">{f.usd(totals.cost)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}
    </Panel>
  );
}
