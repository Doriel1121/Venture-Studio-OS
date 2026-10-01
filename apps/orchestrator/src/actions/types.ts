import type { z } from "zod";
import type { AgentRole, AssetKind, AutonomyMode, ChangeKind, IntegrationId, ToolCategory, ToolRisk } from "@vsos/shared";

/**
 * The action layer's contract.
 *
 * Design rule: language models never call tools. Agents produce validated artifacts; deterministic code
 * derives tool inputs from them (`AgentDefinition.actions`), and every call passes the ActionGateway:
 * schema validation → kill switch → role allowlist → guards → dynamic risk → autonomy policy →
 * (CEO approval) → idempotent execution → audit trail → trust ledger.
 */

export interface CredentialSpec {
  key: string;
  label: string;
  secret: boolean;
  required: boolean;
  /** Where to create it and which scopes/permissions to grant. Shown in the dashboard and docs/INTEGRATIONS.md. */
  help: string;
  /** Studio-wide environment variable used when no connection is stored in the vault. */
  env?: string;
  /** Optional format check (e.g. /^ghp_|^github_pat_/). */
  pattern?: RegExp;
}

export interface IntegrationDefinition {
  id: IntegrationId;
  name: string;
  description: string;
  /** The roadmap phase in which the live adapter lands (tools stay mock-only until then). */
  livePhase: number;
  credentials: CredentialSpec[];
  /** Non-secret settings with defaults, e.g. { mode: "test" } for Stripe. */
  defaultSettings: Record<string, unknown>;
  docsUrl: string;
  /** Verifies credentials with a harmless read call. Absent → cannot be tested yet. */
  healthCheck?: (creds: Credentials, settings: Record<string, unknown>) => Promise<{ ok: boolean; detail: string }>;
}

export type Credentials = Record<string, string>;

export interface ActionContext {
  productId: string | null;
  runId: string | null;
  taskId: string | null;
  agentRole: AgentRole | null;
  /** Product repository and other facts tools may need (never secrets). */
  product: { id: string; name: string; repoUrl: string | null } | null;
}

export interface ExecuteContext extends ActionContext {
  creds: Credentials;
  settings: Record<string, unknown>;
  /** Credentials of another integration (e.g. the sandbox cloning with the GitHub token). Empty when not connected. */
  credentialsFor: (integration: IntegrationId) => Promise<Credentials>;
  /** Persists a produced file (e.g. a UI recording) as an asset linked to this action. */
  storeAsset: (file: { filePath: string; kind: AssetKind; name: string; metadata?: Record<string, unknown> }) => Promise<{ assetId: string; sha256: string; sizeBytes: number }>;
  /** The venture's non-secret settings (e.g. its preview profile). Null when the action has no venture. */
  ventureSettings: () => Promise<Record<string, unknown> | null>;
  /** Persist provisioning state a tool owns (e.g. the venture's Neon project), under settings.cloud. */
  saveCloudState: (patch: Record<string, unknown>) => Promise<void>;
  signal?: AbortSignal;
}

export interface RiskAssessment {
  /** Raise the effective risk for this specific input (never lower it). */
  escalateTo?: ToolRisk;
  factors: string[];
}

export interface ToolDefinition<I = unknown, O = unknown> {
  /** `<integration>.<verb_noun>`, e.g. `github.propose_change`. */
  id: string;
  integration: IntegrationId;
  title: string;
  description: string;
  category: ToolCategory;
  risk: ToolRisk;
  /**
   * The most autonomy this tool may ever receive, whatever the policy says.
   * E.g. live Stripe charges: "always_ask"; draft PRs: "earned_trust"; repo reads: "auto".
   */
  maxAutonomy: AutonomyMode;
  /** Least privilege: only these agent roles may request the tool (null role = system/CEO-initiated). */
  allowedRoles: AgentRole[];
  input: z.ZodType<I>;
  output: z.ZodType<O>;
  /** Deterministic policy checks. Any returned violation blocks the action outright (no approval can override). */
  guards?: (input: I, ctx: ActionContext) => string[];
  /**
   * Checks that need the resolved connection (e.g. "a live Stripe key while the connection is in test mode",
   * "recipient not on the test allow-list"). Run BEFORE the CEO is asked; violations block outright.
   * Only runs when the integration is connected.
   */
  preflight?: (input: I, ctx: ExecuteContext) => string[] | Promise<string[]>;
  /** Input-specific risk escalation (e.g. touching auth/billing code, large diffs). */
  assessRisk?: (input: I, ctx: ActionContext) => RiskAssessment;
  /** One-line summary for lists and notifications. */
  summarize: (input: I) => string;
  /** Markdown preview of exactly what will happen (the CEO approves THIS). Must not contain secrets. */
  preview: (input: I, ctx: ActionContext) => string;
  /** How to undo it, recorded in the change log. */
  rollback?: (input: I, output: O) => string;
  /** When the action changes the product, describe it for the change log (what changed, links). */
  recordChange?: (input: I, output: O) => { kind: ChangeKind; title: string; summary: string; refs: Record<string, unknown> } | null;
  /** Keys of the input to redact in the audit trail. */
  redact?: string[];
  /** Real execution. Absent → mock-only until the integration's live phase. */
  execute?: (input: I, ctx: ExecuteContext) => Promise<O>;
  /** Offline simulation (tests, demo mode, integrations without credentials). */
  mock: (input: I, ctx: ActionContext) => O;
  /** Max automatic executions per product per hour (safety net against loops). */
  rateLimitPerHour?: number;
  timeoutMs?: number;
}

export type AnyToolDefinition = ToolDefinition<any, any>;

/** What an agent's deterministic `actions()` hook proposes. */
export interface ProposedAction {
  toolId: string;
  input: unknown;
  rationale: string;
  /** When the CEO already approved the artifact this action is derived from (e.g. the Dev change set). */
  preApprovedByApprovalId?: string | null;
  /** Fold results of earlier actions in the same batch into this input (e.g. sandbox results → PR body). */
  enrich?: (input: any, previous: ActionOutcomeSummary[]) => unknown;
  /**
   * For sandbox checks: the outcome that counts as success. "fail" proves a reproduction test reproduces a bug;
   * a real run that passes instead sends the work back. Defaults to "pass".
   */
  expect?: "pass" | "fail";
}

export interface ActionOutcomeSummary {
  toolId: string;
  status: string;
  output: Record<string, unknown> | null;
}

export type GatewayResult =
  | { state: "executed"; invocationId: string; status: "succeeded" | "failed"; output: Record<string, unknown> | null; error: string | null }
  | { state: "awaiting_approval"; invocationId: string; approvalId: string }
  | { state: "denied"; invocationId: string; reason: string };
