"use client";

import { CheckCircle2, CircleDashed, Clapperboard, Copy, Download, ExternalLink, FileCode2, Film, MinusCircle, ShieldCheck, Timer, TriangleAlert, Workflow, XCircle, type LucideIcon } from "lucide-react";
import { motion } from "motion/react";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useI18n } from "@/i18n/client";
import type { MessageKey } from "@/i18n/translator";
import { RelativeTime } from "../ui/domain";
import { Segmented, useToast } from "../ui/interactive";
import { EmptyState, cn } from "../ui/primitives";
import { assetUrl, type Asset } from "./types";

type Outcome = "passed" | "failed" | "timedOut" | "skipped" | "flaky" | "unknown";

const OUTCOME: Record<Outcome, { icon: LucideIcon; cls: string }> = {
  passed: { icon: CheckCircle2, cls: "border-good/30 bg-good/10 text-good-ink" },
  failed: { icon: XCircle, cls: "border-critical/30 bg-critical/10 text-critical-ink" },
  timedOut: { icon: Timer, cls: "border-critical/30 bg-critical/10 text-critical-ink" },
  flaky: { icon: TriangleAlert, cls: "border-warning/30 bg-warning/10 text-warning" },
  skipped: { icon: MinusCircle, cls: "border-line-strong bg-white/[0.03] text-ink-3" },
  unknown: { icon: CircleDashed, cls: "border-line-strong bg-white/[0.03] text-ink-2" },
};

/** Normalizes Playwright's result vocabulary (passed / failed / timedOut / skipped / interrupted / flaky). */
export function outcomeOf(a: Pick<Asset, "metadata">): Outcome {
  const s = String(a.metadata?.status ?? "").toLowerCase();
  if (s === "passed" || s === "expected" || s === "ok") return "passed";
  if (s === "failed" || s === "unexpected" || s === "interrupted") return "failed";
  if (s === "timedout" || s === "timeout") return "timedOut";
  if (s === "skipped") return "skipped";
  if (s === "flaky") return "flaky";
  return "unknown";
}
const isFailure = (o: Outcome) => o === "failed" || o === "timedOut";

export function OutcomePill({ outcome, className }: { outcome: Outcome; className?: string }) {
  const { t } = useI18n();
  const m = OUTCOME[outcome];
  const Icon = m.icon;
  return (
    <span className={cn("inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11.5px] font-medium", m.cls, className)}>
      <Icon className="h-3.5 w-3.5" aria-hidden />
      {t(`runs:rec.status.${outcome}` as MessageKey)}
    </span>
  );
}

function useFormat() {
  const { t, f, locale } = useI18n();
  return {
    bytes: (n: number) =>
      n >= 1024 * 1024 ? t("runs:rec.unit.mb", { n: new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(n / (1024 * 1024)) }) : t("runs:rec.unit.kb", { n: f.number(Math.max(1, Math.round(n / 1024))) }),
    clock: (sec: number) => {
      const s = Math.max(0, Math.floor(sec));
      const m = Math.floor(s / 60);
      return `${m}:${String(s % 60).padStart(2, "0")}`;
    },
  };
}

/** One QA recording: a dark cinema frame with the native player, then the test's identity and provenance. */
export function RecordingPlayer({ asset, index = 0, showMission }: { asset: Asset; index?: number; showMission?: boolean }) {
  const { t } = useI18n();
  const toast = useToast();
  const fmt = useFormat();
  const [duration, setDuration] = useState<number | null>(typeof asset.metadata?.durationMs === "number" ? asset.metadata.durationMs / 1000 : null);
  const [broken, setBroken] = useState(false);
  const [playing, setPlaying] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);
  // The server-rendered <video> may load its metadata before hydration attaches onLoadedMetadata.
  useEffect(() => {
    const v = videoRef.current;
    if (v && v.readyState >= 1 && Number.isFinite(v.duration)) setDuration(v.duration);
  }, []);
  const outcome = outcomeOf(asset);
  const title = (typeof asset.metadata?.test === "string" && asset.metadata.test) || asset.name;
  const file = typeof asset.metadata?.file === "string" ? asset.metadata.file : null;
  const src = assetUrl(asset.id);
  const short = asset.sha256.slice(0, 12);

  const copyHash = async () => {
    try {
      await navigator.clipboard.writeText(asset.sha256);
      toast({ title: t("runs:rec.hashCopied"), body: <span className="font-mono text-[11.5px]" dir="ltr">{short}…</span>, tone: "good" });
    } catch {
      /* clipboard blocked: the full hash is still in the title tooltip */
    }
  };

  return (
    <motion.article
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: 0.04 * index, duration: 0.55, ease: [0.22, 1, 0.36, 1] }}
      className={cn("panel group relative overflow-hidden", isFailure(outcome) && "border-critical/25")}
      aria-label={title}
      id={`rec-${asset.id}`}
      style={{ scrollMarginTop: 96 }}
    >
      {/* Cinema frame */}
      <div className="relative aspect-video w-full overflow-hidden bg-[#05060a]" dir="ltr">
        <div
          className="pointer-events-none absolute inset-0 opacity-70"
          style={{ background: "radial-gradient(120% 90% at 50% 0%, color-mix(in oklab, var(--accent) 10%, transparent), transparent 60%)" }}
          aria-hidden
        />
        {broken ? (
          <div className="absolute inset-0 grid place-items-center p-4 text-center">
            <div>
              <Film className="mx-auto h-6 w-6 text-ink-4" aria-hidden />
              <div className="mt-2 text-[13px] font-medium text-ink-2">{t("runs:rec.unavailable")}</div>
              <div className="mt-1 text-[11.5px] text-ink-4">{t("runs:rec.unavailableHint")}</div>
            </div>
          </div>
        ) : (
          <video
            ref={videoRef}
            className="relative h-full w-full object-contain"
            controls
            preload="metadata"
            playsInline
            src={src}
            aria-label={t("runs:rec.player", { name: title })}
            onLoadedMetadata={(e) => Number.isFinite(e.currentTarget.duration) && setDuration(e.currentTarget.duration)}
            onPlay={() => setPlaying(true)}
            onPause={() => setPlaying(false)}
            onError={() => setBroken(true)}
          />
        )}
        {/* Corner tags stay out of the controls' way */}
        <div className={cn("pointer-events-none absolute start-3 top-3 flex items-center gap-1.5 transition-opacity duration-300", playing && "opacity-0")}>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-black/55 px-2 py-0.5 font-mono text-[10.5px] uppercase tracking-[0.12em] text-white/85 backdrop-blur">
            <span className={cn("h-1.5 w-1.5 rounded-full", isFailure(outcome) ? "bg-[var(--critical)]" : "bg-[var(--good)]")} aria-hidden />
            E2E
          </span>
        </div>
        {duration !== null && (
          <span className={cn("pointer-events-none absolute end-3 top-3 rounded-full bg-black/55 px-2 py-0.5 font-mono text-[10.5px] tabular text-white/85 backdrop-blur transition-opacity duration-300", playing && "opacity-0")}>
            {fmt.clock(duration)}
          </span>
        )}
      </div>

      {/* Identity */}
      <div className="p-4 sm:p-5">
        <div className="flex items-start justify-between gap-3">
          <h3 className="min-w-0 text-[14px] font-medium leading-snug text-ink-1" dir="auto">
            {title}
          </h3>
          <OutcomePill outcome={outcome} />
        </div>
        {file && (
          <div className="mt-1.5 flex min-w-0 items-center gap-1.5 text-[11.5px] text-ink-3">
            <FileCode2 className="h-3.5 w-3.5 shrink-0" aria-hidden />
            <span className="truncate font-mono" dir="ltr">
              {file}
            </span>
          </div>
        )}

        <dl className="mt-3.5 grid grid-cols-3 gap-2 border-t border-line pt-3.5 text-[11.5px]">
          <Meta label={t("runs:rec.duration")}>{duration !== null ? fmt.clock(duration) : "—"}</Meta>
          <Meta label={t("runs:rec.size")}>
            <bdi dir="ltr">{fmt.bytes(asset.sizeBytes)}</bdi>
          </Meta>
          <Meta label={<RelativeTime date={asset.createdAt} className="text-[11.5px]" />}>
            <span className="text-ink-2">{asset.mimeType.replace(/^video\//, "")}</span>
          </Meta>
        </dl>

        <div className="mt-3.5 flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            onClick={copyHash}
            title={`${t("runs:rec.verifiedHint")}\n${asset.sha256}`}
            className="inline-flex min-h-9 items-center gap-1.5 rounded-full border border-good/25 bg-good/[0.07] px-2.5 text-[11.5px] text-good-ink transition-colors hover:bg-good/15"
          >
            <ShieldCheck className="h-3.5 w-3.5" aria-hidden />
            {t("runs:rec.verified")}
            <span className="font-mono text-ink-2" dir="ltr">
              sha256 {short}…
            </span>
            <Copy className="h-3 w-3 text-ink-3" aria-hidden />
          </button>
          <div className="flex items-center gap-1">
            {showMission && asset.runId && (
              <IconLink href={`/runs/${asset.runId}`} label={t("runs:rec.mission")} internal>
                <Workflow className="h-4 w-4" />
              </IconLink>
            )}
            <IconLink href={src} label={t("runs:rec.open")}>
              <ExternalLink className="h-4 w-4 rtl:-scale-x-100" />
            </IconLink>
            <IconLink href={src} label={t("runs:rec.download")} download={asset.name}>
              <Download className="h-4 w-4" />
            </IconLink>
          </div>
        </div>
      </div>
    </motion.article>
  );
}

function Meta({ label, children }: { label: ReactNode; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="truncate text-ink-4">{label}</dt>
      <dd className="num mt-0.5 truncate text-[12.5px] text-ink-1">{children}</dd>
    </div>
  );
}

function IconLink({ href, label, children, download, internal }: { href: string; label: string; children: ReactNode; download?: string; internal?: boolean }) {
  const cls = "grid h-10 w-10 place-items-center rounded-full text-ink-3 transition-colors hover:bg-white/5 hover:text-ink-1 focus-visible:text-ink-1";
  if (internal) {
    return (
      <Link href={href} className={cls} aria-label={label} title={label}>
        {children}
      </Link>
    );
  }
  return (
    <a href={href} className={cls} aria-label={label} title={label} target={download ? undefined : "_blank"} rel="noreferrer" download={download}>
      {children}
    </a>
  );
}

type Filter = "all" | "failed" | "passed";

/**
 * Gallery of QA recordings with a pass/fail summary and a result filter. Renders a designed empty
 * state when there are none (or `null` = orchestrator unreachable).
 */
export function RecordingGallery({
  assets,
  className,
  gridClassName = "sm:grid-cols-2 xl:grid-cols-3",
  showMission,
  emptyClassName,
}: {
  assets: Asset[] | null;
  className?: string;
  gridClassName?: string;
  showMission?: boolean;
  emptyClassName?: string;
}) {
  const { t, f } = useI18n();
  const [filter, setFilter] = useState<Filter>("all");
  const videos = useMemo(() => (assets ?? []).filter((a) => a.kind === "video"), [assets]);
  const failed = videos.filter((a) => isFailure(outcomeOf(a))).length;
  const passed = videos.filter((a) => outcomeOf(a) === "passed").length;
  const shown = videos.filter((a) => (filter === "all" ? true : filter === "failed" ? isFailure(outcomeOf(a)) : outcomeOf(a) === "passed"));

  if (assets === null) {
    return <EmptyState className={emptyClassName} icon={<Clapperboard className="h-5 w-5" />} title={t("state.orchestratorDown")} hint={t("state.orchestratorDownHint")} />;
  }
  if (videos.length === 0) {
    return <EmptyState className={emptyClassName} icon={<Clapperboard className="h-5 w-5" />} title={t("runs:rec.empty")} hint={t("runs:rec.emptyHint")} />;
  }

  return (
    <div className={className}>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2 text-[12.5px] text-ink-3">
          <span className="rounded-full bg-surface-3 px-2 py-0.5 text-[11.5px] tabular text-ink-1">{t("runs:rec.count", { count: videos.length })}</span>
          <span>{t("runs:rec.summary", { passed: f.number(passed), failed: f.number(failed) })}</span>
        </div>
        {failed > 0 && passed > 0 && (
          <Segmented
            value={filter}
            onChange={setFilter}
            items={[
              { value: "all", label: t("runs:rec.filterAll") },
              { value: "failed", label: t("runs:rec.filterFailed") },
              { value: "passed", label: t("runs:rec.filterPassed") },
            ]}
          />
        )}
      </div>
      {shown.length === 0 ? (
        <EmptyState icon={<Film className="h-5 w-5" />} title={t("runs:rec.noMatch")} />
      ) : (
        <div className={cn("grid gap-4", gridClassName)}>
          {shown.map((a, i) => (
            <RecordingPlayer key={a.id} asset={a} index={i} showMission={showMission} />
          ))}
        </div>
      )}
    </div>
  );
}
