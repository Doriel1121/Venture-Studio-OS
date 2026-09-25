"use client";

import { ChevronDown, CircleCheck, Cpu, FileText, Globe, Hand, Lock, Scale, ShieldCheck } from "lucide-react";
import Link from "next/link";
import { AnimatePresence, motion } from "motion/react";
import { useState, type ReactNode } from "react";
import { useI18n } from "@/i18n/client";
import type { MessageKey } from "@/i18n/translator";
import { AGENT_META, PIPELINE_ROLES } from "@/lib/agents";
import type { AgentInfo, AgentRole, AgentStats } from "@/lib/types";
import { AgentAvatar, ScoreRing } from "../ui/domain";
import { Meter, cn } from "../ui/primitives";
import { effortLabel, providerLabel } from "./labels";
import { RubricBars } from "./rubric";

export function AgentStatusLine({ role, stats, live }: { role: AgentRole; stats: AgentStats | undefined; live: boolean }) {
  const { t, f } = useI18n();
  const color = AGENT_META[role].color;
  const working = live || (stats?.active ?? 0) > 0;
  if (working) {
    return (
      <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[12.5px] text-ink-1">
        <span className="pulse-dot" style={{ color, width: 7, height: 7 }} aria-hidden />
        {t("agents:status.working")}
        {(stats?.active ?? 0) > 0 && <span className="text-ink-3">· {t("agents:status.activeTasks", { count: stats!.active })}</span>}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-2 text-[12.5px] text-ink-3">
      <span className="h-[7px] w-[7px] rounded-full border border-ink-4" aria-hidden />
      {stats?.lastActiveAt ? t("agents:status.idle", { time: f.relative(stats.lastActiveAt) }) : t("agents:status.never")}
    </span>
  );
}

function ModelChip({ model }: { model: AgentInfo["model"] | null }) {
  const { t } = useI18n();
  return (
    <span className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-line-strong bg-surface-inset px-2.5 py-1 text-[11.5px] text-ink-2">
      <Cpu className="h-3.5 w-3.5 shrink-0 text-ink-3" aria-hidden />
      {model ? (
        <span className="truncate">
          {providerLabel(t, model.provider)}
          <span className="mx-1 text-ink-4">·</span>
          <span className="font-mono text-[11px] text-ink-1" dir="ltr">{model.model}</span>
          <span className="mx-1 text-ink-4">·</span>
          {t("agents:model.effort", { effort: effortLabel(t, model.effort) })}
        </span>
      ) : (
        <span className="truncate font-mono text-[11px]" dir="ltr">MODEL_CRITIC</span>
      )}
    </span>
  );
}

export function StatTile({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <div className="min-w-0 rounded-2xl border border-line bg-surface-inset/50 p-3" title={hint}>
      <div className="truncate text-[11.5px] text-ink-3">{label}</div>
      <div className="mt-2">{children}</div>
    </div>
  );
}

function Fact({ icon, label, children }: { icon: ReactNode; label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <div className="mb-1.5 flex items-center gap-1.5 text-[11.5px] text-ink-3 [&>svg]:h-3.5 [&>svg]:w-3.5">
        {icon}
        {label}
      </div>
      {children}
    </div>
  );
}

function Shell({ role, highlighted, children, className }: { role: AgentRole; highlighted: boolean; children: ReactNode; className?: string }) {
  const color = AGENT_META[role].color;
  return (
    <article
      id={role}
      className={cn("panel relative scroll-mt-24 overflow-hidden transition-shadow duration-500", className)}
      style={highlighted ? { boxShadow: `0 0 0 1px ${color}, 0 30px 80px -40px ${color}` } : undefined}
    >
      <div className="pointer-events-none absolute -top-28 start-[-60px] h-72 w-72 rounded-full opacity-[0.22] blur-3xl" style={{ background: color }} aria-hidden />
      <div className="pointer-events-none absolute inset-x-0 top-0 h-px" style={{ background: `linear-gradient(90deg, transparent, ${color}, transparent)` }} aria-hidden />
      <div className="relative p-5 sm:p-6">{children}</div>
    </article>
  );
}

function Header({ role, stats, live, model }: { role: AgentRole; stats: AgentStats | undefined; live: boolean; model: AgentInfo["model"] | null }) {
  const { t } = useI18n();
  return (
    <header className="flex flex-col gap-3.5">
      <div className="flex min-w-0 items-center gap-4">
        <AgentAvatar role={role} size={64} active={live || (stats?.active ?? 0) > 0} />
        <div className="min-w-0">
          <div className="eyebrow">{t(`agent.${role}` as MessageKey)}</div>
          <h2 className="mt-1 font-display text-[20px] font-medium leading-tight tracking-tight text-ink-1 sm:text-[22px]">{t(`agentTitle.${role}` as MessageKey)}</h2>
          <div className="mt-1.5">
            <AgentStatusLine role={role} stats={stats} live={live} />
          </div>
        </div>
      </div>
      <div className="flex">
        <ModelChip model={model} />
      </div>
    </header>
  );
}

function MiniAvatars({ roles }: { roles: AgentRole[] }) {
  const { t } = useI18n();
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {roles.map((r) => (
        <Link
          key={r}
          href={`#${r}`}
          className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface-inset/60 py-0.5 pe-2.5 ps-0.5 text-[12px] text-ink-2 transition-colors hover:border-line-strong hover:text-ink-1"
        >
          <AgentAvatar role={r} size={22} />
          {t(`agent.${r}` as MessageKey)}
        </Link>
      ))}
    </div>
  );
}

export function AgentCard({ agent, stats, live, highlighted, index }: { agent: AgentInfo; stats: AgentStats | undefined; live: boolean; highlighted: boolean; index: number }) {
  const { t, f } = useI18n();
  const [open, setOpen] = useState(false);
  const role = agent.role;
  const color = AGENT_META[role].color;

  return (
    <motion.div initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.05 * index, duration: 0.6, ease: [0.22, 1, 0.36, 1] }}>
      <Shell role={role} highlighted={highlighted}>
        <Header role={role} stats={stats} live={live} model={agent.model} />

        <p className="mt-4 text-[13.5px] leading-relaxed text-ink-2">{t(`agents:desc.${role}` as MessageKey)}</p>

        <div className="mt-5 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
          <StatTile label={t("agents:stat.avgScore")}>
            <ScoreRing score={stats?.avgScore ?? null} threshold={agent.rubric.passThreshold} size={46} />
          </StatTile>
          <StatTile label={t("agents:stat.firstPass")} hint={t("agents:stat.firstPassHint")}>
            <div className="num text-[22px] font-semibold leading-none text-ink-1">{stats?.firstPassRate != null ? f.percent(stats.firstPassRate) : t("agents:stat.none")}</div>
            <Meter value={stats?.firstPassRate ?? 0} max={1} tone="accent" className="mt-2.5" />
          </StatTile>
          <StatTile label={t("agents:stat.avgAttempts")}>
            <div className="num text-[22px] font-semibold leading-none text-ink-1">{stats?.avgAttempts != null ? f.number(stats.avgAttempts) : t("agents:stat.none")}</div>
            <div className="mt-2 truncate text-[11px] text-ink-3">{t("agents:stat.tasksDone", { done: f.number(stats?.completed ?? 0), total: f.number(stats?.tasks ?? 0) })}</div>
          </StatTile>
          <StatTile label={t("agents:stat.cost")}>
            <div className="num text-[22px] font-semibold leading-none text-ink-1">{f.usd(stats?.costMonthUsd ?? 0)}</div>
            <div className="mt-2 truncate text-[11px] text-ink-3">{t("agents:stat.calls", { count: stats?.callsMonth ?? 0 })}</div>
          </StatTile>
        </div>

        <div className="mt-5 grid gap-4 border-t border-line pt-5 sm:grid-cols-3">
          <Fact icon={<FileText />} label={t("agents:produces")}>
            <span className="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[12px] font-medium text-ink-1" style={{ borderColor: `color-mix(in oklab, ${color} 40%, transparent)`, background: `color-mix(in oklab, ${color} 12%, transparent)` }}>
              {t(`artifact.${agent.artifactType}` as MessageKey)}
            </span>
          </Fact>
          <Fact icon={<Hand />} label={t("agents:gate")}>
            {agent.approval?.required ? (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-warning/30 bg-warning/10 px-2.5 py-0.5 text-[12px] font-medium text-warning" title={t("agents:gateHint")}>
                <Hand className="h-3 w-3" aria-hidden />
                {t(`approval.${agent.approval.type}` as MessageKey)}
              </span>
            ) : (
              <span className="text-[12.5px] text-ink-3">{t("agents:gateNone")}</span>
            )}
          </Fact>
          <Fact icon={<CircleCheck />} label={t("agents:inputs")}>
            {agent.dependsOn.length ? <MiniAvatars roles={agent.dependsOn} /> : <span className="text-[12.5px] text-ink-3">{t("agents:inputsNone")}</span>}
          </Fact>
        </div>

        <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
          {agent.usesWebResearch ? (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-accent-line bg-accent-soft px-2.5 py-1 text-[12px] text-ink-1" title={t("agents:webResearchHint")}>
              <Globe className="h-3.5 w-3.5 text-accent" aria-hidden />
              {t("agents:webResearch")}
            </span>
          ) : (
            <span />
          )}
          <button
            type="button"
            onClick={() => setOpen((o) => !o)}
            aria-expanded={open}
            className="inline-flex min-h-10 items-center gap-2 rounded-full border border-line-strong bg-surface-2 px-3.5 text-[12.5px] text-ink-1 transition-colors hover:bg-surface-3"
          >
            <Scale className="h-3.5 w-3.5 text-ink-3" aria-hidden />
            {open ? t("agents:rubric.hide") : t("agents:rubric.show")}
            <span className="text-ink-3">· {t("agents:rubric.summary", { count: agent.rubric.criteria.length, threshold: f.number(agent.rubric.passThreshold) })}</span>
            <ChevronDown className={cn("h-3.5 w-3.5 text-ink-3 transition-transform", open && "rotate-180")} aria-hidden />
          </button>
        </div>

        <AnimatePresence initial={false}>
          {open && (
            <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }} className="overflow-hidden">
              <div className="pt-5">
                <RubricBars rubric={agent.rubric} color={color} />
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </Shell>
    </motion.div>
  );
}

/** The critic isn't listed by /agents; it is described here and measured across the whole team. */
export function CriticCard({ stats, all, live, highlighted, index }: { stats: AgentStats[]; all: AgentInfo[]; live: boolean; highlighted: boolean; index: number }) {
  const { t, f } = useI18n();
  const mine = stats.find((s) => s.role === "critic");
  const team = stats.filter((s) => s.role !== "critic");
  const weighted = (pick: (s: AgentStats) => number | null) => {
    let sum = 0;
    let w = 0;
    for (const s of team) {
      const v = pick(s);
      if (v === null || s.tasks === 0) continue;
      sum += v * s.tasks;
      w += s.tasks;
    }
    return w > 0 ? sum / w : null;
  };
  const teamScore = weighted((s) => s.avgScore);
  const teamFirst = weighted((s) => s.firstPassRate);
  const threshold = all[0]?.rubric.passThreshold ?? 7.5;
  const steps: MessageKey[] = ["agents:critic.how1", "agents:critic.how2", "agents:critic.how3", "agents:critic.how4"];

  return (
    <motion.div className="xl:col-span-2" initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.05 * index, duration: 0.6, ease: [0.22, 1, 0.36, 1] }}>
      <Shell role="critic" highlighted={highlighted}>
        <div className="grid gap-6 lg:grid-cols-[1.15fr_1fr] lg:gap-8">
          <div className="min-w-0">
            <Header role="critic" stats={mine} live={live} model={null} />
            <p className="mt-4 text-[13.5px] leading-relaxed text-ink-2">{t("agents:desc.critic")}</p>
            <div className="mt-5 grid grid-cols-2 gap-2.5 sm:grid-cols-4 lg:grid-cols-2 2xl:grid-cols-4">
              <StatTile label={t("agents:critic.teamScore")}>
                <ScoreRing score={teamScore} threshold={threshold} size={46} />
              </StatTile>
              <StatTile label={t("agents:critic.teamFirstPass")}>
                <div className="num text-[22px] font-semibold leading-none text-ink-1">{teamFirst !== null ? f.percent(teamFirst) : t("agents:stat.none")}</div>
                <Meter value={teamFirst ?? 0} max={1} tone="accent" className="mt-2.5" />
              </StatTile>
              <StatTile label={t("agents:critic.calls")}>
                <div className="num text-[22px] font-semibold leading-none text-ink-1">{f.number(mine?.callsMonth ?? 0)}</div>
              </StatTile>
              <StatTile label={t("agents:stat.cost")}>
                <div className="num text-[22px] font-semibold leading-none text-ink-1">{f.usd(mine?.costMonthUsd ?? 0)}</div>
              </StatTile>
            </div>
            <div className="mt-5 grid gap-4 border-t border-line pt-5 sm:grid-cols-2">
              <Fact icon={<ShieldCheck />} label={t("agents:produces")}>
                <span className="text-[12.5px] text-ink-1">{t("agents:critic.produces")}</span>
              </Fact>
              <Fact icon={<CircleCheck />} label={t("agents:critic.reviews")}>
                <MiniAvatars roles={PIPELINE_ROLES} />
              </Fact>
            </div>
          </div>

          <div className="rounded-2xl border border-line bg-surface-inset/60 p-4 sm:p-5">
            <div className="eyebrow">{t("agents:critic.howTitle")}</div>
            <ol className="mt-4 space-y-3">
              {steps.map((k, i) => (
                <li key={k} className="flex items-start gap-3">
                  <span className="num grid h-7 w-7 shrink-0 place-items-center rounded-full text-[12px] font-semibold text-ink-1" style={{ background: `color-mix(in oklab, ${AGENT_META.critic.color} 22%, var(--surface-2))`, boxShadow: `inset 0 0 0 1px color-mix(in oklab, ${AGENT_META.critic.color} 45%, transparent)` }}>
                    {i + 1}
                  </span>
                  <span className="pt-1 text-[13px] leading-relaxed text-ink-1">
                    {t(k)}
                    {i === 2 && <Lock className="ms-1.5 inline h-3 w-3 text-warning" aria-hidden />}
                  </span>
                </li>
              ))}
            </ol>
            <div className="mt-4 flex items-center gap-2 rounded-xl border border-good/25 bg-good/10 px-3 py-2 text-[12.5px] text-good-ink">
              <CircleCheck className="h-4 w-4 shrink-0" aria-hidden />
              {t("agents:critic.pass")}
            </div>
            <p className="mt-4 text-[12.5px] leading-relaxed text-ink-3">{t("agents:critic.howNote")}</p>
          </div>
        </div>
      </Shell>
    </motion.div>
  );
}
