import { GitBranch } from "lucide-react";
import Link from "next/link";
import { useI18n } from "@/i18n/client";
import type { MessageKey } from "@/i18n/translator";
import type { AgentRole, RepoRevision, Run, StaleApproval } from "@/lib/types";
import { cn } from "../ui/primitives";

const SHORT = (sha: string | null | undefined) => (sha ? sha.slice(0, 7) : "");

function showRevision(revision: RepoRevision | null | undefined, runs: Run[]): revision is RepoRevision {
  if (!revision) return false;
  if (revision.disposition === "none" || revision.disposition === "acknowledged" || revision.disposition === "superseded") return false;
  if (revision.disposition === "rerun_queued" && revision.runId) {
    const run = runs.find((item) => item.id === revision.runId);
    if (run && (run.status === "completed" || run.status === "cancelled")) return false;
  }
  return true;
}

export function RevisionBanner({ revision, runs, stale = [] }: { revision: RepoRevision | null | undefined; runs: Run[]; stale?: StaleApproval[] }) {
  const { t } = useI18n();
  const active = showRevision(revision, runs);
  if (!active && stale.length === 0) return null;

  const warning = !active || revision.classification === "blueprint" || revision.disposition === "declined";

  return (
    <section className={cn("rounded-2xl border px-4 py-3.5", warning ? "border-warning/35 bg-warning/[0.06]" : "border-accent/30 bg-accent/[0.06]")}>
      <p className="flex items-center gap-2 text-[11px] font-medium uppercase tracking-wide text-ink-3">
        <GitBranch className="h-3.5 w-3.5" />
        {t("ventures:pipeline.revision.eyebrow")}
      </p>
      {active && <RevisionDetail revision={revision} />}
      {stale.length > 0 && (
        <div className={cn(active && "mt-3 border-t border-line pt-3")}>
          <p className="text-[13px] text-ink-2">{t("ventures:pipeline.revision.stale", { count: stale.length })}</p>
          <ul className="mt-1.5 space-y-1">
            {stale.map((a) => (
              <li key={a.id} className="flex min-w-0 items-center gap-2 text-[12.5px]">
                <span className="shrink-0 rounded-full border border-warning/40 px-1.5 py-px text-[10.5px] text-warning">{t("ventures:pipeline.revision.staleBadge")}</span>
                <Link href={a.runId ? `/runs/${a.runId}` : `/approvals?id=${a.id}`} className="min-w-0 truncate text-ink-1 hover:text-accent">
                  {a.title}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

function RevisionDetail({ revision }: { revision: RepoRevision }) {
  const { t } = useI18n();
  const sha = SHORT(revision.commitSha);
  const before = SHORT(revision.beforeSha);
  const stages: AgentRole[] = revision.classification === "contract_code" ? ["analyst", "cto", "dev"] : revision.classification === "contract_product" ? ["analyst", "cpo"] : [];
  const detailKey = `ventures:pipeline.revision.${revision.classification}` as MessageKey;
  const commits = (revision.commitMessage ?? "").split("\n").filter(Boolean);

  return (
    <>
      <p className="mt-1.5 text-[13.5px] text-ink-1">
        {before
          ? t("ventures:pipeline.revision.moved", { branch: revision.branch, sha, before })
          : t("ventures:pipeline.revision.movedUnknown", { branch: revision.branch, sha })}
      </p>
      {revision.classification !== "covered" && <p className="mt-1 text-[13px] text-ink-2">{t(detailKey)}</p>}
      {revision.disposition === "rerun_queued" && stages.length > 0 && (
        <p className="mt-1 text-[13px] text-ink-2">{t("ventures:pipeline.revision.asking", { stages: stages.map((role) => t(`agent.${role}` as MessageKey)).join(", ") })}</p>
      )}
      {revision.disposition === "deferred" && <p className="mt-1 text-[13px] text-ink-2">{t("ventures:pipeline.revision.deferred")}</p>}
      {revision.disposition === "pending_review" && (
        <p className="mt-1 text-[13px] text-ink-2">{t("ventures:pipeline.revision.pendingReview", { stages: stages.map((role) => t(`agent.${role}` as MessageKey)).join(", ") })}</p>
      )}
      {revision.disposition === "declined" && <p className="mt-1 text-[13px] text-ink-2">{t("ventures:pipeline.revision.declined")}</p>}
      {commits.length > 1 && (
        <ul className="mt-1.5 space-y-0.5 font-mono text-[11.5px] text-ink-3">
          {commits.slice(0, 6).map((line) => (
            <li key={line} className="truncate">{line}</li>
          ))}
        </ul>
      )}
      {revision.changedPaths.length > 0 && <p className="mt-1 text-[12px] text-ink-3">{t("ventures:pipeline.revision.files", { count: revision.changedPaths.length })}</p>}
      <div className="mt-2 flex flex-wrap gap-3 text-[12.5px]">
        {revision.runId && (
          <Link href={`/runs/${revision.runId}`} className="font-medium text-accent hover:underline">
            {t("ventures:pipeline.revision.openRun")}
          </Link>
        )}
        {revision.approvalId && revision.disposition !== "rerun_queued" && (
          <Link href={`/approvals?id=${revision.approvalId}`} className="font-medium text-accent hover:underline">
            {t("ventures:pipeline.revision.openApproval")}
          </Link>
        )}
      </div>
    </>
  );
}
