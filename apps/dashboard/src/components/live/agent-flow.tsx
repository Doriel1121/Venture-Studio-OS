"use client";

import { Hand, ShieldCheck } from "lucide-react";
import Link from "next/link";
import { LayoutGroup, motion } from "motion/react";
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useI18n } from "@/i18n/client";
import type { MessageKey } from "@/i18n/translator";
import { AGENT_META } from "@/lib/agents";
import type { AgentRole, Overview } from "@/lib/types";
import { AgentAvatar } from "../ui/domain";
import { cn } from "../ui/primitives";
import { useLive } from "./live-provider";

type FlowState = "working" | "reviewing" | "awaiting" | "idle";
type Box = { x: number; y: number; w: number; h: number };

/** Build order, left to right. The critic is not on the line — it is the quality gate every output branches into. */
const PIPELINE: AgentRole[] = ["researcher", "cpo", "cdo", "cto", "dev", "devops", "cmo"];

const STATE_LABEL: Record<FlowState, MessageKey> = {
  working: "command:orbit.working",
  reviewing: "command:orbit.reviewing",
  awaiting: "command:orbit.awaiting",
  idle: "command:orbit.idle",
};

const r1 = (n: number) => Math.round(n * 10) / 10;

/** Smooth cubic between two cards: horizontal S when they share a row, vertical S when the line wraps. */
function link(a: Box, b: Box): string {
  const sameRow = Math.abs(a.y + a.h / 2 - (b.y + b.h / 2)) < Math.min(a.h, b.h) / 2;
  if (sameRow) {
    const forward = b.x > a.x;
    const x1 = forward ? a.x + a.w : a.x;
    const x2 = forward ? b.x : b.x + b.w;
    const y1 = a.y + a.h / 2;
    const y2 = b.y + b.h / 2;
    const mx = (x1 + x2) / 2;
    return `M${r1(x1)},${r1(y1)} C${r1(mx)},${r1(y1)} ${r1(mx)},${r1(y2)} ${r1(x2)},${r1(y2)}`;
  }
  const x1 = a.x + a.w / 2;
  const x2 = b.x + b.w / 2;
  const y1 = a.y + a.h;
  const y2 = b.y;
  const my = (y1 + y2) / 2;
  return `M${r1(x1)},${r1(y1)} C${r1(x1)},${r1(my)} ${r1(x2)},${r1(my)} ${r1(x2)},${r1(y2)}`;
}

/**
 * Live flow: the team as cards on one flowing line. The line lights up and carries a pulse into whichever
 * agent is working; outputs under review branch down into the critic. Geometry is measured from the DOM,
 * so the same component reads as a single row on wide screens and a zig-zag on narrow ones (and mirrors in RTL).
 */
export function AgentFlow({ working }: { working: Overview["working"] }) {
  const { t } = useI18n();
  const { activeRoles, events } = useLive();
  const wrap = useRef<HTMLDivElement>(null);
  const nodes = useRef<Partial<Record<AgentRole, HTMLElement | null>>>({});
  const [geo, setGeo] = useState<{ w: number; h: number; box: Partial<Record<AgentRole, Box>> } | null>(null);

  const states = useMemo(() => {
    const s = {} as Record<AgentRole, FlowState>;
    for (const role of [...PIPELINE, "critic" as const]) {
      const tasks = working.filter((w) => w.agentRole === role);
      s[role] =
        activeRoles.has(role) || tasks.some((w) => w.status === "running")
          ? "working"
          : tasks.some((w) => w.status === "in_review")
            ? "reviewing"
            : tasks.some((w) => w.status === "awaiting_approval")
              ? "awaiting"
              : "idle";
    }
    if (working.some((w) => w.status === "in_review")) s.critic = "working";
    return s;
  }, [working, activeRoles]);

  /** What each agent is doing right now: its task title, else its latest live event. */
  const doing = useMemo(() => {
    const d: Partial<Record<AgentRole, string>> = {};
    for (const role of [...PIPELINE, "critic" as const]) {
      const task = working.find((w) => w.agentRole === role && w.status !== "awaiting_approval") ?? working.find((w) => w.agentRole === role);
      const ev = events.find((e) => e.agentRole === role);
      const text = task?.title ?? (activeRoles.has(role) ? ev?.message : undefined);
      if (text) d[role] = text;
    }
    return d;
  }, [working, events, activeRoles]);

  const measure = useCallback(() => {
    const el = wrap.current;
    if (!el) return;
    // Layout offsets, not client rects: they ignore the in-flight transforms of layout animations.
    const box: Partial<Record<AgentRole, Box>> = {};
    for (const [role, n] of Object.entries(nodes.current) as Array<[AgentRole, HTMLElement | null]>) {
      if (!n) continue;
      let x = 0;
      let y = 0;
      for (let p: HTMLElement | null = n; p && p !== el; p = p.offsetParent as HTMLElement | null) {
        x += p.offsetLeft;
        y += p.offsetTop;
      }
      box[role] = { x, y, w: n.offsetWidth, h: n.offsetHeight };
    }
    setGeo({ w: el.offsetWidth, h: el.offsetHeight, box });
  }, []);

  useLayoutEffect(() => {
    measure();
    const ro = new ResizeObserver(measure);
    if (wrap.current) ro.observe(wrap.current);
    for (const n of Object.values(nodes.current)) if (n) ro.observe(n);
    return () => ro.disconnect();
  }, [measure, states, doing]);

  const counts = {
    working: PIPELINE.filter((r) => states[r] === "working").length,
    reviewing: working.filter((w) => w.status === "in_review").length,
  };
  const reviewed = PIPELINE.filter((r) => working.some((w) => w.agentRole === r && w.status === "in_review"));

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center gap-2 text-[12px]">
        {counts.working > 0 ? (
          <span className="inline-flex items-center gap-2 rounded-full bg-accent-soft px-3 py-1.5 font-medium text-ink-1">
            <span className="pulse-dot text-accent" style={{ width: 7, height: 7 }} />
            {t("command:flow.working", { count: counts.working })}
          </span>
        ) : (
          <span className="rounded-full bg-surface-2 px-3 py-1.5 text-ink-3">{t("command:flow.quiet")}</span>
        )}
        {counts.reviewing > 0 && (
          <span className="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 font-medium text-ink-1" style={{ background: `color-mix(in oklab, ${AGENT_META.critic.color} 14%, transparent)` }}>
            <ShieldCheck className="h-3.5 w-3.5" style={{ color: AGENT_META.critic.color }} />
            {t("command:flow.reviewing", { count: counts.reviewing })}
          </span>
        )}
      </div>

      <div ref={wrap} className="relative">
        {/* Connectors (behind the cards) */}
        {geo && (
          <svg className="pointer-events-none absolute inset-0 overflow-visible" width={geo.w} height={geo.h} aria-hidden>
            {PIPELINE.slice(1).map((b, i) => {
              const a = PIPELINE[i]!;
              const A = geo.box[a];
              const B = geo.box[b];
              if (!A || !B) return null;
              const d = link(A, B);
              const into = states[b] === "working";
              const hot = into || states[a] === "working";
              return (
                <g key={`${a}-${b}`}>
                  <path d={d} fill="none" stroke="var(--line-strong)" strokeWidth={2} strokeLinecap="round" />
                  {hot && (
                    <motion.path
                      d={d}
                      fill="none"
                      stroke="var(--lime)"
                      strokeWidth={3}
                      strokeLinecap="round"
                      initial={{ pathLength: 0 }}
                      animate={{ pathLength: 1 }}
                      transition={{ duration: 0.8, ease: [0.22, 1, 0.36, 1] }}
                    />
                  )}
                  {into && (
                    <circle r={4.5} fill="var(--lime)" stroke="var(--surface-1)" strokeWidth={2}>
                      <animateMotion dur="1.6s" repeatCount="indefinite" path={d} keyPoints="0;1" keyTimes="0;1" calcMode="spline" keySplines="0.45 0 0.55 1" />
                    </circle>
                  )}
                </g>
              );
            })}
            {reviewed.map((role) => {
              const A = geo.box[role];
              const C = geo.box.critic;
              if (!A || !C) return null;
              const d = link(A, C);
              return (
                <g key={`review-${role}`}>
                  <path d={d} fill="none" stroke={AGENT_META.critic.color} strokeOpacity={0.55} strokeWidth={2} strokeDasharray="5 6" strokeLinecap="round" style={{ animation: "dash-flow 1.2s linear infinite" }} />
                  <circle r={3.5} fill={AGENT_META.critic.color}>
                    <animateMotion dur="2s" repeatCount="indefinite" path={d} />
                  </circle>
                </g>
              );
            })}
          </svg>
        )}

        <LayoutGroup>
          <ol className="relative grid grid-cols-2 gap-x-6 gap-y-5 sm:grid-cols-4 xl:grid-cols-7 xl:gap-x-4">
            {PIPELINE.map((role, i) => (
              <FlowNode key={role} role={role} index={i} state={states[role]} doing={doing[role]} nodeRef={(n) => (nodes.current[role] = n)} />
            ))}
          </ol>
          <div className="relative mt-10 flex justify-center">
            <FlowNode role="critic" state={states.critic} doing={doing.critic} gate nodeRef={(n) => (nodes.current.critic = n)} />
          </div>
        </LayoutGroup>
      </div>
    </div>
  );
}

function FlowNode({ role, index, state, doing, gate, nodeRef }: { role: AgentRole; index?: number; state: FlowState; doing?: string; gate?: boolean; nodeRef: (n: HTMLElement | null) => void }) {
  const { t } = useI18n();
  const meta = AGENT_META[role];
  const on = state === "working";
  const Tag = gate ? "div" : "li";
  return (
    <Tag className={cn("relative min-w-0", gate && "w-full max-w-[260px]")}>
      <motion.div layout transition={{ type: "spring", damping: 26, stiffness: 260 }} ref={nodeRef}>
        <Link
          href={`/agents#${role}`}
          className={cn(
            "group flex flex-col gap-2 rounded-[20px] bg-surface-1 p-3 ring-1 transition-[box-shadow,transform] duration-300 hover:-translate-y-0.5",
            on ? "shadow-[var(--shadow-lift)]" : "shadow-[var(--shadow-sm)] ring-line hover:ring-line-strong",
            state === "awaiting" && "ring-warning/50",
          )}
          style={on ? { boxShadow: `0 0 0 2px ${gate ? meta.color : "var(--lime)"}, var(--shadow-lift)` } : undefined}
        >
          <div className="flex items-center gap-2.5">
            <AgentAvatar role={role} size={36} active={on} />
            <div className="min-w-0 flex-1">
              <div className="truncate text-[13px] font-semibold text-ink-1">{t(`agent.${role}` as MessageKey)}</div>
              <div className={cn("truncate text-[11.5px]", on ? "font-medium text-accent" : state === "awaiting" ? "font-medium text-warning-ink" : state === "reviewing" ? "text-ink-2" : "text-ink-4")}>
                {gate ? (on ? t("command:orbit.reviewing") : t("command:flow.critic")) : t(STATE_LABEL[state])}
              </div>
            </div>
            {index !== undefined && <span className="self-start text-[10.5px] tabular text-ink-4">{String(index + 1).padStart(2, "0")}</span>}
          </div>
          {(on || state === "awaiting") && doing && (
            <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} className="overflow-hidden">
              <p className="line-clamp-2 text-[12px] leading-snug text-ink-2">{doing}</p>
              {on && (
                <div className="relative mt-2 h-1 overflow-hidden rounded-full bg-surface-3">
                  <span className="absolute inset-y-0 w-2/5 rounded-full" style={{ background: gate ? meta.color : "var(--lime)", animation: "indeterminate 1.4s var(--ease-out) infinite" }} />
                </div>
              )}
            </motion.div>
          )}
          {state === "awaiting" && (
            <span className="inline-flex w-fit items-center gap-1 rounded-full bg-warning/12 px-2 py-0.5 text-[11px] font-medium text-warning-ink">
              <Hand className="h-3 w-3" />
              {t("command:flow.needsYou")}
            </span>
          )}
        </Link>
      </motion.div>
    </Tag>
  );
}
