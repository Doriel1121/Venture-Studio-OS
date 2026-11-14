"use client";

import { AlertTriangle, ArrowLeft, ArrowUpRight, CheckCircle2, ChevronDown, ChevronUp, CircleDollarSign, GitPullRequest, Sparkle, XCircle } from "lucide-react";
import Link from "next/link";
import { motion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { useI18n } from "@/i18n/client";
import type { MessageKey } from "@/i18n/translator";
import { AGENT_META } from "@/lib/agents";
import type { AgentInfo, Approval, Task } from "@/lib/types";
import { AgentAvatar, RelativeTime, StatusPill } from "../ui/domain";
import { Button, EmptyState, cn } from "../ui/primitives";
import { attemptsOf, formatDuration, isEscalation, TypeChip } from "./approval-meta";
import { ActionRiskPanel } from "./action-panel";
import { ArtifactPanel } from "./artifact-panel";
import { CriticCard } from "./critic-card";
import { DecisionBar } from "./decision-bar";

const rise = (i: number) => ({ initial: { opacity: 0, y: 12 }, animate: { opacity: 1, y: 0 }, transition: { delay: 0.04 * i, duration: 0.5, ease: [0.22, 1, 0.36, 1] as const } });

export const isTyping = (e: KeyboardEvent) =>
  e.target instanceof HTMLElement && (e.target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(e.target.tagName));
export const dialogOpen = () => !!document.querySelector('[role="dialog"]');

export function ApprovalDetail({
  approval: a,
  task,
  agent,
  onDecide,
  busy,
  onBack,
  position,
  onPrev,
  onNext,
}: {
  approval: Approval;
  task: Task | null;
  agent: AgentInfo | undefined;
  onDecide: (decision: "approved" | "rejected", note: string, amountUsd?: number) => void;
  busy: boolean;
  onBack: () => void;
  position: { index: number; total: number } | null;
  onPrev: (() => void) | null;
  onNext: (() => void) | null;
}) {
  const { t, f, locale } = useI18n();
  const pending = a.status === "pending";
  const isBudget = a.type === "budget";
  const escalated = isEscalation(a);
  const attempts = attemptsOf(a, task);
  const p = a.payload ?? {};
  const belowBar = escalated && p.review?.passed === false;
  const noteRef = useRef<HTMLTextAreaElement>(null);
  const [note, setNote] = useState("");
  const [noteMissing, setNoteMissing] = useState(false);
  const [amount, setAmount] = useState(a.amountUsd !== null ? String(a.amountUsd) : "");
  const [expanded, setExpanded] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const amountNum = Number(amount);
  const amountInvalid = isBudget && pending && !(amountNum > 0);
  const artifactLabel = agent ? t(`artifact.${agent.artifactType}` as MessageKey) : t(`approval.${a.type}` as MessageKey);
  // An escalation still has blocking issues: sending it back to fix them is the default, accepting needs a confirmation.
  const issues = escalated ? [...new Set([...(p.review?.blockingIssues ?? []), ...(p.review?.requiredChanges ?? [])])] : [];
  const [confirmAccept, setConfirmAccept] = useState(false);

  const approve = () => {
    if (busy || amountInvalid || belowBar) return;
    if (issues.length && !confirmAccept) {
      setConfirmAccept(true);
      return;
    }
    const acceptNote = issues.length && !note.trim() ? t("approvals:escalation.acceptNote", { count: issues.length }) : note.trim();
    onDecide("approved", acceptNote, isBudget ? amountNum : undefined);
  };
  const reject = () => {
    if (busy) return;
    // Sending an escalation back needs no typing: the reviewer's issues are the guidance.
    const text = note.trim() || (issues.length ? `${t("approvals:escalation.defaultNote")}\n${issues.map((i) => `- ${i}`).join("\n")}` : "");
    if (!text) {
      setNoteMissing(true);
      noteRef.current?.focus();
      return;
    }
    onDecide("rejected", text);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isTyping(e) || e.metaKey || e.ctrlKey || e.altKey || dialogOpen()) return;
      const k = e.key.toLowerCase();
      if (k === "a" && pending) {
        e.preventDefault();
        approve();
      } else if (k === "r" && pending) {
        e.preventDefault();
        noteRef.current?.focus();
        noteRef.current?.scrollIntoView({ block: "nearest" });
      } else if (k === "e" && p.markdown) {
        e.preventDefault();
        setExpanded((v) => !v);
      } else if (k === "f" && p.markdown) {
        e.preventDefault();
        setFullscreen(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto">
        {/* Toolbar */}
        <div className="sticky top-0 z-20 flex items-center gap-2 border-b border-line bg-surface-1 px-3 py-2.5 sm:px-5">
          <Button variant="ghost" size="sm" onClick={onBack} className="h-10 lg:hidden">
            <ArrowLeft className="h-4 w-4 rtl:-scale-x-100" />
            {t("approvals:back")}
          </Button>
          {position && (
            <div className="flex items-center gap-1">
              <Button variant="ghost" size="icon" onClick={onPrev ?? undefined} disabled={!onPrev} aria-label={t("approvals:prev")} className="h-10 w-10 lg:h-8 lg:w-8">
                <ChevronUp className="h-4 w-4" />
              </Button>
              <Button variant="ghost" size="icon" onClick={onNext ?? undefined} disabled={!onNext} aria-label={t("approvals:next")} className="h-10 w-10 lg:h-8 lg:w-8">
                <ChevronDown className="h-4 w-4" />
              </Button>
              <span className="tabular hidden text-[12px] text-ink-3 sm:inline">{t("approvals:position", { index: position.index, total: position.total })}</span>
            </div>
          )}
          <div className="ms-auto flex items-center gap-1">
            {a.runId && (
              <Link href={`/runs/${a.runId}`} className="inline-flex h-10 items-center gap-1 rounded-full px-3 text-[12.5px] text-ink-3 transition-colors hover:bg-ink-1/[0.05] hover:text-ink-1 lg:h-8">
                {t("approvals:detail.openRun")}
                <ArrowUpRight className="h-3.5 w-3.5 rtl:-scale-x-100" />
              </Link>
            )}
            <Link href={`/ventures/${a.productId}`} className="hidden h-8 items-center gap-1 rounded-full px-3 text-[12.5px] text-ink-3 transition-colors hover:bg-ink-1/[0.05] hover:text-ink-1 sm:inline-flex">
              {t("approvals:detail.openVenture")}
              <ArrowUpRight className="h-3.5 w-3.5 rtl:-scale-x-100" />
            </Link>
          </div>
        </div>

        <div className="space-y-5 px-4 py-5 sm:px-6 sm:py-6">
          {/* Header */}
          <motion.header {...rise(0)}>
            <div className="flex flex-wrap items-center gap-2">
              <TypeChip type={a.type} />
              <StatusPill status={a.status} />
            </div>
            <h2 dir="auto" className="mt-3 text-start font-display text-[22px] font-medium leading-tight tracking-tight text-ink-1 sm:text-[26px]">{a.title}</h2>
            <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-3">
              <div className="flex items-center gap-3">
                <AgentAvatar role={a.requestedBy} size={40} />
                <div className="leading-tight">
                  <div className="text-[11px] text-ink-3">{t("approvals:detail.requestedBy")}</div>
                  <div className="mt-0.5 text-[13.5px] font-medium text-ink-1">
                    {t(`agent.${a.requestedBy}` as MessageKey)} <span className="font-normal text-ink-3">· {t(`agentTitle.${a.requestedBy}` as MessageKey)}</span>
                  </div>
                </div>
              </div>
              <span className="hidden h-8 w-px bg-line sm:block" aria-hidden />
              <div className="leading-tight">
                <div className="text-[11px] text-ink-3">{t("approvals:group.venture")}</div>
                <Link href={`/ventures/${a.productId}`} className="mt-0.5 block text-[13.5px] text-ink-1 hover:text-accent">{a.productName ?? "—"}</Link>
              </div>
              <span className="hidden h-8 w-px bg-line sm:block" aria-hidden />
              <div className="leading-tight">
                <div className="text-[11px] text-ink-3">{t("approvals:detail.requested")}</div>
                <div className="mt-0.5 text-[13.5px] text-ink-1">
                  <RelativeTime date={a.createdAt} className="text-ink-1" /> <span className="text-ink-3">· {f.dateTime(a.createdAt)}</span>
                </div>
              </div>
            </div>
          </motion.header>

          {escalated && (
            <motion.div {...rise(1)} role="note" className="flex gap-3 rounded-2xl border border-critical/35 bg-critical/10 p-4">
              <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-critical-ink" aria-hidden />
              <div>
                <div className="text-[14px] font-medium text-ink-1">{t("approvals:escalation.title")}</div>
                <p className="mt-1 text-[13.5px] leading-relaxed text-ink-2">
                  {belowBar ? t("approvals:escalation.belowBar") : attempts ? t("approvals:escalationBody", { count: attempts }) : t("approvals:escalation.generic")}
                </p>
                {issues.length > 0 && (
                  <div className="mt-3">
                    <div className="text-[12.5px] font-medium text-critical-ink">{t("approvals:escalation.issuesTitle", { count: issues.length })}</div>
                    <ul className="mt-1.5 space-y-1">
                      {issues.slice(0, 8).map((issue, i) => (
                        <li key={i} dir="auto" className="flex gap-2 text-[12.5px] leading-snug text-ink-1">
                          <span className="mt-[6px] h-1.5 w-1.5 shrink-0 rounded-full bg-critical-ink" aria-hidden />
                          <span className="min-w-0 break-words">{issue}</span>
                        </li>
                      ))}
                    </ul>
                    {issues.length > 8 && <div className="mt-1 text-[12px] text-ink-3">{t("approvals:escalation.more", { count: issues.length - 8 })}</div>}
                  </div>
                )}
              </div>
            </motion.div>
          )}

          {isBudget && (
            <motion.section {...rise(1)} className="panel ring-glow overflow-hidden p-5 sm:p-6">
              <div className="relative">
                <div className="eyebrow flex items-center gap-1.5">
                  <CircleDollarSign className="h-3.5 w-3.5 text-warning" aria-hidden />
                  {t("approvals:budget.eyebrow")}
                </div>
                <div className="mt-3 text-[12px] text-ink-3">{t("approvals:budget.requested")}</div>
                <div className="num mt-1 text-[44px] font-semibold leading-none text-ink-1 sm:text-[56px]">{f.usd(pending && amountNum > 0 ? amountNum : (a.amountUsd ?? 0))}</div>
                {pending && a.amountUsd !== null && amountNum > 0 && amountNum !== a.amountUsd && (
                  <div className="mt-2 text-[12.5px] text-ink-3">{t("approvals:budget.adjusted", { amount: f.usd(a.amountUsd) })}</div>
                )}
                {p.scope && <div className="mt-4 text-[14px] font-medium text-ink-1">{t(p.scope === "run" ? "approvals:budget.scope.run" : "approvals:budget.scope.product")}</div>}
                {p.reason && (
                  <p className="mt-1 text-[13px] leading-relaxed text-ink-2">
                    <span className="text-ink-3">{t("approvals:budget.reason")}: </span>
                    <span dir="ltr">{p.reason}</span>
                  </p>
                )}
                <p className="mt-3 text-[13px] leading-relaxed text-ink-3">{t(a.taskId === null ? "approvals:budget.stopHint" : "approvals:budget.campaignHint")}</p>
              </div>
            </motion.section>
          )}

          {(a.summary || (p.highlights?.length ?? 0) > 0) && (
            <motion.section {...rise(2)} className="panel p-5 sm:p-6">
              {a.summary && (
                <>
                  <div className="eyebrow mb-2">{t("approvals:detail.summary")}</div>
                  <p dir="auto" className="text-start text-[15px] leading-relaxed text-ink-1">{a.summary}</p>
                </>
              )}
              {p.highlights && p.highlights.length > 0 && (
                <div className={cn(a.summary && "mt-5")}>
                  <div className="eyebrow mb-3">{t("approvals:detail.highlights")}</div>
                  <ul className="grid gap-2 sm:grid-cols-2">
                    {p.highlights.map((h, i) => (
                      <li key={i} className="flex gap-2.5 rounded-xl border border-line bg-surface-inset/60 px-3 py-2.5 text-[13px] leading-relaxed text-ink-1">
                        <Sparkle className="mt-[3px] h-3.5 w-3.5 shrink-0" style={{ color: AGENT_META[a.requestedBy].color }} aria-hidden />
                        <span dir="auto" className="min-w-0">{h}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </motion.section>
          )}

          {a.type === "action" && (
            <motion.div {...rise(2)}>
              <ActionRiskPanel approval={a} />
            </motion.div>
          )}

          {p.workItem && (
            <motion.section {...rise(3)} className="panel flex items-start gap-3 p-5 sm:p-6">
              <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-surface-2 text-ink-2">
                <GitPullRequest className="h-4 w-4" aria-hidden />
              </span>
              <div className="min-w-0">
                <div className="eyebrow">{t("approvals:workItem.eyebrow")}</div>
                <div dir="auto" className="mt-1 text-[15px] font-medium text-ink-1">{p.workItem.title}</div>
                <div className="mt-0.5 font-mono text-[11.5px] text-ink-3" dir="ltr">{p.workItem.id}</div>
              </div>
            </motion.section>
          )}

          {p.review ? (
            <motion.div {...rise(4)}>
              <CriticCard review={p.review} task={task} agent={agent} />
            </motion.div>
          ) : (
            !isBudget && a.type !== "action" && <p className="text-[13px] text-ink-4">{t("approvals:critic.noReview")}</p>
          )}

          {p.markdown && (
            <motion.div {...rise(5)}>
              <ArtifactPanel markdown={p.markdown} label={artifactLabel} expanded={expanded} onExpandedChange={setExpanded} fullscreen={fullscreen} onFullscreenChange={setFullscreen} />
            </motion.div>
          )}

          {!pending && <DecisionRecord a={a} locale={locale} />}
        </div>
      </div>

      {pending && (
        <DecisionBar
          ref={noteRef}
          note={note}
          onNoteChange={(v) => {
            setNote(v);
            if (v.trim()) setNoteMissing(false);
          }}
          isBudget={isBudget}
          amount={amount}
          onAmountChange={setAmount}
          busy={busy}
          noteMissing={noteMissing}
          amountInvalid={amountInvalid}
          onApprove={approve}
          onReject={reject}
          escalation={belowBar || issues.length ? { issues: issues.length, confirming: confirmAccept, onCancel: () => setConfirmAccept(false), belowBar } : undefined}
        />
      )}
    </div>
  );
}

function DecisionRecord({ a, locale }: { a: Approval; locale: string }) {
  const { t, f } = useI18n();
  const approved = a.status === "approved";
  const Icon = approved ? CheckCircle2 : XCircle;
  return (
    <section className={cn("rounded-2xl border p-5 sm:p-6", approved ? "border-good/30 bg-good/[0.06]" : "border-critical/30 bg-critical/[0.06]")}>
      <div className="eyebrow">{t("approvals:record.eyebrow")}</div>
      <div className="mt-3 flex items-center gap-2.5">
        <Icon className={cn("h-5 w-5", approved ? "text-good-ink" : "text-critical-ink")} aria-hidden />
        <span className="text-[15px] font-medium text-ink-1">
          {t(approved ? "approvals:record.approved" : a.status === "rejected" ? "approvals:record.rejected" : "approvals:record.expired")}
        </span>
      </div>
      <div className="mt-4 text-[12px] text-ink-3">{t("approvals:record.note")}</div>
      {a.decisionNote ? (
        <blockquote className="mt-1 border-s-2 border-line-strong ps-3 text-[14px] leading-relaxed text-ink-1">{a.decisionNote}</blockquote>
      ) : (
        <p className="mt-1 text-[13.5px] text-ink-4">{t("approvals:record.noNote")}</p>
      )}
      {a.decidedAt && (
        <div className="mt-4 flex flex-wrap gap-x-4 gap-y-1 text-[12.5px] text-ink-3">
          <span>{t("approvals:record.decidedAt", { time: f.dateTime(a.decidedAt) })}</span>
          <span>{t("approvals:record.waited", { time: formatDuration(locale, a.createdAt, a.decidedAt) })}</span>
        </div>
      )}
    </section>
  );
}

export function DetailSkeleton() {
  return (
    <div className="space-y-5 p-6">
      <div className="flex gap-2">
        <div className="skeleton h-5 w-20" />
        <div className="skeleton h-5 w-24" />
      </div>
      <div className="skeleton h-8 w-3/4" />
      <div className="flex gap-3">
        <div className="skeleton h-10 w-10 rounded-full" />
        <div className="skeleton h-10 w-48" />
      </div>
      <div className="skeleton h-36 w-full" />
      <div className="skeleton h-56 w-full" />
    </div>
  );
}

export function DetailMessage({ title, hint, onBack }: { title: string; hint: string; onBack: () => void }) {
  const { t } = useI18n();
  return (
    <div className="flex h-full flex-col p-4">
      <Button variant="ghost" size="sm" onClick={onBack} className="h-10 self-start lg:hidden">
        <ArrowLeft className="h-4 w-4 rtl:-scale-x-100" />
        {t("approvals:back")}
      </Button>
      <EmptyState className="m-auto w-full max-w-md border-0" title={title} hint={hint} />
    </div>
  );
}
