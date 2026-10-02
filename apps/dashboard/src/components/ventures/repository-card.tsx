"use client";

import { ArrowUpRight, CheckCircle2, CircleAlert, CircleX, ExternalLink, FolderGit2, GitBranchPlus, Link2, Loader2, Lock, RefreshCw, Sparkles, Unlock } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState, useTransition } from "react";
import { connectRepo, createRepo, disconnectRepo, getRepoSetup, initializeRepo, verifyRepo } from "@/app/actions";
import { useI18n } from "@/i18n/client";
import type { MessageKey } from "@/i18n/translator";
import type { AccessCheck, RepoAccessReport, RepoSetup } from "@/lib/types";
import { SelectBox } from "../governance/ui";
import { Field, Input, useToast } from "../ui/interactive";
import { Button, Skeleton, cn } from "../ui/primitives";

const ICON = { ok: CheckCircle2, warn: CircleAlert, error: CircleX } as const;
const TONE = { ok: "text-good-ink", warn: "text-warning", error: "text-critical-ink" } as const;

function newRepoUrl(owner: string | null, name: string, isPrivate: boolean, description: string | null) {
  const q = new URLSearchParams({ name, visibility: isPrivate ? "private" : "public" });
  if (owner) q.set("owner", owner);
  if (description) q.set("description", description.slice(0, 350));
  return `https://github.com/new?${q.toString()}`;
}

export function Checklist({ report }: { report: RepoAccessReport }) {
  const { t } = useI18n();
  return (
    <ul className="space-y-1.5">
      {report.checks.map((c: AccessCheck) => {
        const Icon = ICON[c.status];
        return (
          <li key={c.id} className="flex items-start gap-2 text-[12.5px]">
            <Icon className={cn("mt-0.5 h-3.5 w-3.5 shrink-0", TONE[c.status])} aria-hidden />
            <span className="min-w-0">
              <span className="text-ink-1">{t(`ventures:repo.check.${c.id}` as MessageKey)}</span>
              {c.status !== "ok" && c.detail && <span className="block text-ink-3">{c.detail}</span>}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

/**
 * The venture's repository: connect one (with a permission checklist and exact fixes), create one on GitHub
 * (pre-filled) or through the studio when the token and ACTIONS_MODE allow it, and initialize an empty one.
 */
export function RepositoryCard({ productId, productName, compact = false }: { productId: string; productName: string; compact?: boolean }) {
  const { t } = useI18n();
  const router = useRouter();
  const toast = useToast();
  const [setup, setSetup] = useState<RepoSetup | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const [url, setUrl] = useState("");
  const [verified, setVerified] = useState<RepoAccessReport | null>(null);
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState("");
  const [owner, setOwner] = useState<string>("");
  const [isPrivate, setIsPrivate] = useState(true);
  const [confirming, setConfirming] = useState(false);

  const load = useCallback(async () => {
    const res = await getRepoSetup(productId);
    if (res.ok) {
      setSetup(res.data);
      setName((n) => n || res.data.suggestion.name);
      setLoadError(null);
    } else setLoadError(res.error);
  }, [productId]);
  useEffect(() => void load(), [load]);

  const done = (message: string) => {
    toast({ title: message, tone: "good" });
    setVerified(null);
    setEditing(false);
    setConfirming(false);
    router.refresh();
    void load();
  };
  const fail = (error: string) => toast({ title: t("ventures:repo.error"), body: error, tone: "critical" });

  if (loadError) return <div className="panel p-4 text-[13px] text-critical-ink">{loadError}</div>;
  if (!setup) return <div className="panel space-y-2 p-4"><Skeleton className="h-4 w-1/3" /><Skeleton className="h-4 w-2/3" /></div>;

  const connected = setup.repoUrl && setup.report && !editing;
  const canCreateHere = setup.capability.canCreate && setup.actionsMode === "live";
  const ownerLogin = owner || setup.capability.login || "";
  const guessedUrl = ownerLogin && name ? `https://github.com/${ownerLogin}/${name}` : "";

  // ─── Connected ───
  if (connected) {
    const r = setup.report!;
    const errors = r.checks.filter((c) => c.status === "error").length;
    const warns = r.checks.filter((c) => c.status === "warn").length;
    return (
      <section className="panel p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="flex items-center gap-2 text-[11px] font-medium uppercase tracking-wide text-ink-3">
              <FolderGit2 className="h-3.5 w-3.5" />
              {t("ventures:repo.eyebrow")}
            </p>
            <a href={r.repo?.htmlUrl ?? r.repoUrl} target="_blank" rel="noreferrer" className="mt-1 inline-flex items-center gap-1.5 font-mono text-[13.5px] text-ink-1 hover:text-accent" dir="ltr">
              {r.fullName}
              <ArrowUpRight className="h-3.5 w-3.5" />
            </a>
            <p className="mt-1 flex flex-wrap items-center gap-2 text-[12px] text-ink-3">
              {r.repo && (
                <span className="inline-flex items-center gap-1">
                  {r.repo.private ? <Lock className="h-3 w-3" /> : <Unlock className="h-3 w-3" />}
                  {t(r.repo.private ? "ventures:repo.private" : "ventures:repo.public")}
                </span>
              )}
              {r.repo?.defaultBranch && <span dir="ltr">· {r.repo.defaultBranch}</span>}
              <span>· {errors ? t("ventures:repo.summaryErrors", { count: errors }) : warns ? t("ventures:repo.summaryWarns", { count: warns }) : t("ventures:repo.summaryOk")}</span>
            </p>
          </div>
          <div className="flex flex-wrap gap-1.5">
            <Button variant="ghost" size="sm" disabled={busy} onClick={() => start(load)}>
              <RefreshCw className={cn("h-3.5 w-3.5", busy && "animate-spin")} />
              {t("ventures:repo.recheck")}
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setEditing(true)}>
              <Link2 className="h-3.5 w-3.5" />
              {t("ventures:repo.change")}
            </Button>
          </div>
        </div>
        {(!compact || errors > 0 || warns > 0) && (
          <div className="mt-3">
            <Checklist report={r} />
          </div>
        )}
        {r.repo?.empty && (
          // The one step that blocks building: impossible to miss, with the fix one click away.
          <div className="mt-3 rounded-2xl border border-warning/45 bg-warning/[0.09] p-4" role="alert">
            <div className="flex items-start gap-3">
              <GitBranchPlus className="mt-0.5 h-5 w-5 shrink-0 text-warning" aria-hidden />
              <div className="min-w-0 flex-1">
                <div className="text-[14px] font-medium text-ink-1">{t("ventures:repo.emptyTitle")}</div>
                <p className="mt-1 text-[12.5px] leading-relaxed text-ink-2">{setup.actionsMode === "live" ? t("ventures:repo.emptyHint") : t("ventures:repo.emptyHintMock")}</p>
              </div>
            </div>
            {setup.actionsMode === "live" && (
              <div className="mt-3 flex justify-end">
                <Button variant="primary" size="md" disabled={busy} onClick={() => start(async () => { const res = await initializeRepo(productId); if (res.ok) done(t("ventures:repo.initialized")); else fail(res.error); })}>
                  {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <GitBranchPlus className="h-4 w-4" />}
                  {t("ventures:repo.initialize")}
                </Button>
              </div>
            )}
          </div>
        )}
        {setup.sharedWith.length > 0 && <p className="mt-3 text-[12px] text-warning">{t("ventures:repo.shared", { list: setup.sharedWith.join(", ") })}</p>}
      </section>
    );
  }

  // ─── Not connected (or changing) ───
  const verify = () =>
    start(async () => {
      const res = await verifyRepo(productId, url);
      if (res.ok) {
        setVerified(res.data);
        if (res.data.normalized) setUrl(res.data.normalized);
      } else fail(res.error);
    });
  const connect = (force: boolean) =>
    start(async () => {
      const res = await connectRepo(productId, verified?.normalized ?? url, force);
      if (res.ok) done(t("ventures:repo.connected"));
      else fail(res.error);
    });
  const create = () =>
    start(async () => {
      const res = await createRepo(productId, { owner: owner && owner !== setup.capability.login ? owner : null, name, description: null, private: isPrivate });
      if (res.ok) done(t("ventures:repo.created"));
      else fail(res.error);
    });

  return (
    <section className="panel ring-glow p-4 sm:p-5">
      <p className="flex items-center gap-2 text-[11px] font-medium uppercase tracking-wide text-ink-3">
        <FolderGit2 className="h-3.5 w-3.5" />
        {t("ventures:repo.eyebrow")}
      </p>
      <h3 className="mt-1 font-display text-[16.5px] font-medium tracking-tight text-ink-1">{setup.repoUrl ? t("ventures:repo.changeTitle") : t("ventures:repo.needTitle")}</h3>
      {!setup.repoUrl && <p className="mt-1 text-[13px] leading-relaxed text-ink-2">{t("ventures:repo.needLead")}</p>}

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        {/* Connect an existing repository */}
        <div className="rounded-xl border border-line bg-surface-2/40 p-3.5">
          <div className="flex items-center gap-2 text-[13px] font-medium text-ink-1">
            <Link2 className="h-3.5 w-3.5 text-accent" />
            {t("ventures:repo.connectTitle")}
          </div>
          <p className="mt-1 text-[12px] text-ink-3">{t("ventures:repo.connectHint")}</p>
          <div className="mt-3 flex gap-2">
            <Input value={url} onChange={(e) => { setUrl(e.target.value); setVerified(null); }} placeholder="https://github.com/owner/repo" dir="ltr" className="min-w-0 flex-1 font-mono text-[12.5px]" onKeyDown={(e) => e.key === "Enter" && url.trim() && verify()} />
            <Button variant="secondary" size="md" disabled={busy || !url.trim()} onClick={verify}>
              {busy && !verified ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
              {t("ventures:repo.check")}
            </Button>
          </div>
          {verified && (
            <div className="mt-3 space-y-3">
              <p className="font-mono text-[12px] text-ink-2" dir="ltr">{verified.fullName}</p>
              <Checklist report={verified} />
              {verified.sharedWith && verified.sharedWith.length > 0 && <p className="text-[12px] text-warning">{t("ventures:repo.shared", { list: verified.sharedWith.join(", ") })}</p>}
              {verified.repo?.empty && (
                <p className="flex gap-2 rounded-lg border border-accent-line bg-accent-soft p-2.5 text-[12.5px] leading-relaxed text-ink-1">
                  <GitBranchPlus className="mt-0.5 h-3.5 w-3.5 shrink-0 text-accent" aria-hidden />
                  {setup.actionsMode === "live" ? t("ventures:repo.emptyWillInit") : t("ventures:repo.emptyHintMock")}
                </p>
              )}
              <div className="flex flex-wrap gap-2">
                {verified.blocked ? (
                  <Button variant="ghost" size="sm" disabled={busy || verified.checks.some((c) => (c.id === "reachable" || c.id === "token") && c.status === "error")} onClick={() => connect(true)}>
                    {t("ventures:repo.connectAnyway")}
                  </Button>
                ) : (
                  <Button variant="primary" size="sm" disabled={busy} onClick={() => connect(false)}>
                    {t("ventures:repo.connect")}
                  </Button>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Create a new repository */}
        <div className="rounded-xl border border-line bg-surface-2/40 p-3.5">
          <div className="flex items-center gap-2 text-[13px] font-medium text-ink-1">
            <Sparkles className="h-3.5 w-3.5 text-accent" />
            {t("ventures:repo.createTitle")}
          </div>
          <div className="mt-3 grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)]">
            <Field label={t("ventures:repo.owner")}>
              <SelectBox value={ownerLogin} onChange={(e) => setOwner(e.target.value)}>
                {[setup.capability.login, ...setup.capability.orgs].filter((o): o is string => !!o).map((o) => (
                  <option key={o} value={o}>{o}</option>
                ))}
              </SelectBox>
            </Field>
            <Field label={t("ventures:repo.name")}>
              <Input value={name} onChange={(e) => setName(e.target.value.replace(/[^A-Za-z0-9._-]/g, "-").slice(0, 100))} dir="ltr" className="font-mono text-[12.5px]" />
            </Field>
          </div>
          <label className="mt-2 flex cursor-pointer items-center gap-2 text-[12.5px] text-ink-2">
            <input type="checkbox" className="h-4 w-4 accent-[var(--accent)]" checked={isPrivate} onChange={(e) => setIsPrivate(e.target.checked)} />
            {t("ventures:repo.privateLabel")}
          </label>

          {canCreateHere ? (
            confirming ? (
              <div className="mt-3 rounded-lg border border-accent-line bg-accent-soft p-3 text-[12.5px]">
                <p className="text-ink-1">{t("ventures:repo.confirm", { repo: `${ownerLogin}/${name}`, visibility: t(isPrivate ? "ventures:repo.private" : "ventures:repo.public") })}</p>
                {!isPrivate && <p className="mt-1 text-warning">{t("ventures:repo.publicWarning")}</p>}
                <div className="mt-2 flex gap-2">
                  <Button variant="primary" size="sm" disabled={busy || !name} aria-busy={busy} onClick={create}>
                    {t("ventures:repo.confirmCreate")}
                  </Button>
                  <Button variant="ghost" size="sm" disabled={busy} onClick={() => setConfirming(false)}>
                    {t("action.cancel")}
                  </Button>
                </div>
              </div>
            ) : (
              <Button variant="primary" size="sm" className="mt-3" disabled={!name} onClick={() => setConfirming(true)}>
                {t("ventures:repo.reviewCreate")}
              </Button>
            )
          ) : (
            <div className="mt-3 space-y-2.5">
              <p className="text-[12px] leading-relaxed text-ink-3">
                {setup.actionsMode !== "live" ? t("ventures:repo.cannotCreateMock") : t("ventures:repo.cannotCreatePerms", { missing: setup.capability.missing ?? "administration=write" })}
              </p>
              <ol className="list-decimal space-y-1 ps-5 text-[12px] text-ink-2">
                <li>{t("ventures:repo.step1")}</li>
                <li>{t("ventures:repo.step2")}</li>
                <li>{t("ventures:repo.step3")}</li>
              </ol>
              <div className="flex flex-wrap gap-2">
                <a href={newRepoUrl(ownerLogin || null, name, isPrivate, productName)} target="_blank" rel="noreferrer" className="inline-flex h-8 items-center gap-1.5 rounded-full bg-surface-3 px-3 text-[13px] font-medium text-ink-1 hover:bg-surface-2">
                  <ExternalLink className="h-3.5 w-3.5" />
                  {t("ventures:repo.createOnGithub")}
                </a>
                {guessedUrl && (
                  <Button variant="ghost" size="sm" onClick={() => { setUrl(guessedUrl); setVerified(null); start(async () => { const res = await verifyRepo(productId, guessedUrl); if (res.ok) setVerified(res.data); else fail(res.error); }); }}>
                    {t("ventures:repo.createdCheck")}
                  </Button>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      {setup.repoUrl && (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3 text-[12px]">
          <span className="text-ink-3">{t("ventures:repo.current", { repo: setup.repoUrl.replace("https://github.com/", "") })}</span>
          <div className="flex gap-2">
            <Button variant="ghost" size="sm" onClick={() => setEditing(false)}>{t("action.cancel")}</Button>
            <Button variant="danger" size="sm" disabled={busy} onClick={() => start(async () => { const res = await disconnectRepo(productId); if (res.ok) done(t("ventures:repo.disconnected")); else fail(res.error); })}>
              {t("ventures:repo.disconnect")}
            </Button>
          </div>
        </div>
      )}
    </section>
  );
}
