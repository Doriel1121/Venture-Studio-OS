"use client";

import { ArrowLeft, Braces, Check, ChevronDown, Copy, Download, FileText, History, ListTree, RotateCcw, Sparkles } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { useI18n } from "@/i18n/client";
import type { MessageKey } from "@/i18n/translator";
import { AGENT_META } from "@/lib/agents";
import type { AgentRole, Artifact, ArtifactMeta, ArtifactType } from "@/lib/types";
import { AgentAvatar, RelativeTime, ScoreRing } from "../ui/domain";
import { Segmented, useToast } from "../ui/interactive";
import { Markdown, headingsOf } from "../ui/markdown";
import { Button, EmptyState, cn } from "../ui/primitives";
import type { Asset } from "../media/types";
import { JsonView } from "./json-view";
import { ReleaseReadiness } from "./release-readiness";

const ROLE_OF: Record<ArtifactType, AgentRole> = {
  research_report: "researcher",
  prd: "cpo",
  design_spec: "cdo",
  architecture: "cto",
  code_change: "dev",
  pull_request: "dev",
  campaign: "cmo",
  release_plan: "devops",
  revision_analysis: "analyst",
  incident_fix: "sre",
};

const slug = (s: string, i: number) =>
  `h-${i}-${s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 48)}`;

const rise = (i: number) => ({ initial: { opacity: 0, y: 14 }, animate: { opacity: 1, y: 0 }, transition: { delay: 0.05 * i, duration: 0.6, ease: [0.22, 1, 0.36, 1] as const } });

export function ArtifactViewer({ artifact, versions, recordings = null }: { artifact: Artifact; versions: ArtifactMeta[]; recordings?: Asset[] | null }) {
  const { t, f } = useI18n();
  const toast = useToast();
  const role = ROLE_OF[artifact.type];
  const color = AGENT_META[role].color;
  const content = artifact.content ?? "";
  const hasDoc = content.trim().length > 0;
  const hasData = !!artifact.data && Object.keys(artifact.data).length > 0;
  const [view, setView] = useState<"doc" | "data">(hasDoc ? "doc" : "data");
  const [copied, setCopied] = useState(false);
  const [tocOpen, setTocOpen] = useState(false);
  const [activeId, setActiveId] = useState<string | null>(null);
  const articleRef = useRef<HTMLDivElement>(null);
  const meta = artifact.metadata ?? {};
  const title = meta.summaryTitle ?? artifact.title;

  const headings = useMemo(() => headingsOf(content).map((h, i) => ({ ...h, id: slug(h.text, i) })), [content]);

  // Give rendered headings stable ids (the shared renderer doesn't), then track the one in view.
  useEffect(() => {
    if (view !== "doc" || !articleRef.current) return;
    const nodes = Array.from(articleRef.current.querySelectorAll<HTMLHeadingElement>("h2, h3"));
    nodes.forEach((n, i) => {
      if (headings[i]) {
        n.id = headings[i]!.id;
        n.style.scrollMarginTop = "96px";
      }
    });
    const io = new IntersectionObserver(
      (entries) => {
        const visible = entries.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        if (visible[0]) setActiveId(visible[0].target.id);
      },
      { rootMargin: "-90px 0px -65% 0px" },
    );
    nodes.forEach((n) => io.observe(n));
    return () => io.disconnect();
  }, [view, headings]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(content);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
      toast({ title: t("runs:artifact.copied"), tone: "good" });
    } catch {
      toast({ title: t("runs:artifact.copyFailed"), tone: "critical" });
    }
  };

  const download = () => {
    const blob = new Blob([content], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${artifact.type}-v${artifact.version}.md`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const jump = (id: string) => {
    document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });
    setActiveId(id);
    setTocOpen(false);
  };

  const Toc = (
    <nav aria-label={t("runs:artifact.contents")}>
      <ol className="space-y-0.5 border-s border-line">
        {headings.map((h) => (
          <li key={h.id}>
            <button
              onClick={() => jump(h.id)}
              className={cn(
                "-ms-px block min-h-8 w-full border-s-2 py-1.5 text-start text-[12.5px] leading-snug transition-colors",
                h.level === 3 ? "ps-6" : "ps-3.5",
                activeId === h.id ? "border-accent text-ink-1" : "border-transparent text-ink-3 hover:text-ink-1",
              )}
              dir="auto"
            >
              {h.text}
            </button>
          </li>
        ))}
      </ol>
    </nav>
  );

  return (
    <div className="space-y-6 lg:space-y-8">
      <motion.div {...rise(0)} className="flex flex-wrap items-center justify-between gap-3">
        {meta.runId ? (
          <Link href={`/runs/${meta.runId}`} className="inline-flex min-h-10 items-center gap-1.5 text-[13px] text-ink-3 hover:text-ink-1">
            <ArrowLeft className="h-4 w-4 rtl:-scale-x-100" aria-hidden />
            {t("runs:artifact.backToMission")}
          </Link>
        ) : (
          <Link href="/runs" className="inline-flex min-h-10 items-center gap-1.5 text-[13px] text-ink-3 hover:text-ink-1">
            <ArrowLeft className="h-4 w-4 rtl:-scale-x-100" aria-hidden />
            {t("runs:detail.back")}
          </Link>
        )}
      </motion.div>

      {/* ─── Header ─── */}
      <motion.header {...rise(1)} className="panel ring-glow relative overflow-hidden p-5 sm:p-7">
        <div
          className="pointer-events-none absolute inset-x-0 top-0 h-48 opacity-70"
          style={{ background: `radial-gradient(55% 100% at 12% 0%, color-mix(in oklab, ${color} 20%, transparent), transparent 70%)` }}
          aria-hidden
        />
        <div className="relative flex flex-col gap-6 lg:flex-row lg:items-start lg:justify-between">
          <div className="flex min-w-0 items-start gap-4">
            <AgentAvatar role={role} size={52} className="hidden sm:inline-grid" />
            <div className="min-w-0">
              <div className="eyebrow mb-2 flex flex-wrap items-center gap-2">
                <span>{t(`artifact.${artifact.type}` as MessageKey)}</span>
                <span className="text-ink-4">·</span>
                <span>{t(`agentTitle.${role}` as MessageKey)}</span>
              </div>
              <h1 className="font-display text-[26px] font-medium leading-[1.15] tracking-tight text-ink-1 sm:text-[34px]" dir="auto">
                {title}
              </h1>
              <div className="mt-3 flex flex-wrap items-center gap-2 text-[12px] text-ink-3">
                <span className="rounded-full border border-accent-line bg-accent-soft px-2 py-0.5 font-medium tabular text-ink-1">{t("runs:artifact.version", { v: artifact.version })}</span>
                {artifact.createdAt && (
                  <span>
                    {t("runs:artifact.created")} <RelativeTime date={artifact.createdAt} />
                  </span>
                )}
                {typeof meta.attempts === "number" && <span>· {t("runs:artifact.attempts", { count: meta.attempts })}</span>}
                {typeof meta.revisionRounds === "number" && meta.revisionRounds > 0 && (
                  <span className="inline-flex items-center gap-1">
                    · <RotateCcw className="h-3 w-3 rtl:-scale-x-100" aria-hidden />
                    {t("runs:timeline.rounds", { count: meta.revisionRounds })}
                  </span>
                )}
              </div>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-3 rounded-2xl border border-line bg-surface-inset/60 p-3 pe-4">
            <ScoreRing score={typeof meta.weightedScore === "number" ? meta.weightedScore : null} size={60} />
            <div className="text-[12px] leading-snug text-ink-3">
              <div className="text-[13px] font-medium text-ink-1">{t("runs:artifact.score")}</div>
              {typeof meta.weightedScore === "number" ? t("runs:artifact.scoreHint") : t("runs:artifact.noScore")}
            </div>
          </div>
        </div>

        {(meta.summary || (meta.highlights?.length ?? 0) > 0) && (
          <div className="relative mt-6 grid gap-5 border-t border-line pt-5 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)] lg:gap-8">
            {meta.summary && (
              <div>
                <div className="eyebrow mb-2">{t("runs:artifact.summary")}</div>
                <p className="text-[14.5px] leading-relaxed text-ink-2" dir="auto">
                  {meta.summary}
                </p>
              </div>
            )}
            {meta.highlights && meta.highlights.length > 0 && (
              <div>
                <div className="eyebrow mb-2 flex items-center gap-1.5">
                  <Sparkles className="h-3 w-3" aria-hidden />
                  {t("runs:artifact.highlights")}
                </div>
                <ul className="space-y-1.5">
                  {meta.highlights.map((h, i) => (
                    <li key={i} className="flex gap-2.5 text-[13px] leading-relaxed text-ink-2" dir="auto">
                      <span className="mt-[8px] h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: color }} aria-hidden />
                      <span className="min-w-0 break-words">{h}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
      </motion.header>

      {/* ─── Release readiness (DevOps plans): decision, criteria, E2E specs and their recordings ─── */}
      {artifact.type === "release_plan" && <ReleaseReadiness data={artifact.data} recordings={recordings} />}

      {/* ─── Toolbar ─── */}
      <motion.div {...rise(2)} className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-2">
          {hasDoc && hasData && (
            <Segmented
              value={view}
              onChange={setView}
              items={[
                { value: "doc", label: <span className="flex items-center gap-1.5 py-1"><FileText className="h-3.5 w-3.5" aria-hidden />{t("runs:artifact.document")}</span> },
                { value: "data", label: <span className="flex items-center gap-1.5 py-1"><Braces className="h-3.5 w-3.5" aria-hidden />{t("runs:artifact.data")}</span> },
              ]}
            />
          )}
          {versions.length > 1 && (
            <div className="flex items-center gap-1.5 overflow-x-auto rounded-full border border-line bg-surface-inset p-1" aria-label={t("runs:artifact.versions")}>
              <History className="ms-2 h-3.5 w-3.5 shrink-0 text-ink-3" aria-hidden />
              {versions.map((v) => (
                <Link
                  key={v.id}
                  href={`/artifacts/${v.id}`}
                  aria-current={v.id === artifact.id ? "page" : undefined}
                  title={v.createdAt ? f.dateTime(v.createdAt) : undefined}
                  className={cn(
                    "inline-flex h-8 shrink-0 items-center rounded-full px-2.5 text-[12px] tabular transition-colors",
                    v.id === artifact.id ? "bg-surface-3 text-ink-1 shadow-[inset_0_0_0_1px_var(--line-strong)]" : "text-ink-3 hover:text-ink-1",
                  )}
                >
                  v{v.version}
                </Link>
              ))}
            </div>
          )}
        </div>
        {hasDoc && (
          <div className="flex gap-2">
            <Button size="sm" onClick={copy} className="h-10 sm:h-8">
              {copied ? <Check className="h-3.5 w-3.5 text-good-ink" aria-hidden /> : <Copy className="h-3.5 w-3.5" aria-hidden />}
              {copied ? t("action.copied") : t("runs:artifact.copy")}
            </Button>
            <Button size="sm" onClick={download} className="h-10 sm:h-8">
              <Download className="h-3.5 w-3.5" aria-hidden />
              {t("runs:artifact.download")}
            </Button>
          </div>
        )}
      </motion.div>

      {/* ─── Body ─── */}
      {!hasDoc && !hasData ? (
        <EmptyState icon={<FileText className="h-5 w-5" />} title={t("runs:artifact.empty")} />
      ) : view === "data" && hasData ? (
        <motion.div key="data" {...rise(3)}>
          <JsonView data={artifact.data!} />
        </motion.div>
      ) : (
        <div className={cn("grid items-start gap-6", headings.length > 0 && "lg:grid-cols-[240px_minmax(0,1fr)] xl:gap-10")}>
          {headings.length > 0 && (
            <>
              <aside className="sticky top-24 hidden max-h-[calc(100dvh-8rem)] overflow-y-auto pe-2 lg:block">
                <div className="eyebrow mb-3 flex items-center gap-1.5">
                  <ListTree className="h-3.5 w-3.5" aria-hidden />
                  {t("runs:artifact.contents")}
                </div>
                {Toc}
              </aside>
              <div className="panel lg:hidden">
                <button onClick={() => setTocOpen((o) => !o)} aria-expanded={tocOpen} className="flex min-h-12 w-full items-center justify-between gap-3 px-4 text-[13.5px] text-ink-1">
                  <span className="flex items-center gap-2">
                    <ListTree className="h-4 w-4 text-ink-3" aria-hidden />
                    {t("runs:artifact.contents")}
                    <span className="rounded-full bg-surface-3 px-1.5 text-[10.5px] tabular text-ink-2">{headings.length}</span>
                  </span>
                  <ChevronDown className={cn("h-4 w-4 text-ink-3 transition-transform", tocOpen && "rotate-180")} aria-hidden />
                </button>
                <AnimatePresence initial={false}>
                  {tocOpen && (
                    <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} className="overflow-hidden">
                      <div className="max-h-[50dvh] overflow-y-auto px-4 pb-4">{Toc}</div>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            </>
          )}
          <motion.article {...rise(3)} ref={articleRef} className="panel min-w-0 px-5 py-6 sm:px-10 sm:py-10" dir="auto">
            <div className="mx-auto max-w-[760px]">
              <Markdown>{content}</Markdown>
            </div>
          </motion.article>
        </div>
      )}
    </div>
  );
}
