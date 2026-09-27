import { findSecrets, unsafePath } from "../../actions/guards.js";
import { commandViolation } from "../../integrations/sandbox.js";
import { duplicateIds, unknownRefs } from "../common.js";
import { readDevChanges, readUpstream } from "../contracts.js";
import type { AgentContext } from "../types.js";
import { codeChanges, knownEvidenceRefs, previewDeployments, releaseMode, runChangeSets, uiMustRequirements, vercelProjectFor } from "./context.js";
import { E2E_TEST_PATH, type ReleasePlan } from "./schema.js";

const APP_URL = /^http:\/\/(localhost|127\.0\.0\.1):\d{2,5}(\/[\w./-]*)?$/;
const ENV_NAME = /^[A-Z][A-Z0-9_]*$/;
const PLAYWRIGHT_IMPORT = /import\s*\{[^}]*\btest\b[^}]*\}\s*from\s*["']@playwright\/test["']/;
const FIXED_SLEEP = /\bwaitForTimeout\s*\(|\bsetTimeout\s*\(|\bsleep\s*\(/;
const ABSOLUTE_GOTO = /\.goto\(\s*["'`]https?:\/\//;
const CSS_ONLY_LOCATOR = /\.locator\(\s*["'`][.#][\w-]/;
const PLACEHOLDER = /TODO:?\s*implement|<your code here>|^\s*\/\/\s*\.\.\.\s*$/im;

export function validateReleasePlan(o: ReleasePlan, ctx: AgentContext): string[] {
  const issues: string[] = [];
  const expectedMode = releaseMode(ctx);
  const prd = readUpstream(ctx, "cpo");
  const design = readUpstream(ctx, "cdo");

  // ── Mode ──
  if (o.mode !== expectedMode) {
    issues.push(
      `mode is '${o.mode}' but the context calls for '${expectedMode}' (${expectedMode === "qa" ? "this run produced Dev change sets to verify" : "no Dev change sets from this run: this is a release of merged work"})`,
    );
  }

  // ── Unique ids ──
  for (const [label, list] of [
    ["E2E test", o.e2ePlan.tests],
    ["smoke check", o.smokeChecks],
    ["deploy step", o.deploySteps],
    ["risk", o.riskAssessment.risks],
    ["migration", o.riskAssessment.dataMigrations],
    ["go/no-go criterion", o.goNoGo.criteria],
    ["rollback trigger", o.rollbackPlan.triggers],
    ["monitoring signal", o.monitoring.signals],
    ["open question", o.openQuestions],
  ] as const) {
    const dup = duplicateIds(list);
    if (dup.length) issues.push(`duplicate ${label} ids: ${dup.join(", ")}`);
  }
  const dupEnv = duplicateIds(o.environments.map((e) => ({ id: e.name })));
  if (dupEnv.length) issues.push(`environments listed more than once: ${dupEnv.join(", ")}`);
  const dupFlags = duplicateIds(o.riskAssessment.featureFlags.map((f) => ({ id: f.key })));
  if (dupFlags.length) issues.push(`duplicate feature flag keys: ${dupFlags.join(", ")}`);

  // ── Change sets ──
  const allSets = readDevChanges(ctx);
  const knownWorkItems = new Set(allSets.map((c) => c.workItemId));
  const code = codeChanges(ctx);
  const prNumbers = new Set(ctx.runChanges.map((c) => c.refs.prNumber).filter((n): n is number => typeof n === "number"));
  const shas = new Set(ctx.runChanges.flatMap((c) => [c.refs.commitSha, c.refs.sha, c.refs.mergeSha]).filter((s): s is string => typeof s === "string"));
  for (const cs of o.changeSetsCovered) {
    const knownInLog = code.some((c) => c.workItemId === cs.workItemId);
    if (!knownWorkItems.has(cs.workItemId) && !knownInLog) issues.push(`changeSetsCovered '${cs.workItemId}' is not a Dev change set or PR in context`);
    if (cs.prNumber !== null && !prNumbers.has(cs.prNumber)) issues.push(`changeSetsCovered '${cs.workItemId}' cites PR #${cs.prNumber}, which is not in the change log`);
    if (cs.commitSha !== null && !shas.has(cs.commitSha)) issues.push(`changeSetsCovered '${cs.workItemId}' cites commit ${cs.commitSha}, which is not in the change log`);
    const set = allSets.find((c) => c.workItemId === cs.workItemId);
    if (set && cs.branch !== null && cs.branch !== set.pullRequest.branch && !code.some((c) => c.branch === cs.branch)) {
      issues.push(`changeSetsCovered '${cs.workItemId}' branch '${cs.branch}' does not match its change set ('${set.pullRequest.branch}')`);
    }
  }
  const dupSets = duplicateIds(o.changeSetsCovered.map((c) => ({ id: c.workItemId })));
  if (dupSets.length) issues.push(`change sets covered more than once: ${dupSets.join(", ")}`);
  if (expectedMode === "qa") {
    const missing = unknownRefs(runChangeSets(ctx).map((c) => c.workItemId), o.changeSetsCovered.map((c) => c.workItemId));
    if (missing.length) issues.push(`this run's change sets are not covered by the release plan: ${missing.join(", ")}`);
  }

  // ── E2E plan: sandbox constraints ──
  const plan = o.e2ePlan;
  if (!plan.record) issues.push("e2ePlan.record must be true (recordings are release evidence)");
  const startProblem = commandViolation(plan.startCommand);
  if (startProblem) issues.push(`e2ePlan.startCommand: ${startProblem}`);
  if (plan.installCommand !== null) {
    const p = commandViolation(plan.installCommand);
    if (p) issues.push(`e2ePlan.installCommand: ${p}`);
  }
  if (!APP_URL.test(plan.appUrl)) issues.push(`e2ePlan.appUrl '${plan.appUrl}' must be http://localhost:PORT (the app runs inside the sandbox)`);
  if (plan.workingDirectory !== "." && unsafePath(plan.workingDirectory)) issues.push(`e2ePlan.workingDirectory '${plan.workingDirectory}' is unsafe (${unsafePath(plan.workingDirectory)})`);

  // ── E2E tests ──
  const dupPaths = duplicateIds(plan.tests.map((t) => ({ id: t.path })));
  if (dupPaths.length) issues.push(`duplicate E2E test paths: ${dupPaths.join(", ")}`);
  for (const t of plan.tests) {
    if (t.id.length > 60) issues.push(`E2E test id '${t.id}' is longer than 60 characters`);
    if (!E2E_TEST_PATH.test(t.path)) issues.push(`E2E test '${t.id}' path '${t.path}' must match ${E2E_TEST_PATH.source}`);
    if (t.content.length < 20 || t.content.length > 60_000) issues.push(`E2E test '${t.id}' content must be 20-60,000 characters`);
    if (!PLAYWRIGHT_IMPORT.test(t.content)) issues.push(`E2E test '${t.id}' must import { test, expect } from "@playwright/test"`);
    if (!/\bexpect\s*\(/.test(t.content)) issues.push(`E2E test '${t.id}' contains no expect( assertion`);
    if (!/\btest\s*\(/.test(t.content)) issues.push(`E2E test '${t.id}' declares no test(...)`);
    if (FIXED_SLEEP.test(t.content)) issues.push(`E2E test '${t.id}' uses a fixed sleep; use web-first assertions instead`);
    if (ABSOLUTE_GOTO.test(t.content)) issues.push(`E2E test '${t.id}' navigates to an absolute URL; use relative paths (baseURL is set, the sandbox has no network)`);
    if (CSS_ONLY_LOCATOR.test(t.content)) issues.push(`E2E test '${t.id}' uses CSS class/id locators; prefer getByRole/getByLabel/getByText/getByTestId`);
    if (PLACEHOLDER.test(t.content)) issues.push(`E2E test '${t.id}' contains a placeholder`);
  }
  if (prd) {
    const reqIds = prd.requirements.map((r) => r.id);
    const bad = unknownRefs(plan.tests.flatMap((t) => t.coversRequirementIds), reqIds);
    if (bad.length) issues.push(`E2E tests reference unknown PRD requirements: ${bad.join(", ")}`);
  }
  const uiMust = uiMustRequirements(ctx);
  if (uiMust) {
    const covered = new Set(plan.tests.flatMap((t) => t.coversRequirementIds));
    const uncovered = uiMust.filter((r) => !covered.has(r));
    if (uncovered.length) issues.push(`"must" requirements with a UI are not covered by any E2E test: ${uncovered.join(", ")}`);
  }
  if (design) {
    const bad = unknownRefs(plan.tests.flatMap((t) => t.coversScreenIds), design.screens.map((s) => s.id));
    if (bad.length) issues.push(`E2E tests reference unknown design screens: ${bad.join(", ")}`);
  }
  const badWi = unknownRefs(plan.tests.flatMap((t) => t.coversWorkItemIds), [...knownWorkItems, ...code.flatMap((c) => (c.workItemId ? [c.workItemId] : []))]);
  if (badWi.length) issues.push(`E2E tests reference unknown work items: ${badWi.join(", ")}`);

  // ── Deploy steps ──
  const orders = o.deploySteps.map((s) => s.order).sort((a, b) => a - b);
  if (orders.some((ord, i) => ord !== i + 1)) issues.push("deploySteps orders must be 1..n without gaps or duplicates");
  if (o.mode === "production" && !o.deploySteps.some((s) => s.environment === "production" && s.owner === "ceo")) {
    issues.push("production mode needs a production deploy step owned by the CEO (promotion is irreversible)");
  }

  // ── Environments: secret names only ──
  for (const e of o.environments) {
    for (const s of e.secretsRequired) if (!ENV_NAME.test(s)) issues.push(`environment '${e.name}' secret '${s}' must be an UPPER_SNAKE_CASE name, never a value`);
  }

  // ── Go / no-go: no invented evidence ──
  const refs = knownEvidenceRefs(ctx);
  for (const c of o.goNoGo.criteria) {
    if (c.met === null) continue;
    if (!c.evidenceRef) issues.push(`go/no-go criterion '${c.id}' is marked ${c.met} without an evidenceRef; use null until it is evidenced`);
    else if (!refs.has(c.evidenceRef)) issues.push(`go/no-go criterion '${c.id}' cites evidenceRef '${c.evidenceRef}', which is not in context; use null until it is evidenced`);
  }
  const pending = o.goNoGo.criteria.filter((c) => c.met === null);
  const failedBlocking = o.goNoGo.criteria.filter((c) => c.blocking && c.met === false);
  if (failedBlocking.length && o.goNoGo.decision !== "no_go") {
    issues.push(`blocking go/no-go criteria are not met (${failedBlocking.map((c) => c.id).join(", ")}) but the decision is '${o.goNoGo.decision}'`);
  }
  if (o.goNoGo.decision === "go" && pending.length) {
    issues.push(`decision is 'go' while criteria are still unevidenced (${pending.map((c) => c.id).join(", ")}); use 'go_with_conditions' and list them as conditions`);
  }
  if (o.goNoGo.decision === "go_with_conditions" && o.goNoGo.conditions.length === 0) issues.push("go_with_conditions requires at least one condition");
  if (!o.goNoGo.criteria.some((c) => c.blocking)) issues.push("at least one go/no-go criterion must be blocking");

  // ── Promotion ──
  if (o.mode === "qa" && o.promotion !== null) issues.push("promotion must be null in qa mode (production promotion happens in a release run)");
  if (o.promotion) {
    const p = o.promotion;
    const expectedProject = vercelProjectFor(ctx);
    if (p.vercelProject !== expectedProject) issues.push(`promotion.vercelProject '${p.vercelProject}' must be the product's Vercel project '${expectedProject}'`);
    if (p.currentProductionDeploymentId !== null) issues.push("promotion.currentProductionDeploymentId must be null (looked up by the adapter, never guessed)");
    if (p.reason.trim().length < 10) issues.push("promotion.reason must be at least 10 characters");
    if (p.deploymentId !== null && !previewDeployments(ctx).some((d) => d.deploymentId === p.deploymentId)) {
      issues.push(`promotion.deploymentId '${p.deploymentId}' is not a preview deployment in the change log`);
    }
    if (p.deploymentId !== null && o.goNoGo.decision === "no_go") issues.push("promotion.deploymentId must be null when the decision is no_go");
  }

  // ── Rollback & monitoring sanity ──
  if (o.riskAssessment.dataMigrations.some((m) => !m.reversible) && !/forward[- ]fix|restore|backup|snapshot/i.test(o.rollbackPlan.dataConsiderations)) {
    issues.push("an irreversible migration is listed but rollbackPlan.dataConsiderations names no backup/restore or forward-fix path");
  }
  if (!o.monitoring.signals.some((s) => s.action === "rollback")) issues.push("monitoring needs at least one signal whose action is 'rollback'");

  // ── Secrets anywhere ──
  issues.push(...findSecrets(JSON.stringify(o), "the release plan"));

  return issues;
}
