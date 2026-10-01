import { z } from "zod";
import type { AnyToolDefinition, IntegrationDefinition } from "../../actions/types.js";
import { defineTool, md, mockInt, probe } from "./util.js";

/**
 * Figma — design tokens between the CDO's design system and Figma (live adapter: catalog/figma-live.ts).
 * Reading works on every plan (styles) or Enterprise (variables). Writing variables requires the REST
 * Variables API, which Figma only offers on the Enterprise plan; every push is CEO-approved, create/update
 * only (never deletes), and returns the previous values so it can be reverted exactly.
 */

export const figmaIntegration: IntegrationDefinition = {
  id: "figma",
  name: "Figma",
  description: "Reads design tokens from a Figma file and (Enterprise plan) pushes the CDO's tokens back as variables.",
  livePhase: 8,
  docsUrl: "https://developers.figma.com/docs/rest-api/",
  credentials: [
    {
      key: "token",
      label: "Personal access token",
      secret: true,
      required: true,
      env: "FIGMA_TOKEN",
      pattern: /^figd_[A-Za-z0-9_-]+$/,
      help:
        "Figma → avatar → Settings → Security → Personal access tokens → Generate new token. Expiration: 90 days. " +
        "Scopes: Current user = Read, File content = Read-only, Variables = Read (Enterprise). Add Variables = Write only when you enable 'Push design tokens' (Enterprise only). Leave everything else unset.",
    },
  ],
  defaultSettings: {
    /** Pushes never delete variables that are missing from the payload. */
    allowDeletes: false,
    maxTokensPerPush: 500,
  },
  healthCheck: async (creds) => probe("https://api.figma.com/v1/me", { "X-Figma-Token": creds.token ?? "" }, (b) => `Authenticated as ${b?.handle ?? b?.email ?? "a Figma user"}`),
};

const fileKey = z.string().regex(/^[A-Za-z0-9]{10,64}$/, "Figma file key (from figma.com/design/<fileKey>/…)");
const tokenType = z.enum(["color", "float", "string", "boolean"]);
const tokenName = z.string().min(1).max(120).regex(/^[A-Za-z0-9 _./-]+$/, "token name (letters, digits, space, _ . / -)");

// ─── figma.read_file_tokens ─────────────────────────────────────────────────

const readTokensInput = z.object({
  fileKey,
  /** "styles" works on every plan; "variables" needs Enterprise. */
  source: z.enum(["styles", "variables"]).default("styles"),
});
const readTokensOutput = z.object({
  fileKey: z.string(),
  fileName: z.string(),
  source: z.enum(["styles", "variables"]),
  tokens: z.array(z.object({ name: z.string(), type: tokenType, value: z.union([z.string(), z.number(), z.boolean()]), mode: z.string() })),
  simulated: z.boolean(),
});

const readFileTokens = defineTool({
  id: "figma.read_file_tokens",
  integration: "figma",
  title: "Read design tokens from Figma",
  description: "Reads color/number/text styles or variables from a Figma file. Read-only.",
  category: "design",
  risk: "read",
  maxAutonomy: "auto",
  allowedRoles: ["cdo", "dev"],
  input: readTokensInput,
  output: readTokensOutput,
  summarize: (i) => `Read ${i.source} from Figma file ${i.fileKey}`,
  preview: (i) => `**Read-only.** Read ${i.source === "variables" ? "variables (Enterprise plan)" : "published styles"} from Figma file \`${i.fileKey}\`. Nothing changes.`,
  mock: (i) => ({
    fileKey: i.fileKey,
    fileName: "Design System (simulated)",
    source: i.source,
    tokens: [
      { name: "color/brand/primary", type: "color" as const, value: "#4F46E5", mode: "Light" },
      { name: "color/brand/primary", type: "color" as const, value: "#818CF8", mode: "Dark" },
      { name: "color/text/default", type: "color" as const, value: "#111827", mode: "Light" },
      { name: "radius/md", type: "float" as const, value: 8, mode: "Default" },
      { name: "space/4", type: "float" as const, value: 16, mode: "Default" },
      { name: "font/family/body", type: "string" as const, value: "Inter", mode: "Default" },
    ],
    simulated: true,
  }),
  rateLimitPerHour: 60,
});

// ─── figma.push_design_tokens ───────────────────────────────────────────────

const MAX_TOKENS = 500;

const pushTokensInput = z.object({
  fileKey,
  collectionName: z.string().min(1).max(80),
  tokens: z
    .array(z.object({ name: tokenName, type: tokenType, value: z.union([z.string().max(500), z.number(), z.boolean()]), mode: z.string().min(1).max(40).default("Default") }))
    .min(1),
  reason: z.string().min(10).max(500),
});
const pushTokensOutput = z.object({
  collectionId: z.string(),
  created: z.number().int(),
  updated: z.number().int(),
  unchanged: z.number().int(),
  /** Values before the push, keyed "name@mode" — used to revert exactly. */
  previousValues: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])),
  simulated: z.boolean(),
});

const pushDesignTokens = defineTool({
  id: "figma.push_design_tokens",
  integration: "figma",
  title: "Push design tokens to Figma",
  description: "Creates/updates variables in one Figma collection from the CDO's tokens. Never deletes. Requires Figma Enterprise.",
  category: "design",
  risk: "reversible",
  maxAutonomy: "always_ask",
  allowedRoles: ["cdo"],
  input: pushTokensInput,
  output: pushTokensOutput,
  guards: (i) => {
    const v: string[] = [];
    if (i.tokens.length > MAX_TOKENS) v.push(`${i.tokens.length} tokens exceeds the ${MAX_TOKENS} per-push cap`);
    const seen = new Set<string>();
    for (const t of i.tokens) {
      const k = `${t.name}@${t.mode}`;
      if (seen.has(k)) v.push(`Duplicate token ${k}`);
      seen.add(k);
      if (t.type === "color" && (typeof t.value !== "string" || !/^#([0-9a-f]{6}|[0-9a-f]{8})$/i.test(t.value))) v.push(`${t.name}: color must be #RRGGBB or #RRGGBBAA`);
      if (t.type === "float" && (typeof t.value !== "number" || !Number.isFinite(t.value))) v.push(`${t.name}: float must be a finite number`);
      if (t.type === "boolean" && typeof t.value !== "boolean") v.push(`${t.name}: boolean must be true/false`);
      if (t.type === "string" && typeof t.value !== "string") v.push(`${t.name}: string token must be text`);
    }
    return v.slice(0, 20);
  },
  assessRisk: (i) => ({ factors: [`changes ${i.tokens.length} variable(s) designers use in "${i.collectionName}"`, "requires Figma Enterprise (Variables REST API)"] }),
  summarize: (i) => `Push ${i.tokens.length} token(s) to "${i.collectionName}" in ${i.fileKey}`,
  preview: (i) => {
    const modes = [...new Set(i.tokens.map((t) => t.mode))];
    const shown = i.tokens.slice(0, 25);
    return [
      `**Create/update Figma variables** in file \`${i.fileKey}\`, collection **${md(i.collectionName)}** (${i.tokens.length} token(s), modes: ${modes.map(md).join(", ")}).`,
      `Nothing is deleted. Previous values are saved for an exact revert.`,
      ``,
      `| Token | Mode | Type | New value |`,
      `|---|---|---|---|`,
      ...shown.map((t) => `| ${md(t.name)} | ${md(t.mode)} | ${t.type} | \`${md(String(t.value))}\` |`),
      i.tokens.length > shown.length ? `| … ${i.tokens.length - shown.length} more | | | |` : null,
      ``,
      `Reason: ${md(i.reason)}`,
    ]
      .filter((l) => l !== null)
      .join("\n");
  },
  mock: (i) => {
    const updated = Math.min(i.tokens.length, mockInt(i, "upd", 0, i.tokens.length));
    const unchanged = Math.floor((i.tokens.length - updated) / 3);
    return {
      collectionId: `VariableCollectionId:${mockInt(i, "c", 1, 999)}:${mockInt(i, "c2", 1, 99)}`,
      created: i.tokens.length - updated - unchanged,
      updated,
      unchanged,
      previousValues: Object.fromEntries(i.tokens.slice(0, updated).map((t) => [`${t.name}@${t.mode}`, t.type === "color" ? "#000000" : t.type === "float" ? 0 : t.type === "boolean" ? false : ""])),
      simulated: true,
    };
  },
  recordChange: (i, o) => ({
    kind: "content",
    title: `Design tokens pushed to Figma (${i.collectionName})`,
    summary: `${o.created} created, ${o.updated} updated, ${o.unchanged} unchanged in Figma file ${i.fileKey}. Reason: ${i.reason}`,
    refs: { fileKey: i.fileKey, collectionId: o.collectionId, created: o.created, updated: o.updated },
  }),
  rollback: (i, o) =>
    `Re-push the ${Object.keys(o.previousValues).length} previous value(s) recorded in this action's output (previousValues), and delete the ${o.created} newly created variable(s) in collection "${i.collectionName}"; or restore the file from Figma version history.`,
  rateLimitPerHour: 5,
});

export const figmaTools: AnyToolDefinition[] = [readFileTokens, pushDesignTokens];
