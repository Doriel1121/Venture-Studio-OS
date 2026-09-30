"use client";

import { ArrowUpRight, Filter, Hammer, Rocket, TrendingUp } from "lucide-react";
import { motion } from "motion/react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { useI18n } from "@/i18n/client";
import type { MessageKey } from "@/i18n/translator";
import { parseNode } from "@/lib/agents";
import type { ProductSummary, Run } from "@/lib/types";
import { useShell } from "../shell/shell-context";
import { AgentAvatar, RelativeTime, SectionTitle, StatusPill } from "../ui/domain";
import { Segmented, Select } from "../ui/interactive";
import { Button, EmptyState, cn } from "../ui/primitives";
import { ACTIVE_RUN, RUN_FILTERS, trackOf, type RunFilter } from "./run-model";
import { StageTrack } from "./stage-track";

const matches = (r: Run, f: RunFilter) =>
  f === "all" ? true : f === "active" ? ACTIVE_RUN.has(r.status) : f === "awaiting" ? r.status === "paused" : f === "completed" ? r.status === "completed" : r.status === "failed" || r.status === "cancelled";

const rise = (i: number) => ({ initial: { opacity: 0, y: 12 }, animate: { opacity: 1, y: 0 }, transition: { delay: Math.min(i, 12) * 0.04, duration: 0.5, ease: [0.22, 1, 0.36, 1] as const } });

export function RunsBoard({ runs, ventures, initialFilter, initialVenture }: { runs: Run[]; ventures: ProductSummary[]; initialFilter: RunFilter; initialVenture: string }) {
  const { t } = useI18n();
  const { openLaunch } = useShell();
  const router = useRouter();
  const pathname = usePathname();
  const [filter, setFilter] = useState<RunFilter>(initialFilter);
  const [venture, setVenture] = useState(initialVenture);

  const sync = (f: RunFilter, v: string) => {
    const q = new URLSearchParams();
    if (f !== "all") q.set("status", f);
    if (v) q.set("venture", v);
    const s = q.toString();
    router.replace(s ? `${pathname}?${s}` : pathname, { scroll: false });
  };

  const names = useMemo(() => new Map(ventures.map((v) => [v.id, v.name])), [ventures]);
  const scoped = useMemo(() => runs.filter((r) => !venture || r.productId === venture), [runs, venture]);
  const counts = useMemo(() => Object.fromEntries(RUN_FILTERS.map((f) => [f, scoped.filter((r) => matches(r, f)).length])) as Record<RunFilter, number>, [scoped]);
  const list = useMemo(() => scoped.filter((r) => matches(r, filter)), [scoped, filter]);

  return (
    <div className="space-y-6 lg:space-y-8">
      <motion.div {...rise(0)}>
        <SectionTitle
          eyebrow={t("runs:list.eyebrow")}
          title={t("runs:list.title")}
          subtitle={t("runs:list.subtitle")}
          action={
            <Button variant="primary" onClick={() => openLaunch(venture || undefined)}>
              <Rocket className="h-4 w-4 rtl:-scale-x-100" />
              {t("action.newRun")}
            </Button>
          }
        />
      </motion.div>

      <motion.div {...rise(1)} className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {(["active", "awaiting", "completed", "failed"] as const).map((k) => (
          <button
            key={k}
            onClick={() => {
              const next = filter === k ? "all" : k;
              setFilter(next);
              sync(next, venture);
            }}
            aria-pressed={filter === k}
            className={cn(
              "panel panel-interactive min-h-[76px] p-4 text-start",
              filter === k && "ring-glow",
              k === "awaiting" && counts.awaiting > 0 && "border-warning/30",
            )}
          >
            <div className="flex items-center gap-2 text-[12px] text-ink-3">
              <SummaryGlyph kind={k} />
              {t(`runs:filter.${k}` as MessageKey)}
            </div>
            <div className="num mt-2 text-[26px] font-semibold leading-none text-ink-1">{counts[k]}</div>
          </button>
        ))}
      </motion.div>

      <motion.div {...rise(2)} className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="-mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0">
          <Segmented
            value={filter}
            onChange={(v) => {
              setFilter(v);
              sync(v, venture);
            }}
            items={RUN_FILTERS.map((f) => ({
              value: f,
              label: (
                <span className="flex items-center gap-1.5 whitespace-nowrap py-1">
                  {t(`runs:filter.${f}` as MessageKey)}
                  <span className="tabular text-[11px] text-ink-4">{counts[f]}</span>
                </span>
              ),
            }))}
          />
        </div>
        <label className="relative flex items-center sm:w-64">
          <span className="sr-only">{t("runs:filter.venture")}</span>
          <Filter className="pointer-events-none absolute start-3.5 h-3.5 w-3.5 text-ink-3" aria-hidden />
          <Select
            value={venture}
            onChange={(e) => {
              setVenture(e.target.value);
              sync(filter, e.target.value);
            }}
            className="ps-9"
          >
            <option value="">{t("runs:filter.allVentures")}</option>
            {ventures.map((v) => (
              <option key={v.id} value={v.id}>
                {v.name}
              </option>
            ))}
          </Select>
        </label>
      </motion.div>

      {runs.length === 0 ? (
        <EmptyState
          icon={<Rocket className="h-5 w-5" />}
          title={t("runs:list.empty")}
          hint={t("runs:list.emptyHint")}
          action={
            <Button variant="primary" size="sm" onClick={() => openLaunch()}>
              {t("action.newRun")}
            </Button>
          }
        />
      ) : list.length === 0 ? (
        <EmptyState icon={<Filter className="h-5 w-5" />} title={t("runs:list.noMatch")} hint={t("runs:list.noMatchHint")} />
      ) : (
        <ul className="space-y-3">
          {list.map((r, i) => (
            <motion.li key={r.id} {...rise(i + 3)}>
              <RunRow run={r} ventureName={names.get(r.productId) ?? "—"} />
            </motion.li>
          ))}
        </ul>
      )}
    </div>
  );
}

function SummaryGlyph({ kind }: { kind: "active" | "awaiting" | "completed" | "failed" }) {
  const color = kind === "active" ? "var(--accent)" : kind === "awaiting" ? "var(--warning)" : kind === "completed" ? "var(--good-ink)" : "var(--critical-ink)";
  return kind === "active" ? <span className="pulse-dot" style={{ color, width: 7, height: 7 }} aria-hidden /> : <span className="h-[7px] w-[7px] rounded-full" style={{ background: color }} aria-hidden />;
}

function RunRow({ run, ventureName }: { run: Run; ventureName: string }) {
  const { t } = useI18n();
  const track = trackOf(run);
  const { role } = parseNode(run.currentNode);
  const current = track.find((s) => s.state !== "completed" && s.state !== "queued" && s.state !== "skipped");
  const doneCount = track.filter((s) => s.state === "completed").length;
  const awaiting = run.status === "paused";
  const GraphIcon = run.graph === "growth" ? TrendingUp : run.graph === "release" ? Rocket : Hammer;

  return (
    <Link
      href={`/runs/${run.id}`}
      className={cn(
        "panel panel-interactive group grid gap-4 p-4 sm:p-5 lg:grid-cols-[minmax(0,1fr)_auto_auto] lg:items-center lg:gap-6",
        awaiting && "border-warning/25",
      )}
    >
      <div className="flex min-w-0 items-start gap-3.5">
        {role ? (
          <AgentAvatar role={role} size={40} active={run.status === "running"} />
        ) : (
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full border border-line-strong bg-surface-2">
            <Rocket className="h-4 w-4 text-ink-3 rtl:-scale-x-100" />
          </span>
        )}
        <div className="min-w-0 flex-1">
          <div className="line-clamp-2 text-[14.5px] font-medium leading-snug text-ink-1 group-hover:text-accent">{run.goal}</div>
          <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px] text-ink-3">
            <span className="font-medium text-ink-2">{ventureName}</span>
            <span aria-hidden>·</span>
            <span className="inline-flex items-center gap-1">
              <GraphIcon className="h-3 w-3" aria-hidden />
              {t(`graph.${run.graph}` as MessageKey)}
            </span>
            {current && run.status !== "completed" && (
              <>
                <span aria-hidden>·</span>
                <span>{t("runs:list.at", { agent: t(`agent.${current.role}` as MessageKey) })}</span>
              </>
            )}
          </div>
        </div>
      </div>

      <div className="flex items-center gap-3 lg:flex-col lg:items-start lg:gap-1.5">
        <StageTrack stages={track} />
        <span className="tabular text-[11.5px] text-ink-3">{t("runs:list.progress", { done: doneCount, total: track.length })}</span>
      </div>

      <div className="flex items-center justify-between gap-4 border-t border-line pt-3 lg:w-[330px] lg:justify-end lg:border-0 lg:pt-0">
        <div className="whitespace-nowrap text-[11.5px] leading-relaxed text-ink-3 lg:text-end">
          <div>
            {t("runs:list.started")} <RelativeTime date={run.startedAt ?? run.createdAt} />
          </div>
          <div>
            {t("runs:list.updated")} <RelativeTime date={run.updatedAt} />
          </div>
        </div>
        <div className="flex items-center gap-2">
          <StatusPill status={run.status} className="whitespace-nowrap" />
          <ArrowUpRight className="h-4 w-4 text-ink-4 transition-colors group-hover:text-accent rtl:-scale-x-100" aria-hidden />
        </div>
      </div>
    </Link>
  );
}
