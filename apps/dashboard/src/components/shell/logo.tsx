"use client";

import { useId } from "react";

/** The Observatory mark: an orbit with a single bright node — the studio watching its ventures. */
export function LogoMark({ size = 30 }: { size?: number }) {
  // Unique per instance: a gradient defined inside a hidden (display:none) copy would not render.
  const g = `lm-${useId().replace(/:/g, "")}`;
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden>
      <defs>
        <linearGradient id={g} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="var(--accent)" />
          <stop offset="1" stopColor="var(--accent-2)" />
        </linearGradient>
      </defs>
      <rect x="1" y="1" width="30" height="30" rx="9" fill="var(--surface-2)" stroke="var(--line-strong)" />
      <ellipse cx="16" cy="16" rx="10" ry="5.2" fill="none" stroke={`url(#${g})`} strokeWidth="1.6" transform="rotate(-28 16 16)" />
      <circle cx="16" cy="16" r="3.2" fill={`url(#${g})`} />
      <circle cx="24.4" cy="11.2" r="1.9" fill="var(--ink-1)" />
    </svg>
  );
}
