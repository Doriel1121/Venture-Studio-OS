"use client";

import { Check, CheckCircle2, Cpu, Database, FileText, Keyboard, Languages, Palette, Radio, ScanText, ServerCrash, XCircle, Zap } from "lucide-react";
import { motion } from "motion/react";
import { useRouter } from "next/navigation";
import { useState, useTransition, type ReactNode } from "react";
import { setAccent, setDensity, setLocale } from "@/app/actions";
import { useI18n } from "@/i18n/client";
import { ACCENTS, DENSITIES, LOCALES, LOCALE_META, dirOf, type Accent, type Density, type Locale } from "@/i18n/config";
import { createTranslator, type MessageKey } from "@/i18n/translator";
import { AGENT_META } from "@/lib/agents";
import type { AgentInfo, Health, ModelsOverview } from "@/lib/types";
import { ModelHealthPanel } from "./model-health";
import { effortLabel, providerLabel } from "../agents/labels";
import { AgentAvatar, SectionTitle } from "../ui/domain";
import { useToast } from "../ui/interactive";
import { EmptyState, Kbd, Panel, cn } from "../ui/primitives";

/** Mirrors the light/dark tokens in globals.css so each card previews its own appearance. */
const LOOK = {
  light: { bg: "#f2f3f0", card: "#ffffff", ink: "#16181b", line: "rgba(22,26,18,.10)" },
  dark: { bg: "#0d0e10", card: "#1d1f22", ink: "#f3f4f6", line: "rgba(255,255,255,.08)" },
} as const;

/** A miniature window: floating sidebar, a card with a lime pill and a meter. */
function MiniWindow({ look }: { look: (typeof LOOK)[keyof typeof LOOK] }) {
  return (
    <div className="flex h-full gap-1.5 p-2" style={{ background: look.bg }}>
      <div className="flex w-6 flex-col items-center gap-1.5 rounded-[9px] py-1.5" style={{ background: look.card, boxShadow: `0 0 0 1px ${look.line}` }}>
        <span className="h-3 w-3 rounded-[4px] bg-[#c5f23a]" />
        <span className="h-1 w-3 rounded-full opacity-30" style={{ background: look.ink }} />
        <span className="h-1 w-3 rounded-full opacity-30" style={{ background: look.ink }} />
      </div>
      <div className="flex flex-1 flex-col gap-1.5 rounded-[11px] p-2" style={{ background: look.card, boxShadow: `0 0 0 1px ${look.line}` }}>
        <span className="h-1.5 w-2/3 rounded-full opacity-70" style={{ background: look.ink }} />
        <span className="h-1 w-1/2 rounded-full opacity-25" style={{ background: look.ink }} />
        <span className="mt-auto h-3 w-10 rounded-full bg-[#c5f23a]" />
      </div>
    </div>
  );
}

const rise = (i: number) => ({ initial: { opacity: 0, y: 14 }, animate: { opacity: 1, y: 0 }, transition: { delay: 0.05 * i, duration: 0.6, ease: [0.22, 1, 0.36, 1] as const } });

export function SettingsView({ locale, accent, density, health, agents, models, version }: { locale: Locale; accent: Accent; density: Density; health: Health | null; agents: AgentInfo[] | null; models: ModelsOverview | null; version: string }) {
  const { t } = useI18n();
  return (
    <div className="space-y-6 lg:space-y-8">
      <motion.div {...rise(0)}>
        <SectionTitle eyebrow={t("settings:eyebrow")} title={t("settings:title")} subtitle={t("settings:subtitle")} />
      </motion.div>

      <motion.div {...rise(1)}>
        <LanguagePanel locale={locale} />
      </motion.div>
      <motion.div {...rise(2)}>
        <AccentPanel initial={accent} />
      </motion.div>
      <motion.div {...rise(2)}>
        <DensityPanel initial={density} />
      </motion.div>

      <div className="grid items-start gap-6 xl:grid-cols-12">
        <motion.div {...rise(3)} className="xl:col-span-7">
          <SystemPanel health={health} />
        </motion.div>
        <motion.div {...rise(4)} className="xl:col-span-5">
          <ShortcutsPanel />
        </motion.div>
      </div>

      <motion.div {...rise(5)}>
        <ModelsPanel agents={agents} llmMode={health?.llmMode ?? null} />
      </motion.div>
      <motion.div {...rise(5)}>
        <ModelHealthPanel overview={models} />
      </motion.div>
      <motion.div {...rise(6)}>
        <AboutPanel version={version} />
      </motion.div>
    </div>
  );
}

// ─── Language ────────────────────────────────────────────────────────────────

function LanguagePanel({ locale }: { locale: Locale }) {
  const { t } = useI18n();
  const router = useRouter();
  const [pending, start] = useTransition();
  const [target, setTarget] = useState<Locale>(locale);
  const names = new Intl.DisplayNames([LOCALE_META[locale].intl], { type: "language" });

  const choose = (l: Locale) => {
    if (l === locale) return;
    setTarget(l);
    start(async () => {
      await setLocale(l);
      router.refresh();
    });
  };

  return (
    <Panel eyebrow={<span className="flex items-center gap-1.5"><Languages className="h-3.5 w-3.5" />{t("settings:lang.eyebrow")}</span>} title={t("settings:lang.title")}>
      <p className="-mt-1 mb-4 text-[13px] text-ink-3">{t("settings:lang.hint")}</p>
      <div className="grid gap-3 sm:grid-cols-3" role="radiogroup" aria-label={t("settings:lang.title")}>
        {LOCALES.map((l) => {
          const on = l === locale;
          const loading = pending && target === l;
          const sample = createTranslator(l)("approvals:toastTitle");
          const dir = dirOf(l);
          return (
            <button
              key={l}
              type="button"
              role="radio"
              aria-checked={on}
              onClick={() => choose(l)}
              lang={l}
              className={cn(
                "group relative overflow-hidden rounded-2xl border p-4 text-start transition-all duration-300 sm:p-5",
                on ? "border-transparent bg-accent-soft ring-2 ring-lime" : "border-line bg-surface-2/60 hover:-translate-y-0.5 hover:border-line-strong",
              )}
            >
              <div className="flex items-start justify-between gap-3">
                <span className="font-display text-[28px] font-medium leading-none tracking-tight text-ink-1">{LOCALE_META[l].native}</span>
                <span className={cn("grid h-6 w-6 shrink-0 place-items-center rounded-full border transition-colors", on ? "border-lime bg-lime text-accent-ink" : "border-line-strong text-transparent")}>
                  {loading ? <span className="h-2.5 w-2.5 animate-spin rounded-full border-2 border-ink-3 border-t-transparent" /> : <Check className="h-3.5 w-3.5" aria-hidden />}
                </span>
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-2 text-[12px] text-ink-3" lang={locale}>
                <span>{names.of(l) ?? LOCALE_META[l].label}</span>
                <span className="text-ink-4">·</span>
                <span className="font-mono text-[11px] uppercase">{l}</span>
                <span className="rounded-full border border-line px-1.5 py-px text-[10.5px]">{dir === "rtl" ? t("settings:lang.rtl") : t("settings:lang.ltr")}</span>
              </div>
              <div className="mt-4 rounded-xl border border-line bg-surface-1/60 px-3 py-2 text-[13px] text-ink-2" dir={dir}>
                {sample}
              </div>
              <div className={cn("mt-2 h-4 text-[11px]", on ? "text-accent" : "text-transparent")} lang={locale} aria-hidden={!on}>{on ? t("settings:lang.current") : ""}</div>
            </button>
          );
        })}
      </div>
    </Panel>
  );
}

// ─── Accent ──────────────────────────────────────────────────────────────────

function AccentPanel({ initial }: { initial: Accent }) {
  const { t } = useI18n();
  const toast = useToast();
  const [current, setCurrent] = useState<Accent>(initial);
  const [, start] = useTransition();

  const choose = (a: Accent) => {
    if (a === current) return;
    document.documentElement.dataset.accent = a; // instant feedback before the cookie round-trip
    setCurrent(a);
    start(async () => {
      await setAccent(a);
      toast({ title: t("settings:accent.updated"), body: t(`accent.${a}` as MessageKey), tone: "good" });
    });
  };

  return (
    <Panel eyebrow={<span className="flex items-center gap-1.5"><Palette className="h-3.5 w-3.5" />{t("settings:accent.eyebrow")}</span>} title={t("settings:accent.title")}>
      <p className="-mt-1 mb-4 text-[13px] text-ink-3">{t("settings:accent.hint")}</p>
      <div className="grid gap-3 sm:grid-cols-3" role="radiogroup" aria-label={t("settings:accent.title")}>
        {ACCENTS.map((a) => {
          const on = a === current;
          return (
            <button
              key={a}
              type="button"
              role="radio"
              aria-checked={on}
              onClick={() => choose(a)}
              className={cn("group relative rounded-[22px] p-2.5 text-start transition-all duration-300", on ? "bg-accent-soft ring-2 ring-lime" : "bg-surface-2/60 ring-1 ring-line hover:-translate-y-0.5 hover:ring-line-strong")}
            >
              <div className="relative h-24 overflow-hidden rounded-[16px]" aria-hidden dir="ltr">
                {a === "system" ? (
                  <>
                    <div className="absolute inset-0">
                      <MiniWindow look={LOOK.light} />
                    </div>
                    <div className="absolute inset-0" style={{ clipPath: "polygon(62% 0, 100% 0, 100% 100%, 38% 100%)" }}>
                      <MiniWindow look={LOOK.dark} />
                    </div>
                  </>
                ) : (
                  <MiniWindow look={LOOK[a]} />
                )}
              </div>
              <div className="mt-3 flex items-center justify-between gap-2 px-1">
                <span className="text-[13.5px] font-semibold text-ink-1">{t(`accent.${a}` as MessageKey)}</span>
                <span className={cn("grid h-5 w-5 place-items-center rounded-full transition-all duration-300", on ? "scale-100 bg-lime text-accent-ink" : "scale-75 bg-surface-3 text-transparent")}>
                  <Check className="h-3 w-3" aria-hidden />
                </span>
              </div>
              <div className="mt-0.5 line-clamp-2 px-1 pb-1 text-[11.5px] leading-snug text-ink-3">{t(`settings:accent.desc.${a}` as MessageKey)}</div>
            </button>
          );
        })}
      </div>
    </Panel>
  );
}

/** Scales the whole interface (CSS zoom, see globals.css) so it fits laptop screens without browser zoom. */
function DensityPanel({ initial }: { initial: Density }) {
  const { t } = useI18n();
  const toast = useToast();
  const [current, setCurrent] = useState<Density>(initial);
  const [, start] = useTransition();

  const choose = (d: Density) => {
    if (d === current) return;
    document.documentElement.dataset.density = d; // instant feedback before the cookie round-trip
    setCurrent(d);
    start(async () => {
      await setDensity(d);
      toast({ title: t("settings:density.updated"), body: t(`settings:density.${d}` as MessageKey), tone: "good" });
    });
  };

  return (
    <Panel eyebrow={<span className="flex items-center gap-1.5"><ScanText className="h-3.5 w-3.5" />{t("settings:density.eyebrow")}</span>} title={t("settings:density.title")}>
      <p className="-mt-1 mb-4 text-[13px] text-ink-3">{t("settings:density.hint")}</p>
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4" role="radiogroup" aria-label={t("settings:density.title")}>
        {DENSITIES.map((d) => {
          const on = d === current;
          return (
            <button
              key={d}
              type="button"
              role="radio"
              aria-checked={on}
              onClick={() => choose(d)}
              className={cn("rounded-2xl px-3.5 py-3 text-start transition-all duration-300", on ? "bg-accent-soft ring-2 ring-lime" : "bg-surface-2/60 ring-1 ring-line hover:ring-line-strong")}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[13.5px] font-semibold text-ink-1">{t(`settings:density.${d}` as MessageKey)}</span>
                {on && <Check className="h-3.5 w-3.5 text-accent" aria-hidden />}
              </div>
              <div className="mt-0.5 text-[11.5px] leading-snug text-ink-3">{t(`settings:density.desc.${d}` as MessageKey)}</div>
            </button>
          );
        })}
      </div>
    </Panel>
  );
}

// ─── System ──────────────────────────────────────────────────────────────────

function HealthPill({ ok }: { ok: boolean }) {
  const { t } = useI18n();
  return ok ? (
    <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-good/30 bg-good/10 px-2 py-0.5 text-[11.5px] font-medium text-ink-1">
      <CheckCircle2 className="h-3.5 w-3.5 text-good-ink" aria-hidden />
      {t("settings:system.healthy")}
    </span>
  ) : (
    <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-critical/35 bg-critical/10 px-2 py-0.5 text-[11.5px] font-medium text-ink-1">
      <XCircle className="h-3.5 w-3.5 text-critical-ink" aria-hidden />
      {t("settings:system.down")}
    </span>
  );
}

function ServiceRow({ icon, name, body, detail, ok }: { icon: ReactNode; name: string; body: string; detail?: ReactNode; ok: boolean }) {
  return (
    <div className="flex items-start gap-3.5 py-3.5">
      <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-line bg-surface-2 text-ink-2 [&>svg]:h-[18px] [&>svg]:w-[18px]">{icon}</span>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-[14px] font-medium text-ink-1">{name}</span>
          <HealthPill ok={ok} />
        </div>
        <div className="mt-0.5 text-[12.5px] text-ink-3">{body}</div>
        {detail && <div className="mt-1.5">{detail}</div>}
      </div>
    </div>
  );
}

function Code({ children }: { children: ReactNode }) {
  return (
    <code className="inline-block rounded-md border border-line bg-surface-inset px-1.5 py-0.5 font-mono text-[11.5px] text-ink-1" dir="ltr">
      {children}
    </code>
  );
}

function SystemPanel({ health }: { health: Health | null }) {
  const { t } = useI18n();
  if (!health) {
    return (
      <Panel eyebrow={t("settings:system.eyebrow")} title={t("settings:system.title")}>
        <EmptyState icon={<ServerCrash className="h-5 w-5" />} title={t("state.orchestratorDown")} hint={t("settings:system.unreachable")} />
      </Panel>
    );
  }
  const allOk = health.status === "ok";
  const mock = health.llmMode === "mock";
  return (
    <Panel
      eyebrow={t("settings:system.eyebrow")}
      title={t("settings:system.title")}
      action={
        <span className={cn("inline-flex items-center gap-2 text-[12.5px]", allOk ? "text-ink-1" : "text-warning")}>
          <span className={cn("pulse-dot", allOk ? "text-good-ink" : "text-warning")} style={{ width: 7, height: 7 }} aria-hidden />
          {allOk ? t("settings:system.ok") : t("settings:system.degraded")}
        </span>
      }
    >
      <div className="divide-y divide-line">
        <ServiceRow
          icon={<Database />}
          name={t("settings:system.postgres")}
          body={t("settings:system.postgresBody")}
          ok={health.postgres.ok}
          detail={health.postgres.pgvector ? <Code>{t("settings:system.pgvector", { version: health.postgres.pgvector })}</Code> : <span className="text-[12px] text-warning">{t("settings:system.pgvectorMissing")}</span>}
        />
        <ServiceRow icon={<Radio />} name={t("settings:system.redis")} body={t("settings:system.redisBody")} ok={health.redis.ok} />
        <div className="flex items-start gap-3.5 py-3.5">
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-line bg-surface-2 text-ink-2">
            <Cpu className="h-[18px] w-[18px]" aria-hidden />
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[14px] font-medium text-ink-1">{t("settings:system.llm")}</span>
              <span className={cn("inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11.5px] font-medium text-ink-1", mock ? "border-warning/30 bg-warning/10" : "border-accent-line bg-accent-soft")}>
                <Zap className={cn("h-3.5 w-3.5", mock ? "text-warning" : "text-accent")} aria-hidden />
                {mock ? t("settings:system.mock") : t("settings:system.live")}
              </span>
            </div>
            <p className="mt-1 text-[12.5px] leading-relaxed text-ink-2">{mock ? t("settings:system.mockBody") : t("settings:system.liveBody")}</p>
            {mock && (
              <div className="mt-3 rounded-xl border border-line bg-surface-inset/70 p-3">
                <div className="text-[12px] text-ink-3">{t("settings:system.envTitle")}</div>
                <ul className="mt-2.5 space-y-2.5">
                  <EnvRow code="LLM_MODE=live" label={t("settings:system.envMode")} />
                  <EnvRow code="ANTHROPIC_API_KEY · OPENAI_API_KEY · XAI_API_KEY" label={t("settings:system.envKeys")} />
                  <EnvRow code="MODEL_CPO=openai:gpt-5:high" label={t("settings:system.envOverride")} />
                </ul>
              </div>
            )}
          </div>
        </div>
      </div>
    </Panel>
  );
}

function EnvRow({ code, label }: { code: string; label: string }) {
  return (
    <li className="flex flex-col gap-1">
      <span className="text-[12px] text-ink-2">{label}</span>
      <span className="max-w-full overflow-x-auto">
        <Code>{code}</Code>
      </span>
    </li>
  );
}

// ─── Shortcuts ───────────────────────────────────────────────────────────────

function ShortcutsPanel() {
  const { t } = useI18n();
  const Row = ({ keys, label }: { keys: ReactNode; label: string }) => (
    <li className="flex min-h-10 items-center justify-between gap-4 py-1.5">
      <span className="text-[13px] text-ink-2">{label}</span>
      <span className="flex shrink-0 items-center gap-1" dir="ltr">
        {keys}
      </span>
    </li>
  );
  const or = <span className="px-1 text-[11px] text-ink-4">{t("settings:keys.or")}</span>;
  return (
    <Panel eyebrow={<span className="flex items-center gap-1.5"><Keyboard className="h-3.5 w-3.5" />{t("settings:keys.eyebrow")}</span>} title={t("settings:keys.title")}>
      <div className="eyebrow mb-1">{t("settings:keys.global")}</div>
      <ul className="divide-y divide-line">
        <Row label={t("settings:keys.palette")} keys={<><Kbd>Ctrl</Kbd><Kbd>K</Kbd>{or}<Kbd>⌘</Kbd><Kbd>K</Kbd></>} />
        <Row label={t("settings:keys.paletteAlt")} keys={<Kbd>/</Kbd>} />
        <Row label={t("settings:keys.close")} keys={<Kbd>Esc</Kbd>} />
      </ul>
      <div className="eyebrow mb-1 mt-5">{t("settings:keys.approvals")}</div>
      <ul className="divide-y divide-line">
        <Row label={t("settings:keys.next")} keys={<Kbd>J</Kbd>} />
        <Row label={t("settings:keys.prev")} keys={<Kbd>K</Kbd>} />
        <Row label={t("settings:keys.approve")} keys={<Kbd>A</Kbd>} />
        <Row label={t("settings:keys.reject")} keys={<Kbd>R</Kbd>} />
        <Row label={t("settings:keys.expand")} keys={<Kbd>E</Kbd>} />
      </ul>
    </Panel>
  );
}

// ─── Models ──────────────────────────────────────────────────────────────────

function ModelsPanel({ agents, llmMode }: { agents: AgentInfo[] | null; llmMode: "mock" | "live" | null }) {
  const { t, f } = useI18n();
  if (!agents) {
    return (
      <Panel eyebrow={t("settings:models.eyebrow")} title={t("settings:models.title")}>
        <EmptyState icon={<ServerCrash className="h-5 w-5" />} title={t("state.orchestratorDown")} hint={t("state.orchestratorDownHint")} />
      </Panel>
    );
  }
  const rows = [...agents].sort((a, b) => AGENT_META[a.role].order - AGENT_META[b.role].order);
  const th = "px-3 py-2.5 text-start text-[11px] font-medium uppercase tracking-[0.06em] text-ink-3 whitespace-nowrap";
  return (
    <Panel eyebrow={t("settings:models.eyebrow")} title={t("settings:models.title")}>
      <p className="-mt-1 mb-4 text-[13px] text-ink-3">{t("settings:models.hint")}</p>
      <div className="-mx-2 overflow-x-auto px-2">
        <table className="w-full min-w-[620px] border-collapse text-[13px]">
          <thead>
            <tr className="border-b border-line-strong">
              <th className={th}>{t("settings:models.agent")}</th>
              <th className={th}>{t("settings:models.provider")}</th>
              <th className={th}>{t("settings:models.model")}</th>
              <th className={th}>{t("settings:models.effort")}</th>
              <th className={cn(th, "text-end")}>{t("settings:models.tokens")}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((a) => (
              <tr key={a.role} className="border-b border-line">
                <td className="px-3 py-2.5">
                  <span className="flex items-center gap-2.5">
                    <AgentAvatar role={a.role} size={26} />
                    <span>
                      <span className="block text-ink-1">{t(`agent.${a.role}` as MessageKey)}</span>
                      <span className="block text-[11.5px] text-ink-3">{t(`agentTitle.${a.role}` as MessageKey)}</span>
                    </span>
                  </span>
                </td>
                <td className="px-3 py-2.5 text-ink-2">{providerLabel(t, a.model.provider)}</td>
                <td className="px-3 py-2.5">
                  <span className="font-mono text-[12px] text-ink-1" dir="ltr">{a.model.model}</span>
                </td>
                <td className="px-3 py-2.5 text-ink-2">{effortLabel(t, a.model.effort)}</td>
                <td className="px-3 py-2.5 text-end text-ink-2 tabular">{f.compact(a.model.maxOutputTokens)}</td>
              </tr>
            ))}
            <tr>
              <td className="px-3 py-2.5">
                <span className="flex items-center gap-2.5">
                  <AgentAvatar role="critic" size={26} />
                  <span>
                    <span className="block text-ink-1">{t("agent.critic")}</span>
                    <span className="block text-[11.5px] text-ink-3">{t("agentTitle.critic")}</span>
                  </span>
                </span>
              </td>
              <td colSpan={4} className="px-3 py-2.5 text-[12.5px] text-ink-3">
                {t("settings:models.critic")}
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      {llmMode === "mock" && <p className="mt-4 text-[12px] leading-relaxed text-ink-3">{t("settings:models.mockNote")}</p>}
    </Panel>
  );
}

// ─── About ───────────────────────────────────────────────────────────────────

function AboutPanel({ version }: { version: string }) {
  const { t } = useI18n();
  return (
    <section className="panel ring-glow relative overflow-hidden p-5 sm:p-7">
      <div className="relative grid gap-6 lg:grid-cols-[1.2fr_1fr] lg:items-center">
        <div>
          <div className="eyebrow">{t("settings:about.eyebrow")}</div>
          <h2 className="mt-2 font-display text-[26px] font-semibold tracking-[-0.03em] text-ink-1">{t("settings:about.title")}</h2>
          <div className="mt-1 font-mono text-[12px] text-ink-3">
            {t("settings:about.version", { version })}
          </div>
          <p className="mt-3 max-w-xl text-[13.5px] leading-relaxed text-ink-2">{t("settings:about.body")}</p>
        </div>
        <div className="rounded-2xl border border-line bg-surface-inset/60 p-4">
          <div className="text-[12px] text-ink-3">{t("settings:about.docs")}</div>
          <ul className="mt-3 space-y-3">
            {[
              { path: "docs/PLAN.md", label: t("settings:about.plan") },
              { path: "docs/AGENTS.md", label: t("settings:about.agentsDoc") },
            ].map((d) => (
              <li key={d.path} className="flex items-start gap-3">
                <FileText className="mt-0.5 h-4 w-4 shrink-0 text-accent" aria-hidden />
                <span className="min-w-0">
                  <Code>{d.path}</Code>
                  <span className="mt-1 block text-[12.5px] text-ink-2">{d.label}</span>
                </span>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </section>
  );
}
