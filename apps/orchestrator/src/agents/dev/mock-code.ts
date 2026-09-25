/**
 * Complete file contents for the Dev agent's mock change set (OptiFlow AI, work item "wi-data-model").
 * Kept separate from mock.ts so the structured metadata stays readable.
 * Note: embedded code avoids backslashes; the few template literals are escaped.
 */

export const PACKAGE_JSON = `{
  "name": "@optiflow/db",
  "version": "0.1.0",
  "private": true,
  "type": "module",
  "main": "dist/index.js",
  "types": "dist/index.d.ts",
  "exports": {
    ".": { "types": "./dist/index.d.ts", "default": "./dist/index.js" }
  },
  "files": ["dist", "migrations"],
  "scripts": {
    "build": "tsc -p tsconfig.json",
    "typecheck": "tsc -p tsconfig.json --noEmit",
    "lint": "eslint src test",
    "test": "vitest run",
    "db:migrate": "node --env-file-if-exists=../../.env dist/migrate.js up",
    "db:rollback": "node --env-file-if-exists=../../.env dist/migrate.js down"
  },
  "dependencies": {
    "drizzle-orm": "^0.45.0",
    "pg": "^8.13.0",
    "zod": "^4.1.0"
  },
  "devDependencies": {
    "@electric-sql/pglite": "^0.3.0",
    "@types/node": "^22.10.0",
    "@types/pg": "^8.11.0",
    "typescript": "^5.7.0",
    "vitest": "^3.2.0"
  }
}
`;

export const TSCONFIG_JSON = `{
  "compilerOptions": {
    "target": "ES2022",
    "module": "NodeNext",
    "moduleResolution": "NodeNext",
    "strict": true,
    "noUncheckedIndexedAccess": true,
    "exactOptionalPropertyTypes": false,
    "declaration": true,
    "outDir": "dist",
    "rootDir": "src",
    "skipLibCheck": true
  },
  "include": ["src"]
}
`;

export const VITEST_CONFIG = `import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    environment: "node",
    // PGlite instances are in-process; parallel files are safe because each test creates its own instance.
    pool: "threads",
    testTimeout: 20_000,
  },
});
`;

export const SCHEMA_EXPERIMENTS = `import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

/** Lifecycle of an experiment. Transitions are enforced by src/state-machine.ts. */
export const experimentStatus = pgEnum("experiment_status", ["draft", "running", "paused", "stopped", "shipped"]);
export type ExperimentStatus = (typeof experimentStatus.enumValues)[number];

/** Tenant boundary: every experiment belongs to exactly one project. */
export const projects = pgTable("projects", {
  id: uuid("id").primaryKey().defaultRandom(),
  slug: text("slug").notNull().unique("projects_slug_uq"),
  name: text("name").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const experiments = pgTable(
  "experiments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    key: text("key").notNull(),
    name: text("name").notNull(),
    hypothesis: text("hypothesis").notNull(),
    status: experimentStatus("status").notNull().default("draft"),
    primaryMetricKey: text("primary_metric_key").notNull(),
    /** Share of eligible traffic enrolled, in basis points (10000 = 100%). */
    trafficAllocationBps: integer("traffic_allocation_bps").notNull().default(10000),
    /** Per-experiment hashing salt so bucketing is independent across experiments. */
    salt: text("salt").notNull(),
    /** Optimistic-concurrency token; incremented on every status change. */
    version: integer("version").notNull().default(1),
    startedAt: timestamp("started_at", { withTimezone: true }),
    stoppedAt: timestamp("stopped_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("experiments_project_key_uq").on(t.projectId, t.key),
    index("experiments_project_created_idx").on(t.projectId, t.createdAt.desc(), t.id.desc()),
    index("experiments_project_status_idx").on(t.projectId, t.status),
    check("experiments_traffic_allocation_ck", sql\`\${t.trafficAllocationBps} BETWEEN 1 AND 10000\`),
  ],
);

export const variants = pgTable(
  "variants",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    experimentId: uuid("experiment_id")
      .notNull()
      .references(() => experiments.id, { onDelete: "cascade" }),
    key: text("key").notNull(),
    name: text("name").notNull(),
    isControl: boolean("is_control").notNull().default(false),
    /** Traffic weight in basis points; weights of one experiment sum to 10000. */
    weightBps: integer("weight_bps").notNull(),
    /** Edge-rendering instructions for this variant (validated at the API boundary, max 16 KiB). */
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("variants_experiment_key_uq").on(t.experimentId, t.key),
    uniqueIndex("variants_one_control_uq").on(t.experimentId).where(sql\`\${t.isControl}\`),
    check("variants_weight_ck", sql\`\${t.weightBps} BETWEEN 0 AND 10000\`),
  ],
);

/**
 * Sticky assignment of a pseudonymous unit (visitor/user hash, never raw PII) to a variant.
 * The composite primary key makes recording an assignment idempotent.
 */
export const assignments = pgTable(
  "assignments",
  {
    experimentId: uuid("experiment_id")
      .notNull()
      .references(() => experiments.id, { onDelete: "cascade" }),
    unitId: text("unit_id").notNull(),
    variantId: uuid("variant_id")
      .notNull()
      .references(() => variants.id, { onDelete: "cascade" }),
    assignedAt: timestamp("assigned_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ name: "assignments_pk", columns: [t.experimentId, t.unitId] }),
    index("assignments_variant_idx").on(t.variantId),
    check("assignments_unit_id_length_ck", sql\`char_length(\${t.unitId}) BETWEEN 1 AND 128\`),
  ],
);

export type Project = typeof projects.$inferSelect;
export type Experiment = typeof experiments.$inferSelect;
export type Variant = typeof variants.$inferSelect;
export type Assignment = typeof assignments.$inferSelect;
`;

export const SCHEMA_INDEX = `export * from "./experiments.js";
`;

export const MIGRATION_UP = `-- 0001_experiments: projects, experiments, variants and sticky assignments.
-- Additive only (new objects), safe to run on a live database.

CREATE TYPE experiment_status AS ENUM ('draft', 'running', 'paused', 'stopped', 'shipped');

CREATE TABLE projects (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL,
  name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT projects_slug_uq UNIQUE (slug)
);

CREATE TABLE experiments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
  key text NOT NULL,
  name text NOT NULL,
  hypothesis text NOT NULL,
  status experiment_status NOT NULL DEFAULT 'draft',
  primary_metric_key text NOT NULL,
  traffic_allocation_bps integer NOT NULL DEFAULT 10000,
  salt text NOT NULL,
  version integer NOT NULL DEFAULT 1,
  started_at timestamptz,
  stopped_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT experiments_traffic_allocation_ck CHECK (traffic_allocation_bps BETWEEN 1 AND 10000)
);

CREATE UNIQUE INDEX experiments_project_key_uq ON experiments (project_id, key);
CREATE INDEX experiments_project_created_idx ON experiments (project_id, created_at DESC, id DESC);
CREATE INDEX experiments_project_status_idx ON experiments (project_id, status);

CREATE TABLE variants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  experiment_id uuid NOT NULL REFERENCES experiments (id) ON DELETE CASCADE,
  key text NOT NULL,
  name text NOT NULL,
  is_control boolean NOT NULL DEFAULT false,
  weight_bps integer NOT NULL,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT variants_weight_ck CHECK (weight_bps BETWEEN 0 AND 10000)
);

CREATE UNIQUE INDEX variants_experiment_key_uq ON variants (experiment_id, key);
CREATE UNIQUE INDEX variants_one_control_uq ON variants (experiment_id) WHERE is_control;

CREATE TABLE assignments (
  experiment_id uuid NOT NULL REFERENCES experiments (id) ON DELETE CASCADE,
  unit_id text NOT NULL,
  variant_id uuid NOT NULL REFERENCES variants (id) ON DELETE CASCADE,
  assigned_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT assignments_pk PRIMARY KEY (experiment_id, unit_id),
  CONSTRAINT assignments_unit_id_length_ck CHECK (char_length(unit_id) BETWEEN 1 AND 128)
);

CREATE INDEX assignments_variant_idx ON assignments (variant_id);
`;

export const MIGRATION_DOWN = `-- Rollback for 0001_experiments. Destroys all experiment data; take a backup first in production.
DROP TABLE IF EXISTS assignments;
DROP TABLE IF EXISTS variants;
DROP TABLE IF EXISTS experiments;
DROP TABLE IF EXISTS projects;
DROP TYPE IF EXISTS experiment_status;
`;

export const ERRORS = `import type { ZodError } from "zod";
import type { ExperimentStatus } from "./schema/experiments.js";

/** Base class for expected, caller-facing failures. \`code\` is stable and safe to expose via the API. */
export class DomainError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = new.target.name;
  }
}

export interface FieldIssue {
  path: string;
  message: string;
}

export class ValidationError extends DomainError {
  constructor(readonly issues: readonly FieldIssue[]) {
    super("validation_failed", "Input failed validation: " + issues.map((i) => i.path + " " + i.message).join("; "));
  }

  static fromZod(error: ZodError): ValidationError {
    return new ValidationError(error.issues.map((i) => ({ path: i.path.join(".") || "(root)", message: i.message })));
  }
}

export class NotFoundError extends DomainError {
  constructor(entity: string, id: string) {
    super("not_found", entity + " " + id + " was not found");
  }
}

export class ExperimentKeyConflictError extends DomainError {
  constructor(readonly projectId: string, readonly key: string) {
    super("experiment_key_conflict", "An experiment with key '" + key + "' already exists in this project");
  }
}

export class IllegalTransitionError extends DomainError {
  constructor(readonly from: ExperimentStatus, readonly to: ExperimentStatus) {
    super("illegal_transition", "Cannot move an experiment from '" + from + "' to '" + to + "'");
  }
}

export class ConcurrentModificationError extends DomainError {
  constructor(readonly experimentId: string, readonly expectedVersion: number) {
    super("concurrent_modification", "Experiment " + experimentId + " changed since version " + expectedVersion + "; reload and retry");
  }
}

export class AssignmentRejectedError extends DomainError {
  constructor(reason: string) {
    super("assignment_rejected", reason);
  }
}
`;

export const VALIDATION = `import { z } from "zod";

export const TOTAL_WEIGHT_BPS = 10_000;
export const MIN_VARIANTS = 2;
export const MAX_VARIANTS = 10;
export const MAX_PAYLOAD_BYTES = 16 * 1024;

/** Lowercase slug, 2-63 chars, starts with a letter or digit. Used in URLs, SDK calls and PR branch names. */
export const KEY_PATTERN = /^[a-z0-9][a-z0-9-]{1,62}$/;
const METRIC_KEY_PATTERN = /^[a-z][a-z0-9_.]{0,63}$/;
/** Pseudonymous unit ids only (hashes / opaque ids). Rejects whitespace and characters used in emails. */
const UNIT_ID_PATTERN = /^[A-Za-z0-9._:-]{1,128}$/;

export const KeySchema = z.string().regex(KEY_PATTERN, "must be a lowercase slug of 2-63 characters");
export const UnitIdSchema = z.string().regex(UNIT_ID_PATTERN, "must be an opaque id of 1-128 URL-safe characters");

const payloadBytes = (payload: Record<string, unknown>): number => new TextEncoder().encode(JSON.stringify(payload)).length;

export const VariantInputSchema = z.object({
  key: KeySchema,
  name: z.string().trim().min(1).max(120),
  isControl: z.boolean(),
  weightBps: z.number().int().min(0).max(TOTAL_WEIGHT_BPS),
  payload: z
    .record(z.string(), z.unknown())
    .default({})
    .refine((p) => payloadBytes(p) <= MAX_PAYLOAD_BYTES, { message: "payload must be at most 16 KiB" }),
});

export const CreateExperimentInputSchema = z
  .object({
    projectId: z.uuid(),
    key: KeySchema,
    name: z.string().trim().min(1).max(200),
    hypothesis: z.string().trim().min(10).max(2000),
    primaryMetricKey: z.string().regex(METRIC_KEY_PATTERN, "must be a lowercase metric key"),
    trafficAllocationBps: z.number().int().min(1).max(TOTAL_WEIGHT_BPS).default(TOTAL_WEIGHT_BPS),
    variants: z.array(VariantInputSchema).min(MIN_VARIANTS).max(MAX_VARIANTS),
  })
  .superRefine((input, ctx) => {
    const total = input.variants.reduce((sum, v) => sum + v.weightBps, 0);
    if (total !== TOTAL_WEIGHT_BPS) {
      ctx.addIssue({ code: "custom", path: ["variants"], message: "variant weights must sum to 10000 bps (got " + total + ")" });
    }
    const controls = input.variants.filter((v) => v.isControl).length;
    if (controls !== 1) {
      ctx.addIssue({ code: "custom", path: ["variants"], message: "exactly one variant must be the control (got " + controls + ")" });
    }
    const keys = new Set(input.variants.map((v) => v.key));
    if (keys.size !== input.variants.length) {
      ctx.addIssue({ code: "custom", path: ["variants"], message: "variant keys must be unique within an experiment" });
    }
  });

export type CreateExperimentInput = z.input<typeof CreateExperimentInputSchema>;
export type CreateExperimentData = z.output<typeof CreateExperimentInputSchema>;
`;

export const STATE_MACHINE = `import { IllegalTransitionError } from "./errors.js";
import type { ExperimentStatus } from "./schema/experiments.js";

/**
 * Allowed lifecycle transitions. 'shipped' is terminal: the winner was merged via PR.
 * Stopped experiments cannot restart, which protects the validity of sequential statistics.
 */
export const ALLOWED_TRANSITIONS: Readonly<Record<ExperimentStatus, readonly ExperimentStatus[]>> = {
  draft: ["running"],
  running: ["paused", "stopped"],
  paused: ["running", "stopped"],
  stopped: ["shipped"],
  shipped: [],
};

export function canTransition(from: ExperimentStatus, to: ExperimentStatus): boolean {
  return ALLOWED_TRANSITIONS[from].includes(to);
}

export function assertTransition(from: ExperimentStatus, to: ExperimentStatus): void {
  if (!canTransition(from, to)) throw new IllegalTransitionError(from, to);
}
`;

export const REPOSITORY = `import { randomBytes } from "node:crypto";
import { and, asc, desc, eq, lt, or, sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import {
  AssignmentRejectedError,
  ConcurrentModificationError,
  ExperimentKeyConflictError,
  NotFoundError,
  ValidationError,
} from "../errors.js";
import * as schema from "../schema/index.js";
import { assignments, experiments, variants, type Experiment, type ExperimentStatus, type Variant } from "../schema/index.js";
import { assertTransition } from "../state-machine.js";
import { CreateExperimentInputSchema, UnitIdSchema, type CreateExperimentInput } from "../validation/experiment.js";

export type Database = PgDatabase<PgQueryResultHKT, typeof schema>;

export interface Logger {
  info(fields: Record<string, unknown>, message: string): void;
  warn(fields: Record<string, unknown>, message: string): void;
}

const noopLogger: Logger = { info: () => undefined, warn: () => undefined };

export interface ExperimentWithVariants extends Experiment {
  variants: Variant[];
}

export interface Page<T> {
  items: T[];
  nextCursor: string | null;
}

export interface ListOptions {
  limit?: number;
  cursor?: string | null;
  status?: ExperimentStatus;
}

export interface RecordAssignmentInput {
  projectId: string;
  experimentId: string;
  unitId: string;
  variantId: string;
}

const DEFAULT_PAGE_SIZE = 25;
const MAX_PAGE_SIZE = 100;
const PG_UNIQUE_VIOLATION = "23505";

interface PgErrorLike {
  code?: string;
  constraint?: string;
  constraint_name?: string;
  cause?: unknown;
}

/** Drizzle wraps driver errors; inspect the error and its cause chain for a unique violation on a named constraint. */
function isUniqueViolation(err: unknown, constraint: string): boolean {
  let current: unknown = err;
  for (let depth = 0; depth < 3 && current && typeof current === "object"; depth++) {
    const e = current as PgErrorLike;
    if (e.code === PG_UNIQUE_VIOLATION && (e.constraint ?? e.constraint_name) === constraint) return true;
    current = e.cause;
  }
  return false;
}

interface Cursor {
  createdAt: string;
  id: string;
}

function encodeCursor(row: Experiment): string {
  const cursor: Cursor = { createdAt: row.createdAt.toISOString(), id: row.id };
  return Buffer.from(JSON.stringify(cursor), "utf8").toString("base64url");
}

function decodeCursor(raw: string): Cursor {
  try {
    const parsed = JSON.parse(Buffer.from(raw, "base64url").toString("utf8")) as Partial<Cursor>;
    if (typeof parsed.createdAt === "string" && typeof parsed.id === "string" && !Number.isNaN(Date.parse(parsed.createdAt))) {
      return { createdAt: parsed.createdAt, id: parsed.id };
    }
  } catch {
    // fall through to the validation error below
  }
  throw new ValidationError([{ path: "cursor", message: "is malformed" }]);
}

/**
 * Typed data access for experiments. Every method is scoped by projectId (tenant isolation);
 * callers must resolve projectId from the authenticated principal, never from request input alone.
 */
export class ExperimentRepository {
  constructor(
    private readonly db: Database,
    private readonly logger: Logger = noopLogger,
  ) {}

  async create(input: CreateExperimentInput): Promise<ExperimentWithVariants> {
    const parsed = CreateExperimentInputSchema.safeParse(input);
    if (!parsed.success) throw ValidationError.fromZod(parsed.error);
    const data = parsed.data;
    try {
      const created = await this.db.transaction(async (tx) => {
        const [experiment] = await tx
          .insert(experiments)
          .values({
            projectId: data.projectId,
            key: data.key,
            name: data.name,
            hypothesis: data.hypothesis,
            primaryMetricKey: data.primaryMetricKey,
            trafficAllocationBps: data.trafficAllocationBps,
            salt: randomBytes(16).toString("hex"),
          })
          .returning();
        if (!experiment) throw new Error("insert into experiments returned no row");
        const rows = await tx
          .insert(variants)
          .values(data.variants.map((v) => ({ ...v, experimentId: experiment.id })))
          .returning();
        return { ...experiment, variants: rows.sort((a, b) => a.key.localeCompare(b.key)) };
      });
      this.logger.info(
        { event: "experiment.created", projectId: created.projectId, experimentId: created.id, variantCount: created.variants.length },
        "experiment created",
      );
      return created;
    } catch (err) {
      if (isUniqueViolation(err, "experiments_project_key_uq")) throw new ExperimentKeyConflictError(data.projectId, data.key);
      throw err;
    }
  }

  async getByKey(projectId: string, key: string): Promise<ExperimentWithVariants | null> {
    const [experiment] = await this.db
      .select()
      .from(experiments)
      .where(and(eq(experiments.projectId, projectId), eq(experiments.key, key)))
      .limit(1);
    if (!experiment) return null;
    const rows = await this.db.select().from(variants).where(eq(variants.experimentId, experiment.id)).orderBy(asc(variants.key));
    return { ...experiment, variants: rows };
  }

  /** Keyset pagination, newest first. Stable under concurrent inserts; O(limit) per page via experiments_project_created_idx. */
  async listByProject(projectId: string, options: ListOptions = {}): Promise<Page<Experiment>> {
    const limit = Math.min(Math.max(Math.trunc(options.limit ?? DEFAULT_PAGE_SIZE), 1), MAX_PAGE_SIZE);
    const cursor = options.cursor ? decodeCursor(options.cursor) : null;
    const conditions = [eq(experiments.projectId, projectId)];
    if (options.status) conditions.push(eq(experiments.status, options.status));
    if (cursor) {
      const createdAt = new Date(cursor.createdAt);
      const after = or(lt(experiments.createdAt, createdAt), and(eq(experiments.createdAt, createdAt), lt(experiments.id, cursor.id)));
      if (after) conditions.push(after);
    }
    const rows = await this.db
      .select()
      .from(experiments)
      .where(and(...conditions))
      .orderBy(desc(experiments.createdAt), desc(experiments.id))
      .limit(limit + 1);
    const items = rows.slice(0, limit);
    const last = items.at(-1);
    return { items, nextCursor: rows.length > limit && last ? encodeCursor(last) : null };
  }

  /** Optimistic concurrency: succeeds only if the row still has expectedVersion. */
  async transitionStatus(projectId: string, experimentId: string, to: ExperimentStatus, expectedVersion: number): Promise<Experiment> {
    const [current] = await this.db
      .select({ status: experiments.status })
      .from(experiments)
      .where(and(eq(experiments.id, experimentId), eq(experiments.projectId, projectId)))
      .limit(1);
    if (!current) throw new NotFoundError("experiment", experimentId);
    assertTransition(current.status, to);

    const [updated] = await this.db
      .update(experiments)
      .set({
        status: to,
        version: sql\`\${experiments.version} + 1\`,
        updatedAt: sql\`now()\`,
        startedAt: to === "running" ? sql\`coalesce(\${experiments.startedAt}, now())\` : experiments.startedAt,
        stoppedAt: to === "stopped" ? sql\`now()\` : experiments.stoppedAt,
      })
      .where(
        and(
          eq(experiments.id, experimentId),
          eq(experiments.projectId, projectId),
          eq(experiments.status, current.status),
          eq(experiments.version, expectedVersion),
        ),
      )
      .returning();
    if (!updated) {
      this.logger.warn({ event: "experiment.transition_conflict", projectId, experimentId, expectedVersion, to }, "stale experiment version");
      throw new ConcurrentModificationError(experimentId, expectedVersion);
    }
    this.logger.info(
      { event: "experiment.status_changed", projectId, experimentId, from: current.status, to, version: updated.version },
      "experiment status changed",
    );
    return updated;
  }

  /**
   * Idempotent, sticky assignment: the first recorded variant for (experiment, unit) wins and is
   * returned on every retry, even if a different variant is proposed later.
   */
  async recordAssignment(input: RecordAssignmentInput): Promise<{ variantId: string; created: boolean }> {
    const unit = UnitIdSchema.safeParse(input.unitId);
    if (!unit.success) throw ValidationError.fromZod(unit.error);

    const [target] = await this.db
      .select({ status: experiments.status })
      .from(variants)
      .innerJoin(experiments, eq(variants.experimentId, experiments.id))
      .where(
        and(eq(variants.id, input.variantId), eq(variants.experimentId, input.experimentId), eq(experiments.projectId, input.projectId)),
      )
      .limit(1);
    if (!target) throw new AssignmentRejectedError("variant does not belong to this experiment/project");
    if (target.status !== "running") throw new AssignmentRejectedError("experiment is not running (status: " + target.status + ")");

    const [inserted] = await this.db
      .insert(assignments)
      .values({ experimentId: input.experimentId, unitId: unit.data, variantId: input.variantId })
      .onConflictDoNothing({ target: [assignments.experimentId, assignments.unitId] })
      .returning({ variantId: assignments.variantId });
    if (inserted) return { variantId: inserted.variantId, created: true };

    const [existing] = await this.db
      .select({ variantId: assignments.variantId })
      .from(assignments)
      .where(and(eq(assignments.experimentId, input.experimentId), eq(assignments.unitId, unit.data)))
      .limit(1);
    if (!existing) throw new Error("assignment conflict reported but no existing row found");
    return { variantId: existing.variantId, created: false };
  }
}
`;

export const CLIENT = `import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { z } from "zod";
import * as schema from "./schema/index.js";

const EnvSchema = z.object({
  DATABASE_URL: z
    .string()
    .regex(/^postgres(ql)?:[/][/]/, "must be a postgres:// or postgresql:// connection string"),
  DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(100).default(10),
  DATABASE_STATEMENT_TIMEOUT_MS: z.coerce.number().int().min(100).max(60_000).default(5_000),
});

export type DatabaseEnv = z.infer<typeof EnvSchema>;

/** Parses database configuration once at startup; fails fast with a message that never echoes the URL. */
export function loadDatabaseEnv(env: NodeJS.ProcessEnv = process.env): DatabaseEnv {
  const parsed = EnvSchema.safeParse(env);
  if (!parsed.success) {
    const fields = parsed.error.issues.map((i) => i.path.join(".") + ": " + i.message).join("; ");
    throw new Error("Invalid database configuration: " + fields);
  }
  return parsed.data;
}

export function createDatabase(env: NodeJS.ProcessEnv = process.env) {
  const config = loadDatabaseEnv(env);
  const pool = new Pool({
    connectionString: config.DATABASE_URL,
    max: config.DATABASE_POOL_MAX,
    statement_timeout: config.DATABASE_STATEMENT_TIMEOUT_MS,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
  });
  return { db: drizzle(pool, { schema }), pool };
}
`;

export const MIGRATE = `import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

/** Minimal client surface so the runner works with pg (production) and PGlite (tests). */
export interface MigrationClient {
  exec(sqlText: string): Promise<unknown>;
  query<T>(sqlText: string, params?: unknown[]): Promise<{ rows: T[] }>;
}

export const MIGRATIONS_DIR = fileURLToPath(new URL("../migrations/", import.meta.url));
const ADVISORY_LOCK_ID = 727_274_001;

async function forwardMigrations(dir: string): Promise<string[]> {
  return (await readdir(dir)).filter((f) => f.endsWith(".sql") && !f.endsWith(".down.sql")).sort();
}

/**
 * Applies pending migrations ("up") or rolls back the latest one ("down"), each in its own
 * transaction, serialized across concurrent deploys by an advisory lock. Returns affected versions.
 */
export async function migrate(client: MigrationClient, direction: "up" | "down", dir: string = MIGRATIONS_DIR): Promise<string[]> {
  await client.query("SELECT pg_advisory_lock($1)", [ADVISORY_LOCK_ID]);
  try {
    await client.exec(
      "CREATE TABLE IF NOT EXISTS schema_migrations (version text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())",
    );
    const applied = (await client.query<{ version: string }>("SELECT version FROM schema_migrations ORDER BY version")).rows.map(
      (r) => r.version,
    );
    const done: string[] = [];
    if (direction === "up") {
      for (const file of await forwardMigrations(dir)) {
        const version = file.slice(0, -".sql".length);
        if (applied.includes(version)) continue;
        const body = await readFile(join(dir, file), "utf8");
        await client.exec("BEGIN");
        try {
          await client.exec(body);
          await client.query("INSERT INTO schema_migrations (version) VALUES ($1)", [version]);
          await client.exec("COMMIT");
        } catch (err) {
          await client.exec("ROLLBACK");
          throw err;
        }
        done.push(version);
      }
    } else {
      const latest = applied.at(-1);
      if (latest) {
        const body = await readFile(join(dir, latest + ".down.sql"), "utf8");
        await client.exec("BEGIN");
        try {
          await client.exec(body);
          await client.query("DELETE FROM schema_migrations WHERE version = $1", [latest]);
          await client.exec("COMMIT");
        } catch (err) {
          await client.exec("ROLLBACK");
          throw err;
        }
        done.push(latest);
      }
    }
    return done;
  } finally {
    await client.query("SELECT pg_advisory_unlock($1)", [ADVISORY_LOCK_ID]);
  }
}

/** CLI: node dist/migrate.js up|down (reads DATABASE_URL). */
async function main(): Promise<void> {
  const direction = process.argv[2];
  if (direction !== "up" && direction !== "down") throw new Error("usage: migrate.js up|down");
  const { createDatabase } = await import("./client.js");
  const { pool } = createDatabase();
  const conn = await pool.connect();
  try {
    const client: MigrationClient = {
      exec: (text) => conn.query(text),
      query: async <T>(text: string, params?: unknown[]) => ({ rows: (await conn.query(text, params)).rows as T[] }),
    };
    const versions = await migrate(client, direction);
    console.log(JSON.stringify({ event: "db.migrate", direction, versions }));
  } finally {
    conn.release();
    await pool.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err: unknown) => {
    console.error(JSON.stringify({ event: "db.migrate_failed", message: err instanceof Error ? err.message : String(err) }));
    process.exitCode = 1;
  });
}
`;

export const INDEX = `export * from "./schema/index.js";
export * from "./errors.js";
export * from "./state-machine.js";
export * from "./validation/experiment.js";
export { ExperimentRepository } from "./repositories/experiment-repository.js";
export type {
  Database,
  ExperimentWithVariants,
  ListOptions,
  Logger,
  Page,
  RecordAssignmentInput,
} from "./repositories/experiment-repository.js";
export { createDatabase, loadDatabaseEnv, type DatabaseEnv } from "./client.js";
export { migrate, type MigrationClient } from "./migrate.js";
`;

// ─── Tests ────────────────────────────────────────────────────────────────────

export const TEST_HELPERS = `import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "../src/migrate.js";
import * as schema from "../src/schema/index.js";

/** A fresh, fully migrated in-process Postgres per test: real SQL semantics, no Docker, no shared state. */
export async function createTestDatabase() {
  const client = new PGlite();
  await migrate(client, "up");
  const db = drizzle(client, { schema });
  return { client, db };
}

export function twoVariantInput(projectId: string, key = "checkout-cta") {
  return {
    projectId,
    key,
    name: "Checkout CTA copy",
    hypothesis: "A benefit-led CTA increases checkout starts by at least 3%",
    primaryMetricKey: "checkout.started",
    variants: [
      { key: "control", name: "Control", isControl: true, weightBps: 5000 },
      { key: "benefit-led", name: "Benefit-led copy", isControl: false, weightBps: 5000, payload: { selector: "#cta", text: "Start saving" } },
    ],
  };
}
`;

export const TEST_VALIDATION = `import { describe, expect, it } from "vitest";
import { CreateExperimentInputSchema, KeySchema, UnitIdSchema } from "../src/validation/experiment.js";

const PROJECT_ID = "5b1f7f3e-9a52-4c1e-8f0b-2d7c1e0a4b11";

const base = {
  projectId: PROJECT_ID,
  key: "pricing-page-hero",
  name: "Pricing hero",
  hypothesis: "Showing annual savings raises plan upgrades",
  primaryMetricKey: "plan.upgraded",
  variants: [
    { key: "control", name: "Control", isControl: true, weightBps: 5000 },
    { key: "annual-savings", name: "Annual savings", isControl: false, weightBps: 5000 },
  ],
};

describe("CreateExperimentInputSchema", () => {
  it("accepts two variants whose weights sum to 10000 bps with exactly one control", () => {
    const result = CreateExperimentInputSchema.safeParse(base);
    expect(result.success).toBe(true);
    expect(result.data?.trafficAllocationBps).toBe(10000);
  });

  it("rejects variant weights that do not sum to 10000 bps", () => {
    const input = { ...base, variants: [{ ...base.variants[0]!, weightBps: 5000 }, { ...base.variants[1]!, weightBps: 4999 }] };
    const result = CreateExperimentInputSchema.safeParse(input);
    expect(result.success).toBe(false);
    expect(result.error?.issues.map((i) => i.message)).toContain("variant weights must sum to 10000 bps (got 9999)");
  });

  it("rejects zero or multiple control variants", () => {
    const none = { ...base, variants: base.variants.map((v) => ({ ...v, isControl: false })) };
    const both = { ...base, variants: base.variants.map((v) => ({ ...v, isControl: true })) };
    expect(CreateExperimentInputSchema.safeParse(none).success).toBe(false);
    expect(CreateExperimentInputSchema.safeParse(both).success).toBe(false);
  });

  it("rejects fewer than 2 and more than 10 variants", () => {
    const one = { ...base, variants: [{ ...base.variants[0]!, weightBps: 10000 }] };
    const eleven = {
      ...base,
      variants: Array.from({ length: 11 }, (_, i) => ({ key: "v-" + i, name: "V" + i, isControl: i === 0, weightBps: i === 0 ? 1000 : 900 })),
    };
    expect(CreateExperimentInputSchema.safeParse(one).success).toBe(false);
    expect(CreateExperimentInputSchema.safeParse(eleven).success).toBe(false);
  });

  it("rejects duplicate variant keys", () => {
    const input = { ...base, variants: [base.variants[0]!, { ...base.variants[1]!, key: "control" }] };
    expect(CreateExperimentInputSchema.safeParse(input).success).toBe(false);
  });

  it("rejects variant payloads larger than 16 KiB", () => {
    const big = { html: "x".repeat(17 * 1024) };
    const input = { ...base, variants: [base.variants[0]!, { ...base.variants[1]!, payload: big }] };
    expect(CreateExperimentInputSchema.safeParse(input).success).toBe(false);
  });
});

describe("KeySchema", () => {
  it("accepts lowercase slugs between 2 and 63 characters", () => {
    for (const key of ["ab", "checkout-cta", "a1-b2-c3", "x".repeat(63)]) expect(KeySchema.safeParse(key).success).toBe(true);
  });

  it("rejects keys with uppercase, spaces, leading hyphens or more than 63 characters", () => {
    for (const key of ["Checkout", "has space", "-leading", "a", "x".repeat(64), "under_score"]) {
      expect(KeySchema.safeParse(key).success).toBe(false);
    }
  });
});

describe("UnitIdSchema", () => {
  it("rejects unit ids that look like raw emails or exceed 128 characters", () => {
    expect(UnitIdSchema.safeParse("jane@example.com").success).toBe(false);
    expect(UnitIdSchema.safeParse("u".repeat(129)).success).toBe(false);
    expect(UnitIdSchema.safeParse("anon:7f3a9c2e41").success).toBe(true);
  });
});
`;

export const TEST_STATE_MACHINE = `import { describe, expect, it } from "vitest";
import { IllegalTransitionError } from "../src/errors.js";
import { experimentStatus, type ExperimentStatus } from "../src/schema/experiments.js";
import { ALLOWED_TRANSITIONS, assertTransition, canTransition } from "../src/state-machine.js";

const ALL: readonly ExperimentStatus[] = experimentStatus.enumValues;
const LEGAL: Array<[ExperimentStatus, ExperimentStatus]> = [
  ["draft", "running"],
  ["running", "paused"],
  ["running", "stopped"],
  ["paused", "running"],
  ["paused", "stopped"],
  ["stopped", "shipped"],
];

describe("experiment state machine", () => {
  it("allows exactly the documented lifecycle transitions", () => {
    for (const from of ALL) {
      for (const to of ALL) {
        const expected = LEGAL.some(([f, t]) => f === from && t === to);
        expect(canTransition(from, to), from + " -> " + to).toBe(expected);
      }
    }
  });

  it("throws IllegalTransitionError with a stable code for illegal transitions", () => {
    expect(() => assertTransition("stopped", "running")).toThrow(IllegalTransitionError);
    try {
      assertTransition("draft", "shipped");
    } catch (err) {
      expect(err).toBeInstanceOf(IllegalTransitionError);
      expect((err as IllegalTransitionError).code).toBe("illegal_transition");
    }
  });

  it("treats shipped as terminal", () => {
    expect(ALLOWED_TRANSITIONS.shipped).toEqual([]);
  });
});
`;

export const TEST_REPOSITORY = `import type { PGlite } from "@electric-sql/pglite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  AssignmentRejectedError,
  ConcurrentModificationError,
  ExperimentKeyConflictError,
  IllegalTransitionError,
  ValidationError,
} from "../src/errors.js";
import { ExperimentRepository } from "../src/repositories/experiment-repository.js";
import { experiments, projects } from "../src/schema/index.js";
import { createTestDatabase, twoVariantInput } from "./helpers.js";

let client: PGlite;
let repo: ExperimentRepository;
let projectA: string;
let projectB: string;
let countExperiments: () => Promise<number>;

beforeEach(async () => {
  const t = await createTestDatabase();
  client = t.client;
  repo = new ExperimentRepository(t.db);
  const rows = await t.db
    .insert(projects)
    .values([
      { slug: "acme", name: "Acme" },
      { slug: "globex", name: "Globex" },
    ])
    .returning();
  projectA = rows[0]!.id;
  projectB = rows[1]!.id;
  countExperiments = async () => (await t.db.select().from(experiments)).length;
});

afterEach(async () => {
  await client.close();
});

describe("ExperimentRepository.create", () => {
  it("persists an experiment with its variants in one transaction", async () => {
    const created = await repo.create(twoVariantInput(projectA));
    expect(created.status).toBe("draft");
    expect(created.version).toBe(1);
    expect(created.salt).toMatch(/^[0-9a-f]{32}$/);
    expect(created.variants.map((v) => v.key)).toEqual(["benefit-led", "control"]);
    expect(created.variants.reduce((s, v) => s + v.weightBps, 0)).toBe(10000);
  });

  it("rejects invalid input before writing anything", async () => {
    const input = twoVariantInput(projectA);
    input.variants[1]!.weightBps = 4000;
    await expect(repo.create(input)).rejects.toBeInstanceOf(ValidationError);
    expect(await countExperiments()).toBe(0);
  });

  it("enforces unique experiment keys per project but allows the same key in another project", async () => {
    await repo.create(twoVariantInput(projectA));
    await expect(repo.create(twoVariantInput(projectA))).rejects.toBeInstanceOf(ExperimentKeyConflictError);
    await expect(repo.create(twoVariantInput(projectB))).resolves.toMatchObject({ projectId: projectB });
    expect(await countExperiments()).toBe(2);
  });
});

describe("ExperimentRepository.transitionStatus", () => {
  it("moves draft to running, stamps startedAt and increments version", async () => {
    const e = await repo.create(twoVariantInput(projectA));
    const running = await repo.transitionStatus(projectA, e.id, "running", 1);
    expect(running.status).toBe("running");
    expect(running.version).toBe(2);
    expect(running.startedAt).toBeInstanceOf(Date);
  });

  it("rejects illegal transitions without changing the row", async () => {
    const e = await repo.create(twoVariantInput(projectA));
    await expect(repo.transitionStatus(projectA, e.id, "shipped", 1)).rejects.toBeInstanceOf(IllegalTransitionError);
    expect((await repo.getByKey(projectA, e.key))?.status).toBe("draft");
  });

  it("detects concurrent modification through a stale version", async () => {
    const e = await repo.create(twoVariantInput(projectA));
    await repo.transitionStatus(projectA, e.id, "running", 1);
    await expect(repo.transitionStatus(projectA, e.id, "paused", 1)).rejects.toBeInstanceOf(ConcurrentModificationError);
  });
});

describe("ExperimentRepository.recordAssignment", () => {
  it("is idempotent and keeps the first assigned variant for a unit", async () => {
    const e = await repo.create(twoVariantInput(projectA));
    await repo.transitionStatus(projectA, e.id, "running", 1);
    const [first, second] = e.variants;
    const a = await repo.recordAssignment({ projectId: projectA, experimentId: e.id, unitId: "anon:7f3a9c2e41", variantId: first!.id });
    const b = await repo.recordAssignment({ projectId: projectA, experimentId: e.id, unitId: "anon:7f3a9c2e41", variantId: second!.id });
    expect(a).toEqual({ variantId: first!.id, created: true });
    expect(b).toEqual({ variantId: first!.id, created: false });
  });

  it("rejects assignments to experiments that are not running or belong to another project", async () => {
    const e = await repo.create(twoVariantInput(projectA));
    const variantId = e.variants[0]!.id;
    await expect(
      repo.recordAssignment({ projectId: projectA, experimentId: e.id, unitId: "anon:1", variantId }),
    ).rejects.toBeInstanceOf(AssignmentRejectedError);
    await repo.transitionStatus(projectA, e.id, "running", 1);
    await expect(
      repo.recordAssignment({ projectId: projectB, experimentId: e.id, unitId: "anon:1", variantId }),
    ).rejects.toBeInstanceOf(AssignmentRejectedError);
  });
});

describe("ExperimentRepository.listByProject", () => {
  it("paginates newest first with a stable cursor and no duplicates", async () => {
    for (let i = 0; i < 5; i++) await repo.create(twoVariantInput(projectA, "exp-" + i));
    const page1 = await repo.listByProject(projectA, { limit: 2 });
    const page2 = await repo.listByProject(projectA, { limit: 2, cursor: page1.nextCursor });
    const page3 = await repo.listByProject(projectA, { limit: 2, cursor: page2.nextCursor });
    const keys = [...page1.items, ...page2.items, ...page3.items].map((e) => e.key);
    expect(new Set(keys).size).toBe(5);
    expect(page3.nextCursor).toBeNull();
  });

  it("never returns experiments from another project", async () => {
    await repo.create(twoVariantInput(projectA, "only-in-a"));
    const page = await repo.listByProject(projectB);
    expect(page.items).toEqual([]);
    expect(await repo.getByKey(projectB, "only-in-a")).toBeNull();
  });

  it("rejects a malformed cursor with a validation error", async () => {
    await expect(repo.listByProject(projectA, { cursor: "not-a-cursor" })).rejects.toBeInstanceOf(ValidationError);
  });
});

describe("database constraints", () => {
  it("enforces one control per experiment and weight bounds at the database level", async () => {
    const e = await repo.create(twoVariantInput(projectA));
    await expect(
      client.query("INSERT INTO variants (experiment_id, key, name, is_control, weight_bps) VALUES ($1, 'second-control', 'X', true, 0)", [e.id]),
    ).rejects.toThrow(/variants_one_control_uq/);
    await expect(
      client.query("INSERT INTO variants (experiment_id, key, name, is_control, weight_bps) VALUES ($1, 'too-heavy', 'Y', false, 10001)", [e.id]),
    ).rejects.toThrow(/variants_weight_ck/);
  });

  it("cascades deletes from project to experiments, variants and assignments", async () => {
    const e = await repo.create(twoVariantInput(projectA));
    await client.query("DELETE FROM projects WHERE id = $1", [projectA]);
    const t = await client.query<{ n: number }>("SELECT count(*)::int AS n FROM variants WHERE experiment_id = $1", [e.id]);
    expect(t.rows[0]?.n).toBe(0);
    expect(await countExperiments()).toBe(0);
  });
});
`;

export const TEST_MIGRATION = `import { PGlite } from "@electric-sql/pglite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { migrate } from "../src/migrate.js";

const TABLES = ["assignments", "experiments", "projects", "variants"];

let client: PGlite;

async function tables(): Promise<string[]> {
  const r = await client.query<{ table_name: string }>(
    "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_name <> 'schema_migrations' ORDER BY table_name",
  );
  return r.rows.map((row) => row.table_name);
}

beforeEach(() => {
  client = new PGlite();
});

afterEach(async () => {
  await client.close();
});

describe("0001_experiments migration", () => {
  it("creates the four tables with their indexes and records the version", async () => {
    expect(await migrate(client, "up")).toEqual(["0001_experiments"]);
    expect(await tables()).toEqual(TABLES);
    const idx = await client.query<{ indexname: string }>("SELECT indexname FROM pg_indexes WHERE schemaname = 'public' ORDER BY indexname");
    expect(idx.rows.map((r) => r.indexname)).toEqual(
      expect.arrayContaining([
        "assignments_pk",
        "assignments_variant_idx",
        "experiments_project_created_idx",
        "experiments_project_key_uq",
        "experiments_project_status_idx",
        "variants_experiment_key_uq",
        "variants_one_control_uq",
      ]),
    );
  });

  it("is a no-op when re-run", async () => {
    await migrate(client, "up");
    expect(await migrate(client, "up")).toEqual([]);
  });

  it("rolls back cleanly and can be re-applied", async () => {
    await migrate(client, "up");
    expect(await migrate(client, "down")).toEqual(["0001_experiments"]);
    expect(await tables()).toEqual([]);
    const types = await client.query<{ typname: string }>("SELECT typname FROM pg_type WHERE typname = 'experiment_status'");
    expect(types.rows).toEqual([]);
    expect(await migrate(client, "up")).toEqual(["0001_experiments"]);
    expect(await tables()).toEqual(TABLES);
  });
});
`;
