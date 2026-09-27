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

export function upstreamFrom(role: AgentRole, type: UpstreamArtifact["type"], output: unknown): UpstreamArtifact {
  return { artifactId: `00000000-0000-0000-0000-00000000${role.padEnd(4, "0").slice(0, 4)}`, role, type, title: `${role} artifact`, version: 1, origin: "run", output };
}
