"use client";

import { ArrowUpRight, BarChart3, BookMarked, Brain, ChevronLeft, FolderGit2, Hand, Inbox, Library, Pencil, Rocket, Workflow } from "lucide-react";
import { motion } from "motion/react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useState } from "react";
import { useI18n } from "@/i18n/client";
import type { MessageKey } from "@/i18n/translator";
import type { Approval, Memory, MetricsSnapshot, ProductDetail, Run, RunDetail, SpendPoint, UsageRow } from "@/lib/types";
import { ActivityFeed } from "../live/activity-feed";
import { useShell } from "../shell/shell-context";
import { AgentAvatar, RelativeTime } from "../ui/domain";
import { Tabs } from "../ui/interactive";
import { Button, EmptyState, Panel, cn } from "../ui/primitives";
import type { Asset } from "../media/types";
import { ArtifactsTab } from "./artifacts-tab";
import { EditVentureDialog, RecordMetricsDialog } from "./dialogs";
import { KnowledgeTab } from "./knowledge-tab";
import { KpiStrip } from "./kpis";
import { MemoryTab } from "./memory-tab";
import { OverviewTab } from "./overview-tab";
import { PipelineTab } from "./pipeline-tab";
import { LifecycleLadder, Monogram, VentureStatus, prettyUrl, rise } from "./shared";
import type { Tab } from "./tabs";

export function ControlCenter({
  product,
  metrics,
  spend,
  usage,
  runs,
  runDetails,
  approvals,
  memories,
  recordings = null,
  initialTab,
}: {
  product: ProductDetail;
  metrics: MetricsSnapshot[];
  spend: SpendPoint[];
  usage: UsageRow[];
  runs: Run[];
  runDetails: RunDetail[];
  approvals: Approval[];
  memories: Memory[];
  recordings?: Asset[] | null;
  initialTab: Tab;
}) {
  const { t } = useI18n();
  const pathname = usePathname();
  const [tab, setTab] = useState<Tab>(initialTab);
  const [recordOpen, setRecordOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);

  const changeTab = useCallback(
    (v: Tab) => {
      setTab(v);
      // Linkable tabs without a server round-trip.
      window.history.replaceState(null, "", v === "overview" ? pathname : `${pathname}?tab=${v}`);
    },
    [pathname],
  );

  const tabIcon = { overview: BarChart3, pipeline: Workflow, artifacts: Library, knowledge: Brain, memory: BookMarked } as const;
  const tabLabel = (v: Tab) => {
    const Icon = tabIcon[v];
    return (
      <span className="flex items-center gap-2">
        <Icon className="h-3.5 w-3.5" />
        {t(`ventures:tab.${v}` as MessageKey)}
      </span>
    );
  };

  return (
    <div className="space-y-6 lg:space-y-8">
      <Hero product={product} runs={runs} onRecord={() => setRecordOpen(true)} onEdit={() => setEditOpen(true)} />

      <KpiStrip latest={product.latestMetrics} previous={product.previousMetrics} onRecord={() => setRecordOpen(true)} />

      <div className="grid items-start gap-6 xl:grid-cols-12">
        <motion.div {...rise(4)} className="min-w-0 xl:col-span-8">
          <Tabs
            value={tab}
            onChange={changeTab}
            className="mb-6"
            items={[
              { value: "overview", label: tabLabel("overview") },
              { value: "pipeline", label: tabLabel("pipeline"), count: runs.length },
              { value: "artifacts", label: tabLabel("artifacts"), count: product.artifacts.length },
              { value: "knowledge", label: tabLabel("knowledge") },
              { value: "memory", label: tabLabel("memory"), count: memories.length },
            ]}
          />
          <motion.div key={tab} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}>
            {tab === "overview" && <OverviewTab product={product} metrics={metrics} spend={spend} usage={usage} onRecord={() => setRecordOpen(true)} />}
            {tab === "pipeline" && <PipelineTab productId={product.id} runs={runs} details={runDetails} recordings={recordings} blueprint={product.blueprint ?? null} revision={product.revision ?? null} revisionPolicy={product.revisionPolicy} hasRepo={!!product.repoUrl} headSha={product.headSha ?? null} headBranch={product.headBranch ?? null} staleApprovals={product.staleApprovals ?? []} healingPolicy={product.healingPolicy} />}
            {tab === "artifacts" && <ArtifactsTab artifacts={product.artifacts} recordings={recordings} />}
            {tab === "knowledge" && <KnowledgeTab product={product} onEdit={() => setEditOpen(true)} />}
            {tab === "memory" && <MemoryTab memories={memories} />}
          </motion.div>
        </motion.div>

        <motion.aside {...rise(5)} className="min-w-0 space-y-6 xl:sticky xl:top-6 xl:col-span-4">
          <DecisionsPanel approvals={approvals} />
          <Panel
            eyebrow={
              <span className="flex items-center gap-2">
                <span className="pulse-dot text-good-ink" style={{ width: 6, height: 6 }} />
                {t("ventures:rail.liveEyebrow")}
              </span>
            }
            title={t("ventures:rail.activity")}
            bodyClassName="max-h-[520px] overflow-y-auto"
          >
            <ActivityFeed productId={product.id} limit={30} emptyTitle={t("ventures:rail.activityEmpty")} emptyHint={t("ventures:rail.activityEmptyHint")} />
          </Panel>
        </motion.aside>
      </div>

      <RecordMetricsDialog open={recordOpen} onClose={() => setRecordOpen(false)} productId={product.id} latest={product.latestMetrics} />
      <EditVentureDialog open={editOpen} onClose={() => setEditOpen(false)} product={product} />
    </div>
  );
}

function Hero({ product, runs, onRecord, onEdit }: { product: ProductDetail; runs: Run[]; onRecord: () => void; onEdit: () => void }) {
  const { t, f } = useI18n();
  const { openLaunch } = useShell();
  const repo = product.repoUrl ?? product.profile.technical?.repositories?.[0]?.url ?? null;
  const active = runs.filter((r) => ["queued", "running", "paused"].includes(r.status)).length;
  const { budget } = product;
  const category = product.profile.category;

  return (
    <motion.section {...rise(0)} className="panel ring-glow relative overflow-hidden">
      {/* atmosphere: soft accent bloom + hairline grid, masked toward the edges */}
      <div className="pointer-events-none absolute inset-0" aria-hidden>
        <div className="absolute -top-40 start-[-10%] h-80 w-[60%] rounded-full opacity-50 blur-3xl" style={{ background: "radial-gradient(closest-side, color-mix(in oklab, var(--accent) 45%, transparent), transparent)" }} />
        <div className="absolute -bottom-40 end-[-10%] h-72 w-[50%] rounded-full opacity-30 blur-3xl" style={{ background: "radial-gradient(closest-side, color-mix(in oklab, var(--accent-2) 45%, transparent), transparent)" }} />
        <div
          className="absolute inset-0 opacity-[0.35]"
          style={{
            backgroundImage: "linear-gradient(var(--line) 1px, transparent 1px), linear-gradient(90deg, var(--line) 1px, transparent 1px)",
            backgroundSize: "36px 36px",
            maskImage: "radial-gradient(ellipse 70% 90% at 30% 0%, black, transparent)",
          }}
        />
      </div>

      <div className="relative p-5 sm:p-8">
        <Link href="/ventures" className="mb-5 inline-flex items-center gap-1.5 text-[12.5px] text-ink-3 hover:text-ink-1">
          <ChevronLeft className="h-3.5 w-3.5 rtl:-scale-x-100" />
          {t("nav.ventures")}
        </Link>

        <div className="flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between">
          <div className="flex min-w-0 items-start gap-4 sm:gap-5">
            <Monogram name={product.name} size={64} className="hidden sm:grid" />
            <div className="min-w-0">
              <div className="eyebrow mb-2">{t("ventures:hero.eyebrow")}</div>
              <h1 className="font-display text-[36px] font-medium leading-[1.02] tracking-tight text-ink-1 sm:text-[52px]">{product.name}</h1>
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <VentureStatus status={product.status} />
                {category && <span className="rounded-full border border-line-strong px-2.5 py-0.5 text-[11.5px] text-ink-2">{category}</span>}
                {repo && (
                  <a
                    href={repo}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex min-w-0 items-center gap-1.5 rounded-full border border-line-strong bg-surface-inset/60 px-2.5 py-0.5 font-mono text-[11.5px] text-ink-2 hover:border-accent-line hover:text-ink-1"
                    dir="ltr"
                  >
                    <FolderGit2 className="h-3.5 w-3.5 shrink-0" />
                    <span className="truncate">{prettyUrl(repo)}</span>
                    <ArrowUpRight className="h-3 w-3 shrink-0" />
                  </a>
                )}
              </div>
              {product.tagline && <p dir="auto" className="mt-4 max-w-2xl font-serif text-[20px] italic leading-snug text-ink-2 sm:text-[24px]">“{product.tagline}”</p>}
              {product.description && <p className="mt-3 line-clamp-3 max-w-2xl text-[13.5px] leading-relaxed text-ink-3">{product.description}</p>}
            </div>
          </div>

          <div className="flex shrink-0 flex-col gap-3 sm:flex-row lg:flex-col lg:items-end">
            <div className="flex flex-wrap gap-2">
              <Button variant="primary" size="lg" onClick={() => openLaunch(product.id)}>
                <Rocket className="h-4 w-4 rtl:-scale-x-100" />
                {t("action.newRun")}
              </Button>
              <Button variant="secondary" size="lg" onClick={onRecord}>
                <BarChart3 className="h-4 w-4" />
                {t("ventures:hero.recordMetrics")}
              </Button>
              <Button variant="ghost" size="lg" onClick={onEdit} aria-label={t("ventures:edit.title")} className="px-4">
                <Pencil className="h-4 w-4" />
                <span className="sm:hidden lg:inline">{t("ventures:hero.edit")}</span>
              </Button>
            </div>
          </div>
        </div>

        <div className="mt-8 grid gap-6 border-t border-line pt-5 md:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)] md:items-center">
          <div>
            <div className="eyebrow mb-3">{t("ventures:hero.lifecycle")}</div>
            <LifecycleLadder status={product.status} showLabels />
          </div>
          <dl className="grid grid-cols-3 gap-3 text-[12px]">
            <div>
              <dt className="text-ink-3">{t("ventures:hero.budgetLeft")}</dt>
              <dd className="num mt-1 text-[16px] font-semibold text-ink-1">{f.usdCompact(budget.remainingUsd)}</dd>
            </div>
            <div>
              <dt className="text-ink-3">{t("ventures:hero.activeMissions")}</dt>
              <dd className="num mt-1 text-[16px] font-semibold text-ink-1">{f.number(active)}</dd>
            </div>
            <div>
              <dt className="text-ink-3">{t("ventures:hero.lastSnapshot")}</dt>
              <dd className="mt-1 text-[13px] text-ink-1">{product.latestMetrics ? <RelativeTime date={product.latestMetrics.capturedAt} className="text-ink-1" /> : <span className="text-ink-4">—</span>}</dd>
            </div>
          </dl>
        </div>
      </div>
    </motion.section>
  );
}

function DecisionsPanel({ approvals }: { approvals: Approval[] }) {
  const { t, f } = useI18n();
  return (
    <Panel
      glow={approvals.length > 0}
      eyebrow={
        <span className="flex items-center gap-1.5">
          <Hand className="h-3 w-3" />
          {t("ventures:rail.decisionsEyebrow")}
        </span>
      }
      title={t("ventures:rail.decisions", { count: approvals.length })}
      action={
        approvals.length > 0 && (
          <Link href="/approvals" className="text-[12.5px] text-ink-3 hover:text-ink-1">
            {t("action.viewAll")}
          </Link>
        )
      }
    >
      {approvals.length === 0 ? (
        <EmptyState className="py-7" icon={<Inbox className="h-5 w-5" />} title={t("ventures:rail.decisionsEmpty")} hint={t("ventures:rail.decisionsEmptyHint")} />
      ) : (
        <ul className="space-y-2.5">
          {approvals.map((a) => (
            <li key={a.id}>
              <Link
                href={`/approvals?id=${a.id}`}
                className="group flex items-start gap-3 rounded-2xl border border-line bg-surface-inset/50 p-3.5 transition-colors hover:border-accent-line hover:bg-accent-soft"
              >
                <AgentAvatar role={a.requestedBy} size={32} />
                <div className="min-w-0 flex-1">
                  <span className="rounded-full border border-warning/30 bg-warning/10 px-2 py-px text-[11px] font-medium text-warning">{t(`approval.${a.type}` as MessageKey)}</span>
                  <div className="mt-1.5 line-clamp-2 text-[13.5px] font-medium leading-snug text-ink-1">{a.title}</div>
                  <div className="mt-1 flex items-center gap-2 text-[11.5px]">
                    <RelativeTime date={a.createdAt} />
                    {a.amountUsd !== null && <span className="text-ink-2">· {f.usd(a.amountUsd)}</span>}
                  </div>
                </div>
                <ArrowUpRight className={cn("mt-1 h-4 w-4 shrink-0 text-ink-4 transition-colors group-hover:text-accent rtl:-scale-x-100")} />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
