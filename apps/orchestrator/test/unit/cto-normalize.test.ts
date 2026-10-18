import { describe, expect, it } from "vitest";
import { AGENTS } from "../../src/agents/registry.js";
import { sampleContext, upstreamFrom } from "../../src/agents/testing/sample-context.js";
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

  it("lists an API on the component that owns it", () => {
    const ctx = sampleContext();
    const arch = AGENTS.cto!.mock(ctx) as ArchitectureOutput;
    const api = arch.apis[0]!;
    const owner = arch.components.find((c) => c.id === api.componentId)!;
    owner.providesApiIds = owner.providesApiIds.filter((id) => id !== api.id);
    expect(validateArchitecture(arch, ctx).some((i) => i.includes(`${api.id} is not listed in ${owner.id}.providesApiIds`))).toBe(true);
    const fixed = normalizeArchitecture(arch);
    expect(fixed.components.find((c) => c.id === owner.id)!.providesApiIds).toContain(api.id);
  });

  it("accepts PRD requirement ids on risks and design component ids on screen coverage", () => {
    const bare = sampleContext();
    const ctx = sampleContext({
      upstream: {
        cpo: upstreamFrom("cpo", "prd", {
          requirements: [{ id: "req-link", title: "Link", priority: "could" }],
          userStories: [],
          successMetrics: [],
        }),
        cdo: upstreamFrom("cdo", "design_spec", {
          screens: [{ id: "scr-home", name: "Home", requirementIds: [] }],
          components: [{ id: "cmp-button", name: "Button" }],
        }),
      },
    });
    const arch = AGENTS.cto!.mock(bare) as ArchitectureOutput;
    arch.risks[0] = { ...arch.risks[0]!, relatedIds: [...arch.risks[0]!.relatedIds, "req-link"] };
    arch.designCoverage[0] = { ...arch.designCoverage[0]!, componentIds: [...arch.designCoverage[0]!.componentIds, "cmp-button"] };
    const cites = (issues: string[]) => issues.filter((i) => i.includes("relatedIds") || i.includes("Design coverage"));
    expect(cites(validateArchitecture(arch, bare)).some((i) => i.includes("req-link") || i.includes("cmp-button"))).toBe(true);
    expect(cites(validateArchitecture(arch, ctx)).some((i) => i.includes("req-link") || i.includes("cmp-button"))).toBe(false);
  });
});
