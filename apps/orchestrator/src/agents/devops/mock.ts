import { FIXTURE_IDS, readDevChanges, readUpstream } from "../contracts.js";
import type { AgentContext } from "../types.js";
import { codeChanges, previewDeployments, releaseMode, runChangeSets, vercelProjectFor } from "./context.js";
import type { ReleasePlan } from "./schema.js";

const [REQ_EDGE, REQ_BUILDER, REQ_AI, REQ_STATS, REQ_DASH, REQ_PR] = FIXTURE_IDS.requirements;
const [SCR_LIST, SCR_BUILDER, SCR_RESULTS, SCR_PR] = FIXTURE_IDS.screens;

// ─── Playwright specs (complete, offline, role/label/text locators, web-first assertions) ─────────────────────

const SPEC_LIST = `import { test, expect } from "@playwright/test";

// Fixtures mode (E2E_FIXTURES=1) seeds project "acme" with: 1 significant winner, 1 SRM-flagged, 2 running, 1 draft.

test.describe("Experiments list", () => {
  test("groups experiments by what needs attention and shows the edge status", async ({ page }) => {
    await page.goto("/experiments");

    await expect(page.getByRole("heading", { level: 1, name: "Experiments" })).toBeVisible();
    const needsAttention = page.getByRole("region", { name: "Needs attention" });
    await expect(needsAttention.getByRole("article")).toHaveCount(2);
    await expect(needsAttention.getByText("Significant")).toBeVisible();
    await expect(page.getByRole("region", { name: "Running" }).getByRole("article")).toHaveCount(2);
    await expect(page.getByText("Served at the edge").first()).toBeVisible();
  });

  test("filters by status through the query string", async ({ page }) => {
    await page.goto("/experiments");

    await page.getByRole("combobox", { name: "Status" }).selectOption("running");
    await expect(page).toHaveURL(/status=running/);
    await expect(page.getByRole("article")).toHaveCount(2);

    await page.reload();
    await expect(page.getByRole("combobox", { name: "Status" })).toHaveValue("running");
    await expect(page.getByRole("article")).toHaveCount(2);
  });

  test("starts a new experiment from the page header", async ({ page }) => {
    await page.goto("/experiments");

    await page.getByRole("button", { name: "New experiment" }).click();
    await expect(page).toHaveURL(/\\/experiments\\/new$/);
    await expect(page.getByRole("heading", { name: "New experiment" })).toBeVisible();
  });

  test("shows the empty state for a project without experiments", async ({ page }) => {
    await page.goto("/experiments?project=empty-fixture");

    await expect(page.getByRole("heading", { name: "Run your first flicker-free experiment" })).toBeVisible();
    await expect(page.getByRole("button", { name: "New experiment" })).toBeEnabled();
  });
});
`;

const SPEC_BUILDER = `import { test, expect } from "@playwright/test";

test.describe("Experiment builder", () => {
  test("creates an experiment with AI-generated variants and launches it at the edge", async ({ page }) => {
    await page.goto("/experiments/new");

    // Setup
    await page.getByLabel("Name").fill("Pricing CTA copy");
    await page.getByLabel("Target URL pattern").fill("/pricing");
    await expect(page.getByText(/Matches [\\d,]+ pages/)).toBeVisible();
    await page.getByLabel("Hypothesis").fill("A benefit-led CTA increases checkout starts because it states the outcome.");
    await page.getByLabel("Primary metric").selectOption({ label: "Checkout started" });
    await expect(page.getByText(/visitors per variant · ~\\d+ days at current traffic/)).toBeVisible();
    await page.getByRole("button", { name: "Continue" }).click();

    // Variants: AI proposals are always labelled as such
    await page.getByRole("button", { name: "Generate with AI" }).click();
    const proposals = page.getByRole("article").filter({ hasText: "AI-generated proposal" });
    await expect(proposals.first()).toBeVisible({ timeout: 45_000 });
    expect(await proposals.count()).toBeLessThanOrEqual(3);
    await proposals.first().getByRole("button", { name: "Use this variant" }).click();
    await expect(page.getByRole("tab", { name: /Variant B/ })).toBeVisible();
    await page.getByRole("button", { name: "Continue" }).click();

    // Traffic: equal split by default
    await expect(page.getByLabel("Traffic allocation")).toHaveValue("100");
    await page.getByRole("button", { name: "Continue" }).click();

    // Review & launch
    await expect(page.getByText("Edge snippet detected")).toBeVisible();
    await page.getByRole("button", { name: "Launch experiment" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toContainText("Launch to 100% of visitors on /pricing?");
    await dialog.getByRole("button", { name: "Launch" }).click();

    await expect(page.getByRole("status")).toContainText("Experiment live at the edge");
    await expect(page).toHaveURL(/\\/experiments\\/[\\w-]+\\/results$/);
    await expect(page.getByText(/Collecting data/)).toBeVisible();
  });

  test("blocks continuing when variant weights do not sum to 100%", async ({ page }) => {
    await page.goto("/experiments/new?fixture=two-variants");

    await page.getByRole("button", { name: "Traffic & targeting" }).click();
    await page.getByLabel("Variant B weight").fill("60");
    await page.getByLabel("Control weight").fill("30");

    await expect(page.getByText("Weights must add up to 100%")).toBeVisible();
    await expect(page.getByRole("button", { name: "Continue" })).toBeDisabled();
  });

  test("blocks launch when the edge snippet is missing", async ({ page }) => {
    await page.goto("/experiments/new?fixture=no-edge-snippet");

    await page.getByRole("button", { name: "Review & launch" }).click();
    await expect(page.getByText(/Edge snippet not detected on .+\\. Install it to launch\\./)).toBeVisible();
    await expect(page.getByRole("button", { name: "Launch experiment" })).toBeDisabled();
    await expect(page.getByRole("link", { name: "Setup guide" })).toBeVisible();
  });
});
`;

const SPEC_RESULTS = `import { test, expect } from "@playwright/test";

test.describe("Experiment results", () => {
  test("states the winner with an always-valid confidence interval", async ({ page }) => {
    await page.goto("/experiments/exp-fixture-significant/results");

    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    const verdict = page.getByRole("status").filter({ hasText: "wins on" });
    await expect(verdict).toContainText("Variant B wins on Checkout started");
    await expect(page.getByText(/95% CI [+-]\\d+(\\.\\d+)?% to [+-]\\d+(\\.\\d+)?%/).first()).toBeVisible();
    await expect(page.getByText(/SRM/).first()).toBeVisible();
    await expect(page.getByRole("button", { name: "Ship winner" })).toBeEnabled();
  });

  test("refuses to show a verdict when the traffic split is mismatched", async ({ page }) => {
    await page.goto("/experiments/exp-fixture-srm/results");

    await expect(page.getByRole("alert")).toContainText("Results unreliable: traffic split is");
    await expect(page.getByText(/wins on/)).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Ship winner" })).toBeDisabled();
  });

  test("shows progress instead of a verdict while collecting data", async ({ page }) => {
    await page.goto("/experiments/exp-fixture-collecting/results");

    await expect(page.getByText(/[\\d,]+ of [\\d,]+ visitors so far/)).toBeVisible();
    await expect(page.getByText(/wins on/)).toHaveCount(0);
  });
});
`;

const SPEC_SHIP = `import { test, expect } from "@playwright/test";

test.describe("Ship the winner", () => {
  test("confirming Ship winner opens the generated pull request review", async ({ page }) => {
    await page.goto("/experiments/exp-fixture-significant/results");

    await page.getByRole("button", { name: "Ship winner" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toContainText("Variant B");
    await dialog.getByRole("button", { name: "Ship winner" }).click();

    await expect(page).toHaveURL(/\\/experiments\\/exp-fixture-significant\\/ship$/);
    await expect(page.getByRole("heading", { name: /pull request/i })).toBeVisible();
  });

  test("keeps merge disabled while CI is running and names the failing check", async ({ page }) => {
    await page.goto("/experiments/exp-fixture-pr-ci-running/ship");
    await expect(page.getByRole("button", { name: "Merge on GitHub" })).toBeDisabled();
    await expect(page.getByText(/Waiting for CI: \\d+ checks? running/)).toBeVisible();

    await page.goto("/experiments/exp-fixture-pr-ci-failed/ship");
    await expect(page.getByRole("alert")).toContainText("failed");
    await expect(page.getByRole("button", { name: "Merge on GitHub" })).toBeDisabled();
    await expect(page.getByRole("link", { name: /View failing check/ })).toBeVisible();
  });
});
`;

interface LooseMigration {
  id?: string;
  description?: string;
  reversible?: boolean;
  lockingRisk?: "none" | "low" | "medium" | "high";
  rollbackProcedure?: string;
}

/** Realistic OptiFlow release plan; mode, change sets, PRs and previews are read from the context, never invented. */
export function devopsMock(ctx: AgentContext): ReleasePlan {
  const mode = releaseMode(ctx);
  const prd = readUpstream(ctx, "cpo");
  const design = readUpstream(ctx, "cdo");
  const knownReqs = prd ? new Set(prd.requirements.map((r) => r.id)) : null;
  const knownScreens = design ? new Set(design.screens.map((s) => s.id)) : null;
  const reqs = (...ids: Array<string | undefined>) => ids.filter((i): i is string => !!i && (!knownReqs || knownReqs.has(i)));
  const scrs = (...ids: Array<string | undefined>) => ids.filter((i): i is string => !!i && (!knownScreens || knownScreens.has(i)));

  const sets = mode === "qa" ? runChangeSets(ctx) : readDevChanges(ctx);
  const prs = codeChanges(ctx);
  const workItemIds = sets.map((s) => s.workItemId);
  const uiWorkItems = sets.filter((s) => s.files.some((f) => /\.(tsx|jsx)$/.test(f.path))).map((s) => s.workItemId);

  const changeSetsCovered: ReleasePlan["changeSetsCovered"] = sets.map((s) => {
    const pr = prs.find((p) => p.workItemId === s.workItemId || p.branch === s.pullRequest.branch);
    return {
      workItemId: s.workItemId,
      title: s.pullRequest.title,
      prNumber: pr?.prNumber ?? null,
      branch: pr?.branch ?? s.pullRequest.branch,
      baseBranch: pr?.baseBranch ?? s.pullRequest.baseBranch,
      commitSha: pr?.commitSha ?? null,
      simulated: pr ? pr.simulated : true,
      userFacing: uiWorkItems.includes(s.workItemId),
      summary: `${s.files.length} file change(s) and ${s.tests.length} test file(s) on ${s.pullRequest.branch}; ${uiWorkItems.includes(s.workItemId) ? "changes the dashboard UI" : "no UI change — verified indirectly through the journeys that read its data"}.`,
    };
  });

  // Several change sets can ship the same migration (e.g. stacked work items): list each migration once.
  const seenMigrations = new Set<string>();
  const migrations: ReleasePlan["riskAssessment"]["dataMigrations"] = ctx.devChanges.flatMap((a) => {
    const out = a.output as { workItemId?: string; migrations?: LooseMigration[] } | null;
    if (mode === "qa" && a.origin !== "run") return [];
    return (out?.migrations ?? []).flatMap((m) =>
      m.id && !seenMigrations.has(m.id) && seenMigrations.add(m.id)
        ? [
            {
              id: m.id,
              workItemId: out?.workItemId ?? null,
              description: m.description ?? "Schema migration",
              reversible: m.reversible ?? false,
              lockingRisk: m.lockingRisk ?? "low",
              runOrder: "before_deploy" as const,
              rollbackProcedure: m.rollbackProcedure ?? "Restore from the pre-deploy snapshot.",
            },
          ]
        : [],
    );
  });
  const secretNames = [
    ...new Set([
      "DATABASE_URL",
      ...ctx.devChanges.flatMap((a) => ((a.output as { configuration?: Array<{ name: string; secret?: boolean }> } | null)?.configuration ?? []).filter((c) => c.secret).map((c) => c.name)),
    ]),
  ].filter((n) => /^[A-Z][A-Z0-9_]*$/.test(n));

  const tests: ReleasePlan["e2ePlan"]["tests"] = [
    { id: "e2e-experiments-list", path: "e2e/experiments-list.spec.ts", title: "The list groups experiments by attention, filters via the URL, starts the builder and shows the empty state", coversRequirementIds: reqs(REQ_DASH, REQ_EDGE), coversScreenIds: scrs(SCR_LIST), coversWorkItemIds: workItemIds, content: SPEC_LIST },
    { id: "e2e-experiment-builder", path: "e2e/experiment-builder.spec.ts", title: "An experiment is set up, gets AI-labelled variants and launches at the edge; invalid weights and a missing snippet block it", coversRequirementIds: reqs(REQ_BUILDER, REQ_AI, REQ_EDGE), coversScreenIds: scrs(SCR_BUILDER), coversWorkItemIds: workItemIds, content: SPEC_BUILDER },
    { id: "e2e-experiment-results", path: "e2e/experiment-results.spec.ts", title: "Results state a winner only with a valid CI, refuse a verdict on SRM and show progress while collecting", coversRequirementIds: reqs(REQ_STATS, REQ_DASH), coversScreenIds: scrs(SCR_RESULTS), coversWorkItemIds: workItemIds, content: SPEC_RESULTS },
    { id: "e2e-ship-winner", path: "e2e/ship-winner.spec.ts", title: "Shipping a winner opens the generated PR; merge stays disabled until CI passes", coversRequirementIds: reqs(REQ_PR, REQ_DASH), coversScreenIds: scrs(SCR_RESULTS, SCR_PR), coversWorkItemIds: workItemIds, content: SPEC_SHIP },
  ].map((t) => ({ ...t, coversRequirementIds: t.coversRequirementIds.length ? t.coversRequirementIds : reqs(REQ_DASH).length ? reqs(REQ_DASH) : [REQ_DASH!] }));

  const previews = previewDeployments(ctx);
  const candidate = previews.find((p) => !p.simulated) ?? previews[0] ?? null;
  const firstSet = changeSetsCovered[0];
  const evidencedSet = mode === "qa" ? sets[0] : undefined;

  const criteria: ReleasePlan["goNoGo"]["criteria"] = [
    { id: "gng-e2e-green", criterion: "Every E2E spec passes in a REAL (not simulated) sandbox run with recordings attached", blocking: true, met: null, evidence: "Pending: produced by sandbox.run_e2e after this plan is approved.", evidenceRef: null },
    { id: "gng-unit-checks", criterion: "Each change set's typecheck, lint and unit/integration tests passed in the sandbox", blocking: true, met: null, evidence: "Pending: the Dev stage's sandbox.run_checks result is not in this context.", evidenceRef: null },
    { id: "gng-migrations-reversible", criterion: "Every migration is reversible or has a tested restore path", blocking: true, met: null, evidence: migrations.length ? `Declared reversible by Dev (${migrations.map((m) => m.id).join(", ")}); rollback not yet exercised on staging.` : "No migrations declared in the change sets.", evidenceRef: null },
    { id: "gng-no-open-p0", criterion: "No open p0 defects or blocking open questions", blocking: false, met: null, evidence: "To be confirmed by the CEO at approval.", evidenceRef: null },
  ];
  if (evidencedSet) {
    criteria.push({ id: "gng-change-sets-included", criterion: "Every change set produced in this run is part of the verified release", blocking: false, met: true, evidence: `Change set artifact for ${evidencedSet.workItemId} is in context and listed in changeSetsCovered.`, evidenceRef: evidencedSet.artifactId });
  }
  if (mode === "production") {
    // An absence cannot be cited by id, so "no preview" stays unevidenced (null) and the decision is no_go explicitly.
    criteria.push({
      id: "gng-preview-exists",
      criterion: "A preview deployment of the release commit exists to promote",
      blocking: true,
      met: candidate ? true : null,
      evidence: candidate ? `Preview ${candidate.deploymentId} in the change log${candidate.simulated ? " (simulated — cannot be verified)" : ""}.` : "No preview deployment in the change log.",
      evidenceRef: candidate ? candidate.deploymentId : null,
    });
  }
  const decision: ReleasePlan["goNoGo"]["decision"] = mode === "production" && !candidate ? "no_go" : "go_with_conditions";

  const deploySteps: ReleasePlan["deploySteps"] =
    mode === "qa"
      ? [
          { id: "step-run-e2e", order: 1, title: "Run recorded E2E specs on the change sets", environment: "preview", owner: "automation", action: "sandbox.run_e2e with the union of this run's change sets on top of the base branch (network off, video on).", verification: "passed=true, simulated=false, one video per spec stored as an asset.", abortCriteria: "Any spec failed or timed out, install failed, or the run was simulated.", estimatedMinutes: 15 },
          { id: "step-deploy-previews", order: 2, title: "Deploy a preview per real PR", environment: "preview", owner: "automation", action: "vercel.deploy_preview for each PR head commit (exact sha, target=preview).", verification: "Deployment state READY; preview URL recorded in the change log.", abortCriteria: "Build ERROR or the preview returns 5xx on /experiments.", estimatedMinutes: 8 },
          { id: "step-report-prs", order: 3, title: "Post the QA report on each PR", environment: "preview", owner: "automation", action: "github.comment_pull_request with per-spec results, the simulated flag and the recording count.", verification: "Comment visible on every PR.", abortCriteria: "Never blocks; a missing comment is retried.", estimatedMinutes: 1 },
          { id: "step-ceo-review", order: 4, title: "CEO reviews recordings and previews, then merges", environment: "preview", owner: "ceo", action: "Watch the recordings, click through the preview, merge the PRs in dependency order.", verification: "PRs merged; base branch CI green.", abortCriteria: "Any recording shows a broken journey or the preview misbehaves.", estimatedMinutes: 30 },
          { id: "step-release-run", order: 5, title: "Start a release run", environment: "production", owner: "ceo", action: "Launch the 'release' workflow: E2E against the merged base branch, then a CEO-approved promotion.", verification: "Release plan approved; promotion approval requested with the exact deployment id.", abortCriteria: "Release E2E fails.", estimatedMinutes: 20 },
        ]
      : [
          { id: "step-snapshot", order: 1, title: "Snapshot the production database", environment: "production", owner: "automation", action: "Managed-Postgres point-in-time snapshot before any migration runs.", verification: "Snapshot id recorded in the release notes.", abortCriteria: "Snapshot fails or is older than 15 minutes.", estimatedMinutes: 5 },
          { id: "step-run-e2e", order: 2, title: "Run the recorded release specs on the base branch", environment: "staging", owner: "automation", action: "sandbox.run_e2e against the merged base branch, no files applied.", verification: "passed=true and simulated=false.", abortCriteria: "Any failure or a simulated run.", estimatedMinutes: 15 },
          { id: "step-migrate", order: 3, title: "Run forward migrations", environment: "production", owner: "automation", action: "pnpm --filter @optiflow/db db:migrate as a pre-deploy job (advisory lock).", verification: "db.migrate log lists the expected versions exactly once.", abortCriteria: "db.migrate_failed event or lock wait > 30 s.", estimatedMinutes: 3 },
          { id: "step-promote", order: 4, title: "Promote the verified preview", environment: "production", owner: "ceo", action: "vercel.promote_to_production of the preview deployment (CEO approves the exact ids).", verification: "Production domain serves the new deployment id; smoke checks pass.", abortCriteria: "Guard blocks (checks false) or any blocking smoke check fails.", estimatedMinutes: 2 },
          { id: "step-watch", order: 5, title: "Watch the release", environment: "production", owner: "devops_agent", action: "Monitor the signals below for the watch window.", verification: "No rollback trigger fires.", abortCriteria: "Any rollback trigger fires → execute the rollback plan.", estimatedMinutes: 120 },
        ];

  const prList = changeSetsCovered.filter((c) => c.prNumber !== null).map((c) => `#${c.prNumber}`);

  return {
    executiveSummary:
      mode === "qa"
        ? `This run produced ${changeSetsCovered.length} change set(s) (${workItemIds.join(", ") || "none"}); this plan verifies them before anything reaches users. Four recorded Playwright journeys cover the experiments list, builder, results and ship-winner screens against the PRD's must-have acceptance criteria, followed by preview deployments and a QA report on every real PR. Test outcomes are unknown until the sandbox runs, so the decision is go with conditions: all specs must pass in a real, non-simulated run. The main risk is that the dashboard UI is not part of these change sets yet, in which case the specs will fail and the decision becomes no-go.`
        : `Release of merged work to production. The recorded Playwright journeys run against the merged base branch, then ${candidate ? `preview ${candidate.deploymentId}` : "a preview deployment (none exists yet)"} is proposed for promotion, which the CEO approves separately with the exact ids. Rollback is an instant Vercel rollback plus a flag-off path; migrations are additive and snapshotted first.`,
    mode,
    changeSetsCovered,
    riskAssessment: {
      overallRisk: migrations.some((m) => !m.reversible) ? "high" : "medium",
      blastRadius:
        "All dashboard users of every project (single multi-tenant deployment). Edge assignment for live experiments is served by the edge worker and is not redeployed by this release, so visitors of customer sites are unaffected unless the control API contract changes.",
      dataMigrations: migrations,
      featureFlags: [
        { key: "ai-variant-generation", purpose: "Gates AI variant proposals in the builder.", defaultState: "off", rolloutPlan: "Internal project → 10% of projects → 100% over 72 h if AI error rate < 2%.", killSwitch: true },
        { key: "auto-pr-shipping", purpose: "Gates 'Ship winner' PR generation.", defaultState: "off", rolloutPlan: "Design partners first, then all projects after 20 successful PRs.", killSwitch: true },
      ],
      reversibility:
        "Code is reversible in about a minute with Vercel instant rollback; AI variants and auto-PR can be switched off by flag without a deploy. Migrations are additive (new tables only), so the previous build keeps working against the new schema; rolling a migration back drops data written since release and is only done with a snapshot.",
      risks: [
        { id: "risk-ui-not-in-change-sets", risk: "The change sets may not include the dashboard screens the E2E journeys exercise, so specs fail for missing UI rather than regressions.", category: "process", likelihood: uiWorkItems.length ? "low" : "high", impact: "medium", detection: "E2E run: failures on the first locator of each spec.", mitigation: "Specs are traced to must requirements and screens so failures point at the missing work item.", contingency: "Decision becomes no_go; the CTO schedules the UI work items before release." },
        { id: "risk-migration-lock", risk: "A migration takes locks on a busy table during deploy.", category: "data", likelihood: "low", impact: "high", detection: "db.migrate duration and lock wait metrics; 5xx on the control API during migration.", mitigation: "Additive DDL only, run before deploy with an advisory lock and a statement timeout.", contingency: "Cancel the migration job, keep the previous build serving, retry off-peak." },
        { id: "risk-flaky-e2e", risk: "Timing-sensitive journeys (AI generation stream) produce flaky failures and erode trust in the gate.", category: "process", likelihood: "medium", impact: "medium", detection: "Same spec failing then passing across runs; Playwright timeouts in results.", mitigation: "Web-first assertions with explicit, bounded timeouts; deterministic fixtures for AI responses in E2E mode.", contingency: "Quarantine a flaky spec only with a CEO-approved open question; never silently skip." },
        { id: "risk-stats-regression", risk: "A regression shows a winner without statistical support.", category: "functional", likelihood: "low", impact: "high", detection: "Results spec asserts no verdict on SRM or collecting fixtures; post-release 'verdict shown without CI' log check.", mitigation: "Results journeys cover significant, SRM and collecting states.", contingency: "Roll back immediately; notify affected projects that verdicts shown during the window were unreliable." },
        { id: "risk-tenant-leak", risk: "A query change exposes another project's experiments in the list.", category: "security", likelihood: "low", impact: "high", detection: "Integration tests for project scoping; the E2E fixtures include a second project whose experiments must never appear.", mitigation: "Repository-level project scoping reviewed in each PR.", contingency: "Roll back, rotate affected sessions, run the incident process." },
      ],
    },
    environments: [
      { name: "preview", purpose: "Per-PR builds for CEO review and QA recordings.", deploySource: "Each PR head commit (exact sha), target=preview.", dataSource: "Seeded fixtures database; no customer data.", configDifferences: ["All feature flags on for review", "Stripe and GitHub integrations in test mode", "Edge worker points at a sandbox domain"], secretsRequired: secretNames },
      { name: "staging", purpose: "Release rehearsal: migrations and E2E on the merged base branch.", deploySource: "Base branch head after merge.", dataSource: "Anonymized copy of production metadata (no visitor-level assignments).", configDifferences: ["Flags mirror production defaults", "Reduced rate limits"], secretsRequired: secretNames },
      { name: "production", purpose: "Customer-facing dashboard and control API.", deploySource: "Only a verified preview deployment promoted with CEO approval.", dataSource: "Production database (snapshot before each migration).", configDifferences: ["Flags default off for new capabilities"], secretsRequired: [...new Set([...secretNames, "VERCEL_TOKEN"])] },
    ],
    e2ePlan: {
      workingDirectory: ".",
      installCommand: "pnpm install --frozen-lockfile",
      startCommand: "pnpm --filter @optiflow/web start:e2e",
      appUrl: "http://localhost:3000",
      record: true,
      readyTimeoutMs: 120_000,
      testDataStrategy:
        "start:e2e builds the dashboard and serves it with E2E_FIXTURES=1: an in-process PGlite database migrated and seeded with fixture projects (acme with significant, SRM, collecting and PR-state experiments; empty-fixture) and a deterministic stub for AI proposals, so no network is needed.",
      tests,
    },
    smokeChecks: [
      { id: "smoke-dashboard-loads", environment: mode === "qa" ? "preview" : "production", check: "Experiments list renders for a real project", method: "ui", expected: "h1 'Experiments' visible within 2 s; no console errors", blocking: true },
      { id: "smoke-api-health", environment: mode === "qa" ? "preview" : "production", check: "Control API health endpoint", method: "http", expected: "GET /api/health returns 200 in < 300 ms", blocking: true },
      { id: "smoke-migrations-applied", environment: "staging", check: "schema_migrations contains every migration of the release", method: "log", expected: "db.migrate log lists the versions exactly once", blocking: true },
      { id: "smoke-edge-unaffected", environment: "production", check: "Edge assignment latency unchanged", method: "metric", expected: "assignment p99 < 5 ms over 15 minutes after release", blocking: false },
    ],
    deploySteps,
    goNoGo: {
      decision,
      rationale:
        decision === "no_go"
          ? "A blocking prerequisite is missing (no verifiable preview deployment to promote); nothing reaches production until it exists and the release specs pass."
          : "The plan is complete and every must-have journey is covered, but no test has run yet: approval authorizes the verification actions, and production is gated by their real results.",
      criteria,
      conditions: [
        "All E2E specs pass in a real (not simulated) sandbox run, with one recording per spec",
        "Unit and integration checks of every change set passed in the sandbox",
        mode === "qa" ? `The CEO reviews the recordings and the previews before merging${prList.length ? ` ${prList.join(", ")}` : ""}` : "The CEO approves the promotion with the exact deployment ids",
      ],
    },
    rollbackPlan: {
      triggers: [
        { id: "rb-5xx", signal: "HTTP 5xx rate on the dashboard and control API", threshold: "> 2% of requests for 5 minutes", window: "first 2 hours" },
        { id: "rb-latency", signal: "Control API p95 latency", threshold: "> 800 ms for 10 minutes (baseline < 300 ms)", window: "first 2 hours" },
        { id: "rb-unreliable-verdict", signal: "results.verdict_shown log without significance", threshold: "any occurrence", window: "first 24 hours" },
        { id: "rb-edge-latency", signal: "Edge assignment p99", threshold: "> 5 ms for 10 minutes", window: "first 24 hours" },
      ],
      decisionOwner: "DevOps agent proposes, CEO approves; any single trigger justifies rollback within 10 minutes of firing.",
      steps: [
        "vercel.rollback_deployment to the previous production deployment recorded at promotion (instant, no rebuild).",
        "Turn off ai-variant-generation and auto-pr-shipping flags if the incident involves them.",
        "Keep additive migrations in place (the previous build is compatible); roll back a migration only with a fresh snapshot and CEO approval.",
        "Post an incident note in the release channel with the trigger, time window and affected projects.",
      ],
      dataConsiderations:
        "Migrations are additive: data written by the new version stays in new tables that the previous build ignores. Dropping them (db:rollback) loses that data, so rollback of schema is a last resort after a snapshot; prefer a forward-fix migration once customer data exists.",
      estimatedMinutes: 5,
      verification: "Production domain serves the previous deployment id; 5xx and latency return to baseline within 10 minutes; smoke checks pass.",
    },
    monitoring: {
      watchWindowHours: 24,
      signals: [
        { id: "mon-5xx", name: "HTTP 5xx rate", source: "Vercel runtime logs / control API metrics", threshold: "> 2% for 5 min", window: "rolling 5 min", severity: "critical", action: "rollback" },
        { id: "mon-api-latency", name: "Control API p95 latency", source: "OpenTelemetry http.server.duration", threshold: "> 800 ms for 10 min", window: "rolling 10 min", severity: "critical", action: "rollback" },
        { id: "mon-edge-p99", name: "Edge assignment p99", source: "edge worker metrics", threshold: "> 5 ms", window: "rolling 10 min", severity: "critical", action: "rollback" },
        { id: "mon-js-errors", name: "Dashboard client errors", source: "browser error tracking", threshold: "> 1% of sessions", window: "rolling 30 min", severity: "warning", action: "investigate" },
        { id: "mon-launches", name: "experiment_launched events", source: "product analytics", threshold: "< 50% of the trailing 7-day hourly average", window: "hourly", severity: "warning", action: "investigate" },
        { id: "mon-migrate", name: "db.migrate_failed", source: "deploy logs", threshold: "any", window: "deploy", severity: "critical", action: "alert" },
      ],
      dashboards: ["Vercel deployment overview", "Control API latency and errors", "Edge assignment latency", "Experiment funnel (created → launched → shipped)"],
    },
    communication: {
      releaseNotes: {
        headline: "Faster, more trustworthy experiments",
        audience: "OptiFlow AI customers (growth engineers and heads of growth)",
        body:
          "- **Experiments list** now groups experiments by what needs your attention.\n- **Builder**: set up an experiment, get AI-generated variant proposals (clearly labelled) and launch at the edge with no flicker.\n- **Results** only declare a winner when the result is statistically reliable, and warn you when the traffic split looks wrong.\n- **Ship winner** opens a pull request with the winning variant for your team to review.",
        knownIssues: ["AI variant proposals and automatic pull requests are rolling out gradually and may not be enabled for your workspace yet."],
      },
      internalNotes:
        `Change sets: ${workItemIds.join(", ") || "none"}${prList.length ? ` (PRs ${prList.join(", ")})` : ""}. Verify with the recorded E2E run and the previews. Rollback: vercel.rollback_deployment + flags off; migrations stay. On watch: DevOps agent for ${24} h, CEO approves any rollback.`,
      customerImpact: "No downtime expected. New capabilities are behind flags that default off; existing running experiments are unaffected.",
    },
    promotion:
      mode === "production"
        ? {
            vercelProject: vercelProjectFor(ctx),
            deploymentId: decision === "no_go" ? null : (candidate?.deploymentId ?? null),
            currentProductionDeploymentId: null,
            reason: candidate ? `Promote the verified preview of ${candidate.branch ?? "the release branch"} after the release E2E run passes.` : "No preview deployment exists yet; create one from the release commit first.",
          }
        : null,
    openQuestions: [
      { id: "oq-e2e-fixtures", question: "Does the dashboard expose a start:e2e script with the E2E_FIXTURES seed described in testDataStrategy? If not, which work item adds it?", owner: "cto", blocking: !uiWorkItems.length },
      { id: "oq-staging", question: "Should staging be a dedicated Vercel environment with its own database, or is a preview of the base branch sufficient for release rehearsals?", owner: "ceo", blocking: false },
      ...(firstSet && firstSet.prNumber === null ? [{ id: "oq-no-real-prs", question: "No real pull request exists for this run's change sets yet (only simulated or none), so no previews or PR comments will be created. Connect GitHub to get them.", owner: "ceo" as const, blocking: false }] : []),
    ],
  };
}
