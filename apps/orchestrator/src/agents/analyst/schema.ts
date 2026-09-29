import { z } from "zod";

const id = (what: string) => z.string().describe(`Stable id for this ${what}, e.g. 'chg-1'. Referenced elsewhere in this analysis.`);
const changeRefs = z.array(z.string()).describe("Ids from `changes` that support this statement. At least one.");

export const CHANGE_KINDS = ["feature", "fix", "refactor", "data_model", "api", "ui", "infra", "dependency", "config", "docs", "tests"] as const;
export const APPROVAL_AREAS = ["prd", "design", "architecture", "pull_request", "release"] as const;

export const RevisionAnalysisSchema = z.object({
  range: z.object({
    branch: z.string(),
    fromSha: z.string().nullable().describe("Copy from <revision>. Null only when <revision> has none."),
    toSha: z.string().describe("Copy from <revision>."),
    commitCount: z.number().int().nonnegative().describe("Number of commits in <revision>."),
  }),
  executiveSummary: z.string().describe("3-5 sentences for the CEO: what changed in the product, why it matters, what must happen next."),
  changes: z
    .array(
      z.object({
        id: id("change"),
        title: z.string().describe("What changed, in product terms (not a file list)."),
        kind: z.enum(CHANGE_KINDS),
        userFacing: z.boolean().describe("True when a user or buyer can notice it."),
        description: z.string().describe("What the code now does differently, grounded in the diff."),
        evidence: z.object({
          commits: z.array(z.string()).describe("7-character commit shas from <revision>."),
          files: z.array(z.string()).describe("Exact paths from <revision>."),
        }),
      }),
    )
    .describe("Logical changes (group related files and commits). Every code change in the range belongs to exactly one."),
  capabilityUpdates: z.object({
    added: z.array(z.object({ capability: z.string().describe("One line in the style of the existing currentCapabilities."), changeIds: changeRefs })),
    updated: z.array(
      z.object({
        before: z.string().describe("An existing currentCapabilities entry, copied exactly."),
        after: z.string(),
        changeIds: changeRefs,
      }),
    ),
    removed: z.array(z.object({ capability: z.string().describe("An existing currentCapabilities entry, copied exactly."), reason: z.string(), changeIds: changeRefs })),
  }),
  gapUpdates: z.object({
    resolved: z.array(
      z.object({
        gap: z.string().describe("An existing knownGaps entry, copied exactly."),
        confidence: z.enum(["high", "medium"]).describe("Only claim a gap is resolved when the diff shows it."),
        changeIds: changeRefs,
      }),
    ),
    added: z.array(z.object({ gap: z.string(), severity: z.enum(["low", "medium", "high"]), changeIds: changeRefs })),
  }),
  approvalImpacts: z
    .array(
      z.object({
        area: z.enum(APPROVAL_AREAS),
        approvalTitle: z.string().nullable().describe("Exact title from <revision>.approvals, or null when no approved decision exists for this area."),
        impact: z.enum(["none", "update_needed", "invalidated"]),
        explanation: z.string(),
        changeIds: z.array(z.string()),
      }),
    )
    .describe("One entry per approved decision in <revision>.approvals, plus areas the change newly requires."),
  blueprintAlignment: z.object({
    status: z.enum(["aligned", "tension", "conflict", "no_blueprint"]),
    notes: z.string(),
  }),
  risks: z.array(
    z.object({
      risk: z.string(),
      severity: z.enum(["low", "medium", "high"]),
      changeIds: changeRefs,
      mitigation: z.string(),
    }),
  ),
  recommendedFollowUps: z.array(
    z.object({
      role: z.enum(["cpo", "cdo", "cto", "dev", "devops", "cmo"]),
      priority: z.enum(["now", "soon", "later"]),
      reason: z.string(),
    }),
  ),
  openQuestions: z.array(z.string()),
});

export type RevisionAnalysis = z.infer<typeof RevisionAnalysisSchema>;
