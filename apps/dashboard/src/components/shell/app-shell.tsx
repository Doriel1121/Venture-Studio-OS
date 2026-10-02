"use client";

import { AnimatePresence, motion } from "motion/react";
import { Bot, Brain, FlaskConical, Home, Inbox, LogOut, Menu, MessagesSquare, PanelLeftClose, PanelLeftOpen, Plug, Plus, Rocket, Rows3, ScrollText, Search, Settings, ShieldCheck, X } from "lucide-react";
import { logout } from "@/app/login/actions";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { useI18n } from "@/i18n/client";
import type { MessageKey } from "@/i18n/translator";
import type { AgentEvent, ProductSummary } from "@/lib/types";
import { LiveProvider, useLive } from "../live/live-provider";
import { ToastProvider } from "../ui/interactive";
import { Button, Kbd, cn } from "../ui/primitives";
import { CommandPalette } from "./command-palette";
import { LaunchDialog, NewVentureDialog } from "./launch-dialogs";
import { LogoMark } from "./logo";
import { ShellContext, useShell } from "./shell-context";

const NAV: Array<{ section: MessageKey; items: Array<{ href: string; label: MessageKey; icon: typeof Home; badge?: "approvals" }> }> = [
  {
    section: "nav.section.studio",
    items: [
      { href: "/", label: "nav.command", icon: Home },
      { href: "/ventures", label: "nav.ventures", icon: Rows3 },
      { href: "/intake", label: "nav.intake", icon: MessagesSquare },
      { href: "/approvals", label: "nav.approvals", icon: Inbox, badge: "approvals" },
      { href: "/runs", label: "nav.runs", icon: Rocket },
    ],
  },
  {
    section: "nav.section.intelligence",
    items: [
      { href: "/agents", label: "nav.agents", icon: Bot },
      { href: "/memory", label: "nav.memory", icon: Brain },
    ],
  },
  {
    section: "nav.section.system",
    items: [
      { href: "/governance", label: "nav.governance", icon: ShieldCheck },
      { href: "/trail", label: "nav.trail", icon: ScrollText },
      { href: "/integrations", label: "nav.integrations", icon: Plug },
      { href: "/settings", label: "nav.settings", icon: Settings },
    ],
  },
];

const isActive = (path: string, href: string) => (href === "/" ? path === "/" : path === href || path.startsWith(`${href}/`));

export function AppShell({
  children,
  ventures,
  pendingApprovals,
  llmMode,
  orchestratorUp,
  canSignOut,
  initialEvents,
}: {
  children: ReactNode;
  ventures: ProductSummary[];
  pendingApprovals: number;
  llmMode: "mock" | "live" | null;
  orchestratorUp: boolean;
  canSignOut: boolean;
  initialEvents: AgentEvent[];
}) {
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [launch, setLaunch] = useState<{ open: boolean; productId?: string }>({ open: false });
  const [newVenture, setNewVenture] = useState(false);
  const openPalette = useCallback(() => setPaletteOpen(true), []);
  const openLaunch = useCallback((productId?: string) => setLaunch({ open: true, productId }), []);
  const openNewVenture = useCallback(() => setNewVenture(true), []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = e.target instanceof HTMLElement && (e.target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(e.target.tagName));
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen((o) => !o);
      } else if (!typing && e.key === "/") {
        e.preventDefault();
        setPaletteOpen(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <ShellContext.Provider value={{ ventures, pendingApprovals, llmMode, orchestratorUp, canSignOut, openPalette, openLaunch, openNewVenture }}>
      <ToastProvider>
        <LiveProvider initialEvents={initialEvents}>
          <div className="relative z-10 flex min-h-[calc(100dvh/var(--z))] overflow-x-clip">
            <Sidebar />
            <div className="flex min-w-0 flex-1 flex-col">
              <Topbar />
              <main className="mx-auto w-full max-w-[1440px] flex-1 px-4 pb-28 pt-5 sm:px-6 lg:px-8 lg:pb-12 lg:pt-6">{children}</main>
            </div>
          </div>
          <MobileNav />
          <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} />
          <LaunchDialog open={launch.open} productId={launch.productId} onClose={() => setLaunch({ open: false })} />
          <NewVentureDialog open={newVenture} onClose={() => setNewVenture(false)} />
        </LiveProvider>
      </ToastProvider>
    </ShellContext.Provider>
  );
}

function LiveBadge({ className, compact }: { className?: string; compact?: boolean }) {
  const { state } = useLive();
  const { t } = useI18n();
  const color = state === "open" ? "var(--good)" : state === "connecting" ? "var(--warning)" : "var(--critical)";
  const label = state === "open" ? t("live.connected") : state === "connecting" ? t("live.reconnecting") : t("live.offline");
  return (
    <span title={label} className={cn("inline-flex items-center gap-2 rounded-full bg-surface-2 text-[12px] font-medium text-ink-2", compact ? "h-8 w-8 justify-center" : "px-3 py-1.5", className)}>
      <span className="pulse-dot" style={{ color, width: 7, height: 7 }} />
      {!compact && label}
    </span>
  );
}

const RAIL_KEY = "vsos-rail-collapsed";

/** Floating sidebar that collapses to an icon rail; the choice is remembered per browser. */
function Sidebar() {
  const path = usePathname();
  const { t } = useI18n();
  const { ventures, pendingApprovals, llmMode, canSignOut } = useShell();
  const [collapsed, setCollapsed] = useState(false);
  useEffect(() => {
    try {
      setCollapsed(localStorage.getItem(RAIL_KEY) === "1");
    } catch {}
  }, []);
  const toggle = () =>
    setCollapsed((c) => {
      try {
        localStorage.setItem(RAIL_KEY, c ? "0" : "1");
      } catch {}
      return !c;
    });

  return (
    <motion.aside
      animate={{ width: collapsed ? 84 : 272 }}
      transition={{ type: "spring", damping: 30, stiffness: 260 }}
      className="sticky top-0 hidden h-[calc(100dvh/var(--z))] shrink-0 p-3 pe-0 lg:block"
    >
      <div className="panel flex h-full flex-col overflow-hidden rounded-[28px]">
        <div className={cn("flex items-center gap-3 pb-4 pt-5", collapsed ? "justify-center px-0" : "px-5")}>
          <Link href="/" className="flex min-w-0 items-center gap-3">
            <LogoMark size={34} />
            {!collapsed && (
              <div className="min-w-0 leading-tight">
                <div className="truncate font-display text-[15px] font-semibold tracking-[-0.02em] text-ink-1">Venture Studio</div>
                <div className="truncate text-[11.5px] text-ink-3">{t("appTagline")}</div>
              </div>
            )}
          </Link>
        </div>

        <nav className={cn("flex-1 space-y-5 overflow-y-auto overflow-x-hidden pb-4", collapsed ? "px-3" : "px-3")}>
          {NAV.map((group) => (
            <div key={group.section}>
              {collapsed ? <div className="mx-auto mb-2 h-px w-6 bg-line-strong" /> : <div className="eyebrow px-3 pb-1.5">{t(group.section)}</div>}
              <ul className="space-y-0.5">
                {group.items.map((item) => {
                  const active = isActive(path, item.href);
                  const Icon = item.icon;
                  const badge = item.badge === "approvals" && pendingApprovals > 0 ? pendingApprovals : 0;
                  return (
                    <li key={item.href}>
                      <Link
                        href={item.href}
                        title={collapsed ? t(item.label) : undefined}
                        className={cn(
                          "group relative flex items-center gap-3 rounded-2xl py-2.5 text-[13.5px] font-medium transition-colors",
                          collapsed ? "justify-center px-0" : "px-3",
                          active ? "text-accent-ink" : "text-ink-2 hover:bg-surface-2 hover:text-ink-1",
                        )}
                      >
                        {active && <motion.span layoutId="nav-active" className="absolute inset-0 rounded-2xl bg-lime" transition={{ type: "spring", damping: 28, stiffness: 340 }} />}
                        <Icon className={cn("relative h-[18px] w-[18px] shrink-0", active ? "text-accent-ink" : "text-ink-3 group-hover:text-ink-1")} />
                        {!collapsed && <span className="relative flex-1 truncate">{t(item.label)}</span>}
                        {badge > 0 &&
                          (collapsed ? (
                            <span className="absolute end-2 top-1.5 h-2 w-2 rounded-full bg-warning ring-2 ring-surface-1" />
                          ) : (
                            <span className={cn("relative rounded-full px-1.5 text-[11px] font-semibold tabular", active ? "bg-accent-ink/10 text-accent-ink" : "bg-warning/15 text-warning-ink")}>{badge}</span>
                          ))}
                      </Link>
                      {!collapsed && item.href === "/ventures" && ventures.length > 0 && (
                        <ul className="ms-[23px] mt-1 space-y-0.5 border-s border-line-strong ps-3">
                          {ventures.map((v) => {
                            const vActive = path.startsWith(`/ventures/${v.id}`);
                            return (
                              <li key={v.id}>
                                <Link href={`/ventures/${v.id}`} className={cn("flex items-center gap-2 rounded-xl px-2 py-1.5 text-[12.5px] transition-colors", vActive ? "bg-surface-2 text-ink-1" : "text-ink-3 hover:text-ink-1")}>
                                  <span className={cn("h-1.5 w-1.5 rounded-full", v.activeRuns > 0 ? "bg-lime ring-2 ring-lime/30" : "bg-ink-4")} />
                                  <span className="truncate">{v.name}</span>
                                  {v.pendingApprovals > 0 && <span className="ms-auto h-1.5 w-1.5 rounded-full bg-warning" />}
                                </Link>
                              </li>
                            );
                          })}
                          <li>
                            <Link href="/intake" className="flex w-full items-center gap-2 rounded-xl px-2 py-1.5 text-[12.5px] text-ink-4 hover:text-ink-1">
                              <Plus className="h-3 w-3" />
                              {t("action.newVenture")}
                            </Link>
                          </li>
                        </ul>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </nav>

        <div className={cn("space-y-2 border-t border-line p-3", collapsed && "flex flex-col items-center")}>
          {!collapsed && (
            <div className="flex flex-wrap items-center gap-2 px-1">
              {llmMode && (
                <span
                  title={llmMode === "mock" ? t("mode.mockHint") : undefined}
                  className={cn("inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11.5px] font-medium", llmMode === "mock" ? "bg-warning/12 text-warning-ink" : "bg-good/10 text-good-ink")}
                >
                  <FlaskConical className="h-3 w-3" />
                  {llmMode === "mock" ? t("mode.mock") : t("mode.live")}
                </span>
              )}
              {canSignOut && (
                <form action={logout} className="ms-auto">
                  <button type="submit" className="inline-flex items-center gap-1.5 rounded-full px-2 py-1 text-[12px] text-ink-3 hover:bg-surface-2 hover:text-ink-1">
                    <LogOut className="h-3 w-3 rtl:-scale-x-100" aria-hidden />
                    {t("auth:signOut")}
                  </button>
                </form>
              )}
            </div>
          )}
          <button
            onClick={toggle}
            className={cn("flex items-center gap-2 rounded-2xl text-[12.5px] text-ink-3 transition-colors hover:bg-surface-2 hover:text-ink-1", collapsed ? "h-10 w-10 justify-center" : "w-full px-3 py-2")}
            aria-label={collapsed ? t("nav.expand") : t("nav.collapse")}
            title={collapsed ? t("nav.expand") : t("nav.collapse")}
          >
            {collapsed ? <PanelLeftOpen className="h-4 w-4 rtl:-scale-x-100" /> : <PanelLeftClose className="h-4 w-4 rtl:-scale-x-100" />}
            {!collapsed && t("nav.collapse")}
          </button>
        </div>
      </div>
    </motion.aside>
  );
}

function Topbar() {
  const { t } = useI18n();
  const { openPalette, openLaunch } = useShell();
  const [isMac, setIsMac] = useState(false);
  useEffect(() => setIsMac(/Mac|iPhone|iPad/.test(navigator.platform)), []);
  return (
    <header className="sticky top-0 z-30 px-3 pt-3 sm:px-4 lg:px-5">
      <div className="panel mx-auto flex h-14 w-full max-w-[1440px] items-center gap-3 rounded-full ps-2.5 pe-2.5 sm:ps-3">
        <Link href="/" className="flex items-center gap-2.5 lg:hidden">
          <LogoMark size={32} />
          <span className="font-display text-[15px] font-semibold tracking-[-0.02em]">Venture Studio</span>
        </Link>
        <button
          onClick={openPalette}
          className="ms-auto flex h-10 items-center gap-3 rounded-full bg-surface-2 px-3.5 text-[13px] text-ink-3 transition-colors hover:bg-surface-3 hover:text-ink-2 lg:ms-0 lg:w-[440px]"
          aria-label={t("search.hint")}
        >
          <Search className="h-4 w-4" />
          <span className="hidden flex-1 text-start lg:inline">{t("search.placeholder")}</span>
          <span className="hidden items-center gap-1 lg:flex">
            <Kbd>{isMac ? "⌘" : "Ctrl"}</Kbd>
            <Kbd>K</Kbd>
          </span>
        </button>
        <div className="ms-auto hidden items-center gap-2 lg:flex">
          <LiveBadge />
          <Button variant="primary" size="md" onClick={() => openLaunch()}>
            <Rocket className="h-4 w-4 rtl:-scale-x-100" />
            {t("action.newRun")}
          </Button>
        </div>
      </div>
    </header>
  );
}

function MobileNav() {
  const path = usePathname();
  const { t } = useI18n();
  const { pendingApprovals, canSignOut, openLaunch } = useShell();
  const [more, setMore] = useState(false);
  const tabs = [
    { href: "/", label: "nav.command" as MessageKey, icon: Home },
    { href: "/ventures", label: "nav.ventures" as MessageKey, icon: Rows3 },
    { href: "/approvals", label: "nav.approvals" as MessageKey, icon: Inbox, badge: pendingApprovals },
    { href: "/agents", label: "nav.agents" as MessageKey, icon: Bot },
  ];
  return (
    <>
      <button
        onClick={() => openLaunch()}
        className="fixed bottom-[92px] end-4 z-40 grid h-14 w-14 place-items-center rounded-[20px] bg-lime text-accent-ink shadow-[var(--shadow-lift)] transition-transform active:scale-95 lg:hidden"
        aria-label={t("action.newRun")}
      >
        <Rocket className="h-5 w-5 rtl:-scale-x-100" />
      </button>
      <nav className="panel fixed inset-x-3 bottom-3 z-40 rounded-[26px] px-2 pb-[max(env(safe-area-inset-bottom),6px)] pt-1.5 shadow-[var(--shadow-pop)] lg:hidden">
        <ul className="grid grid-cols-5">
          {tabs.map((tab) => {
            const active = isActive(path, tab.href);
            const Icon = tab.icon;
            return (
              <li key={tab.href}>
                <Link href={tab.href} className={cn("relative flex flex-col items-center gap-1 rounded-2xl py-1.5 text-[10.5px] font-medium", active ? "text-ink-1" : "text-ink-3")}>
                  <span className="relative grid h-8 w-12 place-items-center">
                    {active && <motion.span layoutId="mnav-active" className="absolute inset-0 rounded-full bg-lime" transition={{ type: "spring", damping: 28, stiffness: 340 }} />}
                    <Icon className={cn("relative h-5 w-5", active && "text-accent-ink")} />
                    {!!tab.badge && <span className="absolute -end-0.5 -top-1 grid h-4 min-w-4 place-items-center rounded-full bg-warning px-1 text-[9.5px] font-bold text-black">{tab.badge}</span>}
                  </span>
                  {t(tab.label)}
                </Link>
              </li>
            );
          })}
          <li>
            <button onClick={() => setMore(true)} className="flex w-full flex-col items-center gap-1 py-1.5 text-[10.5px] font-medium text-ink-3">
              <span className="grid h-8 w-12 place-items-center">
                <Menu className="h-5 w-5" />
              </span>
              {t("nav.more")}
            </button>
          </li>
        </ul>
      </nav>
      <AnimatePresence>
        {more && (
          <div className="fixed inset-0 z-50 lg:hidden">
            <motion.div className="absolute inset-0 bg-[var(--scrim)]" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={() => setMore(false)} />
            <motion.div
              className="panel absolute inset-x-2 bottom-2 rounded-[28px] p-5 pb-[max(env(safe-area-inset-bottom),20px)] shadow-[var(--shadow-pop)]"
              initial={{ y: "110%" }}
              animate={{ y: 0 }}
              exit={{ y: "110%" }}
              transition={{ type: "spring", damping: 28, stiffness: 300 }}
            >
              <div className="mx-auto -mt-2 mb-4 h-1 w-10 rounded-full bg-line-strong" aria-hidden />
              <div className="mb-4 flex items-center justify-between">
                <LiveBadge />
                <button onClick={() => setMore(false)} className="rounded-full bg-surface-2 p-2 text-ink-3" aria-label={t("action.close")}>
                  <X className="h-5 w-5" />
                </button>
              </div>
              <div className="grid grid-cols-3 gap-2">
                {[
                  { href: "/intake", label: "nav.intake" as MessageKey, icon: MessagesSquare },
                  { href: "/runs", label: "nav.runs" as MessageKey, icon: Rocket },
                  { href: "/memory", label: "nav.memory" as MessageKey, icon: Brain },
                  { href: "/governance", label: "nav.governance" as MessageKey, icon: ShieldCheck },
                  { href: "/trail", label: "nav.trail" as MessageKey, icon: ScrollText },
                  { href: "/settings", label: "nav.settings" as MessageKey, icon: Settings },
                ].map((i) => (
                  <Link key={i.href} href={i.href} onClick={() => setMore(false)} className="flex flex-col items-center gap-2 rounded-[20px] bg-surface-2 py-4 text-[12.5px] font-medium text-ink-2 active:scale-95">
                    <i.icon className="h-5 w-5 text-ink-1" />
                    {t(i.label)}
                  </Link>
                ))}
              </div>
              {canSignOut && (
                <form action={logout} className="mt-4">
                  <button type="submit" className="inline-flex items-center gap-2 text-[13px] text-ink-2">
                    <LogOut className="h-4 w-4 rtl:-scale-x-100" aria-hidden />
                    {t("auth:signOut")}
                  </button>
                </form>
              )}
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </>
  );
}
