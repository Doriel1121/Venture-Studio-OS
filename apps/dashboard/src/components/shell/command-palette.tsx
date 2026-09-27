"use client";

import { AnimatePresence, motion } from "motion/react";
import { Bot, Brain, CornerDownLeft, Home, Inbox, Languages, Palette as PaletteIcon, Plus, Rocket, Rows3, Search, Settings, Sparkles } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { setAccent, setLocale } from "@/app/actions";
import { ACCENTS, LOCALES, LOCALE_META } from "@/i18n/config";
import { useI18n } from "@/i18n/client";
import type { MessageKey } from "@/i18n/translator";
import { Kbd, cn } from "../ui/primitives";
import { useShell } from "./shell-context";

interface Item {
  id: string;
  group: string;
  label: string;
  hint?: string;
  icon: ReactNode;
  keywords?: string;
  run: () => void;
}

export function CommandPalette({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t, locale } = useI18n();
  const router = useRouter();
  const { ventures, openLaunch, openNewVenture } = useShell();
  const [q, setQ] = useState("");
  const [index, setIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setQ("");
      setIndex(0);
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [open]);

  const items = useMemo<Item[]>(() => {
    const go = (href: string) => () => {
      router.push(href);
      onClose();
    };
    const nav = t("palette:groupNavigate");
    const list: Item[] = [
      { id: "home", group: nav, label: t("nav.command"), icon: <Home />, run: go("/"), keywords: "home dashboard overview" },
      { id: "ventures", group: nav, label: t("nav.ventures"), icon: <Rows3 />, run: go("/ventures"), keywords: "products portfolio" },
      { id: "approvals", group: nav, label: t("nav.approvals"), icon: <Inbox />, run: go("/approvals"), keywords: "inbox decisions gates" },
      { id: "runs", group: nav, label: t("nav.runs"), icon: <Rocket />, run: go("/runs"), keywords: "missions workflows" },
      { id: "agents", group: nav, label: t("nav.agents"), icon: <Bot />, run: go("/agents"), keywords: "team roster models" },
      { id: "memory", group: nav, label: t("nav.memory"), icon: <Brain />, run: go("/memory"), keywords: "knowledge lessons rag" },
      { id: "settings", group: nav, label: t("nav.settings"), icon: <Settings />, run: go("/settings"), keywords: "preferences" },
      ...ventures.map((v) => ({
        id: `v-${v.id}`,
        group: t("palette:groupVentures"),
        label: t("palette:openVenture", { name: v.name }),
        hint: v.tagline ?? undefined,
        icon: <Sparkles />,
        run: go(`/ventures/${v.id}`),
        keywords: `${v.slug} ${v.name}`,
      })),
      { id: "launch", group: t("palette:groupActions"), label: t("action.newRun"), icon: <Rocket />, run: () => (onClose(), openLaunch()), keywords: "run start mission build growth" },
      { id: "intake", group: t("palette:groupActions"), label: t("nav.intake"), icon: <Plus />, run: go("/intake"), keywords: "blueprint intake wizard new venture product" },
      { id: "new-venture", group: t("palette:groupActions"), label: t("ventures:portfolio.quickRegister"), icon: <Plus />, run: () => (onClose(), openNewVenture()), keywords: "create product register existing" },
      ...LOCALES.filter((l) => l !== locale).map((l) => ({
        id: `lang-${l}`,
        group: t("palette:groupPreferences"),
        label: t("palette:switchLanguage", { language: LOCALE_META[l].native }),
        icon: <Languages />,
        run: () => (onClose(), void setLocale(l)),
        keywords: `language ${LOCALE_META[l].label} שפה idioma`,
      })),
      ...ACCENTS.map((a) => ({
        id: `accent-${a}`,
        group: t("palette:groupPreferences"),
        label: t("palette:switchAccent", { accent: t(`accent.${a}` as MessageKey) }),
        icon: <PaletteIcon />,
        run: () => void setAccent(a),
        keywords: `theme color accent ${a}`,
      })),
    ];
    return list;
  }, [t, locale, ventures, router, onClose, openLaunch, openNewVenture]);

  const filtered = useMemo(() => {
    const n = q.trim().toLowerCase();
    if (!n) return items;
    return items.filter((i) => `${i.label} ${i.keywords ?? ""} ${i.hint ?? ""}`.toLowerCase().includes(n));
  }, [items, q]);

  useEffect(() => setIndex(0), [q]);

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setIndex((i) => Math.min(filtered.length - 1, i + 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setIndex((i) => Math.max(0, i - 1));
    } else if (e.key === "Enter") {
      e.preventDefault();
      filtered[index]?.run();
    } else if (e.key === "Escape") onClose();
  };

  const groups = filtered.reduce<Record<string, Item[]>>((acc, i) => ((acc[i.group] ??= []).push(i), acc), {});

  return (
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-[80] flex items-start justify-center px-3 pt-[12vh]">
          <motion.div className="absolute inset-0 bg-black/60 backdrop-blur-sm" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={onClose} />
          <motion.div
            role="dialog"
            aria-modal="true"
            className="panel ring-glow relative w-full max-w-xl overflow-hidden"
            initial={{ opacity: 0, y: -12, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -8, scale: 0.98 }}
            transition={{ type: "spring", damping: 30, stiffness: 380 }}
          >
            <div className="flex items-center gap-3 border-b border-line px-4">
              <Search className="h-4 w-4 text-ink-3" />
              <input
                ref={inputRef}
                value={q}
                onChange={(e) => setQ(e.target.value)}
                onKeyDown={onKey}
                placeholder={t("search.placeholder")}
                className="h-14 flex-1 bg-transparent text-[15px] text-ink-1 placeholder:text-ink-4 focus:outline-none"
                role="combobox"
                aria-expanded="true"
                aria-controls="palette-list"
              />
              <Kbd>Esc</Kbd>
            </div>
            <div id="palette-list" role="listbox" className="max-h-[52vh] overflow-y-auto p-2">
              {filtered.length === 0 && <div className="px-4 py-10 text-center text-[13px] text-ink-3">{t("palette:noResults")}</div>}
              {Object.entries(groups).map(([group, list]) => (
                <div key={group} className="mb-1">
                  <div className="eyebrow px-3 pb-1 pt-2.5">{group}</div>
                  {list.map((item) => {
                    const i = filtered.indexOf(item);
                    const active = i === index;
                    return (
                      <button
                        key={item.id}
                        role="option"
                        aria-selected={active}
                        onMouseEnter={() => setIndex(i)}
                        onClick={item.run}
                        className={cn("flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-start text-[14px] transition-colors", active ? "bg-accent-soft text-ink-1" : "text-ink-2")}
                      >
                        <span className={cn("grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-line bg-surface-2 [&>svg]:h-4 [&>svg]:w-4", active && "border-accent-line text-accent")}>{item.icon}</span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate">{item.label}</span>
                          {item.hint && <span className="block truncate text-[12px] text-ink-3">{item.hint}</span>}
                        </span>
                        {active && <CornerDownLeft className="h-3.5 w-3.5 text-ink-3 rtl:-scale-x-100" />}
                      </button>
                    );
                  })}
                </div>
              ))}
            </div>
            <div className="hidden items-center gap-4 border-t border-line px-4 py-2.5 text-[11.5px] text-ink-3 sm:flex">
              <span className="flex items-center gap-1.5"><Kbd>↑</Kbd><Kbd>↓</Kbd> {t("palette:footerNavigate")}</span>
              <span className="flex items-center gap-1.5"><Kbd>↵</Kbd> {t("palette:footerSelect")}</span>
              <span className="flex items-center gap-1.5"><Kbd>Esc</Kbd> {t("palette:footerClose")}</span>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
