import type { Credentials, IntegrationDefinition } from "../../actions/types.js";
import { probe } from "./util.js";

/**
 * Neon — serverless Postgres for cloud previews (Free plan: 100 projects, 10 branches per project, 0.5 GB per project,
 * no credit card). One Neon project per venture, one database branch per pull request: each PR's preview gets an
 * isolated copy, and branches of closed PRs are deleted. Production databases are never created or touched here.
 */
export const neonIntegration: IntegrationDefinition = {
  id: "neon",
  name: "Neon Postgres",
  description: "A database for every cloud preview: one Neon project per venture and an isolated database branch per pull request, cleaned up when the PR closes.",
  livePhase: 7,
  docsUrl: "https://api-docs.neon.tech/reference/getting-started-with-neon-api",
  credentials: [
    {
      key: "apiKey",
      label: "Neon API key",
      secret: true,
      required: true,
      env: "NEON_API_KEY",
      help: "console.neon.tech → Account settings (or your organization) → API keys → Create new API key. The Free plan is enough.",
      pattern: /^napi_[A-Za-z0-9]+$/,
    },
    {
      key: "orgId",
      label: "Organization ID (optional)",
      secret: false,
      required: false,
      env: "NEON_ORG_ID",
      help: "Only for a personal API key that belongs to several organizations: Organization settings → General → ID (org-…). Organization API keys infer it.",
    },
  ],
  defaultSettings: { maxPreviewBranches: 8, regionId: "aws-us-east-2" },
  // /users/me is 404 for organization API keys; listing projects works for personal and organization keys alike.
  healthCheck: async (creds) =>
    probe(
      `https://console.neon.tech/api/v2/projects?limit=1${creds.orgId?.trim() ? `&org_id=${encodeURIComponent(creds.orgId.trim())}` : ""}`,
      { Authorization: `Bearer ${creds.apiKey ?? ""}` },
      () => "Connected: projects are readable and can be created for previews",
    ),
};

const API = "https://console.neon.tech/api/v2";

export class NeonError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export function neonClient(creds: Credentials, fetchImpl: typeof fetch = fetch) {
  return async function neon<T>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await fetchImpl(`${API}${path}`, {
      method,
      headers: { Authorization: `Bearer ${creds.apiKey ?? ""}`, Accept: "application/json", ...(body ? { "Content-Type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(30_000),
    });
    if (!res.ok) {
      const data = (await res.json().catch(() => null)) as { message?: string; code?: string } | null;
      throw new NeonError(res.status, `Neon ${method} ${path.split("?")[0]} → ${res.status}: ${data?.message ?? res.statusText}`);
    }
    return (res.status === 204 ? undefined : await res.json()) as T;
  };
}

export interface NeonVentureDb {
  projectId: string;
  orgId: string | null;
  defaultBranchId: string;
  databaseName: string;
  roleName: string;
}

/** The venture's Neon project: reused when known, otherwise found by name or created (org resolved when required). */
export async function ensureNeonProject(creds: Credentials, name: string, known: NeonVentureDb | null, opts: { regionId: string }, fetchImpl: typeof fetch = fetch): Promise<NeonVentureDb> {
  const neon = neonClient(creds, fetchImpl);
  if (known) {
    const still = await neon<{ project: { id: string } }>("GET", `/projects/${known.projectId}`).then(() => true, (err) => !(err instanceof NeonError && err.status === 404));
    if (still) return known;
  }
  let orgId = creds.orgId?.trim() || null;
  const create = () =>
    neon<{ project: { id: string }; branch: { id: string }; databases: Array<{ name: string }>; roles: Array<{ name: string }> }>("POST", "/projects", {
      project: { name: name.slice(0, 60), region_id: opts.regionId, ...(orgId ? { org_id: orgId } : {}) },
    });
  let created;
  try {
    created = await create();
  } catch (err) {
    // A personal key that belongs to organizations must name one.
    if (!(err instanceof NeonError) || orgId || !/org/i.test(err.message)) throw err;
    const orgs = await neon<{ organizations: Array<{ id: string }> }>("GET", "/users/me/organizations").catch(() => ({ organizations: [] }));
    orgId = orgs.organizations[0]?.id ?? null;
    if (!orgId) throw err;
    created = await create();
  }
  return { projectId: created.project.id, orgId, defaultBranchId: created.branch.id, databaseName: created.databases[0]?.name ?? "neondb", roleName: created.roles[0]?.name ?? "neondb_owner" };
}

/** Neon branch names: lowercase letters, digits and dashes, max 63. */
export const neonBranchName = (gitBranch: string) => `preview-${gitBranch.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "")}`.slice(0, 63);

export async function listNeonBranches(creds: Credentials, projectId: string, fetchImpl: typeof fetch = fetch): Promise<Array<{ id: string; name: string; default?: boolean; created_at?: string }>> {
  return (await neonClient(creds, fetchImpl)<{ branches: Array<{ id: string; name: string; default?: boolean; created_at?: string }> }>("GET", `/projects/${projectId}/branches`)).branches;
}

/** An isolated database branch for a git branch (created from the venture's default branch), with its pooled URI. */
export async function ensureNeonBranch(creds: Credentials, db: NeonVentureDb, gitBranch: string, fetchImpl: typeof fetch = fetch): Promise<{ branchId: string; name: string; uri: string; created: boolean }> {
  const neon = neonClient(creds, fetchImpl);
  const name = neonBranchName(gitBranch);
  const existing = (await listNeonBranches(creds, db.projectId, fetchImpl)).find((b) => b.name === name);
  let branchId = existing?.id;
  if (!branchId) {
    const created = await neon<{ branch: { id: string } }>("POST", `/projects/${db.projectId}/branches`, { branch: { name, parent_id: db.defaultBranchId }, endpoints: [{ type: "read_write" }] });
    branchId = created.branch.id;
  }
  const q = new URLSearchParams({ branch_id: branchId, database_name: db.databaseName, role_name: db.roleName, pooled: "true" });
  const { uri } = await neon<{ uri: string }>("GET", `/projects/${db.projectId}/connection_uri?${q}`);
  return { branchId, name, uri, created: !existing };
}

export async function deleteNeonBranch(creds: Credentials, projectId: string, branchId: string, fetchImpl: typeof fetch = fetch): Promise<void> {
  await neonClient(creds, fetchImpl)("DELETE", `/projects/${projectId}/branches/${branchId}`).catch((err) => {
    if (!(err instanceof NeonError && err.status === 404)) throw err;
  });
}
