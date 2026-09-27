import type {
  ActionDecision,
  ActionOutcome,
  ActionStatus,
  AgentRole,
  AutonomyMode,
  ChangeKind,
  ChangeStatus,
  ConnectionStatus,
  IncidentSeverity,
  IncidentSource,
  IncidentStatus,
  IntegrationId,
  ToolCategory,
  ToolRisk,
} from "@vsos/shared";

export type {
  ActionDecision,
  ActionOutcome,
  ActionStatus,
  AutonomyMode,
  ChangeKind,
  ChangeStatus,
  IncidentSeverity,
  IncidentSource,
  IncidentStatus,
  IntegrationId,
  ToolCategory,
  ToolRisk,
};

/** DTOs of the orchestrator's governance API (apps/orchestrator/src/api/actions-api.ts). Dates are ISO strings. */

export const RISK_ORDER: ToolRisk[] = ["read", "sandbox", "reversible", "irreversible", "forbidden"];
export const MODE_ORDER: AutonomyMode[] = ["never", "always_ask", "earned_trust", "auto"];
export const minMode = (...modes: AutonomyMode[]): AutonomyMode => modes.reduce((lo, m) => (MODE_ORDER.indexOf(m) < MODE_ORDER.indexOf(lo) ? m : lo), "auto" as AutonomyMode);

export interface KillSwitchState {
  engaged: boolean;
  reason: string | null;
  changedAt: string | null;
}

// ─── Integrations ────────────────────────────────────────────────────────────

export interface CredentialSpecDto {
  key: string;
  label: string;
  secret: boolean;
  required: boolean;
  help: string;
  env?: string;
}

export interface StoredConnection {
  productId: string | null;
  status: ConnectionStatus;
  hints: Record<string, string>;
  settings: Record<string, unknown>;
  lastCheckedAt: string | null;
  lastError: string | null;
}

export interface IntegrationTool {
  id: string;
  title: string;
  description: string;
  category: ToolCategory;
  risk: ToolRisk;
  maxAutonomy: AutonomyMode;
  allowedRoles: AgentRole[];
  liveAvailable: boolean;
  rateLimitPerHour: number | null;
}

export type ConnectionSource = "venture" | "studio" | "env" | null;

export interface IntegrationDto {
  id: IntegrationId;
  name: string;
  description: string;
  livePhase: number;
  docsUrl: string;
  testable: boolean;
  credentials: CredentialSpecDto[];
  defaultSettings?: Record<string, unknown>;
  connection: { source: ConnectionSource; missing: string[]; stored: StoredConnection[] };
  tools: IntegrationTool[];
}

export interface IntegrationsResponse {
  actionsMode: "mock" | "live";
  vaultAvailable: boolean;
  integrations: IntegrationDto[];
}

// ─── Autonomy ────────────────────────────────────────────────────────────────

export interface PolicyLimits {
  trustThreshold: number;
  maxAutoPerDay: number;
  cooldownHours: number;
  reconfirmEvery: number;
}

export interface PolicyRowDto extends PolicyLimits {
  id: string;
  productId: string | null;
  scope: string;
  mode: AutonomyMode;
  note: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface TrustDto {
  auto: boolean;
  streak: number;
  threshold: number;
  reason: string;
}

export interface AutonomyTool {
  toolId: string;
  title: string;
  integration: IntegrationId;
  category: ToolCategory;
  risk: ToolRisk;
  maxAutonomy: AutonomyMode;
  policySource: string;
  configuredMode: AutonomyMode;
  effectiveMode: AutonomyMode;
  trust: TrustDto | null;
}

export interface AutonomyResponse {
  defaults: { byRisk: Record<ToolRisk, AutonomyMode>; ceilings: Record<ToolRisk, AutonomyMode>; limits: PolicyLimits };
  policies: PolicyRowDto[];
  tools: AutonomyTool[];
  killSwitch: KillSwitchState;
}

// ─── Trail ───────────────────────────────────────────────────────────────────

export interface ActionRow {
  id: string;
  productId: string | null;
  runId: string | null;
  agentRole: AgentRole | null;
  toolId: string;
  title: string;
  integration: string;
  risk: ToolRisk;
  effectiveRisk: ToolRisk;
  category: ToolCategory;
  status: ActionStatus;
  decision: ActionDecision | null;
  decisionReason: string | null;
  executionMode: "mock" | "live" | string;
  outcome: ActionOutcome;
  approvalId: string | null;
  rationale: string | null;
  durationMs: number | null;
  createdAt: string;
  finishedAt: string | null;
}

export interface ActionDetail extends ActionRow {
  taskId: string | null;
  riskFactors: string[];
  input: Record<string, unknown>;
  preview: string;
  guardViolations: string[];
  output: Record<string, unknown> | null;
  error: string | null;
  outcomeNote: string | null;
  startedAt: string | null;
  updatedAt: string;
}

export interface ChangeRow {
  id: string;
  productId: string;
  kind: ChangeKind;
  status: ChangeStatus;
  title: string;
  summary: string | null;
  refs: Record<string, unknown>;
  toolInvocationId: string | null;
  incidentId: string | null;
  runId: string | null;
  taskId: string | null;
  agentRole: AgentRole | null;
  authorizedBy: string;
  rollback: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface IncidentRow {
  id: string;
  productId: string;
  source: IncidentSource;
  externalId: string | null;
  externalUrl: string | null;
  fingerprint: string;
  title: string;
  severity: IncidentSeverity;
  status: IncidentStatus;
  occurrences: number;
  culprit: string | null;
  evidence: string | null;
  rootCause: string | null;
  fixSummary: string | null;
  fixChangeId: string | null;
  runId: string | null;
  metadata: Record<string, unknown>;
  firstSeenAt: string;
  lastSeenAt: string;
  resolvedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface VentureRef {
  id: string;
  name: string;
}
