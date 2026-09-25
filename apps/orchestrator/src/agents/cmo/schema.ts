import { z } from "zod";
import { ConfidenceSchema, EvidenceSchema } from "../common.js";

const id = (example: string) => z.string().describe(`Stable kebab-case id, e.g. '${example}'`);
const usd = (what: string) => z.number().min(0).describe(`${what}, in USD`);
const evidenceList = (what: string) =>
  z
    .array(EvidenceSchema)
    .describe(`Evidence supporting ${what}. Cite only URLs from <research_evidence>; otherwise isAssumption=true and sourceUrl=null.`);

export const CHANNELS = [
  "reddit",
  "x",
  "linkedin",
  "facebook_groups",
  "hacker_news",
  "dev_to",
  "indie_hackers",
  "product_hunt",
  "discord_slack",
  "github",
  "seo",
  "newsletter",
  "youtube",
  "podcast",
  "paid_social",
  "paid_search",
] as const;

export const CONTENT_FORMATS = [
  "thread",
  "post",
  "comment_reply",
  "article",
  "tutorial",
  "benchmark_report",
  "code_sample",
  "short_video",
  "avatar_video",
  "demo",
  "carousel",
  "newsletter_issue",
  "landing_page",
  "ama",
] as const;

export const PRODUCTION_METHODS = [
  "in_house_ai",
  "heygen_avatar_video",
  "runway_generative_video",
  "screen_recording",
  "human",
  "human_plus_ai",
] as const;

export const FUNNEL_STAGES = ["awareness", "acquisition", "signup", "activation", "retention", "revenue", "referral"] as const;

const OWNER_ROLES = ["cmo", "ceo", "cpo", "cto", "dev", "founder"] as const;

// ─── Situation & growth model ─────────────────────────────────────────────────

const SituationSchema = z.object({
  productStage: z
    .enum(["pre_launch", "private_beta", "public_beta", "launched", "scaling"])
    .describe("Go-to-market stage inferred from product status and <metrics>; drives which funnel stages matter now"),
  planningHorizonWeeks: z.number().int().min(1).max(13).describe("Weeks this plan covers; the calendar must span exactly weeks 1..N"),
  metricsReadout: z
    .string()
    .describe("Plain reading of <metrics> (MRR, signups, CAC, LTV, churn, trend vs previous snapshot). Say 'no data yet' explicitly when values are zero/null."),
  budgetReadout: z.string().describe("Remaining monthly budget from <budget> and what share this plan requests"),
  constraintsHonored: z
    .array(z.string())
    .min(1)
    .describe("Binding constraints this plan obeys: brand rules, organic-first strategy from <memories>, CEO instructions, compliance regimes"),
  upstreamInputsUsed: z.array(z.string()).describe("Upstream artifacts relied on (e.g. 'research: personas, pain points, competitors'; 'prd: requirements')"),
});

const FunnelStageSchema = z.object({
  id: id("fs-signup"),
  stage: z.enum(FUNNEL_STAGES),
  definition: z.string().describe("Exact, instrumentable definition of reaching this stage (the event that counts)"),
  metricName: z.string().describe("Metric measured at this stage, e.g. 'waitlist signups'"),
  currentValue: z.number().min(0).nullable().describe("Current value from <metrics> for the horizon-equivalent period; null when not measured yet"),
  targetValue: z.number().min(0).describe("Target by end of the planning horizon, same unit as currentValue"),
  unit: z.string().describe("Unit, e.g. 'impressions', 'visits', 'signups', 'accounts'"),
  conversionToNextStage: z
    .number()
    .min(0)
    .max(1)
    .nullable()
    .describe("Assumed conversion rate (0-1) from this stage to the next; null for the last stage"),
  conversionBasis: z.string().describe("Where the conversion assumption comes from (evidence, memory, or labelled industry heuristic)"),
  isAssumption: z.boolean(),
  confidence: ConfidenceSchema,
});

const GrowthModelSchema = z.object({
  northStarMetric: z.string().describe("The product's north-star metric (from <product>)"),
  northStarLinkage: z
    .string()
    .describe("Causal chain from this plan's funnel to the north-star metric, including why the current bottleneck stage is the one to push"),
  bottleneckStageId: z.string().describe("Funnel stage id that currently limits growth most"),
  stages: z.array(FunnelStageSchema).min(3).describe("Ordered funnel stages, top to bottom"),
  modelArithmetic: z.string().describe("Explicit arithmetic tying stage targets together, e.g. '60,000 impressions × 4% = 2,400 visits × 8% = 192 signups'"),
});

// ─── Positioning & messaging ──────────────────────────────────────────────────

const MessagingPillarSchema = z.object({
  id: id("pillar-flicker-free"),
  name: z.string(),
  message: z.string().describe("One-sentence claim in the brand voice, measurable where possible, no banned phrases"),
  differentiator: z.string().describe("Which product differentiator this pillar expresses"),
  painPointIds: z.array(z.string()).describe("Research pain point ids this pillar answers"),
  requirementIds: z.array(z.string()).describe("PRD requirement ids that make the claim true (empty if no PRD)"),
  proofPoints: evidenceList("the pillar claim"),
  claimsToAvoid: z.array(z.string()).describe("Tempting claims we cannot yet substantiate and must not make"),
});

const PersonaValuePropSchema = z.object({
  personaId: z.string().describe("Persona id from research (or <product> personas when research is absent)"),
  headline: z.string().describe("Headline in the persona's own vocabulary"),
  valueProp: z.string().describe("Outcome-led value proposition for this persona"),
  pillarIds: z.array(z.string()).min(1),
  painPointIds: z.array(z.string()),
  primaryCta: z.string().describe("The single call to action for this persona at the current stage"),
  wateringHoles: z.array(z.string()).describe("Where this persona actually spends attention (communities, newsletters, creators)"),
});

const ObjectionSchema = z.object({
  id: id("obj-ai-code-trust"),
  personaId: z.string(),
  objection: z.string().describe("The objection as the persona would phrase it"),
  response: z.string().describe("Honest answer; concede limitations where true"),
  proofPillarId: z.string().nullable().describe("Messaging pillar id that backs the response, or null"),
});

const CompetitorMessageSchema = z.object({
  competitorId: z.string().nullable().describe("Research competitor id, or null if not in research"),
  competitorName: z.string(),
  theirMessage: z.string().describe("How they position themselves (observed, not invented)"),
  ourCounterPosition: z.string().describe("How we position against it without disparagement"),
  sourceUrl: z.string().nullable().describe("URL from <research_evidence>; null if based on general knowledge"),
});

const PositioningSchema = z.object({
  positioningStatement: z
    .string()
    .describe("For <target> who <need>, <product> is a <category> that <key benefit>; unlike <alternative>, it <differentiator>"),
  primaryAlternative: z.string().describe("What the ICP does today instead (incumbent tool, in-house flags, doing nothing)"),
  pillars: z.array(MessagingPillarSchema).min(2).max(5),
  personaValueProps: z.array(PersonaValuePropSchema).min(1),
  objectionHandling: z.array(ObjectionSchema).min(2),
  competitorMessaging: z.array(CompetitorMessageSchema),
});

// ─── Channels ─────────────────────────────────────────────────────────────────

const CommunitySchema = z.object({
  id: id("com-r-nextjs"),
  name: z.string().describe("Exact community name, e.g. 'r/nextjs', 'Show HN', 'Next.js Discord #showcase'"),
  audienceFit: z.string().describe("Why the ICP is here and what they come for"),
  selfPromotionRules: z
    .string()
    .describe("The community's self-promotion / link / disclosure rules as currently understood. Mark 'to verify' when not evidenced."),
  ruleSourceUrl: z.string().nullable().describe("URL from <research_evidence> documenting the rules; null if not evidenced"),
  complianceApproach: z.string().describe("Exactly how we comply: participation ratio, disclosure wording, link placement, mod pre-approval"),
  rulesVerifiedBeforePosting: z.boolean().describe("True = plan requires re-reading the live rules/sidebar before every post"),
});

const ChannelSchema = z.object({
  id: id("ch-reddit"),
  channel: z.enum(CHANNELS),
  kind: z.enum(["community", "social", "owned", "earned", "paid"]).describe("community channels MUST list communities with rules"),
  personaIds: z.array(z.string()).min(1),
  rationale: z.string().describe("Why this channel fits the ICP now (evidence or labelled assumption)"),
  communities: z.array(CommunitySchema).describe("Specific communities/groups/tags used on this channel; required for community channels"),
  tactic: z.string().describe("The concrete play (e.g. 'value-first technical write-ups with data, product mentioned only in disclosure')"),
  contentFormats: z.array(z.enum(CONTENT_FORMATS)).min(1),
  cadence: z.string().describe("Posting / engagement cadence, e.g. '1 post + 5 genuine replies per week'"),
  ownerRole: z.enum(OWNER_ROLES),
  expectedMonthlyReach: z.number().int().min(0).describe("Expected impressions/views per month"),
  expectedMonthlySignups: z.number().int().min(0),
  paidSpendUsd: usd("Paid budget allocated to this channel within the horizon (must match its distribution line items)"),
  cacEstimateUsd: z.number().min(0).nullable().describe("Estimated cash CAC per signup (spend / signups); null if no spend"),
  cacAssumptions: z.string().describe("Inputs behind the CAC and reach estimates, including time cost not counted in cash CAC"),
  priority: z.enum(["p0", "p1", "p2"]),
  evidence: evidenceList("the channel choice"),
});

// ─── Content ──────────────────────────────────────────────────────────────────

const ContentItemSchema = z.object({
  id: id("ci-flicker-benchmark"),
  title: z.string(),
  format: z.enum(CONTENT_FORMATS),
  channelId: z.string().describe("Channel id from channelStrategy"),
  communityId: z.string().nullable().describe("Community id within that channel, or null"),
  personaId: z.string(),
  pillarId: z.string().describe("Messaging pillar id"),
  painPointIds: z.array(z.string()),
  hook: z.string().describe("First line / first 3 seconds; specific, no clickbait, no banned phrases"),
  outline: z.array(z.string()).min(2).describe("Beats / sections in order"),
  cta: z.string().describe("Low-friction call to action appropriate to the community's rules"),
  productionMethod: z.enum(PRODUCTION_METHODS),
  productionNotes: z.string().describe("Tooling and steps, e.g. 'HeyGen avatar, script from outline, human fact-check of every number'"),
  productionCostUsd: usd("Incremental cash cost to produce this item"),
  budgetLineItemId: z.string().nullable().describe("Content-production line item that funds it; null when cost is 0"),
  repurposedFromId: z.string().nullable().describe("Content item id this is derived from (repurposing), or null"),
  publishWeek: z.number().int().min(1).describe("Week number within the planning horizon"),
  experimentId: z.string().nullable().describe("Experiment id this item participates in, or null"),
  successMetric: z.string().describe("What 'worked' means for this item, with a number"),
});

const SampleCopySchema = z.object({
  id: id("copy-r-webdev-benchmark"),
  channelId: z.string(),
  communityId: z.string().nullable(),
  contentItemId: z.string().nullable().describe("Content item this copy realizes, or null"),
  personaId: z.string(),
  title: z.string().nullable().describe("Post title if the platform has one"),
  body: z.string().describe("Ready-to-post text in the brand voice. Authentic, useful on its own, no spam, no banned phrases"),
  disclosure: z.string().describe("Explicit affiliation disclosure as it appears in the post (e.g. 'I'm building OptiFlow')"),
  placeholders: z
    .array(z.string())
    .describe("Tokens like '{{p75_cls_delta}}' that must be replaced with measured values before posting; never post estimates as facts"),
  complianceNotes: z.array(z.string()).min(1).describe("Platform/community rules this copy respects and pre-post checks"),
  brandVoiceCheck: z.string().describe("How the copy satisfies the voice and tone rules"),
});

// ─── Budget ───────────────────────────────────────────────────────────────────

const BudgetLineItemSchema = z.object({
  id: id("bl-heygen-creator"),
  category: z.enum(["content_production", "distribution"]),
  description: z.string(),
  vendorOrTool: z.string().describe("Vendor / tool / platform, e.g. 'HeyGen', 'X Ads'"),
  channelId: z.string().nullable().describe("Channel this spend serves, or null for cross-channel"),
  amountUsd: usd("Amount requested"),
  pricingBasis: z.string().describe("How the amount was derived (plan tier, unit price × quantity); label unverified prices as assumptions"),
  rationale: z.string(),
  expectedOutcome: z.string().describe("Measurable outcome this spend should buy"),
  releaseCondition: z
    .string()
    .describe("When the money may actually be spent, e.g. 'immediately' or 'only after exp-x passes its success criterion'"),
});

const BudgetAllocationSchema = z.object({
  remainingBudgetUsdAtPlanning: usd("Remaining monthly budget read from <budget>"),
  spendingPolicy: z.string().describe("Organic-first policy: what is gated, what triggers release, what is never bought"),
  lineItems: z.array(BudgetLineItemSchema).min(1),
  contentProductionTotalUsd: usd("Sum of content_production line items"),
  distributionTotalUsd: usd("Sum of distribution line items"),
  totalRequestedUsd: usd("contentProductionTotalUsd + distributionTotalUsd; the amount the CEO is asked to authorize"),
  unallocatedReserveUsd: usd("remainingBudgetUsdAtPlanning − totalRequestedUsd, left untouched"),
});

// ─── Experiments, KPIs, measurement ───────────────────────────────────────────

const ExperimentSchema = z.object({
  id: id("exp-reddit-hook-method-first"),
  hypothesis: z.string().describe("'We believe <change> for <persona> will <effect> because <reason>'"),
  channelId: z.string(),
  contentItemIds: z.array(z.string()).describe("Content items used as control/variants"),
  variants: z.array(z.string()).min(2).describe("Control and variant descriptions"),
  metric: z.string().describe("Primary metric with exact definition"),
  baseline: z.number().nullable().describe("Current value; null if not measured yet (then the first cohort sets it)"),
  target: z.number().describe("Value that counts as a win, same unit as baseline"),
  unit: z.string(),
  minimumSample: z.number().int().min(1).describe("Minimum observations per variant before judging"),
  sampleUnit: z.string().describe("What minimumSample counts, e.g. 'landing visits'"),
  durationDays: z.number().int().min(1),
  budgetUsd: usd("Cash cost of the experiment (0 for organic)"),
  successCriterion: z.string().describe("Precise decision rule for scaling"),
  killCriterion: z.string().describe("Precise rule for stopping early / abandoning"),
  decisionOwner: z.enum(OWNER_ROLES),
});

const KpiSchema = z.object({
  id: id("kpi-ltv-cac"),
  name: z.string(),
  definition: z.string(),
  formula: z.string().describe("Exact formula with named inputs, e.g. 'LTV / blended CAC'"),
  channelId: z.string().nullable().describe("Channel id for per-channel KPIs (e.g. ROI), null for blended"),
  current: z.number().nullable().describe("Current value from <metrics>; null if unmeasured"),
  target: z.number().describe("Numeric target"),
  unit: z.string(),
  direction: z.enum(["at_least", "at_most"]),
  dataSource: z.string().describe("Where the inputs come from (analytics, billing, UTM report, studio ledger)"),
  reviewCadence: z.enum(["daily", "weekly", "biweekly", "monthly"]),
});

const TrackingEventSchema = z.object({
  name: z.string().describe("snake_case event name"),
  trigger: z.string(),
  properties: z.array(z.string()).describe("Properties captured, e.g. 'utm_source', 'content_id'; no personal data beyond what consent allows"),
  funnelStageId: z.string(),
});

const MeasurementPlanSchema = z.object({
  utm: z.object({
    source: z.string().describe("Rule for utm_source values"),
    medium: z.string().describe("Rule for utm_medium values"),
    campaign: z.string().describe("Rule for utm_campaign values"),
    content: z.string().describe("Rule for utm_content (should carry the content item id)"),
    example: z.string().describe("A complete example URL"),
  }),
  attributionModel: z.enum(["first_touch", "last_non_direct_click", "linear", "position_based", "self_reported_plus_utm"]),
  attributionRationale: z.string().describe("Why this model fits the volume/stage, and its known blind spots (dark social)"),
  trackingEvents: z.array(TrackingEventSchema).min(2),
  reportingCadence: z.string(),
  reports: z.array(z.string()).describe("Named reports/dashboards and their audience"),
  privacyNotes: z.string().describe("Consent, cookie and data-minimisation rules for tracking (GDPR/CCPA)"),
});

const FeedbackLoopSchema = z.object({
  id: id("fl-channel-cac-readout"),
  trigger: z.string().describe("Event or date that triggers the write-back, e.g. 'experiment reaches decision', 'end of week 2'"),
  learningCaptured: z.string().describe("What result is recorded (metric, winner, context)"),
  memoryKind: z.enum(["insight", "fact", "strategy"]),
  writtenTo: z.string().describe("Where it goes: product memory, studio memory, product profile gtm section"),
  decisionItInforms: z.string().describe("Which future decision uses it (budget release, channel kill, messaging change)"),
  owner: z.enum(OWNER_ROLES),
});

const RiskSchema = z.object({
  id: id("risk-reddit-self-promo-ban"),
  category: z.enum(["platform_tos", "disclosure_ftc", "privacy_gdpr", "email_can_spam", "brand_safety", "budget", "reputational", "claims_substantiation", "other"]),
  description: z.string(),
  likelihood: z.enum(["low", "medium", "high"]),
  impact: z.enum(["low", "medium", "high"]),
  mitigation: z.string().describe("Concrete preventive control and response"),
  channelIds: z.array(z.string()),
});

const CalendarWeekSchema = z.object({
  week: z.number().int().min(1),
  theme: z.string(),
  contentItemIds: z.array(z.string()),
  experimentIds: z.array(z.string()).describe("Experiments running or deciding this week"),
  milestones: z.array(z.string()).describe("Decision points, budget gates, reviews"),
});

const AssumptionSchema = z.object({
  id: id("as-reddit-ctr"),
  statement: z.string(),
  confidence: ConfidenceSchema,
  howToValidate: z.string().describe("Which experiment / metric confirms or refutes it, and by when"),
});

export const CampaignSchema = z.object({
  campaignName: z.string().describe("Short name of the campaign/growth plan"),
  executiveSummary: z.string().describe("4-6 sentences: goal, bet, channels, budget ask, expected outcome, key risk"),
  situation: SituationSchema,
  growthModel: GrowthModelSchema,
  positioningAndMessaging: PositioningSchema,
  channelStrategy: z.array(ChannelSchema).min(2).describe("Channels in priority order"),
  contentPlan: z.array(ContentItemSchema).min(4),
  sampleCopy: z.array(SampleCopySchema).min(3).max(6),
  budgetAllocation: BudgetAllocationSchema,
  experiments: z.array(ExperimentSchema).min(2),
  kpis: z.array(KpiSchema).min(4).describe("Must include CAC, LTV, LTV:CAC, activation and at least one per-channel ROI/cost KPI"),
  measurementPlan: MeasurementPlanSchema,
  feedbackLoop: z.array(FeedbackLoopSchema).min(2),
  risks: z.array(RiskSchema).min(3),
  calendar: z.array(CalendarWeekSchema).min(1).describe("One entry per week 1..planningHorizonWeeks"),
  assumptions: z.array(AssumptionSchema).min(1),
  openQuestionsForCeo: z.array(z.string()).describe("Decisions the CEO must make; empty if none"),
});

export type Campaign = z.infer<typeof CampaignSchema>;
export type CampaignChannel = Campaign["channelStrategy"][number];
