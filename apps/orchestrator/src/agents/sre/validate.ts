import { findSecrets, unsafePath } from "../../actions/guards.js";
import type { AgentContext } from "../types.js";
import type { IncidentFix } from "./schema.js";

const MAX_FIX_FILES = 20;
const FORBIDDEN = /(^|\/)(\.github\/workflows\/|\.env(\.|$))|(^|\/)(pnpm-lock\.yaml|package-lock\.json|yarn\.lock)$/i;

/** Deterministic checks on an incident fix: grounded in the repository, minimal, safe to run and to propose. */
export function validateIncidentFix(o: IncidentFix, ctx: AgentContext): string[] {
  const issues: string[] = [];
  const inc = ctx.incident;
  if (!inc) return ["No <incident> was provided: a fix cannot be grounded without it."];
  if (o.incidentId !== inc.id) issues.push(`incidentId must be ${inc.id} (copied from <incident>).`);

  if (!/^fix\/[a-z0-9-]+$/.test(o.pullRequest.branch)) issues.push("pullRequest.branch must match ^fix/[a-z0-9-]+$.");
  if (o.pullRequest.title.length > 72) issues.push("pullRequest.title must be <= 72 characters.");
  if (o.verification.watchHours < 1 || o.verification.watchHours > 168) issues.push("verification.watchHours must be between 1 and 168.");

  if (o.fix.files.length === 0) issues.push("fix.files is empty: propose the change that removes the root cause.");
  if (o.fix.files.length > MAX_FIX_FILES) issues.push(`A heal fix must stay small (max ${MAX_FIX_FILES} files); move the rest to followUps.`);

  const all = [...o.fix.files.map((f) => f.path), o.reproduction.testPath];
  for (const p of all) {
    const why = unsafePath(p);
    if (why) issues.push(`Unsafe path "${p}": ${why}.`);
    if (FORBIDDEN.test(p)) issues.push(`A heal fix may not touch "${p}" (CI workflows, env files and lock files are off-limits).`);
  }
  if (o.fix.files.some((f) => f.path === o.reproduction.testPath)) issues.push("The reproduction test must be its own file, not part of fix.files.");
  for (const f of o.fix.files) {
    if (f.action !== "delete" && !f.content) issues.push(`${f.path}: ${f.action} needs the complete file content.`);
    if (f.content) issues.push(...findSecrets(f.content, f.path));
  }
  issues.push(...findSecrets(o.reproduction.content, o.reproduction.testPath));
  if (o.reproduction.command.purpose !== "test") issues.push("reproduction.command.purpose must be 'test'.");
  const base = o.reproduction.testPath.split("/").pop()?.replace(/\.(test|spec)?\.?[cm]?[jt]sx?$/, "") ?? "";
  if (base && !o.reproduction.command.command.includes(base)) issues.push(`reproduction.command must run only the reproduction test (it should reference ${o.reproduction.testPath}).`);

  // Grounding: with a live repository read, files must exist (modify/delete, evidence) or be new (create).
  const tree = ctx.codebase ? new Set(ctx.codebase.tree) : null;
  if (tree) {
    for (const f of o.fix.files) {
      if (f.action !== "create" && !tree.has(f.path)) issues.push(`${f.path} does not exist in the repository; it cannot be ${f.action === "delete" ? "deleted" : "modified"}.`);
      if (f.action === "create" && tree.has(f.path)) issues.push(`${f.path} already exists; use action 'modify'.`);
    }
    if (tree.has(o.reproduction.testPath)) issues.push(`${o.reproduction.testPath} already exists; the reproduction test must be a new file.`);
    const missing = o.rootCause.evidence.filter((e) => !tree.has(e.file)).map((e) => e.file);
    if (missing.length) issues.push(`rootCause.evidence cites files not in the repository: ${missing.slice(0, 4).join(", ")}.`);
  }
  if (o.rootCause.evidence.length === 0 && o.rootCause.confidence !== "low") issues.push("rootCause.evidence is empty: quote the code that proves the mechanism, or set confidence to low.");
  return issues;
}
