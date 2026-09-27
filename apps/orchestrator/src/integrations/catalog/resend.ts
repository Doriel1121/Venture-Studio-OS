import { z } from "zod";
import type { AnyToolDefinition, IntegrationDefinition } from "../../actions/types.js";
import { daysFromNow, defineTool, md, mockId, mockInt, probe } from "./util.js";

/**
 * Resend — transactional test emails and CEO-approved campaigns (live adapter: phase 9).
 *
 * Safety model (email cannot be unsent):
 *  - Test emails go only to Resend's sandbox inboxes (*@resend.dev) or the allow-list in
 *    settings.testRecipients while settings.sandboxRecipientsOnly is true (`resendRecipientViolations`,
 *    enforced by the live adapter because guards do not see connection settings).
 *  - Campaigns: always the CEO; consented segments only; unsubscribe link + postal address required
 *    (CAN-SPAM / GDPR / PECR); hard recipient cap; no unresolved template placeholders (hallucination guard).
 */

export const RESEND_SANDBOX_DOMAIN = "resend.dev";
export const CAMPAIGN_RECIPIENT_CAP = 1000;
const UNSUBSCRIBE_PLACEHOLDER = "{{{RESEND_UNSUBSCRIBE_URL}}}";
const ALLOWED_PLACEHOLDERS = new Set(["RESEND_UNSUBSCRIBE_URL", "FIRST_NAME", "LAST_NAME", "EMAIL"]);

export const resendIntegration: IntegrationDefinition = {
  id: "resend",
  name: "Resend",
  description: "Sandbox test emails and CEO-approved email campaigns to consented audiences only.",
  livePhase: 9,
  docsUrl: "https://resend.com/docs/api-reference/introduction",
  credentials: [
    {
      key: "apiKey",
      label: "API key",
      secret: true,
      required: true,
      env: "RESEND_API_KEY",
      pattern: /^re_[A-Za-z0-9_]+$/,
      help:
        "First verify a sending subdomain (e.g. mail.yourproduct.com) under Resend → Domains. Then Resend → API Keys (https://resend.com/api-keys) → Create API Key → " +
        "Permission: 'Sending access', Domain: only that sending domain. Upgrade to a 'Full access' key only when you enable campaigns (broadcasts and audiences need it). " +
        "Note: a sending-access key cannot list domains, so 'Test connection' reports it as valid-but-restricted.",
    },
    {
      key: "from",
      label: "Default sender",
      secret: false,
      required: true,
      env: "RESEND_FROM",
      pattern: /^([^<>]+<)?[^\s@<>]+@[^\s@<>]+\.[a-z]{2,}>?$/i,
      help: 'Sender on the verified domain, e.g. "Acme <hello@mail.acme.com>".',
    },
    {
      key: "testRecipients",
      label: "Test recipient allow-list",
      secret: false,
      required: false,
      env: "RESEND_TEST_RECIPIENTS",
      help: "Comma-separated addresses that may receive test emails (e.g. your own inbox). Resend's *@resend.dev sandbox addresses are always allowed.",
    },
  ],
  defaultSettings: {
    /** Test emails only to *@resend.dev or the testRecipients allow-list. */
    sandboxRecipientsOnly: true,
    /** Hard cap per campaign (cannot exceed CAMPAIGN_RECIPIENT_CAP). */
    maxCampaignRecipients: CAMPAIGN_RECIPIENT_CAP,
  },
  healthCheck: async (creds) =>
    probe(
      "https://api.resend.com/domains",
      { Authorization: `Bearer ${creds.apiKey ?? ""}` },
      (b) => {
        const domains = Array.isArray(b?.data) ? b.data : [];
        const verified = domains.filter((d: { status?: string }) => d.status === "verified").length;
        return `Authenticated (full access); ${domains.length} domain(s), ${verified} verified`;
      },
      (status, b) => (status === 401 && b?.name === "restricted_api_key" ? { ok: true, detail: "Key valid (sending access only — domain listing and campaigns need a full-access key)" } : null),
    ),
};

/** Recipient allow-list check for the live adapter (guards cannot see connection settings/credentials). */
export function resendRecipientViolations(to: string[], settings: Record<string, unknown>, creds: Record<string, string>): string[] {
  if (settings.sandboxRecipientsOnly === false) return [];
  const allow = new Set((creds.testRecipients ?? "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean));
  return to
    .filter((addr) => !addr.toLowerCase().endsWith(`@${RESEND_SANDBOX_DOMAIN}`) && !allow.has(addr.toLowerCase()))
    .map((addr) => `${addr} is not a sandbox (@${RESEND_SANDBOX_DOMAIN}) or allow-listed test recipient`);
}

/** Template tokens like {{{FIRST_NAME|there}}} are fine; anything else unresolved is a drafting error. */
function contentProblems(where: string, text: string): string[] {
  const v: string[] = [];
  for (const m of text.matchAll(/\{\{\{?\s*([A-Za-z0-9_.-]+)[^}]*\}?\}\}/g)) {
    if (!ALLOWED_PLACEHOLDERS.has(m[1]!)) v.push(`${where} has an unresolved placeholder ${m[0]}`);
  }
  if (/lorem ipsum|\[(insert|your|company|name|link|todo)[^\]]*\]|\bTODO\b|\bTBD\b/i.test(text)) v.push(`${where} contains draft filler (lorem ipsum / [insert …] / TODO)`);
  return v;
}

const email = z.email();

// ─── resend.send_test_email ─────────────────────────────────────────────────

const testEmailInput = z.object({
  to: z.array(email).min(1).max(5),
  subject: z.string().min(1).max(150),
  html: z.string().min(1).max(200_000),
  text: z.string().max(100_000).optional(),
  purpose: z.string().min(5).max(200),
});
const testEmailOutput = z.object({ emailIds: z.array(z.string()), recipients: z.number().int(), simulated: z.boolean() });

const sendTestEmail = defineTool({
  id: "resend.send_test_email",
  integration: "resend",
  title: "Send a test email",
  description: "Sends one email to up to 5 sandbox or allow-listed test inboxes (never to customers) to check rendering and deliverability.",
  category: "messaging",
  risk: "reversible",
  maxAutonomy: "earned_trust",
  allowedRoles: ["cmo", "dev"],
  input: testEmailInput,
  output: testEmailOutput,
  // Test emails go only to allow-listed recipients (checked against the connection before approval).
  preflight: (i, ctx) => resendRecipientViolations(i.to, ctx.settings, ctx.creds),
  guards: (i) => [...contentProblems("Email body", i.html), ...contentProblems("Subject", i.subject)],
  assessRisk: (i) => {
    const real = i.to.filter((a) => !a.toLowerCase().endsWith(`@${RESEND_SANDBOX_DOMAIN}`));
    return { factors: real.length ? [`${real.length} real inbox(es): must be on the test allow-list (checked at send time)`] : [`sandbox inboxes only (@${RESEND_SANDBOX_DOMAIN})`] };
  },
  summarize: (i) => `Test email "${i.subject}" to ${i.to.length} test inbox(es)`,
  preview: (i) =>
    [
      `**Send a TEST email** (not a campaign) to ${i.to.length} test recipient(s):`,
      ``,
      ...i.to.map((a) => `- ${md(a)}${a.toLowerCase().endsWith(`@${RESEND_SANDBOX_DOMAIN}`) ? " (Resend sandbox)" : " (must be on the allow-list)"}`),
      ``,
      `Subject: **${md(i.subject)}**  ·  Body: ${i.html.length.toLocaleString("en-US")} characters of HTML${i.text ? " + plain-text part" : ""}`,
      `Purpose: ${md(i.purpose)}`,
    ].join("\n"),
  mock: (i) => ({ emailIds: i.to.map((a) => mockId("", { i, a }, 32).replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5")), recipients: i.to.length, simulated: true }),
  rollback: () => "Emails cannot be unsent; test emails only reach sandbox/allow-listed inboxes.",
  rateLimitPerHour: 20,
});

// ─── resend.send_campaign ───────────────────────────────────────────────────

const campaignInput = z.object({
  audience: z.object({
    id: z.string().min(1).max(100),
    name: z.string().min(1).max(120),
    /** How every contact in the segment consented. Only opt-in bases are accepted by the guard. */
    consentBasis: z.enum(["double_opt_in", "opt_in", "imported", "legitimate_interest", "unknown"]),
    consentVerifiedAt: z.iso.datetime(),
  }),
  /** Expected recipients; the live adapter re-counts the segment and refuses if it differs by more than 10%. */
  estimatedRecipients: z.number().int().positive(),
  from: z.string().min(3).max(200),
  subject: z.string().min(1).max(150),
  previewText: z.string().max(200).optional(),
  html: z.string().min(1).max(200_000),
  text: z.string().min(1).max(100_000),
  /** Physical postal address; must appear in the footer (CAN-SPAM). */
  postalAddress: z.string().min(10).max(300),
  scheduledAt: z.iso.datetime().optional(),
  reason: z.string().min(10).max(500),
});
const campaignOutput = z.object({ broadcastId: z.string(), status: z.enum(["queued", "scheduled"]), recipients: z.number().int(), scheduledAt: z.string().nullable(), simulated: z.boolean() });

const sendCampaign = defineTool({
  id: "resend.send_campaign",
  integration: "resend",
  title: "Send an email campaign",
  description: "Sends (or schedules) a broadcast to one consented audience segment. Always requires the CEO; cannot be unsent.",
  category: "messaging",
  risk: "irreversible",
  maxAutonomy: "always_ask",
  allowedRoles: ["cmo"],
  input: campaignInput,
  output: campaignOutput,
  guards: (i) => {
    const v: string[] = [];
    if (i.audience.consentBasis !== "opt_in" && i.audience.consentBasis !== "double_opt_in") v.push(`Audience "${i.audience.name}" consent basis is "${i.audience.consentBasis}"; campaigns go only to opt-in segments`);
    if (daysFromNow(i.audience.consentVerifiedAt) > 0) v.push("consentVerifiedAt is in the future");
    if (i.estimatedRecipients > CAMPAIGN_RECIPIENT_CAP) v.push(`${i.estimatedRecipients} recipients exceeds the cap of ${CAMPAIGN_RECIPIENT_CAP} per campaign`);
    if (!i.html.includes(UNSUBSCRIBE_PLACEHOLDER)) v.push(`HTML body must include the unsubscribe link placeholder ${UNSUBSCRIBE_PLACEHOLDER}`);
    if (!i.text.includes(UNSUBSCRIBE_PLACEHOLDER)) v.push(`Plain-text body must include ${UNSUBSCRIBE_PLACEHOLDER}`);
    const addr = i.postalAddress.trim();
    if (!i.html.includes(addr)) v.push("HTML footer must contain the physical postal address verbatim");
    if (!i.text.includes(addr)) v.push("Plain-text footer must contain the physical postal address verbatim");
    v.push(...contentProblems("HTML body", i.html), ...contentProblems("Plain-text body", i.text), ...contentProblems("Subject", i.subject));
    const letters = i.subject.replace(/[^A-Za-z]/g, "");
    if (letters.length >= 6 && letters === letters.toUpperCase()) v.push("Subject is all caps (spam signal)");
    if (i.scheduledAt) {
      const d = daysFromNow(i.scheduledAt);
      if (d <= 0) v.push("scheduledAt must be in the future");
      else if (d > 30) v.push("scheduledAt must be within 30 days");
    }
    return v;
  },
  assessRisk: (i) => ({ factors: [`reaches up to ${i.estimatedRecipients} real people`, "email cannot be unsent", `consent: ${i.audience.consentBasis}`] }),
  summarize: (i) => `Campaign "${i.subject}" to ${i.audience.name} (~${i.estimatedRecipients})`,
  preview: (i) =>
    [
      `**Send an EMAIL CAMPAIGN to real people** — it cannot be unsent.`,
      ``,
      `| | |`,
      `|---|---|`,
      `| Audience | ${md(i.audience.name)} (\`${md(i.audience.id)}\`) |`,
      `| Recipients | **~${i.estimatedRecipients.toLocaleString("en-US")}** (re-counted at send time; refused if off by >10%) |`,
      `| Consent | ${i.audience.consentBasis}, verified ${i.audience.consentVerifiedAt} |`,
      `| From | ${md(i.from)} |`,
      `| Subject | **${md(i.subject)}** |`,
      i.previewText ? `| Preview text | ${md(i.previewText)} |` : null,
      `| When | ${i.scheduledAt ? `scheduled for ${i.scheduledAt}` : "immediately after approval"} |`,
      `| Compliance | unsubscribe link ✓ · postal address ✓ |`,
      ``,
      `Reason: ${md(i.reason)}`,
      ``,
      `Plain-text version (first 600 characters):`,
      ``,
      "```text",
      i.text.slice(0, 600).replace(/```/g, "'''"),
      "```",
    ]
      .filter((l) => l !== null)
      .join("\n"),
  mock: (i) => ({
    broadcastId: mockId("", i, 32).replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5"),
    status: i.scheduledAt ? ("scheduled" as const) : ("queued" as const),
    recipients: Math.max(1, i.estimatedRecipients - mockInt(i, "bounce", 0, Math.floor(i.estimatedRecipients * 0.03))),
    scheduledAt: i.scheduledAt ?? null,
    simulated: true,
  }),
  recordChange: (i, o) => ({
    kind: "content",
    title: `Email campaign: ${i.subject}`,
    summary: `Broadcast ${o.broadcastId} to "${i.audience.name}" (${o.recipients} recipients, ${o.status}). Reason: ${i.reason}`,
    refs: { broadcastId: o.broadcastId, audienceId: i.audience.id, recipients: o.recipients, scheduledAt: o.scheduledAt },
  }),
  rollback: (i, o) =>
    i.scheduledAt ? `Before ${i.scheduledAt}: cancel the scheduled broadcast (DELETE /broadcasts/${o.broadcastId}). After sending, email cannot be unsent — send a correction.` : "Email cannot be unsent. If it was wrong, send a short correction to the same segment (also CEO-approved).",
  rateLimitPerHour: 2,
});

// ─── resend.list_domains ────────────────────────────────────────────────────

const listDomainsInput = z.object({});
const listDomainsOutput = z.object({
  domains: z.array(z.object({ id: z.string(), name: z.string(), status: z.enum(["verified", "pending", "not_started", "failed", "temporary_failure"]), region: z.string() })),
  simulated: z.boolean(),
});

const listDomains = defineTool({
  id: "resend.list_domains",
  integration: "resend",
  title: "List sending domains",
  description: "Lists sending domains and their verification status (SPF/DKIM). Read-only; needs a full-access key.",
  category: "messaging",
  risk: "read",
  maxAutonomy: "auto",
  allowedRoles: ["cmo", "cto", "dev"],
  input: listDomainsInput,
  output: listDomainsOutput,
  summarize: () => "List Resend sending domains",
  preview: () => "**Read-only.** List Resend sending domains and their verification status.",
  mock: () => ({ domains: [{ id: "4dd369bc-aa82-4ff3-97de-514ae3000ee0", name: "mail.example.com", status: "verified" as const, region: "us-east-1" }], simulated: true }),
  rateLimitPerHour: 30,
});

export const resendTools: AnyToolDefinition[] = [sendTestEmail, sendCampaign, listDomains];
