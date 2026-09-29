import { duplicateIds, unknownRefs } from "../common.js";
import type { AgentContext } from "../types.js";
import type { RevisionAnalysis } from "./schema.js";

const norm = (s: string) => s.trim().toLowerCase();

/**
 * Anti-hallucination checks: every sha, path, profile entry and approval title the analysis cites must exist
 * in the context. These run before the critic, for free.
 */
export function validateRevisionAnalysis(o: RevisionAnalysis, ctx: AgentContext): string[] {
  const issues: string[] = [];
  const rev = ctx.revision;
  if (!rev) return ["No <revision> context was available: the analysis cannot be grounded. Stop and report this as an open question."];

  if (o.range.toSha !== rev.toSha) issues.push(`range.toSha must be ${rev.toSha} (copied from <revision>).`);
  if ((o.range.fromSha ?? null) !== (rev.fromSha ?? null)) issues.push(`range.fromSha must be ${rev.fromSha ?? "null"} (copied from <revision>).`);
  if (o.range.commitCount !== rev.commits.length) issues.push(`range.commitCount must be ${rev.commits.length}.`);

  const dup = duplicateIds(o.changes);
  if (dup.length) issues.push(`Duplicate change ids: ${dup.join(", ")}.`);
  if (o.changes.length === 0 && rev.files.length > 0) issues.push("The range changes files but `changes` is empty.");

  const shas = new Set(rev.commits.map((c) => c.sha.slice(0, 7)));
  const paths = new Set(rev.files.map((f) => f.path));
  for (const c of o.changes) {
    const badShas = c.evidence.commits.filter((s) => !shas.has(s.slice(0, 7)));
    if (badShas.length) issues.push(`Change ${c.id} cites commits not in <revision>: ${badShas.join(", ")}.`);
    const badPaths = c.evidence.files.filter((p) => !paths.has(p));
    if (badPaths.length) issues.push(`Change ${c.id} cites files not in <revision>: ${badPaths.slice(0, 5).join(", ")}${badPaths.length > 5 ? " …" : ""}.`);
    if (c.evidence.files.length === 0 && c.evidence.commits.length === 0) issues.push(`Change ${c.id} has no evidence.`);
  }

  const changeIds = o.changes.map((c) => c.id);
  const refs = [
    ...o.capabilityUpdates.added.flatMap((x) => x.changeIds),
    ...o.capabilityUpdates.updated.flatMap((x) => x.changeIds),
    ...o.capabilityUpdates.removed.flatMap((x) => x.changeIds),
    ...o.gapUpdates.resolved.flatMap((x) => x.changeIds),
    ...o.gapUpdates.added.flatMap((x) => x.changeIds),
    ...o.approvalImpacts.flatMap((x) => x.changeIds),
    ...o.risks.flatMap((x) => x.changeIds),
  ];
  const unknown = unknownRefs(refs, changeIds);
  if (unknown.length) issues.push(`Unknown change ids referenced: ${unknown.join(", ")}.`);
  const unsupported = [
    ...o.capabilityUpdates.added.filter((x) => x.changeIds.length === 0).map((x) => `capability "${x.capability}"`),
    ...o.gapUpdates.resolved.filter((x) => x.changeIds.length === 0).map((x) => `resolved gap "${x.gap}"`),
    ...o.gapUpdates.added.filter((x) => x.changeIds.length === 0).map((x) => `new gap "${x.gap}"`),
  ];
  if (unsupported.length) issues.push(`No supporting change ids for: ${unsupported.slice(0, 4).join("; ")}.`);

  // Profile edits are applied verbatim, so "before" strings must match the profile exactly.
  const capabilities = new Set(ctx.product.profile.currentCapabilities);
  const gaps = new Set(ctx.product.profile.knownGaps);
  for (const u of o.capabilityUpdates.updated) if (!capabilities.has(u.before)) issues.push(`capabilityUpdates.updated.before is not an existing capability (copy it exactly): "${u.before.slice(0, 80)}".`);
  for (const r of o.capabilityUpdates.removed) if (!capabilities.has(r.capability)) issues.push(`capabilityUpdates.removed is not an existing capability (copy it exactly): "${r.capability.slice(0, 80)}".`);
  for (const g of o.gapUpdates.resolved) if (!gaps.has(g.gap)) issues.push(`gapUpdates.resolved is not an existing known gap (copy it exactly): "${g.gap.slice(0, 80)}".`);
  const existing = new Set([...capabilities].map(norm));
  for (const a of o.capabilityUpdates.added) if (existing.has(norm(a.capability))) issues.push(`Capability already listed, use "updated" instead: "${a.capability.slice(0, 80)}".`);

  const titles = new Set(rev.approvals.map((a) => a.title));
  for (const i of o.approvalImpacts) {
    if (i.approvalTitle !== null && !titles.has(i.approvalTitle)) issues.push(`approvalImpacts cites an approval that does not exist: "${i.approvalTitle.slice(0, 80)}".`);
  }
  const judged = new Set(o.approvalImpacts.map((i) => i.approvalTitle).filter(Boolean));
  const missing = [...titles].filter((t) => !judged.has(t));
  if (missing.length) issues.push(`Judge every approved decision in <revision>.approvals; missing: ${missing.slice(0, 3).map((t) => `"${t.slice(0, 60)}"`).join(", ")}.`);

  if (!ctx.blueprint && o.blueprintAlignment.status !== "no_blueprint") issues.push("No blueprint exists: blueprintAlignment.status must be 'no_blueprint'.");
  if (ctx.blueprint && o.blueprintAlignment.status === "no_blueprint") issues.push("A blueprint exists: judge alignment against it.");
  return issues;
}
