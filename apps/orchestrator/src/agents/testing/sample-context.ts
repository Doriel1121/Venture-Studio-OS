import { OPTIFLOW_PROFILE } from "@vsos/db";
import type { AgentRole } from "@vsos/shared";
import type { AgentContext, UpstreamArtifact } from "../types.js";

/** A realistic context for OptiFlow AI, used by agent self-checks and unit tests. */
export function sampleContext(overrides: Partial<AgentContext> = {}): AgentContext {
  return {
    product: {
      id: "00000000-0000-0000-0000-000000000001",
      slug: "optiflow-ai",
      name: "OptiFlow AI",
      tagline: "AI-driven experimentation at the edge",
      description: "An AI-driven experimentation and A/B testing platform with edge computing and automated PR generation.",
      status: "building",
      repoUrl: null,
      profile: OPTIFLOW_PROFILE,
      blueprint: null,
      latestMetrics: {
        capturedAt: "2026-09-01T00:00:00.000Z",
        mrrUsd: 0,
        activeUsers: 0,
        signups: 0,
        cacUsd: null,
        ltvUsd: null,
        churnRate: null,
        extra: {},
      },
      previousMetrics: null,
      budget: {
        periodStart: "2026-09-01T00:00:00.000Z",
        monthlyBudgetUsd: 500,
        allocatedUsd: 500,
        spentUsd: 12.5,
        remainingUsd: 487.5,
        spentByCategory: { llm: 12.5 },
      },
    },
    run: {
      id: "00000000-0000-0000-0000-0000000000aa",
      goal: "Validate the market and define, design and architect the OptiFlow AI MVP",
      options: { requireApprovals: true, maxAttemptsPerStage: 3, maxDevWorkItems: 3, instructions: null },
    },
    blueprint: null,
    upstream: {},
    workItem: null,
    memories: [],
    ceoFeedback: [],
    previousAttempt: null,
    codebase: null,
    devChanges: [],
    runChanges: [],
    research: {
      dossier: "Sample dossier: teams report flicker and performance cost with client-side testing tools.",
      sources: [
        { url: "https://example.com/source-1", title: "Source 1", quote: "Client-side testing caused visible flicker." },
        { url: "https://example.com/source-2", title: "Source 2", quote: "Implementing variants takes engineering time." },
        { url: "https://example.com/source-3", title: "Source 3", quote: "Edge rendering removes flicker." },
      ],
    },
    ...overrides,
  };
}

/** A small repository range for the Product Analyst self-check (shaped like OptiFlow's real history). */
export function sampleRevision(): NonNullable<AgentContext["revision"]> {
  return {
    branch: "main",
    fromSha: "fc6e333aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    toSha: "e4883f1bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
    commits: [
      { sha: "21cd7e0cccccccccccccccccccccccccccccccccc", message: "Import external decisions; extend Prisma schema for decision origins" },
      { sha: "e4883f1bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb", message: "Set default theme to light" },
    ],
    files: [
      { path: "prisma/schema.prisma", status: "modified", additions: 12, deletions: 1, patch: "+enum DecisionOrigin { STUDIO EXTERNAL }\n+  origin DecisionOrigin @default(STUDIO)" },
      { path: "src/app/api/decisions/import/route.ts", status: "added", additions: 64, deletions: 0, patch: "+export async function POST(req: Request) {\n+  // validate and upsert external decisions\n+}" },
      { path: "src/app/layout.tsx", status: "modified", additions: 2, deletions: 2, patch: '-<html className="dark">\n+<html className="light">' },
    ],
    truncated: false,
    approvals: [
      { type: "architecture", title: "Architecture: hybrid, 6 components, 7 work items", stale: true },
      { type: "prd", title: "OptiFlow AI — MVP Product Requirements (v1.0)", stale: false },
    ],
  };
}

/** A production incident for the Incident Responder self-check. */
export function sampleIncident(): NonNullable<AgentContext["incident"]> {
  return {
    id: "3f2b9c1e-6a7d-4e21-9b0c-5d8e7f6a1b2c",
    title: "TypeError: Cannot read properties of undefined (reading 'variants')",
    severity: "high",
    source: "sentry",
    status: "open",
    culprit: "src/app/api/experiments/[id]/route.ts in GET",
    evidence: "TypeError: Cannot read properties of undefined (reading 'variants')\n  at GET (src/app/api/experiments/[id]/route.ts:18:32)",
    occurrences: 42,
    firstSeenAt: "2026-09-26T08:00:00.000Z",
    lastSeenAt: "2026-09-27T20:00:00.000Z",
    externalUrl: null,
    previousAttempts: [],
  };
}

export function upstreamFrom(role: AgentRole, type: UpstreamArtifact["type"], output: unknown): UpstreamArtifact {
  return { artifactId: `00000000-0000-0000-0000-00000000${role.padEnd(4, "0").slice(0, 4)}`, role, type, title: `${role} artifact`, version: 1, origin: "run", output };
}
