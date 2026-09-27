import { createHash } from "node:crypto";

/** Reusable deterministic guards. They block actions outright; no approval can override a violation. */

const SECRET_PATTERNS: Array<[string, RegExp]> = [
  ["Anthropic key", /sk-ant-[A-Za-z0-9_-]{20,}/],
  ["OpenAI key", /sk-(proj-)?[A-Za-z0-9]{20,}/],
  ["AWS access key", /AKIA[0-9A-Z]{16}/],
  ["private key", /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ["GitHub token", /\b(ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,}/],
  ["Slack token", /xox[baprs]-[A-Za-z0-9-]{10,}/],
  ["Stripe secret key", /\b(sk|rk)_(live|test)_[A-Za-z0-9]{16,}/],
  ["credential in URL", /[a-z][a-z0-9+.-]*:\/\/[^\s:/@]+:[^\s@/]{6,}@/i],
];

/** Returns human-readable findings for secrets embedded in text. */
export function findSecrets(text: string, where: string): string[] {
  return SECRET_PATTERNS.filter(([, re]) => re.test(text)).map(([name]) => `${where} contains what looks like a ${name}`);
}

/** Repo-relative POSIX path, no traversal, no absolute paths, no .git internals. */
export function unsafePath(path: string): string | null {
  if (!path || path.length > 300) return "empty or overly long path";
  if (path.startsWith("/") || /^[a-zA-Z]:/.test(path) || path.includes("\\")) return "absolute or non-POSIX path";
  if (path.split("/").some((seg) => seg === ".." || seg === "")) return "path traversal or empty segment";
  if (/^\.git(\/|$)/.test(path)) return "writes into .git";
  return null;
}

/** Paths whose changes deserve a human by default (CI, auth, billing, infra, migrations, secrets config). */
const SENSITIVE: Array<[string, RegExp]> = [
  ["CI/CD workflow", /^\.github\/workflows\//],
  ["authentication code", /(^|\/)(auth|session|login|oauth|jwt|middleware|proxy)[^/]*\.(t|j)sx?$/i],
  ["billing code", /(^|\/)(billing|payment|stripe|checkout|invoice)/i],
  ["database migration", /(^|\/)(migrations?|prisma\/schema\.prisma)/i],
  ["infrastructure config", /(^|\/)(Dockerfile|docker-compose\.ya?ml|vercel\.json|terraform|\.env)/i],
  ["dependency manifest", /(^|\/)(package\.json|pnpm-lock\.yaml|package-lock\.json|yarn\.lock)$/],
];

export function sensitiveReasons(paths: string[]): string[] {
  const reasons = new Set<string>();
  for (const p of paths) for (const [label, re] of SENSITIVE) if (re.test(p)) reasons.add(`touches ${label} (${p})`);
  return [...reasons];
}

/** Stable JSON (sorted keys) so equal inputs hash equally. */
export function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value as object)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stableJson((value as Record<string, unknown>)[k])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value ?? null);
}

export const hashInput = (value: unknown) => createHash("sha256").update(stableJson(value)).digest("hex");

/** Deep-copies the input, replacing listed keys (at any depth) and any detected secret strings. */
export function redact(value: unknown, keys: string[] = []): unknown {
  const keySet = new Set(keys.map((k) => k.toLowerCase()));
  const walk = (v: unknown): unknown => {
    if (typeof v === "string") return findSecrets(v, "").length ? "[redacted secret]" : v.length > 20_000 ? `${v.slice(0, 20_000)}… [truncated]` : v;
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === "object") {
      return Object.fromEntries(
        Object.entries(v as Record<string, unknown>).map(([k, val]) => [k, keySet.has(k.toLowerCase()) || /token|secret|password|api_?key/i.test(k) ? "[redacted]" : walk(val)]),
      );
    }
    return v;
  };
  return walk(value);
}

/** Scrubs secrets and personal data (emails, IPs, bearer tokens) from logs/stack traces before storage or LLM use. */
export function scrubEvidence(text: string): string {
  let out = text;
  for (const [, re] of SECRET_PATTERNS) out = out.replace(new RegExp(re.source, "g"), "[secret]");
  return out
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[email]")
    .replace(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g, "[ip]")
    .replace(/Bearer\s+[A-Za-z0-9._~+/-]+=*/g, "Bearer [token]")
    .slice(0, 20_000);
}
