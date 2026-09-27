import { z } from "zod";
import type { AnyToolDefinition, IntegrationDefinition } from "../../actions/types.js";
import { defineTool, md, mockInt, probe } from "./util.js";

/**
 * PostHog — product analytics for the Researcher, CPO and CMO (live adapter: phase 8).
 * Read-only by design: the OS never writes to PostHog, and queries may not break down by personal data.
 */

export const posthogIntegration: IntegrationDefinition = {
  id: "posthog",
  name: "PostHog",
  description: "Read-only funnels and saved insights so agents reason from real usage instead of guesses.",
  livePhase: 8,
  docsUrl: "https://posthog.com/docs/api",
  credentials: [
    {
      key: "personalApiKey",
      label: "Personal API key",
      secret: true,
      required: true,
      env: "POSTHOG_PERSONAL_API_KEY",
      pattern: /^phx_[A-Za-z0-9]+$/,
      help:
        "PostHog → Settings → User → Personal API keys (https://us.posthog.com/settings/user-api-keys) → Create personal API key. " +
        "Organization & project access: ONLY the product's project. Scopes: Query = Read, Insight = Read, Project = Read; everything else = No access. " +
        "This is NOT the public project key (phc_…) used by the browser snippet.",
    },
    {
      key: "host",
      label: "PostHog host",
      secret: false,
      required: true,
      env: "POSTHOG_HOST",
      pattern: /^https:\/\/[a-z0-9.-]+(:\d+)?$/i,
      help: "https://us.posthog.com (US cloud), https://eu.posthog.com (EU cloud) or your self-hosted URL. Not the ingestion host (us.i.posthog.com). No trailing slash.",
    },
    {
      key: "projectId",
      label: "Project ID",
      secret: false,
      required: true,
      env: "POSTHOG_PROJECT_ID",
      pattern: /^\d+$/,
      help: "PostHog → Settings → Project → 'Project ID' (a number; also visible in the URL /project/<id>/).",
    },
  ],
  defaultSettings: {},
  healthCheck: async (creds) =>
    probe(
      `${(creds.host ?? "").replace(/\/+$/, "")}/api/projects/${encodeURIComponent(creds.projectId ?? "")}/`,
      { Authorization: `Bearer ${creds.personalApiKey ?? ""}` },
      (b) => `Connected to project ${b?.name ?? creds.projectId}`,
    ),
};

const eventName = z.string().min(1).max(200).regex(/^[$A-Za-z0-9_ .:\/-]+$/, "PostHog event name");
/** Personal-data properties (email, phone, $ip, person names…) — never allowed as a breakdown. `$browser_name` etc. stay allowed. */
function isPersonalProperty(property: string): boolean {
  const p = property.toLowerCase().replace(/^\$/, "").replace(/^(person|properties)\./, "");
  return /(^|_)(email|phone|mobile|ssn|dob|birthdate|address|postcode|zip)(_|$)/.test(p) || /^(ip|name|first_name|last_name|full_name|username)$/.test(p);
}

// ─── posthog.query_funnel ───────────────────────────────────────────────────

const funnelInput = z.object({
  steps: z.array(z.object({ event: eventName, label: z.string().max(80).optional() })).min(2).max(10),
  dateFrom: z.enum(["-7d", "-14d", "-30d", "-90d"]).default("-30d"),
  conversionWindowDays: z.number().int().min(1).max(90).default(14),
  breakdownBy: z.string().regex(/^[$A-Za-z0-9_.]{1,100}$/).optional(),
});
const funnelOutput = z.object({
  dateFrom: z.string(),
  steps: z.array(z.object({ event: z.string(), count: z.number().int(), conversionFromPrevious: z.number(), conversionFromStart: z.number() })),
  overallConversion: z.number(),
  simulated: z.boolean(),
});

const queryFunnel = defineTool({
  id: "posthog.query_funnel",
  integration: "posthog",
  title: "Query a funnel",
  description: "Computes step-by-step conversion for an ordered list of events. Read-only; aggregated counts only.",
  category: "analytics",
  risk: "read",
  maxAutonomy: "auto",
  allowedRoles: ["researcher", "cpo", "cmo"],
  input: funnelInput,
  output: funnelOutput,
  guards: (i) => {
    const v: string[] = [];
    if (i.breakdownBy && isPersonalProperty(i.breakdownBy)) v.push(`Breakdown by "${i.breakdownBy}" would expose personal data; break down by a non-personal property`);
    if (new Set(i.steps.map((s) => s.event)).size !== i.steps.length) v.push("Funnel steps must be distinct events");
    return v;
  },
  summarize: (i) => `Funnel ${i.steps.map((s) => s.event).join(" → ")} (${i.dateFrom})`,
  preview: (i) =>
    [
      `**Read-only.** PostHog funnel over \`${i.dateFrom}\`, conversion window ${i.conversionWindowDays} days${i.breakdownBy ? `, broken down by \`${md(i.breakdownBy)}\`` : ""}:`,
      ``,
      ...i.steps.map((s, n) => `${n + 1}. \`${md(s.event)}\`${s.label ? ` — ${md(s.label)}` : ""}`),
      ``,
      `Returns aggregated counts only.`,
    ].join("\n"),
  mock: (i) => {
    let count = mockInt(i, "start", 800, 5000);
    const start = count;
    const steps = i.steps.map((s, n) => {
      const prev = count;
      if (n > 0) count = Math.round(prev * (mockInt(i, `step${n}`, 35, 80) / 100));
      return { event: s.event, count, conversionFromPrevious: n === 0 ? 1 : +(count / prev).toFixed(3), conversionFromStart: +(count / start).toFixed(3) };
    });
    return { dateFrom: i.dateFrom, steps, overallConversion: +(count / start).toFixed(3), simulated: true };
  },
  rateLimitPerHour: 60,
});

// ─── posthog.get_insights ───────────────────────────────────────────────────

const insightsInput = z.object({
  insightIds: z.array(z.number().int().positive()).max(20).optional(),
  search: z.string().max(100).optional(),
  limit: z.number().int().min(1).max(25).default(10),
});
const insightsOutput = z.object({
  insights: z.array(z.object({ id: z.number().int(), name: z.string(), description: z.string(), lastRefresh: z.string().nullable(), resultSummary: z.string() })),
  simulated: z.boolean(),
});

const getInsights = defineTool({
  id: "posthog.get_insights",
  integration: "posthog",
  title: "Read saved insights",
  description: "Lists saved PostHog insights (trends, funnels, retention) with a short result summary. Read-only.",
  category: "analytics",
  risk: "read",
  maxAutonomy: "auto",
  allowedRoles: ["researcher", "cpo", "cmo", "critic"],
  input: insightsInput,
  output: insightsOutput,
  summarize: (i) => (i.insightIds?.length ? `Read ${i.insightIds.length} insight(s)` : `Search insights${i.search ? ` "${i.search}"` : ""}`),
  preview: (i) =>
    `**Read-only.** ${i.insightIds?.length ? `Fetch insights ${i.insightIds.join(", ")}` : `List up to ${i.limit} saved insights${i.search ? ` matching "${md(i.search)}"` : ""}`} from PostHog.`,
  mock: (i) => {
    const names = ["Weekly active users", "Signup → activation funnel", "Week-1 retention", "Pricing page views", "Checkout started"];
    const ids = i.insightIds?.length ? i.insightIds : names.slice(0, Math.min(i.limit, names.length)).map((_, n) => 100 + n);
    return {
      insights: ids.slice(0, i.limit).map((id, n) => ({
        id,
        name: names[n % names.length]!,
        description: "Saved insight (simulated)",
        lastRefresh: new Date(Date.now() - 2 * 3_600_000).toISOString(),
        resultSummary: `${mockInt({ id }, "v", 120, 4800)} (${mockInt({ id }, "d", 0, 1) ? "+" : "-"}${mockInt({ id }, "p", 1, 18)}% vs previous period)`,
      })),
      simulated: true,
    };
  },
  rateLimitPerHour: 60,
});

export const posthogTools: AnyToolDefinition[] = [queryFunnel, getInsights];
