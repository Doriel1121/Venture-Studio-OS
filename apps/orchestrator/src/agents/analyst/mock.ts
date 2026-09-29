import type { AgentContext } from "../types.js";
import type { RevisionAnalysis } from "./schema.js";

const AREA_BY_TYPE: Record<string, RevisionAnalysis["approvalImpacts"][number]["area"]> = {
  prd: "prd",
  design: "design",
  architecture: "architecture",
  pull_request: "pull_request",
  release: "release",
};

/** A schema-valid analysis built from the actual <revision> context (files grouped by top-level folder). */
export function analystMock(ctx: AgentContext): RevisionAnalysis {
  const rev = ctx.revision;
  const commits = rev?.commits ?? [];
  const groups = new Map<string, string[]>();
  for (const f of rev?.files ?? []) {
    const key = f.path.split("/").slice(0, 2).join("/");
    groups.set(key, [...(groups.get(key) ?? []), f.path]);
  }
  const shas = commits.map((c) => c.sha.slice(0, 7));
  const changes: RevisionAnalysis["changes"] = [...groups.entries()].slice(0, 8).map(([dir, files], i) => ({
    id: `chg-${i + 1}`,
    title: `Changes under ${dir}`,
    kind: /prisma|migration|schema/i.test(files.join(" ")) ? "data_model" : /\.(tsx|css)$/.test(files[0] ?? "") ? "ui" : /\.md$/.test(files[0] ?? "") ? "docs" : "feature",
    userFacing: /\.(tsx|css)$/.test(files.join(" ")),
    description: `${files.length} file(s) changed under ${dir}.`,
    evidence: { commits: shas.slice(0, 1), files: files.slice(0, 10) },
  }));
  const allIds = changes.map((c) => c.id);
  const firstId = allIds.slice(0, 1);
  const seen = new Set<string>();
  const approvals = (rev?.approvals ?? []).filter((a) => (seen.has(a.title) ? false : (seen.add(a.title), true)));

  return {
    range: { branch: rev?.branch ?? "main", fromSha: rev?.fromSha ?? null, toSha: rev?.toSha ?? "0".repeat(40), commitCount: commits.length },
    executiveSummary: `${commits.length} commit(s) changed ${rev?.files.length ?? 0} file(s) in ${ctx.product.name}. The analysis groups them into ${changes.length} change(s) and proposes the profile edits below. Approved decisions touching the changed areas need a review.`,
    changes,
    capabilityUpdates: {
      added: changes.length ? [{ capability: `Revision ${rev?.toSha.slice(0, 7) ?? ""}: ${changes[0]!.title.toLowerCase()} (mock analysis)`, changeIds: firstId }] : [],
      updated: [],
      removed: [],
    },
    gapUpdates: { resolved: [], added: [] },
    approvalImpacts: approvals.map((a) => ({
      area: AREA_BY_TYPE[a.type] ?? "architecture",
      approvalTitle: a.title,
      impact: a.stale ? "update_needed" : "none",
      explanation: a.stale ? "The repository moved past this decision; the changed areas overlap it." : "No overlap with the changed files.",
      changeIds: a.stale ? allIds.slice(0, 2) : [],
    })),
    blueprintAlignment: ctx.blueprint ? { status: "aligned", notes: "The range stays inside the approved blueprint." } : { status: "no_blueprint", notes: "No blueprint has been approved for this venture." },
    risks: changes.length ? [{ risk: "Changes landed without studio review or tests in the range.", severity: "medium", changeIds: firstId, mitigation: "Run the CTO and Dev review and add tests for the changed paths." }] : [],
    recommendedFollowUps: [{ role: "cto", priority: "now", reason: "Re-check the architecture against the changed code." }],
    openQuestions: [],
  };
}
