"use client";

import {
  AlertTriangle,
  ArrowUpRight,
  Ban,
  BookOpen,
  Check,
  Clock3,
  Compass,
  Cpu,
  Flag,
  Globe,
  Megaphone,
  Pencil,
  ShieldCheck,
  Sparkles,
  Swords,
  Target,
  UserRound,
} from "lucide-react";
import { motion } from "motion/react";
import type { ReactNode } from "react";
import { useI18n } from "@/i18n/client";
import type { ProductDetail, ProductProfile } from "@/lib/types";
import { ApprovedBlueprint } from "../intake/blueprint-card";
import { Button, EmptyState, Meter, cn } from "../ui/primitives";
import { prettyUrl, rise } from "./shared";

type Persona = ProductProfile["personas"][number];

/** Splits "Shipped: foo" / "Planned: foo" / "Hypothesis: foo" into a tag and the rest. */
function splitPrefix(s: string): { tag: "shipped" | "planned" | "hypothesis" | null; text: string } {
  const m = /^\s*(shipped|planned|hypothesis)\s*:\s*/i.exec(s);
  if (!m) return { tag: null, text: s };
  return { tag: m[1]!.toLowerCase() as "shipped" | "planned" | "hypothesis", text: s.slice(m[0].length) };
}

export function KnowledgeTab({ product, onEdit }: { product: ProductDetail; onEdit: () => void }) {
  const { t, f } = useI18n();
  const p = (product.profile ?? {}) as Partial<ProductProfile>;
  const arr = <T,>(v: T[] | null | undefined) => v ?? [];

  const checks = [
    !!p.vision,
    !!p.valueProposition,
    !!p.problemStatement,
    arr(p.differentiators).length > 0,
    arr(p.personas).length > 0,
    arr(p.knownCompetitors).length > 0,
    !!p.northStarMetric,
    !!p.brand,
    !!p.technical,
    !!p.gtm,
    arr(p.currentCapabilities).length > 0 || arr(p.knownGaps).length > 0,
    arr(p.pricing).length > 0,
  ];
  const filled = checks.filter(Boolean).length;
  if (filled === 0 && !product.description) {
    return (
      <EmptyState
        className="py-16"
        icon={<BookOpen className="h-5 w-5" />}
        title={t("ventures:knowledge.empty")}
        hint={t("ventures:knowledge.emptyHint")}
        action={
          <Button size="sm" variant="primary" onClick={onEdit}>
            <Pencil className="h-3.5 w-3.5" />
            {t("ventures:hero.edit")}
          </Button>
        }
      />
    );
  }

  let i = 0;
  const next = () => rise(i++);

  return (
    <div className="space-y-6">
      {product.blueprint && <motion.div {...next()}><ApprovedBlueprint values={product.blueprint} approvedAt={product.blueprint.approvedAt} /></motion.div>}
      {/* completeness + edit */}
      <motion.div {...next()} className="panel flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:p-6">
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline justify-between gap-3">
            <span className="eyebrow">{t("ventures:knowledge.completeness")}</span>
            <span className="num text-[13px] text-ink-1">
              {filled}/{checks.length}
            </span>
          </div>
          <Meter value={filled} max={checks.length} tone="accent" className="mt-2.5 h-2" />
          <p className="mt-2 text-[12px] text-ink-3">{t("ventures:knowledge.completenessHint")}</p>
        </div>
        <Button variant="secondary" size="md" onClick={onEdit} className="shrink-0">
          <Pencil className="h-3.5 w-3.5" />
          {t("ventures:knowledge.edit")}
        </Button>
      </motion.div>

      {/* strategy */}
      {(p.vision || p.mission || p.valueProposition || p.problemStatement) && (
        <motion.section {...next()} className="panel relative overflow-hidden p-5 sm:p-7">
          <span className="pointer-events-none absolute -top-24 end-0 h-56 w-56 rounded-full opacity-40 blur-3xl" style={{ background: "radial-gradient(closest-side, color-mix(in oklab, var(--accent) 50%, transparent), transparent)" }} aria-hidden />
          {p.vision && (
            <div className="relative">
              <div className="eyebrow mb-2">{t("ventures:knowledge.vision")}</div>
              <p className="max-w-3xl font-serif text-[22px] italic leading-snug text-ink-1 sm:text-[26px]">{p.vision}</p>
            </div>
          )}
          <div className={cn("relative grid gap-5 md:grid-cols-2", p.vision && "mt-6 border-t border-line pt-6")}>
            {p.mission && <TextBlock label={t("ventures:knowledge.mission")}>{p.mission}</TextBlock>}
            {p.valueProposition && <TextBlock label={t("ventures:knowledge.valueProp")}>{p.valueProposition}</TextBlock>}
            {p.problemStatement && (
              <TextBlock label={t("ventures:knowledge.problem")} className="md:col-span-2">
                <Hypothesis text={p.problemStatement} />
              </TextBlock>
            )}
          </div>
          {(p.category || p.businessModel || arr(p.targetMarkets).length > 0) && (
            <div className="relative mt-6 flex flex-wrap items-center gap-2 border-t border-line pt-5">
              {p.category && <Tag icon={<Compass className="h-3 w-3" />}>{p.category}</Tag>}
              {p.businessModel && <Tag>{t(`ventures:knowledge.model.${p.businessModel}`)}</Tag>}
              {arr(p.targetMarkets).map((m) => (
                <Tag key={m} icon={<Globe className="h-3 w-3" />}>
                  {m}
                </Tag>
              ))}
            </div>
          )}
        </motion.section>
      )}

      {p.northStarMetric && (
        <motion.section {...next()} className="panel flex gap-4 p-5 sm:p-6">
          <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-accent-soft text-accent">
            <Target className="h-5 w-5" />
          </span>
          <div className="min-w-0">
            <div className="eyebrow">{t("ventures:knowledge.northStar")}</div>
            <div className="mt-1 font-display text-[17px] font-medium text-ink-1">{p.northStarMetric.name}</div>
            <p className="mt-1 text-[13px] leading-relaxed text-ink-2">{p.northStarMetric.definition}</p>
            <div className="mt-2 text-[12px] text-ink-3">
              {t("ventures:knowledge.target")}: <span className="text-ink-1">{p.northStarMetric.target ?? t("ventures:knowledge.targetUnset")}</span>
            </div>
          </div>
        </motion.section>
      )}

      {arr(p.differentiators).length > 0 && (
        <Section i={next()} icon={<Sparkles />} title={t("ventures:knowledge.differentiators")}>
          <ul className="grid gap-2.5 md:grid-cols-2">
            {arr(p.differentiators).map((d) => {
              const { tag, text } = splitPrefix(d);
              return (
                <li
                  key={d}
                  className={cn(
                    "flex items-start gap-3 rounded-xl border p-3.5 text-[13px] leading-relaxed",
                    tag === "shipped" ? "border-good/25 bg-good/[0.06]" : tag === "planned" ? "border-dashed border-line-strong bg-transparent" : "border-line bg-surface-inset/50",
                  )}
                >
                  {tag === "shipped" ? (
                    <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-good/30 bg-good/10 px-2 py-0.5 text-[11px] font-medium text-good-ink">
                      <Check className="h-3 w-3" />
                      {t("ventures:knowledge.shipped")}
                    </span>
                  ) : tag === "planned" ? (
                    <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-accent-line bg-accent-soft px-2 py-0.5 text-[11px] font-medium text-ink-1">
                      <Clock3 className="h-3 w-3" />
                      {t("ventures:knowledge.planned")}
                    </span>
                  ) : null}
                  <span className={cn("min-w-0", tag === "planned" ? "text-ink-2" : "text-ink-1")}>{text}</span>
                </li>
              );
            })}
          </ul>
        </Section>
      )}

      {arr(p.personas).length > 0 && (
        <Section i={next()} icon={<UserRound />} title={t("ventures:knowledge.personas")}>
          <div className="grid gap-4 lg:grid-cols-2">
            {arr(p.personas).map((pe) => (
              <PersonaCard key={pe.id} p={pe} />
            ))}
          </div>
        </Section>
      )}

      {arr(p.jobsToBeDone).length > 0 && (
        <Section i={next()} icon={<Flag />} title={t("ventures:knowledge.jtbd")}>
          <ol className="space-y-2.5">
            {arr(p.jobsToBeDone).map((j, n) => (
              <li key={j} className="flex gap-3 text-[13.5px] leading-relaxed text-ink-2">
                <span className="num mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-full bg-surface-2 text-[11px] text-ink-1">{n + 1}</span>
                <span className="min-w-0">{j}</span>
              </li>
            ))}
          </ol>
        </Section>
      )}

      {(arr(p.currentCapabilities).length > 0 || arr(p.knownGaps).length > 0) && (
        <motion.div {...next()} className="grid gap-4 lg:grid-cols-2">
          <ListPanel tone="good" title={t("ventures:knowledge.capabilities")} items={arr(p.currentCapabilities)} empty={t("ventures:knowledge.none")} />
          <ListPanel tone="warning" title={t("ventures:knowledge.gaps")} items={arr(p.knownGaps)} empty={t("ventures:knowledge.none")} />
        </motion.div>
      )}

      {arr(p.knownCompetitors).length > 0 && (
        <Section i={next()} icon={<Swords />} title={t("ventures:knowledge.competitors")}>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {arr(p.knownCompetitors).map((c) => (
              <div key={c.name} className="rounded-2xl border border-line bg-surface-inset/50 p-4">
                <div className="flex items-center justify-between gap-2">
                  <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-surface-3 font-display text-[13px] font-semibold text-ink-1">{c.name.slice(0, 1)}</span>
                  {c.url && (
                    <a href={c.url} target="_blank" rel="noreferrer" className="inline-flex min-w-0 items-center gap-1 text-[11.5px] text-ink-3 hover:text-ink-1" dir="ltr">
                      <span className="truncate">{prettyUrl(c.url)}</span>
                      <ArrowUpRight className="h-3 w-3 shrink-0" />
                    </a>
                  )}
                </div>
                <div className="mt-3 text-[14px] font-medium text-ink-1">{c.name}</div>
                {c.positioning && <p className="mt-1 text-[12.5px] leading-relaxed text-ink-3">{c.positioning}</p>}
                {c.notes && <p className="mt-2 border-t border-line pt-2 text-[12px] text-ink-3">{c.notes}</p>}
              </div>
            ))}
          </div>
        </Section>
      )}

      {arr(p.pricing).length > 0 && (
        <Section i={next()} icon={<Target />} title={t("ventures:knowledge.pricing")}>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {arr(p.pricing).map((tier) => (
              <div key={tier.name} className="rounded-2xl border border-line bg-surface-inset/50 p-4">
                <div className="text-[14px] font-medium text-ink-1">{tier.name}</div>
                <div className="num mt-1 text-[20px] font-semibold text-ink-1">{tier.priceMonthlyUsd !== null ? f.usd(tier.priceMonthlyUsd) : "—"}</div>
                <ul className="mt-2 space-y-1 text-[12px] text-ink-3">
                  {[...tier.features, ...tier.limits].slice(0, 6).map((x) => (
                    <li key={x}>· {x}</li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </Section>
      )}

      {p.technical && (
        <Section i={next()} icon={<Cpu />} title={t("ventures:knowledge.technical")}>
          <div className="grid gap-6 lg:grid-cols-2">
            <div className="space-y-5">
              {arr(p.technical.preferredStack).length > 0 && (
                <Sub label={t("ventures:knowledge.stack")}>
                  <div className="flex flex-wrap gap-1.5">
                    {arr(p.technical.preferredStack).map((s) => (
                      <span key={s} className="rounded-lg border border-line-strong bg-surface-2 px-2 py-1 font-mono text-[11.5px] text-ink-2" dir="ltr">
                        {s}
                      </span>
                    ))}
                  </div>
                </Sub>
              )}
              {p.technical.hosting && <Sub label={t("ventures:knowledge.hosting")}><p className="text-[13px] text-ink-2">{p.technical.hosting}</p></Sub>}
              {arr(p.technical.repositories).length > 0 && (
                <Sub label={t("ventures:knowledge.repositories")}>
                  <ul className="space-y-2">
                    {arr(p.technical.repositories).map((r) => (
                      <li key={r.url} className="rounded-xl border border-line bg-surface-inset/50 p-3">
                        <a href={r.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-mono text-[12px] text-ink-1 hover:text-accent" dir="ltr">
                          {prettyUrl(r.url)}
                          <ArrowUpRight className="h-3 w-3" />
                        </a>
                        <p className="mt-1 text-[12px] leading-relaxed text-ink-3">{r.purpose}</p>
                      </li>
                    ))}
                  </ul>
                </Sub>
              )}
              {arr(p.technical.integrations).length > 0 && <Sub label={t("ventures:knowledge.integrations")}><Bullets items={arr(p.technical.integrations)} /></Sub>}
            </div>
            {arr(p.technical.constraints).length > 0 && (
              <Sub label={t("ventures:knowledge.techConstraints")}>
                <ul className="space-y-2">
                  {arr(p.technical.constraints).map((c) => (
                    <li key={c} className="flex gap-2.5 rounded-xl border border-line bg-surface-inset/50 p-3 text-[12.5px] leading-relaxed text-ink-2">
                      <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-ink-3" />
                      <span className="min-w-0">{c}</span>
                    </li>
                  ))}
                </ul>
              </Sub>
            )}
          </div>
        </Section>
      )}

      {(p.brand || p.gtm) && (
        <motion.div {...next()} className="grid gap-4 lg:grid-cols-2">
          {p.brand && (
            <Section icon={<Megaphone />} title={t("ventures:knowledge.brand")}>
              {p.brand.voice && <p className="font-serif text-[20px] italic leading-snug text-ink-1">“{p.brand.voice}”</p>}
              {arr(p.brand.toneRules).length > 0 && (
                <Sub label={t("ventures:knowledge.toneRules")} className="mt-4">
                  <Bullets items={arr(p.brand.toneRules)} />
                </Sub>
              )}
              {arr(p.brand.bannedPhrases).length > 0 && (
                <Sub label={t("ventures:knowledge.banned")} className="mt-4">
                  <div className="flex flex-wrap gap-1.5">
                    {arr(p.brand.bannedPhrases).map((b) => (
                      <span key={b} className="inline-flex items-center gap-1 rounded-full border border-critical/35 bg-critical/10 px-2.5 py-0.5 text-[12px] text-critical-ink">
                        <Ban className="h-3 w-3" />
                        <span className="line-through decoration-critical-ink/60">{b}</span>
                      </span>
                    ))}
                  </div>
                </Sub>
              )}
            </Section>
          )}
          {p.gtm && (
            <Section icon={<Globe />} title={t("ventures:knowledge.gtm")}>
              <dl className="grid grid-cols-2 gap-3 text-[12.5px]">
                <div>
                  <dt className="text-ink-3">{t("ventures:knowledge.motion")}</dt>
                  <dd className="mt-0.5 text-ink-1">{p.gtm.motion ? t(`ventures:knowledge.motion.${p.gtm.motion}`) : "—"}</dd>
                </div>
                <div>
                  <dt className="text-ink-3">{t("ventures:knowledge.launch")}</dt>
                  <dd className="mt-0.5 text-ink-1">{p.gtm.launchDate ?? t("ventures:knowledge.targetUnset")}</dd>
                </div>
              </dl>
              {arr(p.gtm.channels).length > 0 && (
                <Sub label={t("ventures:knowledge.channels")} className="mt-4">
                  <div className="flex flex-wrap gap-1.5">
                    {arr(p.gtm.channels).map((c) => (
                      <Tag key={c}>{c}</Tag>
                    ))}
                  </div>
                </Sub>
              )}
              {arr(p.gtm.communities).length > 0 && (
                <Sub label={t("ventures:knowledge.communities")} className="mt-4">
                  <div className="flex flex-wrap gap-1.5">
                    {arr(p.gtm.communities).map((c) => (
                      <span key={c} className="rounded-full bg-surface-2 px-2.5 py-0.5 font-mono text-[11.5px] text-ink-2" dir="ltr">
                        {c}
                      </span>
                    ))}
                  </div>
                </Sub>
              )}
            </Section>
          )}
        </motion.div>
      )}

      {(arr(p.compliance).length > 0 || arr(p.constraints).length > 0) && (
        <Section i={next()} icon={<ShieldCheck />} title={t("ventures:knowledge.constraints")}>
          {arr(p.compliance).length > 0 && (
            <div className="mb-4 flex flex-wrap gap-1.5">
              {arr(p.compliance).map((c) => (
                <Tag key={c} icon={<ShieldCheck className="h-3 w-3" />}>
                  {c}
                </Tag>
              ))}
            </div>
          )}
          <Bullets items={arr(p.constraints)} />
        </Section>
      )}

      {arr(p.glossary).length > 0 && (
        <Section i={next()} icon={<BookOpen />} title={t("ventures:knowledge.glossary")}>
          <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
            {arr(p.glossary).map((g) => (
              <div key={g.term} className="border-s-2 border-accent-line ps-3">
                <dt className="text-[13.5px] font-medium text-ink-1">{g.term}</dt>
                <dd className="mt-0.5 text-[12.5px] leading-relaxed text-ink-3">{g.definition}</dd>
              </div>
            ))}
          </dl>
        </Section>
      )}
    </div>
  );
}

function Section({ i, icon, title, children }: { i?: ReturnType<typeof rise>; icon: ReactNode; title: string; children: ReactNode }) {
  return (
    <motion.section {...(i ?? {})} className="panel p-5 sm:p-6">
      <h3 className="mb-4 flex items-center gap-2.5 font-display text-[16px] font-medium text-ink-1">
        <span className="grid h-7 w-7 place-items-center rounded-lg bg-surface-2 text-ink-3 [&>svg]:h-3.5 [&>svg]:w-3.5">{icon}</span>
        {title}
      </h3>
      {children}
    </motion.section>
  );
}

function Sub({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  return (
    <div className={className}>
      <div className="eyebrow mb-2">{label}</div>
      {children}
    </div>
  );
}

function TextBlock({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  return (
    <div className={className}>
      <div className="eyebrow mb-1.5">{label}</div>
      <div className="text-[14px] leading-relaxed text-ink-2">{children}</div>
    </div>
  );
}

function Tag({ children, icon }: { children: ReactNode; icon?: ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-line-strong bg-white/[0.03] px-2.5 py-0.5 text-[12px] text-ink-2">
      {icon && <span className="text-ink-3">{icon}</span>}
      {children}
    </span>
  );
}

function Hypothesis({ text }: { text: string }) {
  const { t } = useI18n();
  const { tag, text: rest } = splitPrefix(text);
  return (
    <>
      {tag === "hypothesis" && (
        <span className="me-2 inline-flex items-center rounded-full border border-warning/30 bg-warning/10 px-2 py-px align-middle text-[10.5px] font-medium text-warning">{t("ventures:knowledge.hypothesis")}</span>
      )}
      {rest}
    </>
  );
}

function Bullets({ items }: { items: string[] }) {
  return (
    <ul className="space-y-1.5">
      {items.map((x) => (
        <li key={x} className="flex gap-2 text-[12.5px] leading-relaxed text-ink-2">
          <span className="mt-[8px] h-1 w-1 shrink-0 rounded-full bg-ink-4" aria-hidden />
          <span className="min-w-0">
            <Hypothesis text={x} />
          </span>
        </li>
      ))}
    </ul>
  );
}

function ListPanel({ tone, title, items, empty }: { tone: "good" | "warning"; title: string; items: string[]; empty: string }) {
  const Icon = tone === "good" ? Check : AlertTriangle;
  return (
    <section className="panel h-full p-5 sm:p-6">
      <h3 className="mb-4 flex items-center gap-2.5 font-display text-[16px] font-medium text-ink-1">
        <span className={cn("grid h-7 w-7 place-items-center rounded-lg", tone === "good" ? "bg-good/10 text-good-ink" : "bg-warning/10 text-warning")}>
          <Icon className="h-3.5 w-3.5" />
        </span>
        {title}
        <span className="rounded-full bg-surface-3 px-2 text-[11px] text-ink-2 tabular">{items.length}</span>
      </h3>
      {items.length === 0 ? (
        <p className="text-[12.5px] text-ink-4">{empty}</p>
      ) : (
        <ul className="space-y-2">
          {items.map((x) => (
            <li key={x} className="flex gap-2.5 text-[12.5px] leading-relaxed text-ink-2">
              <Icon className={cn("mt-0.5 h-3.5 w-3.5 shrink-0", tone === "good" ? "text-good-ink" : "text-warning")} />
              <span className="min-w-0">{x}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function PersonaCard({ p }: { p: Persona }) {
  const { t } = useI18n();
  const lists: Array<[string, string[]]> = [
    [t("ventures:knowledge.goals"), p.goals ?? []],
    [t("ventures:knowledge.pains"), p.painPoints ?? []],
    [t("ventures:knowledge.triggers"), p.buyingTriggers ?? []],
    [t("ventures:knowledge.objections"), p.objections ?? []],
  ];
  return (
    <article className="rounded-2xl border border-line bg-surface-inset/50 p-4 sm:p-5">
      <div className="flex items-start gap-3">
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-gradient-to-br from-accent/40 to-accent-2/30 font-display text-[14px] font-semibold text-ink-1">
          {p.name.slice(0, 1)}
        </span>
        <div className="min-w-0 flex-1">
          <div className="text-[14.5px] font-medium text-ink-1">{p.name}</div>
          <div className="text-[12px] leading-snug text-ink-3">{p.role}</div>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {p.isBuyer && <span className="rounded-full border border-accent-line bg-accent-soft px-2 py-px text-[10.5px] text-ink-1">{t("ventures:knowledge.buyer")}</span>}
            {p.isUser && <span className="rounded-full border border-line-strong px-2 py-px text-[10.5px] text-ink-2">{t("ventures:knowledge.user")}</span>}
            {p.companySize && <span className="rounded-full bg-surface-2 px-2 py-px text-[10.5px] text-ink-3">{p.companySize}</span>}
          </div>
        </div>
      </div>
      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        {lists
          .filter(([, v]) => v.length > 0)
          .map(([label, v]) => (
            <div key={label}>
              <div className="eyebrow mb-1.5">{label}</div>
              <Bullets items={v} />
            </div>
          ))}
      </div>
    </article>
  );
}
