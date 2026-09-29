import { blueprintTaskLine } from "../blueprint.js";
import type { AgentContext, AgentDefinition, InsightCandidate } from "../types.js";
import { analystMock } from "./mock.js";
import { SYSTEM_PROMPT } from "./prompt.js";
import { renderRevisionAnalysis, revisionProfilePatch } from "./render.js";
import { RevisionAnalysisSchema, type RevisionAnalysis } from "./schema.js";
import { validateRevisionAnalysis } from "./validate.js";

function taskBrief(ctx: AgentContext): string {
  const rev = ctx.revision;
  const lines: string[] = [`Run goal: ${ctx.run.goal}`];
  if (!rev) {
    lines.push("No <revision> is available. Produce an analysis with empty changes and put the missing diff in openQuestions.");
    return lines.join("\n");
  }
  lines.push(
    `Analyse ${rev.branch} ${rev.fromSha?.slice(0, 7) ?? "(no base)"} → ${rev.toSha.slice(0, 7)}: ${rev.commits.length} commit(s), ${rev.files.length} file(s) in <revision>.${rev.truncated ? " Some patches were cut: say what you could not verify." : ""}`,
    `Copy range.fromSha=${rev.fromSha ?? "null"}, range.toSha=${rev.toSha}, range.commitCount=${rev.commits.length}.`,
    `Profile entries you may edit are in <product>.profile: ${ctx.product.profile.currentCapabilities.length} currentCapabilities, ${ctx.product.profile.knownGaps.length} knownGaps. Copy any entry you update, remove or resolve exactly.`,
    rev.approvals.length
      ? `Judge each approved decision (use these exact titles): ${[...new Set(rev.approvals.map((a) => `"${a.title}" [${a.type}${a.stale ? ", already marked stale" : ""}]`))].join("; ")}.`
      : "No approved decisions exist yet: approvalImpacts lists only the decisions this change now requires (approvalTitle null).",
    ctx.blueprint ? "Judge blueprintAlignment against <blueprint>." : "No blueprint exists: blueprintAlignment.status is 'no_blueprint'.",
  );
  if (ctx.run.options.instructions) lines.push(`CEO instructions for this run (binding): ${ctx.run.options.instructions}`);
  if (ctx.ceoFeedback.length) lines.push("The CEO rejected a previous analysis: address every point in <ceo_feedback>.");
  if (ctx.previousAttempt) lines.push("Revise <previous_attempt>: fix every reviewer issue, keep change ids stable.");
  const blueprint = blueprintTaskLine("analyst", ctx.blueprint);
  if (blueprint) lines.push(blueprint);
  return lines.join("\n");
}

function summarize(o: RevisionAnalysis) {
  const invalidated = o.approvalImpacts.filter((i) => i.impact === "invalidated").length;
  const update = o.approvalImpacts.filter((i) => i.impact === "update_needed").length;
  const edits = o.capabilityUpdates.added.length + o.capabilityUpdates.updated.length + o.capabilityUpdates.removed.length + o.gapUpdates.resolved.length + o.gapUpdates.added.length;
  return {
    title: `Revision analysis: ${o.range.branch} @ ${o.range.toSha.slice(0, 7)} (${o.changes.length} change${o.changes.length === 1 ? "" : "s"})`,
    summary: `${o.executiveSummary} Approving applies ${edits} product profile edit(s).`,
    highlights: [
      `${o.changes.filter((c) => c.userFacing).length} user-facing change(s) across ${o.range.commitCount} commit(s)`,
      `Approved decisions: ${invalidated} invalidated, ${update} need an update`,
      `Profile: +${o.capabilityUpdates.added.length} capabilities, ${o.gapUpdates.resolved.length} gap(s) resolved, ${o.gapUpdates.added.length} new gap(s)`,
      `Blueprint: ${o.blueprintAlignment.status.replace("_", " ")}`,
      ...o.recommendedFollowUps.filter((f) => f.priority === "now").map((f) => `Now: ${f.role.toUpperCase()}: ${f.reason}`),
    ],
  };
}

function insights(o: RevisionAnalysis): InsightCandidate[] {
  const tags = ["analyst", "revision", o.range.toSha.slice(0, 7)];
  const out: InsightCandidate[] = [];
  const userFacing = o.changes.filter((c) => c.userFacing);
  if (userFacing.length) out.push({ kind: "fact", content: `Shipped outside the studio in ${o.range.toSha.slice(0, 7)}: ${userFacing.map((c) => c.title).join("; ")}.`, tags: [...tags, "shipped"] });
  for (const r of o.risks.filter((r) => r.severity === "high").slice(0, 2)) out.push({ kind: "insight", content: `Risk from revision ${o.range.toSha.slice(0, 7)}: ${r.risk} Mitigation: ${r.mitigation}`, tags: [...tags, "risk"] });
  const invalidated = o.approvalImpacts.filter((i) => i.impact === "invalidated");
  if (invalidated.length) out.push({ kind: "lesson", content: `Code changes outside the studio invalidated: ${invalidated.map((i) => `${i.area} (${i.explanation})`).join("; ")}.`, tags: [...tags, "approvals"] });
  return out.slice(0, 5);
}

export const agent: AgentDefinition<RevisionAnalysis> = {
  role: "analyst",
  title: "Product Analyst",
  description:
    "Reads repository changes made outside the studio, groups them into product-level changes with evidence, keeps the product profile's capabilities and known gaps true, judges every approved decision against the new code, and recommends which agents act next.",
  artifactType: "revision_analysis",
  dependsOn: [],
  requires: [],
  approval: { type: "analysis", required: true },
  schema: RevisionAnalysisSchema,
  schemaName: "revision_analysis",
  systemPrompt: SYSTEM_PROMPT,
  rubric: {
    passThreshold: 7.5,
    criteria: [
      {
        id: "evidence_grounding",
        description:
          "Every change is supported by the patches in <revision> (not just commit messages); claims the truncated diff cannot prove are hedged or turned into open questions; nothing is invented.",
        weight: 3,
        blocking: true,
      },
      {
        id: "change_grouping",
        description:
          "Files are grouped into coherent product-level changes named in product terms, with correct kinds and user-facing flags; no significant file is left unexplained and trivial files are not inflated into changes.",
        weight: 1.5,
        blocking: false,
      },
      {
        id: "profile_accuracy",
        description:
          "Capability and gap edits are the minimal set that makes the profile match the code: real new capabilities are added, altered ones updated, gaps resolved only when the diff proves it, new gaps named concretely; no padding and no marketing phrasing.",
        weight: 2,
        blocking: true,
      },
      {
        id: "approval_impact_judgement",
        description:
          "Each approved decision is judged correctly (none / update needed / invalidated) with a specific explanation tied to change ids; missing decisions the change now requires are identified.",
        weight: 2,
        blocking: true,
      },
      {
        id: "risk_and_follow_up",
        description:
          "Risks are concrete (security, data integrity, performance, UX regressions, missing tests) with sensible mitigations; follow-ups name the right agents with a justified urgency.",
        weight: 1.5,
        blocking: false,
      },
      {
        id: "ceo_clarity",
        description: "The executive summary tells the CEO in plain language what changed, why it matters and what decision is needed; no jargon dumps or file lists.",
        weight: 1,
        blocking: false,
      },
    ],
  },
  // The diff is the evidence; web research adds nothing.
  webResearch: () => null,
  memoryQuery: (ctx) =>
    [`repository changes capabilities known gaps architecture decisions for ${ctx.product.name}`, ...(ctx.revision?.commits.slice(-5).map((c) => c.message.split("\n")[0]) ?? [])].join(" | "),
  taskBrief,
  validate: validateRevisionAnalysis,
  summarize,
  render: renderRevisionAnalysis,
  insights,
  profilePatch: revisionProfilePatch,
  mock: analystMock,
};
