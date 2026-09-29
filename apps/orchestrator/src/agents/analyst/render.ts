import type { ProductProfile } from "@vsos/shared";
import type { RevisionAnalysis } from "./schema.js";

const short = (sha: string | null) => (sha ? sha.slice(0, 7) : "—");
const refs = (ids: string[]) => (ids.length ? ` _(${ids.join(", ")})_` : "");

export function renderRevisionAnalysis(o: RevisionAnalysis): string {
  const lines: string[] = [
    `# Revision analysis: ${o.range.branch} ${short(o.range.fromSha)} → ${short(o.range.toSha)}`,
    `${o.range.commitCount} commit(s) · ${o.changes.length} logical change(s) · blueprint: **${o.blueprintAlignment.status.replace("_", " ")}**`,
    "",
    o.executiveSummary,
    "",
    "## What changed",
  ];
  for (const c of o.changes) {
    lines.push(
      `### ${c.id} · ${c.title}`,
      `*${c.kind.replace("_", " ")}${c.userFacing ? " · user-facing" : ""}* · commits ${c.evidence.commits.join(", ") || "—"}`,
      "",
      c.description,
      "",
      c.evidence.files.length ? `Files: ${c.evidence.files.slice(0, 12).map((f) => `\`${f}\``).join(", ")}${c.evidence.files.length > 12 ? ` … +${c.evidence.files.length - 12}` : ""}` : "",
      "",
    );
  }

  const cap = o.capabilityUpdates;
  const gap = o.gapUpdates;
  lines.push("## Product profile edits (applied when you approve)");
  if (!cap.added.length && !cap.updated.length && !cap.removed.length && !gap.resolved.length && !gap.added.length) {
    lines.push("No edits: the profile already describes the code.");
  } else {
    for (const a of cap.added) lines.push(`- ➕ **Capability:** ${a.capability}${refs(a.changeIds)}`);
    for (const u of cap.updated) lines.push(`- ✏️ **Capability:** ~~${u.before}~~ → ${u.after}${refs(u.changeIds)}`);
    for (const r of cap.removed) lines.push(`- ➖ **Capability:** ~~${r.capability}~~ (${r.reason})${refs(r.changeIds)}`);
    for (const g of gap.resolved) lines.push(`- ✅ **Gap resolved (${g.confidence}):** ~~${g.gap}~~${refs(g.changeIds)}`);
    for (const g of gap.added) lines.push(`- ⚠️ **New gap (${g.severity}):** ${g.gap}${refs(g.changeIds)}`);
  }

  lines.push("", "## Impact on approved decisions");
  if (!o.approvalImpacts.length) lines.push("No approved decisions on record.");
  for (const i of o.approvalImpacts) {
    lines.push(`- **${i.area.replace("_", " ")}** · ${i.approvalTitle ?? "(no approved decision yet)"} → **${i.impact.replace("_", " ")}**: ${i.explanation}${refs(i.changeIds)}`);
  }

  lines.push("", "## Blueprint", o.blueprintAlignment.notes, "", "## Risks");
  if (!o.risks.length) lines.push("None identified.");
  for (const r of o.risks) lines.push(`- **${r.severity}** · ${r.risk} Mitigation: ${r.mitigation}${refs(r.changeIds)}`);

  lines.push("", "## Recommended follow-ups");
  for (const f of o.recommendedFollowUps) lines.push(`- **${f.role.toUpperCase()}** (${f.priority}): ${f.reason}`);
  if (o.openQuestions.length) lines.push("", "## Open questions", ...o.openQuestions.map((q) => `- ${q}`));
  return lines.filter((l, i, all) => !(l === "" && all[i - 1] === "")).join("\n");
}

/**
 * The exact profile edit shown under "Product profile edits". Entries are matched verbatim, applied against the
 * profile at approval time, and de-duplicated, so re-applying the same analysis changes nothing.
 */
export function revisionProfilePatch(o: RevisionAnalysis, profile: ProductProfile): { patch: Partial<ProductProfile>; summary: string } | null {
  const cap = o.capabilityUpdates;
  const gap = o.gapUpdates;
  const removeCaps = new Set(cap.removed.map((r) => r.capability));
  const rename = new Map(cap.updated.map((u) => [u.before, u.after]));
  const capabilities = [...new Set([...profile.currentCapabilities.filter((c) => !removeCaps.has(c)).map((c) => rename.get(c) ?? c), ...cap.added.map((a) => a.capability)])];
  const resolved = new Set(gap.resolved.map((g) => g.gap));
  const knownGaps = [...new Set([...profile.knownGaps.filter((g) => !resolved.has(g)), ...gap.added.map((g) => g.gap)])];

  const same = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i]);
  if (same(capabilities, profile.currentCapabilities) && same(knownGaps, profile.knownGaps)) return null;
  const counts = [
    cap.added.length && `+${cap.added.length} capabilit${cap.added.length === 1 ? "y" : "ies"}`,
    cap.updated.length && `${cap.updated.length} updated`,
    cap.removed.length && `-${cap.removed.length} removed`,
    gap.resolved.length && `${gap.resolved.length} gap(s) resolved`,
    gap.added.length && `${gap.added.length} new gap(s)`,
  ].filter(Boolean);
  return { patch: { currentCapabilities: capabilities, knownGaps }, summary: `Profile updated from revision ${short(o.range.fromSha)}→${short(o.range.toSha)}: ${counts.join(", ")}.` };
}
