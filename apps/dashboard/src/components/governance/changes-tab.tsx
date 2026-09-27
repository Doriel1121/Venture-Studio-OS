"use client";

import { ArrowUpRight, CircleDollarSign, Code2, Database, FileText, GitBranch, GitCommitHorizontal, GitMerge, GitPullRequest, History, Rocket, Scale, Settings, Undo2, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { useI18n } from "@/i18n/client";
import type { MessageKey } from "@/i18n/translator";
import { AgentTag, RelativeTime } from "../ui/domain";
import { EmptyState, cn } from "../ui/primitives";
import { ExecModeBadge, GenericChip } from "./ui";
import type { ChangeKind, ChangeRow, ChangeStatus } from "./types";

const KIND_ICON: Record<ChangeKind, LucideIcon> = { code: Code2, deploy: Rocket, config: Settings, billing: CircleDollarSign, content: FileText, legal: Scale, data: Database };

const STATUS_META: Record<ChangeStatus, { icon: LucideIcon; color: string }> = {
  proposed: { icon: GitPullRequest, color: "var(--accent)" },
  applied: { icon: Rocket, color: "var(--good-ink)" },
  merged: { icon: GitMerge, color: "var(--good-ink)" },
  reverted: { icon: Undo2, color: "var(--warning)" },
  discarded: { icon: History, color: "var(--ink-3)" },
};

export function ChangeStatusChip({ status }: { status: ChangeStatus }) {
  const { t } = useI18n();
  const m = STATUS_META[status] ?? STATUS_META.proposed;
  return <GenericChip icon={m.icon} color={m.color} label={t(`governance:change.status.${status}` as MessageKey)} />;
}

export function authorizedLabel(t: (k: MessageKey) => string, by: string): string {
  const map: Record<string, MessageKey> = {
    ceo: "governance:change.by.ceo",
    "ceo (artifact approval)": "governance:change.by.gate",
    gate: "governance:change.by.gate",
    "policy:earned_trust": "governance:change.by.trust",
    "policy:auto": "governance:change.by.auto",
  };
  return map[by] ? t(map[by]) : by;
}

const REF_ICON: Record<string, LucideIcon> = { prUrl: GitPullRequest, branch: GitBranch, commitSha: GitCommitHorizontal, deployUrl: Rocket };

export function ChangesTab({ changes, names }: { changes: ChangeRow[]; names: Map<string, string> }) {
  const { t } = useI18n();
  if (changes.length === 0) {
    return <EmptyState className="py-14" icon={<History className="h-5 w-5" />} title={t("governance:change.empty")} hint={t("governance:change.emptyHint")} />;
  }
  return (
    <ol className="relative space-y-3 ps-6 before:absolute before:inset-y-2 before:start-[9px] before:w-px before:bg-line-strong">
      {changes.map((c) => (
        <ChangeCard key={c.id} c={c} venture={names.get(c.productId) ?? null} />
      ))}
    </ol>
  );
}

function ChangeCard({ c, venture }: { c: ChangeRow; venture: string | null }) {
  const { t, f } = useI18n();
  const [showRollback, setShowRollback] = useState(false);
  const Icon = KIND_ICON[c.kind] ?? Code2;
  const refs = Object.entries(c.refs ?? {}).filter(([, v]) => v !== null && v !== undefined && v !== "");
  const simulated = c.summary?.includes("(simulated");
  const summary = c.summary?.replace(/\n*\(simulated:[^)]*\)\s*$/, "").trim();

  return (
    <li className="relative">
      <span className="absolute -start-6 top-4 grid h-[19px] w-[19px] place-items-center rounded-full border border-line-strong bg-surface-2" aria-hidden>
        <span className="h-2 w-2 rounded-full" style={{ background: STATUS_META[c.status]?.color ?? "var(--ink-3)" }} />
      </span>
      <article className="panel p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex min-w-0 items-start gap-3">
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-surface-2 text-ink-2">
              <Icon className="h-4 w-4" aria-hidden />
            </span>
            <div className="min-w-0">
              <div className="text-[14px] font-medium leading-snug text-ink-1 rtl:text-right" dir="auto">
                {c.title}
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11.5px] text-ink-3">
                <span>{t(`governance:change.kind.${c.kind}` as MessageKey)}</span>
                {venture && (
                  <Link href={`/ventures/${c.productId}`} className="hover:text-ink-1">
                    {venture}
                  </Link>
                )}
                {c.agentRole && <AgentTag role={c.agentRole} className="text-[11.5px]" />}
                <span title={f.dateTime(c.createdAt)}>
                  <RelativeTime date={c.createdAt} />
                </span>
              </div>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <ChangeStatusChip status={c.status} />
            {simulated && <ExecModeBadge mode="mock" />}
          </div>
        </div>

        {summary && (
          <p className="mt-3 whitespace-pre-line text-[13px] leading-relaxed text-ink-2 rtl:text-right" dir="auto">
            {summary}
          </p>
        )}

        <div className="mt-3 flex flex-wrap items-center gap-2 text-[12px]">
          <span className="text-ink-3">{t("governance:change.authorizedBy")}</span>
          <span className="rounded-full border border-line-strong px-2 py-0.5 text-ink-1">{authorizedLabel(t, c.authorizedBy)}</span>
          {refs.map(([k, v]) => {
            const RefIcon = REF_ICON[k] ?? ArrowUpRight;
            const s = String(v);
            const isUrl = /^https?:\/\//.test(s);
            const label = k === "commitSha" ? s.slice(0, 7) : isUrl ? s.replace(/^https?:\/\/(www\.)?/, "") : s;
            const cls = "inline-flex max-w-full items-center gap-1 rounded-full border border-line bg-surface-inset/60 px-2 py-0.5 font-mono text-[11.5px] text-ink-2";
            return isUrl ? (
              <a key={k} href={s} target="_blank" rel="noreferrer" className={cn(cls, "hover:border-accent-line hover:text-ink-1")} dir="ltr">
                <RefIcon className="h-3 w-3 shrink-0" aria-hidden />
                <span className="truncate">{label}</span>
              </a>
            ) : (
              <span key={k} className={cls} dir="ltr" title={k}>
                <RefIcon className="h-3 w-3 shrink-0" aria-hidden />
                <span className="truncate">{label}</span>
              </span>
            );
          })}
        </div>

        {c.rollback && (
          <div className="mt-3">
            <button type="button" onClick={() => setShowRollback((v) => !v)} aria-expanded={showRollback} className="inline-flex min-h-9 items-center gap-1.5 rounded-full px-2 text-[12px] text-ink-2 hover:text-ink-1">
              <Undo2 className="h-3.5 w-3.5 text-warning" aria-hidden />
              {t(showRollback ? "governance:change.hideRollback" : "governance:change.showRollback")}
            </button>
            {showRollback && (
              <pre className="mt-1.5 overflow-x-auto whitespace-pre-wrap rounded-xl border border-warning/25 bg-warning/[0.06] px-3.5 py-3 font-mono text-[12px] leading-relaxed text-ink-1 rtl:text-right" dir="auto">
                {c.rollback}
              </pre>
            )}
          </div>
        )}
      </article>
    </li>
  );
}
