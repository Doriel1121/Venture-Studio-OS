"use client";

import { AnimatePresence, motion } from "motion/react";
import { X } from "lucide-react";
import { createContext, useCallback, useContext, useEffect, useId, useRef, useState, type ComponentProps, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { cn } from "./primitives";

// ─── Dialog (centered on desktop, bottom sheet on mobile) ────────────────────

export function Dialog({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  size = "md",
}: {
  open: boolean;
  onClose: () => void;
  title?: ReactNode;
  description?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  size?: "sm" | "md" | "lg" | "xl";
}) {
  const ref = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  useEffect(() => {
    if (!open) return;
    const prev = document.activeElement as HTMLElement | null;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    requestAnimationFrame(() => ref.current?.querySelector<HTMLElement>("input,textarea,select,button[data-autofocus]")?.focus());
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = "";
      prev?.focus?.();
    };
  }, [open, onClose]);

  const widths = { sm: "sm:max-w-md", md: "sm:max-w-lg", lg: "sm:max-w-2xl", xl: "sm:max-w-4xl" };
  if (!mounted) return null;
  return createPortal(
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-6">
          <motion.div className="absolute inset-0 bg-[var(--scrim)]" onClick={onClose} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} />
          <motion.div
            ref={ref}
            role="dialog"
            aria-modal="true"
            aria-labelledby={title ? titleId : undefined}
            className={cn("panel relative flex max-h-[calc(92dvh/var(--z))] w-full flex-col overflow-hidden rounded-b-none shadow-[var(--shadow-pop)] sm:rounded-[28px]", widths[size])}
            initial={{ opacity: 0, y: 40, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 24, scale: 0.97 }}
            transition={{ type: "spring", damping: 26, stiffness: 300 }}
          >
            <div className="mx-auto mt-2.5 h-1 w-10 rounded-full bg-line-strong sm:hidden" aria-hidden />
            {(title || description) && (
              <div className="flex items-start justify-between gap-4 px-6 pt-5">
                <div>
                  {title && <h2 id={titleId} className="font-display text-[20px] font-semibold tracking-[-0.02em] text-ink-1">{title}</h2>}
                  {description && <p className="mt-1 text-[13.5px] leading-relaxed text-ink-3">{description}</p>}
                </div>
                <button onClick={onClose} className="rounded-full bg-surface-2 p-2 text-ink-3 transition-colors hover:bg-surface-3 hover:text-ink-1" aria-label="Close">
                  <X className="h-4 w-4" />
                </button>
              </div>
            )}
            <div className="flex-1 overflow-y-auto px-6 py-5">{children}</div>
            {footer && <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line px-6 py-4">{footer}</div>}
          </motion.div>
        </div>
      )}
    </AnimatePresence>,
    document.body,
  );
}

// ─── Tabs with a sliding indicator ───────────────────────────────────────────

export function Tabs<T extends string>({
  value,
  onChange,
  items,
  className,
}: {
  value: T;
  onChange: (v: T) => void;
  items: Array<{ value: T; label: ReactNode; count?: number }>;
  className?: string;
}) {
  const id = useId();
  return (
    <div role="tablist" className={cn("relative flex w-fit max-w-full gap-1 overflow-x-auto rounded-full bg-surface-2 p-1", className)}>
      {items.map((it) => {
        const active = it.value === value;
        return (
          <button
            key={it.value}
            role="tab"
            aria-selected={active}
            onClick={() => onChange(it.value)}
            className={cn("relative flex shrink-0 items-center gap-2 rounded-full px-4 py-1.5 text-[13.5px] font-medium transition-colors", active ? "text-ink-1" : "text-ink-3 hover:text-ink-1")}
          >
            {active && <motion.span layoutId={`tab-${id}`} className="absolute inset-0 rounded-full bg-surface-1 shadow-[var(--shadow-sm)] ring-1 ring-line" transition={{ type: "spring", damping: 28, stiffness: 380 }} />}
            <span className="relative">{it.label}</span>
            {it.count !== undefined && <span className={cn("relative rounded-full px-1.5 text-[10.5px] tabular", active ? "bg-lime text-accent-ink" : "bg-surface-3 text-ink-2")}>{it.count}</span>}
          </button>
        );
      })}
    </div>
  );
}

export function Segmented<T extends string>({ value, onChange, items, className }: { value: T; onChange: (v: T) => void; items: Array<{ value: T; label: ReactNode }>; className?: string }) {
  const id = useId();
  return (
    <div className={cn("inline-flex rounded-full bg-surface-2 p-1", className)}>
      {items.map((it) => (
        <button
          key={it.value}
          onClick={() => onChange(it.value)}
          className={cn("relative rounded-full px-3 py-1 text-[12.5px] transition-colors", it.value === value ? "text-ink-1" : "text-ink-3 hover:text-ink-2")}
        >
          {it.value === value && <motion.span layoutId={`seg-${id}`} className="absolute inset-0 rounded-full bg-surface-1 shadow-[var(--shadow-sm)] ring-1 ring-line" transition={{ type: "spring", damping: 28, stiffness: 380 }} />}
          <span className="relative">{it.label}</span>
        </button>
      ))}
    </div>
  );
}

// ─── Form fields ─────────────────────────────────────────────────────────────

const FIELD =
  "w-full rounded-[14px] border border-transparent bg-surface-2 px-3.5 text-[14px] text-ink-1 placeholder:text-ink-4 transition-[background-color,border-color,box-shadow] duration-200 hover:bg-surface-3/70 focus:border-accent-line focus:bg-surface-1 focus:outline-none focus:ring-4 focus:ring-accent-soft";

export function Field({ label, hint, children, className }: { label: ReactNode; hint?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <label className={cn("block", className)}>
      <span className="mb-1.5 block text-[12.5px] font-medium text-ink-2">{label}</span>
      {children}
      {hint && <span className="mt-1.5 block text-[12px] leading-relaxed text-ink-3">{hint}</span>}
    </label>
  );
}
export function Input({ className, ...p }: ComponentProps<"input">) {
  return <input className={cn(FIELD, "h-10", className)} {...p} />;
}
export function Textarea({ className, ...p }: ComponentProps<"textarea">) {
  return <textarea className={cn(FIELD, "min-h-24 py-2.5 leading-relaxed", className)} {...p} />;
}
export function Select({ className, ...p }: ComponentProps<"select">) {
  return <select className={cn(FIELD, "h-10 appearance-none", className)} {...p} />;
}
export function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: ReactNode }) {
  return (
    <button type="button" role="switch" aria-checked={checked} onClick={() => onChange(!checked)} className="flex items-center gap-3 text-[13.5px] text-ink-2">
      <span className={cn("relative h-6 w-10 rounded-full transition-colors duration-300", checked ? "bg-lime" : "bg-surface-3")}>
        <span className={cn("absolute top-0.5 h-5 w-5 rounded-full bg-white shadow-[var(--shadow-sm)] transition-all duration-300 ease-[cubic-bezier(0.34,1.4,0.64,1)]", checked ? "start-[18px]" : "start-0.5")} />
      </span>
      {label}
    </button>
  );
}

// ─── Toasts ──────────────────────────────────────────────────────────────────

interface Toast {
  id: number;
  title: ReactNode;
  body?: ReactNode;
  tone?: "default" | "good" | "warning" | "critical";
  icon?: ReactNode;
  action?: ReactNode;
}
const ToastContext = createContext<(t: Omit<Toast, "id">) => void>(() => {});
export const useToast = () => useContext(ToastContext);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const push = useCallback((t: Omit<Toast, "id">) => {
    const id = Date.now() + Math.random();
    setToasts((prev) => [...prev.slice(-3), { ...t, id }]);
    setTimeout(() => setToasts((prev) => prev.filter((x) => x.id !== id)), 6500);
  }, []);
  const tones = { default: "var(--accent)", good: "var(--good-ink)", warning: "var(--warning)", critical: "var(--critical-ink)" };
  return (
    <ToastContext.Provider value={push}>
      {children}
      <div className="pointer-events-none fixed inset-x-3 bottom-24 z-[70] flex flex-col items-center gap-2 sm:inset-x-auto sm:bottom-6 sm:end-6 sm:items-end">
        <AnimatePresence>
          {toasts.map((t) => (
            <motion.div
              key={t.id}
              layout
              initial={{ opacity: 0, y: 16, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, x: 40 }}
              className="panel pointer-events-auto flex w-full max-w-sm items-start gap-3 rounded-[20px] px-4 py-3.5 shadow-[var(--shadow-pop)]"
            >
              <span className="mt-1 h-2 w-2 shrink-0 rounded-full" style={{ background: tones[t.tone ?? "default"] }} />
              <div className="min-w-0 flex-1">
                <div className="text-[13.5px] font-medium text-ink-1">{t.title}</div>
                {t.body && <div className="mt-0.5 line-clamp-2 text-[12.5px] text-ink-3">{t.body}</div>}
                {t.action && <div className="mt-2">{t.action}</div>}
              </div>
            </motion.div>
          ))}
        </AnimatePresence>
      </div>
    </ToastContext.Provider>
  );
}
