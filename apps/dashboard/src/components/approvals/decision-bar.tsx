"use client";

import { Check, CornerDownLeft, Loader2, Plus, X } from "lucide-react";
import { forwardRef, useEffect, useState } from "react";
import { useI18n } from "@/i18n/client";
import type { MessageKey } from "@/i18n/translator";
import { Button, Kbd, cn } from "../ui/primitives";

const CHIPS: MessageKey[] = ["approvals:chip.specific", "approvals:chip.measurable", "approvals:chip.scope", "approvals:chip.sources", "approvals:chip.risks", "approvals:chip.user"];

/** Sticky decision surface: guidance note (required to reject), quick-insert chips, budget amount, approve / reject. */
export const DecisionBar = forwardRef<
  HTMLTextAreaElement,
  {
    note: string;
    onNoteChange: (v: string) => void;
    isBudget: boolean;
    amount: string;
    onAmountChange: (v: string) => void;
    busy: boolean;
    noteMissing: boolean;
    amountInvalid: boolean;
    onApprove: () => void;
    onReject: () => void;
    /** An escalation with unresolved blocking issues: "send back to fix" leads, accepting asks to confirm. A failed review (belowBar) cannot be accepted. */
    escalation?: { issues: number; confirming: boolean; onCancel: () => void; belowBar?: boolean };
  }
>(function DecisionBar({ note, onNoteChange, isBudget, amount, onAmountChange, busy, noteMissing, amountInvalid, onApprove, onReject, escalation }, ref) {
  const { t, f } = useI18n();
  const [focused, setFocused] = useState(false);
  const [isMac, setIsMac] = useState(false);
  useEffect(() => setIsMac(/Mac|iPhone|iPad/.test(navigator.platform)), []);
  const amountNum = Number(amount);

  const insert = (key: MessageKey) => {
    const text = t(key);
    const base = note.trimEnd();
    onNoteChange(base ? `${base}${/[.!?。]$/.test(base) ? "" : "."} ${text}.` : `${text}.`);
    requestAnimationFrame(() => {
      const el = (ref as React.RefObject<HTMLTextAreaElement | null>)?.current;
      if (el) {
        el.focus();
        el.setSelectionRange(el.value.length, el.value.length);
      }
    });
  };

  return (
    <div className="sticky bottom-0 z-20 border-t border-line-strong bg-surface-1 px-4 pb-[max(env(safe-area-inset-bottom),12px)] pt-3 sm:px-6">
      <div className="pointer-events-none absolute inset-x-0 -top-8 h-8 bg-gradient-to-t from-surface-1/80 to-transparent" aria-hidden />
      <label className="sr-only" htmlFor="approval-note">{t("approvals:decision.noteLabel")}</label>
      <textarea
        id="approval-note"
        ref={ref}
        value={note}
        onChange={(e) => onNoteChange(e.target.value)}
        onKeyDown={(e) => {
          if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
            e.preventDefault();
            onReject();
          } else if (e.key === "Escape") {
            e.currentTarget.blur();
          }
        }}
        rows={focused || note ? 3 : 1}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        placeholder={t("approvals:decision.notePlaceholder")}
        className={cn(
          "block w-full resize-none rounded-xl border bg-surface-inset px-3.5 py-2.5 text-[14px] leading-relaxed text-ink-1 placeholder:text-ink-4 transition-colors focus:outline-none focus:ring-4",
          noteMissing ? "border-critical/50 focus:ring-critical/15" : "border-line-strong focus:border-accent-line focus:ring-accent-soft",
        )}
      />
      {noteMissing && <p className="mt-1.5 text-[12px] text-critical-ink" role="alert">{t("approvals:decision.noteRequired")}</p>}

      <div className="mt-2 flex items-center gap-1.5 overflow-x-auto pb-1 [scrollbar-width:none]">
        <span className="shrink-0 pe-1 text-[11px] text-ink-4">{t("approvals:decision.suggestions")}</span>
        {CHIPS.map((k) => (
          <button
            key={k}
            type="button"
            onClick={() => insert(k)}
            className="inline-flex h-8 shrink-0 items-center gap-1 rounded-full border border-line bg-ink-1/[0.02] px-2.5 text-[11.5px] text-ink-2 transition-colors hover:border-accent-line hover:bg-accent-soft hover:text-ink-1"
          >
            <Plus className="h-3 w-3 text-ink-4" aria-hidden />
            {t(k)}
          </button>
        ))}
      </div>

      <div className="mt-2.5 flex flex-wrap items-center gap-2">
        {isBudget && (
          <label className="flex items-center gap-2">
            <span className="text-[12px] text-ink-3">{t("approvals:budget.amountLabel")}</span>
            <span className={cn("flex h-10 items-center rounded-xl border bg-surface-inset ps-3", amountInvalid ? "border-critical/50" : "border-line-strong focus-within:border-accent-line")} dir="ltr">
              <span className="text-[13px] text-ink-3">$</span>
              <input
                type="number"
                inputMode="decimal"
                min={0}
                step={1}
                value={amount}
                onChange={(e) => onAmountChange(e.target.value)}
                className="num h-full w-24 bg-transparent px-2 text-[15px] font-semibold text-ink-1 focus:outline-none"
                aria-invalid={amountInvalid}
              />
            </span>
          </label>
        )}
        {amountInvalid && <span className="text-[12px] text-critical-ink">{t("approvals:decision.invalidAmount")}</span>}

        {escalation ? (
          <div className="ms-auto flex w-full flex-wrap items-center justify-end gap-2 sm:w-auto">
            {escalation.belowBar ? (
              <>
                <span className="text-[12.5px] text-ink-2">{t("approvals:escalation.belowBarShort")}</span>
                <Button variant="primary" onClick={onReject} disabled={busy} className="h-11 flex-1 sm:h-10 sm:flex-none">
                  {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <CornerDownLeft className="h-4 w-4 rtl:-scale-x-100" />}
                  {t("approvals:escalation.sendBack")}
                </Button>
              </>
            ) : escalation.confirming ? (
              <>
                <span className="text-[12.5px] text-critical-ink" role="alert">{t("approvals:escalation.confirmAccept")}</span>
                <Button variant="ghost" onClick={escalation.onCancel} disabled={busy} className="h-10">
                  {t("approvals:escalation.cancel")}
                </Button>
                <Button variant="danger" onClick={onApprove} disabled={busy} className="h-10">
                  {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
                  {t("approvals:escalation.confirmYes")}
                </Button>
              </>
            ) : (
              <>
                <Button variant="ghost" onClick={onApprove} disabled={busy} className="h-11 flex-1 text-ink-3 sm:h-10 sm:flex-none">
                  {t("approvals:escalation.accept", { count: escalation.issues })}
                </Button>
                <Button variant="primary" onClick={onReject} disabled={busy} className="h-11 flex-1 sm:h-10 sm:flex-none">
                  {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <CornerDownLeft className="h-4 w-4 rtl:-scale-x-100" />}
                  {t("approvals:escalation.sendBack")}
                </Button>
              </>
            )}
          </div>
        ) : (
        <div className="ms-auto flex w-full gap-2 sm:w-auto">
          <Button variant="danger" onClick={onReject} disabled={busy} className="h-11 flex-1 sm:h-10 sm:flex-none">
            <X className="h-4 w-4" />
            {t("action.reject")}
            <span className="hidden items-center gap-0.5 lg:inline-flex">
              {note.trim() ? (
                <>
                  <Kbd>{isMac ? "⌘" : "Ctrl"}</Kbd>
                  <Kbd><CornerDownLeft className="h-2.5 w-2.5 rtl:-scale-x-100" /></Kbd>
                </>
              ) : (
                <Kbd>R</Kbd>
              )}
            </span>
          </Button>
          <Button variant="primary" onClick={onApprove} disabled={busy || amountInvalid} className="h-11 flex-1 sm:h-10 sm:flex-none">
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
            {busy ? t("approvals:decision.deciding") : isBudget && amountNum > 0 ? t("approvals:decision.approveAmount", { amount: f.usd(amountNum) }) : t("action.approve")}
            <Kbd className="hidden border-black/20 bg-black/10 text-accent-ink lg:inline-flex">A</Kbd>
          </Button>
        </div>
        )}
      </div>
      {escalation && !escalation.confirming && <p className="mt-1.5 text-end text-[11.5px] text-ink-4">{t("approvals:escalation.sendBackHint")}</p>}
    </div>
  );
});
