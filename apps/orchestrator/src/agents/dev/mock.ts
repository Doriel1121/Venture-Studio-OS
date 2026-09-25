import { FIXTURE_IDS } from "../contracts.js";
import type { AgentContext } from "../types.js";
import * as code from "./mock-code.js";
import type { DevOutput } from "./schema.js";

const PKG = "packages/db";
const P = {
  packageJson: `${PKG}/package.json`,
  tsconfig: `${PKG}/tsconfig.json`,
  vitestConfig: `${PKG}/vitest.config.ts`,
  schema: `${PKG}/src/schema/experiments.ts`,
  schemaIndex: `${PKG}/src/schema/index.ts`,
  errors: `${PKG}/src/errors.ts`,
  validation: `${PKG}/src/validation/experiment.ts`,
  stateMachine: `${PKG}/src/state-machine.ts`,
  repository: `${PKG}/src/repositories/experiment-repository.ts`,
  client: `${PKG}/src/client.ts`,
  migrate: `${PKG}/src/migrate.ts`,
  index: `${PKG}/src/index.ts`,
  migrationUp: `${PKG}/migrations/0001_experiments.sql`,
  migrationDown: `${PKG}/migrations/0001_experiments.down.sql`,
  testHelpers: `${PKG}/test/helpers.ts`,
  testValidation: `${PKG}/test/validation.test.ts`,
  testStateMachine: `${PKG}/test/state-machine.test.ts`,
  testRepository: `${PKG}/test/experiment-repository.integration.test.ts`,
  testMigration: `${PKG}/test/migration.integration.test.ts`,
} as const;

const [WI_DATA_MODEL] = FIXTURE_IDS.workItems;
const [DB, CONTROL_API] = ["db-postgres", "svc-control-api"] as const;
const DEFAULT_REQUIREMENTS = [FIXTURE_IDS.requirements[0], FIXTURE_IDS.requirements[1], FIXTURE_IDS.requirements[3]];

/** The work item's own criteria when no CTO work item is supplied (offline demo). */
export const DEFAULT_ACCEPTANCE_CRITERIA = [
  "Tables projects, experiments, variants and assignments exist with primary keys, foreign keys (ON DELETE CASCADE), CHECK constraints and indexes for every query path",
  "An experiment can only be created with 2-10 variants, exactly one control, and variant weights summing to exactly 10,000 basis points; invalid input writes nothing",
  "Experiment keys are unique per project and must match ^[a-z0-9][a-z0-9-]{1,62}$",
  "Status transitions follow draft → running → paused/stopped → shipped; illegal transitions and stale versions are rejected with typed errors",
  "Recording an assignment is idempotent: repeated calls for the same experiment and unit return the first assigned variant, and only running experiments in the caller's project accept assignments",
  "The migration is reversible: it can be rolled back and re-applied cleanly, and re-running it is a no-op",
  "Experiment listing is scoped to one project and paginated newest-first with a stable keyset cursor (max 100 per page)",
];

/** How each default criterion ("slot") is implemented. */
const SLOT_IMPLEMENTATION: Record<number, { implementation: string; filePaths: string[] }> = {
  1: {
    implementation:
      "Drizzle table definitions mirror migration 0001 exactly: uuid PKs, composite PK on assignments(experiment_id, unit_id), FKs with ON DELETE CASCADE, CHECK constraints on traffic allocation, weights and unit-id length, and indexes for key lookup, status filter, keyset listing and variant fan-out.",
    filePaths: [P.schema, P.migrationUp],
  },
  2: {
    implementation:
      "CreateExperimentInputSchema enforces 2-10 variants, exactly one control, unique variant keys and a 10,000 bps weight total; ExperimentRepository.create validates before opening the transaction, and the partial unique index variants_one_control_uq plus variants_weight_ck back it at the database level.",
    filePaths: [P.validation, P.repository, P.schema, P.migrationUp],
  },
  3: {
    implementation:
      "KeySchema applies KEY_PATTERN; the unique index experiments_project_key_uq enforces per-project uniqueness and the repository maps the 23505 violation to ExperimentKeyConflictError.",
    filePaths: [P.validation, P.repository, P.errors, P.migrationUp],
  },
  4: {
    implementation:
      "ALLOWED_TRANSITIONS/assertTransition define the lifecycle; transitionStatus performs a compare-and-set UPDATE on (id, project_id, status, version), increments version, stamps started_at/stopped_at, and throws IllegalTransitionError or ConcurrentModificationError.",
    filePaths: [P.stateMachine, P.repository, P.errors],
  },
  5: {
    implementation:
      "recordAssignment validates the pseudonymous unit id, verifies the variant belongs to a running experiment in the caller's project via a scoped join, then INSERT … ON CONFLICT DO NOTHING on the composite PK and returns the existing row on conflict.",
    filePaths: [P.repository, P.validation, P.schema],
  },
  6: {
    implementation:
      "migrate() applies each forward file in its own transaction under a Postgres advisory lock, records versions in schema_migrations, skips applied versions, and 'down' executes 0001_experiments.down.sql which drops every object in reverse dependency order.",
    filePaths: [P.migrate, P.migrationUp, P.migrationDown],
  },
  7: {
    implementation:
      "listByProject always filters on project_id, orders by (created_at DESC, id DESC) using experiments_project_created_idx, fetches limit+1 rows to compute an opaque base64url cursor, clamps limit to 1-100 and rejects malformed cursors.",
    filePaths: [P.repository, P.migrationUp],
  },
};

type CaseSpec = { id: string; name: string; slots: number[]; kind: DevOutput["tests"][number]["cases"][number]["kind"] };

const VALIDATION_CASES: CaseSpec[] = [
  { id: "tc-valid-two-variants", name: "accepts two variants whose weights sum to 10000 bps with exactly one control", slots: [2], kind: "happy_path" },
  { id: "tc-rejects-unbalanced-weights", name: "rejects variant weights that do not sum to 10000 bps", slots: [2], kind: "negative" },
  { id: "tc-rejects-control-count", name: "rejects zero or multiple control variants", slots: [2], kind: "negative" },
  { id: "tc-rejects-variant-count", name: "rejects fewer than 2 and more than 10 variants", slots: [2], kind: "edge_case" },
  { id: "tc-rejects-duplicate-variant-keys", name: "rejects duplicate variant keys", slots: [], kind: "negative" },
  { id: "tc-rejects-large-payload", name: "rejects variant payloads larger than 16 KiB", slots: [], kind: "security" },
  { id: "tc-accepts-valid-keys", name: "accepts lowercase slugs between 2 and 63 characters", slots: [3], kind: "edge_case" },
  { id: "tc-rejects-invalid-keys", name: "rejects keys with uppercase, spaces, leading hyphens or more than 63 characters", slots: [3], kind: "negative" },
  { id: "tc-rejects-pii-unit-ids", name: "rejects unit ids that look like raw emails or exceed 128 characters", slots: [], kind: "security" },
];
const STATE_CASES: CaseSpec[] = [
  { id: "tc-allowed-transitions", name: "allows exactly the documented lifecycle transitions", slots: [4], kind: "happy_path" },
  { id: "tc-illegal-transition-error", name: "throws IllegalTransitionError with a stable code for illegal transitions", slots: [4], kind: "negative" },
  { id: "tc-shipped-terminal", name: "treats shipped as terminal", slots: [4], kind: "edge_case" },
];
const REPOSITORY_CASES: CaseSpec[] = [
  { id: "tc-persists-experiment-with-variants", name: "persists an experiment with its variants in one transaction", slots: [1, 2], kind: "happy_path" },
  { id: "tc-rejects-invalid-before-write", name: "rejects invalid input before writing anything", slots: [2], kind: "negative" },
  { id: "tc-unique-key-per-project", name: "enforces unique experiment keys per project but allows the same key in another project", slots: [3], kind: "negative" },
  { id: "tc-transition-stamps-started", name: "moves draft to running, stamps startedAt and increments version", slots: [4], kind: "happy_path" },
  { id: "tc-illegal-transition-unchanged", name: "rejects illegal transitions without changing the row", slots: [4], kind: "negative" },
  { id: "tc-stale-version-conflict", name: "detects concurrent modification through a stale version", slots: [4], kind: "concurrency" },
  { id: "tc-assignment-idempotent", name: "is idempotent and keeps the first assigned variant for a unit", slots: [5], kind: "happy_path" },
  {
    id: "tc-assignment-rejected-scope",
    name: "rejects assignments to experiments that are not running or belong to another project",
    slots: [5, 7],
    kind: "security",
  },
  { id: "tc-paginates-stable-cursor", name: "paginates newest first with a stable cursor and no duplicates", slots: [7], kind: "happy_path" },
  { id: "tc-no-cross-project-reads", name: "never returns experiments from another project", slots: [7], kind: "security" },
  { id: "tc-malformed-cursor", name: "rejects a malformed cursor with a validation error", slots: [], kind: "negative" },
  { id: "tc-db-constraints", name: "enforces one control per experiment and weight bounds at the database level", slots: [1, 2], kind: "edge_case" },
  { id: "tc-cascade-deletes", name: "cascades deletes from project to experiments, variants and assignments", slots: [1], kind: "edge_case" },
];
const MIGRATION_CASES: CaseSpec[] = [
  { id: "tc-migration-creates-tables", name: "creates the four tables with their indexes and records the version", slots: [1], kind: "happy_path" },
  { id: "tc-migration-idempotent", name: "is a no-op when re-run", slots: [6], kind: "regression" },
  { id: "tc-migration-rollback-reapply", name: "rolls back cleanly and can be re-applied", slots: [6], kind: "happy_path" },
];

export function devMock(ctx: AgentContext): DevOutput {
  const wi = ctx.workItem;
  const workItemId = wi?.id ?? WI_DATA_MODEL;
  const criteria = wi?.acceptanceCriteria ?? DEFAULT_ACCEPTANCE_CRITERIA;
  const slotCount = DEFAULT_ACCEPTANCE_CRITERIA.length;
  const slotOf = (n: number) => ((n - 1) % slotCount) + 1;
  const numbersForSlots = (slots: number[]) => criteria.map((_, i) => i + 1).filter((n) => slots.includes(slotOf(n)));

  const comps: string[] = wi?.components.length ? [...wi.components] : [DB, CONTROL_API];
  const componentsFor = (...intended: string[]) => {
    const kept = intended.filter((c) => comps.includes(c));
    return kept.length ? kept : [...comps];
  };

  const allCases = [...VALIDATION_CASES, ...STATE_CASES, ...REPOSITORY_CASES, ...MIGRATION_CASES];
  const toCases = (specs: CaseSpec[]) => specs.map((s) => ({ id: s.id, name: s.name, criterionNumbers: numbersForSlots(s.slots), kind: s.kind }));

  const files: DevOutput["files"] = [
    { path: P.packageJson, action: "create", language: "json", purpose: "Declares the @optiflow/db workspace package, its scripts (build, typecheck, lint, test, db:migrate, db:rollback) and pinned dependency ranges.", componentIds: componentsFor(DB), content: code.PACKAGE_JSON },
    { path: P.tsconfig, action: "create", language: "json", purpose: "Strict NodeNext TypeScript configuration with noUncheckedIndexedAccess for the package.", componentIds: componentsFor(DB), content: code.TSCONFIG_JSON },
    { path: P.vitestConfig, action: "create", language: "typescript", purpose: "Vitest configuration: node environment, test discovery under test/, generous timeout for PGlite start-up.", componentIds: componentsFor(DB), content: code.VITEST_CONFIG },
    { path: P.schema, action: "create", language: "typescript", purpose: "Drizzle definitions for projects, experiments, variants and assignments with constraints and indexes; source of inferred row types.", componentIds: componentsFor(DB), content: code.SCHEMA_EXPERIMENTS },
    { path: P.schemaIndex, action: "create", language: "typescript", purpose: "Schema barrel passed to drizzle() so typed queries see every table.", componentIds: componentsFor(DB), content: code.SCHEMA_INDEX },
    { path: P.errors, action: "create", language: "typescript", purpose: "Typed domain errors with stable, API-safe codes (validation_failed, experiment_key_conflict, illegal_transition, concurrent_modification, assignment_rejected, not_found).", componentIds: componentsFor(CONTROL_API), content: code.ERRORS },
    { path: P.validation, action: "create", language: "typescript", purpose: "zod boundary schemas: experiment/variant input, key format, pseudonymous unit ids, payload size limit, 10,000 bps weight invariant.", componentIds: componentsFor(CONTROL_API), content: code.VALIDATION },
    { path: P.stateMachine, action: "create", language: "typescript", purpose: "Single source of truth for the experiment lifecycle and its legal transitions.", componentIds: componentsFor(CONTROL_API), content: code.STATE_MACHINE },
    { path: P.repository, action: "create", language: "typescript", purpose: "Project-scoped typed repository: transactional create, lookup by key, keyset pagination, optimistic-lock status transitions and idempotent sticky assignments.", componentIds: componentsFor(CONTROL_API, DB), content: code.REPOSITORY },
    { path: P.client, action: "create", language: "typescript", purpose: "Validated database configuration and node-postgres pool with statement and connection timeouts.", componentIds: componentsFor(CONTROL_API, DB), content: code.CLIENT },
    { path: P.migrate, action: "create", language: "typescript", purpose: "Dependency-free forward/rollback migration runner (advisory lock, per-migration transaction, schema_migrations ledger) usable with pg and PGlite.", componentIds: componentsFor(DB), content: code.MIGRATE },
    { path: P.index, action: "create", language: "typescript", purpose: "Public API of the package consumed by the control API (and later the stats engine).", componentIds: [...comps], content: code.INDEX },
    { path: P.migrationUp, action: "create", language: "sql", purpose: "Forward migration 0001: enum, four tables, constraints and indexes (additive only).", componentIds: componentsFor(DB), content: code.MIGRATION_UP },
    { path: P.migrationDown, action: "create", language: "sql", purpose: "Rollback for 0001: drops all objects in reverse dependency order.", componentIds: componentsFor(DB), content: code.MIGRATION_DOWN },
    { path: P.testHelpers, action: "create", language: "typescript", purpose: "Test support: fresh migrated PGlite database per test and a canonical two-variant experiment fixture.", componentIds: componentsFor(DB), content: code.TEST_HELPERS },
  ];

  const tests: DevOutput["tests"] = [
    { id: "test-experiment-validation", path: P.testValidation, type: "unit", framework: "vitest", description: "Pure boundary validation: weights, control count, variant count, key format, payload size and unit-id hygiene. No database.", cases: toCases(VALIDATION_CASES), content: code.TEST_VALIDATION },
    { id: "test-state-machine", path: P.testStateMachine, type: "unit", framework: "vitest", description: "Exhaustive 5×5 transition matrix against the documented lifecycle, plus error codes.", cases: toCases(STATE_CASES), content: code.TEST_STATE_MACHINE },
    { id: "test-experiment-repository", path: P.testRepository, type: "integration", framework: "vitest", description: "Repository behaviour against a real Postgres engine (PGlite, fresh per test): transactions, constraints, tenant scoping, optimistic locking, idempotency and pagination.", cases: toCases(REPOSITORY_CASES), content: code.TEST_REPOSITORY },
    { id: "test-migration", path: P.testMigration, type: "integration", framework: "vitest", description: "Migration runner and 0001 SQL: objects created, idempotent re-run, clean rollback and re-apply.", cases: toCases(MIGRATION_CASES), content: code.TEST_MIGRATION },
  ];

  const acceptanceCriteriaCoverage: DevOutput["acceptanceCriteriaCoverage"] = criteria.map((criterion, i) => {
    const n = i + 1;
    const slot = slotOf(n);
    const impl = SLOT_IMPLEMENTATION[slot] ?? { implementation: "", filePaths: [] };
    return {
      criterionNumber: n,
      criterion,
      implementation: impl.implementation,
      filePaths: impl.filePaths,
      testCaseIds: allCases.filter((c) => c.slots.includes(slot)).map((c) => c.id),
      caveats:
        slot === 2
          ? "The 10,000 bps total is enforced in the domain layer and inside the create transaction, not by a database trigger; direct SQL writes could bypass it (see follow-up fu-db-weight-trigger)."
          : slot === 5
            ? "Assignment recording is exercised via the repository; the edge worker's hashing/bucketing is implemented in wi-edge-assignment."
            : null,
    };
  });

  const commits: DevOutput["pullRequest"]["commits"] = [
    { message: "build(db): scaffold @optiflow/db package", filePaths: [P.packageJson, P.tsconfig, P.vitestConfig] },
    { message: "feat(db): add experiments schema and reversible migration 0001", filePaths: [P.schema, P.schemaIndex, P.migrationUp, P.migrationDown, P.migrate] },
    { message: "feat(db): add validation, lifecycle state machine and experiment repository", filePaths: [P.errors, P.validation, P.stateMachine, P.repository, P.client, P.index] },
    { message: "test(db): cover validation, lifecycle, repository and migrations", filePaths: [P.testHelpers, P.testValidation, P.testStateMachine, P.testRepository, P.testMigration] },
  ];

  const testCaseCount = tests.reduce((s, t) => s + t.cases.length, 0);
  const body = [
    "## Summary",
    `Implements \`${workItemId}\`: the Postgres data model for experiments, variants and sticky assignments, with a typed, project-scoped repository and a reversible migration. This is the foundation for the experiment API and edge assignment work items.`,
    "",
    "## Changes",
    "- New workspace package `@optiflow/db` (Drizzle ORM + node-postgres, zod validation).",
    "- Migration `0001_experiments` (+ rollback): `projects`, `experiments`, `variants`, `assignments`, enum `experiment_status`, CHECK constraints and indexes for every query path.",
    "- `ExperimentRepository`: transactional create, `getByKey`, keyset `listByProject`, optimistic-lock `transitionStatus`, idempotent `recordAssignment`.",
    "- Lifecycle state machine and typed domain errors with stable codes.",
    "- Minimal migration runner with advisory lock and `schema_migrations` ledger (`db:migrate` / `db:rollback`).",
    "",
    "## Testing",
    `- ${tests.length} test files, ${testCaseCount} cases (unit + integration against PGlite, a real Postgres engine; no Docker required).`,
    "- Every acceptance criterion maps to at least one named test case (see coverage table in the artifact).",
    "- `pnpm --filter @optiflow/db typecheck && pnpm --filter @optiflow/db test`",
    "",
    "## Risks",
    "- Weight-sum invariant is enforced in the application layer only (follow-up: deferred constraint trigger).",
    "- `assignments` will be the largest table; partitioning/retention is deferred until volume data exists.",
    "- Rollback drops all experiment data — only safe before customer data exists.",
    "",
    "## Checklist",
    "- [x] Tests added for every acceptance criterion",
    "- [x] Migration is reversible and additive",
    "- [x] No secrets committed; `DATABASE_URL` read from the environment",
    "- [x] All queries scoped by project id",
    "- [x] No breaking changes (new package)",
  ].join("\n");

  return {
    workItemId,
    summary:
      "Adds the @optiflow/db package: a normalized Postgres schema for projects, experiments, variants and sticky assignments, defined once in Drizzle and mirrored by a reversible SQL migration. A project-scoped ExperimentRepository enforces the experiment invariants (2-10 variants, one control, weights summing to 10,000 bps, legal lifecycle transitions with optimistic locking, idempotent assignments) and maps database errors to typed domain errors. Four vitest suites — unit tests for validation and the state machine, integration tests against PGlite for the repository and migrations — prove every acceptance criterion.",
    approach: {
      chosen:
        "Drizzle ORM table definitions as the typed source of truth, a hand-written SQL migration reviewed alongside them, zod validation at the repository boundary, and a small repository class over PgDatabase so the same code runs on node-postgres in production and PGlite in tests.",
      rationale:
        "Drizzle is already in the studio stack, emits plain SQL with no runtime engine (important for later reuse at the edge), and its inferred types remove drift between rows and domain objects. Explicit SQL migrations keep DDL reviewable in the PR, and PGlite gives real Postgres semantics (constraints, partial indexes, ON CONFLICT) in CI without Docker.",
      alternativesConsidered: [
        { option: "Prisma schema + prisma migrate", reasonRejected: "Heavier runtime/query engine that is awkward on edge runtimes, weaker support for partial unique indexes and CHECK constraints without raw SQL." },
        { option: "Mocked database in repository tests", reasonRejected: "Would not exercise constraints, ON CONFLICT or cursor ordering — exactly the behaviour the acceptance criteria are about." },
        { option: "drizzle-kit generated migrations", reasonRejected: "Requires journal metadata and a CLI step in CI; a 60-line runner with an advisory lock is simpler and explicit for a single initial migration." },
      ],
    },
    assumptions: [
      { id: "asm-postgres-15", assumption: "Production runs PostgreSQL 15+ (managed, e.g. Neon or RDS) so gen_random_uuid() is built in.", impactIfWrong: "On Postgres < 13 the pgcrypto extension must be enabled before migration 0001.", confidence: "high" },
      { id: "asm-pnpm-workspace", assumption: "The product repo is a pnpm workspace that includes packages/*.", impactIfWrong: "The package would need to be registered in pnpm-workspace.yaml.", confidence: "medium" },
      { id: "asm-unit-id-pseudonymous", assumption: "The edge worker supplies a pseudonymous unit id (hashed visitor id), never an email or raw user id.", impactIfWrong: "GDPR exposure in the assignments table; UnitIdSchema rejects obvious emails but cannot detect every identifier.", confidence: "high" },
      { id: "asm-project-from-auth", assumption: "The control API resolves projectId from the authenticated API key/session before calling the repository.", impactIfWrong: "Tenant isolation would depend on client-supplied ids; wi-experiment-api must enforce this.", confidence: "high" },
    ],
    traceability: {
      requirementIds: wi?.requirementIds.length ? [...wi.requirementIds] : [...DEFAULT_REQUIREMENTS],
      componentIds: [...comps],
      designRefIds: [],
      dependsOnWorkItemIds: wi ? [...wi.dependsOn] : [],
    },
    implementationPlan: [
      { id: "step-scaffold", order: 1, title: "Scaffold the package", description: "Create @optiflow/db with strict TS config, vitest config and scripts for build, test, migrate and rollback.", rationale: "A dedicated package lets the control API, stats engine and PR generator share one typed data layer.", filePaths: [P.packageJson, P.tsconfig, P.vitestConfig] },
      { id: "step-schema", order: 2, title: "Define tables and write migration 0001", description: "Model projects, experiments, variants and assignments in Drizzle, then write the equivalent forward and rollback SQL by hand.", rationale: "Constraints and indexes are designed once, reviewed as SQL, and mirrored in types; the rollback is written while the forward DDL is fresh.", filePaths: [P.schema, P.schemaIndex, P.migrationUp, P.migrationDown] },
      { id: "step-migrate-runner", order: 3, title: "Add the migration runner", description: "Implement migrate(up|down) with an advisory lock, per-migration transactions and a schema_migrations ledger.", rationale: "Makes deploys safe under concurrent starts and gives tests and CI the same code path as production.", filePaths: [P.migrate] },
      { id: "step-domain", order: 4, title: "Validation, errors and lifecycle", description: "Write zod input schemas, typed domain errors and the transition table.", rationale: "Pure logic first: it is unit-testable and the repository depends on it.", filePaths: [P.errors, P.validation, P.stateMachine] },
      { id: "step-repository", order: 5, title: "Implement the repository and client", description: "Transactional create, scoped reads, keyset pagination, optimistic-lock transitions, idempotent assignments; validated env config and pool timeouts.", rationale: "Encapsulates tenant scoping and concurrency control so API handlers cannot get them wrong.", filePaths: [P.repository, P.client, P.index] },
      { id: "step-tests", order: 6, title: "Write unit and integration tests", description: "Unit tests for validation and the state machine; PGlite integration tests for the repository, constraints and migrations.", rationale: "Proves each acceptance criterion against real Postgres semantics without Docker in CI.", filePaths: [P.testHelpers, P.testValidation, P.testStateMachine, P.testRepository, P.testMigration] },
    ],
    files,
    tests,
    acceptanceCriteriaCoverage,
    commands: [
      { id: "cmd-install", purpose: "install", command: "pnpm install --frozen-lockfile", workingDirectory: ".", expectedOutcome: "Lockfile updated in this PR installs cleanly; exit code 0." },
      { id: "cmd-typecheck", purpose: "typecheck", command: "pnpm --filter @optiflow/db typecheck", workingDirectory: ".", expectedOutcome: "tsc reports 0 errors under strict + noUncheckedIndexedAccess." },
      { id: "cmd-lint", purpose: "lint", command: "pnpm --filter @optiflow/db lint", workingDirectory: ".", expectedOutcome: "ESLint exits 0 with no warnings." },
      { id: "cmd-test", purpose: "test", command: "pnpm --filter @optiflow/db test", workingDirectory: ".", expectedOutcome: `4 test files and ${testCaseCount} tests pass; no network or Docker needed.` },
      { id: "cmd-build", purpose: "build", command: "pnpm --filter @optiflow/db build", workingDirectory: ".", expectedOutcome: "dist/ contains index.js, migrate.js and .d.ts files." },
      { id: "cmd-migrate", purpose: "migrate", command: "pnpm --filter @optiflow/db db:migrate", workingDirectory: ".", expectedOutcome: "Logs {\"event\":\"db.migrate\",\"direction\":\"up\",\"versions\":[\"0001_experiments\"]} on first run and an empty versions array afterwards." },
      { id: "cmd-rollback", purpose: "rollback", command: "pnpm --filter @optiflow/db db:rollback", workingDirectory: ".", expectedOutcome: "Logs versions [\"0001_experiments\"]; all experiment tables and the enum are dropped." },
    ],
    migrations: [
      {
        id: "mig-0001-experiments",
        path: P.migrationUp,
        rollbackPath: P.migrationDown,
        description: "Creates experiment_status enum and the projects, experiments, variants and assignments tables with constraints and indexes.",
        reversible: true,
        dataImpact: "Additive: new objects only, no existing data touched.",
        lockingRisk: "none",
        rollbackProcedure: "Run `pnpm --filter @optiflow/db db:rollback` (executes 0001_experiments.down.sql in a transaction). Drops all experiment, variant and assignment data — take a snapshot first once customers exist.",
      },
    ],
    configuration: [
      { name: "DATABASE_URL", purpose: "Postgres connection string for the control API and migration runner.", secret: true, required: true, defaultValue: null, example: null, componentIds: componentsFor(CONTROL_API, DB) },
      { name: "DATABASE_POOL_MAX", purpose: "Maximum pooled connections per process (1-100).", secret: false, required: false, defaultValue: "10", example: "20", componentIds: componentsFor(CONTROL_API) },
      { name: "DATABASE_STATEMENT_TIMEOUT_MS", purpose: "Server-side statement timeout that bounds slow queries (100-60000 ms).", secret: false, required: false, defaultValue: "5000", example: "3000", componentIds: componentsFor(CONTROL_API) },
    ],
    dependencies: [
      { name: "drizzle-orm", versionRange: "^0.45.0", scope: "runtime", reason: "Typed SQL query builder with zero runtime engine; already used across the studio stack.", license: "Apache-2.0" },
      { name: "pg", versionRange: "^8.13.0", scope: "runtime", reason: "Mature node-postgres driver with pooling and statement_timeout support.", license: "MIT" },
      { name: "zod", versionRange: "^4.1.0", scope: "runtime", reason: "Boundary validation shared with the control API.", license: "MIT" },
      { name: "@electric-sql/pglite", versionRange: "^0.3.0", scope: "dev", reason: "In-process WASM Postgres for fast, Docker-free integration tests with real constraint semantics.", license: "Apache-2.0" },
      { name: "vitest", versionRange: "^3.2.0", scope: "dev", reason: "Studio-standard test runner with native ESM/TypeScript support.", license: "MIT" },
    ],
    securityConsiderations: [
      { id: "sec-tenant-isolation", category: "tenant_isolation", threat: "A caller reads or mutates another project's experiments by guessing ids or keys (IDOR).", mitigation: "Every repository query filters by projectId, including joins in recordAssignment; tests assert cross-project reads and writes fail.", filePaths: [P.repository, P.testRepository], residualRisk: "low" },
      { id: "sec-sql-injection", category: "injection", threat: "SQL injection through keys, names, cursors or payloads.", mitigation: "Only Drizzle's parameterized builders and bound parameters are used; the cursor is decoded, validated and bound as values, never interpolated.", filePaths: [P.repository, P.migrate], residualRisk: "low" },
      { id: "sec-input-validation", category: "input_validation", threat: "Oversized or malformed input (huge payloads, 10k variants) exhausting storage or edge memory.", mitigation: "zod limits: 2-10 variants, 16 KiB payload, bounded string lengths, page size clamped to 100.", filePaths: [P.validation, P.repository], residualRisk: "low" },
      { id: "sec-pii-unit-ids", category: "data_privacy", threat: "Raw emails or user ids stored as assignment units (GDPR/CCPA personal data).", mitigation: "UnitIdSchema restricts to opaque URL-safe ids ≤128 chars and rejects '@'; logs contain ids of experiments, never unit ids or payloads.", filePaths: [P.validation, P.schema], residualRisk: "medium" },
      { id: "sec-secrets", category: "secrets_management", threat: "Database credentials leaked via code, defaults or error messages.", mitigation: "DATABASE_URL has no default, is read only from the environment, and config errors report field names without echoing values.", filePaths: [P.client], residualRisk: "low" },
    ],
    performanceConsiderations: [
      { id: "perf-assignment-write", concern: "Assignment recording is on the edge hot path.", mitigation: "Single-row INSERT … ON CONFLICT on the composite PK (one index probe); the conflict path is one PK lookup.", budget: "p99 < 5 ms database time per assignment at 2k writes/s" },
      { id: "perf-keyset-pagination", concern: "Listing experiments must not degrade with project size.", mitigation: "Keyset pagination on (project_id, created_at DESC, id DESC) served by experiments_project_created_idx; no OFFSET.", budget: "p95 < 20 ms per page of 100" },
      { id: "perf-variant-fanout", concern: "Results queries group assignments by variant.", mitigation: "assignments_variant_idx supports per-variant counts without scanning other experiments.", budget: null },
    ],
    observability: [
      { id: "obs-experiment-created", type: "log", name: "experiment.created", description: "Info log after the create transaction commits; feeds the experiments-per-customer success metric.", fields: ["projectId", "experimentId", "variantCount"], filePaths: [P.repository] },
      { id: "obs-status-changed", type: "log", name: "experiment.status_changed", description: "Info log on every lifecycle transition, used for audit and time-to-ship-winner.", fields: ["projectId", "experimentId", "from", "to", "version"], filePaths: [P.repository] },
      { id: "obs-transition-conflict", type: "log", name: "experiment.transition_conflict", description: "Warn log when optimistic locking rejects a stale write; a spike indicates UI double-submits or racing automation.", fields: ["projectId", "experimentId", "expectedVersion", "to"], filePaths: [P.repository] },
      { id: "obs-migrate", type: "log", name: "db.migrate", description: "Structured JSON line per migration run (and db.migrate_failed on error) for deploy logs.", fields: ["direction", "versions"], filePaths: [P.migrate] },
    ],
    breakingChanges: [],
    rolloutPlan: {
      featureFlag: null,
      strategy: "Dark launch: the package and schema are additive and nothing reads them until wi-experiment-api ships, so no flag is needed. The migration runs as a pre-deploy step.",
      backwardsCompatible: true,
      steps: [
        "Merge after CI (typecheck, lint, tests) is green.",
        "Run `pnpm --filter @optiflow/db db:migrate` against staging; verify the four tables and indexes exist.",
        "Run the same command against production as a pre-deploy job (advisory lock prevents concurrent runs).",
        "Proceed with wi-experiment-api, which is the first consumer.",
      ],
      rollbackProcedure: "No consumers exist yet: revert the PR and run `db:rollback` (drops the new objects). Once customer data exists, prefer a forward-fix migration over rollback.",
      verificationSignals: [
        "db.migrate log shows versions [\"0001_experiments\"] exactly once per environment",
        "schema_migrations contains 0001_experiments in staging and production",
        "No db.migrate_failed events in deploy logs",
      ],
    },
    risks: [
      { id: "risk-weight-drift", risk: "Variant weights could stop summing to 10,000 bps if rows are written outside the repository.", likelihood: "low", impact: "high", mitigation: "Single write path through ExperimentRepository; follow-up adds a deferred constraint trigger." },
      { id: "risk-assignments-growth", risk: "The assignments table grows with traffic × experiments and may bloat.", likelihood: "medium", impact: "medium", mitigation: "Narrow rows and composite PK; partition by experiment or apply retention once volume is known." },
      { id: "risk-pglite-parity", risk: "PGlite behaviour could differ subtly from managed Postgres.", likelihood: "low", impact: "low", mitigation: "Only standard features are used; add a nightly Testcontainers run against the production major version." },
    ],
    followUps: [
      { id: "fu-db-weight-trigger", title: "Enforce weight sum in the database", type: "tech_debt", description: "Add a DEFERRABLE INITIALLY DEFERRED constraint trigger that checks per-experiment weight totals at commit.", priority: "p2" },
      { id: "fu-assignment-retention", title: "Assignment retention policy", type: "security", description: "Define GDPR-aligned retention (e.g. delete assignments 90 days after an experiment stops) and a scheduled purge job.", priority: "p1" },
      { id: "fu-metrics-instrumentation", title: "Query latency metrics", type: "operability", description: "Expose repository latency histograms via the control API's OpenTelemetry meter once wi-experiment-api provides one.", priority: "p2" },
      { id: "fu-testcontainers-nightly", title: "Nightly tests on real Postgres", type: "test", description: "Run the integration suite against the production Postgres major version with Testcontainers nightly.", priority: "p3" },
    ],
    upstreamIssues: wi
      ? []
      : [
          {
            role: "cto",
            reference: WI_DATA_MODEL,
            issue: "No work item was supplied, so acceptance criteria were derived from the architecture's data-model intent.",
            resolution: "Implemented the standard wi-data-model scope; the CTO should confirm the seven criteria listed in the coverage table.",
          },
        ],
    pullRequest: {
      branch: `feat/${workItemId}`,
      baseBranch: "main",
      title: "feat(db): add experiments, variants and assignments data model",
      body,
      labels: ["feature", "database", "migration", "needs-review"],
      reviewers: ["cto", "security_reviewer", "ceo"],
      draft: false,
      commits,
    },
    confidence: "high",
  };
}
