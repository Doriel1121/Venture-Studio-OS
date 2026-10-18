import { z } from "zod";
import { ConfidenceSchema, DevWorkItemSchema, EvidenceSchema } from "../common.js";

const id = (example: string) => z.string().describe(`Stable kebab-case id, e.g. '${example}'`);
const scale = (what: string) => z.number().int().min(1).max(5).describe(`${what} on a 1-5 scale (1 = lowest, 5 = highest)`);
const reqIds = z
  .array(z.string())
  .describe("PRD requirement ids from <upstream_artifacts> (cpo). Never invent ids.");
const usd = (what: string) => z.number().min(0).describe(`${what}, in USD per month`);

// ─── Drivers & constraints ──────────────────────────────────────────────────

const QualityAttributeSchema = z.object({
  id: id("qa-edge-assignment-latency"),
  attribute: z.enum([
    "performance",
    "availability",
    "scalability",
    "security",
    "privacy",
    "correctness",
    "cost",
    "maintainability",
    "operability",
    "compliance",
  ]),
  scenario: z
    .string()
    .describe("ATAM quality-attribute scenario: source, stimulus, environment, artifact, response, response measure"),
  metric: z.string().describe("What is measured, e.g. 'added latency of the edge assignment step'"),
  target: z.number().describe("Numeric target for the metric"),
  unit: z.string().describe("Unit of target, e.g. 'ms p99', 'percent', 'USD/month', 'minutes'"),
  measurement: z.string().describe("How and where it is measured (tool, SLI, test)"),
  source: z.enum(["prd_nfr", "product_constraint", "compliance", "business_constraint", "derived"]),
  requirementIds: reqIds,
  priority: z.enum(["critical", "high", "medium"]),
});

const ConstraintSchema = z.object({
  id: id("con-p99-edge-10ms"),
  constraint: z.string().describe("The hard constraint, quoted or paraphrased from <product> or the PRD"),
  source: z.string().describe("Where it comes from, e.g. 'product.technical.constraints', 'compliance: GDPR', 'budget'"),
  architecturalImplication: z.string().describe("What this forces or rules out in the design"),
});

// ─── Stack & decisions ──────────────────────────────────────────────────────

const TechChoiceSchema = z.object({
  id: id("ts-edge-runtime"),
  layer: z.enum([
    "language",
    "frontend",
    "backend",
    "edge",
    "database",
    "queue",
    "cache",
    "storage",
    "ai",
    "auth",
    "infrastructure",
    "ci_cd",
    "observability",
    "testing",
  ]),
  choice: z.string().describe("Concrete product/library, e.g. 'Cloudflare Workers'"),
  versionPolicy: z.string().describe("Version pinning/upgrade policy, e.g. 'Node 22 LTS; Renovate weekly, majors reviewed'"),
  rationale: z.string().describe("Why this choice, tied to drivers and team/budget constraints"),
  alternativesConsidered: z.array(z.string()).min(1).describe("Real alternatives and one-line reason each lost"),
  license: z.string().describe("License or commercial terms, e.g. 'MIT', 'Apache-2.0', 'commercial SaaS'"),
  managedService: z.boolean().describe("True if operated by a vendor (preferred for a small agent team)"),
});

const AlternativeSchema = z.object({
  option: z.string(),
  pros: z.array(z.string()).min(1),
  cons: z.array(z.string()).min(1),
  whyNotChosen: z.string().describe("For the chosen option write 'chosen'"),
});

const DecisionSchema = z.object({
  id: id("adr-001-edge-integration-model"),
  title: z.string(),
  status: z.enum(["proposed", "accepted", "superseded", "deprecated"]),
  context: z.string().describe("Forces at play: drivers, constraints, unknowns"),
  decision: z.string().describe("The decision in active voice: 'We will ...'"),
  alternatives: z.array(AlternativeSchema).min(2).describe("At least two genuinely viable options including the chosen one"),
  consequencesPositive: z.array(z.string()).min(1),
  consequencesNegative: z.array(z.string()).min(1).describe("Honest costs, risks and debt this creates"),
  driverIds: z.array(z.string()).describe("Quality attribute / constraint ids this decision serves"),
  reversibility: z.enum(["one_way_door", "two_way_door"]),
  revisitTrigger: z.string().describe("Measurable signal that should reopen this decision"),
  confidence: ConfidenceSchema,
  evidence: z.array(EvidenceSchema).describe("Cite only URLs in <research_evidence>; otherwise isAssumption=true, sourceUrl=null"),
});

// ─── Components ─────────────────────────────────────────────────────────────

const ComponentSchema = z.object({
  id: id("svc-control-api"),
  name: z.string(),
  type: z.enum(["service", "frontend", "worker", "edge_function", "database", "queue", "cache", "external"]),
  responsibility: z.string().describe("Single, crisp responsibility and what it explicitly does NOT do"),
  tech: z.string().describe("Runtime, framework and hosting, e.g. 'Node 22 + Fastify 5 on Render'"),
  ownedEntityIds: z.array(z.string()).describe("Data model entity ids this component owns (sole writer)"),
  providesApiIds: z.array(z.string()).describe("Ids of apis[] this component exposes"),
  consumesApiIds: z.array(z.string()).describe("Ids of apis[] this component calls or subscribes to"),
  dependsOnComponentIds: z.array(z.string()).describe("Other component ids required at runtime"),
  statefulness: z.enum(["stateless", "stateful"]),
  scalingStrategy: z.string().describe("How it scales (horizontal autoscale trigger, partitioning, limits)"),
  requirementIds: reqIds,
  designScreenIds: z.array(z.string()).describe("Design screen ids (cdo) this component renders or serves; empty for non-UI"),
  enablingRationale: z
    .string()
    .nullable()
    .describe("Required when requirementIds is empty: why this enabling component must exist. Null otherwise."),
});

const ExternalDependencySchema = z.object({
  id: id("ext-github"),
  name: z.string(),
  purpose: z.string(),
  componentIds: z.array(z.string()).min(1).describe("Components that call it"),
  failureImpact: z.string().describe("What breaks when it is down or rate-limits us"),
  fallback: z.string(),
});

// ─── Data model ─────────────────────────────────────────────────────────────

const FieldSchema = z.object({
  name: z.string().describe("snake_case column/field name"),
  type: z.string().describe("Storage type, e.g. 'uuid', 'text', 'timestamptz', 'jsonb', 'int4', 'numeric(12,4)'"),
  nullable: z.boolean(),
  constraints: z.string().describe("PK/FK/unique/check/default, or 'none'"),
  pii: z.boolean().describe("True if the field can identify a natural person, alone or combined"),
});

const IndexSchema = z.object({
  name: z.string(),
  columns: z.array(z.string()).min(1).describe("Field names of this entity, in index order"),
  unique: z.boolean(),
  purpose: z.string().describe("The query it serves"),
});

const RelationshipSchema = z.object({
  toEntityId: z.string(),
  kind: z.enum(["one_to_one", "one_to_many", "many_to_one", "many_to_many"]),
  via: z.string().describe("FK column or join table"),
  onDelete: z.enum(["cascade", "restrict", "set_null", "no_action"]),
});

const EntitySchema = z.object({
  id: id("ent-experiment"),
  name: z.string().describe("Table/collection name"),
  description: z.string(),
  ownerComponentId: z.string().describe("Component id that is the sole writer"),
  storage: z.enum(["postgres", "kv", "object_storage", "queue", "analytics_store", "cache"]),
  tenantScoped: z.boolean().describe("True if rows belong to exactly one tenant and are isolated by tenant id"),
  fields: z.array(FieldSchema).min(1),
  indexes: z.array(IndexSchema),
  relationships: z.array(RelationshipSchema),
  piiClassification: z.enum(["none", "pseudonymous", "personal", "sensitive"]),
  retention: z.string().describe("Retention and deletion policy, e.g. '90 days, dropped by daily partition'"),
  estimatedRowsAt10x: z.number().min(0).describe("Expected row count at 10x scale"),
});

const DataModelSchema = z.object({
  entities: z.array(EntitySchema).min(1),
  migrationStrategy: z.string().describe("Tooling, expand/contract policy, zero-downtime rules"),
  multiTenancy: z.string().describe("Isolation model, e.g. 'shared schema + tenant_id + Postgres RLS'"),
});

// ─── APIs & flows ───────────────────────────────────────────────────────────

const ApiFieldSchema = z.object({
  name: z.string(),
  type: z.string().describe("JSON-schema-ish type, e.g. 'string (uuid)', 'integer 0-10000', 'Variant[]'"),
  required: z.boolean(),
  description: z.string(),
});

const ApiSchema = z.object({
  id: id("api-create-experiment"),
  componentId: z.string().describe("Component id that provides this interface"),
  protocol: z.enum(["rest", "grpc", "graphql", "event", "webhook"]),
  method: z.enum(["GET", "POST", "PUT", "PATCH", "DELETE", "PUBLISH", "SUBSCRIBE"]),
  path: z.string().describe("URL path template or event topic name (versioned, e.g. 'events.exposure.v1')"),
  summary: z.string(),
  auth: z.string().describe("Authentication and authorization rule, e.g. 'session JWT; role editor+ on project'"),
  request: z.array(ApiFieldSchema),
  response: z.array(ApiFieldSchema),
  errors: z.array(z.object({ code: z.string().describe("e.g. '409 EXPERIMENT_RUNNING'"), when: z.string() })),
  idempotency: z.string().describe("Idempotency guarantee and mechanism, or 'naturally idempotent (GET)'"),
  rateLimit: z.string().describe("Limit and scope, e.g. '600 req/min per API key'"),
  latencyBudgetMs: z.number().min(0).describe("p99 server-side latency budget in ms"),
  consumerComponentIds: z.array(z.string()).describe("Components that call or subscribe to it"),
  requirementIds: reqIds,
});

const FlowStepSchema = z.object({
  order: z.number().int().min(1),
  fromComponentId: z.string(),
  toComponentId: z.string().describe("Component id, or an external dependency id"),
  action: z.string(),
  apiId: z.string().nullable().describe("apis[] id used by this step, or null for internal/external calls"),
  synchronous: z.boolean(),
  latencyBudgetMs: z.number().min(0).describe("Budget for this step; 0 for async steps off the critical path"),
  failureHandling: z.string().describe("Timeout, retry, fallback for this step"),
});

const EventFlowSchema = z.object({
  id: id("flow-edge-assignment"),
  name: z.string(),
  trigger: z.string(),
  requirementIds: reqIds,
  steps: z.array(FlowStepSchema).min(2),
  criticalPathLatencyBudgetMs: z.number().min(0).describe("Sum of synchronous step budgets; 0 if fully async"),
  sequenceDiagram: z.string().describe("Mermaid sequenceDiagram source for this flow"),
});

// ─── Infrastructure, security, observability ────────────────────────────────

const InfrastructureSchema = z.object({
  hostingSummary: z.string(),
  regions: z.array(z.string()).min(1).describe("Primary/secondary regions and edge footprint, with data-residency notes"),
  environments: z
    .array(
      z.object({
        name: z.enum(["local", "preview", "staging", "production"]),
        purpose: z.string(),
        hosting: z.string(),
        dataPolicy: z.string().describe("What data is allowed there (e.g. 'synthetic only, no customer PII')"),
        promotion: z.string().describe("How changes get promoted into / out of this environment"),
      }),
    )
    .min(2),
  iac: z.object({ tool: z.string(), stateManagement: z.string(), scope: z.string() }),
  cicdStages: z
    .array(
      z.object({
        order: z.number().int().min(1),
        name: z.string(),
        tooling: z.string(),
        gate: z.string().describe("Pass condition, e.g. 'coverage >= 80% on changed lines'"),
        blocking: z.boolean(),
      }),
    )
    .min(3),
  secretsManagement: z.string(),
  networking: z.string().describe("Ingress, egress allow-lists, private networking, TLS"),
});

const ThreatSchema = z.object({
  id: id("th-forged-events"),
  stride: z.enum([
    "spoofing",
    "tampering",
    "repudiation",
    "information_disclosure",
    "denial_of_service",
    "elevation_of_privilege",
  ]),
  componentId: z.string(),
  threat: z.string(),
  likelihood: scale("Likelihood"),
  impact: scale("Impact"),
  mitigation: z.string().describe("Concrete controls, not 'we will be careful'"),
  residualRisk: z.enum(["low", "medium", "high"]),
});

const SecuritySchema = z.object({
  authentication: z.string().describe("Human and machine authN (sessions, SSO, API keys, service identity)"),
  authorization: z.string().describe("Role model and enforcement point(s)"),
  tenantIsolation: z.string(),
  threatModel: z.array(ThreatSchema).min(6).describe("STRIDE threat model; cover all six categories"),
  dataProtection: z.object({
    encryptionInTransit: z.string(),
    encryptionAtRest: z.string(),
    piiHandling: z.string().describe("Minimisation, pseudonymisation, where PII may and may not flow"),
    dataResidency: z.string(),
    retentionAndDeletion: z.string().describe("Retention periods, DSAR/erasure mechanism"),
    complianceControls: z.array(z.string()).min(1).describe("Concrete controls mapped to GDPR/CCPA/other obligations"),
  }),
  supplyChain: z.array(z.string()).min(1).describe("Dependency pinning, SCA, SBOM, provenance, secret scanning"),
  aiSafety: z
    .array(z.string())
    .describe("Controls for LLM-generated code/content: prompt injection, sandboxing, human review, output scanning"),
});

const ObservabilitySchema = z.object({
  logging: z.string().describe("Structured log schema, correlation ids, PII redaction, retention"),
  tracing: z.string(),
  metrics: z
    .array(
      z.object({
        name: z.string().describe("Metric name, e.g. 'edge_assignment_duration_ms'"),
        type: z.enum(["counter", "gauge", "histogram"]),
        componentId: z.string(),
        purpose: z.string(),
      }),
    )
    .min(3),
  slos: z
    .array(
      z.object({
        id: id("slo-edge-assignment-p99"),
        name: z.string(),
        componentId: z.string(),
        sli: z.string().describe("Precise SLI definition: good events / valid events"),
        target: z.number().describe("Numeric target, e.g. 99.9 (percent) or 10 (ms)"),
        unit: z.enum(["percent", "ms", "seconds", "minutes"]),
        window: z.string().describe("Rolling window, e.g. '28d'"),
        errorBudgetPolicy: z.string(),
      }),
    )
    .min(2),
  alerts: z
    .array(
      z.object({
        id: id("al-edge-latency-burn"),
        name: z.string(),
        condition: z.string().describe("Exact condition, e.g. 'fast burn: 14.4x budget over 1h and 5m'"),
        threshold: z.number(),
        unit: z.string(),
        severity: z.enum(["p1", "p2", "p3", "p4"]),
        sloId: z.string().nullable().describe("SLO id this alert protects, or null"),
        runbook: z.string().describe("First response steps"),
      }),
    )
    .min(2),
  dashboards: z.array(z.string()),
});

// ─── Capacity, reliability, cost, testing ───────────────────────────────────

const CapacityPlanSchema = z.object({
  assumptions: z
    .array(
      z.object({
        id: id("as-launch-customers"),
        assumption: z.string(),
        value: z.number(),
        unit: z.string(),
        confidence: ConfidenceSchema,
      }),
    )
    .min(2),
  estimates: z
    .array(
      z.object({
        id: id("est-peak-edge-rps"),
        metric: z.string(),
        atLaunch: z.number().min(0),
        at10x: z.number().min(0),
        unit: z.string(),
        derivation: z.string().describe("Explicit arithmetic from assumption ids"),
      }),
    )
    .min(2),
  bottlenecks: z
    .array(z.object({ componentId: z.string(), limit: z.string(), mitigation: z.string(), triggerThreshold: z.string() }))
    .min(1),
  performanceBudgets: z
    .array(z.object({ path: z.string(), budgetMs: z.number().min(0), breakdown: z.string() }))
    .min(1),
});

const ReliabilitySchema = z.object({
  rpoMinutes: z.number().min(0),
  rtoMinutes: z.number().min(0),
  backupStrategy: z.string(),
  failureModes: z
    .array(
      z.object({
        id: id("fm-config-unavailable"),
        componentId: z.string(),
        failure: z.string(),
        detection: z.string(),
        fallback: z.string().describe("Automatic degradation behaviour"),
        userVisibleEffect: z.string(),
      }),
    )
    .min(3),
  degradationPrinciples: z.array(z.string()).min(1).describe("e.g. 'Edge fails open to control variant'"),
});

const CostLineSchema = z.object({
  id: id("cost-edge-workers"),
  category: z.enum(["compute", "database", "edge", "storage", "network", "llm", "observability", "ci", "auth", "third_party", "other"]),
  item: z.string(),
  vendor: z.string(),
  componentIds: z.array(z.string()),
  monthlyUsdLaunch: usd("Cost at launch scale"),
  monthlyUsdAt10x: usd("Cost at 10x scale"),
  pricingBasis: z.string().describe("Unit price basis and the usage assumed, e.g. '$0.30/M requests x 40M'"),
  isAssumption: z.boolean().describe("True when the unit price was not verified in <research_evidence>"),
});

const CostEstimateSchema = z.object({
  lineItems: z.array(CostLineSchema).min(3),
  totalMonthlyUsdLaunch: usd("Sum of monthlyUsdLaunch"),
  totalMonthlyUsdAt10x: usd("Sum of monthlyUsdAt10x"),
  unitEconomics: z.string().describe("Infra cost per customer at launch and 10x, vs expected price"),
  guardrails: z.array(z.string()).min(1).describe("Spend controls: quotas, budgets, alerts, kill switches"),
});

const TestingStrategySchema = z.object({
  layers: z
    .array(
      z.object({
        layer: z.enum(["unit", "integration", "contract", "e2e", "load", "statistical", "security", "chaos"]),
        scope: z.string(),
        tooling: z.string(),
        target: z.string().describe("Coverage or pass target"),
        runsIn: z.enum(["pre_commit", "pull_request", "nightly", "pre_release", "production"]),
      }),
    )
    .min(4),
  loadTests: z
    .array(z.object({ id: id("lt-edge-peak"), scenario: z.string(), target: z.string(), tool: z.string() }))
    .min(1),
  statisticalCorrectness: z
    .array(z.string())
    .describe("A/A tests, false-positive-rate simulations, SRM detection tests, golden fixtures vs reference implementations"),
  releaseStrategy: z.string().describe("Feature flags, canary, rollback"),
});

// ─── Planning ───────────────────────────────────────────────────────────────

const RiskSchema = z.object({
  id: id("risk-kv-propagation"),
  category: z.enum(["technical", "security", "vendor", "cost", "delivery", "compliance"]),
  risk: z.string(),
  likelihood: scale("Likelihood"),
  impact: scale("Impact"),
  mitigation: z.string(),
  relatedIds: z.array(z.string()).describe("Ids this risk concerns: architecture components, APIs, ADRs, work items, or upstream PRD requirement, NFR, screen and design-component ids. Never invent ids."),
});

const TechDebtSchema = z.object({
  id: id("td-postgres-events"),
  item: z.string(),
  reason: z.string().describe("Why taking this shortcut is right now"),
  payoffTrigger: z.string().describe("Measurable condition that triggers paying it down"),
  estimatedEffort: z.enum(["xs", "s", "m", "l", "xl"]),
});

const ScreenCoverageSchema = z.object({
  screenId: z.string().describe("Design screen id from <upstream_artifacts> (cdo)"),
  componentIds: z.array(z.string()).min(1).describe("Architecture component ids that serve this screen, and/or design component ids it is built from"),
  apiIds: z.array(z.string()).min(1).describe("APIs the screen needs"),
  notes: z.string(),
});

const UpstreamConcernSchema = z.object({
  artifact: z.enum(["prd", "design", "product_profile"]),
  refId: z.string().nullable().describe("Upstream id the concern is about, or null"),
  concern: z.string(),
  proposal: z.string(),
});

const OpenQuestionSchema = z.object({
  id: id("oq-hosted-proxy-demand"),
  question: z.string(),
  owner: z.enum(["ceo", "cpo", "cdo", "cto", "cmo"]),
  impact: z.string().describe("What changes in the architecture depending on the answer"),
  defaultAssumption: z.string().describe("What we build on until answered"),
});

export const ArchitectureOutputSchema = z.object({
  executiveSummary: z.string().describe("4-6 sentences: the shape of the system, the key bets, the cost, the biggest risk"),
  architectureStyle: z.object({
    style: z.enum(["modular_monolith", "microservices", "serverless", "event_driven", "hybrid"]),
    rationale: z.string(),
    contextDiagram: z.string().describe("Mermaid flowchart source showing components, external dependencies and data flows"),
  }),
  qualityAttributes: z.array(QualityAttributeSchema).min(4).describe("Architectural drivers, most critical first"),
  constraints: z.array(ConstraintSchema).min(1),
  techStack: z.array(TechChoiceSchema).min(5),
  decisions: z.array(DecisionSchema).min(3).describe("ADRs for every hard-to-reverse or contested choice"),
  components: z.array(ComponentSchema).min(2),
  externalDependencies: z.array(ExternalDependencySchema),
  dataModel: DataModelSchema,
  apis: z.array(ApiSchema).min(1),
  eventFlows: z.array(EventFlowSchema).min(2).describe("Critical paths, step by step"),
  designCoverage: z.array(ScreenCoverageSchema).describe("One entry per design screen; empty only if no design exists"),
  infrastructure: InfrastructureSchema,
  security: SecuritySchema,
  observability: ObservabilitySchema,
  capacityPlan: CapacityPlanSchema,
  reliability: ReliabilitySchema,
  costEstimate: CostEstimateSchema,
  testingStrategy: TestingStrategySchema,
  workItems: z
    .array(DevWorkItemSchema)
    .min(1)
    .describe("Implementation queue in dependency order (every dependsOn id appears earlier); each item fits one reviewable PR"),
  risks: z.array(RiskSchema).min(3),
  technicalDebt: z.array(TechDebtSchema),
  upstreamConcerns: z.array(UpstreamConcernSchema).describe("Where the PRD/design/profile is wrong, infeasible or ambiguous"),
  openQuestions: z.array(OpenQuestionSchema),
});

export type ArchitectureOutput = z.infer<typeof ArchitectureOutputSchema>;
