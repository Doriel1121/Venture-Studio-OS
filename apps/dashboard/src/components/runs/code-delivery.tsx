"use client";

import { ArrowUpRight, CheckCircle2, CircleDashed, GitPullRequest, Layers, Loader2, XCircle } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState, useTransition } from "react";
import { deliverRun, getDelivery, type DeliveryItem } from "@/app/actions";
import { useI18n } from "@/i18n/client";
import { useToast } from "../ui/interactive";
import { Button, Panel, cn } from "../ui/primitives";

/**
 * Where the mission's code went: one line per approved change set (work item), with its pull request or "not
 * opened". When some could not be opened (e.g. the repository was empty), one button opens them, in order and
 * stacked on each other, after the CEO confirms the list.
 */
export function CodeDelivery({ runId }: { runId: string }) {
  const { t } = useI18n();
  const toast = useToast();
  const router = useRouter();
  const [data, setData] = useState<{ repoUrl: string | null; items: DeliveryItem[] } | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [confirm, setConfirm] = useState(false);
  const [busy, start] = useTransition();

  const load = useCallback(async () => {
    const res = await getDelivery(runId);
    if (res.ok) setData(res.data);
  }, [runId]);
  useEffect(() => void load(), [load]);

  if (!data || data.items.length === 0) return null;
  const missing = data.items.filter((i) => i.state === "missing");

  const deliver = () =>
    start(async () => {
      const res = await deliverRun(runId);
      setConfirm(false);
      if (!res.ok) {
        toast({ title: t("runs:delivery.failed"), body: res.error, tone: "critical" });
        return;
      }
      const failed = res.data.items.find((i) => i.error);
      setErrors(Object.fromEntries(res.data.items.filter((i) => i.error).map((i) => [i.workItemId, i.error!])));
      const count = res.data.items.filter((i) => i.state === "opened").length;
      toast(failed ? { title: t("runs:delivery.partial", { count }), body: failed.error, tone: "warning" } : { title: t("runs:delivery.done", { count }), tone: "good" });
      router.refresh();
      void load();
    });

  return (
    <Panel
      eyebrow={
        <span className="flex items-center gap-1.5">
          <GitPullRequest className="h-3.5 w-3.5" aria-hidden />
          {t("runs:delivery.eyebrow")}
        </span>
      }
      title={t("runs:delivery.title")}
    >
      <p className="-mt-1 mb-4 max-w-[75ch] text-[13px] leading-relaxed text-ink-3">{t("runs:delivery.hint")}</p>
      <ol className="space-y-2">
        {data.items.map((item, i) => {
          const opened = item.state === "opened";
          const error = errors[item.workItemId];
          const stacked = item.baseBranch && i > 0 && data.items.some((x) => x.branch === item.baseBranch);
          return (
            <li key={item.workItemId} className={cn("flex flex-wrap items-center gap-3 rounded-xl border px-3.5 py-2.5", opened ? "border-good/25 bg-good/[0.05]" : error ? "border-critical/30 bg-critical/[0.06]" : "border-line bg-surface-inset/50")}>
              <span className="tabular text-[11.5px] text-ink-4">{String(i + 1).padStart(2, "0")}</span>
              {opened ? <CheckCircle2 className="h-4 w-4 text-good-ink" aria-hidden /> : error ? <XCircle className="h-4 w-4 text-critical-ink" aria-hidden /> : <CircleDashed className="h-4 w-4 text-ink-4" aria-hidden />}
              <div className="min-w-0 flex-1">
                <div className="truncate text-[13px] font-medium text-ink-1" dir="auto">{item.title}</div>
                <div className="mt-0.5 flex flex-wrap items-center gap-x-2 font-mono text-[11px] text-ink-3" dir="ltr">
                  <span>{item.branch}</span>
                  {stacked && (
                    <span className="inline-flex items-center gap-1 font-sans text-ink-3">
                      <Layers className="h-3 w-3" aria-hidden />
                      {t("runs:delivery.stackedOn", { branch: item.baseBranch! })}
                    </span>
                  )}
                </div>
                {error && <div className="mt-1 text-[12px] text-critical-ink" dir="auto">{error}</div>}
              </div>
              {opened && item.prUrl ? (
                <a href={item.prUrl} target="_blank" rel="noreferrer" className="inline-flex h-8 items-center gap-1 rounded-full border border-line-strong px-3 text-[12px] text-ink-1 hover:border-accent-line hover:text-accent">
                  #{item.prNumber}
                  <ArrowUpRight className="h-3.5 w-3.5" aria-hidden />
                </a>
              ) : (
                <span className="text-[12px] text-ink-3">{t("runs:delivery.notOpened")}</span>
              )}
            </li>
          );
        })}
      </ol>

      {missing.length > 0 && data.repoUrl && (
        <div className="mt-4 flex flex-wrap items-center justify-end gap-2">
          {confirm ? (
            <>
              <span className="text-[12.5px] text-ink-2">{t("runs:delivery.confirm", { count: missing.length })}</span>
              <Button variant="ghost" size="sm" onClick={() => setConfirm(false)} disabled={busy}>
                {t("action.cancel")}
              </Button>
              <Button variant="primary" size="sm" onClick={deliver} disabled={busy}>
                {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <GitPullRequest className="h-3.5 w-3.5" />}
                {busy ? t("runs:delivery.opening") : t("runs:delivery.confirmYes")}
              </Button>
            </>
          ) : (
            <Button variant="primary" size="sm" onClick={() => setConfirm(true)} disabled={busy}>
              <GitPullRequest className="h-3.5 w-3.5" />
              {t("runs:delivery.open", { count: missing.length })}
            </Button>
          )}
        </div>
      )}
    </Panel>
  );
}
