import { z } from "zod";

const id = (example: string) => z.string().describe(`Stable kebab-case id, e.g. '${example}'`);
const level = z.enum(["low", "medium", "high"]);

export const RELEASE_MODES = ["qa", "production"] as const;
export const ENVIRONMENTS = ["preview", "staging", "production"] as const;
const Environment = z.enum(ENVIRONMENTS);

const ChangeSetSchema = z.object({
  workItemId: z.string().describe("Work item id of a Dev change set in <dev_change_sets> (never invented)"),
  title: z.string().describe("PR title or a one-line description of the change set"),
  prNumber: z.number().int().nullable().describe("Pull request number from <run_changes>; null when no PR exists yet"),
  branch: z.string().nullable().describe("Head branch from the change set / <run_changes>; null if unknown"),
  baseBranch: z.string().nullable().describe("Target branch, e.g. 'main'"),
  commitSha: z.string().nullable().describe("40-hex head commit from <run_changes>; null if no real commit exists"),
  simulated: z.boolean().describe("True when the PR exists only as a simulation (from <run_changes>), or when there is no PR yet"),
  userFacing: z.boolean().describe("True when the change set alters what users see or do"),
  summary: z.string().describe("What this change set ships and what it could break, in 1-2 sentences"),
});

const MigrationRiskSchema = z.object({
  id: id("mig-0001-experiments"),
  workItemId: z.string().nullable().describe("Change set that introduces it"),
  description: z.string(),
  reversible: z.boolean(),
  lockingRisk: z.enum(["none", "low", "medium", "high"]),
  runOrder: z.enum(["before_deploy", "after_deploy", "manual"]).describe("When the migration runs relative to the application deploy"),
  rollbackProcedure: z.string().describe("Exact steps/commands and what data is lost"),
});

const FeatureFlagSchema = z.object({
  key: z.string().describe("Flag key exactly as used in code, e.g. 'ai-variant-generation'"),
  purpose: z.string(),
  defaultState: z.enum(["off", "on"]),
  rolloutPlan: z.string().describe("Who gets it when, e.g. 'internal → 10% → 100% over 48 h'"),
  killSwitch: z.boolean().describe("True when turning the flag off fully disables the change without a deploy"),
});

const RiskSchema = z.object({
  id: id("risk-migration-lock"),
  risk: z.string(),
  category: z.enum(["functional", "data", "performance", "security", "availability", "compliance", "dependency", "process"]),
  likelihood: level,
  impact: level,
  detection: z.string().describe("How we would notice it (metric, alert, test, log)"),
  mitigation: z.string().describe("What reduces the likelihood or impact BEFORE release"),
  contingency: z.string().describe("What we do if it happens anyway"),
});

const RiskAssessmentSchema = z.object({
  overallRisk: level,
  blastRadius: z.string().describe("Who and what is affected if the release goes wrong (users, tenants, data, edge traffic), quantified where possible"),
  dataMigrations: z.array(MigrationRiskSchema).describe("Every schema/data migration in the change sets; empty when none"),
  featureFlags: z.array(FeatureFlagSchema).describe("Flags gating the change; empty when none (say why in reversibility)"),
  reversibility: z.string().describe("How reversible the release is overall: code rollback, flag off, migration rollback, data loss"),
  risks: z.array(RiskSchema).min(1),
});

const EnvironmentSchema = z.object({
  name: Environment,
  purpose: z.string(),
  deploySource: z.string().describe("What gets deployed there, e.g. 'every PR head commit (Vercel preview)'"),
  dataSource: z.string().describe("Which data it uses (seeded fixtures, anonymized copy, production) — never real PII outside production"),
  configDifferences: z.array(z.string()).describe("How its configuration differs from production (flags, limits, integrations in test mode)"),
  secretsRequired: z.array(z.string()).describe("Secret NAMES only (UPPER_SNAKE_CASE), never values"),
});

export const E2E_TEST_PATH = /^(e2e|tests?|playwright)\/[\w./-]+\.(spec|e2e|test)\.(ts|js|mjs)$/;

const E2eTestSchema = z.object({
  id: id("e2e-experiments-list").describe("Stable kebab-case id, max 60 chars"),
  path: z.string().describe("Spec path relative to workingDirectory, matching ^(e2e|tests?|playwright)/…\\.spec\\.ts$, e.g. 'e2e/experiments-list.spec.ts'"),
  title: z.string().describe("What the spec proves, in one line"),
  coversRequirementIds: z.array(z.string()).min(1).describe("PRD requirement ids whose acceptance criteria this spec asserts"),
  coversScreenIds: z.array(z.string()).describe("Design screen ids exercised"),
  coversWorkItemIds: z.array(z.string()).describe("Dev change sets (work item ids) whose behaviour the spec exercises; empty in production mode if not applicable"),
  content: z
    .string()
    .describe(
      "COMPLETE Playwright spec: `import { test, expect } from \"@playwright/test\"`, relative URLs (baseURL is set), role/label/text locators, web-first assertions (`await expect(locator).toBeVisible()`), no fixed sleeps, no external network",
    ),
});

const E2ePlanSchema = z.object({
  workingDirectory: z.string().describe("Directory (relative to repo root, '.' for root) that contains the app and where tests are written"),
  installCommand: z.string().nullable().describe("Dependency install command (npm/pnpm/yarn only), or null to auto-detect from the lockfile"),
  startCommand: z.string().describe("Starts the app inside the sandbox with NO network: npm/pnpm/yarn/npx/node only, no shell metacharacters, e.g. 'pnpm --filter @optiflow/web start:e2e'"),
  appUrl: z.string().describe("http://localhost:PORT the app listens on inside the sandbox"),
  record: z.boolean().describe("Must be true: every test is recorded as release evidence"),
  readyTimeoutMs: z.number().int().min(5_000).max(180_000).describe("How long to wait for the app to answer at appUrl"),
  testDataStrategy: z.string().describe("How the app gets deterministic data without network (seed script, fixtures mode, in-memory DB)"),
  tests: z.array(E2eTestSchema).min(1).max(20),
});

const SmokeCheckSchema = z.object({
  id: id("smoke-dashboard-loads"),
  environment: Environment,
  check: z.string().describe("What is checked"),
  method: z.enum(["http", "ui", "log", "metric", "manual"]),
  expected: z.string().describe("Exact pass condition, e.g. 'GET /api/health returns 200 in < 300 ms'"),
  blocking: z.boolean().describe("A failure aborts the release"),
});

const DeployStepSchema = z.object({
  id: id("step-run-e2e"),
  order: z.number().int().min(1).describe("1-based execution order without gaps"),
  title: z.string(),
  environment: Environment,
  owner: z.enum(["devops_agent", "ceo", "automation"]).describe("Who performs it; production promotion is always 'ceo'-approved"),
  action: z.string().describe("Exactly what happens (tool, command or manual step)"),
  verification: z.string().describe("How success of this step is confirmed"),
  abortCriteria: z.string().describe("Observable condition that stops the release at this step"),
  estimatedMinutes: z.number().int().min(0),
});

const GoNoGoCriterionSchema = z.object({
  id: id("gng-e2e-green"),
  criterion: z.string(),
  blocking: z.boolean().describe("If false when evaluated, the decision must be no_go"),
  met: z
    .boolean()
    .nullable()
    .describe("null = not yet evidenced (e.g. tests not run yet). true/false ONLY when evidenceRef points at something in <run_changes> or <dev_change_sets>"),
  evidence: z.string().describe("What proves it, or what will prove it once the actions run"),
  evidenceRef: z
    .string()
    .nullable()
    .describe("An exact id from context supporting met=true/false: a PR number ('#12'), PR URL, commit sha, deployment id, work item id or artifact id; null when met is null"),
});

const GoNoGoSchema = z.object({
  decision: z.enum(["go", "no_go", "go_with_conditions"]),
  rationale: z.string(),
  criteria: z.array(GoNoGoCriterionSchema).min(1),
  conditions: z.array(z.string()).describe("Conditions that must hold for a go_with_conditions (e.g. 'all E2E specs pass in the sandbox, not simulated')"),
});

const RollbackTriggerSchema = z.object({
  id: id("rb-error-rate"),
  signal: z.string().describe("Metric or event, e.g. 'HTTP 5xx rate on svc-control-api'"),
  threshold: z.string().describe("Quantified threshold, e.g. '> 2% for 5 minutes'"),
  window: z.string().describe("Observation window after release, e.g. 'first 2 hours'"),
});

const RollbackPlanSchema = z.object({
  triggers: z.array(RollbackTriggerSchema).min(1),
  decisionOwner: z.string().describe("Who decides to roll back (role), and within what time"),
  steps: z.array(z.string()).min(2).describe("Ordered, exact rollback steps (tools/commands), including flags and migrations"),
  dataConsiderations: z.string().describe("What happens to data written by the new version; which migrations are safe to roll back"),
  estimatedMinutes: z.number().int().min(0).describe("Expected time to restore the previous version"),
  verification: z.string().describe("How we confirm the rollback worked"),
});

const MonitoringSignalSchema = z.object({
  id: id("mon-assignment-latency"),
  name: z.string(),
  source: z.string().describe("Where it is read (Vercel analytics, logs event name, metric name, uptime check)"),
  threshold: z.string().describe("Alert threshold with unit"),
  window: z.string(),
  severity: z.enum(["info", "warning", "critical"]),
  action: z.enum(["observe", "alert", "investigate", "rollback"]),
});

const MonitoringSchema = z.object({
  watchWindowHours: z.number().int().min(1).max(168).describe("Hours of heightened monitoring after release"),
  signals: z.array(MonitoringSignalSchema).min(1),
  dashboards: z.array(z.string()).describe("Dashboards/views to keep open (names, not credentials)"),
});

const CommunicationSchema = z.object({
  releaseNotes: z.object({
    headline: z.string(),
    audience: z.string().describe("Who reads it (customers, beta users)"),
    body: z.string().describe("User-facing markdown release notes; plain language, no internal ids, no overclaiming"),
    knownIssues: z.array(z.string()),
  }),
  internalNotes: z.string().describe("Markdown notes for the team: what changed, how to verify, how to roll back, who is on watch"),
  customerImpact: z.string().describe("Downtime, behaviour changes or actions customers must take; 'none' when none"),
});

const PromotionSchema = z.object({
  vercelProject: z.string().describe("Vercel project name: the product slug from <product> (lowercase)"),
  deploymentId: z.string().nullable().describe("A PREVIEW deployment id copied exactly from <run_changes> (dpl_…); null when none exists"),
  currentProductionDeploymentId: z.string().nullable().describe("Always null: the adapter looks it up at promotion time and never guesses"),
  reason: z.string().describe("Why this deployment should serve production (>= 10 characters)"),
});

const OpenQuestionSchema = z.object({
  id: id("oq-staging-data"),
  question: z.string(),
  owner: z.enum(["ceo", "cto", "cpo", "cdo", "dev", "devops"]),
  blocking: z.boolean(),
});

export const ReleasePlanSchema = z.object({
  executiveSummary: z.string().describe("3-5 sentences for the CEO: what ships, how it is verified, the decision and the main risk"),
  mode: z.enum(RELEASE_MODES).describe("'qa' when <dev_change_sets> contains change sets from this run; otherwise 'production'"),
  changeSetsCovered: z.array(ChangeSetSchema),
  riskAssessment: RiskAssessmentSchema,
  environments: z.array(EnvironmentSchema).min(1),
  e2ePlan: E2ePlanSchema,
  smokeChecks: z.array(SmokeCheckSchema).min(1),
  deploySteps: z.array(DeployStepSchema).min(2),
  goNoGo: GoNoGoSchema,
  rollbackPlan: RollbackPlanSchema,
  monitoring: MonitoringSchema,
  communication: CommunicationSchema,
  promotion: PromotionSchema.nullable().describe("Production mode only; null in qa mode"),
  openQuestions: z.array(OpenQuestionSchema),
});

export type ReleasePlan = z.infer<typeof ReleasePlanSchema>;
export type ReleaseE2eTest = ReleasePlan["e2ePlan"]["tests"][number];
