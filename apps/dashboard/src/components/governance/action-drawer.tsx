"use client";

import { AlertTriangle, ArrowUpRight, Gauge, Loader2, MessageSquareQuote, ShieldX, ThumbsDown, ThumbsUp } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition, type ReactNode } from "react";
import { loadAction, setActionOutcome } from "@/app/(studio)/governance/actions";
import { useI18n } from "@/i18n/client";
import type { MessageKey } from "@/i18n/translator";
import { AgentTag, RelativeTime } from "../ui/domain";
import { Textarea, useToast } from "../ui/interactive";
import { Markdown } from "../ui/markdown";
import { Button, EmptyState, Skeleton, cn } from "../ui/primitives";
import { Drawer, JsonBlock } from "./drawer";
import { ActionStatusChip, DecisionChip, ExecModeBadge, RiskChip, trustReason } from "./ui";
import type { ActionDetail, ActionRow } from "./types";

export function formatMs(ms: number | null, locale: string) {
  if (ms === null) return "—";
  if (ms < 1000) return new Intl.NumberFormat(locale, { style: "unit", unit: "millisecond", unitDisplay: "narrow" }).format(ms);
  return new Intl.NumberFormat(locale, { style: "unit", unit: "second", unitDisplay: "narrow", maximumFractionDigits: 1 }).format(ms / 1000);
}

const EXECUTED = ["succeeded", "failed", "rolled_back"];

export function ActionDrawer({ row, onClose, ventureName }: { row: ActionRow | null; onClose: () => void; ventureName: string | null }) {
  const { t, f, locale } = useI18n();
  const router = useRouter();
  const toast = useToast();
  const [detail, setDetail] = useState<ActionDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [busy, start] = useTransition();
  const id = row?.id ?? null;

  useEffect(() => {
    if (!id) return;
    let alive = true;
    setDetail(null);
    setError(null);
    setNote("");
    loadAction(id).then((res) => {
      if (!alive) return;
      if (res.ok) setDetail(res.data);
      else setError(res.error);
    });
    return () => {
      alive = false;
    };
  }, [id]);

  const judge = (outcome: "good" | "bad") =>
    start(async () => {
      if (!id) return;
      const res = await setActionOutcome(id, outcome, note || null);
      if (res.ok) {
        toast({ title: t(outcome === "good" ? "governance:outcome.savedGood" : "governance:outcome.savedBad"), tone: outcome === "good" ? "good" : "warning" });
        setDetail((d) => (d ? { ...d, outcome, outcomeNote: note || null } : d));
        router.refresh();
      } else toast({ title: t("governance:error.save"), body: res.error, tone: "critical" });
    });

  const d = detail;
  const escalated = row && row.effectiveRisk !== row.risk;
  const canJudge = !!d && EXECUTED.includes(d.status);

  return (
    <Drawer
      open={!!row}
      onClose={onClose}
      title={row?.title ?? ""}
      header={
        row && (
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <ActionStatusChip status={row.status} />
              {row.decision && <DecisionChip decision={row.decision} status={row.status} />}
              {(EXECUTED.includes(row.status) || row.status === "executing") && <ExecModeBadge mode={row.executionMode} />}
            </div>
            <div className="mt-2.5 font-display text-[19px] font-medium leading-snug text-ink-1 rtl:text-right" dir="auto">
              {row.title}
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-ink-3">
              <span className="font-mono" dir="ltr">
                {row.toolId}
              </span>
              {row.agentRole && <AgentTag role={row.agentRole} />}
              <span>{f.dateTime(row.createdAt)}</span>
            </div>
          </div>
        )
      }
      footer={
        canJudge && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-[13px] font-medium text-ink-1">{t("governance:outcome.title")}</div>
              {d.outcome !== "unknown" && (
                <span className={cn("text-[12px]", d.outcome === "good" ? "text-good-ink" : "text-critical-ink")}>{t(`governance:outcome.current.${d.outcome}` as MessageKey)}</span>
              )}
            </div>
            <p className="text-[12px] leading-relaxed text-ink-3">{t("governance:outcome.hint")}</p>
            <Textarea value={note} onChange={(e) => setNote(e.target.value)} placeholder={t("governance:outcome.notePlaceholder")} className="min-h-14" maxLength={2000} dir="auto" />
            <div className="flex flex-wrap justify-end gap-2">
              <Button variant="danger" onClick={() => judge("bad")} disabled={busy} className="min-w-28">
                <ThumbsDown className="h-4 w-4" aria-hidden />
                {t("governance:outcome.bad")}
              </Button>
              <Button variant="good" onClick={() => judge("good")} disabled={busy} className="min-w-28">
                {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <ThumbsUp className="h-4 w-4" aria-hidden />}
                {t("governance:outcome.good")}
              </Button>
            </div>
          </div>
        )
      }
    >
      {error ? (
        <EmptyState icon={<AlertTriangle className="h-5 w-5" />} title={t("governance:drawer.loadError")} hint={error} />
      ) : !d || !row ? (
        <div className="space-y-4">
          <Skeleton className="h-20 w-full" />
          <Skeleton className="h-10 w-2/3" />
          <Skeleton className="h-48 w-full" />
        </div>
      ) : (
        <div className="space-y-6">
          {/* Key facts */}
          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Fact label={t("governance:drawer.risk")}>
              <RiskChip risk={d.effectiveRisk} escalatedFrom={d.risk} />
            </Fact>
            <Fact label={t("governance:drawer.venture")}>
              {d.productId ? (
                <Link href={`/ventures/${d.productId}`} className="text-[13px] text-ink-1 hover:text-accent">
                  {ventureName ?? "—"}
                </Link>
              ) : (
                <span className="text-[13px] text-ink-2">{t("governance:venture.studioWide")}</span>
              )}
            </Fact>
            <Fact label={t("governance:drawer.duration")}>
              <span className="tabular text-[13px] text-ink-1">{formatMs(d.durationMs, locale)}</span>
            </Fact>
            <Fact label={t("governance:drawer.finished")}>{d.finishedAt ? <RelativeTime date={d.finishedAt} className="text-[13px] text-ink-1" /> : <span className="text-[13px] text-ink-3">—</span>}</Fact>
          </dl>

          {(d.approvalId || d.runId) && (
            <div className="flex flex-wrap gap-2">
              {d.approvalId && (
                <Link href={`/approvals?id=${d.approvalId}${d.status === "awaiting_approval" ? "" : "&status=decided"}`} className="inline-flex min-h-10 items-center gap-1.5 rounded-full border border-line-strong px-3.5 text-[12.5px] text-ink-2 hover:text-ink-1">
                  {t("governance:drawer.openApproval")}
                  <ArrowUpRight className="h-3.5 w-3.5 rtl:-scale-x-100" aria-hidden />
                </Link>
              )}
              {d.runId && (
                <Link href={`/runs/${d.runId}`} className="inline-flex min-h-10 items-center gap-1.5 rounded-full border border-line-strong px-3.5 text-[12.5px] text-ink-2 hover:text-ink-1">
                  {t("governance:drawer.openRun")}
                  <ArrowUpRight className="h-3.5 w-3.5 rtl:-scale-x-100" aria-hidden />
                </Link>
              )}
            </div>
          )}

          {d.rationale && (
            <Section title={t("governance:drawer.rationale")} icon={<MessageSquareQuote className="h-3.5 w-3.5" />}>
              <p className="whitespace-pre-line text-[13.5px] leading-relaxed text-ink-1 rtl:text-right" dir="auto">
                {d.rationale}
              </p>
            </Section>
          )}

          <Section title={t("governance:drawer.decisionReason")}>
            <p className="text-[13.5px] leading-relaxed text-ink-1 rtl:text-right" dir="auto">
              {d.decisionReason ? trustReason(t, d.decisionReason) : "—"}
            </p>
            {d.outcomeNote && (
              <p className="mt-2 border-s-2 border-line-strong ps-3 text-[12.5px] text-ink-2 rtl:text-right" dir="auto">
                {t("governance:drawer.outcomeNote")}: {d.outcomeNote}
              </p>
            )}
          </Section>

          {d.guardViolations.length > 0 && (
            <Section title={t("governance:drawer.violations")} icon={<ShieldX className="h-3.5 w-3.5 text-critical-ink" />}>
              <ul className="space-y-1.5">
                {d.guardViolations.map((v, i) => (
                  <li key={i} className="rounded-lg border border-critical/30 bg-critical/[0.08] px-3 py-2 text-[12.5px] leading-relaxed text-ink-1 rtl:text-right" dir="auto">
                    {v}
                  </li>
                ))}
              </ul>
            </Section>
          )}

          {(d.riskFactors.length > 0 || escalated) && (
            <Section title={t("governance:drawer.riskFactors")} icon={<Gauge className="h-3.5 w-3.5 text-serious" />}>
              {escalated && (
                <p className="mb-2 text-[12.5px] text-ink-2">
                  {t("governance:drawer.escalated", { from: t(`governance:risk.${d.risk}` as MessageKey), to: t(`governance:risk.${d.effectiveRisk}` as MessageKey) })}
                </p>
              )}
              <ul className="space-y-1.5">
                {d.riskFactors.map((v, i) => (
                  <li key={i} className="flex gap-2 text-[12.5px] leading-relaxed text-ink-1 rtl:text-right" dir="auto">
                    <span className="mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full bg-serious" aria-hidden />
                    {v}
                  </li>
                ))}
              </ul>
            </Section>
          )}

          {d.preview && (
            <Section title={t("governance:drawer.preview")}>
              <div className="rounded-xl border border-line bg-surface-inset/60 px-4 py-3">
                <Markdown className="text-[13.5px]">{d.preview}</Markdown>
              </div>
            </Section>
          )}

          <Section title={t("governance:drawer.input")} hint={t("governance:drawer.inputHint")}>
            <JsonBlock value={d.input} />
          </Section>

          {(d.output || d.error) && (
            <Section title={t(d.error ? "governance:drawer.error" : "governance:drawer.output")}>
              {d.error && (
                <p className="mb-2 rounded-lg border border-critical/30 bg-critical/[0.08] px-3 py-2 font-mono text-[12px] text-critical-ink" dir="ltr">
                  {d.error}
                </p>
              )}
              {d.output && <JsonBlock value={d.output} />}
            </Section>
          )}

          {d.executionMode !== "live" && EXECUTED.includes(d.status) && <p className="text-[12px] leading-relaxed text-ink-3">{t("governance:drawer.simulatedNote")}</p>}
        </div>
      )}
    </Drawer>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0 rounded-xl border border-line bg-surface-inset/50 px-3 py-2.5">
      <dt className="mb-1 text-[11px] text-ink-3">{label}</dt>
      <dd className="min-w-0">{children}</dd>
    </div>
  );
}

function Section({ title, hint, icon, children }: { title: string; hint?: string; icon?: ReactNode; children: ReactNode }) {
  return (
    <section>
      <div className="eyebrow mb-2 flex items-center gap-1.5">
        {icon}
        {title}
      </div>
      {hint && <p className="-mt-1 mb-2 text-[11.5px] text-ink-4">{hint}</p>}
      {children}
    </section>
  );
}
