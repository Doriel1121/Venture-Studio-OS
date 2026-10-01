import { GithubError, githubClient } from "../integrations/github.js";
import { parseGithubRepo } from "./github-snapshot.js";

/**
 * What the studio can do with a repository and a token, checked with harmless read requests only.
 * Each failed check says exactly how to fix it, so connecting a repository never fails silently later
 * (a draft PR that cannot be opened, CI that cannot be read, a preview that cannot clone).
 */
export type CheckStatus = "ok" | "warn" | "error";
export type AccessCheckId = "token" | "reachable" | "archived" | "not_empty" | "contents_write" | "pull_requests" | "commit_statuses" | "actions";

export interface AccessCheck {
  id: AccessCheckId;
  status: CheckStatus;
  /** Why it matters and how to fix it; the dashboard translates by id + status and shows `detail` as-is. */
  detail: string | null;
}

export interface RepoAccessReport {
  repoUrl: string;
  fullName: string;
  checks: AccessCheck[];
  /** Blocking problems exist: the repository cannot be used by the studio as it is. */
  blocked: boolean;
  repo: { private: boolean; defaultBranch: string | null; empty: boolean; archived: boolean; htmlUrl: string } | null;
  login: string | null;
}

type Gh = ReturnType<typeof githubClient>;

async function status(gh: Gh, path: string): Promise<number> {
  try {
    await gh("GET", path);
    return 200;
  } catch (err) {
    return err instanceof GithubError ? err.status : 0;
  }
}

export async function verifyRepository(repoUrl: string, token: string | undefined, fetchImpl: typeof fetch = fetch): Promise<RepoAccessReport> {
  const ref = parseGithubRepo(repoUrl)!;
  const fullName = `${ref.owner}/${ref.repo}`;
  const checks: AccessCheck[] = [];
  const base: RepoAccessReport = { repoUrl, fullName, checks, blocked: true, repo: null, login: null };

  if (!token) {
    checks.push({ id: "token", status: "error", detail: "No GitHub token is connected. Add one under Integrations → GitHub (or GITHUB_TOKEN in .env)." });
    return base;
  }
  const gh = githubClient(token, fetchImpl);
  try {
    base.login = (await gh<{ login: string }>("GET", "/user")).login;
    checks.push({ id: "token", status: "ok", detail: null });
  } catch (err) {
    checks.push({ id: "token", status: "error", detail: err instanceof GithubError && err.status === 401 ? "GitHub rejected the token (expired or revoked). Create a new one and update the connection." : "GitHub could not be reached." });
    return base;
  }

  let repo: { private: boolean; default_branch: string | null; archived: boolean; disabled?: boolean; size: number; html_url: string; permissions?: { push?: boolean; pull?: boolean } };
  try {
    repo = await gh("GET", `/repos/${ref.owner}/${ref.repo}`);
  } catch (err) {
    const s = err instanceof GithubError ? err.status : 0;
    checks.push({
      id: "reachable",
      status: "error",
      detail:
        s === 404
          ? `GitHub does not show ${fullName} to this token. Check the spelling; for a fine-grained token, add the repository under "Repository access" (the same token keeps working).`
          : s === 403
            ? "GitHub refused access (rate limit or organization policy). Try again later or approve the token for the organization."
            : `GitHub answered ${s || "no response"}.`,
    });
    return base;
  }
  checks.push({ id: "reachable", status: "ok", detail: null });

  if (repo.archived || repo.disabled) checks.push({ id: "archived", status: "error", detail: "The repository is archived (read-only). Unarchive it on GitHub to let agents propose changes." });
  else checks.push({ id: "archived", status: "ok", detail: null });

  const commits = repo.size === 0 ? await status(gh, `/repos/${ref.owner}/${ref.repo}/commits?per_page=1`) : 200;
  const empty = commits === 409;
  checks.push(
    empty
      ? { id: "not_empty", status: "warn", detail: "The repository has no commits yet, so there is no branch to build from or open pull requests against. Initialize it with a first commit." }
      : { id: "not_empty", status: "ok", detail: null },
  );

  checks.push(
    repo.permissions?.push
      ? { id: "contents_write", status: "ok", detail: null }
      : { id: "contents_write", status: "error", detail: 'The token can only read this repository. Grant "Contents: Read and write" so agents can push branches for draft pull requests.' },
  );

  const pulls = await status(gh, `/repos/${ref.owner}/${ref.repo}/pulls?per_page=1&state=all`);
  checks.push(pulls === 200 ? { id: "pull_requests", status: "ok", detail: null } : { id: "pull_requests", status: "error", detail: 'Grant "Pull requests: Read and write" so agents can open draft pull requests and the studio can track merges.' });

  if (!empty && repo.default_branch) {
    const statuses = await status(gh, `/repos/${ref.owner}/${ref.repo}/commits/${encodeURIComponent(repo.default_branch)}/status`);
    checks.push(statuses === 200 ? { id: "commit_statuses", status: "ok", detail: null } : { id: "commit_statuses", status: "warn", detail: 'Grant "Commit statuses: Read" so the studio can see CI results before anything is merged.' });
  }
  const actions = await status(gh, `/repos/${ref.owner}/${ref.repo}/actions/runs?per_page=1`);
  checks.push(actions === 200 ? { id: "actions", status: "ok", detail: null } : { id: "actions", status: "warn", detail: 'Grant "Actions: Read" so CI from GitHub Actions is visible (fine-grained tokens have no "Checks" permission).' });

  return {
    ...base,
    checks,
    blocked: checks.some((c) => c.status === "error"),
    repo: { private: repo.private, defaultBranch: empty ? null : repo.default_branch, empty, archived: repo.archived, htmlUrl: repo.html_url },
  };
}

export interface CreateCapability {
  login: string | null;
  /** Whether the token may create repositories for its user (probed without creating anything). */
  canCreate: boolean;
  /** GitHub's own statement of the missing permissions, when it gave one. */
  missing: string | null;
  orgs: string[];
}

/**
 * Probes repository creation with an invalid (blank) name: GitHub validates permissions first, so a token without
 * the permission gets 403 and a capable token gets 422 for the name. Nothing can be created by this request.
 */
export async function probeCreateCapability(token: string | undefined, fetchImpl: typeof fetch = fetch): Promise<CreateCapability> {
  if (!token) return { login: null, canCreate: false, missing: "a GitHub token", orgs: [] };
  const headers = { Accept: "application/vnd.github+json", "User-Agent": "venture-studio-os", "X-GitHub-Api-Version": "2022-11-28", Authorization: `Bearer ${token}` };
  const gh = githubClient(token, fetchImpl);
  const login = await gh<{ login: string }>("GET", "/user").then((u) => u.login, () => null);
  const orgs = await gh<Array<{ login: string }>>("GET", "/user/orgs?per_page=50").then((o) => o.map((x) => x.login), () => []);
  const res = await fetchImpl("https://api.github.com/user/repos", { method: "POST", headers: { ...headers, "Content-Type": "application/json" }, body: JSON.stringify({ name: "" }) }).catch(() => null);
  if (!res) return { login, canCreate: false, missing: null, orgs };
  return { login, canCreate: res.status === 422, missing: res.status === 422 ? null : (res.headers.get("x-accepted-github-permissions") ?? null), orgs };
}
