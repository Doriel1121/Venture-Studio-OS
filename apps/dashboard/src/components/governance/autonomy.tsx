"use client";

import { Award, Info, Lock, Plus, Settings2, SlidersHorizontal, Trash2, Wrench } from "lucide-react";
import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";
import { deletePolicy, savePolicy } from "@/app/(studio)/governance/actions";
import { useI18n } from "@/i18n/client";
import type { MessageKey } from "@/i18n/translator";
import { RelativeTime } from "../ui/domain";
import { Dialog, Field, Input, Segmented, Textarea, useToast } from "../ui/interactive";
import { Button, Chip, EmptyState, cn } from "../ui/primitives";
import { MODE_META, ModeChip, RiskChip, SelectBox, policySourceLabel, scopeLabel, trustReason } from "./ui";
import { MODE_ORDER, RISK_ORDER, minMode, type AutonomyMode, type AutonomyResponse, type AutonomyTool, type PolicyLimits, type PolicyRowDto, type ToolCategory, type ToolRisk, type TrustDto, type VentureRef } from "./types";

const CATEGORIES: ToolCategory[] = ["code", "deploy", "billing", "messaging", "content", "analytics", "design", "compute"];

// ─── Trust meter ─────────────────────────────────────────────────────────────

export function TrustMeter({ trust, compact }: { trust: TrustDto; compact?: boolean }) {
  const { t, f } = useI18n();
  const ratio = trust.threshold > 0 ? Math.min(1, trust.streak / trust.threshold) : 0;
  const segments = trust.threshold <= 12;
  const color = trust.auto ? "var(--good-ink)" : "var(--accent)";
  return (
    <div className="min-w-0">
      <div className="flex items-center justify-between gap-2 text-[11.5px]">
        <span className="inline-flex items-center gap-1 font-medium text-ink-1">
          {trust.auto && <Award className="h-3.5 w-3.5 text-good-ink" aria-hidden />}
          {t(trust.auto ? "governance:trust.earned" : "governance:trust.building")}
        </span>
        <span className="tabular text-ink-2" dir="ltr">
          {f.number(Math.min(trust.streak, 999))}/{f.number(trust.threshold)}
        </span>
      </div>
      <div className="mt-1.5" role="meter" aria-valuemin={0} aria-valuemax={trust.threshold} aria-valuenow={Math.min(trust.streak, trust.threshold)} aria-label={t("governance:trust.meter")}>
        {segments ? (
          <div className="flex gap-[3px]">
            {Array.from({ length: trust.threshold }, (_, i) => (
              <span key={i} className="h-1.5 flex-1 rounded-full" style={{ background: i < trust.streak ? color : `color-mix(in oklab, ${color} 16%, transparent)` }} />
            ))}
          </div>
        ) : (
          <div className="h-1.5 overflow-hidden rounded-full" style={{ background: `color-mix(in oklab, ${color} 16%, transparent)` }}>
            <div className="h-full rounded-full" style={{ width: `${ratio * 100}%`, background: color }} />
          </div>
        )}
      </div>
      {!compact && <p className="mt-1.5 text-[11.5px] leading-snug text-ink-3">{trustReason(t, trust.reason)}</p>}
    </div>
  );
}

// ─── The tools table ─────────────────────────────────────────────────────────

export function AutonomyPanel({ data, productId, ventures }: { data: AutonomyResponse; productId: string | null; ventures: VentureRef[] }) {
  const { t } = useI18n();
  const [editing, setEditing] = useState<{ tool: AutonomyTool | null } | null>(null);
  const names = useMemo(() => new Map(ventures.map((v) => [v.id, v.name])), [ventures]);
  const groups = useMemo(() => {
    const m = new Map<string, AutonomyTool[]>();
    for (const tool of data.tools) m.set(tool.integration, [...(m.get(tool.integration) ?? []), tool]);
    return [...m.entries()];
  }, [data.tools]);

  return (
    <div className="space-y-6">
      <section className="panel overflow-hidden">
        <header className="flex flex-col gap-3 px-5 pt-5 sm:flex-row sm:items-end sm:justify-between sm:px-6">
          <div>
            <div className="eyebrow mb-1.5">{t("governance:tools.eyebrow")}</div>
            <h2 className="font-display text-[19px] font-medium tracking-tight text-ink-1">{t("governance:tools.title")}</h2>
            <p className="mt-1.5 max-w-3xl text-[13.5px] leading-relaxed text-ink-2">{t(productId ? "governance:tools.subtitleVenture" : "governance:tools.subtitleStudio", { venture: names.get(productId ?? "") ?? "" })}</p>
          </div>
          <Button variant="secondary" size="sm" onClick={() => setEditing({ tool: null })} className="h-10 self-start sm:self-auto">
            <Plus className="h-4 w-4" aria-hidden />
            {t("governance:rules.add")}
          </Button>
        </header>

        <Guarantees />

        {/* Column headings (desktop) */}
        <div className="mt-2 hidden grid-cols-[minmax(0,2.2fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.2fr)_minmax(0,1.5fr)_auto] gap-4 border-y border-line bg-surface-inset/40 px-6 py-2.5 text-[11px] font-medium uppercase tracking-[0.08em] text-ink-3 lg:grid">
          <span>{t("governance:tools.col.tool")}</span>
          <span>{t("governance:tools.col.risk")}</span>
          <span>{t("governance:tools.col.max")}</span>
          <span>{t("governance:tools.col.effective")}</span>
          <span>{t("governance:tools.col.trust")}</span>
          <span className="w-10" />
        </div>

        <div className="divide-y divide-line">
          {groups.map(([integration, tools]) => (
            <div key={integration}>
              <div className="flex items-center gap-2 bg-white/[0.015] px-5 py-2 text-[12px] font-medium text-ink-2 sm:px-6">
                <Wrench className="h-3.5 w-3.5 text-ink-4" aria-hidden />
                <span className="capitalize">{integration}</span>
                <span className="text-ink-4">· {t("governance:tools.count", { count: tools.length })}</span>
              </div>
              <ul className="divide-y divide-line/70">
                {tools.map((tool) => (
                  <ToolRow key={tool.toolId} tool={tool} onEdit={() => setEditing({ tool })} />
                ))}
              </ul>
            </div>
          ))}
        </div>
      </section>

      <RulesList policies={data.policies} names={names} />

      {editing && (
        <PolicyDialog
          key={editing.tool?.toolId ?? "rule"}
          open
          onClose={() => setEditing(null)}
          tool={editing.tool}
          data={data}
          productId={productId}
          ventureName={productId ? names.get(productId) ?? null : null}
        />
      )}
    </div>
  );
}

function Guarantees() {
  const { t } = useI18n();
  const items = ["ceiling", "forbidden", "sensitive", "killswitch"] as const;
  return (
    <ul className="mx-5 mt-4 grid gap-2 sm:mx-6 sm:grid-cols-2 xl:grid-cols-4">
      {items.map((k) => (
        <li key={k} className="flex gap-2.5 rounded-xl border border-line bg-surface-inset/60 px-3 py-2.5 text-[12.5px] leading-relaxed text-ink-2">
          <Lock className="mt-[3px] h-3.5 w-3.5 shrink-0 text-accent" aria-hidden />
          <span>
            <span className="font-medium text-ink-1">{t(`governance:guarantee.${k}.title` as MessageKey)}</span> — {t(`governance:guarantee.${k}.body` as MessageKey)}
          </span>
        </li>
      ))}
    </ul>
  );
}

function ToolRow({ tool, onEdit }: { tool: AutonomyTool; onEdit: () => void }) {
  const { t } = useI18n();
  const clamped = tool.configuredMode !== tool.effectiveMode;
  return (
    <li className="grid gap-3 px-5 py-4 sm:px-6 lg:grid-cols-[minmax(0,2.2fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.2fr)_minmax(0,1.5fr)_auto] lg:items-center lg:gap-4">
      <div className="flex min-w-0 items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="text-[13.5px] font-medium text-ink-1 rtl:text-right" dir="auto">{tool.title}</div>
          <div className="mt-0.5 truncate font-mono text-[11px] text-ink-3" dir="ltr">
            {tool.toolId}
          </div>
          <div className="mt-1 text-[11px] text-ink-4">{policySourceLabel(t, tool.policySource)}</div>
        </div>
        <Button variant="ghost" size="icon" onClick={onEdit} aria-label={t("governance:tools.change", { tool: tool.title })} className="h-10 w-10 shrink-0 lg:hidden">
          <SlidersHorizontal className="h-4 w-4" aria-hidden />
        </Button>
      </div>
      <div className="flex flex-wrap items-center gap-2 lg:contents">
        <div className="flex items-center gap-2">
          <span className="text-[11px] text-ink-4 lg:hidden">{t("governance:tools.col.risk")}</span>
          <RiskChip risk={tool.risk} />
        </div>
        <div className="flex items-center gap-2">
          <span className="text-[11px] text-ink-4 lg:hidden">{t("governance:tools.col.max")}</span>
          <ModeChip mode={tool.maxAutonomy} className="opacity-80" />
        </div>
        <div className="flex flex-col items-start gap-1">
          <div className="flex items-center gap-2">
            <span className="text-[11px] text-ink-4 lg:hidden">{t("governance:tools.col.effective")}</span>
            <ModeChip mode={tool.effectiveMode} />
          </div>
          {clamped && (
            <span className="text-[11px] leading-snug text-ink-3">
              {t("governance:tools.clamped", { mode: t(`governance:mode.${tool.configuredMode}` as MessageKey) })}
            </span>
          )}
        </div>
      </div>
      <div className="min-w-0">
        {tool.trust ? <TrustMeter trust={tool.trust} /> : <span className="text-[12px] text-ink-4">{t(tool.effectiveMode === "auto" ? "governance:trust.notNeeded" : tool.effectiveMode === "never" ? "governance:trust.blocked" : "governance:trust.alwaysAsk")}</span>}
      </div>
      <span className="hidden lg:block">
        <Button variant="ghost" size="icon" onClick={onEdit} aria-label={t("governance:tools.change", { tool: tool.title })} className="h-10 w-10">
          <SlidersHorizontal className="h-4 w-4" aria-hidden />
        </Button>
      </span>
    </li>
  );
}

// ─── Configured rules ────────────────────────────────────────────────────────

function RulesList({ policies, names }: { policies: PolicyRowDto[]; names: Map<string, string> }) {
  const { t, f } = useI18n();
  const router = useRouter();
  const toast = useToast();
  const [confirming, setConfirming] = useState<string | null>(null);
  const [busy, start] = useTransition();

  const remove = (id: string) =>
    start(async () => {
      const res = await deletePolicy(id);
      if (res.ok) {
        toast({ title: t("governance:rules.deleted"), tone: "good" });
        setConfirming(null);
        router.refresh();
      } else toast({ title: t("governance:error.save"), body: res.error, tone: "critical" });
    });

  return (
    <section className="panel">
      <header className="px-5 pt-5 sm:px-6">
        <div className="eyebrow mb-1.5">{t("governance:rules.eyebrow")}</div>
        <h2 className="font-display text-[17px] font-medium tracking-tight text-ink-1">{t("governance:rules.title")}</h2>
        <p className="mt-1.5 max-w-3xl text-[13px] leading-relaxed text-ink-2">{t("governance:rules.subtitle")}</p>
      </header>
      <div className="px-5 pb-5 pt-4 sm:px-6">
        {policies.length === 0 ? (
          <EmptyState icon={<Settings2 className="h-5 w-5" />} title={t("governance:rules.empty")} hint={t("governance:rules.emptyHint")} />
        ) : (
          <ul className="grid gap-2.5 md:grid-cols-2">
            {policies.map((p) => (
              <li key={p.id} className="flex flex-col gap-3 rounded-2xl border border-line bg-surface-inset/50 p-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-[13.5px] font-medium text-ink-1 rtl:text-right" dir="auto">{scopeLabel(t, p.scope)}</div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11.5px] text-ink-3">
                      <Chip tone={p.productId ? "accent" : "neutral"} className="py-0 text-[10.5px]">
                        {p.productId ? names.get(p.productId) ?? t("governance:source.venture") : t("governance:source.studio")}
                      </Chip>
                      <span className="font-mono" dir="ltr">{p.scope}</span>
                    </div>
                  </div>
                  <ModeChip mode={p.mode} />
                </div>
                {p.mode === "earned_trust" && (
                  <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-[11.5px] sm:grid-cols-4">
                    {(["trustThreshold", "maxAutoPerDay", "cooldownHours", "reconfirmEvery"] as const).map((k) => (
                      <div key={k}>
                        <dt className="text-ink-4">{t(`governance:limit.${k}.short` as MessageKey)}</dt>
                        <dd className="tabular text-ink-1">{f.number(p[k])}</dd>
                      </div>
                    ))}
                  </dl>
                )}
                {p.note && <p className="border-s-2 border-line-strong ps-2.5 text-[12.5px] leading-relaxed text-ink-2 rtl:text-right" dir="auto">{p.note}</p>}
                <div className="mt-auto flex items-center justify-between gap-2 text-[11.5px]">
                  <span className="text-ink-4">
                    {t("governance:rules.updated")} <RelativeTime date={p.updatedAt} />
                  </span>
                  {confirming === p.id ? (
                    <span className="flex items-center gap-1">
                      <Button variant="ghost" size="sm" onClick={() => setConfirming(null)} disabled={busy} className="h-9">
                        {t("action.cancel")}
                      </Button>
                      <Button variant="danger" size="sm" onClick={() => remove(p.id)} disabled={busy} className="h-9">
                        {t("governance:rules.confirmDelete")}
                      </Button>
                    </span>
                  ) : (
                    <Button variant="ghost" size="sm" onClick={() => setConfirming(p.id)} className="h-9">
                      <Trash2 className="h-3.5 w-3.5" aria-hidden />
                      {t("governance:rules.delete")}
                    </Button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

// ─── Change policy dialog ────────────────────────────────────────────────────

type ScopeKind = "*" | "risk" | "category" | "tool";

function PolicyDialog({
  open,
  onClose,
  tool,
  data,
  productId,
  ventureName,
}: {
  open: boolean;
  onClose: () => void;
  tool: AutonomyTool | null;
  data: AutonomyResponse;
  productId: string | null;
  ventureName: string | null;
}) {
  const { t } = useI18n();
  const router = useRouter();
  const toast = useToast();
  const [busy, start] = useTransition();
  const [owner, setOwner] = useState<"venture" | "studio">(productId ? "venture" : "studio");
  const [kind, setKind] = useState<ScopeKind>(tool ? "tool" : "risk");
  const [riskValue, setRiskValue] = useState<ToolRisk>("reversible");
  const [categoryValue, setCategoryValue] = useState<ToolCategory>("code");
  const [toolValue, setToolValue] = useState<string>(tool?.toolId ?? data.tools[0]?.toolId ?? "");

  const scope = kind === "*" ? "*" : kind === "risk" ? `risk:${riskValue}` : kind === "category" ? `category:${categoryValue}` : `tool:${toolValue}`;
  const targetProduct = owner === "venture" ? productId : null;
  const existing = data.policies.find((p) => p.scope === scope && p.productId === targetProduct) ?? null;
  const selectedTool = kind === "tool" ? data.tools.find((x) => x.toolId === toolValue) ?? null : null;

  // The most autonomy this scope may be given (the server clamps anyway; the form never offers more).
  const allowedMax: AutonomyMode = selectedTool
    ? minMode(selectedTool.maxAutonomy, data.defaults.ceilings[selectedTool.risk])
    : kind === "risk"
      ? data.defaults.ceilings[riskValue]
      : "auto";

  const [mode, setMode] = useState<AutonomyMode>(() => existing?.mode ?? tool?.effectiveMode ?? "always_ask");
  const [limits, setLimits] = useState<PolicyLimits>(() => pickLimits(existing, data.defaults.limits));
  const [note, setNote] = useState(existing?.note ?? "");
  // Switching scope or owner loads that rule's current values (or the defaults for a new rule).
  const scopeKey = `${scope}|${targetProduct ?? ""}`;
  const [loadedKey, setLoadedKey] = useState(scopeKey);
  if (loadedKey !== scopeKey) {
    setLoadedKey(scopeKey);
    setMode(existing?.mode ?? selectedTool?.effectiveMode ?? "always_ask");
    setLimits(pickLimits(existing, data.defaults.limits));
    setNote(existing?.note ?? "");
  }
  const effectiveChoice = MODE_ORDER.indexOf(mode) > MODE_ORDER.indexOf(allowedMax) ? allowedMax : mode;

  const LIMIT_RANGE: Record<keyof PolicyLimits, [number, number]> = { trustThreshold: [1, 100], maxAutoPerDay: [0, 1000], cooldownHours: [0, 720], reconfirmEvery: [1, 1000] };
  const invalid = (Object.keys(LIMIT_RANGE) as Array<keyof PolicyLimits>).some((k) => !Number.isInteger(limits[k]) || limits[k] < LIMIT_RANGE[k][0] || limits[k] > LIMIT_RANGE[k][1]);

  const save = () =>
    start(async () => {
      const res = await savePolicy({ productId: targetProduct, scope, mode: effectiveChoice, ...limits, note: note || null });
      if (res.ok) {
        toast({ title: t("governance:policy.saved"), body: `${scopeLabel(t, scope)} → ${t(`governance:mode.${effectiveChoice}` as MessageKey)}`, tone: "good" });
        onClose();
        router.refresh();
      } else toast({ title: t("governance:error.save"), body: res.error, tone: "critical" });
    });

  return (
    <Dialog
      open={open}
      onClose={() => !busy && onClose()}
      size="lg"
      title={tool ? t("governance:policy.titleTool", { tool: tool.title }) : t("governance:policy.titleRule")}
      description={t("governance:policy.description")}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            {t("action.cancel")}
          </Button>
          <Button variant="primary" onClick={save} disabled={busy || invalid || (kind === "tool" && !toolValue)}>
            {t("governance:policy.save")}
          </Button>
        </>
      }
    >
      <div className="space-y-5">
        {productId && (
          <Field label={t("governance:policy.appliesTo")}>
            <Segmented<"venture" | "studio">
              value={owner}
              onChange={setOwner}
              items={[
                { value: "venture", label: ventureName ?? t("governance:source.venture") },
                { value: "studio", label: t("governance:policy.studioWide") },
              ]}
            />
          </Field>
        )}

        {!tool && (
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={t("governance:policy.scope")}>
              <SelectBox value={kind} onChange={(e) => setKind(e.target.value as ScopeKind)}>
                <option value="risk">{t("governance:policy.scopeRisk")}</option>
                <option value="category">{t("governance:policy.scopeCategory")}</option>
                <option value="tool">{t("governance:policy.scopeTool")}</option>
                <option value="*">{t("governance:scope.all")}</option>
              </SelectBox>
            </Field>
            {kind === "risk" && (
              <Field label={t("governance:tools.col.risk")}>
                <SelectBox value={riskValue} onChange={(e) => setRiskValue(e.target.value as ToolRisk)}>
                  {RISK_ORDER.map((r) => (
                    <option key={r} value={r}>
                      {t(`governance:risk.${r}` as MessageKey)}
                    </option>
                  ))}
                </SelectBox>
              </Field>
            )}
            {kind === "category" && (
              <Field label={t("governance:policy.category")}>
                <SelectBox value={categoryValue} onChange={(e) => setCategoryValue(e.target.value as ToolCategory)}>
                  {CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {t(`governance:category.${c}` as MessageKey)}
                    </option>
                  ))}
                </SelectBox>
              </Field>
            )}
            {kind === "tool" && (
              <Field label={t("governance:tools.col.tool")}>
                <SelectBox value={toolValue} onChange={(e) => setToolValue(e.target.value)}>
                  {data.tools.map((x) => (
                    <option key={x.toolId} value={x.toolId}>
                      {x.title}
                    </option>
                  ))}
                </SelectBox>
              </Field>
            )}
          </div>
        )}

        {selectedTool && (
          <div className="flex flex-wrap items-center gap-2 rounded-xl border border-line bg-surface-inset/60 px-3.5 py-2.5 text-[12px] text-ink-3">
            <RiskChip risk={selectedTool.risk} />
            <span>{t("governance:policy.toolMax")}</span>
            <ModeChip mode={selectedTool.maxAutonomy} />
            <span>{t("governance:policy.riskCeiling")}</span>
            <ModeChip mode={data.defaults.ceilings[selectedTool.risk]} />
          </div>
        )}

        <fieldset>
          <legend className="mb-2 text-[12.5px] font-medium text-ink-2">{t("governance:policy.mode")}</legend>
          <div className="grid gap-2 sm:grid-cols-2">
            {MODE_ORDER.map((m) => {
              const allowed = MODE_ORDER.indexOf(m) <= MODE_ORDER.indexOf(allowedMax);
              const on = effectiveChoice === m;
              const meta = MODE_META[m];
              const Icon = meta.icon;
              return (
                <button
                  key={m}
                  type="button"
                  disabled={!allowed}
                  aria-pressed={on}
                  onClick={() => setMode(m)}
                  className={cn(
                    "flex min-h-[64px] items-start gap-3 rounded-2xl border p-3 text-start transition-colors",
                    on ? "border-accent-line bg-accent-soft" : "border-line bg-surface-inset/50 hover:border-line-strong",
                    !allowed && "cursor-not-allowed opacity-45",
                  )}
                >
                  <Icon className="mt-0.5 h-4 w-4 shrink-0" style={{ color: meta.color }} aria-hidden />
                  <span className="min-w-0">
                    <span className="flex items-center gap-1.5 text-[13.5px] font-medium text-ink-1">
                      {t(`governance:mode.${m}` as MessageKey)}
                      {!allowed && <Lock className="h-3 w-3 text-ink-3" aria-hidden />}
                    </span>
                    <span className="mt-0.5 block text-[12px] leading-snug text-ink-3">{allowed ? t(`governance:modeHint.${m}` as MessageKey) : t("governance:policy.aboveMax")}</span>
                  </span>
                </button>
              );
            })}
          </div>
        </fieldset>

        {effectiveChoice === "earned_trust" && (
          <div className="grid gap-3 sm:grid-cols-2">
            {(Object.keys(LIMIT_RANGE) as Array<keyof PolicyLimits>).map((k) => (
              <Field key={k} label={t(`governance:limit.${k}.label` as MessageKey)} hint={t(`governance:limit.${k}.hint` as MessageKey)}>
                <Input
                  type="number"
                  inputMode="numeric"
                  min={LIMIT_RANGE[k][0]}
                  max={LIMIT_RANGE[k][1]}
                  value={Number.isNaN(limits[k]) ? "" : limits[k]}
                  onChange={(e) => setLimits((prev) => ({ ...prev, [k]: e.target.value === "" ? Number.NaN : Math.trunc(Number(e.target.value)) }))}
                  dir="ltr"
                  className="tabular"
                />
              </Field>
            ))}
          </div>
        )}

        <Field label={t("governance:policy.note")} hint={t("governance:policy.noteHint")}>
          <Textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} className="min-h-16 rtl:text-right" dir="auto" />
        </Field>

        <div className="flex gap-2.5 rounded-xl border border-accent-line bg-accent-soft px-3.5 py-3 text-[12.5px] leading-relaxed text-ink-1">
          <Info className="mt-0.5 h-4 w-4 shrink-0 text-accent" aria-hidden />
          <span>{t("governance:policy.clampNote")}</span>
        </div>
        {existing && <p className="text-[12px] text-ink-3">{t("governance:policy.replaces")}</p>}
      </div>
    </Dialog>
  );
}

function pickLimits(row: PolicyRowDto | null, defaults: PolicyLimits): PolicyLimits {
  return {
    trustThreshold: row?.trustThreshold ?? defaults.trustThreshold,
    maxAutoPerDay: row?.maxAutoPerDay ?? defaults.maxAutoPerDay,
    cooldownHours: row?.cooldownHours ?? defaults.cooldownHours,
    reconfirmEvery: row?.reconfirmEvery ?? defaults.reconfirmEvery,
  };
}
