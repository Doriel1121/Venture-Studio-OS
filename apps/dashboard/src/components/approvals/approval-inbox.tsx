"use client";

import { AnimatePresence, motion } from "motion/react";
import { Inbox, Loader2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore, useTransition } from "react";
import { createPortal } from "react-dom";
import { decideApproval } from "@/app/actions";
import { useI18n } from "@/i18n/client";
import type { MessageKey } from "@/i18n/translator";
import type { AgentInfo, Approval, Task } from "@/lib/types";
import { Segmented, Tabs, useToast } from "../ui/interactive";
import { EmptyState, Kbd, cn } from "../ui/primitives";
import { ApprovalDetail, DetailMessage, DetailSkeleton, dialogOpen, isTyping } from "./approval-detail";
import { ApprovalList } from "./approval-list";
import { TYPE_META } from "./approval-meta";
import { InboxZero } from "./inbox-zero";

export type InboxItem = Approval;
export interface InboxGroup {
  key: string;
  label: string;
  items: InboxItem[];
}
type GroupBy = "venture" | "type";
const GROUP_KEY = "vsos-approvals-group";
const MOBILE_Q = "(max-width: 1023.98px)";

/** True below the lg breakpoint; false during SSR so the desktop split view renders first. */
function useMobile() {
  return useSyncExternalStore(
    (cb) => {
      const m = window.matchMedia(MOBILE_Q);
      m.addEventListener("change", cb);
      return () => m.removeEventListener("change", cb);
    },
    () => window.matchMedia(MOBILE_Q).matches,
    () => false,
  );
}

export function ApprovalInbox({
  status,
  items,
  pendingCount,
  decidedCount,
  selectedId: serverSelectedId,
  explicit,
  selected,
  task,
  agents,
}: {
  status: "pending" | "decided";
  items: InboxItem[];
  pendingCount: number;
  decidedCount: number;
  selectedId: string | null;
  explicit: boolean;
  selected: Approval | null;
  task: Task | null;
  agents: AgentInfo[];
}) {
  const { t, f } = useI18n();
  const router = useRouter();
  const toast = useToast();
  const decided = status === "decided";
  const [selId, setSelId] = useState<string | null>(serverSelectedId);
  const [open, setOpen] = useState(explicit); // mobile: detail shown full-screen
  const [removed, setRemoved] = useState<Set<string>>(() => new Set());
  const [groupBy, setGroupBy] = useState<GroupBy>("venture");
  const [deciding, startDecide] = useTransition();
  const [, startNav] = useTransition();
  const mobile = useMobile();

  useEffect(() => {
    try {
      const v = localStorage.getItem(GROUP_KEY);
      if (v === "venture" || v === "type") setGroupBy(v);
    } catch {}
  }, []);
  const changeGroup = (v: GroupBy) => {
    setGroupBy(v);
    try {
      localStorage.setItem(GROUP_KEY, v);
    } catch {}
  };

  // Follow server-driven selection (live refresh, back/forward).
  useEffect(() => setSelId(serverSelectedId), [serverSelectedId]);

  const visible = useMemo(() => items.filter((a) => !removed.has(a.id)), [items, removed]);
  const groups = useMemo<InboxGroup[]>(() => {
    const map = new Map<string, InboxGroup>();
    for (const a of visible) {
      const key = groupBy === "venture" ? a.productId : a.type;
      if (!map.has(key)) map.set(key, { key, label: groupBy === "venture" ? (a.productName ?? "—") : t(`approval.${a.type}` as MessageKey), items: [] });
      map.get(key)!.items.push(a);
    }
    const out = [...map.values()];
    if (groupBy === "type") out.sort((x, y) => (TYPE_META[x.key as Approval["type"]]?.order ?? 9) - (TYPE_META[y.key as Approval["type"]]?.order ?? 9));
    else out.sort((x, y) => x.label.localeCompare(y.label));
    return out;
  }, [visible, groupBy, t]);
  const flat = useMemo(() => groups.flatMap((g) => g.items), [groups]);
  const index = flat.findIndex((a) => a.id === selId);

  const hrefFor = useCallback((id: string | null) => {
    const q = new URLSearchParams();
    if (decided) q.set("status", "decided");
    if (id) q.set("id", id);
    const s = q.toString();
    return `/approvals${s ? `?${s}` : ""}`;
  }, [decided]);

  const select = useCallback(
    (id: string | null, openDetail = true) => {
      setSelId(id);
      setOpen(openDetail && !!id);
      startNav(() => router.replace(hrefFor(id), { scroll: false }));
    },
    [router, hrefFor],
  );

  const move = useCallback(
    (delta: number) => {
      if (flat.length === 0) return;
      const next = index < 0 ? 0 : Math.min(flat.length - 1, Math.max(0, index + delta));
      if (flat[next] && flat[next].id !== selId) select(flat[next].id, open);
    },
    [flat, index, selId, select, open],
  );

  // List navigation shortcuts. Decision shortcuts live in the detail pane.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isTyping(e) || e.metaKey || e.ctrlKey || e.altKey || dialogOpen()) return;
      if (e.key === "j" || e.key === "J" || e.key === "ArrowDown") {
        e.preventDefault();
        move(1);
      } else if (e.key === "k" || e.key === "K" || e.key === "ArrowUp") {
        e.preventDefault();
        move(-1);
      } else if (e.key === "Escape" && open) {
        setOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [move, open]);

  // Lock page scroll while the mobile full-screen detail is open.
  useEffect(() => {
    if (!open || !mobile) return;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = "";
    };
  }, [open, mobile]);

  const decide = (decision: "approved" | "rejected", note: string, amountUsd?: number) => {
    const current = selected;
    if (!current) return;
    const i = flat.findIndex((a) => a.id === current.id);
    const next = flat[i + 1] ?? flat[i - 1] ?? null;
    setRemoved((s) => new Set(s).add(current.id));
    select(next?.id ?? null, open && !!next);
    startDecide(async () => {
      const res = await decideApproval(current.id, { decision, note: note || null, ...(amountUsd !== undefined ? { amountUsd } : {}) });
      if (res.ok) {
        toast(
          decision === "approved"
            ? { title: t("approvals:toast.approved"), body: t("approvals:toast.approvedBody", { title: current.title }), tone: "good" }
            : {
                title: t("approvals:toast.rejected"),
                body: current.type === "budget" && current.taskId === null ? t("approvals:toast.budgetRejected") : t("approvals:toast.rejectedBody", { agent: t(`agent.${current.requestedBy}` as MessageKey) }),
                tone: "warning",
              },
        );
      } else {
        setRemoved((s) => {
          const n = new Set(s);
          n.delete(current.id);
          return n;
        });
        toast({ title: t("approvals:toast.failed"), body: res.error, tone: "critical" });
      }
    });
  };

  // Optimistic removals that the server list still contains (after a refresh they drop out on their own).
  const inFlight = items.length - visible.length;
  const liveCount = decided ? pendingCount : Math.max(0, pendingCount - inFlight);
  const oldest = !decided && visible.length > 0 ? visible.reduce((m, a) => (a.createdAt < m ? a.createdAt : m), visible[0]!.createdAt) : null;
  const budgetTotal = !decided ? visible.reduce((s, a) => s + (a.type === "budget" ? (a.amountUsd ?? 0) : 0), 0) : 0;
  const agentFor = (role: string) => agents.find((x) => x.role === role);

  let detail: React.ReactNode;
  if (!selId) detail = <DetailMessage title={t("approvals:select.title")} hint={t("approvals:select.hint")} onBack={() => setOpen(false)} />;
  else if (selected && selected.id === selId)
    detail = (
      <ApprovalDetail
        key={selected.id}
        approval={selected}
        task={task}
        agent={agentFor(selected.requestedBy)}
        onDecide={decide}
        busy={false}
        onBack={() => setOpen(false)}
        position={index >= 0 ? { index: index + 1, total: flat.length } : null}
        onPrev={index > 0 ? () => move(-1) : null}
        onNext={index >= 0 && index < flat.length - 1 ? () => move(1) : null}
      />
    );
  else if (serverSelectedId === selId && !selected) detail = <DetailMessage title={t("approvals:detail.notFound")} hint={t("approvals:detail.notFoundHint")} onBack={() => setOpen(false)} />;
  else detail = <DetailSkeleton />;

  const zero = !decided && visible.length === 0;

  return (
    <div className="space-y-5 lg:space-y-6">
      <motion.header initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.6, ease: [0.22, 1, 0.36, 1] }} className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div className="min-w-0">
          <div className="eyebrow mb-2">{t("approvals:eyebrow")}</div>
          <h1 className="flex items-center gap-3 font-display text-[28px] font-medium leading-tight tracking-tight text-ink-1 sm:text-[34px]">
            {t("approvals:title")}
            <AnimatePresence mode="popLayout">
              {liveCount > 0 && (
                <motion.span
                  key={liveCount}
                  initial={{ scale: 0.6, opacity: 0 }}
                  animate={{ scale: 1, opacity: 1 }}
                  exit={{ scale: 0.6, opacity: 0 }}
                  className="grid h-8 min-w-8 place-items-center rounded-full border border-warning/30 bg-warning/15 px-2 font-display text-[15px] font-semibold tabular text-warning"
                  aria-label={t("approvals:count", { count: liveCount })}
                >
                  {liveCount}
                </motion.span>
              )}
            </AnimatePresence>
            {deciding && <Loader2 className="h-4 w-4 animate-spin text-ink-3" aria-label={t("approvals:decision.deciding")} />}
          </h1>
          <p className="mt-2 max-w-2xl text-[14px] leading-relaxed text-ink-2">
            {liveCount > 0 && !decided ? (
              <>
                <span className="text-ink-1">{t("approvals:count", { count: liveCount })}</span>
                {oldest && <span className="text-ink-3"> · {t("approvals:oldest", { time: f.relative(oldest) })}</span>}
                {budgetTotal > 0 && <span className="text-ink-3"> · {t("approvals:requestedTotal", { amount: f.usd(budgetTotal) })}</span>}
              </>
            ) : (
              t("approvals:subtitle")
            )}
          </p>
        </div>
        <Tabs
          value={status}
          onChange={(v) => router.push(v === "decided" ? "/approvals?status=decided" : "/approvals")}
          items={[
            { value: "pending", label: t("approvals:tab.pending"), count: liveCount },
            { value: "decided", label: t("approvals:tab.decided"), count: decidedCount + (decided ? 0 : inFlight) },
          ]}
          className="lg:min-w-[260px]"
        />
      </motion.header>

      {zero ? (
        <InboxZero decidedCount={decidedCount + inFlight} />
      ) : decided && visible.length === 0 ? (
        <EmptyState className="py-16" icon={<Inbox className="h-5 w-5" />} title={t("approvals:decided.empty")} hint={t("approvals:decided.emptyHint")} />
      ) : (
        <div className="grid gap-5 lg:h-[calc(100dvh/var(--z)-17rem)] lg:min-h-[560px] lg:grid-cols-[minmax(320px,380px)_minmax(0,1fr)] xl:grid-cols-[400px_minmax(0,1fr)]">
          {/* List */}
          <section className="panel flex min-h-0 flex-col overflow-hidden">
            <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-3">
              <span className="text-[12px] text-ink-3">{t("approvals:group.label")}</span>
              <Segmented<GroupBy>
                value={groupBy}
                onChange={changeGroup}
                items={[
                  { value: "venture", label: t("approvals:group.venture") },
                  { value: "type", label: t("approvals:group.type") },
                ]}
              />
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto px-2.5 py-3">
              <ApprovalList groups={groups} selectedId={selId} onSelect={(id) => select(id)} decided={decided} groupBy={groupBy} />
            </div>
            <Shortcuts decided={decided} />
          </section>

          {/* Detail: split pane on desktop, full-screen sheet on mobile */}
          {mobile ? (
            open &&
            createPortal(
              <section className="fixed inset-0 z-[55] flex flex-col bg-surface-1 pt-[env(safe-area-inset-top)]" aria-live="polite">
                {detail}
              </section>,
              document.body,
            )
          ) : (
            <section className="relative hidden min-h-0 flex-col overflow-hidden rounded-[var(--radius-panel)] border border-line bg-surface-1 shadow-[var(--shadow-panel)] lg:flex" aria-live="polite">
              {detail}
            </section>
          )}
        </div>
      )}
    </div>
  );
}

function Shortcuts({ decided }: { decided: boolean }) {
  const { t } = useI18n();
  const items: Array<[React.ReactNode, string]> = [
    [<><Kbd>J</Kbd><Kbd>K</Kbd></>, t("approvals:shortcuts.move")],
    ...(!decided
      ? ([
          [<Kbd key="a">A</Kbd>, t("approvals:shortcuts.approve")],
          [<Kbd key="r">R</Kbd>, t("approvals:shortcuts.reject")],
        ] as Array<[React.ReactNode, string]>)
      : []),
    [<Kbd key="e">E</Kbd>, t("approvals:shortcuts.expand")],
    [<Kbd key="f">F</Kbd>, t("approvals:shortcuts.fullscreen")],
  ];
  return (
    <div className="hidden flex-wrap items-center gap-x-3.5 gap-y-1.5 border-t border-line bg-surface-inset/50 px-4 py-2.5 lg:flex" aria-label={t("approvals:shortcuts.title")}>
      {items.map(([keys, label], i) => (
        <span key={i} className="flex items-center gap-1 text-[11px] text-ink-3">
          <span className="flex gap-0.5">{keys}</span>
          {label}
        </span>
      ))}
    </div>
  );
}
