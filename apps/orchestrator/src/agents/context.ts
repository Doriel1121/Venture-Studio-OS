import { desc, eq } from "drizzle-orm";
import { EMPTY_PRODUCT_PROFILE, ProductBlueprintSchema, ProductProfileSchema, type AgentRole } from "@vsos/shared";
import { productMetrics, products, type Database } from "@vsos/db";
import { NotFoundError } from "../errors.js";
import type { BudgetService } from "../services/budget.js";
import type { WorkflowStore } from "../services/workflow-store.js";
import { renderCodebase } from "../repo/github-snapshot.js";
import { renderEarlierWork } from "./dev/stack.js";
import type { AgentContext, AnyAgentDefinition, ProductSnapshot, UpstreamArtifact } from "./types.js";

const cents = (v: number | null) => (v === null ? null : v / 100);

export async function loadProductSnapshot(db: Database, budget: BudgetService, productId: string): Promise<ProductSnapshot> {
  const [product] = await db.select().from(products).where(eq(products.id, productId));
  if (!product) throw new NotFoundError("Product", productId);
  const metrics = await db
    .select()
    .from(productMetrics)
    .where(eq(productMetrics.productId, productId))
    .orderBy(desc(productMetrics.capturedAt))
    .limit(2);
  const toSnapshot = (m: (typeof metrics)[number] | undefined): ProductSnapshot["latestMetrics"] =>
    m
      ? {
          capturedAt: m.capturedAt.toISOString(),
          mrrUsd: m.mrrCents / 100,
          activeUsers: m.activeUsers,
          signups: m.signups,
          cacUsd: cents(m.cacCents),
          ltvUsd: cents(m.ltvCents),
          churnRate: m.churnRate,
          extra: m.extra,
        }
      : null;

  // Tolerate partially filled profiles: fill gaps with empty defaults instead of failing the run.
  const profile = ProductProfileSchema.safeParse({ ...EMPTY_PRODUCT_PROFILE, ...product.profile });
  const blueprint = ProductBlueprintSchema.safeParse(product.blueprint);
  return {
    id: product.id,
    slug: product.slug,
    name: product.name,
    tagline: product.tagline,
    description: product.description,
    status: product.status,
    repoUrl: product.repoUrl,
    profile: profile.success ? profile.data : EMPTY_PRODUCT_PROFILE,
    blueprint: blueprint.success ? blueprint.data : null,
    latestMetrics: toSnapshot(metrics[0]),
    previousMetrics: toSnapshot(metrics[1]),
    budget: await budget.status(productId),
  };
}

export async function loadUpstream(
  store: WorkflowStore,
  registry: Record<AgentRole, AnyAgentDefinition | undefined>,
  def: AnyAgentDefinition,
  productId: string,
  runId: string,
): Promise<AgentContext["upstream"]> {
  const typeToRole = new Map(def.dependsOn.map((r) => [registry[r]!.artifactType, r]));
  const rows = await store.latestArtifacts(productId, runId, [...typeToRole.keys()]);
  const upstream: AgentContext["upstream"] = {};
  for (const row of rows) {
    const role = typeToRole.get(row.type)!;
    // A revision analysis describes one repository range: only the run that analysed it may build on it.
    if (role === "analyst" && row.runId !== runId) continue;
    upstream[role] = {
      artifactId: row.id,
      role,
      type: row.type,
      title: row.title,
      version: row.version,
      origin: row.runId === runId ? "run" : "product",
      output: row.data,
    } satisfies UpstreamArtifact;
  }
  return upstream;
}

const json = (v: unknown) => JSON.stringify(v, null, 1);

function renderRevision(r: NonNullable<AgentContext["revision"]>): string {
  const head = json({ branch: r.branch, fromSha: r.fromSha, toSha: r.toSha, truncated: r.truncated, approvals: r.approvals });
  const commits = r.commits.map((c) => `${c.sha.slice(0, 7)} ${c.message.split("\n")[0]}`).join("\n");
  const files = r.files
    .map((f) => `<file path="${f.path}" status="${f.status}" additions="${f.additions}" deletions="${f.deletions}"${f.patch === null ? ' patch="omitted"' : ""}>${f.patch ? `\n${f.patch}\n` : ""}</file>`)
    .join("\n");
  return `${head}\n\nCommits (oldest first):\n${commits || "(none)"}\n\n${files}`;
}

/**
 * Renders the volatile per-task context. Section order is fixed so prompts are stable and diffable;
 * section names are referenced by every agent's instructions.
 */
export function renderContext(def: AnyAgentDefinition, ctx: AgentContext): string {
  const p = ctx.product;
  const sections: string[] = [];
  const add = (tag: string, body: string) => sections.push(`<${tag}>\n${body}\n</${tag}>`);

  add("run", json({ goal: ctx.run.goal, ceoInstructions: ctx.run.options.instructions }));
  if (ctx.blueprint) {
    add(
      "blueprint",
      `ABSOLUTE CONSTRAINTS. The CEO approved this Product Blueprint. Every field is immutable for this run.
Do not widen, replace, or contradict Core Problem, Solution, Target Audience, Business Model, or Technical Constraints.
Do not invent a new problem, audience, commercial model, or technical scope.
If research, metrics, or upstream work conflicts with a field, follow the blueprint and record the conflict.
Technical constraints are hard limits: meet them or stricter, never looser.
The critic must treat scope that escapes this blueprint as a blocking failure.

${json(ctx.blueprint)}`,
    );
  }
  add(
    "product",
    json({ id: p.id, name: p.name, slug: p.slug, tagline: p.tagline, description: p.description, status: p.status, repoUrl: p.repoUrl, profile: p.profile }),
  );
  add("metrics", json({ latest: p.latestMetrics, previous: p.previousMetrics }));
  add("budget", json(p.budget));

  if (Object.keys(ctx.upstream).length > 0) {
    add(
      "upstream_artifacts",
      Object.values(ctx.upstream)
        .map((u) => `<artifact role="${u.role}" type="${u.type}" id="${u.artifactId}" version="${u.version}" origin="${u.origin}">\n${json(u.output)}\n</artifact>`)
        .join("\n"),
    );
  } else if (def.dependsOn.length > 0) {
    add("upstream_artifacts", "None available yet. Work from the product profile and state your assumptions explicitly.");
  }

  if (ctx.revision) add("revision", renderRevision(ctx.revision));
  if (ctx.figma) {
    add(
      "figma_design_tokens",
      `Existing design tokens from the venture's Figma file "${ctx.figma.fileName}" (${ctx.figma.source}). Designers already use these: reuse their names and values where they fit, and explain every deviation.\n${json(ctx.figma.tokens.slice(0, 300))}`,
    );
  }
  if (ctx.workItem) add("work_item", json(ctx.workItem));
  if (def.role === "dev" && ctx.workItem) {
    const earlier = renderEarlierWork(ctx, ctx.workItem.id);
    if (earlier) add("earlier_work_items", earlier);
  }
  if (ctx.codebase) add("codebase", renderCodebase(ctx.codebase));

  if (ctx.research) {
    add(
      "research_evidence",
      `${ctx.research.dossier}\n\nSources (the ONLY URLs you may cite):\n${ctx.research.sources
        .map((s, i) => `[${i + 1}] ${s.url}${s.title ? ` — ${s.title}` : ""}\n    "${s.quote.slice(0, 500)}"`)
        .join("\n")}`,
    );
  }

  add(
    "memories",
    ctx.memories.length
      ? ctx.memories
          .map((m) => `- [${m.scope}${m.agentRole ? `/${m.agentRole}` : ""} · ${m.kind} · outcome ${m.outcomeScore.toFixed(2)}] ${m.content}`)
          .join("\n")
      : "No relevant memories yet.",
  );

  if (ctx.ceoFeedback.length) add("ceo_feedback", ctx.ceoFeedback.map((f, i) => `${i + 1}. ${f}`).join("\n"));

  if (ctx.previousAttempt) {
    const v = ctx.previousAttempt.verdict;
    add(
      "previous_attempt",
      json({
        reviewerVerdict: {
          weightedScore: v.weightedScore,
          validationIssues: v.validationIssues,
          blockingIssues: v.blockingIssues,
          requiredChanges: v.requiredChanges,
          lowScores: v.criteria.filter((c) => c.score < 7),
        },
        output: ctx.previousAttempt.output,
      }),
    );
  }

  add("task", def.taskBrief(ctx));
  return sections.join("\n\n");
}
