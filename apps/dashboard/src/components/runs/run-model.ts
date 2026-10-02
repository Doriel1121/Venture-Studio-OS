import { parseNode } from "@/lib/agents";
import type { AgentRole, Approval, ArtifactMeta, CriticVerdict, Run, RunDetail, Task } from "@/lib/types";

/** Visual state of one pipeline stage. "skipped" = never reached because the mission ended first. */
export type StageState = "queued" | "running" | "in_review" | "awaiting" | "completed" | "failed" | "rejected" | "cancelled" | "skipped";

export const ACTIVE_RUN = new Set(["queued", "running", "paused"]);
export const TERMINAL_RUN = new Set(["completed", "failed", "cancelled"]);

export const DEFAULT_COST_CAP = 25;

export type RunFilter = "all" | "active" | "awaiting" | "completed" | "failed";
export const RUN_FILTERS: RunFilter[] = ["all", "active", "awaiting", "completed", "failed"];

/** Stage track for a run when only the run row is known (list view). */
export function trackOf(run: Pick<Run, "status" | "currentNode" | "input">): Array<{ role: AgentRole; state: StageState }> {
  const pipeline = run.input?.pipeline ?? [];
  const { role, step } = parseNode(run.currentNode);
  const idx = role ? pipeline.indexOf(role) : -1;
  const terminal = TERMINAL_RUN.has(run.status);
  return pipeline.map((r, i) => {
    if (run.status === "completed") return { role: r, state: "completed" };
    if (idx < 0) {
      if (run.status === "running" && i === 0) return { role: r, state: "running" };
      return { role: r, state: terminal ? "skipped" : "queued" };
    }
    if (i < idx) return { role: r, state: "completed" };
    if (i > idx) return { role: r, state: terminal ? "skipped" : "queued" };
    if (run.status === "failed") return { role: r, state: "failed" };
    if (run.status === "cancelled") return { role: r, state: "cancelled" };
    if (run.status === "paused" || step === "await_approval") return { role: r, state: "awaiting" };
    if (step === "review") return { role: r, state: "in_review" };
    return { role: r, state: "running" };
  });
}

export function taskState(t: Task): StageState {
  switch (t.status) {
    case "awaiting_approval":
      return "awaiting";
    default:
      return t.status;
  }
}

/** Collapses several tasks (Dev work items) into one stage state, most urgent first. */
export function aggregateState(states: StageState[], fallback: StageState): StageState {
  if (states.length === 0) return fallback;
  for (const s of ["failed", "awaiting", "in_review", "running", "rejected", "cancelled", "queued"] as const) if (states.includes(s)) return s;
  return "completed";
}

export interface StageView {
  role: AgentRole;
  index: number;
  state: StageState;
  tasks: Task[];
  bestScore: number | null;
  /** Reviewed only by the automated checks (never reached the Critic). */
  unscored: boolean;
  attemptsUsed: number;
  attemptsMax: number;
  revisionRounds: number;
  durationMs: number | null;
  artifacts: ArtifactMeta[];
  approvals: Approval[];
}

/** Best Critic score. Drafts that failed the automated checks were never scored (their 0 is not a grade). */
export const bestScore = (reviews: CriticVerdict[]) => {
  const scored = reviews.filter((r) => r.source !== "validation" && !r.qa);
  return scored.length ? Math.max(...scored.map((r) => r.weightedScore)) : null;
};
/** Reviewed, but only by the automated checks: shown as "Not scored" with the reason. */
export const onlyChecked = (reviews: CriticVerdict[]) => reviews.length > 0 && bestScore(reviews) === null;
export const roundsOf = (reviews: CriticVerdict[]) => reviews.reduce((m, r) => Math.max(m, r.round ?? 0), 0);

export function taskDuration(t: Task, now: number): number | null {
  if (!t.startedAt) return null;
  const end = t.completedAt ? new Date(t.completedAt).getTime() : ["running", "in_review", "queued"].includes(t.status) ? now : null;
  return end === null ? null : Math.max(0, end - new Date(t.startedAt).getTime());
}

/** Builds one view per pipeline stage from the run's tasks. */
export function stagesOf(run: RunDetail, now: number): StageView[] {
  const fallback = trackOf(run);
  return (run.input?.pipeline ?? []).map((role, index) => {
    const tasks = run.tasks.filter((t) => t.agentRole === role).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    const reviews = tasks.flatMap((t) => t.reviews ?? []);
    const starts = tasks.map((t) => t.startedAt).filter(Boolean) as string[];
    const allDone = tasks.length > 0 && tasks.every((t) => t.completedAt);
    let durationMs: number | null = null;
    if (starts.length) {
      const start = Math.min(...starts.map((s) => new Date(s).getTime()));
      const end = allDone ? Math.max(...tasks.map((t) => new Date(t.completedAt!).getTime())) : TERMINAL_RUN.has(run.status) ? null : now;
      durationMs = end === null ? null : Math.max(0, end - start);
    }
    const taskIds = new Set(tasks.map((t) => t.id));
    return {
      role,
      index,
      state: aggregateState(tasks.map(taskState), fallback[index]?.state ?? "queued"),
      tasks,
      bestScore: bestScore(reviews),
      unscored: onlyChecked(reviews),
      attemptsUsed: tasks.reduce((s, t) => s + t.attempts, 0),
      attemptsMax: tasks.reduce((s, t) => s + t.maxAttempts, 0) || run.input?.options?.maxAttemptsPerStage || 0,
      revisionRounds: tasks.reduce((m, t) => Math.max(m, roundsOf(t.reviews ?? [])), 0),
      durationMs,
      artifacts: run.artifacts.filter((a) => a.taskId && taskIds.has(a.taskId)).sort((a, b) => b.version - a.version),
      approvals: run.approvals.filter((a) => a.taskId && taskIds.has(a.taskId)),
    };
  });
}

/** Status-pill vocabulary for a stage state (the pill carries icon + label). */
export function pillStatus(s: StageState): string {
  return s === "awaiting" ? "paused" : s;
}

export const STATE_COLOR: Record<StageState, string> = {
  queued: "var(--ink-4)",
  running: "var(--accent)",
  in_review: "var(--agent-critic)",
  awaiting: "var(--warning)",
  completed: "var(--good-ink)",
  failed: "var(--critical-ink)",
  rejected: "var(--critical-ink)",
  cancelled: "var(--ink-3)",
  skipped: "var(--ink-4)",
};

export function formatDuration(ms: number, locale: string): string {
  const s = Math.round(ms / 1000);
  const unit = (v: number, u: "second" | "minute" | "hour") => new Intl.NumberFormat(locale, { style: "unit", unit: u, unitDisplay: "narrow" }).format(v);
  if (ms < 1000) return new Intl.NumberFormat(locale, { style: "unit", unit: "millisecond", unitDisplay: "narrow" }).format(Math.max(0, Math.round(ms)));
  if (s < 60) return unit(s, "second");
  if (s < 3600) return `${unit(Math.floor(s / 60), "minute")} ${unit(s % 60, "second")}`;
  return `${unit(Math.floor(s / 3600), "hour")} ${unit(Math.floor((s % 3600) / 60), "minute")}`;
}
