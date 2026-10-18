import { z } from "zod";
import { ConfidenceSchema } from "../common.js";

const id = (example: string) => z.string().describe(`Stable kebab-case id, e.g. '${example}'`);
const repoPath = (what: string) =>
  z
    .string()
    .describe(
      `${what}. Path relative to the product repository root, POSIX separators, no leading '/', './' or drive letter, no '..' segments, e.g. 'packages/db/src/schema/experiments.ts'`,
    );
const repoPaths = (what: string) => z.array(repoPath("A file path")).describe(what);

export const LANGUAGES = [
  "typescript",
  "tsx",
  "javascript",
  "sql",
  "json",
  "yaml",
  "markdown",
  "css",
  "html",
  "shell",
  "toml",
  "dockerfile",
  "other",
] as const;

const ApproachSchema = z.object({
  chosen: z.string().describe("The implementation approach taken, in 2-4 sentences, naming the key libraries and patterns"),
  rationale: z.string().describe("Why this approach best satisfies the acceptance criteria, architecture constraints and cost/complexity trade-off"),
  alternativesConsidered: z
    .array(
      z.object({
        option: z.string().describe("A credible alternative approach"),
        reasonRejected: z.string().describe("Concrete reason it lost (latency, complexity, lock-in, testability, ...)"),
      }),
    )
    .min(1)
    .describe("At least one real alternative that was evaluated and rejected"),
});

const AssumptionSchema = z.object({
  id: id("asm-postgres-15"),
  assumption: z.string().describe("Something the work item/architecture did not specify that the implementation relies on"),
  impactIfWrong: z.string().describe("What breaks or must change if the assumption is false"),
  confidence: ConfidenceSchema,
});

const TraceabilitySchema = z.object({
  requirementIds: z.array(z.string()).describe("PRD requirement ids this change implements (must include every requirementId of the work item)"),
  componentIds: z.array(z.string()).describe("Architecture component ids this change touches (must include every component of the work item)"),
  designRefIds: z.array(z.string()).describe("Design screen/component ids implemented or affected; empty for non-UI work"),
  dependsOnWorkItemIds: z.array(z.string()).describe("Work items this change builds on (from the work item's dependsOn)"),
});

const PlanStepSchema = z.object({
  id: id("step-schema"),
  order: z.number().int().min(1).describe("1-based execution order; steps are numbered 1..n without gaps"),
  title: z.string(),
  description: z.string().describe("What is done in this step, precisely"),
  rationale: z.string().describe("Why this step comes here / why it is done this way"),
  filePaths: repoPaths("Files (from files or tests) created or changed in this step"),
});

const FileChangeSchema = z.object({
  path: repoPath("File path; unique across files and tests"),
  action: z.enum(["create", "modify", "delete"]),
  language: z.enum(LANGUAGES),
  purpose: z.string().describe("What this file is responsible for and why it changed"),
  componentIds: z.array(z.string()).min(1).describe("Architecture component ids this file belongs to or serves (a UI file may also list the design component ids it implements)"),
  content: z
    .string()
    .nullable()
    .describe(
      "The COMPLETE final file content for create/modify (never a diff, never elided with '...', never 'TODO: implement'); null only for delete",
    ),
});

const TestCaseSchema = z.object({
  id: id("tc-rejects-unbalanced-weights"),
  name: z.string().describe("The exact title as written in this file: an it()/test() string, or a k6 check() label. It must appear verbatim in content"),
  criterionNumbers: z
    .array(z.number().int().min(1))
    .describe("1-based numbers of the work item's acceptance criteria this case proves; empty for extra edge-case tests"),
  kind: z.enum(["happy_path", "edge_case", "negative", "security", "concurrency", "regression", "performance"]),
});

const TestFileSchema = z.object({
  id: id("test-experiment-validation"),
  path: repoPath("Test file path; unique across files and tests"),
  type: z.enum(["unit", "integration", "e2e", "contract"]),
  framework: z.string().describe("Test framework, e.g. 'vitest', 'playwright'"),
  description: z.string().describe("What this test file proves and what it isolates/mocks"),
  cases: z.array(TestCaseSchema).min(1),
  content: z.string().describe("The COMPLETE test file content, runnable as-is"),
});

const CoverageSchema = z.object({
  criterionNumber: z.number().int().min(1).describe("1-based index into the work item's acceptanceCriteria"),
  criterion: z.string().describe("The acceptance criterion text, copied verbatim from the work item"),
  implementation: z.string().describe("How the code satisfies it, naming the functions/constraints responsible"),
  filePaths: repoPaths("Files that implement this criterion"),
  testCaseIds: z.array(z.string()).min(1).describe("Ids of test cases (in tests[].cases) that prove this criterion; each must list this criterionNumber"),
  caveats: z.string().nullable().describe("Honest limitation of how the criterion is met, or null"),
});

const CommandSchema = z.object({
  id: id("cmd-test"),
  purpose: z.enum(["install", "build", "typecheck", "lint", "format", "test", "migrate", "rollback", "other"]),
  command: z.string().describe("Exact shell command, runnable from workingDirectory"),
  workingDirectory: z.string().describe("Relative to repo root; '.' for the root"),
  expectedOutcome: z.string().describe("What success looks like (exit code, test counts, output)"),
});

const MigrationSchema = z.object({
  id: id("mig-0001-experiments"),
  path: repoPath("Forward migration file (must be in files)"),
  rollbackPath: repoPath("Rollback migration file (must be in files)").nullable(),
  description: z.string(),
  reversible: z.boolean(),
  dataImpact: z.string().describe("Effect on existing data (new tables only, backfill, destructive, ...)"),
  lockingRisk: z.enum(["none", "low", "medium", "high"]).describe("Risk of long table locks on a production database"),
  rollbackProcedure: z.string().describe("Exact steps/commands to roll back, and what data is lost"),
});

const EnvVarSchema = z.object({
  name: z.string().describe("UPPER_SNAKE_CASE name; must be read somewhere in the files' content"),
  purpose: z.string(),
  secret: z.boolean().describe("True for credentials/tokens/connection strings; secrets never have a default or example value with real credentials"),
  required: z.boolean(),
  defaultValue: z.string().nullable().describe("Default when unset; MUST be null when secret=true"),
  example: z.string().nullable().describe("Non-sensitive example value (no real credentials); null for secrets if unsure"),
  componentIds: z.array(z.string()).describe("Architecture components that read it"),
});

const DependencySchema = z.object({
  name: z.string().describe("npm package name"),
  versionRange: z.string().describe("Semver range, e.g. '^0.45.0'"),
  scope: z.enum(["runtime", "dev"]),
  reason: z.string().describe("Why it is needed and why this package over alternatives"),
  license: z.string().describe("SPDX license id, e.g. 'MIT', 'Apache-2.0'"),
});

const SecuritySchema = z.object({
  id: id("sec-tenant-isolation"),
  category: z.enum([
    "input_validation",
    "authorization",
    "tenant_isolation",
    "injection",
    "secrets_management",
    "data_privacy",
    "supply_chain",
    "denial_of_service",
    "cryptography",
    "other",
  ]),
  threat: z.string().describe("The concrete threat (STRIDE-style) this code faces"),
  mitigation: z.string().describe("How the code mitigates it, specifically"),
  filePaths: repoPaths("Files containing the mitigation"),
  residualRisk: z.enum(["low", "medium", "high"]),
});

const PerformanceSchema = z.object({
  id: id("perf-assignment-lookup"),
  concern: z.string(),
  mitigation: z.string().describe("Index, batching, caching, complexity bound, ..."),
  budget: z.string().nullable().describe("Quantified budget if applicable, e.g. 'p99 < 5 ms at 2k rps'"),
});

const ObservabilitySchema = z.object({
  id: id("obs-experiment-created-log"),
  type: z.enum(["log", "metric", "trace", "alert"]),
  name: z.string().describe("Event/metric/span name as emitted in code, e.g. 'experiment.created'"),
  description: z.string().describe("When it is emitted and what it is used for"),
  fields: z.array(z.string()).describe("Structured fields / labels (never PII or secrets)"),
  filePaths: repoPaths("Files that emit it"),
});

const BreakingChangeSchema = z.object({
  description: z.string(),
  affected: z.string().describe("Who/what is affected (API clients, edge worker, data)"),
  migrationPath: z.string().describe("What consumers must do"),
});

const RolloutSchema = z.object({
  featureFlag: z.string().nullable().describe("Flag key gating the change, or null if not flag-gated (explain in strategy)"),
  strategy: z.string().describe("How the change reaches production safely (expand/contract, dark launch, canary, ...)"),
  backwardsCompatible: z.boolean(),
  steps: z.array(z.string()).min(1).describe("Ordered deployment steps"),
  rollbackProcedure: z.string().describe("How to revert quickly if something goes wrong"),
  verificationSignals: z.array(z.string()).min(1).describe("Signals that confirm a healthy rollout"),
});

const RiskSchema = z.object({
  id: id("risk-weight-drift"),
  risk: z.string(),
  likelihood: z.enum(["low", "medium", "high"]),
  impact: z.enum(["low", "medium", "high"]),
  mitigation: z.string(),
});

const FollowUpSchema = z.object({
  id: id("fu-db-weight-trigger"),
  title: z.string(),
  type: z.enum(["tech_debt", "enhancement", "test", "docs", "security", "performance", "operability"]),
  description: z.string().describe("What remains and why it was deferred"),
  priority: z.enum(["p0", "p1", "p2", "p3"]),
});

const UpstreamIssueSchema = z.object({
  role: z.enum(["cpo", "cdo", "cto"]),
  reference: z.string().describe("Upstream id (requirement, component, work item) or section concerned"),
  issue: z.string().describe("What is wrong, ambiguous or contradictory"),
  resolution: z.string().describe("How this change handled it and what the upstream owner should decide"),
});

export const REVIEWER_ROLES = ["ceo", "cto", "cpo", "cdo", "security_reviewer", "qa"] as const;

const PullRequestSchema = z.object({
  branch: z.string().describe("'<type>/<work-item-id>', e.g. 'feat/wi-data-model'; matches ^(feat|fix|chore|refactor)/[a-z0-9-]+$"),
  baseBranch: z.string().describe("Target branch, usually 'main'"),
  title: z.string().describe("Conventional Commits title, <= 72 chars, e.g. 'feat(db): add experiments data model'"),
  body: z
    .string()
    .describe("Markdown PR description with '## Summary', '## Changes', '## Testing', '## Risks' and '## Checklist' sections (checklist uses '- [x]' items)"),
  labels: z.array(z.string()).min(1),
  reviewers: z.array(z.enum(REVIEWER_ROLES)).min(1).describe("Reviewer roles, not people"),
  draft: z.boolean(),
  commits: z
    .array(z.object({ message: z.string().describe("Conventional Commits message"), filePaths: repoPaths("Files in this commit") }))
    .min(1)
    .describe("Logical, reviewable commit sequence (tests may be a separate commit); together they cover every file"),
});

export const DevOutputSchema = z.object({
  workItemId: z.string().describe("Id of the work item implemented (exactly the <work_item> id)"),
  summary: z.string().describe("3-5 sentences: what was built, how, and how it is proven"),
  approach: ApproachSchema,
  assumptions: z.array(AssumptionSchema),
  traceability: TraceabilitySchema,
  implementationPlan: z.array(PlanStepSchema).min(1),
  files: z.array(FileChangeSchema).min(1).describe("Production (non-test) file changes with complete content"),
  tests: z.array(TestFileSchema).min(1).describe("Test files with complete content"),
  acceptanceCriteriaCoverage: z.array(CoverageSchema).min(1).describe("Exactly one entry per acceptance criterion of the work item"),
  commands: z.array(CommandSchema).min(1),
  migrations: z.array(MigrationSchema),
  configuration: z.array(EnvVarSchema),
  dependencies: z.array(DependencySchema).describe("Third-party packages added or upgraded by this change"),
  securityConsiderations: z.array(SecuritySchema).min(1),
  performanceConsiderations: z.array(PerformanceSchema),
  observability: z.array(ObservabilitySchema),
  breakingChanges: z.array(BreakingChangeSchema),
  rolloutPlan: RolloutSchema,
  risks: z.array(RiskSchema),
  followUps: z.array(FollowUpSchema).describe("Deferred work / technical debt, honestly recorded"),
  upstreamIssues: z.array(UpstreamIssueSchema).describe("Problems found in the PRD/design/architecture; empty if none"),
  pullRequest: PullRequestSchema,
  confidence: ConfidenceSchema.describe("Confidence that the change works as-is when applied and CI runs"),
});

export type DevOutput = z.infer<typeof DevOutputSchema>;
export type DevFileChange = DevOutput["files"][number];
export type DevTestFile = DevOutput["tests"][number];
