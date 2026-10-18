import { z } from "zod";
import { ConfidenceSchema, EvidenceSchema } from "../common.js";

/**
 * Product Requirements Document produced by the CPO agent.
 * Superset of PrdContract (agents/contracts.ts): requirements, userStories, successMetrics, nonFunctionalRequirements.
 * Structured-output friendly: required fields, nullable instead of optional, no unions/records.
 */

const id = (example: string) => z.string().describe(`Stable kebab-case id, e.g. '${example}'. Referenced elsewhere; never reuse.`);

export const OwnerRoleSchema = z
  .enum(["ceo", "researcher", "cpo", "cdo", "cto", "dev", "cmo"])
  .describe("Role accountable for the item");

export const LevelSchema = z.enum(["low", "medium", "high"]);

export const PrioritySchema = z
  .enum(["must", "should", "could", "wont"])
  .describe("MoSCoW for the release scope of this PRD. 'must' = the release fails without it; 'wont' = explicitly deferred");

const AcceptanceCriterionSchema = z.object({
  id: id("ac-edge-assignment-1"),
  given: z.string().describe("Precondition / context (Gherkin 'Given')"),
  when: z.string().describe("Action or event (Gherkin 'When')"),
  then: z.string().describe("Observable, verifiable outcome with concrete thresholds where relevant (Gherkin 'Then')"),
});

const RiceSchema = z.object({
  reach: z.number().min(0).describe("How many units (see reachUnit) the requirement affects per quarter"),
  reachUnit: z.string().describe("Unit of reach, e.g. 'customer accounts per quarter'. Same unit for all requirements"),
  impact: z
    .number()
    .min(0.25)
    .max(3)
    .describe("Intercom RICE impact scale: 3 massive, 2 high, 1 medium, 0.5 low, 0.25 minimal"),
  confidence: z.number().min(0).max(1).describe("0-1. 1.0 = backed by research evidence, 0.8 = strong signal, 0.5 = hunch"),
  effortPersonWeeks: z.number().min(0.1).describe("Total effort across design + engineering, in person-weeks"),
  score: z.number().min(0).describe("reach * impact * confidence / effortPersonWeeks (rounded to 1 decimal)"),
});

export const RequirementSchema = z.object({
  id: id("req-edge-assignment"),
  title: z.string().describe("Short capability name"),
  description: z.string().describe("What the product must do, from the user's point of view, precise enough to design and build without guessing"),
  priority: PrioritySchema,
  category: z.enum(["functional", "non_functional"]),
  rationale: z.string().describe("Why this requirement exists and why it has this priority; cite pain points / evidence"),
  painPointIds: z.array(z.string()).describe("Research pain point ids this requirement addresses (empty only if research is absent)"),
  personaIds: z.array(z.string()).describe("Target persona ids that benefit"),
  acceptanceCriteria: z.array(AcceptanceCriterionSchema).min(1).describe("Testable Given/When/Then criteria; 'must' requirements need at least 2"),
  dependsOn: z.array(z.string()).describe("Ids of other requirements that must exist first"),
  metricIds: z.array(z.string()).describe("Success metric ids this requirement is expected to move"),
  rice: RiceSchema,
});
export type Requirement = z.infer<typeof RequirementSchema>;

export const UserStorySchema = z.object({
  id: id("us-launch-experiment"),
  personaId: z.string().describe("A persona id from targetPersonaIds"),
  asA: z.string().describe("'As a …' — the persona in context"),
  iWant: z.string().describe("'I want …' — the capability"),
  soThat: z.string().describe("'so that …' — the outcome / value"),
  requirementIds: z.array(z.string()).min(1).describe("Requirement ids this story exercises"),
  acceptanceCriteria: z.array(z.string()).min(1).describe("Story-level, user-observable acceptance criteria"),
  priority: PrioritySchema,
});
export type UserStory = z.infer<typeof UserStorySchema>;

export const SuccessMetricSchema = z.object({
  id: id("sm-time-to-ship-winner"),
  name: z.string(),
  type: z
    .enum(["north_star", "primary", "guardrail", "counter"])
    .describe("north_star = single value metric; primary = drivers; guardrail = must not regress; counter = catches gaming of primary metrics"),
  definition: z.string().describe("Unambiguous definition including inclusion/exclusion rules"),
  formula: z.string().describe("Computation, e.g. 'count(pr_merged where winner=true) / active_accounts'"),
  baseline: z.number().nullable().describe("Current value; null if not yet measured (then say how the baseline is established)"),
  target: z.number().describe("Target value within the timeframe"),
  unit: z.string().describe("e.g. 'ms', 'experiments/account/month', '%', 'days'"),
  direction: z.enum(["increase", "decrease", "maintain_below", "maintain_above"]).describe("Desired direction relative to target"),
  timeframe: z.string().describe("When the target must be met, e.g. '90 days after public beta'"),
  measurementSource: z.string().describe("System of record / pipeline that computes the metric"),
  instrumentationEvents: z.array(z.string()).min(1).describe("analyticsEvents names that feed this metric"),
});
export type SuccessMetric = z.infer<typeof SuccessMetricSchema>;

export const PrdSchema = z.object({
  title: z.string(),
  version: z.string().describe("Semantic document version, e.g. '1.0'"),
  status: z.enum(["draft", "in_review", "approved"]),
  executiveSummary: z.string().describe("5-8 sentences: problem, who, solution, why now, scope of this release, headline metrics"),
  inputBasis: z.object({
    researchAvailable: z.boolean().describe("True only if a research artifact was present in <upstream_artifacts>"),
    summary: z.string().describe("Which inputs this PRD is built on (research artifact, product profile, CEO instructions, memories)"),
    limitations: z.array(z.string()).describe("Gaps in the inputs and how they reduce confidence"),
  }),
  problem: z.object({
    statement: z.string().describe("One crisp problem statement in the user's terms, no solution language"),
    affectedPersonaIds: z.array(z.string()).min(1),
    painPointIds: z.array(z.string()).describe("Research pain point ids that constitute the problem"),
    evidence: z.array(EvidenceSchema).min(1).describe("Traceable claims; URLs only from provided research"),
    costOfProblem: z.string().describe("Quantified or estimated cost of the status quo (time, revenue, performance), labelled as assumption where not evidenced"),
    whyNow: z.string().describe("Market / technology shift that makes this solvable or urgent now"),
    currentAlternatives: z.array(z.string()).describe("How users solve it today (competitors, in-house tools, doing nothing)"),
  }),
  goals: z
    .array(
      z.object({
        id: id("goal-experiment-velocity"),
        description: z.string().describe("Outcome, not output"),
        metricIds: z.array(z.string()).min(1).describe("Success metric ids that measure this goal"),
      }),
    )
    .min(1),
  nonGoals: z
    .array(
      z.object({
        id: id("ng-native-mobile"),
        description: z.string().describe("Explicitly out of scope for this release"),
        rationale: z.string(),
        revisitTrigger: z.string().describe("Signal that would bring it back into scope"),
      }),
    )
    .min(1),
  targetPersonaIds: z.array(z.string()).min(1).describe("Persona ids (from research, else product profile) this release serves"),
  positioning: z.object({
    forTarget: z.string().describe("FOR (target customer)"),
    who: z.string().describe("WHO (statement of need or opportunity)"),
    productName: z.string(),
    category: z.string().describe("IS A (product category)"),
    that: z.string().describe("THAT (key benefit / reason to buy)"),
    unlike: z.string().describe("UNLIKE (primary competitive alternative)"),
    ourProduct: z.string().describe("OUR PRODUCT (primary differentiation)"),
    competitorIds: z.array(z.string()).describe("Research competitor ids referenced by the positioning"),
  }),
  successMetrics: z.array(SuccessMetricSchema).min(3),
  requirements: z.array(RequirementSchema).min(1),
  userStories: z.array(UserStorySchema).min(1),
  userFlows: z.array(
    z.object({
      id: id("flow-launch-first-experiment"),
      name: z.string(),
      personaId: z.string(),
      trigger: z.string().describe("What starts the flow"),
      requirementIds: z.array(z.string()).min(1),
      steps: z
        .array(
          z.object({
            order: z.number().int().min(1),
            actor: z.enum(["user", "system", "third_party"]),
            action: z.string(),
            outcome: z.string().describe("Observable result of the step"),
          }),
        )
        .min(2)
        .describe("Happy path in order"),
      edgeCases: z
        .array(z.object({ condition: z.string(), expectedBehavior: z.string() }))
        .min(1)
        .describe("Errors, empty states, permission failures, timeouts, and their required handling"),
      successState: z.string(),
    }),
  ),
  nonFunctionalRequirements: z
    .array(
      z.object({
        id: id("nfr-assignment-latency"),
        category: z.enum([
          "performance",
          "availability",
          "reliability",
          "security",
          "privacy",
          "compliance",
          "accessibility",
          "scalability",
          "observability",
          "cost",
        ]),
        title: z.string(),
        requirement: z.string().describe("The constraint in plain language"),
        threshold: z.string().describe("Measurable threshold, e.g. 'p99 < 10ms at 5k rps per PoP'"),
        measurement: z.string().describe("How and where it is verified (load test, synthetic monitor, audit)"),
        priority: PrioritySchema,
        relatedRequirementIds: z.array(z.string()),
      }),
    )
    .min(1),
  analyticsEvents: z.array(
    z.object({
      name: z.string().describe("snake_case object_action event name, e.g. 'experiment_launched'"),
      trigger: z.string().describe("Exact moment the event fires and where (client, edge, server)"),
      properties: z.array(
        z.object({
          name: z.string(),
          type: z.enum(["string", "number", "boolean", "timestamp", "enum", "id"]),
          description: z.string(),
          containsPii: z.boolean().describe("True if the property can identify a person; must then be minimised/hashed"),
        }),
      ),
      metricIds: z.array(z.string()).describe("Success metric ids this event feeds"),
    }),
  ),
  releasePhases: z
    .array(
      z.object({
        id: id("phase-private-alpha"),
        name: z.string(),
        goal: z.string().describe("Learning or business goal of the phase"),
        requirementIds: z.array(z.string()).describe("Requirements first delivered in this phase"),
        nfrIds: z.array(z.string()).describe("Non-functional requirement ids that must be met to exit the phase"),
        audience: z.string().describe("Who gets access (design partners, waitlist, public)"),
        exitCriteria: z.array(z.string()).min(1).describe("Measurable conditions to move to the next phase"),
        durationWeeks: z.number().min(0.5),
        targetDate: z.string().nullable().describe("ISO date; null if not committed"),
      }),
    )
    .min(1),
  pricingHypothesis: z.object({
    model: z.string().describe("e.g. 'tiered subscription with usage-based overage'"),
    valueMetric: z.string().describe("What the price scales with and why it tracks customer value"),
    tiers: z.array(
      z.object({
        name: z.string(),
        priceMonthlyUsd: z.number().min(0).nullable().describe("null = custom / contact sales"),
        targetPersonaIds: z.array(z.string()),
        limits: z.array(z.string()),
        includedRequirementIds: z.array(z.string()).describe("Requirement ids included in this tier"),
      }),
    ),
    rationale: z.string().describe("Competitive anchoring and willingness-to-pay reasoning; label assumptions"),
    validationPlan: z.string().describe("How the hypothesis is tested (e.g. Van Westendorp with design partners) and when"),
    confidence: ConfidenceSchema,
  }),
  dependencies: z.array(
    z.object({
      id: id("dep-github-app"),
      name: z.string(),
      type: z.enum(["internal", "third_party", "platform", "data", "legal"]),
      description: z.string(),
      requirementIds: z.array(z.string()),
      risk: LevelSchema,
      fallback: z.string().describe("What we do if the dependency fails or is unavailable"),
    }),
  ),
  risks: z
    .array(
      z.object({
        id: id("risk-ai-pr-trust"),
        category: z.enum(["value", "usability", "feasibility", "viability", "compliance", "operational"]),
        description: z.string(),
        likelihood: LevelSchema,
        impact: LevelSchema,
        mitigation: z.string(),
        earlyWarningSignal: z.string().describe("Leading indicator that the risk is materialising"),
        ownerRole: OwnerRoleSchema,
      }),
    )
    .min(1),
  assumptions: z
    .array(
      z.object({
        id: id("as-edge-platform-coverage"),
        statement: z.string(),
        riskIfWrong: z.string(),
        validationMethod: z.string().describe("Experiment, interview, prototype or data pull that tests it"),
        validateBy: z.string().describe("Release phase id or ISO date by which it is validated"),
        confidence: ConfidenceSchema,
      }),
    )
    .min(1),
  openQuestions: z.array(
    z.object({
      id: id("oq-edge-platforms"),
      question: z.string(),
      ownerRole: OwnerRoleSchema,
      blocking: z.boolean().describe("True if design or engineering cannot proceed without an answer"),
      neededBy: z.string().nullable().describe("Release phase id or ISO date"),
    }),
  ),
  prioritizationRationale: z.string().describe("How RICE, MoSCoW, dependencies and risk combined into the scope and phase order"),
  handoff: z.object({
    forDesign: z.array(z.string()).min(1).describe("What the CDO must design first and the key UX constraints"),
    forEngineering: z.array(z.string()).min(1).describe("What the CTO must architect for: hard constraints, integrations, data needs"),
    forMarketing: z.array(z.string()).min(1).describe("Positioning and proof points the CMO can use"),
  }),
});

export type PrdOutput = z.infer<typeof PrdSchema>;
