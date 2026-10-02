import { describe, expect, it } from "vitest";
import { z } from "zod";
import { AGENTS } from "../../src/agents/registry.js";
import { planSections } from "../../src/agents/sectioned.js";
import { sampleContext } from "../../src/agents/testing/sample-context.js";
import { sanitizeJsonSchema } from "../../src/llm/json-schema.js";

/**
 * Cohere's strict JSON-schema mode rejects any object without a required property ("`object` type must have at
 * least one required property", verified 2026-10-01). A rejected schema silently degrades the call to schemaless
 * JSON, where models ramble until the output limit. Every schema the agents send must therefore be accepted:
 * the full artifact, each part of a sectioned artifact, and the targeted-revision schema.
 */
function objectsWithoutRequired(node: unknown, path = "$"): string[] {
  if (Array.isArray(node)) return node.flatMap((n, i) => objectsWithoutRequired(n, `${path}[${i}]`));
  if (!node || typeof node !== "object") return [];
  const o = node as Record<string, unknown>;
  const props = o.properties && typeof o.properties === "object" ? Object.keys(o.properties) : [];
  const here = o.type === "object" && props.length > 0 && !(Array.isArray(o.required) && o.required.length > 0) ? [path] : [];
  return [...here, ...Object.entries(o).flatMap(([k, v]) => objectsWithoutRequired(v, `${path}.${k}`))];
}

const cohereJson = (schema: z.ZodType) => sanitizeJsonSchema(z.toJSONSchema(schema, { target: "draft-7", unrepresentable: "any" }) as Record<string, unknown>, { provider: "cohere" });

describe("agent schemas are accepted by strict structured output", () => {
  for (const def of Object.values(AGENTS)) {
    if (!def) continue;
    it(`${def.role}: full, parts and revision schemas`, () => {
      const shape = (def.schema as z.ZodObject).shape;
      let reference: unknown = null;
      try {
        reference = def.mock(sampleContext());
      } catch {}
      const parts = planSections(def.schema, reference) ?? [];
      const keys = Object.keys(shape) as [string, ...string[]];
      const schemas: Array<[string, z.ZodType]> = [
        ["full", def.schema],
        ...parts.map((p, i): [string, z.ZodType] => [`part ${i + 1}`, z.object(Object.fromEntries(p.keys.map((k) => [k, shape[k]!])))]),
        ["revision", (def.schema as z.ZodObject).partial().extend({ revisedFields: z.array(z.enum(keys)).min(1) })],
      ];
      for (const [label, schema] of schemas) expect({ label, bad: objectsWithoutRequired(cohereJson(schema)) }).toEqual({ label, bad: [] });
    });
  }
});
