"use client";

import { ArrowUpRight, Clapperboard, FileStack, History, Workflow } from "lucide-react";
import { motion } from "motion/react";
import Link from "next/link";
import { useMemo } from "react";
import { useI18n } from "@/i18n/client";
import type { MessageKey } from "@/i18n/translator";
import { AGENT_META } from "@/lib/agents";
import type { ArtifactMeta, ArtifactType } from "@/lib/types";
import { RecordingGallery } from "../media/recording-player";
import type { Asset } from "../media/types";
import { AgentAvatar, RelativeTime, ScoreRing } from "../ui/domain";
import { EmptyState } from "../ui/primitives";
import { ARTIFACT_ORDER, ARTIFACT_ROLE, rise } from "./shared";

export function ArtifactsTab({ artifacts, recordings }: { artifacts: ArtifactMeta[]; recordings: Asset[] | null }) {
  const { t } = useI18n();
  const groups = useMemo(() => {
    const by = new Map<ArtifactType, ArtifactMeta[]>();
    for (const a of artifacts) by.set(a.type, [...(by.get(a.type) ?? []), a]);
    for (const list of by.values()) list.sort((a, b) => b.version - a.version || (b.createdAt ?? "").localeCompare(a.createdAt ?? ""));
    return ARTIFACT_ORDER.filter((ty) => by.has(ty)).map((ty) => ({ type: ty, items: by.get(ty)! }));
  }, [artifacts]);

  const recordingsSection = (
    <motion.section {...rise(groups.length)} id="recordings">
      <header className="mb-3 flex items-center gap-3">
        <span className="grid h-7 w-7 place-items-center rounded-full border border-line-strong bg-surface-2 text-ink-2">
          <Clapperboard className="h-3.5 w-3.5" aria-hidden />
        </span>
        <h3 className="font-display text-[15px] font-medium text-ink-1">{t("runs:rec.title")}</h3>
        <span className="h-px flex-1 bg-line" aria-hidden />
      </header>
      <p className="mb-4 max-w-[70ch] text-[12.5px] leading-relaxed text-ink-3">{t("runs:rec.subtitle")}</p>
      <RecordingGallery assets={recordings} gridClassName="sm:grid-cols-2 2xl:grid-cols-3" showMission />
    </motion.section>
  );

  if (artifacts.length === 0) {
    return (
      <div className="space-y-8">
        <EmptyState className="py-16" icon={<FileStack className="h-5 w-5" />} title={t("ventures:artifacts.empty")} hint={t("ventures:artifacts.emptyHint")} />
        {recordingsSection}
      </div>
    );
  }

  return (
    <div className="space-y-8">
      {groups.map((g, gi) => {
        const role = ARTIFACT_ROLE[g.type];
        const [latest, ...older] = g.items;
        return (
          <motion.section key={g.type} {...rise(gi)}>
            <header className="mb-3 flex items-center gap-3">
              <AgentAvatar role={role} size={28} />
              <h3 className="font-display text-[15px] font-medium text-ink-1">{t(`artifact.${g.type}` as MessageKey)}</h3>
              <span className="rounded-full bg-surface-3 px-2 text-[11px] text-ink-2 tabular">{t("ventures:artifacts.versions", { count: g.items.length })}</span>
              <span className="h-px flex-1 bg-line" aria-hidden />
            </header>
            <ArtifactCard a={latest!} latest />
            {older.length > 0 && (
              <div className="mt-3 rounded-2xl border border-line bg-surface-inset/40 p-3">
                <div className="mb-2 flex items-center gap-1.5 px-1 text-[11.5px] text-ink-3">
                  <History className="h-3.5 w-3.5" />
                  {t("ventures:artifacts.earlier")}
                </div>
                <ul className="divide-y divide-line">
                  {older.map((a) => (
                    <li key={a.id} className="flex flex-wrap items-center gap-3 px-1 py-2.5">
                      <VersionBadge v={a.version} />
                      <Link href={`/artifacts/${a.id}`} className="min-w-0 flex-1 truncate text-[13px] text-ink-2 hover:text-ink-1">
                        {a.metadata.summaryTitle ?? a.title}
                      </Link>
                      {a.createdAt && <RelativeTime date={a.createdAt} className="text-[11.5px]" />}
                      {a.metadata.weightedScore != null && <ScoreRing score={a.metadata.weightedScore} size={30} />}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </motion.section>
        );
      })}
      {recordingsSection}
    </div>
  );
}

function VersionBadge({ v, latest }: { v: number; latest?: boolean }) {
  const { t } = useI18n();
  return (
    <span className="inline-flex items-center gap-1 rounded-md border border-line-strong bg-surface-2 px-1.5 py-px font-mono text-[11px] text-ink-1" dir="ltr">
      v{v}
      {latest && <span className="font-sans text-[10px] text-accent">· {t("ventures:artifacts.latest")}</span>}
    </span>
  );
}

function ArtifactCard({ a, latest }: { a: ArtifactMeta; latest?: boolean }) {
  const { t } = useI18n();
  const role = ARTIFACT_ROLE[a.type];
  const m = a.metadata;
  return (
    <article className="panel panel-interactive group relative overflow-hidden">
      <span className="absolute inset-y-0 start-0 w-[3px]" style={{ background: AGENT_META[role].color }} aria-hidden />
      <div className="flex gap-4 p-5 sm:p-6">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <VersionBadge v={a.version} latest={latest} />
            {a.createdAt && <RelativeTime date={a.createdAt} className="text-[11.5px]" />}
            {m.attempts != null && m.attempts > 1 && <span className="text-[11.5px] text-ink-3">· {t("ventures:artifacts.attempts", { count: m.attempts })}</span>}
          </div>
          <Link href={`/artifacts/${a.id}`} className="mt-2 block font-display text-[16.5px] font-medium leading-snug tracking-tight text-ink-1 hover:text-accent">
            {m.summaryTitle ?? a.title}
          </Link>
          {m.summary && <p className="mt-2 line-clamp-3 text-[13px] leading-relaxed text-ink-2">{m.summary}</p>}
          {m.highlights && m.highlights.length > 0 && (
            <ul className="mt-3 space-y-1.5">
              {m.highlights.slice(0, 3).map((h) => (
                <li key={h} className="flex gap-2 text-[12.5px] leading-snug text-ink-3">
                  <span className="mt-[7px] h-1 w-1 shrink-0 rounded-full bg-ink-4" aria-hidden />
                  <span className="min-w-0">{h}</span>
                </li>
              ))}
            </ul>
          )}
          <div className="mt-4 flex flex-wrap gap-2">
            <Link href={`/artifacts/${a.id}`} className="inline-flex h-9 items-center gap-1.5 rounded-full bg-accent-soft px-3.5 text-[12.5px] font-medium text-ink-1 hover:brightness-125">
              {t("ventures:artifacts.read")}
              <ArrowUpRight className="h-3.5 w-3.5 rtl:-scale-x-100" />
            </Link>
            {m.runId && (
              <Link href={`/runs/${m.runId}`} className="inline-flex h-9 items-center gap-1.5 rounded-full border border-line-strong px-3.5 text-[12.5px] text-ink-2 hover:text-ink-1">
                <Workflow className="h-3.5 w-3.5" />
                {t("ventures:artifacts.mission")}
              </Link>
            )}
          </div>
        </div>
        <div className="flex shrink-0 flex-col items-center gap-1">
          <ScoreRing score={m.weightedScore ?? null} size={52} />
          <span className="text-[10.5px] text-ink-3">{t("ventures:artifacts.critic")}</span>
        </div>
      </div>
    </article>
  );
}
