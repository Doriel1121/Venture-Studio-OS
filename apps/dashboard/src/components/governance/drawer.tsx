"use client";

import { X } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useI18n } from "@/i18n/client";

/** Side drawer that slides in from the inline end (right in LTR, left in RTL); full screen on phones. */
export function Drawer({ open, onClose, title, header, children, footer }: { open: boolean; onClose: () => void; title: string; header?: ReactNode; children: ReactNode; footer?: ReactNode }) {
  const { t, dir } = useI18n();
  const [mounted, setMounted] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const id = useId();
  useEffect(() => setMounted(true), []);
  useEffect(() => {
    if (!open) return;
    const prev = document.activeElement as HTMLElement | null;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !document.querySelector('[role="dialog"][aria-modal="true"]:not([data-drawer])') && onClose();
    document.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    requestAnimationFrame(() => ref.current?.focus());
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = "";
      prev?.focus?.();
    };
  }, [open, onClose]);
  if (!mounted) return null;
  const off = dir === "rtl" ? "-100%" : "100%";
  return createPortal(
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-50">
          <motion.div className="absolute inset-0 bg-black/55 backdrop-blur-sm" onClick={onClose} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} />
          <motion.div
            ref={ref}
            tabIndex={-1}
            role="dialog"
            data-drawer
            aria-modal="true"
            aria-labelledby={id}
            className="panel absolute inset-y-0 end-0 flex w-full flex-col overflow-hidden rounded-none border-y-0 border-e-0 outline-none sm:max-w-2xl sm:rounded-s-[var(--radius-panel)]"
            initial={{ x: off }}
            animate={{ x: 0 }}
            exit={{ x: off }}
            transition={{ type: "spring", damping: 32, stiffness: 320 }}
          >
            <div className="flex items-start gap-3 border-b border-line px-5 py-4 sm:px-6">
              <div className="min-w-0 flex-1">
                <h2 id={id} className="sr-only">
                  {title}
                </h2>
                {header}
              </div>
              <button onClick={onClose} className="grid h-10 w-10 shrink-0 place-items-center rounded-full text-ink-3 hover:bg-white/5 hover:text-ink-1" aria-label={t("action.close")}>
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5 sm:px-6">{children}</div>
            {footer && <div className="border-t border-line bg-surface-inset/50 px-5 py-4 pb-[max(1rem,env(safe-area-inset-bottom))] sm:px-6">{footer}</div>}
          </motion.div>
        </div>
      )}
    </AnimatePresence>,
    document.body,
  );
}

/** Pretty JSON, always LTR (it is code). */
export function JsonBlock({ value, className }: { value: unknown; className?: string }) {
  return (
    <pre dir="ltr" className={"max-h-80 overflow-auto whitespace-pre-wrap break-words rounded-xl border border-line bg-surface-inset px-3.5 py-3 text-start font-mono text-[12px] leading-relaxed text-ink-2 " + (className ?? "")}>
      {JSON.stringify(value, null, 2)}
    </pre>
  );
}
