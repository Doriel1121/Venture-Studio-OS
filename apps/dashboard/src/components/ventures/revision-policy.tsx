"use client";

import { Eye, Hand, Radar, RefreshCw, Zap } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { setRevisionPolicy, syncRevisions } from "@/app/actions";
import { useI18n } from "@/i18n/client";
import type { MessageKey } from "@/i18n/translator";
import type { RevisionMode, RevisionPolicy } from "@/lib/types";
import { Field, Input, useToast } from "../ui/interactive";
import { Button, cn } from "../ui/primitives";

const MODES: Array<{ mode: RevisionMode; icon: typeof Eye }> = [
  { mode: "off", icon: Eye },
  { mode: "ask", icon: Hand },
  { mode: "auto", icon: Zap },
];

const DEFAULT_POLICY: RevisionPolicy = { mode: "ask", dailyCap: 3, costLimitUsd: 10 };

/** How the studio reacts when the venture's repository moves: record only, ask the CEO, or review automatically (capped). */
export function RevisionPolicyCard({ productId, policy = DEFAULT_POLICY, headSha, headBranch }: { productId: string; policy?: RevisionPolicy; headSha?: string | null; headBranch?: string | null }) {
  const { t } = useI18n();
  const router = useRouter();
  const toast = useToast();
  const [draft, setDraft] = useState(policy);
  const [saving, startSave] = useTransition();
  const [syncing, startSync] = useTransition();
  const dirty = draft.mode !== policy.mode || draft.dailyCap !== policy.dailyCap || draft.costLimitUsd !== policy.costLimitUsd;

  const save = (next: RevisionPolicy) =>
    startSave(async () => {
      const res = await setRevisionPolicy(productId, next);
      if (res.ok) {
        toast({ title: t("ventures:revisionPolicy.saved"), body: t(`ventures:revisionPolicy.mode.${next.mode}.hint` as MessageKey), tone: "good" });
        router.refresh();
      } else toast({ title: t("ventures:revisionPolicy.error"), body: res.error, tone: "critical" });
    });

  const sync = () =>
    startSync(async () => {
      const res = await syncRevisions(productId);
      if (res.ok) {
        toast({ title: t("ventures:revisionPolicy.synced"), tone: "good" });
        router.refresh();
      } else toast({ title: t("ventures:revisionPolicy.error"), body: res.error, tone: "critical" });
    });

  return (
    <section className="panel p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="flex items-center gap-2 text-[11px] font-medium uppercase tracking-wide text-ink-3">
            <Radar className="h-3.5 w-3.5" />
            {t("ventures:revisionPolicy.eyebrow")}
          </p>
          <p className="mt-1 text-[13px] text-ink-2">{t("ventures:revisionPolicy.lead")}</p>
          {headSha && (
            <p className="mt-1 text-[12px] text-ink-3">
              {t("ventures:revisionPolicy.head", { branch: headBranch ?? "—", sha: headSha.slice(0, 7) })}
            </p>
          )}
        </div>
        <Button variant="secondary" size="sm" onClick={sync} disabled={syncing} aria-busy={syncing}>
          <RefreshCw className={cn("h-3.5 w-3.5", syncing && "animate-spin")} />
          {t("ventures:revisionPolicy.checkNow")}
        </Button>
      </div>

      <div role="radiogroup" aria-label={t("ventures:revisionPolicy.eyebrow")} className="mt-4 grid gap-2 sm:grid-cols-3">
        {MODES.map(({ mode, icon: Icon }) => {
          const active = draft.mode === mode;
          return (
            <button
              key={mode}
              type="button"
              role="radio"
              aria-checked={active}
              onClick={() => setDraft((d) => ({ ...d, mode }))}
              className={cn(
                "min-w-0 rounded-xl border px-3 py-2.5 text-start transition-colors",
                active ? "border-accent-line bg-accent-soft" : "border-line bg-surface-2/40 hover:border-line-strong",
              )}
            >
              <span className={cn("flex items-center gap-2 text-[13px] font-medium", active ? "text-ink-1" : "text-ink-2")}>
                <Icon className={cn("h-3.5 w-3.5", active && "text-accent")} />
                {t(`ventures:revisionPolicy.mode.${mode}` as MessageKey)}
              </span>
              <span className="mt-1 block text-[12px] leading-snug text-ink-3">{t(`ventures:revisionPolicy.mode.${mode}.hint` as MessageKey)}</span>
            </button>
          );
        })}
      </div>

      {draft.mode !== "off" && (
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          {draft.mode === "auto" && (
            <Field label={t("ventures:revisionPolicy.dailyCap")} hint={t("ventures:revisionPolicy.dailyCapHint")}>
              <Input type="number" inputMode="numeric" min={0} max={20} value={draft.dailyCap} onChange={(e) => setDraft((d) => ({ ...d, dailyCap: Math.max(0, Math.min(20, Math.round(Number(e.target.value) || 0))) }))} />
            </Field>
          )}
          <Field label={t("ventures:revisionPolicy.costLimit")} hint={t("ventures:revisionPolicy.costLimitHint")}>
            <Input type="number" inputMode="decimal" min={1} max={200} step={1} value={draft.costLimitUsd} onChange={(e) => setDraft((d) => ({ ...d, costLimitUsd: Math.max(1, Math.min(200, Number(e.target.value) || 1)) }))} />
          </Field>
        </div>
      )}

      {dirty && (
        <div className="mt-4 flex flex-wrap items-center justify-end gap-2">
          <Button variant="ghost" size="sm" onClick={() => setDraft(policy)} disabled={saving}>
            {t("ventures:revisionPolicy.reset")}
          </Button>
          <Button variant="primary" size="sm" onClick={() => save(draft)} disabled={saving} aria-busy={saving}>
            {t("ventures:revisionPolicy.save")}
          </Button>
        </div>
      )}
    </section>
  );
}
