"use client";

import { Eye, Hand, LifeBuoy, Zap } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { setHealingPolicy } from "@/app/actions";
import { useI18n } from "@/i18n/client";
import type { MessageKey } from "@/i18n/translator";
import type { HealMode, HealingPolicy } from "@/lib/types";
import { SelectBox } from "../governance/ui";
import { Field, Input, useToast } from "../ui/interactive";
import { Button, cn } from "../ui/primitives";

const MODES: Array<{ mode: HealMode; icon: typeof Eye }> = [
  { mode: "off", icon: Eye },
  { mode: "ask", icon: Hand },
  { mode: "auto", icon: Zap },
];
const SEVERITIES: HealingPolicy["minSeverity"][] = ["low", "medium", "high", "critical"];
const DEFAULT_POLICY: HealingPolicy = { mode: "ask", minSeverity: "high", dailyCap: 2, costLimitUsd: 5, maxAttempts: 2 };

const clampInt = (v: string, min: number, max: number) => Math.max(min, Math.min(max, Math.round(Number(v) || min)));

/** How the studio reacts to production incidents on this venture: record, ask, or heal automatically (still CEO-gated fixes). */
export function HealingPolicyCard({ productId, policy = DEFAULT_POLICY }: { productId: string; policy?: HealingPolicy }) {
  const { t } = useI18n();
  const router = useRouter();
  const toast = useToast();
  const [draft, setDraft] = useState(policy);
  const [saving, start] = useTransition();
  const dirty = (Object.keys(policy) as Array<keyof HealingPolicy>).some((k) => policy[k] !== draft[k]);

  const save = () =>
    start(async () => {
      const res = await setHealingPolicy(productId, draft);
      if (res.ok) {
        toast({ title: t("ventures:healing.saved"), body: t(`ventures:healing.mode.${draft.mode}.hint` as MessageKey), tone: "good" });
        router.refresh();
      } else toast({ title: t("ventures:healing.error"), body: res.error, tone: "critical" });
    });

  return (
    <section className="panel p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="flex items-center gap-2 text-[11px] font-medium uppercase tracking-wide text-ink-3">
            <LifeBuoy className="h-3.5 w-3.5" />
            {t("ventures:healing.eyebrow")}
          </p>
          <p className="mt-1 text-[13px] text-ink-2">{t("ventures:healing.lead")}</p>
        </div>
        <Link href={`/trail?tab=incidents&venture=${productId}`} className="text-[12.5px] font-medium text-accent hover:underline">
          {t("ventures:healing.openIncidents")}
        </Link>
      </div>

      <div role="radiogroup" aria-label={t("ventures:healing.eyebrow")} className="mt-4 grid gap-2 sm:grid-cols-3">
        {MODES.map(({ mode, icon: Icon }) => {
          const active = draft.mode === mode;
          return (
            <button
              key={mode}
              type="button"
              role="radio"
              aria-checked={active}
              onClick={() => setDraft((d) => ({ ...d, mode }))}
              className={cn("min-w-0 rounded-xl border px-3 py-2.5 text-start transition-colors", active ? "border-accent-line bg-accent-soft" : "border-line bg-surface-2/40 hover:border-line-strong")}
            >
              <span className={cn("flex items-center gap-2 text-[13px] font-medium", active ? "text-ink-1" : "text-ink-2")}>
                <Icon className={cn("h-3.5 w-3.5", active && "text-accent")} />
                {t(`ventures:healing.mode.${mode}` as MessageKey)}
              </span>
              <span className="mt-1 block text-[12px] leading-snug text-ink-3">{t(`ventures:healing.mode.${mode}.hint` as MessageKey)}</span>
            </button>
          );
        })}
      </div>

      {draft.mode !== "off" && (
        <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {draft.mode === "auto" && (
            <>
              <Field label={t("ventures:healing.minSeverity")} hint={t("ventures:healing.minSeverityHint")}>
                <SelectBox value={draft.minSeverity} onChange={(e) => setDraft((d) => ({ ...d, minSeverity: e.target.value as HealingPolicy["minSeverity"] }))}>
                  {SEVERITIES.map((s) => (
                    <option key={s} value={s}>
                      {t(`governance:incident.severity.${s}` as MessageKey)}
                    </option>
                  ))}
                </SelectBox>
              </Field>
              <Field label={t("ventures:healing.dailyCap")} hint={t("ventures:healing.dailyCapHint")}>
                <Input type="number" inputMode="numeric" min={0} max={10} value={draft.dailyCap} onChange={(e) => setDraft((d) => ({ ...d, dailyCap: clampInt(e.target.value, 0, 10) }))} />
              </Field>
            </>
          )}
          <Field label={t("ventures:healing.costLimit")} hint={t("ventures:healing.costLimitHint")}>
            <Input type="number" inputMode="decimal" min={1} max={100} value={draft.costLimitUsd} onChange={(e) => setDraft((d) => ({ ...d, costLimitUsd: Math.max(1, Math.min(100, Number(e.target.value) || 1)) }))} />
          </Field>
          <Field label={t("ventures:healing.maxAttempts")} hint={t("ventures:healing.maxAttemptsHint")}>
            <Input type="number" inputMode="numeric" min={1} max={5} value={draft.maxAttempts} onChange={(e) => setDraft((d) => ({ ...d, maxAttempts: clampInt(e.target.value, 1, 5) }))} />
          </Field>
        </div>
      )}

      <p className="mt-3 text-[12px] leading-relaxed text-ink-3">{t("ventures:healing.guardrails")}</p>

      {dirty && (
        <div className="mt-4 flex flex-wrap items-center justify-end gap-2">
          <Button variant="ghost" size="sm" onClick={() => setDraft(policy)} disabled={saving}>
            {t("ventures:revisionPolicy.reset")}
          </Button>
          <Button variant="primary" size="sm" onClick={save} disabled={saving} aria-busy={saving}>
            {t("ventures:revisionPolicy.save")}
          </Button>
        </div>
      )}
    </section>
  );
}
