"use client";

import { AlertOctagon, AlertTriangle, ArrowUpRight, Bug, CheckCircle2, CircleDot, EyeOff, Info, LifeBuoy, Pencil, Plus, RotateCcw, Siren, Stethoscope, Wrench, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { healIncident, reportIncident, updateIncident } from "@/app/(studio)/governance/actions";
import { useI18n } from "@/i18n/client";
import type { MessageKey } from "@/i18n/translator";
import { RelativeTime } from "../ui/domain";
import { Dialog, Field, Input, Textarea, useToast } from "../ui/interactive";
import { Button, EmptyState, cn } from "../ui/primitives";
import { ChangeStatusChip } from "./changes-tab";
import { GenericChip, SelectBox } from "./ui";
import type { ChangeRow, IncidentRow, IncidentSeverity, IncidentStatus, VentureRef } from "./types";
import type { TrailFilters } from "./trail-view";

const FLOW: IncidentStatus[] = ["open", "triaging", "fixing", "fix_proposed", "resolved"];
const ALL_STATUSES: IncidentStatus[] = [...FLOW, "regressed", "ignored"];
const SEVERITIES: IncidentSeverity[] = ["low", "medium", "high", "critical"];

const SEVERITY_META: Record<IncidentSeverity, { icon: LucideIcon; color: string }> = {
  low: { icon: Info, color: "var(--ink-3)" },
  medium: { icon: AlertTriangle, color: "var(--warning)" },
  high: { icon: AlertOctagon, color: "var(--serious)" },
  critical: { icon: Siren, color: "var(--critical-ink)" },
};

const STATUS_META: Record<IncidentStatus, { icon: LucideIcon; color: string }> = {
  open: { icon: CircleDot, color: "var(--critical-ink)" },
  triaging: { icon: Stethoscope, color: "var(--warning)" },
  fixing: { icon: Wrench, color: "var(--accent)" },
  fix_proposed: { icon: Pencil, color: "var(--accent)" },
  resolved: { icon: CheckCircle2, color: "var(--good-ink)" },
  regressed: { icon: RotateCcw, color: "var(--critical-ink)" },
  ignored: { icon: EyeOff, color: "var(--ink-3)" },
};

function SeverityChip({ severity }: { severity: IncidentSeverity }) {
  const { t } = useI18n();
  const m = SEVERITY_META[severity];
  return <GenericChip icon={m.icon} color={m.color} label={t(`governance:incident.severity.${severity}` as MessageKey)} />;
}

function IncidentStatusChip({ status }: { status: IncidentStatus }) {
  const { t } = useI18n();
  const m = STATUS_META[status];
  return <GenericChip icon={m.icon} color={m.color} label={t(`governance:incident.status.${status}` as MessageKey)} />;
}

export function IncidentsTab({
  incidents,
  changes,
  names,
  ventures,
  filters,
  update,
}: {
  incidents: IncidentRow[];
  changes: ChangeRow[];
  names: Map<string, string>;
  ventures: VentureRef[];
  filters: TrailFilters;
  update: (p: Record<string, string | null>) => void;
}) {
  const { t, f } = useI18n();
  const [reporting, setReporting] = useState(false);
  const [editing, setEditing] = useState<IncidentRow | null>(null);
  const counts = Object.fromEntries(ALL_STATUSES.map((s) => [s, incidents.filter((i) => i.status === s).length])) as Record<IncidentStatus, number>;

  return (
    <div className="space-y-5">
      {/* Status pipeline — click a stage to filter */}
      <section className="panel p-4 sm:p-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <div className="eyebrow mb-1">{t("governance:incident.eyebrow")}</div>
            <p className="max-w-2xl text-[13px] leading-relaxed text-ink-2">{t("governance:incident.subtitle")}</p>
          </div>
          <Button variant="primary" size="sm" onClick={() => setReporting(true)} className="h-10 shrink-0 self-start" disabled={ventures.length === 0}>
            <Plus className="h-4 w-4" aria-hidden />
            {t("governance:incident.report")}
          </Button>
        </div>
        <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">
          {ALL_STATUSES.map((s, i) => {
            const m = STATUS_META[s];
            const Icon = m.icon;
            const on = filters.istatus === s;
            return (
              <button
                key={s}
                type="button"
                aria-pressed={on}
                onClick={() => update({ istatus: on ? null : s })}
                className={cn(
                  "relative flex min-h-[64px] flex-col items-start justify-between rounded-xl border px-3 py-2.5 text-start transition-colors",
                  on ? "border-accent-line bg-accent-soft" : "border-line bg-surface-inset/50 hover:border-line-strong",
                  i >= FLOW.length && "border-dashed",
                )}
              >
                <span className="flex items-center gap-1.5 text-[11.5px] text-ink-2">
                  <Icon className="h-3.5 w-3.5" style={{ color: m.color }} aria-hidden />
                  {t(`governance:incident.status.${s}` as MessageKey)}
                </span>
                <span className="num text-[20px] font-semibold leading-none text-ink-1">{f.number(counts[s])}</span>
              </button>
            );
          })}
        </div>
        <p className="mt-3 flex items-start gap-2 text-[12px] leading-relaxed text-ink-3">
          <Wrench className="mt-0.5 h-3.5 w-3.5 shrink-0 text-accent" aria-hidden />
          {t("governance:incident.phase7")}
        </p>
      </section>

      {incidents.length === 0 ? (
        <EmptyState
          className="py-14"
          icon={<Bug className="h-5 w-5" />}
          title={filters.istatus ? t("governance:incident.noMatch") : t("governance:incident.empty")}
          hint={filters.istatus ? undefined : t("governance:incident.emptyHint")}
        />
      ) : (
        <ul className="grid gap-3 xl:grid-cols-2">
          {incidents.map((i) => (
            <IncidentCard key={i.id} i={i} venture={names.get(i.productId) ?? null} fix={i.fixChangeId ? changes.find((c) => c.id === i.fixChangeId) ?? null : null} onEdit={() => setEditing(i)} />
          ))}
        </ul>
      )}

      {reporting && <ReportDialog onClose={() => setReporting(false)} ventures={ventures} defaultVenture={filters.venture} />}
      {editing && <EditDialog key={editing.id} incident={editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

function IncidentCard({ i, venture, fix, onEdit }: { i: IncidentRow; venture: string | null; fix: ChangeRow | null; onEdit: () => void }) {
  const { t, f } = useI18n();
  const step = FLOW.indexOf(i.status);
  const offFlow = step === -1;
  return (
    <li className="panel flex flex-col p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <SeverityChip severity={i.severity} />
            <IncidentStatusChip status={i.status} />
          </div>
          <div className="mt-2 text-[14.5px] font-medium leading-snug text-ink-1 rtl:text-right" dir="auto">
            {i.title}
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11.5px] text-ink-3">
            {venture && <span>{venture}</span>}
            <span>{t(`governance:incident.source.${i.source}` as MessageKey)}</span>
            <span className="tabular">{t("governance:incident.occurrences", { count: i.occurrences })}</span>
          </div>
        </div>
        <div className="flex items-center gap-1">
          {HEALABLE.includes(i.status) && <HealButton incidentId={i.id} />}
          <Button variant="ghost" size="sm" onClick={onEdit} className="h-10">
            <Pencil className="h-3.5 w-3.5" aria-hidden />
            {t("governance:incident.edit")}
          </Button>
        </div>
      </div>
      <HealStatus i={i} />

      {/* Pipeline stepper */}
      <div className="mt-4" aria-label={t("governance:incident.pipeline")}>
        <div className="flex gap-1">
          {FLOW.map((s, idx) => (
            <span
              key={s}
              className="h-1.5 flex-1 rounded-full"
              style={{
                background: offFlow ? (i.status === "regressed" ? "color-mix(in oklab, var(--critical) 45%, transparent)" : "var(--surface-3)") : idx <= step ? (i.status === "resolved" ? "var(--good-ink)" : "var(--accent)") : "var(--surface-3)",
              }}
            />
          ))}
        </div>
        <div className="mt-1.5 hidden justify-between text-[10.5px] text-ink-4 sm:flex">
          {FLOW.map((s, idx) => (
            <span key={s} className={cn(idx === step && "font-medium text-ink-1")}>
              {t(`governance:incident.status.${s}` as MessageKey)}
            </span>
          ))}
        </div>
      </div>

      <dl className="mt-4 grid grid-cols-2 gap-3 text-[12px]">
        <div>
          <dt className="text-ink-4">{t("governance:incident.firstSeen")}</dt>
          <dd className="mt-0.5 text-ink-1" title={f.dateTime(i.firstSeenAt)}>
            <RelativeTime date={i.firstSeenAt} className="text-ink-1" />
          </dd>
        </div>
        <div>
          <dt className="text-ink-4">{t("governance:incident.lastSeen")}</dt>
          <dd className="mt-0.5 text-ink-1">
            <RelativeTime date={i.lastSeenAt} className="text-ink-1" />
          </dd>
        </div>
      </dl>

      {i.culprit && (
        <div className="mt-3 truncate rounded-lg border border-line bg-surface-inset/60 px-2.5 py-1.5 font-mono text-[11.5px] text-ink-2" dir="ltr">
          {i.culprit}
        </div>
      )}

      <div className="mt-3 space-y-2.5">
        <TextBlock label={t("governance:incident.rootCause")} value={i.rootCause} empty={t("governance:incident.rootCauseEmpty")} />
        <TextBlock label={t("governance:incident.fixSummary")} value={i.fixSummary} empty={t("governance:incident.fixEmpty")} />
      </div>

      {(fix || i.externalUrl) && (
        <div className="mt-3 flex flex-wrap items-center gap-2 text-[12px]">
          {fix && (
            <span className="inline-flex max-w-full items-center gap-2 rounded-full border border-line-strong px-2.5 py-1">
              <span className="text-ink-3">{t("governance:incident.fixChange")}</span>
              <span className="truncate text-ink-1 rtl:text-right" dir="auto">
                {fix.title}
              </span>
              <ChangeStatusChip status={fix.status} />
            </span>
          )}
          {i.externalUrl && (
            <a href={i.externalUrl} target="_blank" rel="noreferrer" className="inline-flex min-h-9 items-center gap-1 rounded-full px-2 text-ink-2 hover:text-ink-1">
              {t("governance:incident.external")}
              <ArrowUpRight className="h-3.5 w-3.5 rtl:-scale-x-100" aria-hidden />
            </a>
          )}
        </div>
      )}
    </li>
  );
}

/** Incidents the Incident Responder can take on (a fix waiting for merge, resolved or ignored ones are not). */
const HEALABLE: IncidentStatus[] = ["open", "regressed", "triaging"];

type HealAttempt = { runId: string; at: string; outcome: string; fixSummary: string | null };

function HealButton({ incidentId }: { incidentId: string }) {
  const { t } = useI18n();
  const router = useRouter();
  const toast = useToast();
  const [busy, start] = useTransition();
  const heal = () =>
    start(async () => {
      const res = await healIncident(incidentId);
      if (!res.ok) return toast({ title: t("governance:heal.error"), body: res.error, tone: "critical" });
      const state = res.data.state;
      toast({
        title: t(`governance:heal.result.${state === "started" || state === "asked" || state === "circuit_open" ? state : "skipped"}` as MessageKey),
        body: state === "skipped" ? res.data.reason : undefined,
        tone: state === "started" ? "good" : "warning",
      });
      router.refresh();
    });
  return (
    <Button variant="secondary" size="sm" onClick={heal} disabled={busy} aria-busy={busy} className="h-10">
      <LifeBuoy className={cn("h-3.5 w-3.5", busy && "animate-spin")} aria-hidden />
      {t("governance:heal.now")}
    </Button>
  );
}

/** What auto-healing has done for this incident: attempts, the heal run, and the circuit breaker. */
function HealStatus({ i }: { i: IncidentRow }) {
  const { t } = useI18n();
  const attempts = ((i.metadata as { healAttempts?: HealAttempt[] }).healAttempts ?? []).slice(-3);
  if (!attempts.length && !i.runId) return null;
  return (
    <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-line bg-surface-2/40 px-2.5 py-1.5 text-[12px]">
      <span className="inline-flex items-center gap-1.5 text-ink-2">
        <LifeBuoy className="h-3.5 w-3.5" style={{ color: "var(--agent-sre)" }} aria-hidden />
        {t("governance:heal.attempts", { count: attempts.length })}
      </span>
      {attempts.map((a) => (
        <Link key={a.runId} href={`/runs/${a.runId}`} className="text-accent hover:underline">
          {t(`governance:heal.outcome.${["in_progress", "merged", "cancelled", "failed"].includes(a.outcome) ? a.outcome : "other"}` as MessageKey)}
        </Link>
      ))}
    </div>
  );
}

function TextBlock({ label, value, empty }: { label: string; value: string | null; empty: string }) {
  return (
    <div>
      <div className="text-[11px] text-ink-4">{label}</div>
      {value ? (
        <p className="mt-0.5 line-clamp-4 whitespace-pre-line text-[12.5px] leading-relaxed text-ink-1 rtl:text-right" dir="auto">
          {value}
        </p>
      ) : (
        <p className="mt-0.5 text-[12.5px] text-ink-4">{empty}</p>
      )}
    </div>
  );
}

function ReportDialog({ onClose, ventures, defaultVenture }: { onClose: () => void; ventures: VentureRef[]; defaultVenture: string }) {
  const { t } = useI18n();
  const router = useRouter();
  const toast = useToast();
  const [busy, start] = useTransition();
  const [productId, setProductId] = useState(defaultVenture || ventures[0]?.id || "");
  const [title, setTitle] = useState("");
  const [severity, setSeverity] = useState<IncidentSeverity>("medium");
  const [evidence, setEvidence] = useState("");
  const valid = productId && title.trim().length >= 5;

  const submit = () =>
    start(async () => {
      const res = await reportIncident({ productId, title: title.trim(), severity, evidence: evidence || null });
      if (res.ok) {
        toast({ title: t("governance:incident.reported"), tone: "good" });
        onClose();
        router.refresh();
      } else toast({ title: t("governance:error.save"), body: res.error, tone: "critical" });
    });

  return (
    <Dialog
      open
      onClose={() => !busy && onClose()}
      title={t("governance:incident.reportTitle")}
      description={t("governance:incident.reportBody")}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            {t("action.cancel")}
          </Button>
          <Button variant="primary" onClick={submit} disabled={busy || !valid}>
            {t("governance:incident.reportSubmit")}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t("governance:drawer.venture")}>
            <SelectBox value={productId} onChange={(e) => setProductId(e.target.value)}>
              {ventures.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name}
                </option>
              ))}
            </SelectBox>
          </Field>
          <Field label={t("governance:incident.severityLabel")}>
            <SelectBox value={severity} onChange={(e) => setSeverity(e.target.value as IncidentSeverity)}>
              {SEVERITIES.map((s) => (
                <option key={s} value={s}>
                  {t(`governance:incident.severity.${s}` as MessageKey)}
                </option>
              ))}
            </SelectBox>
          </Field>
        </div>
        <Field label={t("governance:incident.titleLabel")} hint={t("governance:incident.titleHint")}>
          <Input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={300} dir="auto" />
        </Field>
        <Field label={t("governance:incident.evidence")} hint={t("governance:incident.evidenceHint")}>
          <Textarea value={evidence} onChange={(e) => setEvidence(e.target.value)} maxLength={20000} className="min-h-28 font-mono text-[12.5px] rtl:text-right" dir="auto" />
        </Field>
      </div>
    </Dialog>
  );
}

function EditDialog({ incident, onClose }: { incident: IncidentRow; onClose: () => void }) {
  const { t } = useI18n();
  const router = useRouter();
  const toast = useToast();
  const [busy, start] = useTransition();
  const [status, setStatus] = useState<IncidentStatus>(incident.status);
  const [rootCause, setRootCause] = useState(incident.rootCause ?? "");
  const [fixSummary, setFixSummary] = useState(incident.fixSummary ?? "");

  const save = () =>
    start(async () => {
      const patch: { status?: IncidentStatus; rootCause?: string; fixSummary?: string } = {};
      if (status !== incident.status) patch.status = status;
      if (rootCause !== (incident.rootCause ?? "")) patch.rootCause = rootCause;
      if (fixSummary !== (incident.fixSummary ?? "")) patch.fixSummary = fixSummary;
      if (Object.keys(patch).length === 0) return onClose();
      const res = await updateIncident(incident.id, patch);
      if (res.ok) {
        toast({ title: t("governance:incident.updated"), tone: "good" });
        onClose();
        router.refresh();
      } else toast({ title: t("governance:error.save"), body: res.error, tone: "critical" });
    });

  return (
    <Dialog
      open
      onClose={() => !busy && onClose()}
      size="lg"
      title={t("governance:incident.editTitle")}
      description={incident.title}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            {t("action.cancel")}
          </Button>
          <Button variant="primary" onClick={save} disabled={busy}>
            {t("action.save")}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label={t("governance:incident.statusLabel")}>
          <SelectBox value={status} onChange={(e) => setStatus(e.target.value as IncidentStatus)}>
            {ALL_STATUSES.map((s) => (
              <option key={s} value={s}>
                {t(`governance:incident.status.${s}` as MessageKey)}
              </option>
            ))}
          </SelectBox>
        </Field>
        <Field label={t("governance:incident.rootCause")}>
          <Textarea value={rootCause} onChange={(e) => setRootCause(e.target.value)} maxLength={5000} dir="auto" />
        </Field>
        <Field label={t("governance:incident.fixSummary")}>
          <Textarea value={fixSummary} onChange={(e) => setFixSummary(e.target.value)} maxLength={5000} dir="auto" />
        </Field>
        {incident.evidence && (
          <div>
            <div className="mb-1.5 text-[12.5px] font-medium text-ink-2">{t("governance:incident.evidence")}</div>
            <pre className="max-h-56 overflow-auto whitespace-pre-wrap rounded-xl border border-line bg-surface-inset px-3.5 py-3 font-mono text-[12px] leading-relaxed text-ink-2" dir="ltr">
              {incident.evidence}
            </pre>
          </div>
        )}
      </div>
    </Dialog>
  );
}
