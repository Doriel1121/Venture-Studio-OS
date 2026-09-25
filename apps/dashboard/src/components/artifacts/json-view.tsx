"use client";

import { ChevronRight } from "lucide-react";
import { useState } from "react";
import { useI18n } from "@/i18n/client";
import { cn } from "../ui/primitives";

function describe(v: unknown): { kind: string; size: number | null } {
  if (Array.isArray(v)) return { kind: "array", size: v.length };
  if (v !== null && typeof v === "object") return { kind: "object", size: Object.keys(v).length };
  return { kind: v === null ? "null" : typeof v, size: null };
}

/** Structured artifact data: one collapsible row per top-level key, pretty JSON inside (always LTR). */
export function JsonView({ data }: { data: Record<string, unknown> }) {
  const { t } = useI18n();
  const keys = Object.keys(data);
  const [open, setOpen] = useState<Set<string>>(() => new Set(keys.slice(0, 1)));
  const toggle = (k: string) =>
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(k)) next.delete(k);
      else next.add(k);
      return next;
    });

  return (
    <div className="panel overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-3 sm:px-5">
        <span className="text-[12.5px] text-ink-3">{t("runs:json.keys", { count: keys.length })}</span>
        <div className="flex gap-1">
          <button onClick={() => setOpen(new Set(keys))} className="min-h-9 rounded-full px-3 text-[12px] text-ink-2 hover:bg-white/5 hover:text-ink-1">
            {t("runs:json.expandAll")}
          </button>
          <button onClick={() => setOpen(new Set())} className="min-h-9 rounded-full px-3 text-[12px] text-ink-2 hover:bg-white/5 hover:text-ink-1">
            {t("runs:json.collapseAll")}
          </button>
        </div>
      </div>
      <ul dir="ltr" className="divide-y divide-line font-mono text-[12.5px]">
        {keys.map((k) => {
          const v = data[k];
          const d = describe(v);
          const isOpen = open.has(k);
          const scalar = d.size === null;
          return (
            <li key={k}>
              <button onClick={() => toggle(k)} aria-expanded={isOpen} className="flex min-h-11 w-full items-center gap-2 px-4 py-2 text-left hover:bg-white/[0.03] sm:px-5">
                <ChevronRight className={cn("h-3.5 w-3.5 shrink-0 text-ink-4 transition-transform", isOpen && "rotate-90")} aria-hidden />
                <span className="text-accent">&quot;{k}&quot;</span>
                <span className="text-ink-4">:</span>
                {scalar ? (
                  <span className={cn("min-w-0 truncate", isOpen && "hidden")} style={{ color: d.kind === "string" ? "var(--good-ink)" : "var(--ink-2)" }}>
                    {JSON.stringify(v)}
                  </span>
                ) : (
                  <span className="text-ink-3">{d.kind === "array" ? `[ ${d.size} ]` : `{ ${d.size} }`}</span>
                )}
              </button>
              {isOpen && (
                <pre className="overflow-x-auto whitespace-pre-wrap break-words bg-surface-inset/70 px-4 py-3 ps-10 leading-relaxed text-ink-2 sm:px-5 sm:ps-11">{JSON.stringify(v, null, 2)}</pre>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
