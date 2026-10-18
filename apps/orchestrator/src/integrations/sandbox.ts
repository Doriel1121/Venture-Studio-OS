import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { z } from "zod";
import { unsafePath } from "../actions/guards.js";
import type { AnyToolDefinition, ExecuteContext, IntegrationDefinition, ToolDefinition } from "../actions/types.js";
import { parseGithubRepo } from "../repo/github-snapshot.js";

/**
 * Runs an agent's change set in an isolated Docker container: clone → apply files → install (network on)
 * → checks / E2E tests (network OFF). The host never executes agent-provided commands itself.
 */

/** Allowed command shapes; no shell metacharacters, so a command cannot chain or redirect. */
const ALLOWED = /^(npm|pnpm|yarn|npx|node|bun|git)(\s+[\w@./:=,+-]+)*$/;
const FORBIDDEN_WORDS = /\b(curl|wget|ssh|scp|nc|sudo|chmod|chown|rm\s+-rf|docker|publish|login|adduser|token)\b/i;
const MAX_OUTPUT = 8_000;

export function commandViolation(command: string): string | null {
  const c = command.trim();
  if (!c) return "empty command";
  if (/[;&|`$<>(){}\\\n]/.test(c)) return `"${c}" contains shell metacharacters`;
  if (!ALLOWED.test(c)) return `"${c}" is not an allowed command (npm/pnpm/yarn/npx/node/bun/git only)`;
  if (FORBIDDEN_WORDS.test(c)) return `"${c}" uses a forbidden operation`;
  if (/^git\s+(push|remote|config|credential)/.test(c)) return `"${c}": git network/config commands are not allowed`;
  if (/^(npm|pnpm|yarn)\s+(publish|login|adduser|token)/.test(c)) return `"${c}": publishing is not allowed`;
  return null;
}

const FileChange = z.object({ path: z.string().min(1).max(300), action: z.enum(["create", "modify", "delete"]), content: z.string().nullable() });
type FileChange = z.infer<typeof FileChange>;

export function run(bin: string, args: string[], timeoutMs: number): Promise<{ code: number; out: string; timedOut: boolean; ms: number }> {
  const started = Date.now();
  return new Promise((resolve) => {
    execFile(bin, args, { timeout: timeoutMs, maxBuffer: 20 * 1024 * 1024, windowsHide: true }, (err, stdout, stderr) => {
      const out = `${stdout ?? ""}${stderr ?? ""}`;
      const timedOut = !!err && (err as NodeJS.ErrnoException & { killed?: boolean }).killed === true;
      const code = err ? (typeof (err as { code?: unknown }).code === "number" ? (err as { code: number }).code : 1) : 0;
      resolve({ code, out: out.slice(-MAX_OUTPUT), timedOut, ms: Date.now() - started });
    });
  });
}

/** Pulls the image up front (first E2E pull is ~2 GB) so it never eats into a step's timeout. */
export async function ensureImage(image: string): Promise<void> {
  if ((await run("docker", ["image", "inspect", image], 30_000)).code === 0) return;
  const pull = await run("docker", ["pull", image], 45 * 60_000);
  if (pull.code !== 0) throw new Error(`Could not pull sandbox image ${image}: ${pull.out.slice(-300)}`);
}

export async function dockerAvailable(): Promise<boolean> {
  // A missing daemon can sit on the pipe for a long time. The preview page waits on this, so give up quickly.
  return (await run("docker", ["version", "--format", "{{.Server.Version}}"], 3_000)).code === 0;
}

export function detectInstall(files: Set<string>): string {
  if (files.has("pnpm-lock.yaml")) return "pnpm install --frozen-lockfile";
  if (files.has("yarn.lock")) return "yarn install --frozen-lockfile";
  if (files.has("package-lock.json")) return "npm ci";
  return "npm install";
}

export const corepack = (command: string) => (/^(pnpm|yarn)/.test(command) ? `corepack enable --install-directory /tmp/bin && PATH=/tmp/bin:$PATH ${command}` : command);

/** Clone on the host (token stripped afterwards), apply the change set. Paths are pre-guarded against traversal. */
async function prepareWorkspace(i: { repoUrl: string | null; baseBranch: string | null; files: FileChange[] }, ctx: ExecuteContext): Promise<string> {
  const workspace = await mkdtemp(join(tmpdir(), "vsos-sbx-"));
  if (i.repoUrl) {
    const repo = parseGithubRepo(i.repoUrl)!;
    const token = (await ctx.credentialsFor("github")).token;
    const auth = token ? `x-access-token:${token}@` : "";
    const clone = await run("git", ["clone", "--depth", "1", ...(i.baseBranch ? ["--branch", i.baseBranch] : []), `https://${auth}github.com/${repo.owner}/${repo.repo}.git`, workspace], 5 * 60_000);
    // An empty repository has no branch to clone: the change set alone is the project.
    const empty = clone.code !== 0 && /empty repository|Remote branch .* not found|couldn't find remote ref/i.test(clone.out);
    if (clone.code !== 0 && !empty) throw new Error(`git clone failed: ${clone.out.replace(/x-access-token:[^@]+@/g, "***@").slice(-500)}`);
    if (empty) await run("git", ["init", "-q", workspace], 30_000);
    await run("git", ["-C", workspace, "remote", empty ? "add" : "set-url", "origin", `https://github.com/${repo.owner}/${repo.repo}.git`], 30_000);
  }
  for (const f of i.files) {
    const target = join(workspace, ...f.path.split("/"));
    if (f.action === "delete") await rm(target, { force: true });
    else {
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, f.content ?? "", "utf8");
    }
  }
  return workspace;
}

/** Hardened `docker run`: no capabilities, no privilege escalation, non-root, resource limits, chosen network. */
function dockerArgs(o: { workspace: string; image: string; network: "bridge" | "none"; wd: string; command: string; memory: string; cpus: string; env?: Record<string, string> }) {
  return [
    "run", "--rm", "--name", `vsos-sbx-${randomBytes(4).toString("hex")}`,
    "--network", o.network, "--memory", o.memory, "--cpus", o.cpus, "--pids-limit", "1024", "--shm-size", "1g",
    "--cap-drop", "ALL", "--security-opt", "no-new-privileges", "--user", "1000:1000",
    "-e", "CI=true", "-e", "HOME=/tmp", "-e", "npm_config_cache=/tmp/.npm",
    ...Object.entries(o.env ?? {}).flatMap(([k, v]) => ["-e", `${k}=${v}`]),
    "-v", `${o.workspace}:/workspace`, "-w", `/workspace/${o.wd === "." ? "" : o.wd}`,
    o.image, "sh", "-c", o.command,
  ];
}

const pathGuards = (files: FileChange[]) => files.map((f) => (unsafePath(f.path) ? `${f.path}: ${unsafePath(f.path)}` : null)).filter((v): v is string => !!v);
const wdGuard = (wd: string) => (wd !== "." && unsafePath(wd) ? `${wd}: unsafe working directory` : null);

// ─── sandbox.run_checks ──────────────────────────────────────────────────────

const Command = z.object({
  id: z.string().min(1).max(60),
  purpose: z.enum(["build", "typecheck", "lint", "test", "format", "other"]),
  command: z.string().min(1).max(300),
  workingDirectory: z.string().min(1).max(200),
});

export const RunChecksInput = z.object({
  repoUrl: z.string().url().nullable().describe("Repository to clone; null = run on the files only"),
  baseBranch: z.string().max(100).nullable(),
  files: z.array(FileChange).max(80),
  installCommand: z.string().max(200).nullable(),
  commands: z.array(Command).min(1).max(12),
});
type RunChecksInput = z.infer<typeof RunChecksInput>;

const CommandResult = z.object({ id: z.string(), command: z.string(), exitCode: z.number().int(), durationMs: z.number().int(), outputTail: z.string(), timedOut: z.boolean() });
const RunChecksOutput = z.object({ passed: z.boolean(), install: CommandResult.nullable(), results: z.array(CommandResult), image: z.string(), simulated: z.boolean() });
type RunChecksOutput = z.infer<typeof RunChecksOutput>;

// ─── sandbox.run_e2e (Playwright) ────────────────────────────────────────────

const E2E_PATH = /^(e2e|tests?|playwright)\/[\w./-]+\.(spec|e2e|test)\.(ts|js|mjs)$/;

export const RunE2eInput = z.object({
  repoUrl: z.string().url().nullable(),
  baseBranch: z.string().max(100).nullable(),
  files: z.array(FileChange).max(80).describe("The change set under test"),
  workingDirectory: z.string().min(1).max(200),
  installCommand: z.string().max(200).nullable(),
  /** Started by Playwright's webServer inside the container (no network). */
  startCommand: z.string().min(1).max(200),
  appUrl: z.string().regex(/^http:\/\/(localhost|127\.0\.0\.1):\d{2,5}(\/[\w./-]*)?$/, "appUrl must be a localhost URL inside the sandbox"),
  tests: z
    .array(z.object({ id: z.string().min(1).max(60), path: z.string().regex(E2E_PATH, "E2E test files live under e2e/ or tests/ and end in .spec.ts"), content: z.string().min(20).max(60_000) }))
    .min(1)
    .max(20),
  record: z.boolean().describe("Record a video of every test (used as release evidence and by the CMO later)"),
  readyTimeoutMs: z.number().int().min(5_000).max(180_000),
});
type RunE2eInput = z.infer<typeof RunE2eInput>;

const E2eResult = z.object({
  title: z.string(),
  file: z.string(),
  status: z.enum(["passed", "failed", "timedOut", "skipped", "interrupted"]),
  durationMs: z.number().int(),
  error: z.string().nullable(),
  videoAssetId: z.string().nullable(),
  screenshotAssetId: z.string().nullable(),
});
const RunE2eOutput = z.object({
  passed: z.boolean(),
  total: z.number().int(),
  failed: z.number().int(),
  installOk: z.boolean(),
  results: z.array(E2eResult),
  outputTail: z.string(),
  image: z.string(),
  simulated: z.boolean(),
});
type RunE2eOutput = z.infer<typeof RunE2eOutput>;

interface PwJsonSpec {
  title: string;
  file: string;
  tests: Array<{ results: Array<{ status: string; duration: number; error?: { message?: string }; attachments?: Array<{ name: string; path?: string; contentType: string }> }> }>;
}
interface PwJsonSuite {
  specs?: PwJsonSpec[];
  suites?: PwJsonSuite[];
}
const flattenSpecs = (s: PwJsonSuite): PwJsonSpec[] => [...(s.specs ?? []), ...(s.suites ?? []).flatMap(flattenSpecs)];

function playwrightConfig(i: RunE2eInput): string {
  const testMatch = i.tests.map((t) => `/workspace/${i.workingDirectory === "." ? "" : `${i.workingDirectory}/`}${t.path}`);
  return `// Generated by Venture Studio OS for an isolated E2E run.
export default {
  testDir: "..",
  testMatch: ${JSON.stringify(testMatch)},
  timeout: 60000,
  retries: 0,
  workers: 1,
  outputDir: "./test-results",
  reporter: [["json", { outputFile: "./results.json" }], ["line"]],
  use: {
    baseURL: ${JSON.stringify(i.appUrl)},
    video: ${i.record ? '"on"' : '"off"'},
    screenshot: "only-on-failure",
    trace: "off",
    // The container is the sandbox; Chromium's own sandbox needs capabilities we drop.
    launchOptions: { args: ["--no-sandbox"] },
  },
  projects: [{ name: "chromium", use: { browserName: "chromium", viewport: { width: 1280, height: 800 } } }],
  webServer: { command: ${JSON.stringify(i.startCommand)}, url: ${JSON.stringify(i.appUrl)}, timeout: ${i.readyTimeoutMs}, reuseExistingServer: false },
};
`;
}

export function createSandboxTools(): AnyToolDefinition[] {
  const settingsOf = (ctx: ExecuteContext) => ({
    image: String(ctx.settings.image ?? "node:22-bookworm-slim"),
    e2eImage: String(ctx.settings.e2eImage ?? "mcr.microsoft.com/playwright:v1.55.0-noble"),
    memory: String(ctx.settings.memory ?? "2g"),
    cpus: String(ctx.settings.cpus ?? "2"),
    stepTimeout: Number(ctx.settings.stepTimeoutMs ?? 10 * 60_000),
  });
  const requireSandbox = async (ctx: ExecuteContext) => {
    if (ctx.settings.enabled === false) throw new Error("The sandbox is disabled (SANDBOX_ENABLED=false)");
    if (!(await dockerAvailable())) throw new Error("Docker is not available on this host (start Docker Desktop)");
  };

  const runChecks: ToolDefinition<RunChecksInput, RunChecksOutput> = {
    id: "sandbox.run_checks",
    integration: "sandbox",
    title: "Run checks in the Docker sandbox",
    description: "Applies a change set to a fresh clone inside an isolated container and runs its build/lint/test commands.",
    category: "compute",
    risk: "sandbox",
    maxAutonomy: "auto",
    allowedRoles: ["dev", "cto", "devops", "sre"],
    input: RunChecksInput,
    output: RunChecksOutput,
    guards: (i) => [
      ...pathGuards(i.files),
      ...i.commands.map((c) => commandViolation(c.command)).filter((v): v is string => !!v),
      ...i.commands.map((c) => wdGuard(c.workingDirectory)).filter((v): v is string => !!v),
      ...(i.installCommand ? [commandViolation(i.installCommand)].filter((v): v is string => !!v) : []),
      ...(i.repoUrl && !parseGithubRepo(i.repoUrl) ? ["repoUrl must be a GitHub repository"] : []),
    ],
    summarize: (i) => `${i.commands.length} check(s): ${i.commands.map((c) => c.purpose).join(", ")}`,
    preview: (i) =>
      [
        "## Run checks in an isolated container",
        `Repository: ${i.repoUrl ?? "(files only)"} · base \`${i.baseBranch ?? "default"}\` · ${i.files.length} changed file(s)`,
        "",
        "Sandbox: no host access, no capabilities, CPU/memory/process limits, network **only** during dependency install, hard timeout.",
        "",
        `Install: \`${i.installCommand ?? "auto-detected from the lockfile"}\``,
        ...i.commands.map((c) => `- ${c.purpose}: \`${c.command}\` in \`${c.workingDirectory}\``),
      ].join("\n"),
    rateLimitPerHour: 20,
    timeoutMs: 25 * 60_000,
    mock: (i) => ({
      passed: true,
      install: null,
      results: i.commands.map((c) => ({ id: c.id, command: c.command, exitCode: 0, durationMs: 1200, outputTail: `[simulated] ${c.command} passed`, timedOut: false })),
      image: "simulated",
      simulated: true,
    }),
    execute: async (i, ctx) => {
      await requireSandbox(ctx);
      const s = settingsOf(ctx);
      await ensureImage(s.image);
      const workspace = await prepareWorkspace(i, ctx);
      try {
        const base = { workspace, image: s.image, memory: s.memory, cpus: s.cpus };
        const toResult = (id: string, command: string, r: Awaited<ReturnType<typeof run>>) => ({ id, command, exitCode: r.timedOut ? 124 : r.code, durationMs: r.ms, outputTail: r.out, timedOut: r.timedOut });
        const installCommand = i.installCommand ?? detectInstall(new Set(await readdir(workspace)));
        const install = toResult("install", installCommand, await run("docker", dockerArgs({ ...base, network: "bridge", wd: ".", command: corepack(installCommand) }), s.stepTimeout));
        const results = [];
        if (install.exitCode === 0) {
          for (const c of i.commands) {
            results.push(toResult(c.id, c.command, await run("docker", dockerArgs({ ...base, network: "none", wd: c.workingDirectory, command: corepack(c.command) }), s.stepTimeout)));
          }
        }
        return { passed: install.exitCode === 0 && results.every((r) => r.exitCode === 0), install, results, image: s.image, simulated: false };
      } finally {
        await rm(workspace, { recursive: true, force: true }).catch(() => undefined);
      }
    },
  };

  const runE2e: ToolDefinition<RunE2eInput, RunE2eOutput> = {
    id: "sandbox.run_e2e",
    integration: "sandbox",
    title: "Run end-to-end tests (Playwright) in the sandbox",
    description: "Starts the app inside an isolated container with no network, runs Playwright browser tests against it, and records videos.",
    category: "compute",
    risk: "sandbox",
    maxAutonomy: "auto",
    allowedRoles: ["dev", "devops"],
    input: RunE2eInput,
    output: RunE2eOutput,
    guards: (i) => [
      ...pathGuards(i.files),
      ...pathGuards(i.tests.map((t) => ({ path: t.path, action: "create" as const, content: t.content }))),
      ...[commandViolation(i.startCommand), i.installCommand ? commandViolation(i.installCommand) : null, wdGuard(i.workingDirectory)].filter((v): v is string => !!v),
      ...(new Set(i.tests.map((t) => t.path)).size !== i.tests.length ? ["duplicate test paths"] : []),
      ...(i.repoUrl && !parseGithubRepo(i.repoUrl) ? ["repoUrl must be a GitHub repository"] : []),
    ],
    summarize: (i) => `${i.tests.length} E2E spec(s) against ${i.appUrl}${i.record ? " (recorded)" : ""}`,
    preview: (i) =>
      [
        "## Run Playwright end-to-end tests in an isolated container",
        `Repository: ${i.repoUrl ?? "(files only)"} · base \`${i.baseBranch ?? "default"}\` · ${i.files.length} changed file(s)`,
        `App: \`${i.startCommand}\` in \`${i.workingDirectory}\` → ${i.appUrl} (inside the container, **no network**)`,
        `Recording: ${i.record ? "video of every test" : "off"}`,
        "",
        ...i.tests.map((t) => `- \`${t.path}\``),
      ].join("\n"),
    rateLimitPerHour: 10,
    timeoutMs: 75 * 60_000, // includes a possible first-time image pull
    mock: (i) => ({
      passed: true,
      total: i.tests.length,
      failed: 0,
      installOk: true,
      results: i.tests.map((t) => ({ title: `${t.id} (simulated)`, file: t.path, status: "passed" as const, durationMs: 2400, error: null, videoAssetId: null, screenshotAssetId: null })),
      outputTail: "[simulated] all end-to-end tests passed",
      image: "simulated",
      simulated: true,
    }),
    execute: async (i, ctx) => {
      await requireSandbox(ctx);
      const s = settingsOf(ctx);
      await ensureImage(s.e2eImage);
      const testFiles = i.tests.map((t) => ({ path: `${i.workingDirectory === "." ? "" : `${i.workingDirectory}/`}${t.path}`, action: "create" as const, content: t.content }));
      const workspace = await prepareWorkspace({ ...i, files: [...i.files, ...testFiles] }, ctx);
      try {
        const vsosDir = join(workspace, ...(i.workingDirectory === "." ? [] : i.workingDirectory.split("/")), ".vsos");
        await mkdir(vsosDir, { recursive: true });
        await writeFile(join(vsosDir, "playwright.config.mjs"), playwrightConfig(i), "utf8");
        const env = { PLAYWRIGHT_BROWSERS_PATH: "/workspace/.vsos-browsers" };
        const base = { workspace, image: s.e2eImage, memory: s.memory, cpus: s.cpus, env, wd: i.workingDirectory };
        // Install (network on): project deps, Playwright test runner if the project lacks it, and the matching Chromium.
        const installCmd = i.installCommand ?? detectInstall(new Set(await readdir(join(workspace, ...(i.workingDirectory === "." ? [] : i.workingDirectory.split("/"))))));
        const install = await run(
          "docker",
          dockerArgs({ ...base, network: "bridge", command: `${corepack(installCmd)} && (npm ls @playwright/test >/dev/null 2>&1 || npm install --no-save @playwright/test) && npx playwright install chromium` }),
          s.stepTimeout,
        );
        let tail = install.out;
        if (install.code === 0) {
          // Tests (network OFF): Playwright starts the app itself via webServer and drives it with Chromium.
          const test = await run("docker", dockerArgs({ ...base, network: "none", command: "npx playwright test --config .vsos/playwright.config.mjs" }), s.stepTimeout);
          tail = test.out;
        }
        const resultsPath = join(vsosDir, "results.json");
        const report = await readFile(resultsPath, "utf8").then((txt) => JSON.parse(txt) as { suites?: PwJsonSuite[] }).catch(() => null);
        const specs = (report?.suites ?? []).flatMap(flattenSpecs);
        const hostPath = (p: string) => join(workspace, ...relative("/workspace", p.replace(/\\/g, "/")).split("/"));
        const results = [];
        for (const spec of specs) {
          const r = spec.tests[0]?.results.at(-1);
          if (!r) continue;
          let videoAssetId: string | null = null;
          let screenshotAssetId: string | null = null;
          for (const a of r.attachments ?? []) {
            if (!a.path) continue;
            const file = hostPath(a.path);
            const ok = await stat(file).then((st) => st.isFile() && st.size < 200 * 1024 * 1024, () => false);
            if (!ok) continue;
            if (a.contentType.startsWith("video/") && !videoAssetId) {
              videoAssetId = (await ctx.storeAsset({ filePath: file, kind: "video", name: `${spec.title}.webm`, metadata: { test: spec.title, file: spec.file, status: r.status } })).assetId;
            } else if (a.contentType === "image/png" && !screenshotAssetId) {
              screenshotAssetId = (await ctx.storeAsset({ filePath: file, kind: "image", name: `${spec.title}.png`, metadata: { test: spec.title, file: spec.file } })).assetId;
            }
          }
          results.push({
            title: spec.title,
            file: spec.file,
            status: (["passed", "failed", "timedOut", "skipped", "interrupted"].includes(r.status) ? r.status : "failed") as E2eStatus,
            durationMs: Math.round(r.duration),
            error: r.error?.message?.slice(0, 2_000) ?? null,
            videoAssetId,
            screenshotAssetId,
          });
        }
        const failed = results.filter((r) => r.status !== "passed" && r.status !== "skipped").length;
        return {
          passed: install.code === 0 && results.length > 0 && failed === 0,
          total: results.length,
          failed,
          installOk: install.code === 0,
          results,
          outputTail: tail.slice(-MAX_OUTPUT),
          image: s.e2eImage,
          simulated: false,
        };
      } finally {
        await rm(workspace, { recursive: true, force: true }).catch(() => undefined);
      }
    },
  };

  return [runChecks as AnyToolDefinition, runE2e as AnyToolDefinition];
}

type E2eStatus = "passed" | "failed" | "timedOut" | "skipped" | "interrupted";

export const sandboxIntegration: IntegrationDefinition = {
  id: "sandbox",
  name: "Docker sandbox",
  description: "Isolated containers where agent code is built and tested (unit checks and Playwright E2E). Nothing runs on the host.",
  livePhase: 5,
  credentials: [],
  defaultSettings: { image: "node:22-bookworm-slim", e2eImage: "mcr.microsoft.com/playwright:v1.55.0-noble", memory: "2g", cpus: "2", stepTimeoutMs: 600_000 },
  docsUrl: "https://docs.docker.com/engine/security/",
  healthCheck: async () => ((await dockerAvailable()) ? { ok: true, detail: "Docker engine reachable" } : { ok: false, detail: "Docker is not running" }),
};
