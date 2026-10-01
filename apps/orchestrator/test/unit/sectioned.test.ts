import { describe, expect, it } from "vitest";
import { z } from "zod";
import { AgentExecutor } from "../../src/agents/executor.js";
import { partOutputLimit, planSections, sectionInstructions } from "../../src/agents/sectioned.js";
import { sampleContext } from "../../src/agents/testing/sample-context.js";
import type { AnyAgentDefinition } from "../../src/agents/types.js";
import { AGENTS } from "../../src/agents/registry.js";

const big = (n: number) => "x".repeat(n);
const Schema = z.object({ summary: z.string(), components: z.array(z.object({ id: z.string() })), dataModel: z.string(), workItems: z.array(z.object({ id: z.string(), componentId: z.string() })) });
// Reference sizes: ~1k, ~10k, ~10k, ~5k tokens.
const reference = { summary: big(3_500), components: [{ id: big(35_000) }], dataModel: big(35_000), workItems: [{ id: big(17_500), componentId: "c" }] };

describe("sectioned generation", () => {
  it("splits a large artifact into parts of about 12k tokens, in schema order, and keeps small ones whole", () => {
    const plan = planSections(Schema, reference)!;
    expect(plan.map((p) => p.keys)).toEqual([["summary", "components"], ["dataModel"], ["workItems"]]);
    expect(planSections(Schema, { summary: "s", components: [], dataModel: "d", workItems: [] })).toBeNull();
    expect(planSections(z.string(), "x")).toBeNull();
  });

  it("caps each part at about twice its expected size plus reasoning room, within the role limit", () => {
    expect(partOutputLimit({ keys: ["a"], estimatedTokens: 3_000 }, 64_000)).toBe(24_000);
    expect(partOutputLimit({ keys: ["dataModel"], estimatedTokens: 11_800 }, 64_000)).toBe(31_600);
    expect(partOutputLimit({ keys: ["a"], estimatedTokens: 40_000 }, 64_000)).toBe(64_000);
  });

  it("shows later parts what was already written and what comes after", () => {
    const plan = planSections(Schema, reference)!;
    const second = sectionInstructions(plan, 1, { summary: "S", components: [{ id: "cmp-api" }] });
    expect(second).toContain("part 2 of 3");
    expect(second).toContain("Write ONLY these top-level fields now: dataModel.");
    expect(second).toContain('{"summary":"S","components":[{"id":"cmp-api"}]}');
    expect(second).toContain("Written in later parts (do not write them now; leave room for them): workItems.");
    expect(second).toContain("Already taken (reference them, never reuse one for a new entity): cmp-api.");
  });

  it("writes each part with its own validated call, feeding earlier parts forward, and assembles the whole", async () => {
    const calls: Array<{ schemaName: string; user: string; keys: string[] }> = [];
    const answers: Record<string, Record<string, unknown>> = {
      summary: { summary: "Snip", components: [{ id: "cmp-api" }] },
      dataModel: { dataModel: "Link(id, slug, url)" },
      workItems: { workItems: [{ id: "wi-1", componentId: "cmp-api" }] },
    };
    const gateway = {
      generate: async (req: { schemaName: string; user: string; schema: z.ZodObject }) => {
        const keys = Object.keys(req.schema.shape);
        calls.push({ schemaName: req.schemaName, user: req.user, keys });
        return { data: req.schema.parse(answers[keys[0]!]), usage: {}, costUsd: 0.1, model: "command-a-plus-05-2026", repairs: 0 };
      },
    };
    const models = { get: () => ({ provider: "cohere", model: "command-a-plus-05-2026", effort: "high", maxOutputTokens: 64_000 }) };
    const def = { ...AGENTS.cto!, schema: Schema, schemaName: "architecture", mock: () => reference, normalize: undefined } as unknown as AnyAgentDefinition;
    const executor = new AgentExecutor(gateway as never, models as never, { webResearchEnabled: false, maxSearches: 0 });
    const out = await executor.act<z.infer<typeof Schema>>(def, sampleContext(), { productId: null, runId: null, taskId: null, agentRole: "cto", purpose: "agent" });

    expect(calls.map((c) => c.schemaName)).toEqual(["architecture_part_1_of_3", "architecture_part_2_of_3", "architecture_part_3_of_3"]);
    expect(calls[2]!.user).toContain('"cmp-api"'); // the work items part saw the components it references
    expect(out.output).toEqual({ ...answers.summary, ...answers.dataModel, ...answers.workItems });
    expect(out.costUsd).toBeCloseTo(0.3);
  });

  it("resumes at the part that failed when the same task is retried, instead of rewriting finished parts", async () => {
    const calls: string[] = [];
    let failOnce = true;
    const answers: Record<string, Record<string, unknown>> = {
      summary: { summary: "Snip", components: [{ id: "cmp-api" }] },
      dataModel: { dataModel: "Link" },
      workItems: { workItems: [{ id: "wi-1", componentId: "cmp-api" }] },
    };
    const gateway = {
      generate: async (req: { schema: z.ZodObject }) => {
        const first = Object.keys(req.schema.shape)[0]!;
        calls.push(first);
        if (first === "dataModel" && failOnce) {
          failOnce = false;
          throw Object.assign(new Error("503 overloaded"), { status: 503 });
        }
        return { data: req.schema.parse(answers[first]), usage: {}, costUsd: 0.1, model: "m", repairs: 0 };
      },
    };
    const models = { get: () => ({ provider: "cohere", model: "m", effort: "high", maxOutputTokens: 64_000 }) };
    const def = { ...AGENTS.cto!, schema: Schema, schemaName: "architecture", mock: () => reference, normalize: undefined } as unknown as AnyAgentDefinition;
    const executor = new AgentExecutor(gateway as never, models as never, { webResearchEnabled: false, maxSearches: 0 });
    const attribution = { productId: null, runId: null, taskId: "task-1", agentRole: "cto" as const, purpose: "agent" as const };
    await expect(executor.act(def, sampleContext(), attribution)).rejects.toThrow("503");
    const out = await executor.act<z.infer<typeof Schema>>(def, sampleContext(), attribution);
    expect(calls).toEqual(["summary", "dataModel", "dataModel", "workItems"]); // part 1 was not written twice
    expect(out.output.workItems[0]!.componentId).toBe("cmp-api");
  });
});
