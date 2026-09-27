import { describe, expect, it } from "vitest";
import { emptyBlueprint, isBlueprintComplete, mergeBlueprint, missingBlueprintFields, sealBlueprint } from "@vsos/shared";
import { renderContext } from "../../src/agents/context.js";
import { blueprintTaskLine } from "../../src/agents/blueprint.js";
import { agent as cpo } from "../../src/agents/cpo/index.js";
import { sampleContext } from "../../src/agents/testing/sample-context.js";
import { mockIntakeTurn } from "../../src/intake/service.js";

const FILLED = {
  coreProblem: "Finance teams lose hours reconciling invoices by hand.",
  solution: "A SaaS that matches invoices to bank lines automatically.",
  targetAudience: "Controllers at 20-200 person companies.",
  businessModel: "B2B subscription SaaS, the company pays monthly.",
  technicalConstraints: "Must run on Postgres. No customer data leaves the region.",
};

describe("product blueprint", () => {
  it("keeps captured fields when a later turn leaves them null", () => {
    const first = mergeBlueprint(emptyBlueprint(), { coreProblem: FILLED.coreProblem });
    const second = mergeBlueprint(first, { coreProblem: null, solution: FILLED.solution });
    expect(second.coreProblem).toBe(FILLED.coreProblem);
    expect(second.solution).toBe(FILLED.solution);
    expect(missingBlueprintFields(second)).toEqual(["targetAudience", "businessModel", "technicalConstraints"]);
  });

  it("rejects stubs that are too short to constrain a build", () => {
    const draft = mergeBlueprint(emptyBlueprint(), { coreProblem: "TBD" });
    expect(draft.coreProblem).toBeNull();
    expect(isBlueprintComplete(draft)).toBe(false);
    expect(sealBlueprint(draft)).toBeNull();
  });

  it("seals a complete draft once", () => {
    const sealed = sealBlueprint(FILLED);
    expect(sealed?.approvedAt).toBeTruthy();
    expect(sealed?.solution).toBe(FILLED.solution);
  });

  it("fills the next missing field in simulation mode", () => {
    const turn = mockIntakeTurn([{ role: "user", content: FILLED.coreProblem }], emptyBlueprint());
    expect(turn.blueprint.coreProblem).toBe(FILLED.coreProblem);
    expect(turn.complete).toBe(false);
    expect(turn.reply.toLowerCase()).toContain("product");
  });

  it("injects the sealed blueprint as an immutable constraint for the CPO", () => {
    const blueprint = sealBlueprint(FILLED)!;
    const ctx = sampleContext({ blueprint, product: { ...sampleContext().product, blueprint } });
    const brief = cpo.taskBrief(ctx);
    const rendered = renderContext(cpo, ctx);
    expect(blueprintTaskLine("cpo", blueprint)).toContain("immutable");
    expect(brief).toContain("immutable");
    expect(brief).toContain("nonGoals");
    expect(rendered).toContain("<blueprint>");
    expect(rendered).toContain(FILLED.coreProblem);
    expect(rendered).toContain("blocking failure");
  });
});
