import { describe, expect, it } from "vitest";
import { contrastRatio, nearestPassingShade } from "../../src/agents/cdo/contrast.js";
import { normalizeDesignSpec } from "../../src/agents/cdo/validate.js";
import type { DesignSpec } from "../../src/agents/cdo/schema.js";

describe("CDO contrast", () => {
  it("suggests the nearest shade of the same hue that passes, darker on light and lighter on dark backgrounds", () => {
    expect(contrastRatio("#60A5FA", "#FFFFFF")).toBe(2.54);
    const onLight = nearestPassingShade("#60A5FA", "#FFFFFF", 3)!;
    expect(onLight.ratio).toBeGreaterThanOrEqual(3);
    expect(contrastRatio(onLight.hex, "#FFFFFF")).toBe(onLight.ratio);
    expect(onLight.ratio).toBeLessThan(3.2); // nearest, not just any dark color

    const onDark = nearestPassingShade("#1E3A8A", "#0B0D12", 4.5)!;
    expect(onDark.ratio).toBeGreaterThanOrEqual(4.5);
    expect(Number.parseInt(onDark.hex.slice(1, 3), 16)).toBeGreaterThan(0x1e); // lightened
  });

  it("replaces the model's declared contrast ratios with computed ones and leaves the colors alone", () => {
    const color = (id: string, lightHex: string, pairedBackgroundTokenId: string | null, declared: number | null) => ({ id, lightHex, darkHex: lightHex, pairedBackgroundTokenId, contrastRatioLight: declared, contrastRatioDark: declared });
    const spec = { designTokens: { colors: [color("bg", "#FFFFFF", null, null), color("ring", "#60A5FA", "bg", 3.63)] } } as unknown as DesignSpec;
    const out = normalizeDesignSpec(spec);
    const ring = out.designTokens.colors.find((c) => c.id === "ring")!;
    expect(ring).toMatchObject({ lightHex: "#60A5FA", contrastRatioLight: 2.54, contrastRatioDark: 2.54 });
    expect(out.designTokens.colors.find((c) => c.id === "bg")).toMatchObject({ contrastRatioLight: null });
  });
});

describe("CDO sitemap and story links", () => {
  it("points a dangling sitemap node at the screen with the same route, adds a node for a missing screen, and copies that screen's stories onto the flow that visits it", () => {
    const spec = {
      designTokens: { colors: [] },
      screens: [
        { id: "scr-home", name: "Home", route: "/", storyIds: [] },
        { id: "scr-detail", name: "Detail", route: "/:id", storyIds: ["us-detail"] },
      ],
      informationArchitecture: {
        sitemap: [{ id: "nav-app", label: "App", route: "/", screenId: "scr-missing", parentId: null, inPrimaryNav: true, navOrder: 0, icon: null, description: "App" }],
      },
      userFlows: [{ id: "flow-detail", storyIds: [], entryPoints: ["email"], steps: [{ id: "step-open", screenId: "scr-detail" }] }],
    } as unknown as DesignSpec;
    const out = normalizeDesignSpec(spec);
    expect(out.informationArchitecture.sitemap.map((n) => ({ id: n.id, route: n.route, screenId: n.screenId }))).toEqual([
      { id: "nav-app", route: "/", screenId: "scr-home" },
      { id: "nav-detail", route: "/:id", screenId: "scr-detail" },
    ]);
    expect(out.userFlows[0]?.storyIds).toEqual(["us-detail"]);
  });
});
