import { appendFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join } from "node:path";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { agentTasks, artifacts, previews, products, type Database } from "@vsos/db";
import type { ConnectionService } from "../actions/connections.js";
import { unsafePath } from "../actions/guards.js";
import type { KillSwitch } from "../actions/kill-switch.js";
import type { ToolRegistry } from "../actions/registry.js";
import { AppError, NotFoundError } from "../errors.js";
import { githubClient } from "../integrations/github.js";
import { corepack, dockerAvailable, ensureImage, run } from "../integrations/sandbox.js";
import type { Logger } from "../logger.js";
import { parseGithubRepo } from "../repo/github-snapshot.js";
import { repoRoot } from "../services/assets.js";
import type { EventBus } from "../services/events.js";
import { detectPreviewCandidates } from "./detect.js";
import {
  HOST_RUNTIME,
  appLogFile,
  createThrowawayDatabase,
  dropThrowawayDatabase,
  hostProcessEnv,
  hostStartCommand,
  isHostPreview,
  pidAlive,
  pidFile,
  previewDbName,
  readHostPid,
  runHostCommand,
  startHostApp,
  stopHostApp,
} from "./host.js";
import { PreviewProfileSchema, profileIssues, type PreviewProfile } from "./profile.js";

export type PreviewRow = typeof previews.$inferSelect;
export type PreviewSource = { kind: "branch"; ref: string } | { kind: "pull_request"; ref: string } | { kind: "change_set"; ref: string };
type FileChange = { path: string; action: "create" | "modify" | "delete"; content: string | null };

const ACTIVE = ["starting", "ready"] as const;
const PORT_RANGE: [number, number] = [41_000, 41_999];
const MAX_TTL_MIN = 480;
const DB_IMAGE = "postgres:16-alpine";
const DB_URL = "postgresql://preview:preview@db:5432/app";
const T = { clone: 5 * 60_000, install: 20 * 60_000, step: 10 * 60_000, health: 6 * 60_000 };

/** A change set (Dev work item or Incident Responder fix) as files, from an artifact or a task output. */
export function changeSetFiles(output: unknown): { files: FileChange[]; baseBranch: string | null } | null {
  const o = (output ?? {}) as {
    files?: Array<{ path: string; action: FileChange["action"]; content?: string | null }>;
    tests?: Array<{ path: string; content: string }>;
    fix?: { files?: Array<{ path: string; action: FileChange["action"]; content?: string | null }> };
    reproduction?: { testPath?: string; content?: string };
    pullRequest?: { baseBranch?: string };
  };
  const files: FileChange[] = [
    ...(o.files ?? []).map((f) => ({ path: f.path, action: f.action, content: f.action === "delete" ? null : (f.content ?? "") })),
    ...(o.tests ?? []).map((t) => ({ path: t.path, action: "create" as const, content: t.content })),
    ...(o.fix?.files ?? []).map((f) => ({ path: f.path, action: f.action, content: f.action === "delete" ? null : (f.content ?? "") })),
    ...(o.reproduction?.testPath && o.reproduction.content ? [{ path: o.reproduction.testPath, action: "create" as const, content: o.reproduction.content }] : []),
  ];
  return files.length ? { files, baseBranch: o.pullRequest?.baseBranch || null } : null;
}

async function canListen(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const s = createServer();
    s.once("error", () => resolve(false));
    s.listen(port, "127.0.0.1", () => s.close(() => resolve(true)));
  });
}

/**
 * Local playground: builds a venture's app from a branch, a pull request or a change set and serves it on
 * 127.0.0.1 so the CEO can try it before anything ships.
 *
 * Guardrails: reachable only from this machine (127.0.0.1), test environment values only, a throwaway database,
 * a time limit, a cap on concurrent previews, the kill switch stops everything, and running agent code the CEO has not
 * approved requires an explicit acknowledgement. Docker is used when it is running (hardened container, no capabilities).
 * Without Docker the same steps run on this machine and the throwaway database is created in local Postgres.
 * The GitHub token is used only to clone and never enters the app process.
 */
export class PreviewService {
  private timer: NodeJS.Timeout | undefined;
  private readonly logDir: string;

  constructor(
    private readonly db: Database,
    private readonly connections: ConnectionService,
    private readonly tools: ToolRegistry,
    private readonly killSwitch: KillSwitch,
    private readonly events: EventBus,
    private readonly log: Logger,
    private readonly options: { assetsDir: string; maxActive: number; maxPerProduct: number; memory: string; cpus: string; fetchImpl?: typeof fetch },
  ) {
    const dir = isAbsolute(options.assetsDir) ? options.assetsDir : join(repoRoot(), options.assetsDir);
    this.logDir = join(dir, "previews");
  }

  private async token(productId: string): Promise<string | undefined> {
    return (await this.connections.resolve(this.tools.integration("github"), productId).catch(() => null))?.creds.token;
  }

  private async product(productId: string) {
    const [p] = await this.db.select({ id: products.id, name: products.name, repoUrl: products.repoUrl, settings: products.settings }).from(products).where(eq(products.id, productId));
    if (!p) throw new NotFoundError("Product", productId);
    return p;
  }

  // ─── Profile ──────────────────────────────────────────────────────────────

  async profile(productId: string): Promise<PreviewProfile | null> {
    const p = await this.product(productId);
    const raw = (p.settings as { preview?: unknown }).preview;
    const parsed = PreviewProfileSchema.safeParse(raw);
    return raw && parsed.success ? parsed.data : null;
  }

  async saveProfile(productId: string, raw: unknown): Promise<PreviewProfile> {
    const p = await this.product(productId);
    const parsed = PreviewProfileSchema.safeParse(raw);
    if (!parsed.success) throw new AppError(`Invalid preview settings: ${parsed.error.issues.slice(0, 3).map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`, "validation_error", 400);
    const issues = profileIssues(parsed.data);
    if (issues.length) throw new AppError(issues.join(" "), "validation_error", 400, { issues });
    await this.db.update(products).set({ settings: { ...p.settings, preview: parsed.data } }).where(eq(products.id, productId));
    await this.events.emit({ productId, type: "preview.profile_saved", message: `Preview settings saved (${parsed.data.detected?.framework ?? "custom"}: ${parsed.data.startCommand})`, data: {} });
    return parsed.data;
  }

  async detect(productId: string) {
    const p = await this.product(productId);
    if (!p.repoUrl) throw new AppError("Connect a repository first: previews are built from its code.", "no_repo", 409);
    const token = await this.token(productId);
    const found = await detectPreviewCandidates(p.repoUrl, token, this.options.fetchImpl);
    if (found.candidates.length) return found;
    // A new product: the app may exist only on an agent's draft-PR branch so far (the default branch has a README).
    const repo = parseGithubRepo(p.repoUrl)!;
    const pulls = await githubClient(token, this.options.fetchImpl)<Array<{ head: { ref: string } }>>("GET", `/repos/${repo.owner}/${repo.repo}/pulls?state=open&per_page=3`).catch(() => []);
    for (const pr of pulls) {
      const onBranch = await detectPreviewCandidates(p.repoUrl, token, this.options.fetchImpl, pr.head.ref).catch(() => null);
      if (onBranch?.candidates.length) return onBranch;
    }
    return found;
  }

  // ─── What can be previewed ──────────────────────────────────────────────────

  async sources(productId: string) {
    const p = await this.product(productId);
    const changeSetRows = await this.db
      .select({ id: artifacts.id, title: artifacts.title, type: artifacts.type, createdAt: artifacts.createdAt, data: artifacts.data })
      .from(artifacts)
      .where(and(eq(artifacts.productId, productId), inArray(artifacts.type, ["code_change", "incident_fix"])))
      .orderBy(desc(artifacts.createdAt))
      .limit(15);
    const pendingTasks = await this.db
      .select({ id: agentTasks.id, title: agentTasks.title, role: agentTasks.agentRole, updatedAt: agentTasks.updatedAt, output: agentTasks.output })
      .from(agentTasks)
      .where(and(eq(agentTasks.productId, productId), eq(agentTasks.status, "awaiting_approval"), inArray(agentTasks.agentRole, ["dev", "sre"])))
      .orderBy(desc(agentTasks.updatedAt))
      .limit(10);
    const changeSets = [
      ...pendingTasks.filter((t) => changeSetFiles(t.output)).map((t) => ({ ref: `task:${t.id}`, title: t.title, approved: false, at: t.updatedAt.toISOString() })),
      ...changeSetRows.filter((a) => changeSetFiles(a.data)).map((a) => ({ ref: `artifact:${a.id}`, title: a.title, approved: true, at: a.createdAt.toISOString() })),
    ];
    let defaultBranch: string | null = null;
    let branches: string[] = [];
    let pulls: Array<{ number: number; title: string; branch: string; draft: boolean }> = [];
    const repo = parseGithubRepo(p.repoUrl);
    if (repo) {
      const gh = githubClient(await this.token(productId), this.options.fetchImpl);
      const base = `/repos/${repo.owner}/${repo.repo}`;
      defaultBranch = await gh<{ default_branch: string }>("GET", base).then((m) => m.default_branch, () => null);
      branches = await gh<Array<{ name: string }>>("GET", `${base}/branches?per_page=30`).then((b) => b.map((x) => x.name), () => []);
      pulls = await gh<Array<{ number: number; title: string; draft: boolean; head: { ref: string } }>>("GET", `${base}/pulls?state=open&per_page=20`).then(
        (list) => list.map((x) => ({ number: x.number, title: x.title, branch: x.head.ref, draft: x.draft })),
        () => [],
      );
    }
    return { defaultBranch, branches, pulls, changeSets };
  }

  async list(productId: string): Promise<PreviewRow[]> {
    return this.db.select().from(previews).where(eq(previews.productId, productId)).orderBy(desc(previews.createdAt)).limit(20);
  }

  async get(id: string): Promise<PreviewRow> {
    const [row] = await this.db.select().from(previews).where(eq(previews.id, id));
    if (!row) throw new NotFoundError("Preview", id);
    return row;
  }

  // ─── Lifecycle ─────────────────────────────────────────────────────────────

  async start(productId: string, source: PreviewSource, opts: { acknowledgeUnapproved?: boolean } = {}): Promise<PreviewRow> {
    const p = await this.product(productId);
    if (!p.repoUrl || !parseGithubRepo(p.repoUrl)) throw new AppError("Connect a GitHub repository first: previews are built from its code.", "no_repo", 409);
    const profile = await this.profile(productId);
    if (!profile) throw new AppError("Set up how the app runs first (Preview → Detect).", "no_profile", 409);
    const issues = profileIssues(profile);
    if (issues.length) throw new AppError(issues.join(" "), "validation_error", 400, { issues });
    const ks = await this.killSwitch.state();
    if (ks.engaged) throw new AppError(`The kill switch is engaged${ks.reason ? `: ${ks.reason}` : ""}. Previews are stopped until it is released.`, "kill_switch", 409);
    const docker = await dockerAvailable();

    const active = await this.db.select({ id: previews.id, productId: previews.productId, hostPort: previews.hostPort }).from(previews).where(inArray(previews.status, [...ACTIVE]));
    if (active.length >= this.options.maxActive) throw new AppError(`${active.length} previews are already running (limit ${this.options.maxActive}). Stop one first.`, "preview_limit", 409);
    if (active.filter((a) => a.productId === productId).length >= this.options.maxPerProduct) throw new AppError(`This venture already has ${this.options.maxPerProduct} previews running. Stop one first.`, "preview_limit", 409);

    // Resolve what to build.
    let label: string;
    let unapproved = false;
    if (source.kind === "branch") {
      if (!/^[\w./-]{1,200}$/.test(source.ref) || source.ref.includes("..")) throw new AppError("Invalid branch name.", "validation_error", 400);
      label = `branch ${source.ref}`;
    } else if (source.kind === "pull_request") {
      if (!/^\d{1,7}$/.test(source.ref)) throw new AppError("Invalid pull request number.", "validation_error", 400);
      label = `PR #${source.ref}`;
    } else {
      const cs = await this.changeSet(productId, source.ref);
      unapproved = !cs.approved;
      if (unapproved && !opts.acknowledgeUnapproved) throw new AppError("This change set has not been approved yet. Confirm that you want to run agent code you have not reviewed.", "unapproved_ack_required", 409);
      label = `change set: ${cs.title}`;
      const unsafe = cs.files.map((f) => unsafePath(f.path)).filter(Boolean);
      if (unsafe.length) throw new AppError(`The change set has unsafe paths: ${unsafe.join(", ")}`, "validation_error", 400);
    }

    const taken = new Set(active.map((a) => a.hostPort).filter((x): x is number => !!x));
    let hostPort: number | null = null;
    for (let port = PORT_RANGE[0]; port <= PORT_RANGE[1]; port++) {
      if (!taken.has(port) && (await canListen(port))) {
        hostPort = port;
        break;
      }
    }
    if (!hostPort) throw new AppError("No free local port for a preview.", "no_port", 409);

    const id = crypto.randomUUID();
    const short = id.slice(0, 8);
    await mkdir(this.logDir, { recursive: true });
    const logPath = join(this.logDir, `${id}.log`);
    await writeFile(logPath, `Preview ${short} · ${p.name} · ${label}\n`, "utf8");
    const [row] = await this.db
      .insert(previews)
      .values({
        id,
        productId,
        sourceKind: source.kind,
        sourceRef: source.ref,
        sourceLabel: label.slice(0, 300),
        status: "starting",
        phase: "clone",
        hostPort,
        containerName: `vsos-pv-${short}`,
        networkName: docker ? `vsos-pv-${short}` : HOST_RUNTIME,
        dbContainer: profile.database === "postgres" ? (docker ? `vsos-pv-${short}-db` : previewDbName(id)) : null,
        logPath,
        profile: profile as unknown as Record<string, unknown>,
        unapproved,
        expiresAt: new Date(Date.now() + profile.ttlMinutes * 60_000),
      })
      .returning();
    await this.events.emit({ productId, type: "preview.starting", message: `Preview starting: ${label}${unapproved ? " (unapproved agent code, acknowledged by the CEO)" : ""}`, data: { previewId: id } });
    void this.build(row!, p.repoUrl, profile, source).catch(async (err: unknown) => {
      await this.fail(id, err instanceof Error ? err.message : String(err));
    });
    return row!;
  }

  private async changeSet(productId: string, ref: string): Promise<{ title: string; approved: boolean; files: FileChange[]; baseBranch: string | null }> {
    const [kind, id] = ref.split(":");
    if (!id || !/^[0-9a-f-]{36}$/.test(id)) throw new AppError("Invalid change set reference.", "validation_error", 400);
    if (kind === "artifact") {
      const [a] = await this.db.select().from(artifacts).where(and(eq(artifacts.id, id), eq(artifacts.productId, productId)));
      const cs = a ? changeSetFiles(a.data) : null;
      if (!a || !cs) throw new NotFoundError("Change set", id);
      return { title: a.title, approved: true, ...cs };
    }
    if (kind === "task") {
      const [task] = await this.db.select().from(agentTasks).where(and(eq(agentTasks.id, id), eq(agentTasks.productId, productId)));
      const cs = task ? changeSetFiles(task.output) : null;
      if (!task || !cs) throw new NotFoundError("Change set", id);
      return { title: task.title, approved: task.status === "completed", ...cs };
    }
    throw new AppError("Invalid change set reference.", "validation_error", 400);
  }

  private scrub(text: string, token: string | undefined): string {
    let out = text.replace(/x-access-token:[^@\s]+@/g, "***@");
    if (token) out = out.split(token).join("***");
    return out;
  }

  private async phase(id: string, phase: string, logPath: string, note?: string) {
    await this.db.update(previews).set({ phase }).where(eq(previews.id, id));
    await appendFile(logPath, `\n── ${phase}${note ? `: ${note}` : ""} ──\n`, "utf8").catch(() => undefined);
  }

  private async step(row: PreviewRow, label: string, args: string[], timeoutMs: number, token?: string): Promise<void> {
    const r = await run("docker", args, timeoutMs);
    await appendFile(row.logPath, this.scrub(r.out, token), "utf8").catch(() => undefined);
    if (r.timedOut) throw new Error(`${label} timed out after ${Math.round(timeoutMs / 60_000)} min`);
    if (r.code !== 0) throw new Error(`${label} failed (exit ${r.code}). See the build log.`);
  }

  private hardened(row: PreviewRow, dir: string, workspace: string, env: Record<string, string>): string[] {
    return [
      "--network", row.networkName, "--label", `vsos.preview=${row.id}`,
      "--memory", this.options.memory, "--cpus", this.options.cpus, "--pids-limit", "1024",
      "--cap-drop", "ALL", "--security-opt", "no-new-privileges", "--user", "1000:1000",
      "-e", "HOME=/tmp", "-e", "npm_config_cache=/tmp/.npm", "-e", "CI=true",
      ...Object.entries(env).flatMap(([k, v]) => ["-e", `${k}=${v}`]),
      "-v", `${workspace}:/workspace`, "-w", `/workspace/${dir === "." ? "" : dir}`,
    ];
  }

  private async build(row: PreviewRow, repoUrl: string, profile: PreviewProfile, source: PreviewSource): Promise<void> {
    const repo = parseGithubRepo(repoUrl)!;
    const token = await this.token(row.productId);
    const workspace = await mkdtemp(join(tmpdir(), "vsos-pv-"));
    await this.db.update(previews).set({ workspace }).where(eq(previews.id, row.id));

    // 1. Clone on the host with the token, then strip it; the token never enters a container.
    await this.phase(row.id, "clone", row.logPath, row.sourceLabel);
    const auth = token ? `x-access-token:${token}@` : "";
    const url = `https://${auth}github.com/${repo.owner}/${repo.repo}.git`;
    const git = async (args: string[], label: string) => {
      const r = await run("git", args, T.clone);
      await appendFile(row.logPath, this.scrub(r.out, token), "utf8").catch(() => undefined);
      if (r.code !== 0) throw new Error(`${label} failed: ${this.scrub(r.out, token).trim().split("\n").pop() ?? ""}`);
    };
    let files: FileChange[] = [];
    if (source.kind === "branch") await git(["clone", "-q", "--depth", "1", "--branch", source.ref, url, workspace], `Cloning ${source.ref}`);
    else if (source.kind === "pull_request") {
      await git(["clone", "-q", "--depth", "1", url, workspace], "Cloning");
      await git(["-C", workspace, "fetch", "-q", "--depth", "1", "origin", `pull/${source.ref}/head`], `Fetching PR #${source.ref}`);
      await git(["-C", workspace, "checkout", "-q", "FETCH_HEAD"], "Checking out the PR");
    } else {
      const cs = await this.changeSet(row.productId, source.ref);
      await git(["clone", "-q", "--depth", "1", ...(cs.baseBranch ? ["--branch", cs.baseBranch] : []), url, workspace], "Cloning the base branch");
      files = cs.files;
    }
    await run("git", ["-C", workspace, "remote", "set-url", "origin", `https://github.com/${repo.owner}/${repo.repo}.git`], 30_000);
    const sha = (await run("git", ["-C", workspace, "rev-parse", "HEAD"], 30_000)).out.trim().slice(0, 40);
    for (const f of files) {
      const target = join(workspace, ...f.path.split("/"));
      if (f.action === "delete") await rm(target, { force: true });
      else {
        await mkdir(dirname(target), { recursive: true });
        await writeFile(target, f.content ?? "", "utf8");
      }
    }
    if (files.length) await appendFile(row.logPath, `Applied ${files.length} file(s) from the change set.\n`, "utf8");
    // Containers run as uid 1000; on Linux/macOS hosts the clone belongs to the host user.
    if (process.platform !== "win32") await run("chmod", ["-R", "a+rwX", workspace], 5 * 60_000);
    await this.db.update(previews).set({ commitSha: /^[0-9a-f]{40}$/.test(sha) ? sha : null }).where(eq(previews.id, row.id));
    await this.assertStillStarting(row.id);
    if (isHostPreview(row.networkName)) {
      await this.buildOnHost(row, workspace, profile);
      return;
    }

    // 2. Images, network and the throwaway database.
    await ensureImage(profile.image);
    const net = await run("docker", ["network", "create", "--label", `vsos.preview=${row.id}`, row.networkName], 60_000);
    if (net.code !== 0) throw new Error(`Could not create the preview network: ${net.out.slice(-200)}`);
    const env: Record<string, string> = { ...profile.env };
    if (profile.database === "postgres") {
      await this.phase(row.id, "database", row.logPath, "Postgres (throwaway, not reachable from outside)");
      await ensureImage(DB_IMAGE);
      const started = await run("docker", ["run", "-d", "--name", row.dbContainer!, "--network", row.networkName, "--network-alias", "db", "--label", `vsos.preview=${row.id}`, "--memory", "512m", "--cpus", "1", "--pids-limit", "256", "-e", "POSTGRES_USER=preview", "-e", "POSTGRES_PASSWORD=preview", "-e", "POSTGRES_DB=app", DB_IMAGE], 120_000);
      if (started.code !== 0) throw new Error(`The preview database did not start: ${started.out.slice(-200)}`);
      let ready = false;
      for (let i = 0; i < 40 && !ready; i++) {
        ready = (await run("docker", ["exec", row.dbContainer!, "pg_isready", "-U", "preview", "-d", "app"], 10_000)).code === 0;
        if (!ready) await new Promise((r) => setTimeout(r, 1_500));
      }
      if (!ready) throw new Error("The preview database did not become ready.");
      env.DATABASE_URL = DB_URL;
    }
    await this.assertStillStarting(row.id);

    // 3. Install (network on, no host access), then setup and seed.
    await this.phase(row.id, "install", row.logPath, profile.installCommand ?? "auto");
    const install = profile.installCommand ?? (await this.detectInstall(workspace, profile.installDirectory));
    await this.step(row, "Installing dependencies", ["run", "--rm", "--name", `${row.containerName}-step`, ...this.hardened(row, profile.installDirectory, workspace, env), profile.image, "sh", "-c", corepack(install)], T.install, token);
    await this.assertStillStarting(row.id);
    for (const command of [...profile.setupCommands, ...(profile.seedCommand ? [profile.seedCommand] : [])]) {
      await this.phase(row.id, "setup", row.logPath, command);
      await this.step(row, command, ["run", "--rm", "--name", `${row.containerName}-step`, ...this.hardened(row, profile.workingDirectory, workspace, env), profile.image, "sh", "-c", corepack(command)], T.step, token);
      await this.assertStillStarting(row.id);
    }

    // 4. Start, published on 127.0.0.1 only.
    await this.phase(row.id, "start", row.logPath, profile.startCommand);
    const runtimeEnv = { ...env, PORT: String(profile.port), HOST: "0.0.0.0", HOSTNAME: "0.0.0.0", NODE_ENV: "development", NEXT_TELEMETRY_DISABLED: "1", BROWSER: env.BROWSER ?? "none" };
    const app = await run(
      "docker",
      ["run", "-d", "--name", row.containerName, "-p", `127.0.0.1:${row.hostPort}:${profile.port}`, ...this.hardened(row, profile.workingDirectory, workspace, runtimeEnv), profile.image, "sh", "-c", corepack(profile.startCommand)],
      120_000,
    );
    if (app.code !== 0) throw new Error(`The app container did not start: ${app.out.slice(-300)}`);

    // 5. Ready when the app answers any HTTP request (dev servers compile on first hit).
    await this.phase(row.id, "health", row.logPath, `waiting for http://127.0.0.1:${row.hostPort}${profile.healthPath}`);
    const deadline = Date.now() + T.health;
    const fetchImpl = this.options.fetchImpl ?? fetch;
    while (Date.now() < deadline) {
      await this.assertStillStarting(row.id);
      const running = (await run("docker", ["inspect", "-f", "{{.State.Running}}", row.containerName], 10_000)).out.trim() === "true";
      if (!running) throw new Error("The app exited while starting. See the app log.");
      const res = await fetchImpl(`http://127.0.0.1:${row.hostPort}${profile.healthPath}`, { redirect: "manual", signal: AbortSignal.timeout(5_000) }).catch(() => null);
      if (res) {
        const url = `http://127.0.0.1:${row.hostPort}`;
        await this.db.update(previews).set({ status: "ready", phase: "ready", url, readyAt: new Date() }).where(eq(previews.id, row.id));
        await appendFile(row.logPath, `\n── ready: ${url} (HTTP ${res.status}) ──\n`, "utf8").catch(() => undefined);
        await this.events.emit({ productId: row.productId, type: "preview.ready", message: `Preview ready: ${row.sourceLabel} at ${url}${res.status >= 500 ? ` (the app answered ${res.status})` : ""}`, data: { previewId: row.id, url } });
        return;
      }
      await new Promise((r) => setTimeout(r, 3_000));
    }
    throw new Error(`The app did not answer on port ${profile.port} within ${T.health / 60_000} minutes. Check that it listens on 0.0.0.0 and the configured port.`);
  }

  /** No Docker: install and run on this machine, bound to 127.0.0.1. Postgres, when needed, is a throwaway database on the local server. */
  private async buildOnHost(row: PreviewRow, workspace: string, profile: PreviewProfile): Promise<void> {
    const cwd = (dir: string) => join(workspace, ...(dir === "." ? [] : dir.split("/")));
    const env: Record<string, string> = { ...profile.env };
    if (profile.database === "postgres") {
      const adminUrl = process.env.DATABASE_URL;
      if (!adminUrl) throw new Error("This app needs Postgres, and no local database is configured (DATABASE_URL).");
      if (!row.dbContainer) throw new Error("This preview has no throwaway database name.");
      await this.phase(row.id, "database", row.logPath, `local Postgres database ${row.dbContainer}`);
      env.DATABASE_URL = await createThrowawayDatabase(adminUrl, row.dbContainer);
      await appendFile(row.logPath, `Created ${row.dbContainer}. It is dropped when the preview stops.\n`, "utf8").catch(() => undefined);
    }
    await this.assertStillStarting(row.id);

    const baseEnv = (): NodeJS.ProcessEnv => hostProcessEnv(env);
    const runStep = async (command: string, dir: string, timeoutMs: number, label: string) => {
      const result = await runHostCommand(command, { cwd: cwd(dir), env: { ...baseEnv(), CI: "true" }, timeoutMs, pidPath: pidFile(row.logPath, row.id) });
      await appendFile(row.logPath, result.out, "utf8").catch(() => undefined);
      if (result.timedOut) throw new Error(`${label} timed out after ${Math.round(timeoutMs / 60_000)} min`);
      if (result.code !== 0) throw new Error(`${label} failed (exit ${result.code}). See the build log.`);
    };

    await this.phase(row.id, "install", row.logPath, profile.installCommand ?? "auto");
    const install = profile.installCommand ?? (await this.detectInstall(workspace, profile.installDirectory));
    await runStep(install, profile.installDirectory, T.install, "Installing dependencies");
    await this.assertStillStarting(row.id);
    for (const command of [...profile.setupCommands, ...(profile.seedCommand ? [profile.seedCommand] : [])]) {
      await this.phase(row.id, "setup", row.logPath, command);
      await runStep(command, profile.workingDirectory, T.step, command);
      await this.assertStillStarting(row.id);
    }

    await this.phase(row.id, "start", row.logPath, profile.startCommand);
    const port = row.hostPort;
    if (!port) throw new Error("No port was reserved for this preview.");
    const start = hostStartCommand(profile.startCommand, port);
    await startHostApp(start, {
      cwd: cwd(profile.workingDirectory),
      env: { ...baseEnv(), PORT: String(port), HOST: "127.0.0.1", HOSTNAME: "127.0.0.1", NODE_ENV: "development" },
      logPath: row.logPath,
      id: row.id,
    });

    await this.phase(row.id, "health", row.logPath, `waiting for http://127.0.0.1:${port}${profile.healthPath}`);
    const deadline = Date.now() + T.health;
    const fetchImpl = this.options.fetchImpl ?? fetch;
    while (Date.now() < deadline) {
      await this.assertStillStarting(row.id);
      const pid = await readHostPid(row.logPath, row.id);
      if (!pid || !pidAlive(pid)) throw new Error("The app exited while starting. See the app log.");
      const res = await fetchImpl(`http://127.0.0.1:${port}${profile.healthPath}`, { redirect: "manual", signal: AbortSignal.timeout(5_000) }).catch(() => null);
      if (res) {
        const url = `http://127.0.0.1:${port}`;
        await this.db.update(previews).set({ status: "ready", phase: "ready", url, readyAt: new Date() }).where(eq(previews.id, row.id));
        await appendFile(row.logPath, `\n── ready: ${url} (HTTP ${res.status}) ──\n`, "utf8").catch(() => undefined);
        await this.events.emit({ productId: row.productId, type: "preview.ready", message: `Preview ready: ${row.sourceLabel} at ${url}${res.status >= 500 ? ` (the app answered ${res.status})` : ""}`, data: { previewId: row.id, url } });
        return;
      }
      await new Promise((r) => setTimeout(r, 3_000));
    }
    throw new Error(`The app did not answer on port ${port} within ${T.health / 60_000} minutes. Check that the start command listens on 127.0.0.1 and that port.`);
  }

  private async detectInstall(workspace: string, dir: string): Promise<string> {
    const base = join(workspace, ...(dir === "." ? [] : dir.split("/")));
    const exists = (f: string) => readFile(join(base, f)).then(() => true, () => false);
    if (await exists("pnpm-lock.yaml")) return "pnpm install --frozen-lockfile";
    if (await exists("yarn.lock")) return "yarn install --frozen-lockfile";
    if (await exists("package-lock.json")) return "npm ci";
    return "npm install";
  }

  /** A stop / expiry / kill switch during the build aborts it instead of racing it. */
  private async assertStillStarting(id: string) {
    const [row] = await this.db.select({ status: previews.status }).from(previews).where(eq(previews.id, id));
    if (row?.status !== "starting") throw new PreviewAborted();
  }

  private async fail(id: string, message: string) {
    if (message === PreviewAborted.MESSAGE) return;
    const [row] = await this.db.select().from(previews).where(eq(previews.id, id));
    if (!row || row.status !== "starting") return;
    await this.db.update(previews).set({ status: "failed", error: message.slice(0, 1_000), stoppedAt: new Date() }).where(eq(previews.id, id));
    await appendFile(row.logPath, `\n── failed: ${message} ──\n`, "utf8").catch(() => undefined);
    if (row.phase === "start" || row.phase === "health") {
      const tail = isHostPreview(row.networkName)
        ? await readFile(appLogFile(row.logPath, row.id), "utf8").catch(() => "")
        : (await run("docker", ["logs", "--tail", "80", row.containerName], 15_000)).out;
      await appendFile(row.logPath, `\n── app log (last lines) ──\n${tail.split("\n").slice(-80).join("\n")}`, "utf8").catch(() => undefined);
    }
    await this.cleanup(row);
    await this.events.emit({ productId: row.productId, type: "preview.failed", message: `Preview failed (${row.phase}): ${message.slice(0, 200)}`, data: { previewId: id, phase: row.phase } });
  }

  private async cleanup(row: Pick<PreviewRow, "id" | "containerName" | "dbContainer" | "networkName" | "workspace" | "logPath">) {
    if (isHostPreview(row.networkName)) {
      await stopHostApp(row.logPath, row.id);
      const adminUrl = process.env.DATABASE_URL;
      if (adminUrl && row.dbContainer) await dropThrowawayDatabase(adminUrl, row.dbContainer).catch(() => undefined);
      if (row.workspace) await rm(row.workspace, { recursive: true, force: true }).catch(() => undefined);
      return;
    }
    // Includes a build step (install / setup) that may still be running when the preview is stopped.
    await run("docker", ["rm", "-f", row.containerName, `${row.containerName}-step`, ...(row.dbContainer ? [row.dbContainer] : [])], 60_000);
    await run("docker", ["network", "rm", row.networkName], 30_000);
    if (row.workspace) await rm(row.workspace, { recursive: true, force: true }).catch(() => undefined);
  }

  async stop(id: string, reason: "stopped" | "expired" = "stopped", note?: string): Promise<PreviewRow> {
    const row = await this.get(id);
    if (!(ACTIVE as readonly string[]).includes(row.status)) return row;
    const [updated] = await this.db.update(previews).set({ status: reason, stoppedAt: new Date(), ...(note ? { error: note } : {}) }).where(eq(previews.id, id)).returning();
    await this.cleanup(row);
    await appendFile(row.logPath, `\n── ${reason}${note ? `: ${note}` : ""} ──\n`, "utf8").catch(() => undefined);
    await this.events.emit({ productId: row.productId, type: `preview.${reason}`, message: `Preview ${reason}: ${row.sourceLabel}${note ? ` (${note})` : ""}`, data: { previewId: id } });
    return updated!;
  }

  async extend(id: string, minutes: number): Promise<PreviewRow> {
    const row = await this.get(id);
    if (row.status !== "ready") throw new AppError("Only a running preview can be extended.", "conflict", 409);
    const max = row.createdAt.getTime() + MAX_TTL_MIN * 60_000;
    const next = Math.min(max, Math.max(row.expiresAt.getTime(), Date.now()) + Math.min(240, Math.max(15, minutes)) * 60_000);
    const [updated] = await this.db.update(previews).set({ expiresAt: new Date(next) }).where(eq(previews.id, id)).returning();
    return updated!;
  }

  async logs(id: string, tail = 300): Promise<{ build: string; app: string }> {
    const row = await this.get(id);
    const token = await this.token(row.productId);
    const build = await readFile(row.logPath, "utf8").catch(() => "");
    const app = row.status !== "ready"
      ? ""
      : isHostPreview(row.networkName)
        ? await readFile(appLogFile(row.logPath, row.id), "utf8").catch(() => "")
        : (await run("docker", ["logs", "--tail", String(Math.min(1_000, tail)), row.containerName], 15_000)).out;
    const lines = (t: string) => t.split("\n").slice(-tail).join("\n");
    return { build: this.scrub(lines(build), token), app: this.scrub(app, token) };
  }

  // ─── Housekeeping ──────────────────────────────────────────────────────────

  /** Expiry, kill switch, and apps that died on their own. */
  async sweep(): Promise<void> {
    const active = await this.db.select().from(previews).where(inArray(previews.status, [...ACTIVE]));
    if (!active.length) return;
    const ks = await this.killSwitch.state();
    for (const row of active) {
      if (ks.engaged) await this.stop(row.id, "stopped", "kill switch engaged");
      else if (row.expiresAt.getTime() < Date.now()) await this.stop(row.id, "expired", "time limit reached");
      else if (row.status === "ready") {
        const running = isHostPreview(row.networkName)
          ? pidAlive((await readHostPid(row.logPath, row.id)) ?? 0)
          : (await run("docker", ["inspect", "-f", "{{.State.Running}}", row.containerName], 10_000)).out.trim() === "true";
        if (!running) {
          const tail = isHostPreview(row.networkName)
            ? await readFile(appLogFile(row.logPath, row.id), "utf8").catch(() => "")
            : (await run("docker", ["logs", "--tail", "80", row.containerName], 15_000)).out;
          await appendFile(row.logPath, `\n── the app stopped on its own ──\n${tail.split("\n").slice(-80).join("\n")}`, "utf8").catch(() => undefined);
          await this.db.update(previews).set({ status: "failed", error: "The app stopped on its own. See the log.", stoppedAt: new Date() }).where(eq(previews.id, row.id));
          await this.cleanup(row);
          await this.events.emit({ productId: row.productId, type: "preview.failed", message: `Preview stopped unexpectedly: ${row.sourceLabel}`, data: { previewId: row.id } });
        }
      }
    }
  }

  /** After a restart: builds in progress were lost; running apps survive; leftover containers are removed. */
  async reconcile(): Promise<void> {
    const rows = await this.db.select().from(previews).where(inArray(previews.status, [...ACTIVE]));
    const docker = await dockerAvailable();
    for (const row of rows) {
      if (row.status === "starting") {
        await this.db.update(previews).set({ status: "failed", error: "The orchestrator restarted while this preview was being built. Start it again.", stoppedAt: new Date() }).where(eq(previews.id, row.id));
        await this.cleanup(row);
      }
    }
    const keep = new Set(rows.filter((r) => r.status === "ready").map((r) => r.id));
    if (docker) {
      const listed = await run("docker", ["ps", "-a", "--filter", "label=vsos.preview", "--format", '{{.Names}} {{.Label "vsos.preview"}}'], 20_000);
      for (const line of listed.out.split("\n").map((l) => l.trim()).filter(Boolean)) {
        const [name, pid] = line.split(" ");
        if (name && pid && !keep.has(pid)) await run("docker", ["rm", "-f", name], 30_000);
      }
      const nets = await run("docker", ["network", "ls", "--filter", "label=vsos.preview", "--format", '{{.Name}} {{.Label "vsos.preview"}}'], 20_000);
      for (const line of nets.out.split("\n").map((l) => l.trim()).filter(Boolean)) {
        const [name, pid] = line.split(" ");
        if (name && pid && !keep.has(pid)) await run("docker", ["network", "rm", name], 30_000);
      }
    }
    await this.sweep();
  }

  startSweeper(intervalMs = 30_000): void {
    void this.reconcile().catch((err) => this.log.warn({ err }, "preview reconcile failed"));
    const tick = () => {
      this.timer = setTimeout(() => {
        void this.sweep()
          .catch((err) => this.log.warn({ err }, "preview sweep failed"))
          .finally(tick);
      }, intervalMs);
      this.timer.unref?.();
    };
    tick();
  }

  stopTimer(): void {
    clearTimeout(this.timer);
  }

  /** Counts for the dashboard. */
  async activeCount(): Promise<number> {
    const [r] = await this.db.select({ n: sql<number>`count(*)::int` }).from(previews).where(inArray(previews.status, [...ACTIVE]));
    return r?.n ?? 0;
  }
}

class PreviewAborted extends Error {
  static readonly MESSAGE = "preview aborted";
  constructor() {
    super(PreviewAborted.MESSAGE);
  }
}
