"use client";

import { ChevronDown, Clock3, Maximize2 } from "lucide-react";
import { useMemo, useRef } from "react";
import { useI18n } from "@/i18n/client";
import { Dialog } from "../ui/interactive";
import { Markdown, headingsOf } from "../ui/markdown";
import { Button, Kbd, cn } from "../ui/primitives";
import { readMinutes, scrollToHeading } from "./approval-meta";

/** The agent's full artifact: collapsible inline, with a full-screen reader that has a table of contents. */
export function ArtifactPanel({
  markdown,
  label,
  expanded,
  onExpandedChange,
  fullscreen,
  onFullscreenChange,
}: {
  markdown: string;
  label: string;
  expanded: boolean;
  onExpandedChange: (v: boolean) => void;
  fullscreen: boolean;
  onFullscreenChange: (v: boolean) => void;
}) {
  const { t } = useI18n();
  const inlineRef = useRef<HTMLDivElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const headings = useMemo(() => headingsOf(markdown), [markdown]);
  const h2 = headings.filter((h) => h.level === 2);
  const minutes = readMinutes(markdown);
  const docTitle = /^#\s+(.+)$/m.exec(markdown)?.[1]?.replace(/[*_`]/g, "");

  const jump = (text: string) => {
    onExpandedChange(true);
    requestAnimationFrame(() => scrollToHeading(inlineRef.current, text));
  };

  return (
    <section className="panel">
      <header className="flex flex-wrap items-start justify-between gap-3 px-5 pt-5 sm:px-6">
        <div className="min-w-0">
          <div className="eyebrow mb-1.5">{t("approvals:artifact.eyebrow")} · {label}</div>
          {docTitle && <h3 dir="auto" className="font-display text-[17px] font-medium tracking-tight text-ink-1">{docTitle}</h3>}
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <span className="me-1 inline-flex items-center gap-1.5 text-[11.5px] text-ink-3">
            <Clock3 className="h-3.5 w-3.5" aria-hidden />
            {t("approvals:readTime", { count: minutes })}
          </span>
          <Button variant="ghost" size="sm" onClick={() => onFullscreenChange(true)} aria-label={t("approvals:artifact.fullscreen")} title={t("approvals:artifact.fullscreen")} className="h-10 w-10 px-0 sm:h-8 sm:w-8">
            <Maximize2 className="h-4 w-4" />
          </Button>
        </div>
      </header>

      {h2.length > 2 && (
        <nav aria-label={t("approvals:artifact.contents")} className="mt-3 flex gap-1.5 overflow-x-auto px-5 pb-1 sm:flex-wrap sm:px-6">
          {h2.map((h, i) => (
            <button key={`${h.text}-${i}`} onClick={() => jump(h.text)} className="shrink-0 rounded-full border border-line px-2.5 py-1 text-[11.5px] text-ink-3 transition-colors hover:border-line-strong hover:text-ink-1">
              {h.text}
            </button>
          ))}
        </nav>
      )}

      <div className="relative px-5 pb-5 pt-4 sm:px-6">
        <div ref={inlineRef} dir="auto" className={cn("relative scroll-mt-4", !expanded && "max-h-[420px] overflow-hidden")}>
          <Markdown>{markdown}</Markdown>
          {!expanded && <div className="pointer-events-none absolute inset-x-0 bottom-0 h-40 bg-gradient-to-t from-surface-1 via-surface-1/85 to-transparent" aria-hidden />}
        </div>
        <div className={cn("flex justify-center", expanded ? "mt-4" : "-mt-6 relative")}>
          <Button variant="secondary" size="sm" onClick={() => onExpandedChange(!expanded)} aria-expanded={expanded} className="h-10 sm:h-8">
            <ChevronDown className={cn("h-4 w-4 transition-transform", expanded && "rotate-180")} />
            {expanded ? t("approvals:artifact.collapse") : t("approvals:artifact.expand")}
            <Kbd className="hidden lg:inline-flex">E</Kbd>
          </Button>
        </div>
      </div>

      <Dialog open={fullscreen} onClose={() => onFullscreenChange(false)} size="xl" title={docTitle ?? label} description={`${label} · ${t("approvals:readTime", { count: minutes })}`}>
        <div className="flex gap-8">
          {headings.length > 2 && (
            <nav aria-label={t("approvals:artifact.contents")} className="sticky top-0 hidden max-h-[calc(70dvh/var(--z))] w-52 shrink-0 self-start overflow-y-auto md:block">
              <div className="eyebrow mb-2">{t("approvals:artifact.contents")}</div>
              <ul className="space-y-0.5 border-s border-line">
                {headings.map((h, i) => (
                  <li key={`${h.text}-${i}`}>
                    <button
                      onClick={() => scrollToHeading(dialogRef.current, h.text)}
                      className={cn("block w-full truncate py-1 text-start text-[12.5px] text-ink-3 transition-colors hover:text-ink-1", h.level === 2 ? "ps-3" : "ps-6 text-[12px]")}
                    >
                      {h.text}
                    </button>
                  </li>
                ))}
              </ul>
            </nav>
          )}
          <div ref={dialogRef} dir="auto" className="min-w-0 flex-1">
            <Markdown>{markdown}</Markdown>
          </div>
        </div>
      </Dialog>
    </section>
  );
}
