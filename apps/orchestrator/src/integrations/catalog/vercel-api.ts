import type { Credentials } from "../../actions/types.js";

const API = "https://api.vercel.com";

export class VercelError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly code: string | null = null,
  ) {
    super(message);
  }
}

/** Minimal Vercel REST client. Scopes every call to the team when a Team ID is configured; never echoes the token. */
export function vercelClient(creds: Credentials, fetchImpl: typeof fetch = fetch) {
  const teamId = creds.teamId?.trim() || null;
  return async function vc<T>(method: string, path: string, body?: unknown): Promise<T> {
    const url = new URL(`${API}${path}`);
    if (teamId) url.searchParams.set("teamId", teamId);
    const res = await fetchImpl(url, {
      method,
      headers: { Authorization: `Bearer ${creds.token ?? ""}`, Accept: "application/json", ...(body ? { "Content-Type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(30_000),
    });
    if (!res.ok) {
      const data = (await res.json().catch(() => null)) as { error?: { message?: string; code?: string } } | null;
      throw new VercelError(res.status, `Vercel ${method} ${path.split("?")[0]} → ${res.status}: ${data?.error?.message ?? res.statusText}`, data?.error?.code ?? null);
    }
    return (res.status === 204 ? undefined : await res.json()) as T;
  };
}

export interface VercelProject {
  id: string;
  name: string;
  framework: string | null;
  link?: { type?: string; org?: string; repo?: string; productionBranch?: string } | null;
  targets?: { production?: { id: string; alias?: string[]; url?: string } | null } | null;
  alias?: Array<{ domain: string }>;
}

export interface VercelDeployment {
  id?: string;
  uid?: string;
  url: string;
  readyState?: string;
  state?: string;
  target?: string | null;
  createdAt?: number;
  created?: number;
  meta?: Record<string, string>;
  inspectorUrl?: string;
  errorMessage?: string | null;
}

export type DeploymentState = "QUEUED" | "BUILDING" | "READY" | "ERROR" | "CANCELED";
export function mapState(s: string | undefined): DeploymentState {
  switch ((s ?? "").toUpperCase()) {
    case "READY":
      return "READY";
    case "ERROR":
      return "ERROR";
    case "CANCELED":
      return "CANCELED";
    case "QUEUED":
      return "QUEUED";
    default:
      return "BUILDING";
  }
}

/** Framework preset for a new project, from the repository's package.json (Vercel's own detection needs its UI). */
export function frameworkFromPackage(pkg: { dependencies?: Record<string, string>; devDependencies?: Record<string, string> } | null): string | null {
  const deps = { ...(pkg?.dependencies ?? {}), ...(pkg?.devDependencies ?? {}) };
  const order: Array<[string, string]> = [
    ["next", "nextjs"],
    ["nuxt", "nuxtjs"],
    ["@sveltejs/kit", "sveltekit"],
    ["astro", "astro"],
    ["@remix-run/dev", "remix"],
    ["@angular/core", "angular"],
    ["react-scripts", "create-react-app"],
    ["vite", "vite"],
  ];
  return order.find(([dep]) => dep in deps)?.[1] ?? null;
}

export async function getProject(vc: ReturnType<typeof vercelClient>, name: string): Promise<VercelProject | null> {
  try {
    return await vc<VercelProject>("GET", `/v9/projects/${encodeURIComponent(name)}`);
  } catch (err) {
    if (err instanceof VercelError && err.status === 404) return null;
    throw err;
  }
}

/** Creates or replaces a Preview environment variable, optionally for one git branch only (Vercel branch-scoped env). */
export async function upsertPreviewEnv(vc: ReturnType<typeof vercelClient>, projectId: string, key: string, value: string, gitBranch?: string): Promise<void> {
  await vc("POST", `/v10/projects/${projectId}/env?upsert=true`, { key, value, type: "encrypted", target: ["preview"], ...(gitBranch ? { gitBranch } : {}) });
}

/** Removes the branch-scoped variables of a git branch (used when its pull request closes). */
export async function deleteBranchEnv(vc: ReturnType<typeof vercelClient>, projectId: string, gitBranch: string): Promise<number> {
  const list = await vc<{ envs: Array<{ id: string; gitBranch?: string }> }>("GET", `/v9/projects/${projectId}/env?gitBranch=${encodeURIComponent(gitBranch)}`).catch(() => ({ envs: [] }));
  const mine = list.envs.filter((e) => e.gitBranch === gitBranch);
  for (const e of mine) await vc("DELETE", `/v9/projects/${projectId}/env/${e.id}`).catch(() => undefined);
  return mine.length;
}

/** Explains the one setup step Vercel cannot do through its API: letting its GitHub app see the repository. */
export function gitLinkHelp(repo: string): string {
  return `Vercel cannot see ${repo} on GitHub. Install or configure the Vercel GitHub app for this repository (GitHub → Settings → Applications → Vercel → Repository access, or vercel.com/new → Import), then try again.`;
}
