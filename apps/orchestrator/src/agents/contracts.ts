import { z } from "zod";
import type { AgentRole } from "@vsos/shared";
import { DevWorkItemSchema } from "./common.js";
import type { AgentContext } from "./types.js";

/**
 * Consumer-driven contracts between agents.
 * A downstream agent never depends on an upstream agent's full schema — only on the minimal
 * "view" below. Each upstream schema must be a superset of its contract (enforced by
 * scripts/check-agents.ts). This keeps agents independently evolvable.
 */

const ref = <T extends z.ZodRawShape>(shape: T) => z.object(shape).passthrough();

export const ResearchContract = ref({
  personas: z.array(ref({ id: z.string(), name: z.string() })),
  painPoints: z.array(ref({ id: z.string(), title: z.string(), severity: z.number() })),
  competitors: z.array(ref({ id: z.string(), name: z.string() })),
});
export type ResearchView = z.infer<typeof ResearchContract>;

export const PrdContract = ref({
  requirements: z.array(ref({ id: z.string(), title: z.string(), priority: z.enum(["must", "should", "could", "wont"]) })),
  userStories: z.array(ref({ id: z.string(), personaId: z.string(), requirementIds: z.array(z.string()) })),
  successMetrics: z.array(ref({ id: z.string(), name: z.string() })),
});
export type PrdView = z.infer<typeof PrdContract>;

export const DesignContract = ref({
  screens: z.array(ref({ id: z.string(), name: z.string(), requirementIds: z.array(z.string()) })),
  components: z.array(ref({ id: z.string(), name: z.string() })),
});
export type DesignView = z.infer<typeof DesignContract>;

export const ArchitectureContract = ref({
  components: z.array(ref({ id: z.string(), name: z.string() })),
  workItems: z.array(DevWorkItemSchema),
});
export type ArchitectureView = z.infer<typeof ArchitectureContract>;

/** What DevOps / QA rely on from each Dev change set (one artifact per work item). */
export const DevChangeContract = ref({
  workItemId: z.string(),
  files: z.array(ref({ path: z.string(), action: z.enum(["create", "modify", "delete"]) })),
  tests: z.array(ref({ path: z.string(), type: z.string(), framework: z.string() })),
  commands: z.array(ref({ purpose: z.string(), command: z.string(), workingDirectory: z.string() })),
  pullRequest: ref({ branch: z.string(), baseBranch: z.string(), title: z.string() }),
});
export type DevChangeView = z.infer<typeof DevChangeContract>;

/** Reads every Dev change set available to the agent through the contract (non-conforming ones are skipped). */
export function readDevChanges(ctx: AgentContext): Array<DevChangeView & { artifactId: string }> {
  return ctx.devChanges.flatMap((a) => {
    const parsed = DevChangeContract.safeParse(a.output);
    return parsed.success ? [{ ...(parsed.data as DevChangeView), artifactId: a.artifactId }] : [];
  });
}

export const CONTRACTS = {
  researcher: ResearchContract,
  cpo: PrdContract,
  cdo: DesignContract,
  cto: ArchitectureContract,
  dev: DevChangeContract,
} as const satisfies Partial<Record<AgentRole, z.ZodType>>;

type ContractRole = keyof typeof CONTRACTS;

/** Reads an upstream artifact through its contract. Returns null when absent or not conforming. */
export function readUpstream<R extends ContractRole>(ctx: AgentContext, role: R): z.infer<(typeof CONTRACTS)[R]> | null {
  const artifact = ctx.upstream[role];
  if (!artifact) return null;
  const parsed = CONTRACTS[role].safeParse(artifact.output);
  return parsed.success ? (parsed.data as z.infer<(typeof CONTRACTS)[R]>) : null;
}

/**
 * IDs every mock fixture must use, so offline runs and tests produce a consistent chain:
 * research → PRD → design → architecture → dev. Real runs generate their own IDs.
 */
export const FIXTURE_IDS = {
  personas: ["growth-engineer", "head-of-growth"],
  painPoints: ["pp-client-side-flicker", "pp-variant-implementation-effort", "pp-slow-winner-rollout", "pp-untrustworthy-results"],
  competitors: ["optimizely", "vwo", "launchdarkly", "statsig", "growthbook"],
  requirements: [
    "req-edge-assignment",
    "req-experiment-builder",
    "req-ai-variant-generation",
    "req-stats-engine",
    "req-results-dashboard",
    "req-auto-pr",
  ],
  userStories: ["us-launch-experiment", "us-review-results", "us-ship-winner"],
  successMetrics: ["sm-experiments-per-customer", "sm-time-to-ship-winner", "sm-assignment-latency"],
  screens: ["scr-experiments-list", "scr-experiment-builder", "scr-results", "scr-pr-review"],
  designComponents: ["cmp-app-shell", "cmp-experiment-card", "cmp-variant-editor", "cmp-stats-panel", "cmp-pr-diff-viewer"],
  archComponents: ["svc-dashboard-web", "svc-control-api", "svc-edge-worker", "svc-stats-engine", "svc-pr-generator", "db-postgres"],
  /** In dependency order; the first has no dependencies. */
  workItems: ["wi-data-model", "wi-experiment-api", "wi-edge-assignment"],
} as const;
