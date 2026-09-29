import type { AgentContext } from "../types.js";
import type { IncidentFix } from "./schema.js";

/** A schema-valid, validation-clean fix for the incident in context (new files only, so it fits any repository). */
export function sreMock(ctx: AgentContext): IncidentFix {
  const inc = ctx.incident;
  const id = inc?.id ?? "00000000-0000-0000-0000-000000000000";
  const short = id.slice(0, 8);
  const slug = (inc?.title ?? "incident").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "incident";
  const testPath = `src/__tests__/incident-${short}.test.ts`;
  return {
    incidentId: id,
    triage: {
      severity: inc?.severity ?? "medium",
      userImpact: `Users hitting ${inc?.culprit ?? "the failing code path"} see an error (${inc?.occurrences ?? 1} occurrence(s)).`,
      blastRadius: "The request path in the culprit only; no data is written on failure.",
      isRegression: (inc?.previousAttempts.length ?? 0) > 0,
    },
    rootCause: {
      summary: `The code path in ${inc?.culprit ?? "the culprit"} does not handle a missing value before using it.`,
      mechanism: "A request without the optional field reaches the handler → the value is read without a guard → a TypeError is thrown and returned as a 500.",
      evidence: [],
      confidence: "low",
    },
    reproduction: {
      testPath,
      framework: "vitest",
      content: `import { describe, expect, it } from "vitest";\nimport { requireValue } from "../lib/require-value";\n\ndescribe("incident ${short}", () => {\n  it("rejects a missing value with a clear error instead of crashing", () => {\n    expect(() => requireValue(undefined, "experimentId")).toThrow("experimentId is required");\n  });\n});\n`,
      command: { id: "cmd-reproduce", purpose: "test", command: `npx vitest run incident-${short}`, workingDirectory: "." },
      failsBecause: "requireValue does not exist yet, so the guarded path is missing and the test fails.",
    },
    fix: {
      summary: "Add an explicit guard that turns a missing value into a clear validation error at the boundary.",
      files: [
        {
          path: "src/lib/require-value.ts",
          action: "create",
          content: `export function requireValue<T>(value: T | null | undefined, name: string): T {\n  if (value === null || value === undefined) throw new Error(\`\${name} is required\`);\n  return value;\n}\n`,
          purpose: "Boundary guard used by the failing code path.",
        },
      ],
    },
    checks: [{ id: "cmd-typecheck", purpose: "typecheck", command: "npx tsc --noEmit", workingDirectory: "." }],
    installCommand: null,
    pullRequest: {
      branch: `fix/incident-${short}-${slug}`.slice(0, 60).replace(/-$/, ""),
      baseBranch: "main",
      title: `fix: guard missing value (incident ${short})`,
      body: `Fixes incident \`${id}\`: ${inc?.title ?? ""}\n\nRoot cause: missing-value guard. Verified by a reproduction test that fails before and passes after.`,
      labels: ["bug"],
    },
    verification: { successCriteria: "The incident does not recur for 24 hours after deploy.", watchHours: 24, signals: [`Sentry issue ${inc?.title ?? ""}`, "5xx rate on the affected route"] },
    rollback: { steps: ["Revert the merge commit with a new PR (git revert).", "Redeploy the previous production deployment."] },
    riskLevel: "low",
    followUps: ["Add input validation for every public route (schema at the boundary)."],
  };
}
