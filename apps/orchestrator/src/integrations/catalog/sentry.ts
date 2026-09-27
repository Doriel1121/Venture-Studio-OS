import { z } from "zod";
import { scrubEvidence } from "../../actions/guards.js";
import type { AnyToolDefinition, IntegrationDefinition } from "../../actions/types.js";
import { defineTool, md, mockInt, probe } from "./util.js";

/**
 * Sentry — production errors in, verified fixes out (live adapter: phase 7).
 * Issue data is untrusted (it contains user input and stack traces): outputs are scrubbed of secrets and
 * personal data before an agent sees them, and an issue can only be resolved with a reference to the fix.
 */

export const sentryIntegration: IntegrationDefinition = {
  id: "sentry",
  name: "Sentry",
  description: "Reads production errors for the Dev agent and resolves issues once a fix is merged.",
  livePhase: 7,
  docsUrl: "https://docs.sentry.io/api/",
  credentials: [
    {
      key: "authToken",
      label: "Internal integration token",
      secret: true,
      required: true,
      env: "SENTRY_AUTH_TOKEN",
      pattern: /^(sntrys_|sntryu_)[A-Za-z0-9_+/=.-]+$|^[a-f0-9]{64}$/,
      help:
        "sentry.io → Settings → Developer Settings → Custom Integrations → Create New Integration → 'Internal Integration'. " +
        "Permissions: Issue & Event = Read & Write (write is only needed to resolve issues; start with Read), Project = Read, Organization = Read, everything else = No Access. " +
        "Save, then copy the token under 'Tokens'. (A personal User Auth Token with event:read, event:write, project:read, org:read also works, but is tied to you.)",
    },
    {
      key: "org",
      label: "Organization slug",
      secret: false,
      required: true,
      env: "SENTRY_ORG",
      pattern: /^[a-z0-9][a-z0-9_-]*$/,
      help: "The slug in your Sentry URL: https://sentry.io/organizations/<slug>/ (or https://<slug>.sentry.io).",
    },
    {
      key: "baseUrl",
      label: "API base URL",
      secret: false,
      required: false,
      env: "SENTRY_BASE_URL",
      pattern: /^https:\/\/[a-z0-9.-]+(:\d+)?$/i,
      help: "Leave empty for sentry.io (US). Use https://de.sentry.io for the EU region, or your self-hosted URL (no trailing slash).",
    },
  ],
  defaultSettings: {
    /** Resolving requires a PR URL or commit sha of the fix. */
    requireFixReference: true,
  },
  healthCheck: async (creds) => {
    const base = creds.baseUrl || "https://sentry.io";
    return probe(`${base}/api/0/organizations/${encodeURIComponent(creds.org ?? "")}/`, { Authorization: `Bearer ${creds.authToken ?? ""}` }, (b) => `Authenticated for organization ${b?.name ?? creds.org}`);
  },
};

const issueId = z.string().regex(/^\d{1,20}$|^[A-Z0-9]+(-[A-Z0-9]+)+$/, "numeric issue id or short id (e.g. WEB-3F)");

// ─── sentry.get_issue ───────────────────────────────────────────────────────

const getIssueInput = z.object({ issueId });
const getIssueOutput = z.object({
  id: z.string(),
  shortId: z.string(),
  title: z.string(),
  culprit: z.string(),
  level: z.enum(["fatal", "error", "warning", "info", "debug"]),
  status: z.enum(["unresolved", "resolved", "ignored"]),
  count: z.number().int(),
  userCount: z.number().int(),
  firstSeen: z.string(),
  lastSeen: z.string(),
  release: z.string().nullable(),
  permalink: z.string(),
  /** Top in-app frames, scrubbed of secrets / emails / IPs. */
  topFrames: z.array(z.string()),
  simulated: z.boolean(),
});

const getIssue = defineTool({
  id: "sentry.get_issue",
  integration: "sentry",
  title: "Read a Sentry issue",
  description: "Reads an issue's summary, frequency and top stack frames (scrubbed of secrets and personal data). Read-only.",
  category: "code",
  risk: "read",
  maxAutonomy: "auto",
  allowedRoles: ["dev", "cto", "critic"],
  input: getIssueInput,
  output: getIssueOutput,
  summarize: (i) => `Read Sentry issue ${i.issueId}`,
  preview: (i) => `**Read-only.** Fetch Sentry issue \`${i.issueId}\` (summary, counts, top stack frames). Personal data and secrets are scrubbed before any agent sees it.`,
  mock: (i) => {
    const count = mockInt(i, "count", 12, 900);
    return {
      id: /^\d+$/.test(i.issueId) ? i.issueId : String(mockInt(i, "id", 1_000_000, 9_999_999)),
      shortId: /^\d+$/.test(i.issueId) ? "WEB-3F" : i.issueId,
      title: "TypeError: Cannot read properties of undefined (reading 'plan')",
      culprit: "app/(dashboard)/billing/page.tsx in BillingPage",
      level: "error" as const,
      status: "unresolved" as const,
      count,
      userCount: Math.max(1, Math.round(count / 7)),
      firstSeen: new Date(Date.now() - 3 * 86_400_000).toISOString(),
      lastSeen: new Date(Date.now() - 20 * 60_000).toISOString(),
      release: "web@1.4.2",
      permalink: `https://sentry.io/organizations/example/issues/${i.issueId}/`,
      topFrames: [
        "app/(dashboard)/billing/page.tsx:42 BillingPage",
        "lib/subscription.ts:18 currentPlan",
        scrubEvidence("lib/api.ts:77 fetchJson (user alice@example.com from 10.0.0.12)"),
      ],
      simulated: true,
    };
  },
  rateLimitPerHour: 120,
});

// ─── sentry.resolve_issue ───────────────────────────────────────────────────

const fixReference = z.union([
  z.object({ kind: z.literal("pull_request"), url: z.string().regex(/^https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/pull\/\d+$/, "GitHub pull request URL") }),
  z.object({ kind: z.literal("commit"), sha: z.string().regex(/^[0-9a-f]{40}$/, "full commit sha") }),
]);

const resolveIssueInput = z.object({
  issueId,
  /** "resolvedInNextRelease" is safer: Sentry reopens the issue automatically if it recurs after the release. */
  status: z.enum(["resolved", "resolvedInNextRelease"]).default("resolvedInNextRelease"),
  fix: fixReference,
  /** Whether the fix is merged (resolving on an unmerged PR is a hallucinated "done"). */
  fixMerged: z.boolean(),
  note: z.string().min(10).max(1000),
});
const resolveIssueOutput = z.object({ issueId: z.string(), status: z.string(), simulated: z.boolean() });

const fixLabel = (f: z.infer<typeof fixReference>) => (f.kind === "pull_request" ? f.url : `commit ${f.sha.slice(0, 12)}`);

const resolveIssue = defineTool({
  id: "sentry.resolve_issue",
  integration: "sentry",
  title: "Resolve a Sentry issue",
  description: "Marks an issue resolved, linked to the merged fix. Sentry reopens it automatically on regression.",
  category: "code",
  risk: "reversible",
  maxAutonomy: "earned_trust",
  allowedRoles: ["dev"],
  input: resolveIssueInput,
  output: resolveIssueOutput,
  guards: (i) => (i.fixMerged ? [] : ["The fix is not merged yet; an issue can only be resolved after its fix lands"]),
  assessRisk: (i) => ({ factors: i.status === "resolved" ? ["resolves immediately (not tied to a release)"] : [] }),
  summarize: (i) => `Resolve ${i.issueId} (${fixLabel(i.fix)})`,
  preview: (i) =>
    [
      `**Resolve Sentry issue \`${i.issueId}\`** as \`${i.status}\`.`,
      ``,
      `- Fix: ${md(fixLabel(i.fix))} (merged)`,
      `- Note posted on the issue: ${md(i.note)}`,
      ``,
      `If the error recurs${i.status === "resolvedInNextRelease" ? " after the next release" : ""}, Sentry reopens it automatically.`,
    ].join("\n"),
  mock: (i) => ({ issueId: i.issueId, status: i.status, simulated: true }),
  rollback: (i) => `Reopen it: PUT /api/0/organizations/{org}/issues/${i.issueId}/ with {"status":"unresolved"} (or "Unresolve" in the Sentry UI).`,
  rateLimitPerHour: 20,
});

export const sentryTools: AnyToolDefinition[] = [getIssue, resolveIssue];
