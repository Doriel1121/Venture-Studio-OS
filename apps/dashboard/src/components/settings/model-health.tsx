"use client";

import { Activity, CheckCircle2, CircleAlert, CircleX, RefreshCw, RotateCcw, Wand2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { checkModels, setModelOverride, setModelPolicy } from "@/app/actions";
import { useI18n } from "@/i18n/client";
import type { MessageKey } from "@/i18n/translator";
import type { AgentRole, ModelStatus, ModelsOverview } from "@/lib/types";
import { AGENT_META } from "@/lib/agents";
import { AgentAvatar, RelativeTime } from "../ui/domain";
import { useToast } from "../ui/interactive";
import { Button, Panel, cn } from "../ui/primitives";

const STATUS_TONE: Record<ModelStatus, { icon: typeof CheckCircle2; className: string }> = {
  ok: { icon: CheckCircle2, className: "text-good-ink border-good/30 bg-good/10" },
  degraded: { icon: CircleAlert, className: "text-warning border-warning/30 bg-warning/10" },
  quota_exhausted: { icon: CircleAlert, className: "text-warning border-warning/30 bg-warning/10" },
  no_quota: { icon: CircleX, className: "text-critical-ink border-critical/35 bg-critical/10" },
  retired: { icon: CircleX, className: "text-critical-ink border-critical/35 bg-critical/10" },
  auth: { icon: CircleX, className: "text-critical-ink border-critical/35 bg-critical/10" },
  error: { icon: CircleAlert, className: "text-warning border-warning/30 bg-warning/10" },
};

const roleLabel = (t: ReturnType<typeof useI18n>["t"], slot: string) => (slot in AGENT_META ? t(`agent.${slot}` as MessageKey) : t("settings:health.webResearch"));

/**
 * Studio self-diagnosis for models: does every configured model still answer, what replaces a broken one (verified
 * by a real request), and one-click switches that are stored as runtime overrides (.env is never edited).
 */
export function ModelHealthPanel({ overview }: { overview: ModelsOverview | null }) {
  const { t } = useI18n();
  const router = useRouter();
  const toast = useToast();
  const [busy, start] = useTransition();
  const [pending, setPending] = useState<string | null>(null);
  if (!overview) return null;

  const health = overview.health;
  const overrides = overview.slots.filter((s) => s.source === "override");
  const run = (id: string, fn: () => Promise<{ ok: boolean; error?: string }>, success: string) => {
    setPending(id);
    start(async () => {
      const res = await fn();
      setPending(null);
      if (res.ok) {
        toast({ title: success, tone: "good" });
        router.refresh();
      } else toast({ title: t("settings:health.error"), body: res.error, tone: "critical" });
    });
  };
  const switchAll = (slots: string[], to: string) =>
    run(`switch:${to}`, async () => {
      for (const slot of slots) {
        const res = await setModelOverride(slot, to);
        if (!res.ok) return res;
      }
      return { ok: true };
    }, t("settings:health.switched", { model: to.split(":")[1] ?? to, count: slots.length }));

  return (
    <div id="models" className="scroll-mt-24">
      <Panel
        eyebrow={t("settings:health.eyebrow")}
        title={t("settings:health.title")}
        action={
          overview.llmMode === "live" && (
            <Button variant="secondary" size="sm" disabled={busy} aria-busy={pending === "check"} onClick={() => run("check", checkModels, t("settings:health.checked"))}>
              <RefreshCw className={cn("h-3.5 w-3.5", pending === "check" && "animate-spin")} />
              {t("settings:health.checkNow")}
            </Button>
          )
        }
      >
        <p className="-mt-1 mb-4 text-[13px] text-ink-3">{t("settings:health.lead")}</p>

        {overview.llmMode === "mock" ? (
          <p className="text-[13px] text-ink-3">{t("settings:health.mock")}</p>
        ) : !health || health.models.length === 0 ? (
          <p className="text-[13px] text-ink-3">{t("settings:health.never")}</p>
        ) : (
          <>
            <p className="mb-3 flex items-center gap-1.5 text-[12px] text-ink-3">
              <Activity className="h-3.5 w-3.5" />
              {t("settings:health.lastChecked")} <RelativeTime date={health.checkedAt} className="text-[12px]" />
            </p>
            <ul className="space-y-2.5">
              {health.models.map((m) => {
                const tone = STATUS_TONE[m.status];
                const Icon = tone.icon;
                const target = m.suggestion ? `${m.provider}:${m.suggestion}` : null;
                return (
                  <li key={`${m.provider}:${m.model}`} className="rounded-xl border border-line bg-surface-2/40 p-3">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-[12.5px] text-ink-1" dir="ltr">
                            {m.provider}:{m.model}
                          </span>
                          <span className={cn("inline-flex items-center gap-1 rounded-full border px-2 py-px text-[11px] font-medium", tone.className)}>
                            <Icon className="h-3 w-3" aria-hidden />
                            {t(`settings:health.status.${m.status}` as MessageKey)}
                          </span>
                        </div>
                        <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                          {m.slots.map((slot) => (
                            <span key={slot} className="inline-flex items-center gap-1 rounded-full border border-line px-1.5 py-px text-[11px] text-ink-2">
                              {slot in AGENT_META && <AgentAvatar role={slot as AgentRole} size={14} />}
                              {roleLabel(t, slot)}
                            </span>
                          ))}
                        </div>
                        {m.status !== "ok" && <p className="mt-1.5 text-[12.5px] text-ink-2">{t(`settings:health.explain.${m.status}` as MessageKey)}</p>}
                      </div>
                      {target && (
                        <Button variant="primary" size="sm" disabled={busy} aria-busy={pending === `switch:${target}`} onClick={() => switchAll(m.slots, target)}>
                          <Wand2 className="h-3.5 w-3.5" />
                          {t("settings:health.switchTo", { model: m.suggestion!, count: m.slots.length })}
                        </Button>
                      )}
                    </div>
                    {m.detail && m.status !== "ok" && (
                      <details className="mt-2 text-[11.5px] text-ink-3">
                        <summary className="cursor-pointer select-none hover:text-ink-2">{t("runs:failure.details")}</summary>
                        <p className="mt-1 break-words font-mono" dir="ltr">
                          {m.detail}
                        </p>
                      </details>
                    )}
                  </li>
                );
              })}
            </ul>
            {health.autoSwitched.length > 0 && (
              <p className="mt-3 text-[12px] text-ink-3">{t("settings:health.autoSwitched", { list: health.autoSwitched.map((s) => `${roleLabel(t, s.slot)} → ${s.to.split(":")[1]}`).join(", ") })}</p>
            )}
          </>
        )}

        {overrides.length > 0 && (
          <div className="mt-5 border-t border-line pt-4">
            <div className="mb-2 text-[12px] font-medium text-ink-2">{t("settings:health.overrides")}</div>
            <ul className="space-y-1.5">
              {overrides.map((o) => (
                <li key={o.slot} className="flex flex-wrap items-center justify-between gap-2 text-[12.5px]">
                  <span className="min-w-0 text-ink-1">
                    {roleLabel(t, o.slot)}: <span className="font-mono" dir="ltr">{o.provider}:{o.model}</span>
                    <span className="ms-2 text-ink-3">{t("settings:health.configured", { model: o.configured, env: o.envKey })}</span>
                  </span>
                  <Button variant="ghost" size="sm" disabled={busy} onClick={() => run(`reset:${o.slot}`, () => setModelOverride(o.slot, null), t("settings:health.reset"))}>
                    <RotateCcw className="h-3.5 w-3.5" />
                    {t("settings:health.resetToEnv")}
                  </Button>
                </li>
              ))}
            </ul>
          </div>
        )}

        {overview.llmMode === "live" && (
          <label className="mt-5 flex cursor-pointer items-start gap-3 border-t border-line pt-4">
            <input
              type="checkbox"
              className="mt-0.5 h-4 w-4 accent-[var(--accent)]"
              checked={overview.policy.autoSwitch}
              disabled={busy}
              onChange={(e) => run("policy", () => setModelPolicy(e.target.checked), e.target.checked ? t("settings:health.autoOn") : t("settings:health.autoOff"))}
            />
            <span>
              <span className="block text-[13px] font-medium text-ink-1">{t("settings:health.autoSwitch")}</span>
              <span className="block text-[12px] leading-relaxed text-ink-3">{t("settings:health.autoSwitchHint")}</span>
            </span>
          </label>
        )}
      </Panel>
    </div>
  );
}
