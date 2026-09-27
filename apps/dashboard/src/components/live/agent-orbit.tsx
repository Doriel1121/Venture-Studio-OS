"use client";

import Link from "next/link";
import { motion } from "motion/react";
import { useMemo, useState } from "react";
import { useI18n } from "@/i18n/client";
import type { MessageKey } from "@/i18n/translator";
import { AGENT_META } from "@/lib/agents";
import type { AgentRole, Overview } from "@/lib/types";
import { AgentAvatar } from "../ui/domain";
import { cn } from "../ui/primitives";
import { useLive } from "./live-provider";

type OrbitState = "working" | "reviewing" | "awaiting" | "idle";

const OUTER: AgentRole[] = ["researcher", "cpo", "cdo", "cto", "dev", "devops", "cmo"];
const SIZE = 560;
const C = SIZE / 2;
const R_OUTER = 212;
const R_INNER = 104;

/** Position on a circle; angle 0 = top, clockwise. */
const polar = (r: number, deg: number) => {
  const a = ((deg - 90) * Math.PI) / 180;
  // Rounded so server- and client-side trig (different engines) serialize identically — no hydration mismatch.
  return { x: Math.round((C + r * Math.cos(a)) * 100) / 100, y: Math.round((C + r * Math.sin(a)) * 100) / 100 };
};
/** Seven producers evenly spaced on the outer ring (build flows clockwise from the researcher, the CMO closes the loop);
 *  the critic sits on the inner ring between Dev and DevOps, where most reviews land. */
const STEP = 360 / 7;
const ANGLES = Object.fromEntries([...OUTER.map((r, i) => [r, (i - 1) * STEP] as const), ["critic", 180] as const]) as Record<AgentRole, number>;

function arc(from: number, to: number, r: number) {
  const a = polar(r, from);
  const b = polar(r, to);
  return `M${a.x},${a.y} A${r},${r} 0 0 1 ${b.x},${b.y}`;
}

export function AgentOrbit({ working, activeMissions }: { working: Overview["working"]; activeMissions: number }) {
  const { t } = useI18n();
  const { activeRoles } = useLive();
  const [hover, setHover] = useState<AgentRole | null>(null);

  const states = useMemo(() => {
    const s = {} as Record<AgentRole, OrbitState>;
    for (const role of [...OUTER, "critic" as const]) {
      const tasks = working.filter((w) => w.agentRole === role);
      s[role] = activeRoles.has(role) || tasks.some((w) => w.status === "running")
        ? "working"
        : tasks.some((w) => w.status === "in_review")
          ? "reviewing"
          : tasks.some((w) => w.status === "awaiting_approval")
            ? "awaiting"
            : "idle";
    }
    // The critic is "working" whenever anyone is in review.
    if (working.some((w) => w.status === "in_review")) s.critic = "working";
    return s;
  }, [working, activeRoles]);

  const stateLabel: Record<OrbitState, MessageKey> = { working: "command:orbit.working", reviewing: "command:orbit.reviewing", awaiting: "command:orbit.awaiting", idle: "command:orbit.idle" };
  const anyActive = Object.values(states).some((s) => s === "working");
  const pipeline: Array<[AgentRole, AgentRole]> = [["researcher", "cpo"], ["cpo", "cdo"], ["cdo", "cto"], ["cto", "dev"], ["dev", "devops"]];

  return (
    <div className="relative mx-auto aspect-square w-full max-w-[560px]" dir="ltr">
      <svg viewBox={`0 0 ${SIZE} ${SIZE}`} className="absolute inset-0 h-full w-full" aria-hidden>
        <defs>
          <radialGradient id="core-g" cx="50%" cy="40%" r="60%">
            <stop offset="0%" stopColor="var(--accent)" stopOpacity="0.95" />
            <stop offset="60%" stopColor="var(--accent-2)" stopOpacity="0.35" />
            <stop offset="100%" stopColor="var(--accent-2)" stopOpacity="0" />
          </radialGradient>
          <radialGradient id="halo-g" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="var(--accent)" stopOpacity="0.18" />
            <stop offset="100%" stopColor="var(--accent)" stopOpacity="0" />
          </radialGradient>
        </defs>

        <circle cx={C} cy={C} r={R_OUTER + 46} fill="url(#halo-g)" />
        {/* Orbits */}
        <circle cx={C} cy={C} r={R_OUTER} fill="none" stroke="var(--line-strong)" />
        <circle cx={C} cy={C} r={R_OUTER + 22} fill="none" stroke="var(--line)" strokeDasharray="2 6" style={{ transformOrigin: "center", animation: "orbit-spin 120s linear infinite" }} />
        <circle cx={C} cy={C} r={R_INNER} fill="none" stroke="var(--line)" strokeDasharray="1 5" />

        {/* Build pipeline flow along the outer orbit */}
        {pipeline.map(([a, b]) => {
          const hot = states[a] !== "idle" || states[b] !== "idle";
          return (
            <path
              key={`${a}-${b}`}
              d={arc(ANGLES[a] + 9, ANGLES[b] - 9, R_OUTER)}
              fill="none"
              stroke={hot ? "var(--accent)" : "var(--ink-4)"}
              strokeOpacity={hot ? 0.9 : 0.5}
              strokeWidth={hot ? 2 : 1.5}
              strokeDasharray="6 8"
              strokeLinecap="round"
              style={{ animation: `dash-flow ${hot ? 1.2 : 4}s linear infinite` }}
            />
          );
        })}

        {/* Beams from working agents to the core */}
        {[...OUTER, "critic" as const].map((role) => {
          if (states[role] !== "working") return null;
          const p = polar(role === "critic" ? R_INNER : R_OUTER, ANGLES[role]);
          return (
            <line key={role} x1={p.x} y1={p.y} x2={C} y2={C} stroke={AGENT_META[role].color} strokeWidth={1.5} strokeOpacity={0.7} strokeDasharray="3 5" style={{ animation: "dash-flow 0.9s linear infinite" }} />
          );
        })}

        {/* Core */}
        <circle cx={C} cy={C} r={62} fill="url(#core-g)" opacity={anyActive ? 1 : 0.6}>
          {anyActive && <animate attributeName="r" values="58;66;58" dur="3.2s" repeatCount="indefinite" />}
        </circle>
        <circle cx={C} cy={C} r={40} fill="var(--surface-1)" stroke="var(--accent-line)" />
      </svg>

      {/* Core label */}
      <div className="absolute left-1/2 top-1/2 flex -translate-x-1/2 -translate-y-1/2 flex-col items-center text-center">
        <span className="num text-[26px] font-semibold leading-none text-ink-1">{activeMissions}</span>
        <span className="mt-1 text-[10px] uppercase tracking-[0.14em] text-ink-3">{t("command:orbit.activeMissions")}</span>
      </div>

      {/* Nodes (HTML for crisp avatars, hover cards and links) */}
      {[...OUTER, "critic" as const].map((role) => {
        const p = polar(role === "critic" ? R_INNER : R_OUTER, ANGLES[role]);
        const st = states[role];
        const left = Math.round((p.x / SIZE) * 10000) / 100;
        const top = Math.round((p.y / SIZE) * 10000) / 100;
        const below = top > 50;
        return (
          <Link
            key={role}
            href={`/agents#${role}`}
            onMouseEnter={() => setHover(role)}
            onMouseLeave={() => setHover(null)}
            onFocus={() => setHover(role)}
            onBlur={() => setHover(null)}
            className="group absolute flex -translate-x-1/2 -translate-y-1/2 flex-col items-center"
            style={{ left: `${left}%`, top: `${top}%` }}
          >
            <motion.span className="origin-center scale-[0.72] sm:scale-100" animate={{ scale: hover === role ? 1.12 : 1 }} transition={{ type: "spring", stiffness: 400, damping: 20 }}>
              <AgentAvatar role={role} size={role === "critic" ? 40 : 48} active={st === "working"} />
            </motion.span>
            <span className={cn("absolute whitespace-nowrap rounded-lg bg-[color-mix(in_oklab,var(--surface-1)_88%,transparent)] px-2 py-0.5 text-center backdrop-blur-sm", below ? "top-full sm:mt-1.5" : "bottom-full sm:mb-1.5")}>
              <span className="block text-[11px] font-medium text-ink-1 sm:text-[12.5px]">{t(`agent.${role}` as MessageKey)}</span>
              <span className={cn("hidden text-[10.5px] sm:block", st === "working" ? "text-accent" : st === "awaiting" ? "text-warning" : st === "reviewing" ? "text-ink-2" : "text-ink-4")}>
                {t(stateLabel[st])}
              </span>
            </span>
          </Link>
        );
      })}

      {/* Hover card */}
      {hover && (
        <div className="pointer-events-none absolute bottom-2 left-1/2 w-[260px] -translate-x-1/2 rounded-2xl border border-line-strong bg-surface-2/95 px-4 py-3 text-center shadow-2xl backdrop-blur">
          <div className="text-[13px] font-medium text-ink-1">{t(`agentTitle.${hover}` as MessageKey)}</div>
          <div className="mt-1 line-clamp-2 text-[12px] text-ink-3">
            {working.find((w) => w.agentRole === hover)?.title ?? t(stateLabel[states[hover]])}
          </div>
        </div>
      )}
    </div>
  );
}
