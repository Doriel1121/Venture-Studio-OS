"use client";

import { AlertTriangle, Bug, ChevronDown, Clock, Lightbulb, Loader2, MonitorPlay, Palette, Play, Plus, ScrollText, Search, Settings2, Square, SquareArrowOutUpRight } from "lucide-react";
import { useCallback, useEffect, useMemo, useState, useTransition } from "react";
import { detectPreview, extendPreview, getPreviewLogs, getPreviewSources, getPreviewState, savePreviewProfile, sendPreviewFeedback, startPreview, stopPreview } from "@/app/actions";
import { useI18n } from "@/i18n/client";
import type { MessageKey } from "@/i18n/translator";
import type { PreviewCandidate, PreviewPhase, PreviewProfile, PreviewRow, PreviewSource, PreviewSources, PreviewState } from "@/lib/types";
import { SelectBox } from "../governance/ui";
import { RelativeTime } from "../ui/domain";
import { Field, Input, Textarea, useToast } from "../ui/interactive";
import { Button, EmptyState, Skeleton, cn } from "../ui/primitives";
import { RepositoryCard } from "./repository-card";
import { VercelCard } from "./design-cloud-cards";

const STATUS_TONE: Record<PreviewRow["status"], string> = {
  starting: "border-accent-line bg-accent-soft text-ink-1",
  ready: "border-good/30 bg-good/10 text-good-ink",
  failed: "border-critical/35 bg-critical/10 text-critical-ink",
  stopped: "border-line-strong bg-white/[0.03] text-ink-3",
  expired: "border-line-strong bg-white/[0.03] text-ink-3",
};

function phasesFor(p: PreviewProfile): PreviewPhase[] {
  return ["clone", ...(p.database === "postgres" ? (["database"] as const) : []), "install", ...(p.setupCommands.length || p.seedCommand ? (["setup"] as const) : []), "start", "health", "ready"];
}

/** Local playground: try the venture's app from a branch, a pull request or a change set before it ships. */
export function PreviewTab({ productId, productName, hasRepo }: { productId: string; productName: string; hasRepo: boolean }) {
  const { t } = useI18n();
  const [state, setState] = useState<PreviewState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);

  const load = useCallback(async () => {
    const res = await getPreviewState(productId);
    if (res.ok) {
      setState(res.data);
      setError(null);
    } else setError(res.error);
  }, [productId]);

  useEffect(() => {
    if (!hasRepo) return;
    void load();
  }, [hasRepo, load]);
  const building = state?.previews.some((p) => p.status === "starting") ?? false;
  useEffect(() => {
    if (!hasRepo) return;
    const id = setInterval(() => void load(), building ? 3_000 : 15_000);
    return () => clearInterval(id);
  }, [hasRepo, building, load]);

  if (!hasRepo) {
    return (
      <div className="space-y-4">
        <div className="flex items-start gap-3 rounded-2xl border border-accent/30 bg-accent/[0.06] p-4 text-[13px] text-ink-2">
          <MonitorPlay className="mt-0.5 h-4 w-4 shrink-0 text-accent" />
          <p>{t("ventures:preview.needsRepo")}</p>
        </div>
        <RepositoryCard productId={productId} productName={productName} />
      </div>
    );
  }
  if (error) return <div className="panel p-4 text-[13px] text-critical-ink">{error}</div>;
  if (!state) return <div className="panel space-y-2 p-5"><Skeleton className="h-4 w-1/3" /><Skeleton className="h-24 w-full" /></div>;

  const active = state.previews.filter((p) => p.status === "starting" || p.status === "ready");
  const history = state.previews.filter((p) => p.status !== "starting" && p.status !== "ready").slice(0, 6);

  return (
    <div className="space-y-5">
      <RepositoryCard productId={productId} productName={productName} compact />
      <VercelCard productId={productId} />
      {!state.dockerAvailable && (
        <div className="flex items-start gap-2 rounded-xl border border-warning/35 bg-warning/[0.07] p-3 text-[13px] text-ink-1">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" />
          {t("ventures:preview.dockerDown")}
        </div>
      )}
      {state.killSwitch && (
        <div className="flex items-start gap-2 rounded-xl border border-critical/35 bg-critical/10 p-3 text-[13px] text-critical-ink">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          {t("ventures:preview.killSwitch")}
        </div>
      )}

      {!state.profile || editing ? (
        <ProfileSetup productId={productId} current={state.profile} onSaved={() => { setEditing(false); void load(); }} onCancel={state.profile ? () => setEditing(false) : undefined} />
      ) : (
        <>
          <ProfileSummary profile={state.profile} onEdit={() => setEditing(true)} />
          <StartPreview productId={productId} disabled={!state.dockerAvailable || state.killSwitch} onStarted={load} />
        </>
      )}

      {active.length > 0 && (
        <section className="space-y-3">
          <h3 className="eyebrow">{t("ventures:preview.running")}</h3>
          {active.map((p) => <PreviewCard key={p.id} preview={p} onChange={load} />)}
        </section>
      )}
      {history.length > 0 && (
        <section className="space-y-3">
          <h3 className="eyebrow">{t("ventures:preview.history")}</h3>
          {history.map((p) => <PreviewCard key={p.id} preview={p} onChange={load} />)}
        </section>
      )}
      {state.profile && state.previews.length === 0 && <EmptyState className="py-10" icon={<MonitorPlay className="h-5 w-5" />} title={t("ventures:preview.emptyTitle")} hint={t("ventures:preview.emptyHint")} />}
    </div>
  );
}

// ─── Profile ─────────────────────────────────────────────────────────────────

function ProfileSummary({ profile, onEdit }: { profile: PreviewProfile; onEdit: () => void }) {
  const { t } = useI18n();
  return (
    <section className="panel flex flex-wrap items-start justify-between gap-3 p-4 sm:p-5">
      <div className="min-w-0">
        <p className="flex items-center gap-2 text-[11px] font-medium uppercase tracking-wide text-ink-3">
          <Settings2 className="h-3.5 w-3.5" />
          {t("ventures:preview.profileEyebrow")}
        </p>
        <p className="mt-1 text-[13.5px] text-ink-1">
          {profile.detected?.framework ?? t("ventures:preview.custom")} · <span className="font-mono text-[12.5px]" dir="ltr">{profile.workingDirectory}</span>
        </p>
        <p className="mt-1 font-mono text-[12px] text-ink-3" dir="ltr">{profile.startCommand} · :{profile.port}{profile.database === "postgres" ? " · postgres" : ""}</p>
      </div>
      <Button variant="ghost" size="sm" onClick={onEdit}>
        <Settings2 className="h-3.5 w-3.5" />
        {t("ventures:preview.editProfile")}
      </Button>
    </section>
  );
}

const envToText = (env: Record<string, string>) => Object.entries(env).map(([k, v]) => `${k}=${v}`).join("\n");
const textToEnv = (text: string) => Object.fromEntries(text.split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#") && l.includes("=")).map((l) => [l.slice(0, l.indexOf("=")).trim(), l.slice(l.indexOf("=") + 1).trim()]));

function ProfileSetup({ productId, current, onSaved, onCancel }: { productId: string; current: PreviewProfile | null; onSaved: () => void; onCancel?: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [busy, start] = useTransition();
  const [candidates, setCandidates] = useState<PreviewCandidate[] | null>(null);
  const [draft, setDraft] = useState<PreviewProfile | null>(current);
  const [envText, setEnvText] = useState(current ? envToText(current.env) : "");
  const [setupText, setSetupText] = useState(current ? current.setupCommands.join("\n") : "");

  const pick = (p: PreviewProfile) => {
    setDraft(p);
    setEnvText(envToText(p.env));
    setSetupText(p.setupCommands.join("\n"));
  };
  const detect = () =>
    start(async () => {
      const res = await detectPreview(productId);
      if (!res.ok) return toast({ title: t("ventures:preview.detectError"), body: res.error, tone: "critical" });
      setCandidates(res.data.candidates);
      if (res.data.candidates[0] && !draft) pick(res.data.candidates[0].profile);
      if (!res.data.candidates.length) toast({ title: t("ventures:preview.detectNone"), tone: "warning" });
    });
  const save = () =>
    start(async () => {
      if (!draft) return;
      const res = await savePreviewProfile(productId, { ...draft, env: textToEnv(envText), setupCommands: setupText.split("\n").map((s) => s.trim()).filter(Boolean) });
      if (res.ok) {
        toast({ title: t("ventures:preview.profileSaved"), tone: "good" });
        onSaved();
      } else toast({ title: t("ventures:preview.profileError"), body: res.error, tone: "critical" });
    });
  const set = <K extends keyof PreviewProfile>(k: K, v: PreviewProfile[K]) => setDraft((d) => (d ? { ...d, [k]: v } : d));

  return (
    <section className="panel p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="flex items-center gap-2 text-[11px] font-medium uppercase tracking-wide text-ink-3">
            <Settings2 className="h-3.5 w-3.5" />
            {t("ventures:preview.profileEyebrow")}
          </p>
          <h3 className="mt-1 font-display text-[16.5px] font-medium tracking-tight text-ink-1">{t("ventures:preview.setupTitle")}</h3>
          <p className="mt-1 text-[13px] text-ink-2">{t("ventures:preview.setupLead")}</p>
        </div>
        <Button variant={draft ? "secondary" : "primary"} size="sm" disabled={busy} onClick={detect} aria-busy={busy}>
          {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Search className="h-3.5 w-3.5" />}
          {t("ventures:preview.detect")}
        </Button>
      </div>

      {candidates && candidates.length > 1 && (
        <div role="radiogroup" aria-label={t("ventures:preview.whichApp")} className="mt-4">
          <p className="mb-2 text-[12.5px] font-medium text-ink-2">{t("ventures:preview.whichApp")}</p>
          <div className="grid gap-2 sm:grid-cols-2">
            {candidates.map((c) => {
              const on = draft?.workingDirectory === c.workingDirectory;
              return (
                <button key={c.workingDirectory} type="button" role="radio" aria-checked={on} onClick={() => pick(c.profile)} className={cn("rounded-xl border px-3 py-2.5 text-start", on ? "border-accent-line bg-accent-soft" : "border-line bg-surface-2/40 hover:border-line-strong")}>
                  <span className="block text-[13px] font-medium text-ink-1">{c.framework} · <span className="font-mono text-[12px]" dir="ltr">{c.workingDirectory}</span></span>
                  <span className="mt-0.5 block text-[11.5px] text-ink-3">{c.name}{c.profile.database === "postgres" ? " · Postgres" : ""}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {draft && (
        <div className="mt-4 space-y-3">
          {draft.detected?.notes.length ? (
            <ul className="space-y-1 rounded-lg border border-line bg-surface-2/40 p-3 text-[12px] text-ink-2">
              {draft.detected.notes.map((n) => <li key={n}>• {n}</li>)}
            </ul>
          ) : null}
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={t("ventures:preview.f.workingDirectory")}><Input value={draft.workingDirectory} onChange={(e) => set("workingDirectory", e.target.value)} dir="ltr" className="font-mono text-[12.5px]" /></Field>
            <Field label={t("ventures:preview.f.installDirectory")}><Input value={draft.installDirectory} onChange={(e) => set("installDirectory", e.target.value)} dir="ltr" className="font-mono text-[12.5px]" /></Field>
            <Field label={t("ventures:preview.f.installCommand")} hint={t("ventures:preview.f.installHint")}><Input value={draft.installCommand ?? ""} onChange={(e) => set("installCommand", e.target.value || null)} placeholder="auto" dir="ltr" className="font-mono text-[12.5px]" /></Field>
            <Field label={t("ventures:preview.f.startCommand")} hint={t("ventures:preview.f.startHint")}><Input value={draft.startCommand} onChange={(e) => set("startCommand", e.target.value)} dir="ltr" className="font-mono text-[12.5px]" /></Field>
            <Field label={t("ventures:preview.f.port")}><Input type="number" min={1} max={65535} value={draft.port} onChange={(e) => set("port", Math.max(1, Math.min(65535, Number(e.target.value) || 3000)))} /></Field>
            <Field label={t("ventures:preview.f.database")}>
              <SelectBox value={draft.database} onChange={(e) => set("database", e.target.value as PreviewProfile["database"])}>
                <option value="none">{t("ventures:preview.f.dbNone")}</option>
                <option value="postgres">{t("ventures:preview.f.dbPostgres")}</option>
              </SelectBox>
            </Field>
          </div>
          <Field label={t("ventures:preview.f.setupCommands")} hint={t("ventures:preview.f.setupHint")}>
            <Textarea rows={2} value={setupText} onChange={(e) => setSetupText(e.target.value)} dir="ltr" className="font-mono text-[12.5px]" />
          </Field>
          <Field label={t("ventures:preview.f.seedCommand")}><Input value={draft.seedCommand ?? ""} onChange={(e) => set("seedCommand", e.target.value || null)} dir="ltr" className="font-mono text-[12.5px]" /></Field>
          <Field label={t("ventures:preview.f.env")} hint={t("ventures:preview.f.envHint")}>
            <Textarea rows={Math.min(10, Math.max(3, envText.split("\n").length + 1))} value={envText} onChange={(e) => setEnvText(e.target.value)} dir="ltr" className="font-mono text-[12.5px]" placeholder="API_URL=http://localhost:4000" />
          </Field>
          <div className="flex flex-wrap items-center justify-end gap-2">
            {onCancel && <Button variant="ghost" size="sm" onClick={onCancel} disabled={busy}>{t("action.cancel")}</Button>}
            <Button variant="primary" size="sm" onClick={save} disabled={busy} aria-busy={busy}>{t("ventures:preview.saveProfile")}</Button>
          </div>
        </div>
      )}
    </section>
  );
}

// ─── Start ───────────────────────────────────────────────────────────────────

function StartPreview({ productId, disabled, onStarted }: { productId: string; disabled: boolean; onStarted: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [busy, start] = useTransition();
  const [sources, setSources] = useState<PreviewSources | null>(null);
  const [kind, setKind] = useState<PreviewSource["kind"]>("branch");
  const [ref, setRef] = useState("");
  const [ack, setAck] = useState(false);

  useEffect(() => {
    void getPreviewSources(productId).then((res) => {
      if (res.ok) {
        setSources(res.data);
        setRef((r) => r || res.data.defaultBranch || "main");
      }
    });
  }, [productId]);

  const options = useMemo(() => {
    if (!sources) return [];
    if (kind === "branch") return sources.branches.map((b) => ({ value: b, label: b === sources.defaultBranch ? `${b} (${t("ventures:preview.default")})` : b }));
    if (kind === "pull_request") return sources.pulls.map((p) => ({ value: String(p.number), label: `#${p.number} ${p.title}${p.draft ? ` (${t("ventures:preview.draft")})` : ""}` }));
    return sources.changeSets.map((c) => ({ value: c.ref, label: `${c.approved ? "" : "⚠ "}${c.title}` }));
  }, [sources, kind, t]);
  const selected = kind === "change_set" ? sources?.changeSets.find((c) => c.ref === ref) : null;
  const needsAck = !!selected && !selected.approved;

  const changeKind = (k: PreviewSource["kind"]) => {
    setKind(k);
    setAck(false);
    const first = k === "branch" ? (sources?.defaultBranch ?? sources?.branches[0] ?? "") : k === "pull_request" ? String(sources?.pulls[0]?.number ?? "") : (sources?.changeSets[0]?.ref ?? "");
    setRef(first);
  };
  const go = () =>
    start(async () => {
      const res = await startPreview(productId, { kind, ref }, ack);
      if (res.ok) {
        toast({ title: t("ventures:preview.started"), body: t("ventures:preview.startedHint"), tone: "good" });
        onStarted();
      } else toast({ title: t("ventures:preview.startError"), body: res.error, tone: "critical" });
    });

  return (
    <section className="panel p-4 sm:p-5">
      <p className="flex items-center gap-2 text-[11px] font-medium uppercase tracking-wide text-ink-3">
        <Play className="h-3.5 w-3.5" />
        {t("ventures:preview.startEyebrow")}
      </p>
      <div className="mt-3 grid gap-3 sm:grid-cols-[auto_minmax(0,1fr)_auto] sm:items-end">
        <Field label={t("ventures:preview.source")}>
          <SelectBox value={kind} onChange={(e) => changeKind(e.target.value as PreviewSource["kind"])}>
            <option value="branch">{t("ventures:preview.kind.branch")}</option>
            <option value="pull_request">{t("ventures:preview.kind.pull_request")} ({sources?.pulls.length ?? 0})</option>
            <option value="change_set">{t("ventures:preview.kind.change_set")} ({sources?.changeSets.length ?? 0})</option>
          </SelectBox>
        </Field>
        <Field label={t(`ventures:preview.pick.${kind}` as MessageKey)}>
          {options.length ? (
            <SelectBox value={ref} onChange={(e) => { setRef(e.target.value); setAck(false); }}>
              {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </SelectBox>
          ) : (
            <div className="flex h-10 items-center text-[12.5px] text-ink-3">{sources ? t(`ventures:preview.none.${kind}` as MessageKey) : t("state.loading")}</div>
          )}
        </Field>
        <Button variant="primary" size="md" disabled={disabled || busy || !ref || (needsAck && !ack)} onClick={go} aria-busy={busy}>
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4 rtl:-scale-x-100" />}
          {t("ventures:preview.start")}
        </Button>
      </div>
      {needsAck && (
        <label className="mt-3 flex cursor-pointer items-start gap-2 rounded-lg border border-warning/35 bg-warning/[0.07] p-3 text-[12.5px] text-ink-1">
          <input type="checkbox" className="mt-0.5 h-4 w-4 accent-[var(--accent)]" checked={ack} onChange={(e) => setAck(e.target.checked)} />
          <span>{t("ventures:preview.unapprovedAck")}</span>
        </label>
      )}
      <p className="mt-3 text-[12px] leading-relaxed text-ink-3">{t("ventures:preview.guardrails")}</p>
    </section>
  );
}

// ─── A preview ───────────────────────────────────────────────────────────────

function PreviewCard({ preview: p, onChange }: { preview: PreviewRow; onChange: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [busy, start] = useTransition();
  const [logs, setLogs] = useState<{ build: string; app: string } | null>(null);
  const [showLogs, setShowLogs] = useState(p.status === "failed");
  const [feedback, setFeedback] = useState(false);
  const phases = phasesFor(p.profile);
  const at = phases.indexOf(p.phase);
  const live = p.status === "starting" || p.status === "ready";

  useEffect(() => {
    if (!showLogs) return;
    let stop = false;
    const tick = async () => {
      const res = await getPreviewLogs(p.id);
      if (!stop && res.ok) setLogs(res.data);
    };
    void tick();
    const id = setInterval(() => void tick(), p.status === "starting" ? 3_000 : 10_000);
    return () => {
      stop = true;
      clearInterval(id);
    };
  }, [showLogs, p.id, p.status]);

  const act = (fn: () => Promise<{ ok: boolean; error?: string }>, done: string) =>
    start(async () => {
      const res = await fn();
      if (res.ok) {
        toast({ title: done, tone: "good" });
        onChange();
      } else toast({ title: t("ventures:preview.actionError"), body: res.error, tone: "critical" });
    });

  return (
    <article className={cn("panel overflow-hidden", p.status === "ready" && "ring-glow")}>
      <div className="flex flex-col gap-3 p-4 sm:flex-row sm:items-start sm:justify-between sm:p-5">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className={cn("inline-flex items-center gap-1 rounded-full border px-2 py-px text-[11px] font-medium", STATUS_TONE[p.status])}>
              {p.status === "starting" && <Loader2 className="h-3 w-3 animate-spin" />}
              {t(`ventures:preview.status.${p.status}` as MessageKey)}
            </span>
            {p.unapproved && <span className="rounded-full border border-warning/35 px-2 py-px text-[11px] text-warning">{t("ventures:preview.unapproved")}</span>}
            <RelativeTime date={p.createdAt} className="text-[11.5px]" />
          </div>
          <p className="mt-1.5 text-[14px] font-medium text-ink-1">{p.sourceLabel}</p>
          <p className="mt-0.5 font-mono text-[11.5px] text-ink-3" dir="ltr">
            {p.commitSha ? p.commitSha.slice(0, 7) : "…"} · {p.profile.workingDirectory}
          </p>
          {p.status === "ready" && (
            <p className="mt-1 flex items-center gap-1 text-[12px] text-ink-3">
              <Clock className="h-3 w-3" />
              {t("ventures:preview.expires")} <RelativeTime date={p.expiresAt} className="text-[12px]" />
            </p>
          )}
          {p.error && <p className="mt-2 max-w-prose text-[12.5px] text-critical-ink">{p.error}</p>}
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {p.status === "ready" && p.url && (
            <a href={p.url} target="_blank" rel="noreferrer" className="inline-flex h-10 items-center gap-1.5 rounded-full bg-[linear-gradient(135deg,var(--accent),color-mix(in_oklab,var(--accent)_55%,var(--accent-2)))] px-4 text-sm font-medium text-accent-ink">
              <SquareArrowOutUpRight className="h-4 w-4 rtl:-scale-x-100" />
              {t("ventures:preview.open")}
            </a>
          )}
          {p.status === "ready" && (
            <Button variant="ghost" size="sm" disabled={busy} onClick={() => act(() => extendPreview(p.id, 60), t("ventures:preview.extended"))}>
              <Plus className="h-3.5 w-3.5" />
              {t("ventures:preview.extend")}
            </Button>
          )}
          {live && (
            <Button variant="danger" size="sm" disabled={busy} onClick={() => act(() => stopPreview(p.id), t("ventures:preview.stopped"))}>
              <Square className="h-3.5 w-3.5" />
              {t("ventures:preview.stop")}
            </Button>
          )}
        </div>
      </div>

      {p.status === "starting" && (
        <ol className="flex flex-wrap gap-x-3 gap-y-1 border-t border-line bg-surface-inset/40 px-4 py-2.5 text-[11.5px] sm:px-5" aria-label={t("ventures:preview.progress")}>
          {phases.map((ph, i) => (
            <li key={ph} className={cn("flex items-center gap-1", i < at ? "text-good-ink" : i === at ? "font-medium text-ink-1" : "text-ink-4")}>
              {i === at && <Loader2 className="h-3 w-3 animate-spin" />}
              {t(`ventures:preview.phase.${ph}` as MessageKey)}
            </li>
          ))}
        </ol>
      )}

      <div className="flex flex-wrap gap-2 border-t border-line px-4 py-2.5 sm:px-5">
        <Button variant="ghost" size="sm" onClick={() => setShowLogs((v) => !v)}>
          <ScrollText className="h-3.5 w-3.5" />
          {t(showLogs ? "ventures:preview.hideLogs" : "ventures:preview.logs")}
          <ChevronDown className={cn("h-3 w-3 transition-transform", showLogs && "rotate-180")} />
        </Button>
        {(p.status === "ready" || p.status === "failed") && (
          <Button variant="ghost" size="sm" onClick={() => setFeedback((v) => !v)}>
            <Bug className="h-3.5 w-3.5" />
            {t("ventures:preview.feedback")}
          </Button>
        )}
      </div>

      {showLogs && (
        <div className="grid gap-3 border-t border-line p-4 sm:p-5 lg:grid-cols-2">
          <LogPane title={t("ventures:preview.buildLog")} text={logs?.build ?? ""} />
          <LogPane title={t("ventures:preview.appLog")} text={logs?.app || (p.status === "ready" ? "" : t("ventures:preview.appLogEmpty"))} />
        </div>
      )}
      {feedback && <FeedbackForm preview={p} onSent={() => setFeedback(false)} />}
    </article>
  );
}

function LogPane({ title, text }: { title: string; text: string }) {
  return (
    <div className="min-w-0">
      <div className="mb-1 text-[11px] font-medium uppercase tracking-wide text-ink-3">{title}</div>
      <pre className="max-h-72 overflow-auto whitespace-pre-wrap break-words rounded-lg border border-line bg-surface-inset p-2.5 font-mono text-[11px] leading-relaxed text-ink-2" dir="ltr">
        {text || "—"}
      </pre>
    </div>
  );
}

function FeedbackForm({ preview, onSent }: { preview: PreviewRow; onSent: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [busy, start] = useTransition();
  const [kind, setKind] = useState<"bug" | "idea" | "design">("bug");
  const [severity, setSeverity] = useState<"low" | "medium" | "high" | "critical">("medium");
  const [text, setText] = useState("");
  const KINDS = [
    { k: "bug" as const, icon: Bug },
    { k: "idea" as const, icon: Lightbulb },
    { k: "design" as const, icon: Palette },
  ];
  const send = () =>
    start(async () => {
      const res = await sendPreviewFeedback(preview.id, { kind, text, severity });
      if (!res.ok) return toast({ title: t("ventures:preview.feedbackError"), body: res.error, tone: "critical" });
      const heal = res.data.heal?.state;
      toast({
        title: t(kind === "bug" ? "ventures:preview.feedbackBug" : "ventures:preview.feedbackNote", { role: (res.data.role ?? "").toUpperCase() }),
        body: kind === "bug" ? t(`ventures:preview.heal.${heal === "started" || heal === "asked" ? heal : "other"}` as MessageKey) : undefined,
        tone: "good",
      });
      setText("");
      onSent();
    });
  return (
    <div className="space-y-3 border-t border-line bg-surface-inset/40 p-4 sm:p-5">
      <div role="radiogroup" aria-label={t("ventures:preview.feedback")} className="flex flex-wrap gap-2">
        {KINDS.map(({ k, icon: Icon }) => (
          <button key={k} type="button" role="radio" aria-checked={kind === k} onClick={() => setKind(k)} className={cn("inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[12.5px]", kind === k ? "border-accent-line bg-accent-soft text-ink-1" : "border-line text-ink-2 hover:border-line-strong")}>
            <Icon className="h-3.5 w-3.5" />
            {t(`ventures:preview.fb.${k}` as MessageKey)}
          </button>
        ))}
        {kind === "bug" && (
          <SelectBox value={severity} onChange={(e) => setSeverity(e.target.value as typeof severity)} className="h-8 w-auto text-[12.5px]">
            {(["low", "medium", "high", "critical"] as const).map((s) => <option key={s} value={s}>{t(`governance:incident.severity.${s}` as MessageKey)}</option>)}
          </SelectBox>
        )}
      </div>
      <p className="text-[12px] text-ink-3">{t(`ventures:preview.fb.${kind}Hint` as MessageKey)}</p>
      <Textarea rows={3} value={text} onChange={(e) => setText(e.target.value)} placeholder={t(`ventures:preview.fb.${kind}Placeholder` as MessageKey)} dir="auto" />
      <div className="flex justify-end">
        <Button variant="primary" size="sm" disabled={busy || text.trim().length < 5} onClick={send} aria-busy={busy}>
          {t("ventures:preview.send")}
        </Button>
      </div>
    </div>
  );
}
