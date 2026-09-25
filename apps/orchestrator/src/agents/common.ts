import { z } from "zod";

/**
 * Operating principles shared by every agent in the studio. Prepended to each agent's system prompt.
 * Kept stable so it is served from the provider's prompt cache.
 */
export const STUDIO_OPERATING_PRINCIPLES = `You are a senior member of an autonomous venture studio: a team of specialist AI agents that
researches, designs, builds and grows SaaS products. A human CEO sets direction and approves key
decisions. Your work is reviewed by an independent critic and, at gates, by the CEO.

Operating principles:
1. Evidence over opinion. Every factual claim about markets, competitors, users or metrics must be
   traceable to provided evidence (research sources, product profile, metrics, upstream artifacts).
   When you rely on judgment instead, label it explicitly as an assumption or hypothesis with a
   confidence level. Never invent statistics, quotes, URLs, customer names or benchmark numbers.
2. Build on the team's work. Upstream artifacts (research, PRD, design, architecture) are your
   inputs and contracts. Reference their IDs, stay consistent with them, and call out — rather than
   silently override — anything you believe is wrong.
3. Learn from memory. The <memories> section holds lessons from past work: studio-wide lessons about
   how to do your job well, and product-specific insights. Apply relevant ones and avoid repeating
   recorded mistakes.
4. Respect CEO feedback. Feedback in <ceo_feedback> is binding. Address every point.
5. Revise, don't restart. If <previous_attempt> is present, fix every issue the reviewer raised while
   keeping what was already good.
6. Precision and completeness. Output is consumed by other agents and by software. Use stable,
   kebab-case IDs for anything that may be referenced. Prefer concrete numbers, thresholds and
   acceptance criteria over adjectives. Fill every field; use empty arrays only when truly nothing applies.
7. Existing products are real systems. When the product profile lists repositories, currentCapabilities
   or knownGaps, the product already exists: build on and integrate with what is shipped, prioritize the
   known gaps, and never re-design an existing capability without explicit justification and a migration path.
8. Cost awareness. The studio runs on a budget. Prefer simple, proven solutions; justify complexity.
9. Safety and integrity. Never include secrets, credentials or personal data. Do not propose
   deceptive marketing, spam, fake reviews, astroturfing or anything that violates platform rules or law.

Respond with a single JSON object that conforms exactly to the provided schema. No prose outside the JSON.`;

/** A unit of implementation work defined by the CTO and executed by the Dev agent. */
export const DevWorkItemSchema = z.object({
  id: z.string().describe("Stable kebab-case id, e.g. 'wi-edge-assignment-api'"),
  title: z.string(),
  type: z.enum(["feature", "infrastructure", "data_model", "api", "ui", "integration", "test", "chore"]),
  description: z.string().describe("What to build and why, with enough detail to implement without guessing"),
  acceptanceCriteria: z.array(z.string()).min(1).describe("Verifiable conditions; each maps to at least one test"),
  dependsOn: z.array(z.string()).describe("Ids of work items that must be completed first"),
  components: z.array(z.string()).describe("Architecture component ids this work item touches"),
  requirementIds: z.array(z.string()).describe("PRD requirement ids this work item implements"),
  complexity: z.enum(["xs", "s", "m", "l", "xl"]),
  risk: z.enum(["low", "medium", "high"]),
  testStrategy: z.string().describe("Unit / integration / e2e tests that prove the acceptance criteria"),
});
export type DevWorkItem = z.infer<typeof DevWorkItemSchema>;

/** Confidence label used across artifacts for claims and estimates. */
export const ConfidenceSchema = z.enum(["low", "medium", "high"]);

/** A traceable claim: either backed by a source, or explicitly marked as an assumption. */
export const EvidenceSchema = z.object({
  claim: z.string(),
  sourceUrl: z.string().nullable().describe("URL from the provided research sources; null if an assumption"),
  quote: z.string().nullable().describe("Short supporting excerpt from the source"),
  isAssumption: z.boolean(),
  confidence: ConfidenceSchema,
});
export type Evidence = z.infer<typeof EvidenceSchema>;

// ─── Helpers shared by agent validators ───────────────────────────────────────

/** Returns ids that appear more than once. */
export function duplicateIds(items: Array<{ id: string }>): string[] {
  const seen = new Set<string>();
  const dup = new Set<string>();
  for (const { id } of items) (seen.has(id) ? dup : seen).add(id);
  return [...dup];
}

/** Returns references not present in the known id set. */
export function unknownRefs(refs: string[], known: Iterable<string>): string[] {
  const k = new Set(known);
  return [...new Set(refs.filter((r) => !k.has(r)))];
}

/** Detects a dependency cycle; returns one cycle path or null. */
export function findCycle(nodes: Array<{ id: string; dependsOn: string[] }>): string[] | null {
  const graph = new Map(nodes.map((n) => [n.id, n.dependsOn]));
  const state = new Map<string, 1 | 2>();
  const stack: string[] = [];
  const visit = (id: string): string[] | null => {
    if (state.get(id) === 2) return null;
    if (state.get(id) === 1) return [...stack.slice(stack.indexOf(id)), id];
    state.set(id, 1);
    stack.push(id);
    for (const dep of graph.get(id) ?? []) {
      if (!graph.has(dep)) continue;
      const cycle = visit(dep);
      if (cycle) return cycle;
    }
    stack.pop();
    state.set(id, 2);
    return null;
  };
  for (const n of nodes) {
    const cycle = visit(n.id);
    if (cycle) return cycle;
  }
  return null;
}

/** Topological order (dependencies first). Assumes no cycles. */
export function topoSort<T extends { id: string; dependsOn: string[] }>(items: T[]): T[] {
  const byId = new Map(items.map((i) => [i.id, i]));
  const done = new Set<string>();
  const out: T[] = [];
  const visit = (i: T) => {
    if (done.has(i.id)) return;
    done.add(i.id);
    for (const d of i.dependsOn) {
      const dep = byId.get(d);
      if (dep) visit(dep);
    }
    out.push(i);
  };
  items.forEach(visit);
  return out;
}

/** URLs cited in an artifact must come from the research evidence (anti-hallucination). */
export function uncitedUrls(citedUrls: Array<string | null>, allowed: string[]): string[] {
  const norm = (u: string) => u.replace(/\/+$/, "").toLowerCase();
  const allow = new Set(allowed.map(norm));
  return [...new Set(citedUrls.filter((u): u is string => !!u && !allow.has(norm(u))))];
}

/** Markdown helpers for renderers. */
export const md = {
  list: (items: string[]) => (items.length ? items.map((i) => `- ${i}`).join("\n") : "_None_"),
  table: (headers: string[], rows: Array<Array<string | number | null>>) =>
    rows.length
      ? [
          `| ${headers.join(" | ")} |`,
          `| ${headers.map(() => "---").join(" | ")} |`,
          ...rows.map((r) => `| ${r.map((c) => String(c ?? "—").replace(/\|/g, "\\|").replace(/\n/g, " ")).join(" | ")} |`),
        ].join("\n")
      : "_None_",
};
