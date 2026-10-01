import { z } from "zod";
import { findSecrets, unsafePath } from "../actions/guards.js";
import { commandViolation } from "../integrations/sandbox.js";

/**
 * How a venture's app runs in a local preview. Detected from the repository, reviewed and edited by the CEO,
 * stored in products.settings.preview. Commands go through the same allow-list as the sandbox (no shell
 * operators), and environment values must be test values: anything that looks like a live secret is refused.
 */
export const RESERVED_ENV = ["PORT", "HOST", "HOSTNAME", "DATABASE_URL", "HOME", "NODE_ENV", "CI", "PATH"] as const;

export const PreviewProfileSchema = z.object({
  /** Folder of the app to start (monorepos: e.g. apps/web). */
  workingDirectory: z.string().min(1).max(200).default("."),
  /** Folder with the lockfile / workspace root, where dependencies are installed. */
  installDirectory: z.string().min(1).max(200).default("."),
  /** null = detected from the lockfile. */
  installCommand: z.string().max(200).nullable().default(null),
  /** Run after install, before start (e.g. prisma generate / db push). */
  setupCommands: z.array(z.string().min(1).max(200)).max(5).default([]),
  seedCommand: z.string().max(200).nullable().default(null),
  /** Must listen on 0.0.0.0 inside the container (HOST/HOSTNAME/PORT are set for frameworks that read them). */
  startCommand: z.string().min(1).max(200),
  port: z.number().int().min(1).max(65_535),
  healthPath: z.string().regex(/^\/[\w./?=&-]*$/).max(200).default("/"),
  database: z.enum(["none", "postgres"]).default("none"),
  env: z.record(z.string().regex(/^[A-Z_][A-Z0-9_]{0,63}$/, "ENV_NAME in capitals"), z.string().max(2_000)).default({}),
  image: z.string().regex(/^[a-z0-9./:_-]{3,120}$/).default("node:22-bookworm-slim"),
  ttlMinutes: z.number().int().min(15).max(480).default(120),
  /** What detection found (informational). */
  detected: z.object({ framework: z.string(), notes: z.array(z.string()) }).nullable().default(null),
});
export type PreviewProfile = z.infer<typeof PreviewProfileSchema>;

/** Deterministic checks; any issue blocks saving and starting. */
export function profileIssues(p: PreviewProfile): string[] {
  const issues: string[] = [];
  for (const [label, dir] of [["workingDirectory", p.workingDirectory], ["installDirectory", p.installDirectory]] as const) {
    if (dir !== "." && unsafePath(dir)) issues.push(`${label} "${dir}" is not a safe relative path.`);
  }
  const commands = [p.installCommand, ...p.setupCommands, p.seedCommand, p.startCommand].filter((c): c is string => !!c);
  for (const c of commands) {
    const v = commandViolation(c);
    if (v) issues.push(v);
  }
  for (const [k, v] of Object.entries(p.env)) {
    if ((RESERVED_ENV as readonly string[]).includes(k)) issues.push(`${k} is set by the preview itself; remove it.`);
    const secrets = findSecrets(v, k);
    if (secrets.length) issues.push(`${k} looks like a real secret. Previews only take test values (e.g. Stripe test keys, dummy tokens).`);
    if (/\blive\b|sk_live_|rk_live_|pk_live_/i.test(v)) issues.push(`${k} looks like a live/production value. Use a test value.`);
  }
  if (Object.keys(p.env).length > 50) issues.push("At most 50 environment variables.");
  return issues;
}
