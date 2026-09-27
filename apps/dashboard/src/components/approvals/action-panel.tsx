"use client";

import { ArrowUpRight, Gauge, ShieldCheck } from "lucide-react";
import Link from "next/link";
import { useI18n } from "@/i18n/client";
import type { Approval } from "@/lib/types";
import { ExecModeBadge, RiskChip, trustReason } from "../governance/ui";
import type { ToolRisk } from "../governance/types";

interface ActionPayload {
  invocationId?: string;
  toolId: string;
  integration: string;
  risk: ToolRisk;
  riskFactors?: string[];
  policyReason?: string;
  executionMode?: string;
}

/** Risk & policy context for an approval of type "action": what the guardrails concluded and why the CEO is asked. */
export function ActionRiskPanel({ approval }: { approval: Approval }) {
  const { t } = useI18n();
  const action = (approval.payload as { action?: ActionPayload } | undefined)?.action;
  if (!action) return null;
  const factors = action.riskFactors ?? [];
  const simulated = action.executionMode !== "live";

  return (
    <section className="panel relative overflow-hidden p-5 sm:p-6">
      <div className="pointer-events-none absolute inset-0" style={{ background: "radial-gradient(70% 120% at 100% 0%, color-mix(in oklab, var(--warning) 10%, transparent), transparent 70%)" }} aria-hidden />
      <div className="relative">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="eyebrow flex items-center gap-1.5">
            <ShieldCheck className="h-3.5 w-3.5 text-accent" aria-hidden />
            {t("governance:approval.eyebrow")}
          </div>
          <Link href="/governance" className="inline-flex min-h-9 items-center gap-1 rounded-full px-2 text-[12px] text-ink-3 hover:text-ink-1">
            {t("governance:approval.policies")}
            <ArrowUpRight className="h-3.5 w-3.5 rtl:-scale-x-100" aria-hidden />
          </Link>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <RiskChip risk={action.risk} />
          {simulated ? <ExecModeBadge mode="mock" /> : <ExecModeBadge mode="live" />}
          <span className="rounded-md border border-line-strong bg-surface-inset px-1.5 py-0.5 font-mono text-[11px] text-ink-2" dir="ltr">
            {action.toolId}
          </span>
        </div>

        {action.policyReason && (
          <div className="mt-4">
            <div className="text-[12px] text-ink-3">{t("governance:approval.why")}</div>
            <p className="mt-1 text-[14px] leading-relaxed text-ink-1 rtl:text-right" dir="auto">
              {trustReason(t, action.policyReason)}
            </p>
          </div>
        )}

        {factors.length > 0 && (
          <div className="mt-4">
            <div className="flex items-center gap-1.5 text-[12px] text-ink-3">
              <Gauge className="h-3.5 w-3.5 text-serious" aria-hidden />
              {t("governance:approval.factors")}
            </div>
            <ul className="mt-1.5 space-y-1">
              {factors.map((f, i) => (
                <li key={i} className="flex gap-2 text-[13px] leading-relaxed text-ink-1 rtl:text-right" dir="auto">
                  <span className="mt-[8px] h-1.5 w-1.5 shrink-0 rounded-full bg-serious" aria-hidden />
                  {f}
                </li>
              ))}
            </ul>
          </div>
        )}

        <p className="mt-4 text-[12.5px] leading-relaxed text-ink-3">{t(simulated ? "governance:approval.simulatedHint" : "governance:approval.liveHint")}</p>
      </div>
    </section>
  );
}
