"use client";

import { History, Rocket } from "lucide-react";
import Link from "next/link";
import { motion, useReducedMotion } from "motion/react";
import { useI18n } from "@/i18n/client";
import { AGENT_META } from "@/lib/agents";
import { useShell } from "../shell/shell-context";
import { Button, buttonClass } from "../ui/primitives";

const ORBITS = [
  { rx: 150, ry: 48, dur: 34, planets: [{ role: "researcher", r: 5, begin: 0 }, { role: "cmo", r: 4, begin: -17 }] },
  { rx: 108, ry: 34, dur: 24, planets: [{ role: "cpo", r: 4.5, begin: -4 }, { role: "dev", r: 3.5, begin: -15 }] },
  { rx: 68, ry: 21, dur: 16, planets: [{ role: "cdo", r: 3.5, begin: -2 }, { role: "cto", r: 3, begin: -10 }] },
] as const;

const ellipse = (rx: number, ry: number) => `M ${-rx} 0 a ${rx} ${ry} 0 1 0 ${rx * 2} 0 a ${rx} ${ry} 0 1 0 ${-rx * 2} 0`;

/** Calm "inbox zero" scene: the agents keep orbiting a quiet core while nothing needs the CEO. */
export function InboxZero({ decidedCount }: { decidedCount: number }) {
  const { t } = useI18n();
  const { openLaunch } = useShell();
  const reduce = useReducedMotion();

  return (
    <motion.section
      initial={{ opacity: 0, y: 14 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.7, ease: [0.22, 1, 0.36, 1] }}
      className="panel ring-glow relative overflow-hidden px-6 py-12 text-center sm:py-16"
    >
      <div
        className="pointer-events-none absolute inset-x-0 top-0 h-2/3"
        style={{ background: "radial-gradient(50% 60% at 50% 30%, color-mix(in oklab, var(--accent) 14%, transparent), transparent 70%)" }}
        aria-hidden
      />
      <svg viewBox="-180 -80 360 160" className="relative mx-auto h-auto w-full max-w-[440px]" aria-hidden style={{ direction: "ltr" }}>
        <defs>
          <radialGradient id="iz-core" cx="35%" cy="30%" r="80%">
            <stop offset="0%" style={{ stopColor: "color-mix(in oklab, var(--accent) 60%, white)" }} />
            <stop offset="55%" style={{ stopColor: "var(--accent)" }} />
            <stop offset="100%" style={{ stopColor: "color-mix(in oklab, var(--accent-2) 60%, var(--surface-1))" }} />
          </radialGradient>
          <radialGradient id="iz-halo">
            <stop offset="0%" style={{ stopColor: "var(--accent)", stopOpacity: 0.35 }} />
            <stop offset="100%" style={{ stopColor: "var(--accent)", stopOpacity: 0 }} />
          </radialGradient>
        </defs>
        <g transform="rotate(-8)">
          {ORBITS.map((o, i) => (
            <g key={i}>
              <path id={`iz-orbit-${i}`} d={ellipse(o.rx, o.ry)} fill="none" stroke="var(--line-strong)" strokeWidth={1} strokeDasharray={i === 1 ? "2 5" : undefined} />
              {o.planets.map((p) => (
                <g key={p.role}>
                  <circle r={p.r + 5} fill={AGENT_META[p.role].color} opacity={0.14}>
                    {!reduce && (
                      <animateMotion dur={`${o.dur}s`} begin={`${p.begin}s`} repeatCount="indefinite">
                        <mpath href={`#iz-orbit-${i}`} />
                      </animateMotion>
                    )}
                  </circle>
                  <circle r={p.r} fill={AGENT_META[p.role].color}>
                    {!reduce && (
                      <animateMotion dur={`${o.dur}s`} begin={`${p.begin}s`} repeatCount="indefinite">
                        <mpath href={`#iz-orbit-${i}`} />
                      </animateMotion>
                    )}
                  </circle>
                </g>
              ))}
            </g>
          ))}
        </g>
        <circle r={46} fill="url(#iz-halo)" />
        <circle r={22} fill="url(#iz-core)" />
        <circle r={22} fill="none" stroke="white" strokeOpacity={0.25} />
        <path d="M -8 0.5 L -2.5 6 L 9 -6" fill="none" stroke="var(--accent-ink)" strokeWidth={3} strokeLinecap="round" strokeLinejoin="round" />
      </svg>

      <div className="relative mt-6">
        <div className="eyebrow">{t("approvals:zero.eyebrow")}</div>
        <h2 className="mt-2 font-display text-[28px] font-medium tracking-tight text-ink-1 sm:text-[34px]">
          <span className="font-serif font-normal italic text-gradient">{t("approvals:zero.title")}</span>
        </h2>
        <p className="mx-auto mt-3 max-w-md text-[14.5px] leading-relaxed text-ink-2">{t("approvals:zero.body")}</p>
        <div className="mt-7 flex flex-wrap items-center justify-center gap-2.5">
          <Button variant="primary" onClick={() => openLaunch()}>
            <Rocket className="h-4 w-4 rtl:-scale-x-100" />
            {t("action.newRun")}
          </Button>
          {decidedCount > 0 && (
            <Link href="/approvals?status=decided" className={buttonClass({ variant: "secondary" })}>
              <History className="h-4 w-4" />
              {t("approvals:zero.history")}
            </Link>
          )}
        </div>
      </div>
    </motion.section>
  );
}
