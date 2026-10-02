"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useI18n } from "@/i18n/client";
import type { AgentEvent, AgentRole } from "@/lib/types";
import { buttonClass } from "../ui/primitives";
import { useToast } from "../ui/interactive";

type ConnState = "connecting" | "open" | "offline";

/** Ephemeral "what is the model doing right now" status of a run (never stored server-side). */
export interface LivePulse {
  runId: string;
  agentRole: AgentRole | null;
  phase: "waiting" | "writing" | "done";
  label: string;
  step: { kind: "draft" | "part" | "revision" | "review"; part?: number; parts?: number; fields?: string[]; issues?: number } | null;
  model: string;
  startedAt: string;
  answerChars: number;
  thinkingChars: number;
  /** When this pulse arrived (client clock). */
  receivedAt: number;
}

interface LiveValue {
  state: ConnState;
  events: AgentEvent[];
  pulses: Map<string, LivePulse>;
  /** Roles that emitted an activity event recently (drives "working" glows). */
  activeRoles: Set<AgentRole>;
}

const LiveContext = createContext<LiveValue>({ state: "connecting", events: [], pulses: new Map(), activeRoles: new Set() });
export const useLive = () => useContext(LiveContext);

/** Events that change what server components show: refresh the route when they arrive. */
const REFRESH_ON = new Set(["stage.started", "stage.completed", "review.passed", "review.failed", "approval.requested", "approval.approved", "approval.rejected", "run.completed", "run.failed", "run.cancelled", "run.queued", "budget.exceeded", "qa.failed", "actions.completed", "action.succeeded", "action.failed", "action.denied", "change.recorded", "kill_switch.engaged", "kill_switch.released"]);
const ACTIVE_WINDOW_MS = 20_000;

export function LiveProvider({ children, initialEvents = [] }: { children: ReactNode; initialEvents?: AgentEvent[] }) {
  const router = useRouter();
  const toast = useToast();
  const { t } = useI18n();
  const [state, setState] = useState<ConnState>("connecting");
  const [events, setEvents] = useState<AgentEvent[]>(initialEvents);
  const [pulses, setPulses] = useState<Map<string, LivePulse>>(() => new Map());
  const [now, setNow] = useState(() => Date.now());
  const refreshTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    let es: EventSource | null = null;
    let retry: ReturnType<typeof setTimeout> | null = null;
    let backoff = 1000;

    const connect = () => {
      es = new EventSource("/api/stream");
      es.onopen = () => {
        setState("open");
        backoff = 1000;
      };
      es.onerror = () => {
        setState("offline");
        es?.close();
        retry = setTimeout(connect, backoff);
        backoff = Math.min(backoff * 2, 30_000);
      };
      es.onmessage = handle;
      // Named events (event: <type>) don't reach onmessage; subscribe to the ones we render.
      for (const type of ["llm.call", "agent.acting", "stage.skipped", "run.pulse", ...REFRESH_ON]) es.addEventListener(type, handle as EventListener);
    };

    const handle = (msg: MessageEvent<string>) => {
      let e: AgentEvent;
      try {
        e = JSON.parse(msg.data) as AgentEvent;
      } catch {
        return;
      }
      // Live status pulses replace the run's previous pulse and never enter the activity feed.
      if (e.type === "run.pulse") {
        if (!e.runId) return;
        const runId = e.runId;
        const pulse: LivePulse = { ...(e.data as unknown as Omit<LivePulse, "runId" | "agentRole" | "receivedAt">), runId, agentRole: e.agentRole ?? null, receivedAt: Date.now() };
        setPulses((prev) => new Map(prev).set(runId, pulse));
        return;
      }
      setEvents((prev) => (prev.some((p) => p.id === e.id) ? prev : [e, ...prev].slice(0, 150)));
      if (REFRESH_ON.has(e.type)) {
        if (refreshTimer.current) clearTimeout(refreshTimer.current);
        refreshTimer.current = setTimeout(() => router.refresh(), 400);
      }
      if (e.type === "approval.requested") {
        toast({
          title: t("approvals:toastTitle"),
          body: e.message.replace(/^CEO approval requested: /, ""),
          tone: "warning",
          action: (
            <Link href={`/approvals?id=${String(e.data.approvalId ?? "")}`} className={buttonClass({ variant: "primary", size: "sm" })}>
              {t("approvals:review")}
            </Link>
          ),
        });
      }
      if (e.type === "run.failed") toast({ title: t("runs:toastFailed"), body: e.message, tone: "critical" });
      if (e.type === "run.completed") toast({ title: t("runs:toastCompleted"), body: e.message, tone: "good" });
    };

    connect();
    const tick = setInterval(() => setNow(Date.now()), 5000);
    return () => {
      es?.close();
      if (retry) clearTimeout(retry);
      clearInterval(tick);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const activeRoles = useMemo(() => {
    const s = new Set<AgentRole>();
    for (const e of events) {
      if (now - new Date(e.createdAt).getTime() > ACTIVE_WINDOW_MS) break;
      if (e.agentRole && (e.type === "agent.acting" || e.type === "llm.call" || e.type === "stage.started")) s.add(e.agentRole);
    }
    return s;
  }, [events, now]);

  return <LiveContext.Provider value={{ state, events, pulses, activeRoles }}>{children}</LiveContext.Provider>;
}
