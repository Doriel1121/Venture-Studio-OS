import { duplicateIds, unknownRefs } from "../common.js";
import { readUpstream } from "../contracts.js";
import type { AgentContext } from "../types.js";
import type { DevOutput } from "./schema.js";

export const BRANCH_PATTERN = /^(feat|fix|chore|refactor)\/[a-z0-9-]+$/;
export const CONVENTIONAL_TITLE_PATTERN =
  /^(feat|fix|chore|refactor|perf|test|docs|build|ci|style|revert)(\([a-z0-9][a-z0-9/-]*\))?!?: \S.*$/;
const ENV_NAME_PATTERN = /^[A-Z][A-Z0-9_]*$/;
const REQUIRED_PR_SECTIONS = ["## Summary", "## Changes", "## Testing", "## Risks", "## Checklist"];

const PLACEHOLDERS: Array<[RegExp, string]> = [
  [/TODO:?\s*implement/i, "'TODO: implement'"],
  [/^\s*(\/\/|#|--)?\s*\.\.\.\s*$/m, "an elided '...' line"],
  [/<your code here>/i, "'<your code here>'"],
  [/lorem ipsum/i, "lorem ipsum"],
  [/\b(rest of (the )?(file|code)|existing code) (unchanged|here|omitted)\b/i, "elided existing code"],
];

const SECRETS: Array<[RegExp, string]> = [
  [/\bsk-(ant-)?[A-Za-z0-9_-]{20,}/, "an API key (sk-…)"],
  [/\bAKIA[0-9A-Z]{16}\b/, "an AWS access key id"],
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, "a private key"],
  [/\bghp_[A-Za-z0-9]{20,}/, "a GitHub personal access token"],
  [/\bgithub_pat_[A-Za-z0-9_]{20,}/, "a GitHub fine-grained token"],
  [/\bxox[baprs]-[A-Za-z0-9-]{10,}/, "a Slack token"],
  [/\b[a-z][a-z0-9+.-]*:\/\/[^\s:/@'"]+:[^\s@/'"]+@/i, "credentials embedded in a connection URL"],
];

function pathProblem(path: string): string | null {
  if (!path.trim()) return "is empty";
  if (path.includes("\\")) return "uses backslashes (use POSIX '/')";
  if (path.startsWith("/") || /^[A-Za-z]:/.test(path)) return "is absolute";
  if (path.startsWith("./")) return "starts with './'";
  const segments = path.split("/");
  if (segments.includes("..")) return "contains '..'";
  if (segments.some((s) => s === "" || s === ".")) return "has empty or '.' segments";
  return null;
}

function scanSecrets(where: string, text: string | null, issues: string[]): void {
  if (!text) return;
  for (const [re, label] of SECRETS) if (re.test(text)) issues.push(`${where} appears to contain ${label}; never include secrets`);
}

export function validateDev(o: DevOutput, ctx: AgentContext): string[] {
  const issues: string[] = [];
  const wi = ctx.workItem;
  const arch = readUpstream(ctx, "cto");
  const prd = readUpstream(ctx, "cpo");
  const design = readUpstream(ctx, "cdo");

  // ── Work item identity ──
  if (wi && o.workItemId !== wi.id) issues.push(`workItemId '${o.workItemId}' does not match the assigned work item '${wi.id}'`);
  if (arch && !arch.workItems.some((w) => w.id === o.workItemId)) {
    issues.push(`workItemId '${o.workItemId}' is not a work item of the architecture`);
  }

  // ── Paths ──
  const allPaths = [...o.files.map((f) => f.path), ...o.tests.map((t) => t.path)];
  for (const p of allPaths) {
    const problem = pathProblem(p);
    if (problem) issues.push(`path '${p}' ${problem}`);
  }
  const dupPaths = duplicateIds(allPaths.map((p) => ({ id: p })));
  if (dupPaths.length) issues.push(`duplicate file paths across files/tests: ${dupPaths.join(", ")}`);
  const pathSet = new Set(allPaths);
  const writtenPaths = new Set([...o.files.filter((f) => f.action !== "delete").map((f) => f.path), ...o.tests.map((t) => t.path)]);

  // ── File content completeness ──
  for (const f of o.files) {
    if (f.action === "delete") {
      if (f.content !== null && f.content.trim() !== "") issues.push(`file '${f.path}' is deleted but has content (use null)`);
      continue;
    }
    if (!f.content || !f.content.trim()) {
      issues.push(`file '${f.path}' (${f.action}) has no content; provide the complete file`);
      continue;
    }
    for (const [re, label] of PLACEHOLDERS) if (re.test(f.content)) issues.push(`file '${f.path}' contains placeholder ${label}`);
    scanSecrets(`file '${f.path}'`, f.content, issues);
  }

  // ── Tests ──
  if (o.tests.length === 0) issues.push("at least one test file is required");
  const allCases = o.tests.flatMap((t) => t.cases.map((c) => ({ ...c, testPath: t.path })));
  const dupTestIds = duplicateIds(o.tests);
  if (dupTestIds.length) issues.push(`duplicate test file ids: ${dupTestIds.join(", ")}`);
  const dupCaseIds = duplicateIds(allCases);
  if (dupCaseIds.length) issues.push(`duplicate test case ids: ${dupCaseIds.join(", ")}`);
  const criteriaCount = wi?.acceptanceCriteria.length ?? null;
  for (const t of o.tests) {
    if (!t.content.trim()) {
      issues.push(`test '${t.path}' has no content`);
      continue;
    }
    for (const [re, label] of PLACEHOLDERS) if (re.test(t.content)) issues.push(`test '${t.path}' contains placeholder ${label}`);
    scanSecrets(`test '${t.path}'`, t.content, issues);
    if (!/\b(expect|assert)\s*[.(]/.test(t.content)) issues.push(`test '${t.path}' contains no assertions`);
    for (const c of t.cases) {
      if (!t.content.includes(c.name)) issues.push(`test case '${c.id}' name "${c.name}" does not appear verbatim in '${t.path}'`);
      if (criteriaCount !== null) {
        const bad = c.criterionNumbers.filter((n) => n > criteriaCount);
        if (bad.length) issues.push(`test case '${c.id}' references criterion numbers ${bad.join(", ")} but the work item has ${criteriaCount}`);
      }
    }
  }

  // ── Acceptance-criteria coverage ──
  const caseById = new Map(allCases.map((c) => [c.id, c]));
  const dupCoverage = duplicateIds(o.acceptanceCriteriaCoverage.map((c) => ({ id: String(c.criterionNumber) })));
  if (dupCoverage.length) issues.push(`acceptance criteria covered more than once: ${dupCoverage.join(", ")}`);
  for (const cov of o.acceptanceCriteriaCoverage) {
    if (cov.testCaseIds.length === 0) issues.push(`criterion ${cov.criterionNumber} has no test case proving it`);
    for (const tcId of cov.testCaseIds) {
      const tc = caseById.get(tcId);
      if (!tc) issues.push(`criterion ${cov.criterionNumber} references unknown test case '${tcId}'`);
      else if (!tc.criterionNumbers.includes(cov.criterionNumber)) {
        issues.push(`test case '${tcId}' is cited for criterion ${cov.criterionNumber} but does not list it in criterionNumbers`);
      }
    }
    const missingFiles = unknownRefs(cov.filePaths, pathSet);
    if (missingFiles.length) issues.push(`criterion ${cov.criterionNumber} references files not in the change set: ${missingFiles.join(", ")}`);
    if (cov.filePaths.length === 0) issues.push(`criterion ${cov.criterionNumber} names no implementing files`);
  }
  if (wi) {
    const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();
    wi.acceptanceCriteria.forEach((text, i) => {
      const n = i + 1;
      const cov = o.acceptanceCriteriaCoverage.find((c) => c.criterionNumber === n);
      if (!cov) issues.push(`acceptance criterion ${n} ("${text.slice(0, 80)}") is not covered`);
      else if (norm(cov.criterion) !== norm(text)) issues.push(`coverage for criterion ${n} does not quote the criterion verbatim`);
    });
    const extra = o.acceptanceCriteriaCoverage.filter((c) => c.criterionNumber > wi.acceptanceCriteria.length);
    if (extra.length) issues.push(`coverage references non-existent criteria: ${extra.map((c) => c.criterionNumber).join(", ")}`);
  }

  // ── Implementation plan ──
  const orders = o.implementationPlan.map((s) => s.order).sort((a, b) => a - b);
  if (orders.some((ord, i) => ord !== i + 1)) issues.push("implementationPlan orders must be 1..n without gaps or duplicates");
  const dupSteps = duplicateIds(o.implementationPlan);
  if (dupSteps.length) issues.push(`duplicate plan step ids: ${dupSteps.join(", ")}`);
  const planPaths = unknownRefs(o.implementationPlan.flatMap((s) => s.filePaths), pathSet);
  if (planPaths.length) issues.push(`implementationPlan references files not in the change set: ${planPaths.join(", ")}`);

  // ── Commands ──
  if (!o.commands.some((c) => c.purpose === "test")) issues.push("commands must include at least one test command");
  const dupCmd = duplicateIds(o.commands);
  if (dupCmd.length) issues.push(`duplicate command ids: ${dupCmd.join(", ")}`);
  for (const c of o.commands) scanSecrets(`command '${c.id}'`, c.command, issues);

  // ── Migrations ──
  for (const m of o.migrations) {
    if (!writtenPaths.has(m.path)) issues.push(`migration '${m.id}' path '${m.path}' is not among created/modified files`);
    if (m.rollbackPath && !writtenPaths.has(m.rollbackPath)) issues.push(`migration '${m.id}' rollback '${m.rollbackPath}' is not among created/modified files`);
    if (m.reversible && !m.rollbackPath) issues.push(`migration '${m.id}' is marked reversible but has no rollbackPath`);
  }
  const sqlCreates = o.files.filter((f) => f.action === "create" && f.language === "sql" && !f.path.includes(".down."));
  for (const f of sqlCreates) {
    if (!o.migrations.some((m) => m.path === f.path)) issues.push(`SQL file '${f.path}' is not declared in migrations`);
  }

  // ── Configuration ──
  const dupEnv = duplicateIds(o.configuration.map((e) => ({ id: e.name })));
  if (dupEnv.length) issues.push(`duplicate env vars: ${dupEnv.join(", ")}`);
  const codeText = [...o.files.map((f) => f.content ?? ""), ...o.tests.map((t) => t.content)].join("\n");
  for (const e of o.configuration) {
    if (!ENV_NAME_PATTERN.test(e.name)) issues.push(`env var '${e.name}' must be UPPER_SNAKE_CASE`);
    if (e.secret && e.defaultValue !== null) issues.push(`secret env var '${e.name}' must not have a default value`);
    scanSecrets(`env var '${e.name}' default`, e.defaultValue, issues);
    scanSecrets(`env var '${e.name}' example`, e.example, issues);
    if (!codeText.includes(e.name)) issues.push(`env var '${e.name}' is declared but never read in the code`);
  }

  // ── Observability / security references ──
  const refPaths = unknownRefs(
    [...o.observability.flatMap((x) => x.filePaths), ...o.securityConsiderations.flatMap((x) => x.filePaths)],
    pathSet,
  );
  if (refPaths.length) issues.push(`observability/security entries reference files not in the change set: ${refPaths.join(", ")}`);
  for (const [label, list] of [
    ["security", o.securityConsiderations],
    ["performance", o.performanceConsiderations],
    ["observability", o.observability],
    ["risk", o.risks],
    ["follow-up", o.followUps],
    ["assumption", o.assumptions],
  ] as const) {
    const dup = duplicateIds(list);
    if (dup.length) issues.push(`duplicate ${label} ids: ${dup.join(", ")}`);
  }

  // ── Pull request ──
  const pr = o.pullRequest;
  if (!BRANCH_PATTERN.test(pr.branch)) issues.push(`branch '${pr.branch}' must match ${BRANCH_PATTERN.source}`);
  else if (!pr.branch.endsWith(`/${o.workItemId}`)) issues.push(`branch '${pr.branch}' must be '<type>/${o.workItemId}'`);
  if (!CONVENTIONAL_TITLE_PATTERN.test(pr.title)) issues.push(`PR title '${pr.title}' is not a Conventional Commits title`);
  if (pr.title.length > 72) issues.push(`PR title is ${pr.title.length} chars (max 72)`);
  for (const section of REQUIRED_PR_SECTIONS) if (!pr.body.includes(section)) issues.push(`PR body is missing the '${section}' section`);
  if (!/- \[[x ]\]/i.test(pr.body)) issues.push("PR checklist must use '- [x]' items");
  scanSecrets("PR body", pr.body, issues);
  for (const c of pr.commits) {
    if (!CONVENTIONAL_TITLE_PATTERN.test(c.message.split("\n")[0] ?? "")) issues.push(`commit message '${c.message}' is not Conventional Commits`);
  }
  const committed = new Set(pr.commits.flatMap((c) => c.filePaths));
  const uncommitted = allPaths.filter((p) => !committed.has(p));
  if (uncommitted.length) issues.push(`files not included in any commit: ${uncommitted.join(", ")}`);
  const unknownCommitted = unknownRefs([...committed], pathSet);
  if (unknownCommitted.length) issues.push(`commits reference files not in the change set: ${unknownCommitted.join(", ")}`);

  // ── Traceability against the work item and upstream artifacts ──
  const fileComponents = o.files.flatMap((f) => f.componentIds);
  if (wi) {
    const missingReq = unknownRefs(wi.requirementIds, o.traceability.requirementIds);
    if (missingReq.length) issues.push(`traceability.requirementIds is missing work item requirements: ${missingReq.join(", ")}`);
    const untouched = unknownRefs(wi.components, fileComponents);
    if (untouched.length) issues.push(`work item components not touched by any file: ${untouched.join(", ")}`);
    const missingDeps = unknownRefs(wi.dependsOn, o.traceability.dependsOnWorkItemIds);
    if (missingDeps.length) issues.push(`traceability.dependsOnWorkItemIds is missing: ${missingDeps.join(", ")}`);
  }
  if (arch) {
    const archIds = arch.components.map((c) => c.id);
    const bad = unknownRefs(
      [...fileComponents, ...o.traceability.componentIds, ...o.configuration.flatMap((e) => e.componentIds)],
      archIds,
    );
    if (bad.length) issues.push(`unknown architecture component ids: ${bad.join(", ")}`);
    const badDeps = unknownRefs(o.traceability.dependsOnWorkItemIds, arch.workItems.map((w) => w.id));
    if (badDeps.length) issues.push(`unknown work item ids in dependsOnWorkItemIds: ${badDeps.join(", ")}`);
  }
  if (prd) {
    const bad = unknownRefs(o.traceability.requirementIds, prd.requirements.map((r) => r.id));
    if (bad.length) issues.push(`unknown PRD requirement ids: ${bad.join(", ")}`);
  }
  if (design) {
    const bad = unknownRefs(o.traceability.designRefIds, [...design.screens.map((s) => s.id), ...design.components.map((c) => c.id)]);
    if (bad.length) issues.push(`unknown design ids: ${bad.join(", ")}`);
  }

  // ── Dependencies ──
  const dupDeps = duplicateIds(o.dependencies.map((d) => ({ id: d.name })));
  if (dupDeps.length) issues.push(`duplicate dependencies: ${dupDeps.join(", ")}`);

  return issues;
}
