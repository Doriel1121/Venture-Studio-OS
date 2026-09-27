"use client";

import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  CircleSlash,
  Cloud,
  FlaskConical,
  KeyRound,
  Link2,
  Loader2,
  Lock,
  PlugZap,
  Radio,
  RefreshCw,
  Server,
  ShieldCheck,
  Terminal,
  Unplug,
  Users,
  Vault,
  type LucideIcon,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition, type ReactNode } from "react";
import { disconnectIntegration, saveConnection, testIntegration } from "@/app/(studio)/governance/actions";
import { useI18n } from "@/i18n/client";
import type { MessageKey } from "@/i18n/translator";
import { RelativeTime } from "../ui/domain";
import { Dialog, Field, Input, useToast } from "../ui/interactive";
import { Button, Chip, cn } from "../ui/primitives";
import { GenericChip, KillBanner, ModeChip, RiskChip, SelectBox, VentureSelect, rise, useUrlParams } from "./ui";
import type { ConnectionSource, IntegrationDto, IntegrationsResponse, KillSwitchState, StoredConnection, VentureRef } from "./types";

/** The roadmap phase the studio is in: integrations whose live adapter lands later are simulation-only for now. */
const CURRENT_PHASE = 5;

const SOURCE_META: Record<"venture" | "studio" | "env" | "none", { icon: LucideIcon; color: string }> = {
  venture: { icon: Link2, color: "var(--good-ink)" },
  studio: { icon: Users, color: "var(--good-ink)" },
  env: { icon: Terminal, color: "var(--accent-2)" },
  none: { icon: CircleSlash, color: "var(--ink-3)" },
};

export function IntegrationsView({ data, productId, ventures, killSwitch }: { data: IntegrationsResponse; productId: string | null; ventures: VentureRef[]; killSwitch: KillSwitchState | null }) {
  const { t, f } = useI18n();
  const { update, pending } = useUrlParams();
  const [connecting, setConnecting] = useState<IntegrationDto | null>(null);
  const connected = data.integrations.filter((i) => i.connection.source !== null).length;
  const liveNow = data.integrations.filter((i) => i.livePhase <= CURRENT_PHASE).length;
  const live = data.actionsMode === "live";

  return (
    <div className="space-y-6 lg:space-y-8">
      {killSwitch && <KillBanner state={killSwitch} />}

      <motion.div {...rise(0)}>
        <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div className="min-w-0">
            <div className="eyebrow mb-2">{t("governance:int.eyebrow")}</div>
            <h1 className="font-display text-[28px] font-medium leading-tight tracking-tight text-ink-1 sm:text-[34px]">{t("governance:int.title")}</h1>
            <p className="mt-2 max-w-2xl text-[14.5px] leading-relaxed text-ink-2">{t("governance:int.subtitle")}</p>
          </div>
          <div className="flex w-full items-center gap-2 sm:w-auto">
            {pending && <Loader2 className="h-4 w-4 animate-spin text-ink-3" aria-hidden />}
            <VentureSelect ventures={ventures} value={productId ?? ""} onChange={(v) => update({ venture: v })} allLabel={t("governance:venture.studioWide")} className="w-full sm:w-64" />
          </div>
        </div>
      </motion.div>

      {/* Mode + vault */}
      <motion.div {...rise(1)} className="grid gap-4 lg:grid-cols-2">
        <section className={cn("panel relative overflow-hidden p-5 sm:p-6", !live && "ring-glow")}>
          <div
            className="pointer-events-none absolute inset-0"
            style={{ background: `radial-gradient(70% 120% at 0% 0%, color-mix(in oklab, ${live ? "var(--good)" : "var(--accent-2)"} 14%, transparent), transparent 70%)` }}
            aria-hidden
          />
          <div className="relative flex items-start gap-4">
            <span className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl border border-line-strong bg-surface-2">
              {live ? <Radio className="h-5 w-5 text-good-ink" aria-hidden /> : <FlaskConical className="h-5 w-5 text-accent-2" aria-hidden />}
            </span>
            <div className="min-w-0">
              <div className="eyebrow">{t("governance:int.modeEyebrow")}</div>
              <div className="mt-1.5 flex flex-wrap items-center gap-2">
                <h2 className="font-display text-[20px] font-medium text-ink-1">{t(live ? "governance:int.modeLive" : "governance:int.modeMock")}</h2>
                <span className="rounded-md border border-line-strong bg-surface-inset px-1.5 py-0.5 font-mono text-[11px] text-ink-2" dir="ltr">
                  ACTIONS_MODE={data.actionsMode}
                </span>
              </div>
              <p className="mt-2 text-[13px] leading-relaxed text-ink-2">{t(live ? "governance:int.modeLiveBody" : "governance:int.modeMockBody")}</p>
            </div>
          </div>
        </section>

        <section className="panel relative overflow-hidden p-5 sm:p-6">
          <div className="relative flex items-start gap-4">
            <span className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl border border-line-strong bg-surface-2">
              <Vault className={cn("h-5 w-5", data.vaultAvailable ? "text-good-ink" : "text-warning")} aria-hidden />
            </span>
            <div className="min-w-0 flex-1">
              <div className="eyebrow">{t("governance:int.vaultEyebrow")}</div>
              <h2 className="mt-1.5 font-display text-[20px] font-medium text-ink-1">{t(data.vaultAvailable ? "governance:int.vaultOn" : "governance:int.vaultOff")}</h2>
              <p className="mt-2 text-[13px] leading-relaxed text-ink-2">{t(data.vaultAvailable ? "governance:int.vaultOnBody" : "governance:int.vaultOffBody")}</p>
              {!data.vaultAvailable && (
                <div className="mt-3 space-y-2">
                  <pre className="overflow-x-auto rounded-xl border border-line bg-surface-inset px-3 py-2.5 font-mono text-[12px] leading-relaxed text-ink-1 [font-variant-ligatures:none]" dir="ltr">
                    {"pnpm --filter @vsos/orchestrator vault:keygen\n# .env → VAULT_KEY=<32-byte base64 key>"}
                  </pre>
                  <p className="text-[12px] leading-relaxed text-ink-3">{t("governance:int.vaultEnvStill")}</p>
                </div>
              )}
            </div>
          </div>
        </section>
      </motion.div>

      <motion.div {...rise(2)} className="flex flex-wrap items-center gap-x-6 gap-y-2 text-[12.5px] text-ink-3">
        <span>
          <span className="num text-[18px] font-semibold text-ink-1">{f.number(connected)}</span> / {f.number(data.integrations.length)} {t("governance:int.connectedCount")}
        </span>
        <span>
          <span className="num text-[18px] font-semibold text-ink-1">{f.number(liveNow)}</span> {t("governance:int.liveNowCount")}
        </span>
        <span className="inline-flex items-center gap-1.5">
          <ShieldCheck className="h-3.5 w-3.5 text-accent" aria-hidden />
          {t("governance:int.secretsNote")}
        </span>
      </motion.div>

      <div className={cn("grid items-start gap-4 transition-opacity xl:grid-cols-2", pending && "opacity-60")}>
        {data.integrations.map((i, idx) => (
          <motion.div key={i.id} {...rise(3 + Math.min(idx, 6))} className="min-w-0">
            <IntegrationCard integration={i} productId={productId} ventures={ventures} onConnect={() => setConnecting(i)} vaultAvailable={data.vaultAvailable} />
          </motion.div>
        ))}
      </div>

      {connecting && (
        <ConnectDialog
          key={connecting.id}
          integration={connecting}
          onClose={() => setConnecting(null)}
          productId={productId}
          ventures={ventures}
          vaultAvailable={data.vaultAvailable}
        />
      )}
    </div>
  );
}

/** The stored connection that applies to the scope being viewed (venture row first, then studio). */
function storedFor(i: IntegrationDto, productId: string | null): StoredConnection | null {
  const active = i.connection.stored.filter((s) => s.status !== "disconnected");
  return (productId ? active.find((s) => s.productId === productId) : undefined) ?? active.find((s) => s.productId === null) ?? null;
}

function SourceChip({ source }: { source: ConnectionSource }) {
  const { t } = useI18n();
  const key = source ?? "none";
  const m = SOURCE_META[key];
  return <GenericChip icon={m.icon} color={m.color} label={t(`governance:source.conn.${key}` as MessageKey)} />;
}

function IntegrationCard({
  integration: i,
  productId,
  ventures,
  onConnect,
  vaultAvailable,
}: {
  integration: IntegrationDto;
  productId: string | null;
  ventures: VentureRef[];
  onConnect: () => void;
  vaultAvailable: boolean;
}) {
  const { t, f } = useI18n();
  const router = useRouter();
  const toast = useToast();
  const [showTools, setShowTools] = useState(false);
  const [showNeeds, setShowNeeds] = useState(false);
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);
  const [test, setTest] = useState<{ ok: boolean; detail: string } | null>(null);
  const [busy, start] = useTransition();
  const stored = storedFor(i, productId);
  const liveNow = i.livePhase <= CURRENT_PHASE;
  const source = i.connection.source;
  const noCreds = i.credentials.length === 0;
  const scopeName = stored?.productId ? ventures.find((v) => v.id === stored.productId)?.name : null;
  const missingLabels = i.connection.missing.map((k) => i.credentials.find((c) => c.key === k)?.label ?? k);

  const runTest = () =>
    start(async () => {
      const res = await testIntegration(i.id, productId);
      if (res.ok) {
        setTest({ ok: res.data.ok, detail: res.data.detail });
        router.refresh();
      } else setTest({ ok: false, detail: res.error });
    });

  const disconnect = () =>
    start(async () => {
      const res = await disconnectIntegration(i.id, stored?.productId ?? null);
      if (res.ok) {
        toast({ title: t("governance:int.disconnected", { name: i.name }), tone: "good" });
        setConfirmDisconnect(false);
        router.refresh();
      } else toast({ title: t("governance:error.save"), body: res.error, tone: "critical" });
    });

  return (
    <section className="panel flex h-full flex-col overflow-hidden">
      <div className="flex items-start gap-4 p-5 sm:p-6">
        <span className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl border border-line-strong bg-[linear-gradient(145deg,var(--surface-3),var(--surface-inset))] font-display text-[18px] font-semibold text-ink-1">
          {i.name.slice(0, 1)}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="font-display text-[18px] font-medium tracking-tight text-ink-1">{i.name}</h2>
            {liveNow ? (
              <Chip tone="good">
                <Radio className="h-3 w-3" aria-hidden />
                {t("governance:int.liveNow")}
              </Chip>
            ) : (
              <Chip>
                <Cloud className="h-3 w-3" aria-hidden />
                {t("governance:int.livePhase", { phase: i.livePhase })}
              </Chip>
            )}
          </div>
          <p className="mt-1 text-[13px] leading-relaxed text-ink-2 rtl:text-right" dir="auto">
            {i.description}
          </p>
        </div>
      </div>

      {/* Connection */}
      <div className="mx-5 rounded-2xl border border-line bg-surface-inset/60 p-4 sm:mx-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <SourceChip source={source} />
            {stored && stored.status === "error" && <GenericChip icon={AlertTriangle} color="var(--critical-ink)" label={t("governance:int.statusError")} />}
            {scopeName && <span className="text-[12px] text-ink-3">{scopeName}</span>}
          </div>
          {stored?.lastCheckedAt && (
            <span className="text-[11.5px] text-ink-3">
              {t("governance:int.lastCheck")} <RelativeTime date={stored.lastCheckedAt} />
            </span>
          )}
        </div>

        {noCreds ? (
          <p className="mt-3 text-[12.5px] leading-relaxed text-ink-3">{t("governance:int.noCredentials")}</p>
        ) : (
          <>
            {stored && Object.keys(stored.hints).length > 0 && (
              <ul className="mt-3 flex flex-wrap gap-2">
                {Object.entries(stored.hints).map(([k, v]) => (
                  <li key={k} className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-surface-2 px-2 py-1 text-[11.5px]">
                    <KeyRound className="h-3 w-3 text-ink-4" aria-hidden />
                    <span className="text-ink-3">{i.credentials.find((c) => c.key === k)?.label ?? k}</span>
                    <span className="font-mono text-ink-1" dir="ltr">
                      {v}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            {source === "env" && (
              <p className="mt-3 text-[12.5px] leading-relaxed text-ink-3">
                {t("governance:int.fromEnv")}{" "}
                <span className="font-mono text-ink-2" dir="ltr">
                  {i.credentials.filter((c) => c.env).map((c) => c.env).join(", ")}
                </span>
              </p>
            )}
            {missingLabels.length > 0 && (
              <p className="mt-3 flex items-start gap-1.5 text-[12.5px] leading-relaxed text-ink-2">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warning" aria-hidden />
                <span>
                  {t("governance:int.missing")} <span className="text-ink-1">{missingLabels.join(" · ")}</span>
                </span>
              </p>
            )}
          </>
        )}
        {stored?.lastError && (
          <p className="mt-3 rounded-lg border border-critical/30 bg-critical/10 px-2.5 py-1.5 text-[12px] text-critical-ink rtl:text-right" dir="auto">
            {stored.lastError}
          </p>
        )}
        <AnimatePresence>
          {test && (
            <motion.p
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: "auto" }}
              exit={{ opacity: 0, height: 0 }}
              className={cn("mt-3 flex items-start gap-2 rounded-lg border px-2.5 py-2 text-[12.5px]", test.ok ? "border-good/30 bg-good/10 text-ink-1" : "border-critical/30 bg-critical/10 text-ink-1")}
              role="status"
            >
              {test.ok ? <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-good-ink" aria-hidden /> : <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-critical-ink" aria-hidden />}
              <span>
                <span className="font-medium">{t(test.ok ? "governance:int.testOk" : "governance:int.testFail")}</span> <span className="text-ink-2 rtl:text-right" dir="auto">{test.detail}</span>
              </span>
            </motion.p>
          )}
        </AnimatePresence>
      </div>

      {/* Actions */}
      <div className="flex flex-wrap items-center gap-2 px-5 pt-4 sm:px-6">
        {!noCreds && (
          <Button variant={source ? "secondary" : "primary"} size="sm" onClick={onConnect} className="h-10" title={!vaultAvailable ? t("governance:int.vaultOff") : undefined}>
            <PlugZap className="h-4 w-4" aria-hidden />
            {t(stored ? "governance:int.update" : "governance:int.connect")}
          </Button>
        )}
        {i.testable && (
          <Button variant="ghost" size="sm" onClick={runTest} disabled={busy || source === null} className="h-10">
            {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <RefreshCw className="h-4 w-4" aria-hidden />}
            {t("governance:int.test")}
          </Button>
        )}
        {stored &&
          (confirmDisconnect ? (
            <span className="ms-auto flex items-center gap-1">
              <span className="me-1 text-[12px] text-ink-3">{t("governance:int.disconnectConfirm")}</span>
              <Button variant="ghost" size="sm" onClick={() => setConfirmDisconnect(false)} disabled={busy} className="h-10">
                {t("action.cancel")}
              </Button>
              <Button variant="danger" size="sm" onClick={disconnect} disabled={busy} className="h-10">
                {t("governance:int.disconnect")}
              </Button>
            </span>
          ) : (
            <Button variant="ghost" size="sm" onClick={() => setConfirmDisconnect(true)} className="ms-auto h-10 text-critical-ink hover:text-critical-ink">
              <Unplug className="h-4 w-4" aria-hidden />
              {t("governance:int.disconnect")}
            </Button>
          ))}
      </div>

      {/* Expanders */}
      <div className="mt-4 border-t border-line">
        {!noCreds && (
          <Expander open={showNeeds} onToggle={() => setShowNeeds((v) => !v)} icon={BookOpen} label={t("governance:int.needs")} count={i.credentials.length}>
            <ul className="space-y-3">
              {i.credentials.map((c) => (
                <li key={c.key} className="text-[12.5px] leading-relaxed">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium text-ink-1">{c.label}</span>
                    {c.secret && (
                      <span className="inline-flex items-center gap-1 text-[11px] text-ink-3">
                        <Lock className="h-3 w-3" aria-hidden />
                        {t("governance:int.secret")}
                      </span>
                    )}
                    <span className="text-[11px] text-ink-4">{t(c.required ? "governance:int.required" : "governance:int.optional")}</span>
                  </div>
                  <p className="mt-0.5 text-ink-2 rtl:text-right" dir="auto">
                    {c.help}
                  </p>
                </li>
              ))}
            </ul>
            <p className="mt-3 text-[11.5px] text-ink-3">
              {t("governance:int.docsHint")}{" "}
              <span className="font-mono text-ink-2" dir="ltr">
                docs/INTEGRATIONS.md
              </span>{" "}
              ·{" "}
              <a href={i.docsUrl} target="_blank" rel="noreferrer" className="text-accent hover:underline" dir="ltr">
                {i.docsUrl.replace(/^https?:\/\//, "")}
              </a>
            </p>
          </Expander>
        )}
        <Expander open={showTools} onToggle={() => setShowTools((v) => !v)} icon={Server} label={t("governance:int.tools")} count={i.tools.length}>
          <ul className="divide-y divide-line">
            {i.tools.map((tool) => (
              <li key={tool.id} className="py-3 first:pt-0 last:pb-0">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-[13px] font-medium text-ink-1 rtl:text-right" dir="auto">
                      {tool.title}
                    </div>
                    <div className="font-mono text-[11px] text-ink-4" dir="ltr">
                      {tool.id}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <RiskChip risk={tool.risk} />
                    <ModeChip mode={tool.maxAutonomy} />
                  </div>
                </div>
                <p className="mt-1 text-[12px] leading-relaxed text-ink-3 rtl:text-right" dir="auto">
                  {tool.description}
                </p>
                <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-ink-4">
                  <span>{t(tool.liveAvailable ? "governance:int.toolLive" : "governance:int.toolMockOnly")}</span>
                  <span>
                    {tool.allowedRoles.length
                      ? t("governance:int.roles", { roles: tool.allowedRoles.map((r) => t(`agent.${r}` as MessageKey)).join(", ") })
                      : t("governance:int.rolesNone")}
                  </span>
                  {tool.rateLimitPerHour !== null && <span>{t("governance:int.rate", { n: f.number(tool.rateLimitPerHour) })}</span>}
                </div>
              </li>
            ))}
          </ul>
        </Expander>
      </div>
    </section>
  );
}

function Expander({ open, onToggle, icon: Icon, label, count, children }: { open: boolean; onToggle: () => void; icon: LucideIcon; label: string; count: number; children: ReactNode }) {
  return (
    <div className="border-b border-line last:border-b-0">
      <button type="button" onClick={onToggle} aria-expanded={open} className="flex min-h-11 w-full items-center gap-2 px-5 py-2.5 text-start text-[12.5px] text-ink-2 hover:bg-white/[0.02] hover:text-ink-1 sm:px-6">
        <Icon className="h-3.5 w-3.5 text-ink-4" aria-hidden />
        <span className="flex-1">{label}</span>
        <span className="rounded-full bg-surface-3 px-1.5 text-[10.5px] text-ink-2 tabular">{count}</span>
        <ChevronDown className={cn("h-4 w-4 text-ink-4 transition-transform", open && "rotate-180")} aria-hidden />
      </button>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.25 }} className="overflow-hidden">
            <div className="px-5 pb-4 sm:px-6">{children}</div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

// ─── Connect dialog ──────────────────────────────────────────────────────────

function ConnectDialog({
  integration: i,
  onClose,
  productId,
  ventures,
  vaultAvailable,
}: {
  integration: IntegrationDto;
  onClose: () => void;
  productId: string | null;
  ventures: VentureRef[];
  vaultAvailable: boolean;
}) {
  const { t } = useI18n();
  const router = useRouter();
  const toast = useToast();
  const [busy, start] = useTransition();
  const [scope, setScope] = useState<string>(productId ?? "");
  const stored = useMemo(() => i.connection.stored.find((s) => s.productId === (scope || null) && s.status !== "disconnected") ?? null, [i, scope]);
  // Non-secret values are safe to prefill from their hints; secrets are never echoed back.
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries(i.credentials.filter((c) => !c.secret).map((c) => [c.key, stored?.hints[c.key] ?? ""])));
  const [error, setError] = useState<string | null>(null);
  const missingRequired = i.credentials.filter((c) => c.required && !values[c.key]?.trim());

  const save = () =>
    start(async () => {
      setError(null);
      const creds = Object.fromEntries(Object.entries(values).filter(([, v]) => v.trim()).map(([k, v]) => [k, v.trim()]));
      const res = await saveConnection(i.id, { productId: scope || null, credentials: creds, settings: stored?.settings ?? {} });
      if (res.ok) {
        toast({ title: t("governance:int.saved", { name: i.name }), body: t("governance:int.savedHint"), tone: "good" });
        onClose();
        router.refresh();
      } else setError(res.status === 412 ? t("governance:int.vaultOffBody") : res.error);
    });

  return (
    <Dialog
      open
      onClose={() => !busy && onClose()}
      size="lg"
      title={t("governance:int.connectTitle", { name: i.name })}
      description={t("governance:int.connectBody")}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            {t("action.cancel")}
          </Button>
          <Button variant="primary" onClick={save} disabled={busy || missingRequired.length > 0 || !vaultAvailable}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Lock className="h-4 w-4" aria-hidden />}
            {t("governance:int.saveEncrypted")}
          </Button>
        </>
      }
    >
      <div className="space-y-5">
        {!vaultAvailable && (
          <div className="flex gap-2.5 rounded-xl border border-warning/35 bg-warning/10 px-3.5 py-3 text-[12.5px] leading-relaxed text-ink-1">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden />
            <span>{t("governance:int.vaultOffDialog")}</span>
          </div>
        )}
        <Field label={t("governance:int.scope")} hint={t("governance:int.scopeHint")}>
          <SelectBox value={scope} onChange={(e) => setScope(e.target.value)}>
            <option value="">{t("governance:venture.studioWide")}</option>
            {ventures.map((v) => (
              <option key={v.id} value={v.id}>
                {v.name}
              </option>
            ))}
          </SelectBox>
        </Field>

        {i.credentials.map((c) => (
          <Field
            key={c.key}
            label={
              <span className="flex flex-wrap items-center gap-2">
                {c.label}
                <span className="text-[11px] font-normal text-ink-4">{t(c.required ? "governance:int.required" : "governance:int.optional")}</span>
              </span>
            }
            hint={
              <span className="block space-y-1">
                <span className="block rtl:text-right" dir="auto">
                  {c.help}
                </span>
                {c.env && (
                  <span className="block text-ink-4">
                    {t("governance:int.envAlt")}{" "}
                    <span className="font-mono text-ink-3" dir="ltr">
                      {c.env}
                    </span>
                  </span>
                )}
                {c.secret && stored?.hints[c.key] && (
                  <span className="block text-ink-4">
                    {t("governance:int.storedHint")}{" "}
                    <span className="font-mono text-ink-3" dir="ltr">
                      {stored.hints[c.key]}
                    </span>
                  </span>
                )}
              </span>
            }
          >
            <Input
              type={c.secret ? "password" : "text"}
              autoComplete="off"
              spellCheck={false}
              value={values[c.key] ?? ""}
              onChange={(e) => setValues((v) => ({ ...v, [c.key]: e.target.value }))}
              placeholder={c.secret ? "••••••••••••" : ""}
              dir="ltr"
              className="font-mono text-[13px]"
            />
          </Field>
        ))}

        <div className="flex gap-2.5 rounded-xl border border-line bg-surface-inset/60 px-3.5 py-3 text-[12px] leading-relaxed text-ink-2">
          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-accent" aria-hidden />
          <span>{t("governance:int.securityNote")}</span>
        </div>
        {error && (
          <p className="rounded-xl border border-critical/35 bg-critical/10 px-3.5 py-2.5 text-[12.5px] text-critical-ink rtl:text-right" role="alert" dir="auto">
            {error}
          </p>
        )}
      </div>
    </Dialog>
  );
}
