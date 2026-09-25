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
 * Drops JSON Schema keywords that structured-output APIs reject (`$schema`, `minLength`, …)
 * while keeping object property names intact.
 */
export function sanitizeJsonSchema(schema: Record<string, unknown>): Record<string, unknown> {
  return walk(schema) as Record<string, unknown>;
}

function walk(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(walk);
  if (!node || typeof node !== "object") return node;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(node as Record<string, unknown>)) {
    if (!ALLOWED.has(key)) continue;
    if (key === "properties" || key === "$defs") {
      const fields = value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
      out[key] = Object.fromEntries(Object.entries(fields).map(([name, sub]) => [name, walk(sub)]));
    } else {
      out[key] = walk(value);
    }
  }
  return out;
}
