"use client";

import { Boxes, BrainCircuit, Loader2, Plus, Search, Sparkles, Wand2, X } from "lucide-react";
import { motion } from "motion/react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useRef, useState, useTransition, type ReactNode } from "react";
import { useI18n } from "@/i18n/client";
import type { MessageKey } from "@/i18n/translator";
import { AGENT_META, ALL_ROLES } from "@/lib/agents";
import type { AgentRole, Memory, MemoryKind, MemoryScope } from "@/lib/types";
import { SectionTitle } from "../ui/domain";
import { Input, Segmented } from "../ui/interactive";
import { SelectBox } from "./select-box";
import { Button, EmptyState, cn } from "../ui/primitives";
import { KIND_ICON, KINDS, MemoryCard } from "./memory-card";
import { TeachDialog } from "./teach-dialog";

type ScopeFilter = "all" | MemoryScope;
interface Filters {
  scope: ScopeFilter;
  venture: string;
  agent: string;
  q: string;
}

const rise = (i: number) => ({ initial: { opacity: 0, y: 14 }, animate: { opacity: 1, y: 0 }, transition: { delay: 0.05 * i, duration: 0.6, ease: [0.22, 1, 0.36, 1] as const } });

export function MemoryExplorer({
  memories,
  all,
  products,
  filters,
  semantic,
}: {
  memories: Memory[];
  all: Memory[];
  products: Array<{ id: string; name: string }>;
  filters: Filters;
  semantic: boolean;
}) {
  const { t, f } = useI18n();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [pending, start] = useTransition();
  const [query, setQuery] = useState(filters.q);
  const [kinds, setKinds] = useState<Set<MemoryKind>>(new Set());
  const [teachOpen, setTeachOpen] = useState(false);
  const lastPushed = useRef(filters.q);

  const names = useMemo(() => new Map(products.map((p) => [p.id, p.name])), [products]);

  const update = (patch: Partial<Filters>) => {
    const next = new URLSearchParams(params.toString());
    for (const [k, v] of Object.entries(patch)) {
      if (!v || v === "all") next.delete(k);
      else next.set(k, v);
    }
    const s = next.toString();
    start(() => router.replace(s ? `${pathname}?${s}` : pathname, { scroll: false }));
  };

  // Debounced search → ?q=
  useEffect(() => {
    const q = query.trim();
    if (q === lastPushed.current.trim() || (q.length > 0 && q.length < 2)) return;
    const id = setTimeout(() => {
      lastPushed.current = q;
      update({ q });
    }, 380);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query]);

  // Semantic recall ignores scope server-side; apply it here so the filter stays honest.
  const scoped = semantic && filters.scope !== "all" ? memories.filter((m) => m.scope === filters.scope) : memories;
  const kindCounts = useMemo(() => {
    const c = Object.fromEntries(KINDS.map((k) => [k, 0])) as Record<MemoryKind, number>;
    for (const m of scoped) c[m.kind]++;
    return c;
  }, [scoped]);
  const shown = kinds.size ? scoped.filter((m) => kinds.has(m.kind)) : scoped;

  const studio = all.filter((m) => m.scope === "studio");
  const product = all.filter((m) => m.scope === "product");
  const hasFilters = filters.scope !== "all" || !!filters.venture || !!filters.agent || !!filters.q || kinds.size > 0;
  const canSemantic = !!filters.venture && !!filters.agent;

  const toggleKind = (k: MemoryKind) =>
    setKinds((prev) => {
      const n = new Set(prev);
      if (n.has(k)) n.delete(k);
      else n.add(k);
      return n;
    });

  return (
    <div className="space-y-6 lg:space-y-8">
      <motion.div {...rise(0)}>
        <SectionTitle
          eyebrow={t("memory:eyebrow")}
          title={t("memory:title")}
          subtitle={t("memory:subtitle")}
          action={
            <Button variant="primary" onClick={() => setTeachOpen(true)}>
              <Wand2 className="h-4 w-4" aria-hidden />
              {t("memory:teach")}
            </Button>
          }
        />
      </motion.div>

      {/* Split header: the two scopes */}
      <motion.section {...rise(1)} className="panel ring-glow relative overflow-hidden">
        <div className="grid md:grid-cols-2">
          <ScopeHalf
            icon={<Sparkles className="h-5 w-5" />}
            title={t("memory:scope.studio")}
            body={t("memory:scope.studioBody")}
            count={studio.length}
            meta={t("memory:scope.agents", { count: new Set(studio.map((m) => m.agentRole).filter(Boolean)).size })}
            items={studio}
            active={filters.scope === "studio"}
            onSelect={() => update({ scope: filters.scope === "studio" ? "all" : "studio" })}
            glow="var(--accent)"
          />
          <ScopeHalf
            icon={<Boxes className="h-5 w-5" />}
            title={t("memory:scope.product")}
            body={t("memory:scope.productBody")}
            count={product.length}
            meta={t("memory:scope.ventures", { count: new Set(product.map((m) => m.productId).filter(Boolean)).size })}
            items={product}
            active={filters.scope === "product"}
            onSelect={() => update({ scope: filters.scope === "product" ? "all" : "product" })}
            glow="var(--accent-2)"
            divider
          />
        </div>
        <div className="pointer-events-none absolute left-1/2 top-1/2 hidden -translate-x-1/2 -translate-y-1/2 flex-col items-center gap-2 md:flex">
          <span className="grid h-11 w-11 place-items-center rounded-full border border-line-strong bg-surface-2 text-accent shadow-[0_0_40px_-8px_var(--accent)]">
            <BrainCircuit className="h-5 w-5" aria-hidden />
          </span>
        </div>
        <div className="border-t border-line px-5 py-2.5 text-center text-[11.5px] text-ink-3 sm:px-6">{t("memory:scope.flow")}</div>
      </motion.section>

      {/* Filters */}
      <motion.section {...rise(2)} className="panel p-4 sm:p-5">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
          <Segmented<ScopeFilter>
            value={filters.scope}
            onChange={(v) => update({ scope: v })}
            items={[
              { value: "all", label: t("memory:filter.all") },
              { value: "studio", label: t("memory:filter.studio") },
              { value: "product", label: t("memory:filter.product") },
            ]}
            className="self-start [&>button]:min-h-8"
          />
          <div className="grid grid-cols-2 gap-3 lg:w-[380px] lg:shrink-0">
            <SelectBox aria-label={t("memory:filter.venture")} value={filters.venture} onChange={(e) => update({ venture: e.target.value })}>
              <option value="">{t("memory:filter.allVentures")}</option>
              {products.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </SelectBox>
            <SelectBox aria-label={t("memory:filter.agent")} value={filters.agent} onChange={(e) => update({ agent: e.target.value })}>
              <option value="">{t("memory:filter.allAgents")}</option>
              {ALL_ROLES.map((r) => (
                <option key={r} value={r}>
                  {t(`agent.${r}` as MessageKey)}
                </option>
              ))}
            </SelectBox>
          </div>
          <div className="relative min-w-0 flex-1">
            <Search className="pointer-events-none absolute start-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-4" aria-hidden />
            <Input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t("memory:filter.search")} className="ps-10 pe-10" aria-label={t("memory:filter.search")} />
            {pending && <Loader2 className="absolute end-3.5 top-1/2 h-4 w-4 -translate-y-1/2 animate-spin text-ink-3" aria-hidden />}
          </div>
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-2">
          <span className="me-1 text-[12px] text-ink-3">{t("memory:filter.kinds")}</span>
          {KINDS.map((k) => {
            const Icon = KIND_ICON[k];
            const on = kinds.has(k);
            return (
              <button
                key={k}
                type="button"
                aria-pressed={on}
                onClick={() => toggleKind(k)}
                title={t(`memory:kindHint.${k}` as MessageKey)}
                className={cn(
                  "inline-flex min-h-9 items-center gap-1.5 rounded-full border px-3 text-[12.5px] transition-colors",
                  on ? "border-accent-line bg-accent-soft text-ink-1" : "border-line-strong text-ink-2 hover:text-ink-1",
                )}
              >
                <Icon className={cn("h-3.5 w-3.5", on ? "text-accent" : "text-ink-3")} aria-hidden />
                {t(`memory:kind.${k}` as MessageKey)}
                <span className="rounded-full bg-surface-3 px-1.5 text-[10.5px] text-ink-2 tabular">{f.number(kindCounts[k])}</span>
              </button>
            );
          })}
          {hasFilters && (
            <button
              type="button"
              onClick={() => {
                setKinds(new Set());
                setQuery("");
                lastPushed.current = "";
                start(() => router.replace(pathname, { scroll: false }));
              }}
              className="ms-auto inline-flex min-h-9 items-center gap-1 rounded-full px-3 text-[12.5px] text-ink-3 hover:text-ink-1"
            >
              <X className="h-3.5 w-3.5" aria-hidden />
              {t("memory:filter.clear")}
            </button>
          )}
        </div>

        <div
          className={cn(
            "mt-4 flex items-start gap-2.5 rounded-xl border px-3.5 py-2.5 text-[12.5px] leading-relaxed",
            semantic ? "border-accent-line bg-accent-soft text-ink-1" : "border-line bg-surface-inset/60 text-ink-3",
          )}
        >
          <BrainCircuit className={cn("mt-0.5 h-4 w-4 shrink-0", semantic ? "text-accent" : "text-ink-4")} aria-hidden />
          {semantic ? (
            <span>
              <span className="font-medium">{t("memory:semantic.on")}</span>
              <span className="text-ink-2"> · {t("memory:semantic.onHint")}</span>
            </span>
          ) : (
            <span>{canSemantic ? t("memory:semantic.onHint") : t("memory:semantic.tip")}</span>
          )}
        </div>
      </motion.section>

      <div className="flex items-center justify-between">
        <div className="eyebrow">{t("memory:results", { count: shown.length })}</div>
      </div>

      {all.length === 0 ? (
        <EmptyState
          icon={<BrainCircuit className="h-5 w-5" />}
          title={t("memory:empty.none")}
          hint={t("memory:empty.noneHint")}
          action={
            <Button variant="primary" size="sm" onClick={() => setTeachOpen(true)}>
              <Plus className="h-4 w-4" aria-hidden />
              {t("memory:teach")}
            </Button>
          }
        />
      ) : shown.length === 0 ? (
        <EmptyState icon={<Search className="h-5 w-5" />} title={t("memory:empty.title")} hint={t("memory:empty.hint")} />
      ) : (
        <div className={cn("columns-1 gap-4 md:columns-2 2xl:columns-3 transition-opacity", pending && "opacity-60")}>
          {shown.map((m, i) => (
            <MemoryCard key={m.id} m={m} index={i} ventureName={m.productId ? names.get(m.productId) : undefined} />
          ))}
        </div>
      )}

      <TeachDialog
        open={teachOpen}
        onClose={() => setTeachOpen(false)}
        products={products}
        defaults={{
          scope: filters.scope === "product" || filters.venture ? "product" : "studio",
          venture: filters.venture,
          agent: (filters.agent as AgentRole) || "",
        }}
      />
    </div>
  );
}

function ScopeHalf({
  icon,
  title,
  body,
  count,
  meta,
  items,
  active,
  onSelect,
  glow,
  divider,
}: {
  icon: ReactNode;
  title: string;
  body: string;
  count: number;
  meta: string;
  items: Memory[];
  active: boolean;
  onSelect: () => void;
  glow: string;
  divider?: boolean;
}) {
  const { t, f } = useI18n();
  const roles = Array.from(new Set(items.map((m) => m.agentRole).filter((r): r is AgentRole => !!r))).sort((a, b) => AGENT_META[a].order - AGENT_META[b].order);
  const kinds = KINDS.map((k) => [k, items.filter((m) => m.kind === k).length] as const).filter(([, n]) => n > 0);
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-pressed={active}
      className={cn(
        "group relative flex flex-col justify-start overflow-hidden p-5 text-start transition-colors sm:p-7",
        divider && "border-t border-line md:border-s md:border-t-0",
        active ? "bg-accent-soft" : "hover:bg-white/[0.02]",
      )}
    >
      <div className="pointer-events-none absolute -top-24 start-1/4 h-56 w-56 rounded-full opacity-[0.14] blur-3xl" style={{ background: glow }} aria-hidden />
      <div className={cn("relative flex items-start gap-4", divider ? "md:ps-6" : "md:pe-6")}>
        <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl border border-line-strong bg-surface-2 text-accent">{icon}</span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
            <h2 className="font-display text-[18px] font-medium tracking-tight text-ink-1">{title}</h2>
            <span className="num text-[34px] font-semibold leading-none text-ink-1 tabular">{f.number(count)}</span>
          </div>
          <p className="mt-2 text-[13px] leading-relaxed text-ink-2">{body}</p>
          <div className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-2 text-[11.5px] text-ink-3">
            <span>{meta}</span>
            {roles.length > 0 && (
              <span className="flex items-center gap-1" aria-hidden>
                {roles.map((r) => (
                  <span key={r} className="h-2 w-2 rounded-full" style={{ background: AGENT_META[r].color }} title={t(`agent.${r}` as MessageKey)} />
                ))}
              </span>
            )}
          </div>
          {kinds.length > 0 && (
            <div className="mt-3 flex flex-wrap gap-1.5">
              {kinds.map(([k, n]) => {
                const Icon = KIND_ICON[k];
                return (
                  <span key={k} className="inline-flex items-center gap-1 rounded-full border border-line bg-surface-inset/60 px-2 py-0.5 text-[11px] text-ink-2">
                    <Icon className="h-3 w-3 text-ink-3" aria-hidden />
                    {t(`memory:kind.${k}` as MessageKey)}
                    <span className="tabular text-ink-1">{f.number(n)}</span>
                  </span>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </button>
  );
}
