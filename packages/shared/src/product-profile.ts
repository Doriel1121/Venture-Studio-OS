import { z } from "zod";

/**
 * The structured "company brain" for one product. Every agent receives it as context,
 * so the richer and more precise it is, the better every agent's output.
 * All sections are optional-by-default (empty arrays / nulls) so a product can start
 * as an idea and be filled in over time by the CEO and by the agents themselves.
 */

const str = (description: string) => z.string().describe(description);

export const PersonaSchema = z.object({
  id: str("Stable slug, e.g. 'growth-engineer'. Referenced by other artifacts."),
  name: str("Short persona label"),
  role: str("Job title / role"),
  companySize: str("Typical company size, e.g. '50-500 employees'").nullable(),
  goals: z.array(z.string()),
  painPoints: z.array(z.string()),
  buyingTriggers: z.array(z.string()).describe("Events that make them start looking for a solution"),
  objections: z.array(z.string()),
  isBuyer: z.boolean().describe("Signs / approves the purchase"),
  isUser: z.boolean().describe("Uses the product day to day"),
});
export type Persona = z.infer<typeof PersonaSchema>;

export const PricingTierSchema = z.object({
  name: z.string(),
  priceMonthlyUsd: z.number().nonnegative().nullable(),
  billing: z.enum(["monthly", "annual", "usage", "one_time", "custom"]),
  limits: z.array(z.string()).describe("Usage limits, e.g. '100k monthly tracked users'"),
  features: z.array(z.string()),
  targetPersonaIds: z.array(z.string()),
});

export const CompetitorRefSchema = z.object({
  name: z.string(),
  url: z.string().nullable(),
  positioning: z.string().nullable(),
  notes: z.string().nullable(),
});

export const OkrSchema = z.object({
  objective: z.string(),
  keyResults: z.array(
    z.object({
      metric: z.string(),
      baseline: z.number().nullable(),
      target: z.number(),
      unit: z.string(),
      dueDate: z.string().nullable().describe("ISO date"),
    }),
  ),
});

export const ProductProfileSchema = z.object({
  vision: z.string().nullable().describe("Where the product is going in 3-5 years"),
  mission: z.string().nullable(),
  problemStatement: z.string().nullable(),
  valueProposition: z.string().nullable(),
  differentiators: z.array(z.string()).default([]),
  category: z.string().nullable().describe("Market category, e.g. 'Experimentation platform'"),
  businessModel: z.enum(["b2b_saas", "b2c_saas", "marketplace", "usage_based", "hybrid"]).nullable(),
  targetMarkets: z.array(z.string()).default([]).describe("Geographies / segments"),
  personas: z.array(PersonaSchema).default([]),
  jobsToBeDone: z.array(z.string()).default([]),
  pricing: z.array(PricingTierSchema).default([]),
  knownCompetitors: z.array(CompetitorRefSchema).default([]),
  northStarMetric: z
    .object({ name: z.string(), definition: z.string(), target: z.string().nullable() })
    .nullable()
    .default(null),
  okrs: z.array(OkrSchema).default([]),
  brand: z
    .object({
      voice: z.string().nullable(),
      toneRules: z.array(z.string()),
      bannedPhrases: z.array(z.string()),
      primaryColors: z.array(z.string()).describe("Hex colors"),
      typography: z.string().nullable(),
    })
    .nullable()
    .default(null),
  technical: z
    .object({
      preferredStack: z.array(z.string()),
      hosting: z.string().nullable(),
      repositories: z.array(z.object({ name: z.string(), url: z.string(), purpose: z.string() })),
      integrations: z.array(z.string()),
      constraints: z.array(z.string()).describe("Hard technical constraints, e.g. 'p99 assignment latency < 10ms'"),
    })
    .nullable()
    .default(null),
  compliance: z.array(z.string()).default([]).describe("e.g. GDPR, SOC 2 Type II, CCPA"),
  gtm: z
    .object({
      motion: z.enum(["product_led", "sales_led", "community_led", "hybrid"]).nullable(),
      channels: z.array(z.string()),
      communities: z.array(z.string()).describe("Specific subreddits, groups, forums"),
      launchDate: z.string().nullable(),
    })
    .nullable()
    .default(null),
  constraints: z.array(z.string()).default([]).describe("Business constraints: budget, timeline, team, legal"),
  /** For existing products: what is shipped today (evidence-based, from the codebase). Agents build on this. */
  currentCapabilities: z.array(z.string()).default([]),
  /** For existing products: known gaps, risks and tech debt in the current implementation. */
  knownGaps: z.array(z.string()).default([]),
  glossary: z.array(z.object({ term: z.string(), definition: z.string() })).default([]),
  links: z.array(z.object({ label: z.string(), url: z.string() })).default([]),
});

export type ProductProfile = z.infer<typeof ProductProfileSchema>;

export const EMPTY_PRODUCT_PROFILE: ProductProfile = ProductProfileSchema.parse({
  vision: null,
  mission: null,
  problemStatement: null,
  valueProposition: null,
  category: null,
  businessModel: null,
});
