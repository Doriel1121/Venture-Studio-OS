/**
 * Offline self-check for agent definitions. For each agent (in pipeline order) it:
 *   - builds the JSON schema for OpenAI/xAI and the Claude output format (catches unsupported schema features)
 *   - generates the mock output with upstream artifacts from earlier agents
 *   - parses it with the zod schema, runs deterministic validation (must return no issues)
 *   - renders markdown, summary and insights
 * Usage: pnpm --filter @vsos/orchestrator check:agents [role...]
 */
import { z } from "zod";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import type { AgentRole } from "@vsos/shared";
import type { AgentContext, AnyAgentDefinition } from "../src/agents/types.js";
import { STUDIO_OPERATING_PRINCIPLES } from "../src/agents/common.js";
import { CONTRACTS } from "../src/agents/contracts.js";
import { sampleContext, sampleIncident, sampleRevision, upstreamFrom } from "../src/agents/testing/sample-context.js";

const ORDER: AgentRole[] = ["analyst", "researcher", "cpo", "cdo", "cto", "dev", "devops", "sre", "cmo"];
const only = process.argv.slice(2) as AgentRole[];

let failures = 0;
const ctxBase = sampleContext();
const upstream: AgentContext["upstream"] = {};
let workItems: ReturnType<NonNullable<AnyAgentDefinition["producesWorkItems"]>> = [];

for (const role of ORDER) {
  let agent: AnyAgentDefinition;
  try {
    agent = ((await import(`../src/agents/${role}/index.js`)) as { agent: AnyAgentDefinition }).agent;
  } catch (err) {
    console.log(`- ${role}: not implemented yet (${(err as Error).message.split("\n")[0]})`);
    continue;
  }
  const check = only.length === 0 || only.includes(role);
  const problems: string[] = [];
  const ctx: AgentContext = {
    ...ctxBase,
    upstream: { ...upstream },
    workItem: role === "dev" ? (workItems[0] ?? null) : null,
    // DevOps verifies the change sets of this run (qa mode): feed it the Dev mock output as a run change set.
    devChanges: role === "devops" && upstream.dev ? [upstream.dev] : [],
    revision: role === "analyst" ? sampleRevision() : null,
    incident: role === "sre" ? sampleIncident() : null,
  };

  try {
    z.toJSONSchema(agent.schema, { target: "draft-7", unrepresentable: "any" });
  } catch (err) {
    problems.push(`JSON schema generation failed: ${(err as Error).message}`);
  }
  try {
    zodOutputFormat(agent.schema);
  } catch (err) {
    problems.push(`Claude output format failed: ${(err as Error).message}`);
  }

  let output: unknown;
  try {
    const parsed = agent.schema.safeParse(agent.mock(ctx));
    if (!parsed.success) {
      problems.push(`mock does not match schema:\n${parsed.error.issues.map((i) => `    ${i.path.join(".")}: ${i.message}`).join("\n")}`);
    } else {
      output = parsed.data;
      const contract = (CONTRACTS as Partial<Record<AgentRole, z.ZodType>>)[role];
      const contractCheck = contract?.safeParse(output);
      if (contractCheck && !contractCheck.success) {
        problems.push(`output violates its downstream contract (agents/contracts.ts):\n${contractCheck.error.issues.map((i) => `    ${i.path.join(".")}: ${i.message}`).join("\n")}`);
      }
      problems.push(...agent.validate(output, ctx).map((i) => `validate(): ${i}`));
      const md = agent.render(output);
      const summary = agent.summarize(output);
      const insights = agent.insights(output);
      if (md.length < 500) problems.push(`render() output suspiciously short (${md.length} chars)`);
      if (!summary.summary) problems.push("summarize() returned an empty summary");
      if (check) {
        console.log(
          `  ${role}: prompt ${(STUDIO_OPERATING_PRINCIPLES.length + agent.systemPrompt.length).toLocaleString()} chars, ` +
            `rubric ${agent.rubric.criteria.length} criteria, markdown ${md.length.toLocaleString()} chars, ${insights.length} insights`,
        );
      }
      if (agent.producesWorkItems) workItems = agent.producesWorkItems(output);
    }
  } catch (err) {
    problems.push(`threw: ${(err as Error).stack}`);
  }

  const weights = agent.rubric.criteria.reduce((s, c) => s + c.weight, 0);
  if (weights <= 0) problems.push("rubric weights must sum to > 0");
  if (new Set(agent.rubric.criteria.map((c) => c.id)).size !== agent.rubric.criteria.length) problems.push("duplicate rubric ids");

  if (output !== undefined) upstream[role] = upstreamFrom(role, agent.artifactType, output);
  if (!check) continue;
  if (problems.length) {
    failures++;
    console.log(`✗ ${role}\n${problems.map((p) => `    ${p}`).join("\n")}`);
  } else {
    console.log(`✓ ${role}`);
  }
}

process.exit(failures ? 1 : 0);
