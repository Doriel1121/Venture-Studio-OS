import { duplicateIds, unknownRefs } from "../common.js";
import { readUpstream } from "../contracts.js";
import type { AgentContext } from "../types.js";
import type { DevOutput } from "./schema.js";
import { earlierChangeSets } from "./stack.js";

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

/** `.env`, `.env.local`, `apps/web/.env.production`… but not `.env.example` / `.env.sample` / `.env.template`. */
const ENV_FILE = /(^|\/)\.env(\.(?!example$|sample$|template$)[^/]+)?$/;

/** Executables the sandbox allows directly; anything else that looks like a project binary runs through npx. */
const SANDBOX_BINARIES = new Set(["npm", "pnpm", "yarn", "npx", "node", "bun", "git"]);

/**
 * Mechanical fixes, never content decisions:
 * - a path written as `./src/x` or with backslashes becomes `src/x`;
 * - a test file also listed under files (common when the change set is written in parts) is kept once, under tests;
 *   a path listed twice in the same list keeps its last version;
 * - a project binary used as a command (`tsc --noEmit`, `next lint`, `prisma migrate deploy`) runs via `npx`, the
 *   form the sandbox's command allow-list accepts.
 */
export function normalizeDev(o: DevOutput, ctx?: AgentContext): DevOutput {
  const base = alignChangeSet(normalizeDevFiles(o));
  if (!ctx) return base;
  // Component ids on files are traceability, not code: ids that exist in neither the architecture nor the design
  // are dropped (a file left without any falls back to the work item's own components).
  const arch = readUpstream(ctx, "cto");
  const design = readUpstream(ctx, "cdo");
  if (!arch) return base;
  const archIds = new Set(arch.components.map((c) => c.id));
  const valid = new Set([...archIds, ...(design?.components.map((c) => c.id) ?? [])]);
  const fallback = (ctx.workItem?.components ?? []).filter((id) => archIds.has(id));
  // Traceability and configuration are architecture-level: design / invented ids there are dropped too.
  const archOnly = (ids: string[], keepWhenEmpty: boolean) => {
    const kept = ids.filter((id) => archIds.has(id));
    return kept.length || !keepWhenEmpty ? kept : fallback;
  };
  return {
    ...base,
    files: base.files.map((f) => {
      const ids = f.componentIds.filter((id) => valid.has(id));
      return { ...f, componentIds: ids.length ? ids : fallback.length ? fallback : f.componentIds };
    }),
    traceability: { ...base.traceability, componentIds: [...new Set([...archOnly(base.traceability.componentIds, true), ...fallback])] },
    configuration: base.configuration.map((e) => ({ ...e, componentIds: archOnly(e.componentIds, false) })),
  };
}

function normalizeDevFiles(o: DevOutput): DevOutput {
  const clean = (p: string) => p.replace(/\\/g, "/").replace(/^(\.\/)+/, "");
  const lastByPath = <T extends { path: string }>(items: T[]) => [...new Map(items.map((x) => [clean(x.path), { ...x, path: clean(x.path) }])).values()];
  const tests = lastByPath(o.tests);
  const testPaths = new Set(tests.map((t) => t.path));
  // Environment files hold machine-specific values and secrets: never committed (.env.example documents them).
  const files = lastByPath(o.files).filter((f) => !testPaths.has(f.path) && !ENV_FILE.test(f.path));
  const commands = o.commands.map((c) => {
    const bin = c.command.trim().split(/\s+/)[0] ?? "";
    return SANDBOX_BINARIES.has(bin) || !/^[a-z0-9@][a-z0-9@._/-]*$/i.test(bin) ? c : { ...c, command: `npx ${c.command.trim()}` };
  });
  return { ...o, files: files.length ? files : o.files, tests, commands };
}

/** Titles a test file actually contains: vitest/node `it()`/`test()` strings, and k6 `check()` labels. */
function testTitles(content: string): string[] {
  const found: string[] = [];
  for (const match of content.matchAll(/\b(?:it|test)\s*\(\s*(['"`])([^'"`\n]+)\1/g)) found.push(match[2]!);
  for (const match of content.matchAll(/(['"`])([^'"`\n]+)\1\s*:\s*(?:\([^)\n]*\)\s*=>|function\s*\()/g)) found.push(match[2]!);
  return [...new Set(found)];
}

/** vitest/jest/node (`expect`/`assert`), k6 (`check`), or a k6 threshold block. */
function hasAssertions(content: string): boolean {
  return /\b(expect|assert|check)\s*[.(]/.test(content) || /\bthresholds\s*:/.test(content);
}

/**
 * Cross-field links the model cannot keep when a revision returns one top-level field:
 * coverage citing a test case must appear on that case; a case name must be a title the file
 * already contains; every path in the change set belongs in a commit, and commit paths that are
 * not in the change set are dropped.
 */
function alignChangeSet(o: DevOutput): DevOutput {
  const cited = new Map<string, number[]>();
  for (const cov of o.acceptanceCriteriaCoverage) {
    for (const id of cov.testCaseIds) {
      const nums = cited.get(id) ?? [];
      if (!nums.includes(cov.criterionNumber)) nums.push(cov.criterionNumber);
      cited.set(id, nums);
    }
  }
  const tests = o.tests.map((t) => {
    const spare = testTitles(t.content).filter((name) => !t.cases.some((c) => c.name === name && t.content.includes(c.name)));
    return {
      ...t,
      cases: t.cases.map((c) => {
        const extra = (cited.get(c.id) ?? []).filter((n) => !c.criterionNumbers.includes(n));
        const name = t.content.includes(c.name) || spare.length === 0 ? c.name : spare.shift()!;
        return extra.length || name !== c.name ? { ...c, name, criterionNumbers: extra.length ? [...c.criterionNumbers, ...extra] : c.criterionNumbers } : c;
      }),
    };
  });
  const allPaths = [...o.files.map((f) => f.path), ...tests.map((t) => t.path)];
  const pathSet = new Set(allPaths);
  let commits = o.pullRequest.commits
    .map((c) => ({ ...c, filePaths: c.filePaths.filter((p) => pathSet.has(p)) }))
    .filter((c) => c.filePaths.length > 0);
  if (commits.length === 0 && o.pullRequest.commits.length > 0) {
    commits = [{ ...o.pullRequest.commits[0]!, filePaths: allPaths }];
  }
  const committed = new Set(commits.flatMap((c) => c.filePaths));
  const missing = allPaths.filter((p) => !committed.has(p));
  if (missing.length) {
    if (commits.length === 0) commits = [{ message: o.pullRequest.title, filePaths: missing }];
    else {
      const last = commits.length - 1;
      commits = commits.map((c, i) => (i === last ? { ...c, filePaths: [...c.filePaths, ...missing] } : c));
    }
  }
  return { ...o, tests, pullRequest: { ...o.pullRequest, commits } };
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
  // Files that already exist in the project (earlier work items, the repository): explanations may cite them.
  const projectPaths = new Set([...allPaths, ...earlierChangeSets(ctx, o.workItemId, { venture: true }).flatMap((c) => [...c.files.map((f) => f.path), ...c.tests.map((t) => t.path)]), ...(ctx.codebase?.tree ?? [])]);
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
    if (!hasAssertions(t.content)) issues.push(`test '${t.path}' contains no assertions`);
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
    const missingFiles = unknownRefs(cov.filePaths, projectPaths);
    if (missingFiles.length) issues.push(`criterion ${cov.criterionNumber} references files that are neither in the change set nor in the project: ${missingFiles.join(", ")}`);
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
  const planPaths = unknownRefs(o.implementationPlan.flatMap((s) => s.filePaths), projectPaths);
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
  const sqlCreates = o.files.filter((f) => f.action === "create" && f.language === "sql");
  for (const f of sqlCreates) {
    if (!o.migrations.some((m) => m.path === f.path || m.rollbackPath === f.path)) {
      issues.push(`SQL file '${f.path}' is not declared in migrations (as path or rollbackPath)`);
    }
  }

  // ── Configuration ──
  const dupEnv = duplicateIds(o.configuration.map((e) => ({ id: e.name })));
  if (dupEnv.length) issues.push(`duplicate env vars: ${dupEnv.join(", ")}`);
  // The project's code, not only this change set: a variable is often read by code an earlier work item wrote
  // (e.g. DATABASE_URL in the Prisma schema), or by the repository's existing files.
  const codeText = [
    ...o.files.map((f) => f.content ?? ""),
    ...o.tests.map((t) => t.content),
    ...earlierChangeSets(ctx, o.workItemId, { venture: true }).flatMap((c) => [...c.files.map((f) => f.content ?? ""), ...c.tests.map((t) => t.content)]),
    ...(ctx.codebase?.files ?? []).map((f) => (f as { content?: string }).content ?? ""),
  ].join("\n");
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
    projectPaths,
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
    // A UI file implements DESIGN components (the CDO's button, empty state…) as well as an architecture
    // component: both are valid on a file. Traceability and configuration stay architecture-level.
    const designIds = design ? design.components.map((c) => c.id) : [];
    const badOnFiles = unknownRefs(fileComponents, [...archIds, ...designIds]);
    const badArchLevel = unknownRefs([...o.traceability.componentIds, ...o.configuration.flatMap((e) => e.componentIds)], archIds);
    // Name where and which ids are valid: an error the model cannot act on makes it deliberate instead of fixing.
    const list = (ids: string[]) => (ids.length > 25 ? `${ids.slice(0, 25).join(", ")}, …` : ids.join(", ")) || "none";
    if (badOnFiles.length) issues.push(`files[].componentIds has unknown ids: ${badOnFiles.join(", ")}. Valid: architecture components (${list(archIds)}) or design components (${list(designIds)}).`);
    if (badArchLevel.length) issues.push(`traceability/configuration componentIds must be architecture components only (${list(archIds)}); not valid there: ${badArchLevel.join(", ")}.`);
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
