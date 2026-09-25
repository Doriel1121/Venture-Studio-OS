"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { cn } from "../ui/primitives";

/** Measures an element's width so charts render crisp text and 2px lines at any size. */
function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    if (!ref.current) return;
    const ro = new ResizeObserver(([e]) => setWidth(Math.round(e!.contentRect.width)));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);
  return [ref, width] as const;
}

/** Clean axis maximum and ticks: 0 / 25 / 50 / 75 / 100 style. */
export function niceTicks(max: number, count = 4): number[] {
  if (max <= 0) return [0, 1];
  const raw = max / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? raw;
  return Array.from({ length: Math.ceil(max / step) + 1 }, (_, i) => +(i * step).toFixed(10));
}

// ─── Sparkline ───────────────────────────────────────────────────────────────

export function Sparkline({ values, color = "var(--accent)", height = 36, className }: { values: number[]; color?: string; height?: number; className?: string }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const path = useMemo(() => {
    if (values.length < 2 || width === 0) return null;
    const max = Math.max(...values);
    const min = Math.min(...values);
    const span = max - min || 1;
    const pts = values.map((v, i) => [(i / (values.length - 1)) * (width - 4) + 2, height - 3 - ((v - min) / span) * (height - 8)] as const);
    const line = pts.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)},${y.toFixed(1)}`).join("");
    return { line, area: `${line}L${pts.at(-1)![0]},${height}L${pts[0]![0]},${height}Z`, end: pts.at(-1)! };
  }, [values, width, height]);
  return (
    <div ref={ref} className={cn("w-full", className)} style={{ height }} dir="ltr">
      {path && (
        <svg width={width} height={height} aria-hidden>
          <path d={path.area} fill={color} opacity={0.1} />
          <path d={path.line} fill="none" stroke={color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
          <circle cx={path.end[0]} cy={path.end[1]} r={4} fill={color} stroke="var(--surface-1)" strokeWidth={2} />
        </svg>
      )}
    </div>
  );
}

// ─── Area chart with crosshair tooltip ───────────────────────────────────────

export function AreaChart({
  data,
  formatY,
  formatX,
  color = "var(--accent)",
  height = 220,
  label,
}: {
  data: Array<{ x: string; y: number }>;
  formatY: (v: number) => string;
  formatX: (x: string) => string;
  color?: string;
  height?: number;
  label: string;
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const pad = { top: 12, right: 12, bottom: 26, left: 52 };
  const innerW = Math.max(0, width - pad.left - pad.right);
  const innerH = height - pad.top - pad.bottom;
  const ticks = niceTicks(Math.max(...data.map((d) => d.y), 0));
  const yMax = ticks.at(-1) ?? 1;
  const x = (i: number) => pad.left + (data.length <= 1 ? innerW / 2 : (i / (data.length - 1)) * innerW);
  const y = (v: number) => pad.top + innerH - (v / yMax) * innerH;
  const line = data.map((d, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(d.y).toFixed(1)}`).join("");
  const area = data.length ? `${line}L${x(data.length - 1)},${pad.top + innerH}L${x(0)},${pad.top + innerH}Z` : "";
  const labelEvery = Math.max(1, Math.ceil(data.length / Math.max(2, Math.floor(innerW / 80))));

  const onMove = (e: React.PointerEvent<SVGRectElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const rel = (e.clientX - rect.left) / rect.width;
    setHover(Math.max(0, Math.min(data.length - 1, Math.round(rel * (data.length - 1)))));
  };
  const h = hover !== null ? data[hover] : null;

  return (
    <div ref={ref} className="relative w-full" style={{ height }} dir="ltr">
      {width > 0 && (
        <svg width={width} height={height} role="img" aria-label={label}>
          {ticks.map((tk) => (
            <g key={tk}>
              <line x1={pad.left} x2={width - pad.right} y1={y(tk)} y2={y(tk)} stroke="var(--line)" strokeWidth={1} />
              <text x={pad.left - 10} y={y(tk)} dy="0.32em" textAnchor="end" className="fill-ink-3 tabular" fontSize={11}>
                {formatY(tk)}
              </text>
            </g>
          ))}
          <line x1={pad.left} x2={width - pad.right} y1={pad.top + innerH} y2={pad.top + innerH} stroke="var(--line-strong)" />
          {data.map((d, i) =>
            i % labelEvery === 0 || i === data.length - 1 ? (
              <text key={d.x} x={x(i)} y={height - 6} textAnchor="middle" className="fill-ink-3 tabular" fontSize={11}>
                {formatX(d.x)}
              </text>
            ) : null,
          )}
          <path d={area} fill={color} opacity={0.1} />
          <path d={line} fill="none" stroke={color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
          {h && hover !== null && (
            <>
              <line x1={x(hover)} x2={x(hover)} y1={pad.top} y2={pad.top + innerH} stroke="var(--line-strong)" />
              <circle cx={x(hover)} cy={y(h.y)} r={5} fill={color} stroke="var(--surface-1)" strokeWidth={2} />
            </>
          )}
          <rect x={pad.left} y={pad.top} width={innerW} height={innerH} fill="transparent" onPointerMove={onMove} onPointerLeave={() => setHover(null)} />
        </svg>
      )}
      {h && hover !== null && (
        <div
          className="pointer-events-none absolute z-10 rounded-xl border border-line-strong bg-surface-2/95 px-3 py-2 text-[12px] shadow-xl backdrop-blur"
          style={{ left: Math.min(Math.max(x(hover) - 60, 0), width - 130), top: 0 }}
        >
          <div className="text-ink-3">{formatX(h.x)}</div>
          <div className="num text-[14px] font-semibold text-ink-1">{formatY(h.y)}</div>
        </div>
      )}
    </div>
  );
}

// ─── Stacked columns (e.g. daily spend by agent) ─────────────────────────────

export interface StackSeries {
  key: string;
  label: string;
  color: string;
}

export function StackedColumns({
  data,
  series,
  formatY,
  formatX,
  height = 220,
  label,
}: {
  data: Array<{ x: string; values: Record<string, number> }>;
  series: StackSeries[];
  formatY: (v: number) => string;
  formatX: (x: string) => string;
  height?: number;
  label: string;
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const pad = { top: 8, right: 8, bottom: 26, left: 52 };
  const innerW = Math.max(0, width - pad.left - pad.right);
  const innerH = height - pad.top - pad.bottom;
  const totals = data.map((d) => series.reduce((s, se) => s + (d.values[se.key] ?? 0), 0));
  const ticks = niceTicks(Math.max(...totals, 0));
  const yMax = ticks.at(-1) ?? 1;
  const band = data.length ? innerW / data.length : 0;
  const barW = Math.max(2, Math.min(24, band * 0.62));
  const y = (v: number) => pad.top + innerH - (v / yMax) * innerH;
  const labelEvery = Math.max(1, Math.ceil(data.length / Math.max(2, Math.floor(innerW / 70))));
  const active = series.filter((s) => data.some((d) => (d.values[s.key] ?? 0) > 0));

  return (
    <div>
      {active.length >= 2 && <Legend items={active} className="mb-3" />}
      <div ref={ref} className="relative w-full" style={{ height }} dir="ltr">
        {width > 0 && (
          <svg width={width} height={height} role="img" aria-label={label}>
            {ticks.map((tk) => (
              <g key={tk}>
                <line x1={pad.left} x2={width - pad.right} y1={y(tk)} y2={y(tk)} stroke="var(--line)" />
                <text x={pad.left - 10} y={y(tk)} dy="0.32em" textAnchor="end" className="fill-ink-3 tabular" fontSize={11}>
                  {formatY(tk)}
                </text>
              </g>
            ))}
            {data.map((d, i) => {
              const cx = pad.left + band * i + band / 2;
              let acc = 0;
              const segs = series
                .map((s) => ({ s, v: d.values[s.key] ?? 0 }))
                .filter((x) => x.v > 0)
                .map(({ s, v }, j, arr) => {
                  const y0 = y(acc);
                  acc += v;
                  const y1 = y(acc);
                  const isTop = j === arr.length - 1;
                  const h = Math.max(0, y0 - y1 - (isTop ? 0 : 2)); // 2px surface gap between segments
                  return <rect key={s.key} x={cx - barW / 2} y={y1} width={barW} height={h} rx={isTop ? 4 : 0} fill={s.color} opacity={hover === null || hover === i ? 1 : 0.45} />;
                });
              return (
                <g key={d.x}>
                  {segs}
                  {(i % labelEvery === 0 || i === data.length - 1) && (
                    <text x={cx} y={height - 6} textAnchor="middle" className="fill-ink-3 tabular" fontSize={11}>
                      {formatX(d.x)}
                    </text>
                  )}
                  <rect x={cx - band / 2} y={pad.top} width={band} height={innerH} fill="transparent" onPointerEnter={() => setHover(i)} onPointerLeave={() => setHover(null)} />
                </g>
              );
            })}
            <line x1={pad.left} x2={width - pad.right} y1={pad.top + innerH} y2={pad.top + innerH} stroke="var(--line-strong)" />
          </svg>
        )}
        {hover !== null && data[hover] && (
          <div
            className="pointer-events-none absolute z-10 min-w-40 rounded-xl border border-line-strong bg-surface-2/95 px-3 py-2 text-[12px] shadow-xl backdrop-blur"
            style={{ left: Math.min(Math.max(pad.left + band * hover - 70, 0), width - 170), top: 0 }}
          >
            <div className="mb-1 text-ink-3">{formatX(data[hover].x)}</div>
            {series
              .filter((s) => (data[hover]!.values[s.key] ?? 0) > 0)
              .map((s) => (
                <div key={s.key} className="flex items-center justify-between gap-4">
                  <span className="flex items-center gap-1.5 text-ink-2">
                    <span className="h-2 w-2 rounded-sm" style={{ background: s.color }} />
                    {s.label}
                  </span>
                  <span className="tabular text-ink-1">{formatY(data[hover]!.values[s.key] ?? 0)}</span>
                </div>
              ))}
            <div className="mt-1 flex justify-between border-t border-line pt-1 text-ink-1">
              <span>Σ</span>
              <span className="tabular font-medium">{formatY(totals[hover] ?? 0)}</span>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export function Legend({ items, className }: { items: Array<{ key: string; label: string; color: string }>; className?: string }) {
  return (
    <div className={cn("flex flex-wrap gap-x-4 gap-y-1.5", className)}>
      {items.map((i) => (
        <span key={i.key} className="flex items-center gap-1.5 text-[12px] text-ink-2">
          <span className="h-2.5 w-2.5 rounded-[3px]" style={{ background: i.color }} aria-hidden />
          {i.label}
        </span>
      ))}
    </div>
  );
}

// ─── Horizontal bar list ─────────────────────────────────────────────────────

export function BarList({ items, format }: { items: Array<{ key: string; label: ReactNode; value: number; color?: string }>; format: (v: number) => string }) {
  const max = Math.max(...items.map((i) => i.value), 0) || 1;
  return (
    <ul className="space-y-3">
      {items.map((i) => (
        <li key={i.key} className="group">
          <div className="mb-1.5 flex items-center justify-between gap-3 text-[13px]">
            <span className="min-w-0 truncate text-ink-2">{i.label}</span>
            <span className="tabular text-ink-1">{format(i.value)}</span>
          </div>
          <div className="h-2 w-full rounded-full bg-surface-inset">
            <div className="h-full rounded-e-[4px] rounded-s-[1px] transition-[width] duration-700 ease-out" style={{ width: `${(i.value / max) * 100}%`, background: i.color ?? "var(--accent)" }} />
          </div>
        </li>
      ))}
    </ul>
  );
}
