import { z } from "zod";
import type { AnyToolDefinition, IntegrationDefinition } from "../../actions/types.js";
import { defineTool, md, mockId } from "./util.js";

/**
 * Remotion — renders marketing videos from approved templates, locally inside the Docker sandbox
 * (live adapter: phase 9). No credentials and no network egress: the output is a file artifact the CEO
 * reviews; publishing it anywhere is a separate, human-approved step (community/social auto-posting is
 * forbidden and intentionally not implemented).
 */

/** Templates the CMO may render. Anything else is refused — agents cannot invent compositions. */
export const REMOTION_TEMPLATES = ["product-demo", "feature-announcement", "social-teaser", "changelog-recap"] as const;
export const REMOTION_MAX_DURATION_SECONDS = 180;

export const remotionIntegration: IntegrationDefinition = {
  id: "remotion",
  name: "Remotion",
  description: "Local, sandboxed video renders from an allow-list of templates for the CMO. No credentials, no publishing.",
  livePhase: 9,
  docsUrl: "https://www.remotion.dev/docs/renderer",
  credentials: [],
  defaultSettings: {
    allowedTemplates: [...REMOTION_TEMPLATES],
    maxDurationSeconds: REMOTION_MAX_DURATION_SECONDS,
    /** Renders run in the Docker sandbox with networking disabled. */
    network: "none",
  },
  // No healthCheck: nothing remote to verify (requires SANDBOX_ENABLED=true and Docker running).
};

const ASPECTS = { "16:9": [1920, 1080], "9:16": [1080, 1920], "1:1": [1080, 1080] } as const;
const MAX_PROPS_BYTES = 20_000;

const propValue = z.union([z.string().max(2000), z.number(), z.boolean()]);

const renderInput = z.object({
  templateId: z.string().min(1).max(60),
  props: z.record(z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]{0,40}$/), z.union([propValue, z.array(propValue).max(20)])),
  durationSeconds: z.number().int().positive(),
  fps: z.union([z.literal(24), z.literal(30), z.literal(60)]).default(30),
  aspect: z.enum(["16:9", "9:16", "1:1"]).default("16:9"),
  codec: z.enum(["h264", "vp9"]).default("h264"),
  purpose: z.string().min(5).max(200),
});
const renderOutput = z.object({
  renderId: z.string(),
  /** Sandbox-relative artifact path; never a public URL. */
  outputPath: z.string(),
  templateId: z.string(),
  durationSeconds: z.number(),
  width: z.number().int(),
  height: z.number().int(),
  sizeBytes: z.number().int(),
  simulated: z.boolean(),
});

const renderVideo = defineTool({
  id: "remotion.render_video",
  integration: "remotion",
  title: "Render a video",
  description: "Renders an allow-listed Remotion template with the given props to an MP4/WebM file inside the sandbox. Publishes nothing.",
  category: "content",
  risk: "sandbox",
  maxAutonomy: "auto",
  allowedRoles: ["cmo"],
  input: renderInput,
  output: renderOutput,
  guards: (i) => {
    const v: string[] = [];
    if (!(REMOTION_TEMPLATES as readonly string[]).includes(i.templateId)) v.push(`Template "${i.templateId}" is not on the allow-list (${REMOTION_TEMPLATES.join(", ")})`);
    if (i.durationSeconds > REMOTION_MAX_DURATION_SECONDS) v.push(`Duration ${i.durationSeconds}s exceeds the ${REMOTION_MAX_DURATION_SECONDS}s maximum`);
    const json = JSON.stringify(i.props);
    if (json.length > MAX_PROPS_BYTES) v.push(`Props are ${json.length} bytes (max ${MAX_PROPS_BYTES})`);
    if (/\b(?:http|ftp|file):\/\//i.test(json)) v.push("Props may only reference https:// assets (no http/ftp/file URLs)");
    if (/<script|javascript:/i.test(json)) v.push("Props contain script content");
    return v;
  },
  summarize: (i) => `Render ${i.templateId} (${i.durationSeconds}s, ${i.aspect})`,
  preview: (i) => {
    const [w, h] = ASPECTS[i.aspect];
    return [
      `**Render a video locally in the sandbox** — nothing is published or uploaded.`,
      ``,
      `| | |`,
      `|---|---|`,
      `| Template | \`${md(i.templateId)}\` |`,
      `| Length | ${i.durationSeconds}s at ${i.fps} fps (${i.durationSeconds * i.fps} frames) |`,
      `| Format | ${w}×${h} (${i.aspect}), ${i.codec} |`,
      `| Props | ${Object.keys(i.props).map((k) => `\`${md(k)}\``).join(", ") || "none"} |`,
      ``,
      `Purpose: ${md(i.purpose)}`,
    ].join("\n");
  },
  mock: (i) => {
    const [width, height] = ASPECTS[i.aspect];
    const renderId = mockId("rnd_", i, 12);
    return {
      renderId,
      outputPath: `artifacts/renders/${renderId}.${i.codec === "vp9" ? "webm" : "mp4"}`,
      templateId: i.templateId,
      durationSeconds: i.durationSeconds,
      width,
      height,
      sizeBytes: Math.round(i.durationSeconds * (i.fps / 30) * 350_000),
      simulated: true,
    };
  },
  rateLimitPerHour: 10,
  timeoutMs: 15 * 60_000,
});

export const remotionTools: AnyToolDefinition[] = [renderVideo];
