"use client";

import { CheckCircle2, CircleDashed, Hammer, Loader2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { getBuildPlan, launchRun, type BuildPlan } from "@/app/actions";
import { useI18n } from "@/i18n/client";
import { useToast } from "../ui/interactive";
import { Button, Meter, Panel } from "../ui/primitives";

/**
 * How much of the approved architecture is built. A mission may build fewer work items than the CTO planned (a
 * limit, a budget stop): the rest is never silently dropped, it is listed here with one button to continue.
 */
export function BuildProgress({ productId, ventureName, active }: { productId: string; ventureName: string; active: boolean }) {
  const { t } = useI18n();
  const toast = useToast();
  const router = useRouter();
  const [plan, setPlan] = useState<BuildPlan | null>(null);
  const [busy, start] = useTransition();

  useEffect(() => {
    void getBuildPlan(productId).then((res) => res.ok && setPlan(res.data));
  }, [productId, active]);

  if (!plan || plan.planned.length === 0) return null;
  const built = plan.built.length;
  const total = plan.planned.length;
  const done = plan.remaining.length === 0;

  const continueBuilding = () =>
    start(async () => {
      const res = await launchRun(productId, {
        graph: "build",
        goal: t("runs:plan.goal", { venture: ventureName, count: plan.remaining.length }),
        stages: ["dev", "devops"],
      });
      if (!res.ok) {
        toast({ title: t("runs:plan.failed"), body: res.error, tone: "critical" });
        return;
      }
      router.push(`/runs/${res.data.id}`);
    });

  return (
    <Panel
      eyebrow={
        <span className="flex items-center gap-1.5">
          <Hammer className="h-3.5 w-3.5" aria-hidden />
          {t("runs:plan.eyebrow")}
        </span>
      }
      title={done ? t("runs:plan.titleDone") : t("runs:plan.title", { built, total })}
    >
      <Meter value={built} max={total} className="mb-4" />
      <ol className="grid gap-1.5 sm:grid-cols-2">
        {plan.planned.map((w, i) => {
          const isBuilt = plan.built.includes(w.id);
          return (
            <li key={w.id} className="flex items-center gap-2 text-[12.5px]">
              <span className="tabular w-5 text-ink-4">{i + 1}.</span>
              {isBuilt ? <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-good-ink" aria-hidden /> : <CircleDashed className="h-3.5 w-3.5 shrink-0 text-ink-4" aria-hidden />}
              <span className={isBuilt ? "text-ink-2" : "text-ink-1"} dir="auto">
                {w.title}
              </span>
            </li>
          );
        })}
      </ol>
      {!done && (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
          <p className="text-[12.5px] text-ink-3">{active ? t("runs:plan.waitActive") : t("runs:plan.hint", { count: plan.remaining.length })}</p>
          <Button variant="primary" size="sm" onClick={continueBuilding} disabled={busy || active}>
            {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Hammer className="h-3.5 w-3.5" />}
            {t("runs:plan.continue", { count: plan.remaining.length })}
          </Button>
        </div>
      )}
    </Panel>
  );
}
