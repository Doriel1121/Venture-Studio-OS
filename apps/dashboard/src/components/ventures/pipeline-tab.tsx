"use client";

import { AlertTriangle, ArrowUpRight, Check, Hand, Loader2, OctagonX, Rocket, Workflow } from "lucide-react";
import { motion } from "motion/react";
import Link from "next/link";
import { useI18n } from "@/i18n/client";
import type { MessageKey } from "@/i18n/translator";
import { GRAPH_PIPELINES, parseNode } from "@/lib/agents";
import type { AgentEvent, AgentRole, ProductBlueprint, HealingPolicy, RepoRevision, RevisionPolicy, Run, RunDetail, StaleApproval, Task } from "@/lib/types";
import type { Asset } from "../media/types";
import { useLive } from "../live/live-provider";
import { useShell } from "../shell/shell-context";
import { AgentAvatar, RelativeTime, StatusPill } from "../ui/domain";
import { Button, EmptyState, cn } from "../ui/primitives";
import { ApprovedBlueprint } from "../intake/blueprint-card";
import { rise } from "./shared";
import { RevisionBanner } from "./revision-banner";
import { RevisionPolicyCard } from "./revision-policy";
import { HealingPolicyCard } from "./healing-policy";
import { FigmaCard } from "./design-cloud-cards";
import { RepositoryCard } from "./repository-card";
import { RunFailureCard } from "../runs/run-failure";
import { SwarmGallery } from "./swarm-gallery";

type StageState = "done" | "active" | "awaiting" | "failed" | "cancelled" | "pending";

const DEFAULT_PIPELINE: Record<Run["graph"], readonly AgentRole[]> = GRAPH_PIPELINES;
const ACTIVE = ["queued", "running", "paused"];

function liveRoleFor(events: AgentEvent[], runId: string): AgentRole | null {
  for (const event of events) {
    if (event.runId !== runId || !event.agentRole) continue;
    if (event.type === "agent.acting" || event.type === "stage.started" || event.type === "llm.call") return event.agentRole;
  }
  return null;
}

export function PipelineTab({
  productId,
  runs,
  details,
  recordings = null,
  blueprint = null,
  revision = null,
  revisionPolicy,
  hasRepo = false,
  headSha = null,
  headBranch = null,
  staleApprovals = [],
  healingPolicy,
  productName = "",
}: {
  productId: string;
  runs: Run[];
  details: RunDetail[];
  recordings?: Asset[] | null;
  blueprint?: ProductBlueprint | null;
  revision?: RepoRevision | null;
  revisionPolicy?: RevisionPolicy;
  hasRepo?: boolean;
  headSha?: string | null;
  headBranch?: string | null;
  staleApprovals?: StaleApproval[];
  healingPolicy?: HealingPolicy;
  productName?: string;
}) {
  const { t } = useI18n();
  const { openLaunch } = useShell();
  const { events, state: liveState } = useLive();
  const byId = new Map(details.map((d) => [d.id, d]));
  const inFlight = runs.filter((r) => ACTIVE.includes(r.status));
  const history = runs.filter((r) => !ACTIVE.includes(r.status));

  if (runs.length === 0) {
    return (
      <div className="space-y-6">
        {!hasRepo && <RepositoryCard productId={productId} productName={productName} />}
        <RevisionBanner revision={revision} runs={runs} stale={staleApprovals} />
        {hasRepo && <RevisionPolicyCard productId={productId} policy={revisionPolicy} headSha={headSha} headBranch={headBranch} />}
        {hasRepo && <HealingPolicyCard productId={productId} policy={healingPolicy} />}
        <FigmaCard productId={productId} />
        {blueprint && <ApprovedBlueprint values={blueprint} approvedAt={blueprint.approvedAt} />}
        <EmptyState
        className="py-16"
        icon={<Workflow className="h-5 w-5" />}
        title={t("ventures:pipeline.empty")}
        hint={t("ventures:pipeline.emptyHint")}
        action={
          <Button variant="primary" size="sm" onClick={() => openLaunch(productId)}>
            <Rocket className="h-4 w-4 rtl:-scale-x-100" />
            {t("action.newRun")}
          </Button>
        }
      />
      </div>
    );
  }

  return (
    <div className="space-y-8">
      {!hasRepo && <RepositoryCard productId={productId} productName={productName} />}
      <RevisionBanner revision={revision} runs={runs} stale={staleApprovals} />
      {hasRepo && <RevisionPolicyCard productId={productId} policy={revisionPolicy} headSha={headSha} headBranch={headBranch} />}
        {hasRepo && <HealingPolicyCard productId={productId} policy={healingPolicy} />}
        <FigmaCard productId={productId} />
      {blueprint && <ApprovedBlueprint values={blueprint} approvedAt={blueprint.approvedAt} />}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-[13px] text-ink-3">{t("ventures:pipeline.summary", { active: inFlight.length, total: runs.length })}</p>
        <Button variant="secondary" size="sm" onClick={() => openLaunch(productId)}>
          <Rocket className="h-3.5 w-3.5 rtl:-scale-x-100" />
          {t("action.newRun")}
        </Button>
      </div>
      {inFlight.length > 0 && (
        <section>
          <h3 className="eyebrow mb-3">{t("ventures:pipeline.inFlight")}</h3>
          <div className="space-y-4">
            {inFlight.map((r, i) => (
              <motion.div key={r.id} {...rise(i)}>
                <MissionCard run={r} detail={byId.get(r.id)} liveRole={liveRoleFor(events, r.id)} live={liveState === "open"} recordings={recordings} />
              </motion.div>
            ))}
          </div>
        </section>
      )}
      {history.length > 0 && (
        <section>
          <h3 className="eyebrow mb-3">{t("ventures:pipeline.history")}</h3>
          <div className="space-y-4">
            {history.map((r, i) => (
              <motion.div key={r.id} {...rise(i + inFlight.length)}>
                <MissionCard run={r} detail={byId.get(r.id)} liveRole={null} live={false} recordings={recordings} />
              </motion.div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

function stageStates(run: Run, detail: RunDetail | undefined, pipeline: readonly AgentRole[]) {
  const current = parseNode(run.currentNode).role;
  const curIdx = current ? pipeline.indexOf(current) : -1;
  return pipeline.map((role, i) => {
    const tasks: Task[] = detail?.tasks.filter((x) => x.agentRole === role) ?? [];
    const done = tasks.filter((x) => x.status === "completed").length;
    const score = tasks.flatMap((x) => x.reviews).filter((v) => v.source === "critic").at(-1)?.weightedScore ?? null;
    let state: StageState;
    if (run.status === "completed") state = "done";
    else if (tasks.length > 0) {
      if (tasks.some((x) => ["running", "queued", "in_review"].includes(x.status))) state = "active";
      else if (tasks.some((x) => x.status === "awaiting_approval")) state = "awaiting";
      else if (tasks.every((x) => x.status === "completed")) state = "done";
      else if (tasks.some((x) => x.status === "failed" || x.status === "rejected")) state = "failed";
      else if (tasks.some((x) => x.status === "cancelled")) state = "cancelled";
      else state = "active";
    } else if (curIdx > i) state = "done";
    else if (curIdx === i) state = run.status === "paused" ? "awaiting" : run.status === "failed" ? "failed" : run.status === "cancelled" ? "cancelled" : "active";
    else state = run.status === "cancelled" || run.status === "failed" ? "cancelled" : "pending";
    // Stages that never started in a failed / cancelled run are simply not reached.
    if ((run.status === "failed" || run.status === "cancelled") && state === "active") state = run.status === "failed" ? "failed" : "cancelled";
    return { role, state, done, total: tasks.length, score };
  });
}

function MissionCard({
  run,
  detail,
  liveRole,
  live,
  recordings,
}: {
  run: Run;
  detail: RunDetail | undefined;
  liveRole: AgentRole | null;
  live: boolean;
  recordings: Asset[] | null;
}) {
  const { t, f } = useI18n();
  const pipeline = run.input?.pipeline?.length ? run.input.pipeline : DEFAULT_PIPELINE[run.graph];
  const stages = stageStates(run, detail, pipeline);
  const doneCount = stages.filter((s) => s.state === "done").length;
  const current = stages.find((s) => s.state === "active" || s.state === "awaiting" || s.state === "failed");

  return (
    <article className={cn("panel overflow-hidden", run.status === "running" && "ring-glow")}>
      <div className="flex flex-col gap-3 p-5 sm:flex-row sm:items-start sm:justify-between sm:p-6">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2 text-[11.5px] text-ink-3">
            <StatusPill status={run.status} />
            <span className="rounded-full border border-line-strong px-2 py-0.5 text-ink-2">{t(`graph.${run.graph}` as MessageKey)}</span>
            <RelativeTime date={run.createdAt} className="text-[11.5px]" />
          </div>
          <Link href={`/runs/${run.id}`} className="mt-2.5 block font-display text-[16.5px] font-medium leading-snug tracking-tight text-ink-1 hover:text-accent">
            {run.goal}
          </Link>
          {current && run.status !== "completed" && (
            <p className="mt-1.5 flex flex-wrap items-center gap-2 text-[12.5px] text-ink-3">
              {live && liveRole && current.state === "active" && <span className="rounded-full border border-accent/40 bg-accent/10 px-2 py-0.5 text-[11px] text-accent">{t("ventures:pipeline.liveNow")}</span>}
              {current.state === "active"
                ? t("ventures:pipeline.handoff", { agent: t(`agent.${(liveRole && run.status === "running" ? liveRole : current.role)}` as MessageKey) })
                : t(`ventures:pipeline.at.${current.state}` as MessageKey, { agent: t(`agent.${current.role}` as MessageKey) })}
            </p>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-4 sm:flex-col sm:items-end sm:gap-2">
          <div className="sm:text-end">
            <div className="text-[11px] text-ink-3">{t("ventures:pipeline.spend")}</div>
            <div className="num text-[15px] font-semibold text-ink-1">{detail ? f.usd(detail.spentUsd) : "—"}</div>
          </div>
          <Link href={`/runs/${run.id}`} className="ms-auto inline-flex h-10 items-center gap-1.5 rounded-full px-3 text-[12.5px] text-ink-2 hover:bg-ink-1/5 hover:text-ink-1 sm:ms-0 sm:h-8">
            {t("ventures:pipeline.open")}
            <ArrowUpRight className="h-3.5 w-3.5 rtl:-scale-x-100" />
          </Link>
        </div>
      </div>

      <div className="border-t border-line bg-surface-inset/40 px-3 py-5 sm:px-6">
        <ol className="relative grid" style={{ gridTemplateColumns: `repeat(${stages.length}, minmax(0, 1fr))` }} aria-label={t("ventures:pipeline.progress", { done: doneCount, total: stages.length })}>
          {stages.map((s, i) => (
            <li key={s.role} className="relative flex flex-col items-center text-center">
              {i > 0 && (
                <span
                  className="absolute top-[18px] h-[2px] -translate-y-1/2 rounded-full"
                  style={{
                    insetInlineStart: "calc(-50% + 24px)",
                    insetInlineEnd: "calc(50% + 24px)",
                    background: s.state === "pending" || s.state === "cancelled" ? "var(--line-strong)" : stages[i - 1]!.state === "done" ? "var(--accent)" : "var(--line-strong)",
                  }}
                  aria-hidden
                />
              )}
              <span className={cn("relative rounded-full", (s.state === "pending" || s.state === "cancelled") && liveRole !== s.role && "opacity-35 grayscale", liveRole === s.role && run.status === "running" && "ring-2 ring-accent ring-offset-2 ring-offset-surface-1")}>
                <AgentAvatar role={s.role} size={36} active={(s.state === "active" || liveRole === s.role) && run.status === "running"} />
                <StageBadge state={s.state} />
              </span>
              <span className={cn("mt-2 max-w-full truncate text-[12px] font-medium", s.state === "pending" ? "text-ink-4" : "text-ink-1")}>{t(`agent.${s.role}` as MessageKey)}</span>
              <span className="max-w-full truncate text-[10.5px] text-ink-3">
                {s.total > 1 ? t("ventures:pipeline.items", { done: s.done, total: s.total }) : t(`ventures:stage.${s.state}` as MessageKey)}
              </span>
              {s.score !== null && (
                <span className="num mt-1 rounded-full bg-surface-2 px-1.5 text-[10.5px] text-ink-2" title={t("ventures:pipeline.score")}>
                  {s.score.toFixed(1)}
                </span>
              )}
            </li>
          ))}
        </ol>
        {run.status === "failed" && run.failure ? (
          <div className="mt-4">
            <RunFailureCard run={run} compact />
          </div>
        ) : (
          run.error && (
            <p className="mt-4 flex items-start gap-2 rounded-xl border border-critical/30 bg-critical/10 px-3 py-2 text-[12.5px] text-critical-ink">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span className="min-w-0 break-words">{run.error}</span>
            </p>
          )
        )}
      </div>
      <SwarmGallery artifacts={detail?.artifacts ?? []} recordings={(recordings ?? []).filter((asset) => asset.runId === run.id)} />
    </article>
  );
}

function StageBadge({ state }: { state: StageState }) {
  const map = {
    done: { icon: Check, bg: "var(--good)", fg: "white" },
    active: { icon: Loader2, bg: "var(--accent)", fg: "var(--accent-ink)" },
    awaiting: { icon: Hand, bg: "var(--warning)", fg: "#1a1200" },
    failed: { icon: OctagonX, bg: "var(--critical)", fg: "white" },
    cancelled: null,
    pending: null,
  } as const;
  const m = map[state];
  if (!m) return null;
  const Icon = m.icon;
  return (
    <span className="absolute -bottom-0.5 -end-1 grid h-4 w-4 place-items-center rounded-full ring-2 ring-surface-1" style={{ background: m.bg, color: m.fg }} aria-hidden>
      <Icon className={cn("h-2.5 w-2.5", state === "active" && "animate-spin")} strokeWidth={3} />
    </span>
  );
}
