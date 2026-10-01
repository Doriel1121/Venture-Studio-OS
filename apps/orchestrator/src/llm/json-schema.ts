/** Keywords Gemini structured output and Cohere JSON schema mode both accept. */
const ALLOWED = new Set([
  "$id",
  "$defs",
  "$ref",
  "$anchor",
  "type",
  "format",
  "title",
  "description",
  "enum",
  "items",
  "prefixItems",
  "minItems",
  "maxItems",
  "minimum",
  "maximum",
  "anyOf",
  "oneOf",
  "properties",
  "additionalProperties",
  "required",
  "propertyOrdering",
]);

/**
 * Cohere's strict JSON-schema mode rejects numeric and size constraints ("non-supported constraint for type: array:
 * minItems"). They are dropped for Cohere only; the gateway still validates every answer against the full zod schema.
 */
const COHERE_UNSUPPORTED = new Set(["minItems", "maxItems", "minimum", "maximum", "prefixItems", "propertyOrdering", "format"]);

/**
 * Drops JSON Schema keywords that structured-output APIs reject (`$schema`, `minLength`, …)
 * while keeping object property names intact.
 */
export function sanitizeJsonSchema(schema: Record<string, unknown>, opts: { provider?: "gemini" | "cohere" } = {}): Record<string, unknown> {
  const drop = opts.provider === "cohere" ? COHERE_UNSUPPORTED : null;
  return walk(schema, drop) as Record<string, unknown>;
}

function walk(node: unknown, drop: Set<string> | null): unknown {
  if (Array.isArray(node)) return node.map((n) => walk(n, drop));
  if (!node || typeof node !== "object") return node;
  const out: Record<string, unknown> = {};
  const src = node as Record<string, unknown>;
  // Constraints the provider rejects are still enforced by the gateway's zod check: state them in words instead, or
  // the model never learns them (e.g. it drops a list to empty when asked for a shorter answer).
  const rules = drop ? constraintText(src) : null;
  for (const [key, value] of Object.entries(src)) {
    if (!ALLOWED.has(key) || drop?.has(key)) continue;
    if (key === "properties" || key === "$defs") {
      const fields = value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
      out[key] = Object.fromEntries(Object.entries(fields).map(([name, sub]) => [name, walk(sub, drop)]));
    } else {
      out[key] = walk(value, drop);
    }
  }
  if (rules) out.description = typeof out.description === "string" && out.description ? `${out.description} (${rules})` : `(${rules})`;
  return out;
}

const num = (v: unknown) => (typeof v === "number" ? v : null);

/** "at least 3 items", "between 1 and 5", … for the size / range keywords a provider does not accept. */
function constraintText(node: Record<string, unknown>): string | null {
  const parts: string[] = [];
  const [minI, maxI] = [num(node.minItems), num(node.maxItems)];
  if (minI !== null && maxI !== null) parts.push(minI === maxI ? `exactly ${minI} items` : `${minI} to ${maxI} items`);
  else if (minI !== null && minI > 0) parts.push(`at least ${minI} item${minI === 1 ? "" : "s"}`);
  else if (maxI !== null) parts.push(`at most ${maxI} items`);
  const [min, max] = [num(node.minimum), num(node.maximum)];
  if (min !== null && max !== null) parts.push(`between ${min} and ${max}`);
  else if (min !== null) parts.push(`minimum ${min}`);
  else if (max !== null) parts.push(`maximum ${max}`);
  return parts.length ? parts.join("; ") : null;
}
