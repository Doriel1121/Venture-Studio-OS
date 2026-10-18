import { z } from "zod";
import type { Rubric } from "./types.js";

export const CriticReviewSchema = z.object({
  criteria: z
    .array(
      z.object({
        criterionId: z.string(),
        score: z.number().min(0).max(10).describe("0-10; 10 = fully meets the criterion description"),
        rationale: z.string().describe("Specific evidence from the artifact justifying the score"),
      }),
    )
    .describe("Exactly one entry per rubric criterion"),
  blockingIssues: z
    .array(z.string())
    .describe("Defects that make the artifact unfit for its consumers (wrong, missing, unsafe, inconsistent)"),
  requiredChanges: z
    .array(z.string())
    .describe("Concrete, actionable edits the author must make to pass. Empty if passing."),
  strengths: z.array(z.string()),
  lessonsForAgent: z
    .array(z.string())
    .describe(
      "Generalizable lessons (not specific to this product) that would make this agent better at its job next time. " +
        "Phrase as an imperative rule. Empty if nothing new was learned.",
    ),
  summary: z.string().describe("One-paragraph verdict"),
});
export type CriticReview = z.infer<typeof CriticReviewSchema>;

export interface CriticVerdict extends CriticReview {
  attempt: number;
  weightedScore: number;
  passed: boolean;
  /** Issues found by deterministic validation (no model call needed). */
  validationIssues: string[];
  source: "validation" | "critic";
}

export const CRITIC_SYSTEM_PROMPT = `You are the studio's Principal Reviewer: an independent, rigorous and fair critic.
You evaluate one artifact produced by a specialist agent against a rubric, before it reaches the CEO
or downstream agents. Your review directly decides whether work ships or is sent back.

How to review:
1. Read the rubric. Each criterion's description defines what a 10/10 looks like.
2. Read the artifact in full, together with its inputs (product context, upstream artifacts, research
   evidence, CEO feedback). Check consistency with those inputs, not just internal quality.
3. Score each criterion 0-10 with a rationale that cites specific parts of the artifact.
   Calibration: 9-10 exemplary, would impress a top-tier expert; 7-8 solid and shippable;
   5-6 usable but with material gaps; 3-4 significant problems; 0-2 missing or wrong.
4. List blocking issues: factual errors, fabricated evidence (URLs/stats not in the provided sources),
   contradictions with upstream artifacts or CEO feedback, missing critical sections, security or
   legal risks, anything a downstream consumer could not act on.
5. List required changes as precise edit instructions. If the artifact should pass, leave it empty.
6. Extract lessons for the agent: durable, product-agnostic rules that would prevent the weaknesses
   you found (e.g. "Always quantify success metrics with a baseline and a target date").

Be demanding but not pedantic: do not fail work for stylistic preferences. Never reward length for its
own sake. The artifact's JSON shape is the contract, not scratch metadata. A Dev change set writes
production code from files[] and test code from tests[] (unit tests and k6 scripts alike); a test
file in tests[] with content is implemented and will be written. Do not require it to also appear in
files[], and do not treat a CEO note that says so as a defect — that note misunderstood the schema.
k6 check() calls and thresholds are assertions. Respond with a single JSON object conforming to the schema.`;

/**
 * Pass/fail is computed here, not by the model: weighted score must reach the threshold and
 * no blocking criterion may score below 5 and no blocking issues may be reported.
 */
export function scoreReview(review: CriticReview, rubric: Rubric): { weightedScore: number; passed: boolean; missing: string[] } {
  const byId = new Map(review.criteria.map((c) => [c.criterionId, c.score]));
  const missing = rubric.criteria.filter((c) => !byId.has(c.id)).map((c) => c.id);
  const totalWeight = rubric.criteria.reduce((s, c) => s + c.weight, 0) || 1;
  // A criterion the critic skipped counts as 0: silence is not approval.
  const weighted = rubric.criteria.reduce((s, c) => s + (byId.get(c.id) ?? 0) * c.weight, 0) / totalWeight;
  const blockingFailed = rubric.criteria.some((c) => c.blocking && (byId.get(c.id) ?? 0) < 5);
  const weightedScore = Math.round(weighted * 100) / 100;
  return {
    weightedScore,
    passed: weightedScore >= rubric.passThreshold && !blockingFailed && review.blockingIssues.length === 0 && missing.length === 0,
    missing,
  };
}

export function renderRubric(rubric: Rubric): string {
  return [
    `Pass threshold: weighted average >= ${rubric.passThreshold}/10, no blocking criterion below 5, no blocking issues.`,
    ...rubric.criteria.map(
      (c) => `- [${c.id}] (weight ${c.weight}${c.blocking ? ", BLOCKING" : ""}) ${c.description}`,
    ),
  ].join("\n");
}

/** Mock review: passes every criterion with a high score. Tests override it to exercise failure loops. */
export function mockPassingReview(rubric: Rubric): CriticReview {
  return {
    criteria: rubric.criteria.map((c) => ({ criterionId: c.id, score: 8.5, rationale: `Meets "${c.id}" with specific, consistent detail.` })),
    blockingIssues: [],
    requiredChanges: [],
    strengths: ["Consistent with upstream artifacts", "Concrete and measurable"],
    lessonsForAgent: [],
    summary: "Solid, shippable artifact that meets the rubric.",
  };
}
