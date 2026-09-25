"use client";

import { Activity, CircleDollarSign, ListChecks, Target, Users } from "lucide-react";
import { motion } from "motion/react";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useI18n } from "@/i18n/client";
import { AGENT_META } from "@/lib/agents";
import type { AgentInfo, AgentRole, AgentStats } from "@/lib/types";
import { useLive } from "../live/live-provider";
import { SectionTitle } from "../ui/domain";
import { Panel, cn } from "../ui/primitives";
import { AgentCard, CriticCard } from "./agent-card";
import { PipelineDiagram } from "./pipeline-diagram";

const rise = (i: number) => ({ initial: { opacity: 0, y: 14 }, animate: { opacity: 1, y: 0 }, transition: { delay: 0.05 * i, duration: 0.6, ease: [0.22, 1, 0.36, 1] as const } });

export function AgentsView({ agents, stats }: { agents: AgentInfo[]; stats: AgentStats[] }) {
  const { t, f } = useI18n();
  const { activeRoles } = useLive();
  const [hash, setHash] = useState<string>("");

  useEffect(() => {
    const read = () => setHash(window.location.hash.slice(1));
    read();
    window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
  }, []);
  // Fade the highlight after a few seconds.
  useEffect(() => {
    if (!hash) return;
    const id = setTimeout(() => setHash(""), 3200);
    return () => clearTimeout(id);
  }, [hash]);

  const byRole = useMemo(() => new Map(stats.map((s) => [s.role, s])), [stats]);
  const sorted = useMemo(() => [...agents].sort((a, b) => AGENT_META[a.role].order - AGENT_META[b.role].order), [agents]);

  const active = useMemo(() => {
    const s = new Set<AgentRole>(activeRoles);
    for (const st of stats) if (st.active > 0) s.add(st.role);
    return s;
  }, [activeRoles, stats]);

  const team = stats.filter((s) => s.role !== "critic");
  const totalTasks = team.reduce((s, x) => s + x.tasks, 0);
  const firstW = team.filter((s) => s.firstPassRate !== null && s.tasks > 0);
  const firstPass = firstW.length ? firstW.reduce((s, x) => s + (x.firstPassRate ?? 0) * x.tasks, 0) / firstW.reduce((s, x) => s + x.tasks, 0) : null;
  const spend = stats.reduce((s, x) => s + x.costMonthUsd, 0);

  return (
    <div className="space-y-6 lg:space-y-8">
      <motion.div {...rise(0)}>
        <SectionTitle eyebrow={t("agents:eyebrow")} title={t("agents:title")} subtitle={t("agents:subtitle")} />
      </motion.div>

      <motion.div {...rise(1)} className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
        <Summary icon={<Users />} label={t("agents:summary.members")} value={f.number(sorted.length + 1)} extra={<RoleDots active={active} />} />
        <Summary icon={<ListChecks />} label={t("agents:summary.tasks")} value={f.number(totalTasks)} />
        <Summary icon={<Target />} label={t("agents:summary.firstPass")} value={firstPass !== null ? f.percent(firstPass) : "—"} sub={firstPass === null ? t("agents:summary.noData") : undefined} />
        <Summary icon={<CircleDollarSign />} label={t("agents:summary.spend")} value={f.usd(spend)} sub={active.size > 0 ? `${t("agents:summary.active")}: ${f.number(active.size)}` : undefined} highlight={active.size > 0} />
      </motion.div>

      <motion.div {...rise(2)}>
        <Panel
          glow
          eyebrow={t("agents:pipeline.eyebrow")}
          title={t("agents:pipeline.title")}
          action={
            <div className="hidden flex-wrap items-center gap-4 text-[11.5px] text-ink-3 md:flex">
              <span className="flex items-center gap-1.5">
                <span className="h-[2px] w-5 rounded-full" style={{ background: `linear-gradient(90deg, ${AGENT_META.researcher.color}, ${AGENT_META.cpo.color})` }} />
                {t("agents:pipeline.legendFlow")}
              </span>
              <span className="flex items-center gap-1.5">
                <span className="w-5 border-t border-dotted" style={{ borderColor: AGENT_META.critic.color }} />
                {t("agents:pipeline.legendReview")}
              </span>
              <span className="flex items-center gap-1.5">
                <span className="w-5 border-t-2 border-dashed" style={{ borderColor: AGENT_META.cmo.color }} />
                {t("agents:pipeline.legendLoop")}
              </span>
            </div>
          }
        >
          <div className="px-1 pb-10 pt-2 sm:px-4 sm:pb-6">
            <PipelineDiagram active={active} />
          </div>
          <p className="flex items-center justify-center gap-2 text-center text-[12px] text-ink-4">
            <Activity className="h-3.5 w-3.5" aria-hidden />
            {t("agents:pipeline.hint")}
          </p>
        </Panel>
      </motion.div>

      <div className="grid items-start gap-6 xl:grid-cols-2">
        {sorted.map((a, i) => (
          <AgentCard key={a.role} agent={a} stats={byRole.get(a.role)} live={activeRoles.has(a.role)} highlighted={hash === a.role} index={i + 3} />
        ))}
        <CriticCard stats={stats} all={sorted} live={activeRoles.has("critic")} highlighted={hash === "critic"} index={sorted.length + 3} />
      </div>
    </div>
  );
}

function RoleDots({ active }: { active: Set<AgentRole> }) {
  return (
    <div className="mt-3 flex items-center gap-1" aria-hidden>
      {(Object.keys(AGENT_META) as AgentRole[]).map((r) => (
        <span key={r} className={cn("h-2 w-2 rounded-full", active.has(r) && "pulse-dot")} style={{ background: AGENT_META[r].color, color: AGENT_META[r].color }} />
      ))}
    </div>
  );
}

function Summary({ icon, label, value, sub, extra, highlight }: { icon: ReactNode; label: string; value: string; sub?: string; extra?: ReactNode; highlight?: boolean }) {
  return (
    <div className={cn("panel p-4 sm:p-5", highlight && "ring-glow")}>
      <div className="flex items-center justify-between gap-2">
        <span className="truncate text-[12.5px] text-ink-3">{label}</span>
        <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-surface-2 text-ink-3 [&>svg]:h-3.5 [&>svg]:w-3.5">{icon}</span>
      </div>
      <div className="num mt-3 text-[26px] font-semibold leading-none text-ink-1 sm:text-[30px]">{value}</div>
      {sub && <div className="mt-2 truncate text-[12px] text-ink-3">{sub}</div>}
      {extra}
    </div>
  );
}
