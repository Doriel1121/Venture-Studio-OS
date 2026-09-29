import { z } from "zod";

const FileChange = z.object({
  path: z.string().describe("Relative POSIX path from the repo root"),
  action: z.enum(["create", "modify", "delete"]),
  content: z.string().nullable().describe("COMPLETE file content after the change (null only for delete). Never a diff or a fragment."),
  purpose: z.string().describe("Why this file changes, in one sentence"),
});

const Command = z.object({
  id: z.string().describe("Stable id, e.g. 'cmd-typecheck'"),
  purpose: z.enum(["build", "typecheck", "lint", "test", "format"]),
  command: z.string().describe("Exact command runnable from workingDirectory with npm/pnpm/yarn/npx/node, no shell operators"),
  workingDirectory: z.string().describe("Relative to repo root; '.' for the root"),
});

export const IncidentFixSchema = z.object({
  incidentId: z.string().describe("Copy from <incident>."),
  triage: z.object({
    severity: z.enum(["low", "medium", "high", "critical"]).describe("Your assessment; may differ from the reported severity, explain in userImpact."),
    userImpact: z.string().describe("Who is affected and how, in plain language."),
    blastRadius: z.string().describe("Which surfaces, tenants or data can be affected."),
    isRegression: z.boolean().describe("True when <incident>.previousAttempts shows an earlier fix that did not hold, or the code shows a recent change caused it."),
  }),
  rootCause: z.object({
    summary: z.string().describe("The defect in one or two sentences."),
    mechanism: z.string().describe("Step by step: input/state → code path → failure. Grounded in the stack trace and the code."),
    evidence: z
      .array(z.object({ file: z.string().describe("Exact path from <codebase>"), excerpt: z.string().describe("The relevant lines, copied"), why: z.string() }))
      .describe("Code that proves the mechanism. Only files present in <codebase>."),
    confidence: z.enum(["high", "medium", "low"]),
  }),
  reproduction: z.object({
    testPath: z.string().describe("New test file that FAILS on the current code because of this bug and passes with the fix."),
    framework: z.string().describe("The test framework the repo already uses (vitest, jest, node:test, playwright…)."),
    content: z.string().describe("Complete test file content."),
    command: Command.describe("Command that runs only the reproduction test (purpose 'test')."),
    failsBecause: z.string().describe("The assertion that fails today and why."),
  }),
  fix: z.object({
    summary: z.string().describe("What the fix changes and why it addresses the root cause (not the symptom)."),
    files: z.array(FileChange).describe("Smallest change that fixes the root cause. No refactors, no unrelated edits."),
  }),
  checks: z.array(Command).describe("Existing build/typecheck/lint/test commands to prove nothing else broke."),
  installCommand: z.string().nullable().describe("Dependency install command, or null to auto-detect from the lockfile."),
  pullRequest: z.object({
    branch: z.string().describe("'fix/<short-slug>' matching ^fix/[a-z0-9-]+$"),
    baseBranch: z.string().describe("Usually the default branch"),
    title: z.string().describe("Conventional Commits, <= 72 chars, e.g. 'fix(api): handle missing experiment id'"),
    body: z.string().describe("Markdown: incident, root cause, fix, how it was verified, rollback."),
    labels: z.array(z.string()),
  }),
  verification: z.object({
    successCriteria: z.string().describe("How we know in production that it is fixed (e.g. the error stops recurring for 24 h)."),
    watchHours: z.number().int().describe("How long to watch before closing the incident, 1-168."),
    signals: z.array(z.string()).describe("What to watch (error rate, a specific log, a metric)."),
  }),
  rollback: z.object({ steps: z.array(z.string()) }),
  riskLevel: z.enum(["low", "medium", "high"]).describe("Risk of the fix itself."),
  followUps: z.array(z.string()).describe("Hardening or tests beyond the minimal fix, for later."),
});

export type IncidentFix = z.infer<typeof IncidentFixSchema>;
