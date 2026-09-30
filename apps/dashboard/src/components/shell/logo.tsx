/** The studio mark: three nodes on one flowing line — agents handing work along a pipeline. */
export function LogoMark({ size = 30 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden className="shrink-0">
      <rect width="32" height="32" rx="10" fill="var(--lime)" />
      <path d="M8 20.5 C 11 20.5, 12 11.5, 16 11.5 S 21 20.5, 24 20.5" fill="none" stroke="#152005" strokeWidth="2.4" strokeLinecap="round" />
      <circle cx="8" cy="20.5" r="2.6" fill="#152005" />
      <circle cx="16" cy="11.5" r="2.6" fill="#152005" />
      <circle cx="24" cy="20.5" r="2.6" fill="#152005" />
    </svg>
  );
}
