import { blueprintTaskLine } from "../blueprint.js";
import type { AgentContext, AgentDefinition, InsightCandidate } from "../types.js";
import { sreActions } from "./actions.js";
import { sreMock } from "./mock.js";
import { SYSTEM_PROMPT } from "./prompt.js";
import { renderIncidentFix } from "./render.js";
import { IncidentFixSchema, type IncidentFix } from "./schema.js";
import { validateIncidentFix } from "./validate.js";

function taskBrief(ctx: AgentContext): string {
  const inc = ctx.incident;
  if (!inc) return "No <incident> is available. Set every field to the minimum and explain in followUps that the incident is missing.";
  const lines = [
    `Fix incident ${inc.id} (${inc.severity}, ${inc.occurrences} occurrence(s), first seen ${inc.firstSeenAt}, last seen ${inc.lastSeenAt}): ${inc.title}. Copy incidentId=${inc.id}.`,
    inc.culprit ? `Culprit: ${inc.culprit}.` : "No culprit was reported: locate the failing code from the evidence.",
    ctx.codebase ? `The repository (${ctx.codebase.defaultBranch} @ ${ctx.codebase.commitSha.slice(0, 7)}) is in <codebase>; files relevant to the stack trace are included in full. Set pullRequest.baseBranch to '${ctx.codebase.defaultBranch}'.` : "The repository could not be read: keep the fix to new files and set rootCause.confidence to low.",
  ];
  if (inc.previousAttempts.length) {
    lines.push(`This incident came back after ${inc.previousAttempts.length} earlier fix attempt(s): ${inc.previousAttempts.map((a) => `${a.outcome}${a.fixSummary ? ` (${a.fixSummary})` : ""}`).join("; ")}. Explain why they did not hold and set triage.isRegression=true.`);
  }
  if (ctx.run.options.instructions) lines.push(`CEO instructions for this run (binding): ${ctx.run.options.instructions}`);
  if (ctx.ceoFeedback.length) lines.push("The CEO rejected a previous fix: address every point in <ceo_feedback>.");
  if (ctx.previousAttempt) lines.push("Revise <previous_attempt>: fix every issue (including sandbox results) and keep the reproduction test focused.");
  const blueprint = blueprintTaskLine("sre", ctx.blueprint);
  if (blueprint) lines.push(blueprint);
  return lines.join("\n");
}

function renderIncident(ctx: AgentContext): string {
  const inc = ctx.incident;
  return inc ? `${inc.title}\n${inc.culprit ?? ""}\n${(inc.evidence ?? "").slice(0, 2_000)}` : "";
}

function insights(o: IncidentFix): InsightCandidate[] {
  return [
    { kind: "mistake", content: `Production bug (${o.triage.severity}): ${o.rootCause.summary} Fixed by: ${o.fix.summary}`, tags: ["sre", "incident", "root-cause"] },
    ...o.followUps.slice(0, 2).map((f) => ({ kind: "lesson" as const, content: `Hardening follow-up after an incident: ${f}`, tags: ["sre", "hardening"] })),
  ];
}

export const agent: AgentDefinition<IncidentFix> = {
  role: "sre",
  title: "Incident Responder",
  description:
    "Heals production incidents: triages impact, finds the root cause in the real code, writes a test that reproduces the bug, proposes the minimal fix, proves it in the sandbox (the test must fail before and pass after) and opens a draft pull request for your approval.",
  artifactType: "incident_fix",
  dependsOn: ["cto"],
  requires: [],
  approval: { type: "pull_request", required: true },
  schema: IncidentFixSchema,
  schemaName: "incident_fix",
  systemPrompt: SYSTEM_PROMPT,
  rubric: {
    passThreshold: 7.5,
    criteria: [
      { id: "root_cause_accuracy", description: "The mechanism is traced through the actual code from the stack trace, quoted evidence proves it, and the fix targets the cause rather than masking the symptom; uncertainty is stated honestly.", weight: 3, blocking: true },
      { id: "reproduction_quality", description: "The reproduction test is focused, deterministic, offline, in the repo's own framework and style, fails today for exactly this bug and would pass with the fix; the command runs only that test.", weight: 2.5, blocking: true },
      { id: "fix_minimality_and_safety", description: "The smallest correct change: no refactors, no dependency or CI changes, explicit error handling, no secrets; complete file contents that compile against the real code.", weight: 2, blocking: true },
      { id: "regression_awareness", description: "Earlier failed attempts are analysed and not repeated; the fix covers the variants of the input that trigger the bug; relevant existing checks are listed.", weight: 1, blocking: false },
      { id: "verification_and_rollback", description: "Production verification has concrete signals and a sensible watch window; rollback is exact; triage (impact, blast radius, severity) is calibrated.", weight: 1, blocking: false },
      { id: "pr_quality", description: "Clear Conventional Commits title and body that explain incident, root cause, fix, verification and rollback for a human reviewer.", weight: 0.5, blocking: false },
    ],
  },
  webResearch: () => null,
  memoryQuery: (ctx) => `production incident root cause fix regression ${renderIncident(ctx).slice(0, 300)}`,
  taskBrief,
  validate: validateIncidentFix,
  summarize: (o) => ({
    title: `Fix: ${o.pullRequest.title}`,
    summary: `${o.rootCause.summary} ${o.fix.summary} Verified by a reproduction test (${o.reproduction.testPath}) that must fail before and pass after the fix; ${o.fix.files.length} file(s), fix risk ${o.riskLevel}.`,
    highlights: [
      `Severity ${o.triage.severity}${o.triage.isRegression ? " · regression" : ""} · root-cause confidence ${o.rootCause.confidence}`,
      `Impact: ${o.triage.userImpact}`,
      `Watch ${o.verification.watchHours} h after merge: ${o.verification.successCriteria}`,
      `Draft PR ${o.pullRequest.branch} (never merged by an agent)`,
    ],
  }),
  render: renderIncidentFix,
  insights,
  actions: sreActions,
  mock: sreMock,
};
