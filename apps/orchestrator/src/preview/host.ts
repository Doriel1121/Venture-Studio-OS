import { spawn } from "node:child_process";
import { closeSync, openSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { Client } from "pg";

/** Stored in previews.network_name when the app runs on the host instead of in Docker. */
export const HOST_RUNTIME = "host";

const DB_NAME = /^vsos_pv_[0-9a-f]{8}$/;

export function isHostPreview(networkName: string): boolean {
  return networkName === HOST_RUNTIME;
}

/** A throwaway database name derived from the preview id. Safe to interpolate into SQL. */
export function previewDbName(id: string): string {
  const short = id.replace(/-/g, "").slice(0, 8).toLowerCase();
  if (!/^[0-9a-f]{8}$/.test(short)) throw new Error("Invalid preview id.");
  return `vsos_pv_${short}`;
}

/**
 * The profile's start command targets the container port and 0.0.0.0.
 * On the host the process itself must listen on 127.0.0.1 and the published port.
 */
export function hostStartCommand(command: string, port: number): string {
  return command.replace(/\b0\.0\.0\.0\b/g, "127.0.0.1").replace(/(-p|--port)(=|\s+)\d+/g, `$1$2${port}`);
}

/** OS variables a local Node/pnpm process needs. Studio secrets stay in the orchestrator. */
const HOST_PATH_KEYS = ["PATH", "PATHEXT", "SYSTEMROOT", "SystemRoot", "WINDIR", "COMSPEC", "TEMP", "TMP", "USERPROFILE", "APPDATA", "LOCALAPPDATA", "HOMEDRIVE", "HOMEPATH", "HOME", "LANG", "LC_ALL", "PNPM_HOME"] as const;

export function hostProcessEnv(overlay: Record<string, string>): NodeJS.ProcessEnv {
  const next: NodeJS.ProcessEnv = {};
  for (const key of HOST_PATH_KEYS) {
    const value = process.env[key];
    if (value) next[key] = value;
  }
  return { ...next, ...overlay, NEXT_TELEMETRY_DISABLED: "1", BROWSER: overlay.BROWSER ?? "none" };
}

export function pidFile(logPath: string, id: string): string {
  return join(dirname(logPath), `${id}.pid`);
}

export function appLogFile(logPath: string, id: string): string {
  return join(dirname(logPath), `${id}.app.log`);
}

export function pidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

export async function readHostPid(logPath: string, id: string): Promise<number | null> {
  const text = await readFile(pidFile(logPath, id), "utf8").catch(() => "");
  const pid = Number(text.trim());
  return Number.isInteger(pid) && pid > 0 ? pid : null;
}

export async function killProcessTree(pid: number): Promise<void> {
  if (!pidAlive(pid)) return;
  if (process.platform === "win32") {
    await new Promise<void>((resolve) => {
      const child = spawn("taskkill", ["/PID", String(pid), "/T", "/F"], { windowsHide: true });
      child.on("close", () => resolve());
      child.on("error", () => resolve());
    });
    return;
  }
  try {
    process.kill(-pid, "SIGTERM");
  } catch {
    try {
      process.kill(pid, "SIGTERM");
    } catch {
      /* already gone */
    }
  }
}

/** Runs an allow-listed command in a directory. The command has no shell operators; the shell only resolves pnpm/npm on Windows. */
export function runHostCommand(
  command: string,
  opts: { cwd: string; env: NodeJS.ProcessEnv; timeoutMs: number; pidPath?: string },
): Promise<{ code: number; out: string; timedOut: boolean }> {
  return new Promise((resolve) => {
    let settled = false;
    const done = (result: { code: number; out: string; timedOut: boolean }) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ ...result, out: result.out.slice(-8_000) });
    };
    const child = spawn(command, { cwd: opts.cwd, env: opts.env, shell: true, windowsHide: true });
    if (opts.pidPath && child.pid) void writeFile(opts.pidPath, String(child.pid), "utf8").catch(() => undefined);
    let out = "";
    const timer = setTimeout(() => {
      if (child.pid) void killProcessTree(child.pid);
      done({ code: 1, out, timedOut: true });
    }, opts.timeoutMs);
    child.stdout?.on("data", (chunk: Buffer) => {
      out += String(chunk);
    });
    child.stderr?.on("data", (chunk: Buffer) => {
      out += String(chunk);
    });
    child.on("error", (err) => done({ code: 1, out: out + err.message, timedOut: false }));
    child.on("close", (code) => done({ code: code ?? 1, out, timedOut: false }));
  });
}

/** Starts the app and leaves it running after this function returns. Stdout goes to the app log. */
export async function startHostApp(command: string, opts: { cwd: string; env: NodeJS.ProcessEnv; logPath: string; id: string }): Promise<number> {
  const fd = openSync(appLogFile(opts.logPath, opts.id), "a");
  const child = spawn(command, {
    cwd: opts.cwd,
    env: opts.env,
    shell: true,
    detached: true,
    windowsHide: true,
    stdio: ["ignore", fd, fd],
  });
  closeSync(fd);
  if (!child.pid) throw new Error("The app process did not start.");
  child.unref();
  await writeFile(pidFile(opts.logPath, opts.id), String(child.pid), "utf8");
  return child.pid;
}

export async function stopHostApp(logPath: string, id: string): Promise<void> {
  const pid = await readHostPid(logPath, id);
  if (pid) await killProcessTree(pid);
}

/** Creates `name` on the Postgres server in adminUrl and returns a URL that points at it. */
export async function createThrowawayDatabase(adminUrl: string, name: string): Promise<string> {
  if (!DB_NAME.test(name)) throw new Error("Refusing to create an unexpected database name.");
  const client = new Client({ connectionString: adminUrl });
  await client.connect();
  try {
    const existing = await client.query("SELECT 1 FROM pg_database WHERE datname = $1", [name]);
    if ((existing.rowCount ?? 0) === 0) await client.query(`CREATE DATABASE ${name}`);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    throw new Error(`Could not create a throwaway database in local Postgres (${message}). The database user needs permission to create databases.`);
  } finally {
    await client.end();
  }
  const url = new URL(adminUrl);
  url.pathname = `/${name}`;
  url.search = "";
  url.hash = "";
  return url.toString();
}

export async function dropThrowawayDatabase(adminUrl: string, name: string): Promise<void> {
  if (!DB_NAME.test(name)) return;
  const client = new Client({ connectionString: adminUrl });
  await client.connect();
  try {
    await client.query("SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()", [name]);
    await client.query(`DROP DATABASE IF EXISTS ${name}`);
  } finally {
    await client.end();
  }
}
