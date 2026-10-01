"use client";

import { ArrowUpRight, CheckCircle2, CircleAlert, Cloud, Loader2, PenTool, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useState, useTransition } from "react";
import { getFigma, getVercelReadiness, setFigma, type FigmaSettings, type VercelReadiness } from "@/app/actions";
import { useI18n } from "@/i18n/client";
import { SelectBox } from "../governance/ui";
import { Field, Input, useToast } from "../ui/interactive";
import { Button, Skeleton, cn } from "../ui/primitives";

/** Links the venture's Figma file: the CDO designs from its tokens, and (optionally) approved tokens are pushed back. */
export function FigmaCard({ productId }: { productId: string }) {
  const { t } = useI18n();
  const toast = useToast();
  const [state, setState] = useState<{ connected: boolean; settings: FigmaSettings | null } | null>(null);
  const [url, setUrl] = useState("");
  const [source, setSource] = useState<"styles" | "variables">("styles");
  const [push, setPush] = useState(false);
  const [editing, setEditing] = useState(false);
  const [busy, start] = useTransition();

  const load = useCallback(async () => {
    const res = await getFigma(productId);
    if (res.ok) {
      setState(res.data);
      setUrl(res.data.settings?.fileUrl ?? "");
      setSource(res.data.settings?.source ?? "styles");
      setPush(res.data.settings?.pushTokens ?? false);
    }
  }, [productId]);
  useEffect(() => void load(), [load]);

  const save = (fileUrl: string | null) =>
    start(async () => {
      const res = await setFigma(productId, { fileUrl, source, pushTokens: push });
      if (res.ok) {
        toast({ title: fileUrl ? t("ventures:figma.linked") : t("ventures:figma.unlinked"), tone: "good" });
        setEditing(false);
        void load();
      } else toast({ title: t("ventures:figma.error"), body: res.error, tone: "critical" });
    });

  if (!state) return <div className="panel p-4"><Skeleton className="h-4 w-1/3" /></div>;
  const s = state.settings;

  return (
    <section className="panel p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="flex items-center gap-2 text-[11px] font-medium uppercase tracking-wide text-ink-3">
            <PenTool className="h-3.5 w-3.5" />
            {t("ventures:figma.eyebrow")}
          </p>
          {s && !editing ? (
            <>
              <a href={s.fileUrl} target="_blank" rel="noreferrer" className="mt-1 inline-flex items-center gap-1.5 text-[13.5px] text-ink-1 hover:text-accent">
                {s.fileName}
                <ArrowUpRight className="h-3.5 w-3.5" />
              </a>
              <p className="mt-1 text-[12px] text-ink-3">
                {t(s.source === "variables" ? "ventures:figma.sourceVariables" : "ventures:figma.sourceStyles")} · {t(s.pushTokens ? "ventures:figma.pushOn" : "ventures:figma.pushOff")}
              </p>
            </>
          ) : (
            <p className="mt-1 text-[13px] text-ink-2">{t("ventures:figma.lead")}</p>
          )}
        </div>
        {s && !editing && (
          <Button variant="ghost" size="sm" onClick={() => setEditing(true)}>{t("ventures:figma.change")}</Button>
        )}
      </div>
      {!state.connected && <p className="mt-3 text-[12.5px] text-warning">{t("ventures:figma.notConnected")}</p>}
      {state.connected && (!s || editing) && (
        <div className="mt-3 space-y-3">
          <Field label={t("ventures:figma.fileUrl")}>
            <Input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://www.figma.com/design/…" dir="ltr" className="font-mono text-[12.5px]" />
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={t("ventures:figma.source")}>
              <SelectBox value={source} onChange={(e) => setSource(e.target.value as "styles" | "variables")}>
                <option value="styles">{t("ventures:figma.sourceStyles")}</option>
                <option value="variables">{t("ventures:figma.sourceVariables")}</option>
              </SelectBox>
            </Field>
            <label className="flex cursor-pointer items-start gap-2 pt-6 text-[12.5px] text-ink-2">
              <input type="checkbox" className="mt-0.5 h-4 w-4 accent-[var(--accent)]" checked={push} onChange={(e) => setPush(e.target.checked)} />
              <span>{t("ventures:figma.pushLabel")}</span>
            </label>
          </div>
          <div className="flex flex-wrap justify-end gap-2">
            {s && <Button variant="danger" size="sm" disabled={busy} onClick={() => save(null)}>{t("ventures:figma.unlink")}</Button>}
            {s && <Button variant="ghost" size="sm" disabled={busy} onClick={() => setEditing(false)}>{t("action.cancel")}</Button>}
            <Button variant="primary" size="sm" disabled={busy || !url.trim()} onClick={() => save(url.trim())} aria-busy={busy}>
              {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              {t("ventures:figma.link")}
            </Button>
          </div>
        </div>
      )}
    </section>
  );
}

/** Whether Vercel cloud previews of pull requests will work for this venture, checked without changing anything. */
export function VercelCard({ productId }: { productId: string }) {
  const { t } = useI18n();
  const [r, setR] = useState<VercelReadiness | null>(null);
  const [busy, start] = useTransition();
  const load = useCallback(() => start(async () => {
    const res = await getVercelReadiness(productId);
    if (res.ok) setR(res.data);
  }), [productId]);
  useEffect(() => load(), [load]);

  if (!r) return <div className="panel p-4"><Skeleton className="h-4 w-1/3" /></div>;
  const ok = r.connected && !(r.database?.needed && !r.database.neonConnected) && (!r.project?.exists || (r.repoMatches !== false && (r.previewEnv?.missing.length ?? 0) === 0));
  return (
    <section className="panel p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="flex items-center gap-2 text-[11px] font-medium uppercase tracking-wide text-ink-3">
            <Cloud className="h-3.5 w-3.5" />
            {t("ventures:vercel.eyebrow")}
          </p>
          <p className="mt-1 flex items-center gap-1.5 text-[13.5px] text-ink-1">
            {ok ? <CheckCircle2 className="h-4 w-4 text-good-ink" /> : <CircleAlert className="h-4 w-4 text-warning" />}
            {!r.connected ? t("ventures:vercel.notConnected") : r.project?.exists ? t("ventures:vercel.project", { name: r.project.name }) : t("ventures:vercel.willCreate", { name: r.project?.name ?? "" })}
          </p>
          {r.project?.linkedRepo && <p className="mt-0.5 font-mono text-[12px] text-ink-3" dir="ltr">{r.project.linkedRepo}{r.project.framework ? ` · ${r.project.framework}` : ""}</p>}
          <p className="mt-1 text-[12px] text-ink-3">{t("ventures:vercel.lead")}</p>
        </div>
        <Button variant="ghost" size="sm" disabled={busy} onClick={load}>
          <RefreshCw className={cn("h-3.5 w-3.5", busy && "animate-spin")} />
          {t("ventures:repo.recheck")}
        </Button>
      </div>
      {r.notes.length > 0 && (
        <ul className="mt-3 space-y-1 text-[12.5px] text-ink-2">
          {r.notes.map((n) => <li key={n} className="flex gap-2"><CircleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warning" />{n}</li>)}
        </ul>
      )}
    </section>
  );
}
