import { z } from "zod";
import { ConfidenceSchema, EvidenceSchema } from "../common.js";

const id = (example: string) => z.string().describe(`Stable kebab-case id, e.g. '${example}'`);
const evidenceList = (what: string) =>
  z.array(EvidenceSchema).describe(`Evidence supporting ${what}. Cite only URLs from <research_evidence>; otherwise isAssumption=true and sourceUrl=null.`);
const scale = (what: string) => z.number().int().min(1).max(5).describe(`${what} on a 1-5 scale (1 = lowest, 5 = highest)`);

const ResearchQuestionSchema = z.object({
  id: id("rq-flicker-prevalence"),
  question: z.string().describe("A decision-relevant question this research set out to answer"),
  answer: z.string().describe("The concise answer found, or what remains unknown"),
  status: z.enum(["answered", "partially_answered", "unanswered"]),
  confidence: ConfidenceSchema,
});

const MethodologySchema = z.object({
  approach: z.string().describe("How the research was conducted (desk research, social listening, review mining, pricing-page teardown, etc.)"),
  sourceTypes: z
    .array(
      z.object({
        type: z.enum(["vendor_site", "pricing_page", "review_site", "community_forum", "social_media", "news", "analyst_report", "documentation", "blog", "other"]),
        count: z.number().int().min(0).describe("Number of provided sources of this type actually used"),
        notes: z.string().describe("What this source type contributed and its bias"),
      }),
    )
    .describe("Breakdown of the evidence base by source type"),
  sourcesConsulted: z.number().int().min(0).describe("Total distinct sources from <research_evidence> cited in this report"),
  limitations: z.array(z.string()).min(1).describe("Biases and gaps that limit confidence (sample bias, vendor self-reporting, recency, missing segments)"),
});

const MarketEstimateSchema = z.object({
  value: z.number().min(0).describe("Point estimate in the given unit"),
  low: z.number().min(0).describe("Low end of the plausible range, same unit"),
  high: z.number().min(0).describe("High end of the plausible range, same unit"),
  unit: z.enum(["usd_per_year", "companies", "users"]).describe("Unit of value/low/high. Use the same unit across TAM/SAM/SOM whenever possible."),
  method: z.enum(["top_down", "bottom_up", "value_theory"]),
  calculation: z.string().describe("Explicit arithmetic, e.g. '12,000 companies × 30% fit × $6,000 ACV = $21.6M'"),
  assumptions: z.array(z.string()).min(1).describe("Every input of the calculation that is not directly evidenced"),
  confidence: ConfidenceSchema,
  evidence: evidenceList("the inputs of this estimate"),
});

const MarketSchema = z.object({
  categoryDefinition: z.string().describe("Precise definition of the market category and its boundaries (what is in / out)"),
  adjacentCategories: z.array(z.string()).describe("Neighbouring categories buyers compare against or budget from"),
  tam: MarketEstimateSchema.describe("Total addressable market"),
  sam: MarketEstimateSchema.describe("Serviceable addressable market given ICP, geography and product scope"),
  som: MarketEstimateSchema.describe("Serviceable obtainable market in 24-36 months given GTM capacity"),
  marketMaturity: z.enum(["emerging", "growing", "mature", "consolidating", "declining"]),
  buyingDynamics: z.string().describe("Who buys, budget owner, typical sales cycle, procurement friction, switching costs"),
});

const TrendSchema = z.object({
  id: id("tr-edge-compute-adoption"),
  title: z.string(),
  description: z.string(),
  direction: z.enum(["tailwind", "headwind", "neutral"]).describe("Effect of the trend on this product"),
  timeHorizon: z.enum(["now", "1_2_years", "3_5_years"]),
  implication: z.string().describe("Concrete implication for product scope, positioning or GTM"),
  confidence: ConfidenceSchema,
  evidence: evidenceList("this trend"),
});

const PricePointSchema = z.object({
  plan: z.string().describe("Plan/tier name as published, or 'custom'"),
  priceUsdPerMonth: z.number().min(0).nullable().describe("Monthly list price in USD; null when not public"),
  billingBasis: z.string().describe("Metering basis, e.g. 'per MTU', 'per seat', 'per event volume', 'flat'"),
  notes: z.string().nullable(),
});

const CompetitorSchema = z.object({
  id: id("optimizely"),
  name: z.string(),
  url: z.string().nullable().describe("Vendor homepage (from the product profile or evidence); null if unknown"),
  segment: z.enum(["enterprise_suite", "marketer_cro_tool", "feature_flag_platform", "developer_experimentation", "open_source", "edge_native", "adjacent"]),
  positioning: z.string().describe("How the vendor positions itself, in one or two sentences"),
  targetCustomer: z.string(),
  pricingModel: z.enum(["free", "freemium", "usage_based", "seat_based", "tiered", "enterprise_quote", "open_core", "unknown"]),
  pricePoints: z.array(PricePointSchema).describe("Observed price points; empty only if nothing is public"),
  keyFeatures: z.array(z.string()).min(1),
  strengths: z.array(z.string()).min(1),
  weaknesses: z.array(z.string()).min(1).describe("Weaknesses evidenced by users or structure, not wishful thinking"),
  architecture: z.enum(["client_side", "server_side", "edge", "hybrid", "unknown"]).describe("Where variant assignment/rendering happens"),
  differentiationVsUs: z.string().describe("Where we win and where they win, honestly"),
  threatLevel: scale("Competitive threat to this product"),
  evidence: evidenceList("claims about this competitor"),
});

const LandscapeSchema = z.object({
  summary: z.string().describe("The shape of the competitive field in 3-5 sentences"),
  positioningAxes: z
    .object({
      xAxis: z.string().describe("Positioning map x-axis, e.g. 'marketer-led ↔ engineer-led'"),
      yAxis: z.string().describe("Positioning map y-axis, e.g. 'client-side ↔ edge/server-side'"),
      placements: z
        .array(z.object({ competitorId: z.string().describe("Competitor id, or 'us' for this product"), x: z.number().min(-5).max(5), y: z.number().min(-5).max(5) }))
        .describe("Coordinates on a -5..5 grid"),
    })
    .describe("A 2x2 positioning map"),
  whitespace: z.array(z.string()).min(1).describe("Underserved positions no competitor owns convincingly"),
  tableStakes: z.array(z.string()).describe("Capabilities buyers will assume; missing them disqualifies us"),
});

const PersonaSchema = z.object({
  id: id("growth-engineer"),
  name: z.string(),
  role: z.string(),
  firmographics: z.object({
    companySize: z.string(),
    industries: z.array(z.string()),
    regions: z.array(z.string()),
    techStack: z.array(z.string()).describe("Stack signals that indicate fit"),
  }),
  isBuyer: z.boolean(),
  isUser: z.boolean(),
  goals: z.array(z.string()).min(1),
  pains: z.array(z.string()).min(1),
  jobsToBeDone: z.array(z.string()).min(1).describe("'When <situation>, I want <motivation>, so I can <outcome>'"),
  buyingTriggers: z.array(z.string()),
  objections: z.array(z.string()),
  channels: z.array(z.string()).describe("Where this persona actually hangs out and learns (specific communities, publications)"),
  willingnessToPay: z.object({
    signal: z.enum(["low", "medium", "high", "unknown"]),
    rangeUsdPerMonth: z.string().nullable().describe("Indicative monthly budget range, e.g. '$300-$1,500'"),
    rationale: z.string(),
  }),
  evidence: evidenceList("this persona"),
});

const PainPointSchema = z.object({
  id: id("pp-client-side-flicker"),
  title: z.string(),
  description: z.string().describe("The pain in the user's own terms, with the mechanism causing it"),
  personaIds: z.array(z.string()).min(1).describe("Ids of affected personas in this report"),
  severity: scale("Severity (cost when it happens)"),
  frequency: scale("Frequency (how often it happens)"),
  currentWorkaround: z.string().describe("What people do today instead, and what it costs them"),
  quantifiedImpact: z.string().nullable().describe("Quantified cost if evidenced (time, money, conversion); null if not"),
  evidence: z.array(EvidenceSchema).min(1).describe("At least one item; cite only <research_evidence> URLs, otherwise mark as assumption"),
  confidence: ConfidenceSchema,
});

const JobToBeDoneSchema = z.object({
  id: id("jtbd-learn-this-week"),
  personaId: z.string(),
  situation: z.string().describe("When ..."),
  motivation: z.string().describe("I want to ..."),
  outcome: z.string().describe("So I can ..."),
  importance: scale("Importance to the persona"),
  satisfaction: scale("Satisfaction with current solutions"),
  painPointIds: z.array(z.string()).describe("Pain points that block this job"),
});

const OpportunitySchema = z.object({
  id: id("opp-edge-no-flicker"),
  title: z.string(),
  rationale: z.string().describe("Why this is a real opportunity, tied to evidence"),
  painPointIds: z.array(z.string()).min(1),
  personaIds: z.array(z.string()).min(1),
  competitorGap: z.string().describe("Which competitors fail to serve this and why"),
  estimatedImpact: z.enum(["low", "medium", "high"]),
  effortSignal: z.enum(["low", "medium", "high"]).describe("Rough build effort signal for the CPO/CTO"),
  riceScore: z
    .object({
      reach: z.number().min(0).describe("Share of ICP accounts affected per quarter, 0-100"),
      impact: z.number().min(0).max(3).describe("0.25 minimal, 0.5 low, 1 medium, 2 high, 3 massive"),
      confidence: z.number().min(0).max(100).describe("Percent"),
      effort: z.number().min(0.1).describe("Person-months"),
      score: z.number().min(0).describe("reach × impact × (confidence/100) / effort"),
    })
    .describe("RICE prioritization"),
  confidence: ConfidenceSchema,
});

const RiskSchema = z.object({
  id: id("risk-incumbent-edge-launch"),
  category: z.enum(["market", "competitive", "technical", "regulatory", "go_to_market", "financial"]),
  risk: z.string(),
  likelihood: scale("Likelihood"),
  impact: scale("Impact"),
  mitigation: z.string(),
  earlyWarningSignal: z.string().describe("Observable signal that the risk is materializing"),
});

const HypothesisSchema = z.object({
  id: id("hyp-flicker-top-3-pain"),
  hypothesis: z.string().describe("Falsifiable statement: 'We believe <X> is true for <segment>'"),
  riskiestAssumption: z.boolean().describe("True if the business fails when this is false"),
  method: z.enum(["customer_interviews", "survey", "landing_page_test", "fake_door", "concierge_mvp", "prototype_usability_test", "pricing_test", "community_poll", "data_analysis"]),
  sampleSize: z.string().describe("Planned sample, e.g. '12 interviews with growth engineers at 50-1000 employee companies'"),
  successThreshold: z.string().describe("Pre-registered pass criterion, e.g. '≥ 7/12 rank flicker in their top-3 testing pains'"),
  linkedIds: z
    .array(z.string())
    .describe("Ids in this report this hypothesis tests: pain point, persona, job-to-be-done, opportunity, competitor, trend or risk ids, or 'market-tam' / 'market-sam' / 'market-som'"),
  costUsd: z.number().min(0).describe("Estimated cash cost"),
  durationDays: z.number().int().min(1),
});

const RecommendationSchema = z.object({
  decision: z.enum(["go", "go_with_conditions", "pivot", "no_go"]),
  rationale: z.string().describe("Why, tied to the strongest evidence and the biggest risk"),
  conditions: z.array(z.string()).describe("Conditions that must hold (or be validated) for the decision to stand"),
  beachheadSegment: z.string().describe("The single narrow segment to win first"),
  mvpFocus: z.array(z.string()).min(1).describe("Capabilities the CPO should prioritise, most important first"),
  explicitlyOutOfScope: z.array(z.string()).describe("What the MVP should NOT attempt, with reason"),
  confidence: ConfidenceSchema,
});

export const ResearchOutputSchema = z.object({
  executiveSummary: z.string().describe("4-6 sentences: the market, the sharpest pain, the gap, the recommendation"),
  keyFindings: z.array(z.string()).min(3).max(8).describe("The most decision-relevant findings, each one sentence with a number where available"),
  researchQuestions: z.array(ResearchQuestionSchema).min(3),
  methodology: MethodologySchema,
  market: MarketSchema,
  trends: z.array(TrendSchema).min(2),
  competitors: z.array(CompetitorSchema).min(3),
  competitiveLandscape: LandscapeSchema,
  personas: z.array(PersonaSchema).min(1).describe("Reuse product-profile persona ids where the persona matches"),
  painPoints: z.array(PainPointSchema).min(3).describe("Ordered by severity × frequency, highest first"),
  jobsToBeDone: z.array(JobToBeDoneSchema).min(2),
  opportunities: z.array(OpportunitySchema).min(2).describe("Ordered by RICE score, highest first"),
  risks: z.array(RiskSchema).min(3),
  validationPlan: z.array(HypothesisSchema).min(2).describe("Next experiments to de-risk, riskiest first"),
  profileCorrections: z
    .array(
      z.object({
        field: z.string().describe("Product profile field, e.g. 'problemStatement' or 'personas.growth-engineer.painPoints'"),
        currentBelief: z.string(),
        finding: z.string(),
        status: z.enum(["confirmed", "refined", "contradicted", "unverified"]),
      }),
    )
    .describe("How the evidence confirms or corrects hypotheses in the product profile"),
  recommendation: RecommendationSchema,
  openQuestions: z.array(z.string()).describe("Questions the evidence could not answer"),
});

export type ResearchOutput = z.infer<typeof ResearchOutputSchema>;
