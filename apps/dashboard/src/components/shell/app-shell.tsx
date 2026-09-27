"use client";

import { AnimatePresence, motion } from "motion/react";
import { Bot, Brain, FlaskConical, Home, Inbox, LogOut, Menu, MessagesSquare, Plug, Plus, Rocket, Rows3, ScrollText, Search, Settings, ShieldCheck, X } from "lucide-react";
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
          <div className="atmosphere" aria-hidden />
          <div className="grain" aria-hidden />
          <div className="relative z-10 flex min-h-dvh overflow-x-clip">
            <Sidebar />
            <div className="flex min-w-0 flex-1 flex-col">
              <Topbar />
              <main className="mx-auto w-full max-w-[1480px] flex-1 px-4 pb-28 pt-6 sm:px-6 lg:px-10 lg:pb-12 lg:pt-8">{children}</main>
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

function LiveBadge({ className }: { className?: string }) {
  const { state } = useLive();
  const { t } = useI18n();
  const color = state === "open" ? "var(--good-ink)" : state === "connecting" ? "var(--warning)" : "var(--critical-ink)";
  const label = state === "open" ? t("live.connected") : state === "connecting" ? t("live.reconnecting") : t("live.offline");
  return (
    <span className={cn("inline-flex items-center gap-2 rounded-full border border-line bg-surface-inset/70 px-2.5 py-1 text-[11.5px] text-ink-2", className)}>
      <span className="pulse-dot" style={{ color, width: 7, height: 7 }} />
      {label}
    </span>
  );
}

function Sidebar() {
  const path = usePathname();
  const { t } = useI18n();
  const { ventures, pendingApprovals, llmMode, canSignOut } = useShell();
  return (
    <aside className="sticky top-0 hidden h-dvh w-[264px] shrink-0 flex-col border-e border-line bg-[color-mix(in_oklab,var(--bg)_70%,transparent)] backdrop-blur-xl lg:flex">
      <Link href="/" className="flex items-center gap-3 px-5 pb-6 pt-6">
        <LogoMark />
        <div className="leading-tight">
          <div className="font-display text-[15px] font-semibold tracking-tight text-ink-1">Venture Studio</div>
          <div className="text-[11.5px] text-ink-3">{t("appTagline")}</div>
        </div>
      </Link>

      <nav className="flex-1 space-y-6 overflow-y-auto px-3">
        {NAV.map((group) => (
          <div key={group.section}>
            <div className="eyebrow px-3 pb-2">{t(group.section)}</div>
            <ul className="space-y-0.5">
              {group.items.map((item) => {
                const active = isActive(path, item.href);
                const Icon = item.icon;
                return (
                  <li key={item.href}>
                    <Link
                      href={item.href}
                      className={cn(
                        "group relative flex items-center gap-3 rounded-xl px-3 py-2 text-[13.5px] transition-colors",
                        active ? "bg-white/[0.06] text-ink-1" : "text-ink-2 hover:bg-white/[0.03] hover:text-ink-1",
                      )}
                    >
                      {active && <motion.span layoutId="nav-active" className="absolute inset-y-1.5 start-0 w-[3px] rounded-full bg-accent" />}
                      <Icon className={cn("h-[17px] w-[17px]", active ? "text-accent" : "text-ink-3 group-hover:text-ink-2")} />
                      <span className="flex-1">{t(item.label)}</span>
                      {item.badge === "approvals" && pendingApprovals > 0 && (
                        <span className="rounded-full bg-warning/15 px-1.5 text-[11px] font-semibold tabular text-warning">{pendingApprovals}</span>
                      )}
                    </Link>
                    {item.href === "/ventures" && ventures.length > 0 && (
                      <ul className="ms-[22px] mt-1 space-y-0.5 border-s border-line ps-3">
                        {ventures.map((v) => {
                          const vActive = path.startsWith(`/ventures/${v.id}`);
                          return (
                            <li key={v.id}>
                              <Link href={`/ventures/${v.id}`} className={cn("flex items-center gap-2 rounded-lg px-2 py-1.5 text-[12.5px]", vActive ? "text-ink-1" : "text-ink-3 hover:text-ink-2")}>
                                <span className={cn("h-1.5 w-1.5 rounded-full", v.activeRuns > 0 ? "bg-accent" : "bg-ink-4")} />
                                <span className="truncate">{v.name}</span>
                                {v.pendingApprovals > 0 && <span className="ms-auto h-1.5 w-1.5 rounded-full bg-warning" />}
                              </Link>
                            </li>
                          );
                        })}
                        <li>
                          <Link href="/intake" className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-[12.5px] text-ink-4 hover:text-ink-2">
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

      <div className="space-y-3 border-t border-line p-4">
        <div className="flex items-center justify-between">
          <LiveBadge />
          {canSignOut && (
          <form action={logout}>
            <button type="submit" className="inline-flex items-center gap-1.5 text-[11.5px] text-ink-3 hover:text-ink-1">
              <LogOut className="h-3 w-3 rtl:-scale-x-100" aria-hidden />
              {t("auth:signOut")}
            </button>
          </form>
          )}
          {llmMode && (
            <span
              title={llmMode === "mock" ? t("mode.mockHint") : undefined}
              className={cn("inline-flex items-center gap-1.5 rounded-full px-2 py-1 text-[11px]", llmMode === "mock" ? "bg-warning/10 text-warning" : "bg-good/10 text-good-ink")}
            >
              <FlaskConical className="h-3 w-3" />
              {llmMode === "mock" ? t("mode.mock") : t("mode.live")}
            </span>
          )}
        </div>
      </div>
    </aside>
  );
}

function Topbar() {
  const { t } = useI18n();
  const { openPalette, openLaunch } = useShell();
  const [isMac, setIsMac] = useState(false);
  useEffect(() => setIsMac(/Mac|iPhone|iPad/.test(navigator.platform)), []);
  return (
    <header className="sticky top-0 z-30 border-b border-line bg-[color-mix(in_oklab,var(--bg)_72%,transparent)] backdrop-blur-xl">
      <div className="mx-auto flex h-16 w-full max-w-[1480px] items-center gap-3 px-4 sm:px-6 lg:px-10">
        <Link href="/" className="flex items-center gap-2.5 lg:hidden">
          <LogoMark size={28} />
          <span className="font-display text-[15px] font-semibold tracking-tight">Venture Studio</span>
        </Link>
        <button
          onClick={openPalette}
          className="ms-auto flex h-10 items-center gap-3 rounded-full border border-line bg-surface-inset/70 px-3 text-[13px] text-ink-3 transition-colors hover:border-line-strong hover:text-ink-2 lg:ms-0 lg:w-[420px]"
          aria-label={t("search.hint")}
        >
          <Search className="h-4 w-4" />
          <span className="hidden flex-1 text-start lg:inline">{t("search.placeholder")}</span>
          <span className="hidden items-center gap-1 lg:flex">
            <Kbd>{isMac ? "⌘" : "Ctrl"}</Kbd>
            <Kbd>K</Kbd>
          </span>
        </button>
        <div className="ms-auto hidden items-center gap-3 lg:flex">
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
        className="fixed bottom-[88px] end-4 z-40 grid h-14 w-14 place-items-center rounded-full text-accent-ink shadow-[0_12px_40px_-8px_var(--accent)] lg:hidden"
        style={{ background: "linear-gradient(135deg, var(--accent), var(--accent-2))" }}
        aria-label={t("action.newRun")}
      >
        <Rocket className="h-5 w-5 rtl:-scale-x-100" />
      </button>
      <nav className="fixed inset-x-3 bottom-3 z-40 rounded-[22px] border border-line-strong bg-[color-mix(in_oklab,var(--surface-1)_85%,transparent)] px-2 pb-[max(env(safe-area-inset-bottom),6px)] pt-1.5 shadow-2xl backdrop-blur-xl lg:hidden">
        <ul className="grid grid-cols-5">
          {tabs.map((tab) => {
            const active = isActive(path, tab.href);
            const Icon = tab.icon;
            return (
              <li key={tab.href}>
                <Link href={tab.href} className={cn("relative flex flex-col items-center gap-1 rounded-2xl py-1.5 text-[10.5px]", active ? "text-ink-1" : "text-ink-3")}>
                  <span className="relative">
                    <Icon className={cn("h-5 w-5", active && "text-accent")} />
                    {!!tab.badge && <span className="absolute -end-2 -top-1 grid h-4 min-w-4 place-items-center rounded-full bg-warning px-1 text-[9.5px] font-bold text-black">{tab.badge}</span>}
                  </span>
                  {t(tab.label)}
                </Link>
              </li>
            );
          })}
          <li>
            <button onClick={() => setMore(true)} className="flex w-full flex-col items-center gap-1 py-1.5 text-[10.5px] text-ink-3">
              <Menu className="h-5 w-5" />
              {t("nav.more")}
            </button>
          </li>
        </ul>
      </nav>
      <AnimatePresence>
        {more && (
          <div className="fixed inset-0 z-50 lg:hidden">
            <motion.div className="absolute inset-0 bg-black/60 backdrop-blur-sm" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={() => setMore(false)} />
            <motion.div
              className="panel absolute inset-x-0 bottom-0 rounded-b-none p-5 pb-[max(env(safe-area-inset-bottom),20px)]"
              initial={{ y: "100%" }}
              animate={{ y: 0 }}
              exit={{ y: "100%" }}
              transition={{ type: "spring", damping: 30, stiffness: 320 }}
            >
              <div className="mb-4 flex items-center justify-between">
                <LiveBadge />
                <button onClick={() => setMore(false)} className="rounded-full p-2 text-ink-3" aria-label={t("action.close")}>
                  <X className="h-5 w-5" />
                </button>
              </div>
              <div className="grid grid-cols-3 gap-2">
                {[
                  { href: "/intake", label: "nav.intake" as MessageKey, icon: MessagesSquare },
                  { href: "/runs", label: "nav.runs" as MessageKey, icon: Rocket },
                  { href: "/memory", label: "nav.memory" as MessageKey, icon: Brain },
                  { href: "/settings", label: "nav.settings" as MessageKey, icon: Settings },
                ].map((i) => (
                  <Link key={i.href} href={i.href} onClick={() => setMore(false)} className="flex flex-col items-center gap-2 rounded-2xl border border-line bg-surface-2 py-4 text-[12.5px] text-ink-2">
                    <i.icon className="h-5 w-5 text-accent" />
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
