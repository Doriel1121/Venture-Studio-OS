"use client";

import { ArrowUpRight, OctagonAlert, RefreshCw } from "lucide-react";
import Link from "next/link";
import { useI18n } from "@/i18n/client";
import type { MessageKey } from "@/i18n/translator";
import type { Run } from "@/lib/types";
import { cn } from "../ui/primitives";

/** Categories whose fix is switching the model for a role. */
const MODEL_FIX = new Set(["model_retired", "quota_daily", "auth"]);

/**
 * What went wrong with a failed run, in plain language, and what the studio is doing about it (automatic retry)
 * or what the CEO should do. Falls back to the raw error for runs that failed before diagnoses existed.
 */
export function RunFailureCard({ run, compact = false }: { run: Pick<Run, "status" | "error" | "failure">; compact?: boolean }) {
  const { t, f } = useI18n();
  if (run.status !== "failed" || (!run.failure && !run.error)) return null;
  const d = run.failure;

  if (!d) {
    return (
      <div className="flex items-start gap-2 rounded-xl border border-critical/30 bg-critical/10 px-3 py-2 text-[12.5px] text-critical-ink" role="alert">
        <OctagonAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
        <span className="min-w-0 break-words">{run.error}</span>
      </div>
    );
  }

  const key = (part: "title" | "explanation" | "fix") => `runs:failure.${d.category}.${part}` as MessageKey;
  const retrying = !!d.nextRetryAt;
  const exhausted = d.retry === "later" && !retrying;
  const tone = retrying ? "warning" : "critical";
  const Icon = retrying ? RefreshCw : OctagonAlert;

  return (
    <div className={cn("rounded-2xl border p-3.5 sm:p-4", tone === "warning" ? "border-warning/35 bg-warning/[0.07]" : "border-critical/35 bg-critical/10")} role="alert">
      <div className="flex items-start gap-2.5">
        <Icon className={cn("mt-0.5 h-4 w-4 shrink-0", tone === "warning" ? "text-warning" : "text-critical-ink", retrying && "animate-[spin_3s_linear_infinite]")} aria-hidden />
        <div className="min-w-0 flex-1">
          <div className={cn("text-[13.5px] font-medium", tone === "warning" ? "text-ink-1" : "text-critical-ink")}>
            {t(key("title"))}
            {d.node && <span className="ms-2 font-mono text-[11.5px] font-normal text-ink-3" dir="ltr">{d.node}</span>}
          </div>
          {!compact && <p className="mt-1 text-[12.5px] leading-relaxed text-ink-2">{t(key("explanation"))}</p>}
          <p className="mt-1 text-[12.5px] leading-relaxed text-ink-1">
            <span className="text-ink-3">{t("runs:failure.fixLabel")} </span>
            {t(key("fix"))}
          </p>
          {retrying && (
            <p className="mt-1.5 text-[12px] text-warning">
              {t("runs:failure.retrying", { time: f.dateTime(d.nextRetryAt!), attempt: d.autoRetries, max: d.maxAutoRetries })}
            </p>
          )}
          {exhausted && <p className="mt-1.5 text-[12px] text-ink-3">{t("runs:failure.exhausted", { count: d.maxAutoRetries })}</p>}
          <div className="mt-2 flex flex-wrap items-center gap-3 text-[12px]">
            {MODEL_FIX.has(d.category) && (
              <Link href="/settings#models" className="inline-flex items-center gap-1 font-medium text-accent hover:underline">
                {d.suggestedModel ? t("runs:failure.openModelsSuggested", { model: d.suggestedModel }) : t("runs:failure.openModels")}
                <ArrowUpRight className="h-3 w-3 rtl:-scale-x-100" aria-hidden />
              </Link>
            )}
            {!compact && (
              <details className="min-w-0 max-w-full text-ink-3">
                <summary className="cursor-pointer select-none hover:text-ink-2">{t("runs:failure.details")}</summary>
                <p className="mt-1 break-words font-mono text-[11.5px] leading-relaxed text-ink-2" dir="ltr">
                  {d.detail}
                </p>
              </details>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
