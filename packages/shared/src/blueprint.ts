import { z } from "zod";
import type { ProductProfile } from "./product-profile.js";

/**
 * The CEO-approved Product Blueprint. Five fields, extracted in conversation, then frozen.
 * Agents treat a stored blueprint as immutable scope — they may not invent a new problem,
 * audience, commercial model, or technical envelope.
 */
export const BLUEPRINT_FIELDS = ["coreProblem", "solution", "targetAudience", "businessModel", "technicalConstraints"] as const;
export type BlueprintField = (typeof BLUEPRINT_FIELDS)[number];

/** Shorter than this does not count as an extracted field. Keeps "yes" and "TBD" off the card. */
export const BLUEPRINT_MIN_CHARS = 8;

const draftField = z.string().max(4_000).nullable();

export const BlueprintDraftSchema = z.object({
  coreProblem: draftField,
  solution: draftField,
  targetAudience: draftField,
  businessModel: draftField,
  technicalConstraints: draftField,
});
export type BlueprintDraft = z.infer<typeof BlueprintDraftSchema>;

export const ProductBlueprintSchema = BlueprintDraftSchema.extend({
  coreProblem: z.string().min(BLUEPRINT_MIN_CHARS).max(4_000),
  solution: z.string().min(BLUEPRINT_MIN_CHARS).max(4_000),
  targetAudience: z.string().min(BLUEPRINT_MIN_CHARS).max(4_000),
  businessModel: z.string().min(BLUEPRINT_MIN_CHARS).max(4_000),
  technicalConstraints: z.string().min(BLUEPRINT_MIN_CHARS).max(4_000),
  /** ISO timestamp set once, when the CEO approves. Absent on a draft. */
  approvedAt: z.string().min(20),
});
export type ProductBlueprint = z.infer<typeof ProductBlueprintSchema>;

export const emptyBlueprint = (): BlueprintDraft => ({
  coreProblem: null,
  solution: null,
  targetAudience: null,
  businessModel: null,
  technicalConstraints: null,
});

export function normalizeBlueprintField(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length >= BLUEPRINT_MIN_CHARS ? trimmed : null;
}

export function coerceDraft(input: Partial<Record<BlueprintField, unknown>> | null | undefined): BlueprintDraft {
  const draft = emptyBlueprint();
  for (const field of BLUEPRINT_FIELDS) draft[field] = normalizeBlueprintField(input?.[field]);
  return draft;
}

/**
 * A newly extracted value replaces the previous one. Null keeps what was already captured,
 * so a model that forgets a field cannot wipe the card.
 */
export function mergeBlueprint(previous: BlueprintDraft, next: Partial<Record<BlueprintField, unknown>>): BlueprintDraft {
  const incoming = coerceDraft(next);
  const draft = emptyBlueprint();
  for (const field of BLUEPRINT_FIELDS) draft[field] = incoming[field] ?? normalizeBlueprintField(previous[field]);
  return draft;
}

export function missingBlueprintFields(draft: BlueprintDraft): BlueprintField[] {
  return BLUEPRINT_FIELDS.filter((field) => !normalizeBlueprintField(draft[field]));
}

export function isBlueprintComplete(draft: BlueprintDraft): boolean {
  return missingBlueprintFields(draft).length === 0;
}

/** Stamps approval. Returns null when any required field is still missing. */
export function sealBlueprint(draft: BlueprintDraft, approvedAt = new Date().toISOString()): ProductBlueprint | null {
  if (!isBlueprintComplete(draft)) return null;
  const sealed = ProductBlueprintSchema.safeParse({ ...coerceDraft(draft), approvedAt });
  return sealed.success ? sealed.data : null;
}

/** Maps a free-text business model onto the profile enum when the wording is recognizable. */
export function businessModelEnum(text: string): ProductProfile["businessModel"] {
  const s = text.toLowerCase();
  if (s.includes("marketplace")) return "marketplace";
  if (s.includes("usage")) return "usage_based";
  if (s.includes("b2c")) return "b2c_saas";
  if (s.includes("hybrid")) return "hybrid";
  if (/\bb2b\b/.test(s) || s.includes("saas") || s.includes("subscription")) return "b2b_saas";
  return null;
}

/** Seeds the product profile from the sealed blueprint so existing profile readers see the same scope. */
export function profileFromBlueprint(blueprint: ProductBlueprint): Partial<ProductProfile> {
  return {
    problemStatement: blueprint.coreProblem,
    valueProposition: blueprint.solution,
    businessModel: businessModelEnum(blueprint.businessModel),
    targetMarkets: [blueprint.targetAudience],
    technical: {
      preferredStack: [],
      hosting: null,
      repositories: [],
      integrations: [],
      constraints: [blueprint.technicalConstraints],
    },
    constraints: [
      "IMMUTABLE: the approved Product Blueprint is the only scope. Do not expand it.",
      `Approved business model: ${blueprint.businessModel}`,
      `Approved audience: ${blueprint.targetAudience}`,
    ],
  };
}
