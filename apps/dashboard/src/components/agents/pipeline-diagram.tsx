"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useI18n } from "@/i18n/client";
import type { MessageKey } from "@/i18n/translator";
import { AGENT_META } from "@/lib/agents";
import type { AgentRole } from "@/lib/types";
import { AgentAvatar } from "../ui/domain";
import { cn } from "../ui/primitives";

type Pt = { x: number; y: number };
interface Layout {
  w: number;
  h: number;
  nodes: Record<AgentRole, Pt>;
  avatar: number;
  critic: number;
  labels: { build: Pt; growth: Pt; review: Pt; release: Pt };
  showTitles: boolean;
}

/** Wide layout: build pipeline in a row, the growth loop below the first hand-off, the critic above all. */
const WIDE: Layout = {
  w: 1000,
  h: 390,
  avatar: 54,
  critic: 58,
  showTitles: true,
  nodes: {
    researcher: { x: 75, y: 190 },
    cpo: { x: 245, y: 190 },
    cdo: { x: 415, y: 190 },
    cto: { x: 585, y: 190 },
    dev: { x: 755, y: 190 },
    devops: { x: 925, y: 190 },
    cmo: { x: 160, y: 318 },
    analyst: { x: 245, y: 62 },
    sre: { x: 755, y: 318 },
    critic: { x: 500, y: 62 },
  },
  labels: { build: { x: 670, y: 212 }, growth: { x: 62, y: 318 }, review: { x: 585, y: 62 }, release: { x: 925, y: 124 } },
};

/** Narrow layout: the build pipeline runs down the page; growth loop and critic sit beside it. */
const TALL: Layout = {
  w: 360,
  h: 690,
  avatar: 44,
  critic: 46,
  showTitles: false,
  nodes: {
    researcher: { x: 100, y: 60 },
    cpo: { x: 100, y: 170 },
    cdo: { x: 100, y: 280 },
    cto: { x: 100, y: 390 },
    dev: { x: 100, y: 500 },
    devops: { x: 100, y: 610 },
    cmo: { x: 262, y: 122 },
    analyst: { x: 262, y: 262 },
    sre: { x: 262, y: 540 },
    critic: { x: 262, y: 420 },
  },
  labels: { build: { x: 30, y: 280 }, growth: { x: 262, y: 30 }, review: { x: 262, y: 355 }, release: { x: 215, y: 610 } },
};

const BUILD: Array<[AgentRole, AgentRole]> = [
  ["researcher", "cpo"],
  ["cpo", "cdo"],
  ["cdo", "cto"],
  ["cto", "dev"],
  ["dev", "devops"],
];
const REVIEWED: AgentRole[] = ["analyst", "researcher", "cpo", "cdo", "cto", "dev", "devops", "cmo", "sre"];

export function PipelineDiagram({ active }: { active: Set<AgentRole> }) {
  return (
    <>
      <div className="hidden sm:block">
        <Diagram layout={WIDE} active={active} />
      </div>
      <div className="mx-auto max-w-[400px] sm:hidden">
        <Diagram layout={TALL} active={active} />
      </div>
    </>
  );
}

function Diagram({ layout, active }: { layout: Layout; active: Set<AgentRole> }) {
  const { t, dir } = useI18n();
  const [motionOk, setMotionOk] = useState(false);
  useEffect(() => setMotionOk(!window.matchMedia("(prefers-reduced-motion: reduce)").matches), []);

  const rtl = dir === "rtl";
  const { w, h } = layout;
  // Mirror the whole diagram in RTL so the flow reads in the locale's direction.
  const P = (p: Pt): Pt => ({ x: rtl ? w - p.x : p.x, y: p.y });
  const n = (r: AgentRole) => P(layout.nodes[r]);
  const id = layout === WIDE ? "w" : "t";

  const line = (a: Pt, b: Pt) => `M${a.x},${a.y} L${b.x},${b.y}`;
  const curve = (a: Pt, b: Pt, bend: number) => {
    const mx = (a.x + b.x) / 2;
    const my = (a.y + b.y) / 2;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy) || 1;
    const c = { x: mx - (dy / len) * bend, y: my + (dx / len) * bend };
    return `M${a.x},${a.y} Q${c.x},${c.y} ${b.x},${b.y}`;
  };
  // Growth loop: CPO → CMO → Researcher (a campaign's results feed the next round of research).
  const bend = (rtl ? -1 : 1) * (layout === WIDE ? 26 : 30);
  const growthOut = curve(n("cpo"), n("cmo"), bend);
  const growthBack = curve(n("cmo"), n("researcher"), bend);

  const pct = (p: Pt) => ({ left: `${(p.x / w) * 100}%`, top: `${(p.y / h) * 100}%` });

  return (
    <div className="relative w-full" style={{ aspectRatio: `${w} / ${h}` }} dir="ltr">
      <svg viewBox={`0 0 ${w} ${h}`} className="absolute inset-0 h-full w-full overflow-visible" aria-hidden>
        <defs>
          {BUILD.map(([a, b]) => {
            const pa = n(a);
            const pb = n(b);
            return (
              <linearGradient key={`${a}${b}`} id={`g-${id}-${a}-${b}`} gradientUnits="userSpaceOnUse" x1={pa.x} y1={pa.y} x2={pb.x} y2={pb.y}>
                <stop offset="0%" stopColor={AGENT_META[a].color} />
                <stop offset="100%" stopColor={AGENT_META[b].color} />
              </linearGradient>
            );
          })}
          <radialGradient id={`halo-${id}`} cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor={AGENT_META.critic.color} stopOpacity="0.22" />
            <stop offset="100%" stopColor={AGENT_META.critic.color} stopOpacity="0" />
          </radialGradient>
        </defs>

        {/* Critic halo + review rays */}
        <circle cx={n("critic").x} cy={n("critic").y} r={layout.critic * 1.6} fill={`url(#halo-${id})`} />
        {REVIEWED.map((r) => (
          <path
            key={`rev-${r}`}
            d={line(n("critic"), n(r))}
            fill="none"
            stroke={AGENT_META.critic.color}
            strokeOpacity={active.has(r) ? 0.75 : 0.3}
            strokeWidth={1}
            strokeDasharray="2 6"
            style={motionOk ? { animation: `dash-flow ${active.has(r) ? 1.4 : 5}s linear infinite` } : undefined}
          />
        ))}

        {/* Growth loop */}
        <path d={growthOut} fill="none" stroke={AGENT_META.cmo.color} strokeWidth={2} strokeOpacity={0.8} strokeLinecap="round" />
        <path d={growthBack} fill="none" stroke={AGENT_META.cmo.color} strokeWidth={2} strokeOpacity={0.55} strokeDasharray="5 6" strokeLinecap="round" style={motionOk ? { animation: "dash-flow 2.6s linear infinite" } : undefined} />

        {/* Revision reviews: the analyst hands repository changes to the product pipeline */}
        <path d={line(n("analyst"), n("cpo"))} fill="none" stroke={AGENT_META.analyst.color} strokeWidth={2} strokeOpacity={active.has("analyst") ? 0.95 : 0.55} strokeDasharray="4 5" strokeLinecap="round" />

        {/* Heal loop: production incidents → Incident Responder → a fix for DevOps to ship */}
        <path d={line(n("sre"), n("devops"))} fill="none" stroke={AGENT_META.sre.color} strokeWidth={2} strokeOpacity={active.has("sre") ? 0.95 : 0.55} strokeDasharray="4 5" strokeLinecap="round" />

        {/* Build hand-offs */}
        {BUILD.map(([a, b]) => {
          const d = line(n(a), n(b));
          const hot = active.has(a) || active.has(b);
          return (
            <g key={`${a}-${b}`}>
              <path d={d} fill="none" stroke={`url(#g-${id}-${a}-${b})`} strokeWidth={hot ? 8 : 6} strokeOpacity={0.1} strokeLinecap="round" />
              <path d={d} fill="none" stroke={`url(#g-${id}-${a}-${b})`} strokeWidth={2} strokeOpacity={hot ? 1 : 0.75} strokeLinecap="round" />
              {motionOk && (
                <circle r={hot ? 3.5 : 2.5} fill={AGENT_META[b].color} opacity={hot ? 1 : 0.7}>
                  <animateMotion dur={hot ? "1.6s" : "3.2s"} repeatCount="indefinite" path={d} />
                </circle>
              )}
            </g>
          );
        })}
        {motionOk && (
          <circle r={2.5} fill={AGENT_META.cmo.color} opacity={0.8}>
            <animateMotion dur="3.6s" repeatCount="indefinite" path={`${growthOut} ${growthBack.replace(/^M[^Q]+/, "")}`} />
          </circle>
        )}
      </svg>

      {/* Section annotations */}
      <Annotation style={pct(P(layout.labels.build))} className={layout === WIDE ? "" : "-rotate-90"}>
        {t("agents:pipeline.build")}
      </Annotation>
      <Annotation style={pct(P(layout.labels.growth))}>{t("agents:pipeline.growth")}</Annotation>
      <Annotation style={pct(P(layout.labels.release))}>{t("agents:pipeline.release")}</Annotation>
      {layout === WIDE ? (
        <span
          className="absolute -translate-y-1/2 whitespace-nowrap text-[11.5px] text-ink-3"
          style={{ ...pct(P(layout.labels.review)), transform: `translate(${rtl ? "-100%" : "0"}, -50%)` }}
        >
          {t("agents:pipeline.review")}
        </span>
      ) : (
        <Annotation style={pct(P(layout.labels.review))}>{t("agents:pipeline.review")}</Annotation>
      )}

      {/* Nodes */}
      {(Object.keys(layout.nodes) as AgentRole[]).map((role) => {
        const size = role === "critic" ? layout.critic : layout.avatar;
        const on = active.has(role);
        return (
          <Link
            key={role}
            href={`#${role}`}
            className="group absolute flex -translate-x-1/2 -translate-y-1/2 flex-col items-center"
            style={pct(n(role))}
            aria-label={t(`agentTitle.${role}` as MessageKey)}
          >
            <span className="transition-transform duration-300 ease-out group-hover:scale-110">
              <AgentAvatar role={role} size={size} active={on} />
            </span>
            <span className="pointer-events-none absolute top-full mt-1.5 flex flex-col items-center whitespace-nowrap rounded-lg bg-[color-mix(in_oklab,var(--surface-1)_80%,transparent)] px-2 py-0.5 text-center backdrop-blur-sm">
              <span className={cn("text-[12px] font-medium text-ink-1 sm:text-[13px]", on && "text-accent")}>{t(`agent.${role}` as MessageKey)}</span>
              {layout.showTitles && <span className="hidden text-[10.5px] text-ink-3 lg:block">{t(`agentTitle.${role}` as MessageKey)}</span>}
            </span>
          </Link>
        );
      })}
    </div>
  );
}

function Annotation({ children, style, className }: { children: string; style: React.CSSProperties; className?: string }) {
  return (
    <span className={cn("eyebrow pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 whitespace-nowrap", className)} style={style}>
      {children}
    </span>
  );
}
