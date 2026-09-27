"use client";

import { Check, Cpu, Lock, Sparkles, Target, Users, Wallet } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { useI18n } from "@/i18n/client";
import type { MessageKey } from "@/i18n/translator";
import { cn } from "../ui/primitives";

export const BLUEPRINT_FIELDS = ["coreProblem", "solution", "targetAudience", "businessModel", "technicalConstraints"] as const;
export type BlueprintField = (typeof BLUEPRINT_FIELDS)[number];

export type BlueprintValues = Record<BlueprintField, string | null>;

const FIELD_META: Record<BlueprintField, { label: MessageKey; icon: LucideIcon }> = {
  coreProblem: { label: "intake:field.coreProblem", icon: Target },
  solution: { label: "intake:field.solution", icon: Sparkles },
  targetAudience: { label: "intake:field.targetAudience", icon: Users },
  businessModel: { label: "intake:field.businessModel", icon: Wallet },
  technicalConstraints: { label: "intake:field.technicalConstraints", icon: Cpu },
};

export function emptyBlueprintValues(): BlueprintValues {
  return { coreProblem: null, solution: null, targetAudience: null, businessModel: null, technicalConstraints: null };
}

export function BlueprintFields({ values }: { values: BlueprintValues }) {
  const { t } = useI18n();
  const done = BLUEPRINT_FIELDS.filter((field) => values[field]).length;

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-3">
        <p className="text-[12px] text-ink-3">{t("intake:progress", { done, total: BLUEPRINT_FIELDS.length })}</p>
        <span className="num text-[12px] text-ink-2">
          {done}/{BLUEPRINT_FIELDS.length}
        </span>
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-surface-3">
        <div className="h-full rounded-full bg-accent transition-all duration-500" style={{ width: `${(done / BLUEPRINT_FIELDS.length) * 100}%` }} />
      </div>
      <ul className="space-y-2">
        {BLUEPRINT_FIELDS.map((field) => {
          const meta = FIELD_META[field];
          const Icon = meta.icon;
          const value = values[field];
          return (
            <li key={field} className={cn("rounded-2xl border px-3.5 py-3 transition-colors", value ? "border-line-strong bg-surface-2" : "border-dashed border-line bg-surface-inset/40")}>
              <div className="flex items-center gap-2 text-[12px] text-ink-3">
                <Icon className="h-3.5 w-3.5" aria-hidden />
                <span>{t(meta.label)}</span>
                {value ? <Check className="ms-auto h-3.5 w-3.5 text-good-ink" aria-hidden /> : <span className="ms-auto text-[11px] text-ink-4">{t("intake:empty")}</span>}
              </div>
              {value && <p className="mt-1.5 text-[13.5px] leading-relaxed text-ink-1">{value}</p>}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export function ApprovedBlueprint({ values, approvedAt }: { values: BlueprintValues; approvedAt?: string | null }) {
  const { t, f } = useI18n();
  return (
    <section className="panel p-5 sm:p-6">
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Lock className="h-3.5 w-3.5 text-accent" aria-hidden />
        <span className="eyebrow">{t("intake:cardEyebrow")}</span>
        {approvedAt && <span className="text-[11.5px] text-ink-3">{f.dateTime(approvedAt)}</span>}
      </div>
      <BlueprintFields values={values} />
    </section>
  );
}
