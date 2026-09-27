import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { z } from "zod";
import { unsafePath } from "../actions/guards.js";
import type { AnyToolDefinition, IntegrationDefinition, ToolDefinition } from "../actions/types.js";
import { parseGithubRepo } from "../repo/github-snapshot.js";

/**
 * Runs an agent's change set in an isolated Docker container: clone → apply files → install (network on)
 * → checks (network OFF). The host never executes agent-provided commands itself.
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

const Command = z.object({
  id: z.string().min(1).max(60),
  purpose: z.enum(["build", "typecheck", "lint", "test", "format", "other"]),
  command: z.string().min(1).max(300),
  workingDirectory: z.string().min(1).max(200),
});

export const RunChecksInput = z.object({
  repoUrl: z.string().url().nullable().describe("Repository to clone; null = run on the files only"),
  baseBranch: z.string().max(100).nullable(),
  files: z
    .array(z.object({ path: z.string().min(1).max(300), action: z.enum(["create", "modify", "delete"]), content: z.string().nullable() }))
    .max(80),
  installCommand: z.string().max(200).nullable(),
  commands: z.array(Command).min(1).max(12),
});
type RunChecksInput = z.infer<typeof RunChecksInput>;

const CommandResult = z.object({ id: z.string(), command: z.string(), exitCode: z.number().int(), durationMs: z.number().int(), outputTail: z.string(), timedOut: z.boolean() });
const RunChecksOutput = z.object({ passed: z.boolean(), install: CommandResult.nullable(), results: z.array(CommandResult), image: z.string(), simulated: z.boolean() });
type RunChecksOutput = z.infer<typeof RunChecksOutput>;

function run(bin: string, args: string[], timeoutMs: number): Promise<{ code: number; out: string; timedOut: boolean; ms: number }> {
  const started = Date.now();
  return new Promise((resolve) => {
    execFile(bin, args, { timeout: timeoutMs, maxBuffer: 20 * 1024 * 1024, windowsHide: true }, (err, stdout, stderr) => {
      const out = `${stdout ?? ""}${stderr ?? ""}`;
      const timedOut = !!err && (err as NodeJS.ErrnoException & { killed?: boolean }).killed === true;
      const code = err ? (typeof (err as { code?: unknown }).code === "number" ? ((err as { code: number }).code) : 1) : 0;
      resolve({ code, out: out.slice(-MAX_OUTPUT), timedOut, ms: Date.now() - started });
    });
  });
}

export async function dockerAvailable(): Promise<boolean> {
  const r = await run("docker", ["version", "--format", "{{.Server.Version}}"], 15_000);
  return r.code === 0;
}

function detectInstall(files: Set<string>): string {
  if (files.has("pnpm-lock.yaml")) return "pnpm install --frozen-lockfile";
  if (files.has("yarn.lock")) return "yarn install --frozen-lockfile";
  if (files.has("package-lock.json")) return "npm ci";
  return "npm install";
}

export function createSandboxTools(): AnyToolDefinition[] {
  const runChecks: ToolDefinition<RunChecksInput, RunChecksOutput> = {
    id: "sandbox.run_checks",
    integration: "sandbox",
    title: "Run checks in the Docker sandbox",
    description: "Applies a change set to a fresh clone inside an isolated container and runs its build/lint/test commands.",
    category: "compute",
    risk: "sandbox",
    maxAutonomy: "auto",
    allowedRoles: ["dev", "cto"],
    input: RunChecksInput,
    output: RunChecksOutput,
    guards: (i) => [
      ...i.files.map((f) => (unsafePath(f.path) ? `${f.path}: ${unsafePath(f.path)}` : null)).filter((v): v is string => !!v),
      ...i.commands.map((c) => commandViolation(c.command)).filter((v): v is string => !!v),
      ...i.commands.map((c) => (unsafePath(c.workingDirectory === "." ? "x" : c.workingDirectory) ? `${c.workingDirectory}: unsafe working directory` : null)).filter((v): v is string => !!v),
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
      const image = String(ctx.settings.image ?? "node:22-bookworm-slim");
      const memory = String(ctx.settings.memory ?? "2g");
      const cpus = String(ctx.settings.cpus ?? "2");
      const stepTimeout = Number(ctx.settings.stepTimeoutMs ?? 10 * 60_000);
      if (ctx.settings.enabled === false) throw new Error("The sandbox is disabled (SANDBOX_ENABLED=false)");
      if (!(await dockerAvailable())) throw new Error("Docker is not available on this host (start Docker Desktop)");

      const workspace = await mkdtemp(join(tmpdir(), "vsos-sbx-"));
      try {
        // 1. Clone on the host with git (no agent input reaches a shell), then strip the token from the remote.
        if (i.repoUrl) {
          const repo = parseGithubRepo(i.repoUrl)!;
          const token = (await ctx.credentialsFor("github")).token;
          const auth = token ? `x-access-token:${token}@` : "";
          const args = ["clone", "--depth", "1", ...(i.baseBranch ? ["--branch", i.baseBranch] : []), `https://${auth}github.com/${repo.owner}/${repo.repo}.git`, workspace];
          const clone = await run("git", args, 5 * 60_000);
          if (clone.code !== 0) throw new Error(`git clone failed: ${clone.out.replace(/x-access-token:[^@]+@/g, "***@").slice(-500)}`);
          await run("git", ["-C", workspace, "remote", "set-url", "origin", `https://github.com/${repo.owner}/${repo.repo}.git`], 30_000);
        }
        // 2. Apply the change set (paths already guarded against traversal).
        for (const f of i.files) {
          const target = join(workspace, ...f.path.split("/"));
          if (f.action === "delete") await rm(target, { force: true });
          else {
            await mkdir(dirname(target), { recursive: true });
            await writeFile(target, f.content ?? "", "utf8");
          }
        }
        const name = `vsos-sbx-${randomBytes(4).toString("hex")}`;
        const docker = (network: "bridge" | "none", wd: string, command: string) => [
          "run", "--rm", "--name", `${name}-${randomBytes(2).toString("hex")}`,
          "--network", network, "--memory", memory, "--cpus", cpus, "--pids-limit", "512",
          "--cap-drop", "ALL", "--security-opt", "no-new-privileges", "--user", "1000:1000",
          "-e", "CI=true", "-e", "HOME=/tmp", "-e", "npm_config_cache=/tmp/.npm",
          "-v", `${workspace}:/workspace`, "-w", `/workspace/${wd === "." ? "" : wd}`,
          image, "sh", "-c", command,
        ];
        const toResult = (id: string, command: string, r: Awaited<ReturnType<typeof run>>) => ({ id, command, exitCode: r.timedOut ? 124 : r.code, durationMs: r.ms, outputTail: r.out, timedOut: r.timedOut });

        // 3. Install with network, then run every check with the network disabled.
        const { readdir } = await import("node:fs/promises");
        const installCommand = i.installCommand ?? detectInstall(new Set(await readdir(workspace)));
        const needsCorepack = /^(pnpm|yarn)/.test(installCommand);
        const install = toResult("install", installCommand, await run("docker", docker("bridge", ".", `${needsCorepack ? "corepack enable --install-directory /tmp/bin && PATH=/tmp/bin:$PATH " : ""}${installCommand}`), stepTimeout));
        const results = [];
        if (install.exitCode === 0) {
          for (const c of i.commands) {
            const prefix = /^(pnpm|yarn)/.test(c.command) ? "corepack enable --install-directory /tmp/bin && PATH=/tmp/bin:$PATH " : "";
            results.push(toResult(c.id, c.command, await run("docker", docker("none", c.workingDirectory, `${prefix}${c.command}`), stepTimeout)));
          }
        }
        return { passed: install.exitCode === 0 && results.every((r) => r.exitCode === 0), install, results, image, simulated: false };
      } finally {
        await rm(workspace, { recursive: true, force: true }).catch(() => undefined);
      }
    },
  };
  return [runChecks as AnyToolDefinition];
}

export const sandboxIntegration: IntegrationDefinition = {
  id: "sandbox",
  name: "Docker sandbox",
  description: "Isolated containers where agent code is built and tested. Nothing runs on the host.",
  livePhase: 5,
  credentials: [],
  defaultSettings: { image: "node:22-bookworm-slim", memory: "2g", cpus: "2", stepTimeoutMs: 600_000 },
  docsUrl: "https://docs.docker.com/engine/security/",
  healthCheck: async () => ((await dockerAvailable()) ? { ok: true, detail: "Docker engine reachable" } : { ok: false, detail: "Docker is not running" }),
};
