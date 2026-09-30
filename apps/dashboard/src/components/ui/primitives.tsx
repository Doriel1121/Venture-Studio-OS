import clsx, { type ClassValue } from "clsx";
import Link from "next/link";
import type { ComponentProps, ReactNode } from "react";

export const cn = (...v: ClassValue[]) => clsx(v);

// ─── Button ──────────────────────────────────────────────────────────────────

const BUTTON_BASE =
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-full font-semibold transition-[background-color,color,box-shadow,transform] duration-300 ease-[cubic-bezier(0.34,1.4,0.64,1)] active:scale-[0.96] disabled:opacity-40 disabled:pointer-events-none select-none";
const BUTTON_VARIANTS = {
  primary: "bg-lime text-accent-ink shadow-[var(--shadow-sm)] hover:bg-lime-strong hover:-translate-y-px",
  secondary: "bg-surface-1 text-ink-1 shadow-[var(--shadow-sm)] ring-1 ring-line-strong hover:bg-surface-2",
  ghost: "text-ink-2 hover:text-ink-1 hover:bg-ink-1/[0.05]",
  danger: "bg-critical/10 text-critical-ink hover:bg-critical/15",
  good: "bg-good/10 text-good-ink hover:bg-good/15",
} as const;
const BUTTON_SIZES = { sm: "h-8 px-3 text-[13px]", md: "h-10 px-4 text-sm", lg: "h-12 px-6 text-[15px]", icon: "h-9 w-9" } as const;

type ButtonStyle = { variant?: keyof typeof BUTTON_VARIANTS; size?: keyof typeof BUTTON_SIZES };

export function buttonClass({ variant = "secondary", size = "md" }: ButtonStyle = {}, extra?: string) {
  return cn(BUTTON_BASE, BUTTON_VARIANTS[variant], BUTTON_SIZES[size], extra);
}

export function Button({ variant, size, className, ...props }: ComponentProps<"button"> & ButtonStyle) {
  return <button className={buttonClass({ variant, size }, className)} {...props} />;
}

export function ButtonLink({ variant, size, className, ...props }: ComponentProps<typeof Link> & ButtonStyle) {
  return <Link className={buttonClass({ variant, size }, className)} {...props} />;
}

// ─── Panel ───────────────────────────────────────────────────────────────────

export function Panel({
  eyebrow,
  title,
  action,
  children,
  className,
  bodyClassName,
  glow,
  interactive,
}: {
  eyebrow?: ReactNode;
  title?: ReactNode;
  action?: ReactNode;
  children?: ReactNode;
  className?: string;
  bodyClassName?: string;
  glow?: boolean;
  interactive?: boolean;
}) {
  return (
    <section className={cn("panel", glow && "ring-glow", interactive && "panel-interactive", className)}>
      {(eyebrow || title || action) && (
        <header className="flex items-start justify-between gap-4 px-5 pt-5 sm:px-6 sm:pt-6">
          <div className="min-w-0">
            {eyebrow && <div className="eyebrow mb-1">{eyebrow}</div>}
            {title && <h2 className="font-display text-[18px] font-semibold tracking-[-0.015em] text-ink-1">{title}</h2>}
          </div>
          {action && <div className="shrink-0">{action}</div>}
        </header>
      )}
      <div className={cn("px-5 pb-5 pt-4 sm:px-6", bodyClassName)}>{children}</div>
    </section>
  );
}

// ─── Small pieces ────────────────────────────────────────────────────────────

export function Kbd({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <kbd className={cn("inline-flex h-5 min-w-5 items-center justify-center rounded-md bg-surface-2 px-1.5 font-mono text-[10.5px] text-ink-3 ring-1 ring-line", className)}>
      {children}
    </kbd>
  );
}

export function Chip({ children, className, tone = "neutral" }: { children: ReactNode; className?: string; tone?: "neutral" | "accent" | "good" | "warning" | "critical" }) {
  const tones = {
    neutral: "bg-surface-2 text-ink-2",
    accent: "bg-accent-soft text-ink-1",
    good: "bg-good/10 text-good-ink",
    warning: "bg-warning/12 text-warning-ink",
    critical: "bg-critical/10 text-critical-ink",
  };
  return <span className={cn("inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11.5px] font-medium leading-none", tones[tone], className)}>{children}</span>;
}

export function Divider({ className }: { className?: string }) {
  return <div className={cn("h-px w-full bg-line", className)} />;
}

export function EmptyState({ icon, title, hint, action, className }: { icon?: ReactNode; title: ReactNode; hint?: ReactNode; action?: ReactNode; className?: string }) {
  return (
    <div className={cn("flex flex-col items-center justify-center gap-3 rounded-[20px] bg-surface-2/70 px-6 py-10 text-center", className)}>
      {icon && <div className="grid h-12 w-12 place-items-center rounded-[16px] bg-surface-1 text-ink-3 shadow-[var(--shadow-sm)]">{icon}</div>}
      <div className="text-sm font-medium text-ink-1">{title}</div>
      {hint && <div className="max-w-sm text-[13px] leading-relaxed text-ink-3">{hint}</div>}
      {action}
    </div>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={cn("skeleton", className)} />;
}

/** Meter: fill carries severity; the track is a lighter step of the same hue. */
export function Meter({ value, max, className, tone }: { value: number; max: number; className?: string; tone?: "accent" | "warning" | "critical" }) {
  const ratio = max > 0 ? Math.min(1, value / max) : 0;
  const auto = ratio > 0.9 ? "critical" : ratio > 0.7 ? "warning" : "accent";
  const t = tone ?? auto;
  const color = t === "critical" ? "var(--critical)" : t === "warning" ? "var(--warning)" : "var(--lime)";
  return (
    <div className={cn("h-2 w-full overflow-hidden rounded-full bg-surface-3", className)}>
      <div className="h-full rounded-full transition-[width] duration-700 ease-out" style={{ width: `${ratio * 100}%`, background: color }} />
    </div>
  );
}
