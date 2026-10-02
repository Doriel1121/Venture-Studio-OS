import { z } from "zod";

/**
 * Large artifacts (a CTO architecture is ~50k tokens, a CDO design spec ~40k) are written in parts instead of one
 * model call. One huge answer is fragile with every provider: reasoning shares the output limit, long generations
 * drift into loops, responses outlive HTTP timeouts, and fixing one field means regenerating everything. Parts of
 * ~12k tokens each stay well inside every limit; each part sees the parts already written, so ids stay consistent.
 */

/** Estimated answer size above which an artifact is written in parts. */
export const SECTION_THRESHOLD_TOKENS = 14_000;
/** Target size of one part. */
export const SECTION_BUDGET_TOKENS = 12_000;

const tokensOf = (value: unknown) => Math.ceil(JSON.stringify(value ?? null, null, 2).length / 3.5);

export interface SectionPlan {
  keys: string[];
  estimatedTokens: number;
}

/**
 * Groups the schema's top-level fields, in schema order, into parts of about `budget` tokens. Sizes come from the
 * agent's reference example (its mock), which has the same shape as a real answer. Returns null when the artifact
 * is small enough for a single call, or when the schema is not a plain object.
 */
export function planSections(schema: z.ZodType, reference: unknown, budget = SECTION_BUDGET_TOKENS, threshold = SECTION_THRESHOLD_TOKENS): SectionPlan[] | null {
  if (!(schema instanceof z.ZodObject)) return null;
  const keys = Object.keys(schema.shape);
  const ref = reference && typeof reference === "object" ? (reference as Record<string, unknown>) : null;
  // Without a reference example, assume an even spread at the threshold (a large artifact is the safe assumption).
  const size = (k: string) => (ref ? tokensOf(ref[k]) : Math.ceil(threshold / keys.length) + 1);
  const total = keys.reduce((s, k) => s + size(k), 0);
  if (keys.length < 2 || total <= threshold) return null;

  const plan: SectionPlan[] = [];
  let current: SectionPlan = { keys: [], estimatedTokens: 0 };
  for (const k of keys) {
    const t = size(k);
    if (current.keys.length && current.estimatedTokens + t > budget) {
      plan.push(current);
      current = { keys: [], estimatedTokens: 0 };
    }
    current.keys.push(k);
    current.estimatedTokens += t;
  }
  if (current.keys.length) plan.push(current);
  return plan.length > 1 ? plan : null;
}

/** Room for reasoning models' thinking, which counts against the output limit (Cohere's largest budget). */
const REASONING_ALLOWANCE = 4_000;

/**
 * Output limit for one part: twice its expected size (at least 16k) plus reasoning room, never above the role's
 * limit. Real parts land well under it (a whole small-app architecture is ~10k tokens); a part that runs past it is
 * bloat, which the gateway cuts and retries compactly instead of letting it run for minutes.
 */
export function partOutputLimit(part: SectionPlan, roleLimit: number): number {
  return Math.min(roleLimit, Math.max(16_000, part.estimatedTokens * 2) + REASONING_ALLOWANCE);
}

/** Every `id` value in the parts written so far, so later parts never reuse one for a different entity. */
export function usedIds(value: unknown, out = new Set<string>()): Set<string> {
  if (Array.isArray(value)) for (const v of value) usedIds(v, out);
  else if (value && typeof value === "object") {
    for (const [k, v] of Object.entries(value)) {
      if (k === "id" && typeof v === "string") out.add(v);
      else usedIds(v, out);
    }
  }
  return out;
}

export function pickKeys<T extends Record<string, unknown>>(value: T, keys: string[]): Partial<T> {
  return Object.fromEntries(keys.filter((k) => k in value).map((k) => [k, value[k]])) as Partial<T>;
}

/** Appended to the task prompt for part `index` of `plan`. */
export function sectionInstructions(plan: SectionPlan[], index: number, written: Record<string, unknown>): string {
  const part = plan[index]!;
  const later = plan.slice(index + 1).flatMap((p) => p.keys);
  const done = Object.keys(written);
  const ids = [...usedIds(written)];
  return `<sectioned_output>
This artifact is large, so it is written in ${plan.length} parts. This is part ${index + 1} of ${plan.length}.
Write ONLY these top-level fields now: ${part.keys.join(", ")}.
${done.length ? `Parts already written (authoritative): reuse their ids exactly, stay consistent with them, and do not repeat their content.
<written_parts>
${JSON.stringify(written)}
</written_parts>
Ids are unique across the WHOLE artifact, whatever the entity kind. Already taken (reference them, never reuse one for a new entity): ${ids.join(", ") || "none"}.` : "Nothing has been written yet: you are defining the foundation the later parts build on."}
Give every new id a short prefix for its kind (e.g. cmp-, api-, wi-, adr-, ent-, flow-, scr-), so two kinds of entity never share an id.
${later.length ? `Written in later parts (do not write them now; leave room for them): ${later.join(", ")}.` : "This is the last part: make it complete and consistent with everything above."}
Be complete but compact: concise sentences, no filler, never repeat items.
</sectioned_output>`;
}
