"use client";

import { ArrowUpRight, BookOpen, BrainCircuit, FileText, Lightbulb, OctagonAlert, Repeat2, Target, type LucideIcon } from "lucide-react";
import { motion } from "motion/react";
import Link from "next/link";
import { useMemo, useState } from "react";
import { useI18n } from "@/i18n/client";
import type { Memory, MemoryKind } from "@/lib/types";
import { AgentTag, RelativeTime } from "../ui/domain";
import { Segmented } from "../ui/interactive";
import { EmptyState } from "../ui/primitives";
import { rise } from "./shared";

const KINDS: MemoryKind[] = ["insight", "strategy", "fact", "lesson", "mistake"];
const KIND_META: Record<MemoryKind, { icon: LucideIcon; color: string }> = {
  insight: { icon: Lightbulb, color: "var(--accent)" },
  strategy: { icon: Target, color: "var(--accent-2)" },
  fact: { icon: FileText, color: "var(--ink-2)" },
  lesson: { icon: BookOpen, color: "var(--good-ink)" },
  mistake: { icon: OctagonAlert, color: "var(--critical-ink)" },
};

export function MemoryTab({ memories }: { memories: Memory[] }) {
  const { t } = useI18n();
  const [kind, setKind] = useState<MemoryKind | "all">("all");
  const counts = useMemo(() => Object.fromEntries(KINDS.map((k) => [k, memories.filter((m) => m.kind === k).length])) as Record<MemoryKind, number>, [memories]);
  const list = useMemo(() => memories.filter((m) => kind === "all" || m.kind === kind), [memories, kind]);

  if (memories.length === 0) {
    return (
      <EmptyState
        className="py-16"
        icon={<BrainCircuit className="h-5 w-5" />}
        title={t("ventures:memory.empty")}
        hint={t("ventures:memory.emptyHint")}
        action={
          <Link href="/memory" className="text-[12.5px] text-accent hover:underline">
            {t("ventures:memory.openAll")}
          </Link>
        }
      />
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="max-w-full overflow-x-auto">
          <Segmented
            value={kind}
            onChange={setKind}
            items={[
              { value: "all", label: `${t("ventures:memory.all")} · ${memories.length}` },
              ...KINDS.filter((k) => counts[k] > 0).map((k) => ({ value: k, label: `${t(`ventures:memory.kind.${k}`)} · ${counts[k]}` })),
            ]}
          />
        </div>
        <Link href="/memory" className="inline-flex h-10 items-center gap-1.5 text-[12.5px] text-ink-3 hover:text-ink-1">
          {t("ventures:memory.openAll")}
          <ArrowUpRight className="h-3.5 w-3.5 rtl:-scale-x-100" />
        </Link>
      </div>

      <ul className="space-y-3">
        {list.map((m, i) => (
          <motion.li key={m.id} {...rise(Math.min(i, 8))}>
            <MemoryRow m={m} />
          </motion.li>
        ))}
      </ul>
    </div>
  );
}

function MemoryRow({ m }: { m: Memory }) {
  const { t, f } = useI18n();
  const meta = KIND_META[m.kind];
  const Icon = meta.icon;
  const score = Math.max(-1, Math.min(1, m.outcomeScore));
  return (
    <article className="panel p-4 sm:p-5">
      <div className="flex flex-wrap items-center gap-2">
        <span
          className="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11.5px] font-medium text-ink-1"
          style={{ borderColor: `color-mix(in oklab, ${meta.color} 35%, transparent)`, background: `color-mix(in oklab, ${meta.color} 10%, transparent)` }}
        >
          <Icon className="h-3.5 w-3.5" style={{ color: meta.color }} aria-hidden />
          {t(`ventures:memory.kind.${m.kind}`)}
        </span>
        {m.agentRole && <AgentTag role={m.agentRole} />}
        <RelativeTime date={m.createdAt} className="ms-auto text-[11.5px]" />
      </div>
      <p className="mt-3 text-[13.5px] leading-relaxed text-ink-1">{m.content}</p>
      <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-center">
        <div className="flex min-w-0 flex-1 items-center gap-3">
          <span className="shrink-0 text-[11px] text-ink-3">{t("ventures:memory.outcome")}</span>
          <OutcomeBar score={score} />
          <span className="num w-10 shrink-0 text-end text-[12px] text-ink-1" dir="ltr">
            {score > 0 ? "+" : ""}
            {score.toFixed(2)}
          </span>
        </div>
        <span className="inline-flex shrink-0 items-center gap-1.5 text-[11.5px] text-ink-3">
          <Repeat2 className="h-3.5 w-3.5" />
          {t("ventures:memory.used", { count: m.usageCount, value: f.number(m.usageCount) })}
        </span>
      </div>
      {m.tags.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-1.5">
          {m.tags.map((tag) => (
            <span key={tag} className="rounded-md bg-surface-2 px-1.5 py-px font-mono text-[10.5px] text-ink-3" dir="ltr">
              #{tag}
            </span>
          ))}
        </div>
      )}
    </article>
  );
}

/** Diverging bar from the center: −1 (hurt outcomes) … +1 (helped). Always LTR so the axis is stable. */
function OutcomeBar({ score }: { score: number }) {
  const { t } = useI18n();
  const pct = Math.abs(score) * 50;
  const color = score >= 0 ? "var(--good-ink)" : "var(--critical-ink)";
  return (
    <div className="relative h-2 min-w-24 flex-1 rounded-full bg-surface-inset" dir="ltr" role="img" aria-label={t("ventures:memory.outcomeAria", { value: score.toFixed(2) })}>
      <span className="absolute inset-y-[-3px] left-1/2 w-px bg-line-strong" aria-hidden />
      <span
        className="absolute inset-y-0 rounded-full"
        style={{ background: color, width: `${pct}%`, ...(score >= 0 ? { left: "50%" } : { right: "50%" }) }}
        aria-hidden
      />
    </div>
  );
}
