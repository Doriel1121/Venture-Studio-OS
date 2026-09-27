"use client";

import { ChevronRight, History, Loader2, ScrollText, ShieldCheck, Siren, X } from "lucide-react";
import Link from "next/link";
import { motion } from "motion/react";
import { useMemo, useState } from "react";
import { useI18n } from "@/i18n/client";
import type { MessageKey } from "@/i18n/translator";
import { AgentTag, SectionTitle } from "../ui/domain";
import { Tabs } from "../ui/interactive";
import { EmptyState, cn } from "../ui/primitives";
import { ActionDrawer, formatMs } from "./action-drawer";
import { ChangesTab } from "./changes-tab";
import { IncidentsTab } from "./incidents-tab";
import { DecisionChip, ExecModeBadge, KillBanner, RiskChip, SelectBox, VentureSelect, rise, useUrlParams } from "./ui";
import type { ActionDecision, ActionRow, ActionStatus, ChangeRow, IncidentRow, KillSwitchState, VentureRef } from "./types";

export type TrailTab = "actions" | "changes" | "incidents";

const STATUSES: ActionStatus[] = ["proposed", "awaiting_approval", "approved", "denied", "executing", "succeeded", "failed", "rolled_back"];
const DECISIONS: ActionDecision[] = ["auto_policy", "auto_trust", "ceo_approved", "gate_approved", "ceo_rejected", "denied_guard", "denied_policy", "denied_kill_switch", "denied_role", "denied_rate_limit"];

export interface TrailFilters {
  venture: string;
  status: string;
  tool: string;
  istatus: string;
}

export function TrailView({
  tab: initialTab,
  actions,
  changes,
  incidents,
  ventures,
  tools,
  filters,
  killSwitch,
}: {
  tab: TrailTab;
  actions: ActionRow[];
  changes: ChangeRow[];
  incidents: IncidentRow[];
  ventures: VentureRef[];
  tools: Array<{ id: string; title: string }>;
  filters: TrailFilters;
  killSwitch: KillSwitchState | null;
}) {
  const { t } = useI18n();
  const { update, pending } = useUrlParams();
  const [tab, setTab] = useState<TrailTab>(initialTab);
  const names = useMemo(() => new Map(ventures.map((v) => [v.id, v.name])), [ventures]);

  const switchTab = (v: TrailTab) => {
    setTab(v);
    update({ tab: v === "actions" ? null : v });
  };

  return (
    <div className="space-y-6 lg:space-y-8">
      {killSwitch && <KillBanner state={killSwitch} />}
      <motion.div {...rise(0)}>
        <SectionTitle
          eyebrow={t("governance:trail.eyebrow")}
          title={t("governance:trail.title")}
          subtitle={t("governance:trail.subtitle")}
          action={
            <div className="flex w-full items-center gap-2 sm:w-auto">
              {pending && <Loader2 className="h-4 w-4 animate-spin text-ink-3" aria-hidden />}
              <VentureSelect ventures={ventures} value={filters.venture} onChange={(v) => update({ venture: v })} allLabel={t("governance:venture.all")} className="w-full sm:w-64" />
            </div>
          }
        />
      </motion.div>

      <motion.div {...rise(1)}>
        <Tabs<TrailTab>
          value={tab}
          onChange={switchTab}
          items={[
            { value: "actions", label: <span className="flex items-center gap-2"><ShieldCheck className="h-4 w-4" aria-hidden />{t("governance:trail.tab.actions")}</span>, count: actions.length },
            { value: "changes", label: <span className="flex items-center gap-2"><History className="h-4 w-4" aria-hidden />{t("governance:trail.tab.changes")}</span>, count: changes.length },
            { value: "incidents", label: <span className="flex items-center gap-2"><Siren className="h-4 w-4" aria-hidden />{t("governance:trail.tab.incidents")}</span>, count: incidents.length },
          ]}
        />
      </motion.div>

      <div className={cn("transition-opacity", pending && "opacity-60")}>
        {tab === "actions" && <ActionsTab actions={actions} names={names} tools={tools} filters={filters} update={update} />}
        {tab === "changes" && <ChangesTab changes={changes} names={names} />}
        {tab === "incidents" && <IncidentsTab incidents={incidents} changes={changes} names={names} ventures={ventures} filters={filters} update={update} />}
      </div>
    </div>
  );
}

// ─── Actions ─────────────────────────────────────────────────────────────────

function ActionsTab({
  actions,
  names,
  tools,
  filters,
  update,
}: {
  actions: ActionRow[];
  names: Map<string, string>;
  tools: Array<{ id: string; title: string }>;
  filters: TrailFilters;
  update: (p: Record<string, string | null>) => void;
}) {
  const { t, f, locale } = useI18n();
  const [decision, setDecision] = useState<string>("");
  const [open, setOpen] = useState<ActionRow | null>(null);
  const shown = decision ? actions.filter((a) => (decision === "none" ? a.decision === null : a.decision === decision)) : actions;
  const hasFilters = !!(filters.status || filters.tool || decision);

  const stats = [
    { key: "total", n: actions.length },
    { key: "executed", n: actions.filter((a) => a.status === "succeeded" || a.status === "failed" || a.status === "rolled_back").length },
    { key: "blocked", n: actions.filter((a) => a.status === "denied").length },
    { key: "waiting", n: actions.filter((a) => a.status === "awaiting_approval").length },
    { key: "simulated", n: actions.filter((a) => a.executionMode !== "live" && (a.status === "succeeded" || a.status === "failed")).length },
  ];

  // Day groups for the timeline
  const groups = useMemo(() => {
    const m = new Map<string, ActionRow[]>();
    for (const a of shown) {
      const k = new Date(a.createdAt).toDateString();
      m.set(k, [...(m.get(k) ?? []), a]);
    }
    return [...m.entries()];
  }, [shown]);

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
        {stats.map((s) => (
          <div key={s.key} className="panel px-4 py-3.5 first:col-span-2 sm:first:col-span-1">
            <div className="text-[11.5px] text-ink-3">{t(`governance:trail.stat.${s.key}` as MessageKey)}</div>
            <div className="num mt-1 text-[26px] font-semibold leading-none text-ink-1">{f.number(s.n)}</div>
          </div>
        ))}
      </div>

      <div className="panel grid gap-3 p-4 sm:grid-cols-3 sm:p-5">
        <SelectBox aria-label={t("governance:trail.filter.status")} value={filters.status} onChange={(e) => update({ status: e.target.value })}>
          <option value="">{t("governance:trail.filter.allStatuses")}</option>
          {STATUSES.map((s) => (
            <option key={s} value={s}>
              {t(`governance:actionStatus.${s}` as MessageKey)}
            </option>
          ))}
        </SelectBox>
        <SelectBox aria-label={t("governance:trail.filter.tool")} value={filters.tool} onChange={(e) => update({ tool: e.target.value })}>
          <option value="">{t("governance:trail.filter.allTools")}</option>
          {tools.map((x) => (
            <option key={x.id} value={x.id}>
              {x.title}
            </option>
          ))}
        </SelectBox>
        <div className="flex items-center gap-2">
          <SelectBox aria-label={t("governance:trail.filter.decision")} value={decision} onChange={(e) => setDecision(e.target.value)} className="flex-1">
            <option value="">{t("governance:trail.filter.allDecisions")}</option>
            {DECISIONS.map((d) => (
              <option key={d} value={d}>
                {t(`governance:decision.${d}` as MessageKey)}
              </option>
            ))}
            <option value="none">{t("governance:decision.pending")}</option>
          </SelectBox>
          {hasFilters && (
            <button
              type="button"
              onClick={() => {
                setDecision("");
                update({ status: null, tool: null });
              }}
              className="grid h-10 w-10 shrink-0 place-items-center rounded-full text-ink-3 hover:bg-white/5 hover:text-ink-1"
              aria-label={t("governance:trail.filter.clear")}
            >
              <X className="h-4 w-4" aria-hidden />
            </button>
          )}
        </div>
      </div>

      {actions.length === 0 && !hasFilters ? (
        <EmptyState
          className="py-14"
          icon={<ScrollText className="h-5 w-5" />}
          title={t("governance:trail.actions.empty")}
          hint={t("governance:trail.actions.emptyHint")}
          action={
            <Link href="/governance" className="text-[12.5px] text-accent hover:underline">
              {t("governance:trail.actions.emptyLink")}
            </Link>
          }
        />
      ) : shown.length === 0 ? (
        <EmptyState icon={<ScrollText className="h-5 w-5" />} title={t("governance:trail.actions.noMatch")} hint={t("governance:trail.actions.noMatchHint")} />
      ) : (
        <div className="space-y-6">
          {groups.map(([day, rows]) => (
            <section key={day}>
              <div className="eyebrow mb-2.5 flex items-center gap-2">
                {f.date(rows[0]!.createdAt)}
                <span className="h-px flex-1 bg-line" aria-hidden />
                <span className="tabular normal-case tracking-normal">{t("governance:trail.actions.count", { count: rows.length })}</span>
              </div>
              <ol className="panel divide-y divide-line overflow-hidden">
                {rows.map((a) => (
                  <li key={a.id}>
                    <button type="button" onClick={() => setOpen(a)} className="group relative grid w-full gap-2 px-4 py-3.5 text-start transition-colors hover:bg-white/[0.025] sm:px-5 lg:grid-cols-[76px_minmax(0,2fr)_minmax(0,2.4fr)_auto] lg:items-center lg:gap-4">
                      <span className="tabular hidden text-[12px] text-ink-3 lg:block" dir="ltr">
                        {new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit" }).format(new Date(a.createdAt))}
                      </span>
                      <span className="min-w-0">
                        <span className="block truncate text-[13.5px] font-medium text-ink-1 rtl:text-right" dir="auto">
                          {a.title}
                        </span>
                        <span className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11.5px] text-ink-3">
                          {a.agentRole ? <AgentTag role={a.agentRole} className="text-[11.5px]" /> : <span>{t("governance:trail.system")}</span>}
                          {a.productId && <span className="truncate">{names.get(a.productId) ?? ""}</span>}
                          <span className="tabular lg:hidden">{f.dateTime(a.createdAt)}</span>
                        </span>
                      </span>
                      <span className="flex flex-wrap items-center gap-1.5">
                        <RiskChip risk={a.effectiveRisk} escalatedFrom={a.risk} />
                        <DecisionChip decision={a.decision} status={a.status} />
                        {a.status !== "denied" && a.status !== "proposed" && a.status !== "awaiting_approval" && <ExecModeBadge mode={a.executionMode} />}
                      </span>
                      <span className="flex items-center gap-3 text-[12px] text-ink-3 lg:justify-end">
                        <span className="tabular">{formatMs(a.durationMs, locale)}</span>
                        {a.outcome !== "unknown" && (
                          <span className={cn("text-[11.5px]", a.outcome === "good" ? "text-good-ink" : "text-critical-ink")}>{t(`governance:outcome.short.${a.outcome}` as MessageKey)}</span>
                        )}
                        <ChevronRight className="h-4 w-4 text-ink-4 transition-colors group-hover:text-accent rtl:-scale-x-100" aria-hidden />
                      </span>
                    </button>
                  </li>
                ))}
              </ol>
            </section>
          ))}
        </div>
      )}

      <ActionDrawer row={open} onClose={() => setOpen(null)} ventureName={open?.productId ? names.get(open.productId) ?? null : null} />
    </div>
  );
}
