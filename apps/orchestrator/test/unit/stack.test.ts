import { describe, expect, it } from "vitest";
import { renderEarlierWork, stackFor } from "../../src/agents/dev/stack.js";
import type { AgentContext } from "../../src/agents/types.js";
import { AGENTS } from "../../src/agents/registry.js";
import type { DevOutput } from "../../src/agents/dev/schema.js";
import { validateDev } from "../../src/agents/dev/validate.js";
import { sampleContext } from "../../src/agents/testing/sample-context.js";

const set = (workItemId: string, files: Record<string, string>, tests: Record<string, string> = {}) => ({
  workItemId,
  files: Object.entries(files).map(([path, content]) => ({ path, action: "create" as const, content })),
  tests: Object.entries(tests).map(([path, content]) => ({ path, content })),
  pullRequest: { baseBranch: "main", branch: `feat/${workItemId}`, title: `feat: ${workItemId}`, body: "b", labels: [] },
});
const artifact = (s: ReturnType<typeof set>, n: number) => ({ artifactId: `a${n}`, role: "dev" as const, type: "code_change", title: s.workItemId, version: 1, origin: "run" as const, output: s });
const pr = (workItemId: string, n: number) => ({ kind: "code", title: workItemId, status: "proposed", simulated: false, refs: { repo: "acme/sip", branch: `feat/${workItemId}`, baseBranch: "main", commitSha: "a".repeat(40), prNumber: n, prUrl: `https://github.com/acme/sip/pull/${n}`, workItemId } });
const ctx = (sets: Array<ReturnType<typeof set>>, prs: ReturnType<typeof pr>[] = []) => ({ devChanges: sets.map(artifact), runChanges: prs }) as unknown as AgentContext;

const schema = set("wi-schema", { "package.json": "{}", "prisma/schema.prisma": "model Link {}" });
const api = set("wi-api", { "app/api/links/route.ts": "POST" }, { "tests/api.test.ts": "t" });
const redirect = set("wi-redirect", { "app/[code]/route.ts": "GET", "package.json": '{"v":2}' });

describe("stacked change sets", () => {
  it("the first work item stands alone on the base branch", () => {
    const s = stackFor(ctx([schema]), schema);
    expect(s).toMatchObject({ baseBranch: "main", stackedOn: null, carried: [] });
    expect(s.sandboxFiles.map((f) => f.path)).toEqual(["package.json", "prisma/schema.prisma"]);
  });

  it("checks run on top of every earlier work item; the pull request stacks on the last opened one", () => {
    const s = stackFor(ctx([schema, api, redirect], [pr("wi-schema", 1), pr("wi-api", 2)]), redirect);
    // The sandbox starts from the stacked branch (which holds the earlier items) plus this item.
    expect(s.sandboxFiles.map((f) => f.path).sort()).toEqual(["app/[code]/route.ts", "package.json"]);
    expect(s.sandboxFiles.find((f) => f.path === "package.json")!.content).toBe('{"v":2}'); // later work item wins
    // Without any pull request yet, it applies every earlier item on the base branch.
    expect(stackFor(ctx([schema, api, redirect]), redirect).sandboxFiles.map((f) => f.path).sort()).toEqual(["app/[code]/route.ts", "app/api/links/route.ts", "package.json", "prisma/schema.prisma", "tests/api.test.ts"]);
    expect(s.baseBranch).toBe("feat/wi-api");
    expect(s.stackedOn).toMatchObject({ workItemId: "wi-api", prNumber: 2 });
    expect(s.prFiles.map((f) => f.path).sort()).toEqual(["app/[code]/route.ts", "package.json"]); // only its own changes
  });

  it("carries earlier work items whose pull request never opened, so nothing is lost", () => {
    const s = stackFor(ctx([schema, api, redirect], [pr("wi-schema", 1)]), redirect);
    expect(s.baseBranch).toBe("feat/wi-schema");
    expect(s.carried).toEqual(["wi-api"]);
    expect(s.prFiles.map((f) => f.path).sort()).toEqual(["app/[code]/route.ts", "app/api/links/route.ts", "package.json", "tests/api.test.ts"]);

    const none = stackFor(ctx([schema, api, redirect]), redirect);
    expect(none).toMatchObject({ baseBranch: "main", stackedOn: null, carried: ["wi-schema", "wi-api"] });
  });

  it("a follow-up mission stacks its first work item on the venture's open pull request stack", () => {
    const listUi = set("wi-list-ui", { "app/page.tsx": "list" });
    // The venture's open stack, newest first (as the change log returns it without run-own changes): #3 on #2 on #1.
    const stacked = (id: string, n: number, base: string) => ({ ...pr(id, n), refs: { ...pr(id, n).refs, baseBranch: base } });
    const s = stackFor(ctx([listUi], [stacked("wi-redirect", 3, "feat/wi-api"), stacked("wi-api", 2, "feat/wi-schema"), stacked("wi-schema", 1, "main")]), listUi);
    expect(s).toMatchObject({ baseBranch: "feat/wi-redirect", stackedOn: { workItemId: "wi-redirect", prNumber: 3 }, carried: [] });
    expect(s.sandboxFiles.map((f) => f.path)).toEqual(["app/page.tsx"]);
  });

  it("the Dev validator accepts references to code earlier work items already wrote", () => {
    const sctx = sampleContext();
    const dev = JSON.parse(JSON.stringify(AGENTS.dev!.mock(sctx))) as DevOutput;
    const earlier = { ...set("wi-earlier", { "lib/existing.ts": "process.env.EARLIER_ONLY_VAR" }), workItemId: "wi-earlier" };
    dev.acceptanceCriteriaCoverage[0]!.filePaths.push("lib/existing.ts");
    dev.configuration.push({ ...dev.configuration[0]!, name: "EARLIER_ONLY_VAR", secret: false, defaultValue: null, example: null });
    const withEarlier = { ...sctx, devChanges: [...sctx.devChanges, artifact(earlier as never, 99)] } as AgentContext;
    const issues = validateDev(dev, withEarlier);
    expect(issues.filter((i) => i.includes("lib/existing.ts") || i.includes("EARLIER_ONLY_VAR"))).toEqual([]);
    // Without that earlier work item, both are real problems.
    expect(validateDev(dev, sctx).filter((i) => i.includes("lib/existing.ts") || i.includes("EARLIER_ONLY_VAR")).length).toBe(2);
  });

  it("shows the Dev agent the code of earlier work items", () => {
    const text = renderEarlierWork(ctx([schema, api]), "wi-redirect")!;
    expect(text).toContain("## wi-schema");
    expect(text).toContain("### prisma/schema.prisma");
    expect(text).toContain("model Link {}");
    expect(renderEarlierWork(ctx([schema]), "wi-schema")).toBeNull();
  });
});
