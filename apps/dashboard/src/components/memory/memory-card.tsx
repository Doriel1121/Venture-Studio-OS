"use client";

import { BookMarked, Boxes, Compass, GraduationCap, Lightbulb, OctagonAlert, Repeat2, Sparkles, type LucideIcon } from "lucide-react";
import { motion } from "motion/react";
import { useState } from "react";
import { useI18n } from "@/i18n/client";
import type { MessageKey } from "@/i18n/translator";
import type { Memory, MemoryKind } from "@/lib/types";
import { AgentTag, RelativeTime } from "../ui/domain";
import { cn } from "../ui/primitives";

export const KINDS: MemoryKind[] = ["lesson", "mistake", "strategy", "insight", "fact"];
export const KIND_ICON: Record<MemoryKind, LucideIcon> = {
  lesson: GraduationCap,
  mistake: OctagonAlert,
  strategy: Compass,
  insight: Lightbulb,
  fact: BookMarked,
};

export function KindChip({ kind, className }: { kind: MemoryKind; className?: string }) {
  const { t } = useI18n();
  const Icon = KIND_ICON[kind];
  const mistake = kind === "mistake";
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11.5px] font-medium",
        mistake ? "border-serious/35 bg-serious/10 text-ink-1" : "border-line-strong bg-white/[0.03] text-ink-1",
        className,
      )}
      title={t(`memory:kindHint.${kind}` as MessageKey)}
    >
      <Icon className={cn("h-3.5 w-3.5", mistake ? "text-serious" : "text-accent")} aria-hidden />
      {t(`memory:kind.${kind}` as MessageKey)}
    </span>
  );
}

/** Diverging bar: −1 (hurt) … 0 (neutral) … +1 (helped). Always paired with the signed number. */
export function OutcomeBar({ value }: { value: number }) {
  const { t, locale } = useI18n();
  const v = Math.max(-1, Math.min(1, value));
  const fmt = new Intl.NumberFormat(locale === "he" ? "he-IL" : locale === "es" ? "es-ES" : "en-US", { signDisplay: "exceptZero", minimumFractionDigits: 1, maximumFractionDigits: 2 });
  const color = v > 0 ? "var(--good-ink)" : v < 0 ? "var(--critical-ink)" : "var(--ink-4)";
  return (
    <div className="min-w-0 flex-1" title={t("memory:card.outcomeHint")}>
      <div className="flex items-center justify-between text-[11px]">
        <span className="text-ink-3">{t("memory:card.outcome")}</span>
        <span className="num tabular text-ink-1" dir="ltr">{fmt.format(v)}</span>
      </div>
      <div className="relative mt-1.5 h-1.5 rounded-full bg-surface-3/80" dir="ltr" role="img" aria-label={`${t("memory:card.outcome")} ${fmt.format(v)}`}>
        <span className="absolute inset-y-[-3px] left-1/2 w-px -translate-x-1/2 bg-line-strong" aria-hidden />
        {v === 0 ? (
          <span className="absolute top-1/2 left-1/2 h-2 w-2 -translate-x-1/2 -translate-y-1/2 rounded-full" style={{ background: color }} />
        ) : (
          <motion.span
            className="absolute inset-y-0 rounded-full"
            style={{ background: color, [v > 0 ? "left" : "right"]: "50%" }}
            initial={{ width: 0 }}
            animate={{ width: `${Math.abs(v) * 50}%` }}
            transition={{ duration: 0.8, ease: [0.22, 1, 0.36, 1] }}
          />
        )}
      </div>
    </div>
  );
}

const CLAMP = 260;

export function MemoryCard({ m, ventureName, index }: { m: Memory; ventureName?: string; index: number }) {
  const { t, f } = useI18n();
  const [open, setOpen] = useState(false);
  const long = m.content.length > CLAMP;

  return (
    <motion.article
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: Math.min(index, 12) * 0.03, duration: 0.5, ease: [0.22, 1, 0.36, 1] }}
      className="panel panel-interactive mb-4 break-inside-avoid p-4 sm:p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <KindChip kind={m.kind} />
        <span className="inline-flex items-center gap-1.5 text-[11.5px] text-ink-3">
          {m.scope === "studio" ? <Sparkles className="h-3.5 w-3.5" aria-hidden /> : <Boxes className="h-3.5 w-3.5" aria-hidden />}
          <span className="max-w-[160px] truncate">{m.scope === "studio" ? t("memory:card.studio") : ventureName ?? t("memory:filter.venture")}</span>
        </span>
      </div>

      {typeof m.similarity === "number" && (
        <div className="mt-3 flex items-center gap-2">
          <div className="h-1 flex-1 overflow-hidden rounded-full bg-accent-soft">
            <div className="h-full rounded-full bg-accent" style={{ width: `${Math.max(0, Math.min(1, m.similarity)) * 100}%` }} />
          </div>
          <span className="shrink-0 text-[11.5px] font-medium text-ink-1 tabular">{t("memory:card.match", { pct: f.percent(m.similarity) })}</span>
        </div>
      )}

      <p className={cn("mt-3 whitespace-pre-line text-[13.5px] [overflow-wrap:anywhere] leading-relaxed text-ink-1", long && !open && "line-clamp-5")}>{m.content}</p>
      {long && (
        <button type="button" onClick={() => setOpen((o) => !o)} className="mt-1.5 text-[12px] text-accent hover:underline">
          {open ? t("memory:card.less") : t("memory:card.more")}
        </button>
      )}

      {m.tags.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-1.5">
          {m.tags.map((tag) => (
            <span key={tag} className="rounded-md bg-surface-inset px-1.5 py-0.5 font-mono text-[10.5px] text-ink-3">
              #{tag}
            </span>
          ))}
        </div>
      )}

      <div className="mt-4 border-t border-line pt-3.5">
        <div className="flex items-center justify-between gap-3">
          {m.agentRole ? <AgentTag role={m.agentRole} /> : <span className="text-[12.5px] text-ink-3">{t("memory:card.allAgents")}</span>}
          <RelativeTime date={m.createdAt} className="text-[11.5px]" />
        </div>
        <div className="mt-3 flex items-end gap-4">
          <OutcomeBar value={m.outcomeScore} />
          <span className="inline-flex shrink-0 items-center gap-1 text-[11.5px] text-ink-3">
            <Repeat2 className="h-3.5 w-3.5" aria-hidden />
            {m.usageCount > 0 ? t("memory:card.used", { count: m.usageCount }) : t("memory:card.neverUsed")}
          </span>
        </div>
      </div>
    </motion.article>
  );
}
