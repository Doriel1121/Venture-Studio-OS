import { describe, expect, it } from "vitest";
import { AGENTS } from "../../src/agents/registry.js";
import { sampleContext } from "../../src/agents/testing/sample-context.js";
import type { ArchitectureOutput } from "../../src/agents/cto/schema.js";
import { normalizeArchitecture, validateArchitecture } from "../../src/agents/cto/validate.js";

describe("CTO id clash", () => {
  it("renames a component that shares its id with an API and repoints every component reference", () => {
    const ctx = sampleContext();
    const base = AGENTS.cto!.mock(ctx) as ArchitectureOutput;
    expect(validateArchitecture(base, ctx)).toEqual([]);
    const api = base.apis[0]!;
    const comp = base.components.find((c) => c.id === api.componentId)!;
    // Simulate the model naming the providing component after its API.
    const clash = JSON.parse(JSON.stringify(base).replaceAll(`"${comp.id}"`, `"${api.id}"`)) as ArchitectureOutput;
    expect(validateArchitecture(clash, ctx).some((i) => i.startsWith(`Duplicate id ${api.id}, used by: component, api`))).toBe(true);

    const fixed = normalizeArchitecture(clash);
    const renamed = fixed.components.find((c) => c.name === comp.name)!;
    expect(renamed.id).toMatch(/^cmp-/);
    expect(fixed.apis[0]!.id).toBe(api.id); // the API keeps its id
    expect(fixed.apis[0]!.componentId).toBe(renamed.id); // and points at the renamed component
    expect(validateArchitecture(fixed, ctx)).toEqual([]);
    expect(normalizeArchitecture(base)).toEqual(base); // nothing to fix → same content
  });
});
