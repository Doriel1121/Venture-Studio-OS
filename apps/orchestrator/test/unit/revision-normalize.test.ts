import { describe, expect, it } from "vitest";
import { z } from "zod";
import { AgentExecutor } from "../../src/agents/executor.js";
import { AGENTS } from "../../src/agents/registry.js";
import { sampleContext } from "../../src/agents/testing/sample-context.js";
import type { AnyAgentDefinition } from "../../src/agents/types.js";
import type { CriticVerdict } from "../../src/agents/critic.js";
import type { ResearchOutput } from "../../src/agents/researcher/schema.js";
import { normalizeResearch, validateResearch } from "../../src/agents/researcher/validate.js";
import type { PrdOutput } from "../../src/agents/cpo/schema.js";
import { normalizePrd, validatePrd } from "../../src/agents/cpo/validate.js";
import type { Campaign } from "../../src/agents/cmo/schema.js";
import { normalizeCampaign, validateCampaign } from "../../src/agents/cmo/validate.js";
import type { DevOutput } from "../../src/agents/dev/schema.js";
import { normalizeDev, validateDev } from "../../src/agents/dev/validate.js";
import type { ArchitectureOutput } from "../../src/agents/cto/schema.js";
import { normalizeArchitecture, validateArchitecture } from "../../src/agents/cto/validate.js";

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const verdict = (issues: string[]): CriticVerdict => ({ attempt: 1, source: "validation", validationIssues: issues, weightedScore: 0, passed: false, criteria: [], blockingIssues: issues, requiredChanges: [], strengths: [], lessonsForAgent: [], summary: "failed" }) as unknown as CriticVerdict;

describe("targeted revision", () => {
  const Schema = z.object({ summary: z.string(), metrics: z.array(z.string()), requirements: z.array(z.object({ id: z.string(), metricIds: z.array(z.string()) })) });
  const previous = { summary: "Snip PRD", metrics: ["m-clicks"], requirements: [{ id: "req-redirect", metricIds: [] }] };
  const def = { ...AGENTS.cpo!, schema: Schema, schemaName: "prd", normalize: undefined, validate: () => ['Requirement "req-redirect" is not linked to any success metric'] } as unknown as AnyAgentDefinition;
  const models = { get: () => ({ provider: "cohere", model: "m", effort: "high", maxOutputTokens: 64_000 }) };
  const attribution = { productId: null, runId: null, taskId: "t", agentRole: "cpo" as const, purpose: "agent" as const };

  it("asks only for the changed fields and keeps the rest of the draft verbatim", async () => {
    const calls: Array<{ schemaName: string; user: string; keys: string[] }> = [];
    const gateway = {
      generate: async (req: { schemaName: string; user: string; schema: z.ZodObject }) => {
        calls.push({ schemaName: req.schemaName, user: req.user, keys: Object.keys(req.schema.shape) });
        return { data: { requirements: [{ id: "req-redirect", metricIds: ["m-clicks"] }] }, usage: {}, costUsd: 0.05, model: "m", repairs: 0 };
      },
    };
    const ctx = { ...sampleContext(), previousAttempt: { output: previous, verdict: verdict(['Requirement "req-redirect" is not linked to any success metric']) } };
    const out = await new AgentExecutor(gateway as never, models as never, { webResearchEnabled: false, maxSearches: 0 }).act<z.infer<typeof Schema>>(def, ctx, attribution);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.schemaName).toBe("prd_revision");
    expect(calls[0]!.user).toContain("<revision_mode>");
    expect(out.output).toEqual({ ...previous, requirements: [{ id: "req-redirect", metricIds: ["m-clicks"] }] });
    expect(out.revisedFields).toEqual(["requirements"]);
  });

  it("re-checks the draft first: complaints that no longer apply are dropped, and a clean draft needs no model call", async () => {
    const calls: string[] = [];
    const gateway = { generate: async (req: { schemaName: string; user: string }) => (calls.push(req.user), { data: { revisedFields: ["summary"], summary: "x" }, usage: {}, costUsd: 0.05, model: "m", repairs: 0 }) };
    const passing = { ...def, validate: () => [] } as AnyAgentDefinition;
    const ctx = { ...sampleContext(), previousAttempt: { output: previous, verdict: verdict(["env var 'DATABASE_URL' is declared but never read in the code"]) } };
    const out = await new AgentExecutor(gateway as never, models as never, { webResearchEnabled: false, maxSearches: 0 }).act(passing, ctx, attribution);
    expect(calls).toHaveLength(0);
    expect(out).toMatchObject({ output: previous, costUsd: 0, revisedFields: [] });

    // Still failing: only today's issues are sent to the correction, not the stale ones.
    const stillFailing = { ...def, validate: () => ["Requirement \"req-redirect\" is not linked to any success metric"] } as AnyAgentDefinition;
    await new AgentExecutor(gateway as never, models as never, { webResearchEnabled: false, maxSearches: 0 }).act(stillFailing, ctx, attribution);
    expect(calls[0]).toContain("req-redirect");
    expect(calls[0]).not.toContain("DATABASE_URL");
  });

  it("does not rewrite a draft that already passes when the CEO note only repeats the old check", async () => {
    const calls: string[] = [];
    const gateway = { generate: async (req: { user: string }) => (calls.push(req.user), { data: { revisedFields: ["summary"], summary: "rewritten" }, usage: {}, costUsd: 0.05, model: "m", repairs: 0 }) };
    const passing = { ...def, validate: () => [] } as AnyAgentDefinition;
    const issue = "nonUiRequirementIds references unknown ids: nfr-pg-storage";
    const ctx = {
      ...sampleContext(),
      ceoFeedback: [
        "Fix every blocking issue the review found:\n- Sitemap screenId references unknown ids: scr-app",
        `Fix every blocking issue the review found:\n- ${issue}`,
      ],
      previousAttempt: { output: previous, verdict: verdict([issue]) },
    };
    const out = await new AgentExecutor(gateway as never, models as never, { webResearchEnabled: false, maxSearches: 0 }).act(passing, ctx, attribution);
    expect(calls).toHaveLength(0);
    expect(out).toMatchObject({ output: previous, costUsd: 0 });

    const withNewAsk = { ...ctx, ceoFeedback: ["Make the primary button larger"] };
    await new AgentExecutor(gateway as never, models as never, { webResearchEnabled: false, maxSearches: 0 }).act(passing, withNewAsk, attribution);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toContain("Make the primary button larger");
  });

  it("does not rewrite a Dev draft when the critic only objects that tests are not also in files", async () => {
    const calls: string[] = [];
    const gateway = { generate: async () => (calls.push("called"), { data: {}, usage: {}, costUsd: 1, model: "m", repairs: 0 }) };
    const output = AGENTS.dev!.mock(sampleContext());
    const passing = { ...AGENTS.dev!, validate: () => [] } as AnyAgentDefinition;
    const critic = {
      ...verdict([]),
      source: "critic" as const,
      blockingIssues: ["The 'files' array is missing 'tests/load/k6-script.js'.", "Metadata descriptions in 'tests' do not constitute a file creation; they must be added to the files array."],
      requiredChanges: ["Move the contents of the tests metadata into the files array."],
    };
    const ctx = {
      ...sampleContext(),
      ceoFeedback: [
        "Fix every blocking issue the review found:\n- test 'tests/load/k6-script.js' contains no assertions",
        "Fix every blocking issue the review found:\n- The file 'tests/load/load-test.test.ts' is defined in the test metadata but is not included in the 'files' array to be created.",
      ],
      previousAttempt: { output, verdict: critic },
    };
    const out = await new AgentExecutor(gateway as never, models as never, { webResearchEnabled: false, maxSearches: 0 }).act(passing, ctx, attribution);
    expect(calls).toHaveLength(0);
    expect(out).toMatchObject({ costUsd: 0, revisedFields: [] });
  });

  it("writes a fresh draft when the correction changes nothing", async () => {
    const calls: string[] = [];
    const gateway = {
      generate: async (req: { schemaName: string; schema: z.ZodObject }) => {
        calls.push(req.schemaName);
        return { data: req.schemaName.endsWith("_revision") ? {} : previous, usage: {}, costUsd: 0.05, model: "m", repairs: 0 };
      },
    };
    const ctx = { ...sampleContext(), previousAttempt: { output: previous, verdict: verdict(["x"]) } };
    await new AgentExecutor(gateway as never, models as never, { webResearchEnabled: false, maxSearches: 0 }).act(def, ctx, attribution);
    expect(calls).toEqual(["prd_revision", "prd"]);
  });
});

describe("derived values are computed, not trusted", () => {
  const ctx = sampleContext();

  it("Researcher and CPO RICE scores", () => {
    const research = clone(AGENTS.researcher!.mock(ctx) as ResearchOutput);
    research.opportunities[0]!.riceScore.score = 999;
    expect(validateResearch(research, ctx).some((i) => i.includes("RICE score 999"))).toBe(true);
    expect(validateResearch(normalizeResearch(research), ctx).some((i) => i.includes("RICE"))).toBe(false);

    const prd = clone(AGENTS.cpo!.mock(ctx) as PrdOutput);
    prd.requirements[0]!.rice.score = 999;
    expect(validatePrd(prd, ctx).some((i) => i.includes("RICE score 999"))).toBe(true);
    expect(validatePrd(normalizePrd(prd), ctx).some((i) => i.includes("RICE score"))).toBe(false);
  });

  it("CMO budget totals, reserve and channel spend", () => {
    const campaign = clone(AGENTS.cmo!.mock(ctx) as Campaign);
    Object.assign(campaign.budgetAllocation, { contentProductionTotalUsd: 1, distributionTotalUsd: 2, totalRequestedUsd: 3, unallocatedReserveUsd: 4, remainingBudgetUsdAtPlanning: 5 });
    if (campaign.channelStrategy[0]) campaign.channelStrategy[0].paidSpendUsd = 12345;
    const before = validateCampaign(campaign, ctx).filter((i) => /Total|Reserve|remaining|paidSpendUsd/i.test(i));
    expect(before.length).toBeGreaterThan(0);
    expect(validateCampaign(normalizeCampaign(campaign, ctx), ctx).filter((i) => /≠|does not match/.test(i))).toEqual([]);
  });

  it("CTO cost totals", () => {
    const arch = clone(AGENTS.cto!.mock(ctx) as ArchitectureOutput);
    arch.costEstimate.totalMonthlyUsdLaunch = 1;
    expect(validateArchitecture(arch, ctx).some((i) => i.includes("totalMonthlyUsdLaunch"))).toBe(true);
    expect(validateArchitecture(normalizeArchitecture(arch), ctx)).toEqual([]);
  });

  it("Dev: a test file listed under files and tests is kept once, paths are cleaned, project binaries run via npx", () => {
    const dev = clone(AGENTS.dev!.mock(ctx) as DevOutput);
    const test = dev.tests[0]!;
    dev.files.push({ ...dev.files[0]!, path: test.path, content: "duplicate" });
    dev.files.push({ ...dev.files[0]!, path: `./${dev.files[0]!.path}` });
    dev.files.push({ ...dev.files[0]!, path: ".env.local", content: "DATABASE_URL=postgresql://u:p@localhost/db" }, { ...dev.files[0]!, path: ".env.example", content: "DATABASE_URL=" });
    dev.commands = [{ ...dev.commands[0]!, command: "tsc --noEmit" }, { ...dev.commands[0]!, command: "npm test" }, { ...dev.commands[0]!, command: "next lint" }];
    const out = normalizeDev(dev);
    expect(out.files.some((f) => f.path === test.path)).toBe(false);
    expect(out.tests.filter((t) => t.path === test.path)).toHaveLength(1);
    expect(new Set(out.files.map((f) => f.path)).size).toBe(out.files.length);
    expect(out.files.some((f) => f.path.startsWith("./"))).toBe(false);
    expect(out.files.some((f) => f.path === ".env.local")).toBe(false); // never committed
    expect(out.files.some((f) => f.path === ".env.example")).toBe(true);
    expect(out.commands.map((c) => c.command)).toEqual(["npx tsc --noEmit", "npm test", "npx next lint"]);
  });

  it("Dev: coverage cited on a test case is copied onto that case, commit paths match the change set, and a SQL rollback file is a declared migration", () => {
    const rollback = "packages/db/migrations/0001_experiments_rollback.sql";
    const down = "packages/db/migrations/0001_experiments.down.sql";
    const renamed = JSON.parse(JSON.stringify(AGENTS.dev!.mock(ctx)).replaceAll(down, rollback)) as DevOutput;
    const extra = { ...renamed.files[0]!, path: "src/uncommitted.ts", language: "ts" as const, content: "export {}" };
    const dev = { ...renamed, files: [...renamed.files, extra] };
    const caseId = dev.tests[0]!.cases[0]!.id;
    dev.tests[0]!.cases[0] = { ...dev.tests[0]!.cases[0]!, criterionNumbers: [1] };
    const other = dev.acceptanceCriteriaCoverage.find((c) => c.criterionNumber === 2);
    if (other && !other.testCaseIds.includes(caseId)) other.testCaseIds.push(caseId);
    dev.pullRequest.commits = [{ message: "feat(db): schema", filePaths: ["this/file/does-not-exist.ts"] }];

    const issues = validateDev(dev, ctx);
    expect(issues.some((i) => i.includes("criterionNumbers") || i.includes("not included in any commit") || i.includes("not in the change set") || i.includes("not declared in migrations"))).toBe(true);

    const out = normalizeDev(dev, ctx);
    const alignedCase = out.tests[0]!.cases[0]!;
    expect(alignedCase.criterionNumbers).toContain(1);
    expect(alignedCase.criterionNumbers).toContain(2);
    const committed = new Set(out.pullRequest.commits.flatMap((c) => c.filePaths));
    expect([...committed].every((p) => out.files.some((f) => f.path === p) || out.tests.some((t) => t.path === p))).toBe(true);
    expect(out.files.every((f) => committed.has(f.path))).toBe(true);
    expect(validateDev(out, ctx).filter((i) => i.includes("rollback") || i.includes("criterionNumbers") || i.includes("not included in any commit") || i.includes("not in the change set") || i.includes("not declared in migrations"))).toEqual([]);
  });

  it("Dev: a k6 check() and thresholds count as assertions, and a missing case name is aligned to a check label", () => {
    const dev = clone(AGENTS.dev!.mock(ctx) as DevOutput);
    const content = [
      "import http from 'k6/http';",
      "import { check } from 'k6';",
      "export const options = { thresholds: { http_req_duration: ['p(99)<200'] } };",
      "export default function () {",
      "  check(http.get('http://localhost/'), { 'status is 201': (r) => r.status === 201 });",
      "}",
    ].join("\n");
    dev.tests.push({
      ...dev.tests[0]!,
      id: "test-k6",
      path: "tests/load/k6-script.js",
      framework: "k6",
      type: "e2e",
      content,
      cases: [{ id: "tc-k6", name: "K6 script contains p99 threshold", criterionNumbers: [], kind: "performance" }],
    });
    const aboutK6 = (issues: string[]) => issues.filter((i) => i.includes("k6-script.js"));
    expect(aboutK6(validateDev(dev, ctx)).some((i) => i.includes("no assertions"))).toBe(false);
    expect(aboutK6(validateDev(dev, ctx)).some((i) => i.includes("does not appear verbatim"))).toBe(true);
    const out = normalizeDev(dev);
    expect(out.tests.find((t) => t.path === "tests/load/k6-script.js")!.cases[0]!.name).toBe("status is 201");
    expect(aboutK6(validateDev(out, ctx))).toEqual([]);
  });
});
