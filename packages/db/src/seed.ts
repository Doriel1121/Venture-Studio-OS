// Idempotent: safe to run repeatedly.
import { and, eq, gte, sql } from "drizzle-orm";
import type { AgentRole, MemoryKind } from "@vsos/shared";
import { budgetLedger, createDb, memories, OPTIFLOW_PROFILE, productMetrics, products } from "./index.js";

const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL is not set (see .env.example)");

const OPTIFLOW_MONTHLY_BUDGET_USD = 500; // placeholder — adjust from the dashboard later

type SeedMemory = { agentRole: AgentRole | null; kind: MemoryKind; content: string; tags: string[] };

// Studio memory: how the agents themselves should work, across every venture.
const STUDIO_MEMORIES: SeedMemory[] = [
  {
    agentRole: "cpo",
    kind: "strategy",
    content:
      "Every PRD must state measurable success metrics and an explicit out-of-scope list; PRDs without them are hard for CTO and Dev to scope.",
    tags: ["prd", "process"],
  },
  {
    agentRole: "dev",
    kind: "lesson",
    content:
      "Keep pull requests small and single-purpose. Run typecheck, lint and tests locally before opening a PR; never open a PR with a failing build.",
    tags: ["pull-request", "quality"],
  },
  {
    agentRole: "cto",
    kind: "strategy",
    content:
      "Prefer boring, well-supported technology and the smallest architecture that meets the PRD. Justify every new service or dependency.",
    tags: ["architecture"],
  },
  {
    agentRole: "researcher",
    kind: "lesson",
    content:
      "Validate pain points with at least three independent sources (e.g. Reddit threads, X posts, competitor reviews) and cite links; single anecdotes are not evidence.",
    tags: ["research", "validation"],
  },
  {
    agentRole: "cmo",
    kind: "strategy",
    content:
      "Start growth with organic channels and a small, time-boxed paid test; only scale spend on channels with a measured CAC below one third of LTV.",
    tags: ["growth", "budget"],
  },
  {
    agentRole: null,
    kind: "lesson",
    content:
      "When the critic rejects work, address every point of its feedback explicitly in the next attempt instead of rewriting from scratch.",
    tags: ["reflection"],
  },
];

// Product memory: facts and insights about OptiFlow AI itself.
const OPTIFLOW_MEMORIES: SeedMemory[] = [
  {
    agentRole: null,
    kind: "fact",
    content:
      "OptiFlow AI is an AI-driven experimentation and A/B testing platform. Differentiators: experiments run at the edge (low-latency variant assignment) and winning variants are shipped via automatically generated pull requests.",
    tags: ["positioning"],
  },
  {
    agentRole: "cpo",
    kind: "insight",
    content:
      "Target users are growth engineers and product teams who want experimentation without a heavy client-side SDK or flicker; performance impact is a key buying criterion.",
    tags: ["icp", "hypothesis"],
  },
];

const { db, pool } = createDb(url, { max: 1 });

try {
  await db.transaction(async (tx) => {
    const [optiflow] = await tx
      .insert(products)
      .values({
        slug: "optiflow-ai",
        name: "OptiFlow AI",
        tagline: "AI-driven experimentation at the edge",
        description:
          "An AI-driven experimentation and A/B testing platform with edge computing and automated PR generation.",
        status: "building",
        monthlyBudgetUsd: OPTIFLOW_MONTHLY_BUDGET_USD,
        repoUrl: "https://github.com/Doriel1121/optiflow",
        profile: OPTIFLOW_PROFILE,
      })
      // Refresh the profile only while it is empty or predates the codebase-derived fields,
      // so CEO edits are never overwritten.
      .onConflictDoUpdate({
        target: products.slug,
        set: {
          profile: sql`CASE WHEN ${products.profile} = '{}'::jsonb OR NOT (${products.profile} ? 'currentCapabilities') THEN excluded.profile ELSE ${products.profile} END`,
          repoUrl: sql`COALESCE(${products.repoUrl}, excluded.repo_url)`,
        },
      })
      .returning();
    if (!optiflow) throw new Error("Failed to upsert OptiFlow AI");

    // Budget allocation for the current month, once (same shape BudgetService writes).
    const monthStart = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 1));
    const allocation = await tx
      .select({ id: budgetLedger.id })
      .from(budgetLedger)
      .where(
        and(
          eq(budgetLedger.productId, optiflow.id),
          eq(budgetLedger.entryType, "allocation"),
          gte(budgetLedger.occurredAt, monthStart),
          sql`${budgetLedger.ref}->>'kind' = 'monthly'`,
        ),
      )
      .limit(1);
    if (allocation.length === 0) {
      await tx.insert(budgetLedger).values({
        productId: optiflow.id,
        entryType: "allocation",
        category: "other",
        amountUsd: OPTIFLOW_MONTHLY_BUDGET_USD,
        description: `Monthly allocation ${monthStart.toISOString().slice(0, 7)}`,
        ref: { kind: "monthly" },
        occurredAt: monthStart,
      });
    }

    // Baseline metrics snapshot, once.
    const metrics = await tx
      .select({ id: productMetrics.id })
      .from(productMetrics)
      .where(eq(productMetrics.productId, optiflow.id))
      .limit(1);
    if (metrics.length === 0) {
      await tx.insert(productMetrics).values({ productId: optiflow.id });
    }

    // Memories are deduplicated on content. The orchestrator backfills embeddings on startup.
    const existing = new Set(
      (await tx.select({ content: memories.content }).from(memories)).map((m) => m.content),
    );
    const rows = [
      ...STUDIO_MEMORIES.map((m) => ({ ...m, scope: "studio" as const, productId: null })),
      ...OPTIFLOW_MEMORIES.map((m) => ({ ...m, scope: "product" as const, productId: optiflow.id })),
    ].filter((m) => !existing.has(m.content));
    if (rows.length > 0) await tx.insert(memories).values(rows);

    console.log(`Seeded OptiFlow AI (${optiflow.id}); ${rows.length} new memories.`);
  });
} finally {
  await pool.end();
}
