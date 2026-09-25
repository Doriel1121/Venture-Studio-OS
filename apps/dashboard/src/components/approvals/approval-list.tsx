"use client";

import { motion } from "motion/react";
import { useEffect, useRef } from "react";
import { useI18n } from "@/i18n/client";
import type { MessageKey } from "@/i18n/translator";
import { AgentAvatar, RelativeTime, StatusPill } from "../ui/domain";
import { cn } from "../ui/primitives";
import { TypeChip } from "./approval-meta";
import type { InboxGroup, InboxItem } from "./approval-inbox";

export function ApprovalList({
  groups,
  selectedId,
  onSelect,
  decided,
  groupBy,
}: {
  groups: InboxGroup[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  decided: boolean;
  groupBy: "venture" | "type";
}) {
  const { t } = useI18n();
  const ref = useRef<HTMLDivElement>(null);

  // Keep the keyboard selection in view.
  useEffect(() => {
    if (!selectedId) return;
    ref.current?.querySelector<HTMLElement>(`[data-id="${selectedId}"]`)?.scrollIntoView({ block: "nearest" });
  }, [selectedId]);

  return (
    <div ref={ref} className="space-y-5" role="list" aria-label={t("approvals:list.label")}>
      {groups.map((g) => (
        <section key={g.key}>
          <div className="sticky top-0 z-10 -mx-1 flex items-center gap-2 bg-[color-mix(in_oklab,var(--surface-1)_88%,transparent)] px-1 pb-2 pt-1 backdrop-blur">
            <span className="eyebrow truncate">{g.label}</span>
            <span className="h-px flex-1 bg-line" />
            <span className="tabular text-[11px] text-ink-4">{g.items.length}</span>
          </div>
          <ul className="space-y-1.5">
            {g.items.map((a, i) => (
              <motion.li key={a.id} layout="position" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ delay: Math.min(i, 8) * 0.03, duration: 0.4, ease: [0.22, 1, 0.36, 1] }}>
                <Row a={a} active={a.id === selectedId} onSelect={onSelect} decided={decided} showVenture={groupBy === "type"} />
              </motion.li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

function Row({ a, active, onSelect, decided, showVenture }: { a: InboxItem; active: boolean; onSelect: (id: string) => void; decided: boolean; showVenture: boolean }) {
  const { t, f } = useI18n();
  return (
    <button
      type="button"
      data-id={a.id}
      role="listitem"
      aria-current={active ? "true" : undefined}
      onClick={() => onSelect(a.id)}
      className={cn(
        "group relative flex w-full items-start gap-3 rounded-2xl border px-3 py-3 text-start transition-colors",
        active ? "border-accent-line bg-accent-soft" : "border-transparent hover:border-line hover:bg-white/[0.03]",
      )}
    >
      {active && <motion.span layoutId="approval-active" className="absolute inset-y-3 start-0 w-[3px] rounded-full bg-accent" transition={{ type: "spring", damping: 32, stiffness: 420 }} />}
      <AgentAvatar role={a.requestedBy} size={34} className="mt-0.5" />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2 text-[11.5px]">
          <TypeChip type={a.type} />
          <span className="min-w-0 truncate text-ink-3">{showVenture ? a.productName : t(`agent.${a.requestedBy}` as MessageKey)}</span>
          <RelativeTime date={decided ? (a.decidedAt ?? a.createdAt) : a.createdAt} className="ms-auto shrink-0 text-[11px]" />
        </div>
        <div dir="auto" className={cn("mt-1.5 line-clamp-2 text-start text-[13.5px] leading-snug", active ? "font-medium text-ink-1" : "text-ink-1/90")}>{a.title}</div>
        {(a.amountUsd !== null || decided) && (
          <div className="mt-2 flex items-center gap-2 text-[11.5px]">
            {decided && <StatusPill status={a.status} />}
            {a.amountUsd !== null && <span className="num text-[13px] font-semibold text-ink-1">{f.usd(a.amountUsd)}</span>}
            {decided && (
              <span className={cn("min-w-0 truncate", a.decisionNote ? "text-ink-2" : "text-ink-4")}>{a.decisionNote ? `“${a.decisionNote}”` : t("approvals:decided.noNote")}</span>
            )}
          </div>
        )}
      </div>
    </button>
  );
}
