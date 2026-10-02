import { z } from "zod";
import { sensitiveReasons, unsafePath } from "../actions/guards.js";
import type { AnyToolDefinition, Credentials, IntegrationDefinition, RiskAssessment, ToolDefinition } from "../actions/types.js";
import { parseGithubRepo } from "../repo/github-snapshot.js";

/**
 * GitHub — live now. Agents propose code as DRAFT pull requests on a dedicated branch.
 * Nothing is ever pushed to a protected branch, CI workflows cannot be edited, and merging is a separate,
 * irreversible tool that requires green checks and (by default) the CEO.
 */

const API = "https://api.github.com";
const PROTECTED = /^(main|master|develop|development|release|production|prod|staging)$|^release\//;
const MAX_FILES = 60;
const MAX_TOTAL_BYTES = 1_000_000;
const LARGE_CHANGE_FILES = 25;
const LARGE_CHANGE_LINES = 2_000;

export class GithubError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export function githubClient(token: string | undefined, fetchImpl: typeof fetch = fetch) {
  const headers: Record<string, string> = { Accept: "application/vnd.github+json", "User-Agent": "venture-studio-os", "X-GitHub-Api-Version": "2022-11-28" };
  if (token) headers.Authorization = `Bearer ${token}`;
  return async function gh<T>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await fetchImpl(`${API}${path}`, { method, headers: { ...headers, ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined });
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      // Never echo request headers (token) — only status and GitHub's message.
      const msg = /"message"\s*:\s*"([^"]+)"/.exec(detail)?.[1] ?? res.statusText;
      throw new GithubError(res.status, `GitHub ${method} ${path.split("?")[0]} → ${res.status}: ${msg}`);
    }
    return (res.status === 204 ? undefined : await res.json()) as T;
  };
}

const RepoUrl = z.string().url().refine((u) => parseGithubRepo(u) !== null, "must be a https://github.com/<owner>/<repo> URL");
const BranchName = z
  .string()
  .regex(/^(vsos|feat|fix|chore|refactor|docs|test)\/[a-z0-9][a-z0-9._-]{1,80}$/, "branch must look like feat/<kebab-name>")
  .refine((b) => !PROTECTED.test(b), "cannot target a protected branch name");

const FileChange = z.object({
  path: z.string().min(1).max(300),
  action: z.enum(["create", "modify", "delete"]),
  content: z.string().nullable(),
});

export const ProposeChangeInput = z.object({
  repoUrl: RepoUrl,
  baseBranch: z.string().min(1).max(100).nullable().describe("null = the repository's default branch"),
  branch: BranchName,
  title: z.string().min(8).max(120),
  body: z.string().min(20).max(60_000),
  labels: z.array(z.string().max(40)).max(10),
  /** Always a draft: agents cannot open ready-for-review PRs. */
  draft: z.literal(true),
  files: z.array(FileChange).min(1).max(MAX_FILES),
  workItemId: z.string().nullable(),
});
export type ProposeChangeInput = z.infer<typeof ProposeChangeInput>;

const ProposeChangeOutput = z.object({
  repo: z.string(),
  prNumber: z.number().int(),
  prUrl: z.string(),
  branch: z.string(),
  baseBranch: z.string(),
  commitSha: z.string(),
  filesChanged: z.number().int(),
  simulated: z.boolean(),
});
type ProposeChangeOutput = z.infer<typeof ProposeChangeOutput>;

const lineCount = (s: string | null) => (s ? s.split("\n").length : 0);

function changeGuards(input: ProposeChangeInput): string[] {
  const issues: string[] = [];
  const seen = new Set<string>();
  let bytes = 0;
  for (const f of input.files) {
    const bad = unsafePath(f.path);
    if (bad) issues.push(`${f.path}: ${bad}`);
    if (seen.has(f.path)) issues.push(`${f.path}: listed twice`);
    seen.add(f.path);
    if (/^\.github\/workflows\//.test(f.path)) issues.push(`${f.path}: agents may not modify CI workflows`);
    if (f.action !== "delete" && (f.content === null || f.content.trim() === "")) issues.push(`${f.path}: ${f.action} requires content`);
    if (f.action === "delete" && f.content) issues.push(`${f.path}: delete must not carry content`);
    bytes += Buffer.byteLength(f.content ?? "", "utf8");
  }
  if (bytes > MAX_TOTAL_BYTES) issues.push(`change set is ${Math.round(bytes / 1024)} KB (limit ${MAX_TOTAL_BYTES / 1000} KB)`);
  if (input.baseBranch && input.branch === input.baseBranch) issues.push("head branch equals base branch");
  return issues;
}

function changeRisk(input: ProposeChangeInput): RiskAssessment {
  const factors = sensitiveReasons(input.files.map((f) => f.path));
  const lines = input.files.reduce((n, f) => n + lineCount(f.content), 0);
  const deletes = input.files.filter((f) => f.action === "delete").length;
  if (input.files.length > LARGE_CHANGE_FILES) factors.push(`large change: ${input.files.length} files`);
  if (lines > LARGE_CHANGE_LINES) factors.push(`large change: ${lines} lines`);
  if (deletes > 0) factors.push(`deletes ${deletes} file(s)`);
  // Sensitive or large changes always need the CEO, whatever trust was earned.
  return factors.length ? { escalateTo: "irreversible", factors } : { factors };
}

function changePreview(input: ProposeChangeInput): string {
  const repo = parseGithubRepo(input.repoUrl)!;
  const rows = input.files.map((f) => `| \`${f.path}\` | ${f.action} | ${lineCount(f.content)} |`).join("\n");
  return [
    `## Open a draft pull request`,
    `**Repository:** ${repo.owner}/${repo.repo} · **base:** \`${input.baseBranch ?? "(default branch)"}\` ← **head:** \`${input.branch}\` (new branch)`,
    `**Title:** ${input.title}`,
    ``,
    `> Opens a **draft** PR. Nothing is merged or deployed. Undo: close the PR and delete the branch.`,
    ``,
    `| File | Action | Lines |`,
    `| --- | --- | --- |`,
    rows,
    ``,
    `### Pull request description`,
    input.body.length > 4_000 ? `${input.body.slice(0, 4_000)}\n\n… (truncated in preview)` : input.body,
  ].join("\n");
}

export function createGithubTools(fetchImpl: typeof fetch = fetch): AnyToolDefinition[] {
  const client = (creds: Credentials) => githubClient(creds.token, fetchImpl);

  const proposeChange: ToolDefinition<ProposeChangeInput, ProposeChangeOutput> = {
    id: "github.propose_change",
    integration: "github",
    title: "Open a draft pull request",
    description: "Commits the agent's change set to a new branch and opens a draft PR. Never touches protected branches.",
    category: "code",
    risk: "reversible",
    maxAutonomy: "earned_trust",
    // The Incident Responder proposes heal fixes the same way (draft only, same guards).
    allowedRoles: ["dev", "sre"],
    input: ProposeChangeInput,
    output: ProposeChangeOutput,
    guards: changeGuards,
    assessRisk: changeRisk,
    summarize: (i) => `${i.title} (${i.files.length} files → ${i.branch})`,
    preview: changePreview,
    rollback: (i, o) => `Close PR #${o.prNumber} and delete branch ${i.branch} (tool: github.close_pull_request).`,
    recordChange: (i, o) => ({
      kind: "code",
      title: i.title,
      summary: `Draft PR #${o.prNumber} on ${o.repo}: ${o.filesChanged} file(s) on ${o.branch}${i.workItemId ? ` for work item ${i.workItemId}` : ""}.`,
      refs: { repo: o.repo, prNumber: o.prNumber, prUrl: o.prUrl, branch: o.branch, baseBranch: o.baseBranch, commitSha: o.commitSha, workItemId: i.workItemId },
    }),
    rateLimitPerHour: 10,
    timeoutMs: 120_000,
    mock: (i) => {
      const repo = parseGithubRepo(i.repoUrl)!;
      const n = 1000 + (Math.abs([...i.branch].reduce((h, c) => (h * 31 + c.charCodeAt(0)) | 0, 7)) % 9000);
      return {
        repo: `${repo.owner}/${repo.repo}`,
        prNumber: n,
        prUrl: `https://github.com/${repo.owner}/${repo.repo}/pull/${n}`,
        branch: i.branch,
        baseBranch: i.baseBranch ?? "main",
        commitSha: "0000000000000000000000000000000000000000",
        filesChanged: i.files.length,
        simulated: true,
      };
    },
    execute: async (i, ctx) => {
      const repo = parseGithubRepo(i.repoUrl)!;
      const gh = client(ctx.creds);
      const base = `/repos/${repo.owner}/${repo.repo}`;
      const meta = await gh<{ default_branch: string; permissions?: { push?: boolean } }>("GET", base);
      if (meta.permissions && meta.permissions.push === false) throw new Error("The GitHub token cannot push to this repository");
      const baseBranch = i.baseBranch ?? meta.default_branch;
      if (i.branch === baseBranch) throw new Error("Refusing to write to the base branch");
      const ref = await gh<{ object: { sha: string } }>("GET", `${base}/git/ref/heads/${encodeURIComponent(baseBranch)}`).catch((err: unknown) => {
        // GitHub answers 409 "Git Repository is empty" when there is no commit to branch from.
        if (/\b409\b|is empty/i.test((err as Error).message)) {
          throw new Error(`The repository ${repo.owner}/${repo.repo} has no commits, so a pull request has no base branch. Initialize it (Pipeline tab → Repository → Initialize repository), then retry the mission.`);
        }
        throw err;
      });
      const baseCommit = await gh<{ tree: { sha: string } }>("GET", `${base}/git/commits/${ref.object.sha}`);
      const tree = [];
      for (const f of i.files) {
        if (f.action === "delete") {
          tree.push({ path: f.path, mode: "100644", type: "blob", sha: null });
        } else {
          const blob = await gh<{ sha: string }>("POST", `${base}/git/blobs`, { content: f.content, encoding: "utf-8" });
          tree.push({ path: f.path, mode: "100644", type: "blob", sha: blob.sha });
        }
      }
      const newTree = await gh<{ sha: string }>("POST", `${base}/git/trees`, { base_tree: baseCommit.tree.sha, tree });
      const commit = await gh<{ sha: string }>("POST", `${base}/git/commits`, {
        message: `${i.title}\n\nProposed by Venture Studio OS (Dev agent)${i.workItemId ? ` for ${i.workItemId}` : ""}.`,
        tree: newTree.sha,
        parents: [ref.object.sha],
      });
      await gh("POST", `${base}/git/refs`, { ref: `refs/heads/${i.branch}`, sha: commit.sha });
      const pr = await gh<{ number: number; html_url: string }>("POST", `${base}/pulls`, { title: i.title, head: i.branch, base: baseBranch, body: i.body, draft: true });
      if (i.labels.length) await gh("POST", `${base}/issues/${pr.number}/labels`, { labels: i.labels }).catch(() => undefined);
      return {
        repo: `${repo.owner}/${repo.repo}`,
        prNumber: pr.number,
        prUrl: pr.html_url,
        branch: i.branch,
        baseBranch,
        commitSha: commit.sha,
        filesChanged: i.files.length,
        simulated: false,
      };
    },
  };

  const PrRef = z.object({ repoUrl: RepoUrl, prNumber: z.number().int().positive() });

  const closePr: ToolDefinition<z.infer<typeof PrRef> & { deleteBranch: boolean; reason: string }, { closed: boolean; simulated: boolean }> = {
    id: "github.close_pull_request",
    integration: "github",
    title: "Close a pull request",
    description: "Closes an agent-opened PR (and optionally deletes its branch). Used to undo a proposal.",
    category: "code",
    risk: "reversible",
    maxAutonomy: "earned_trust",
    allowedRoles: ["dev"],
    input: PrRef.extend({ deleteBranch: z.boolean(), reason: z.string().min(5).max(500) }),
    output: z.object({ closed: z.boolean(), simulated: z.boolean() }),
    summarize: (i) => `Close PR #${i.prNumber}`,
    preview: (i) => `## Close pull request #${i.prNumber}\n${i.repoUrl}\n\n**Reason:** ${i.reason}\n\nDelete branch: **${i.deleteBranch ? "yes" : "no"}**. The PR can be reopened later.`,
    mock: () => ({ closed: true, simulated: true }),
    execute: async (i, ctx) => {
      const repo = parseGithubRepo(i.repoUrl)!;
      const gh = client(ctx.creds);
      const base = `/repos/${repo.owner}/${repo.repo}`;
      const pr = await gh<{ head: { ref: string }; user: { login: string } }>("GET", `${base}/pulls/${i.prNumber}`);
      if (PROTECTED.test(pr.head.ref)) throw new Error("Refusing to delete a protected branch");
      await gh("POST", `${base}/issues/${i.prNumber}/comments`, { body: `Closed by Venture Studio OS: ${i.reason}` });
      await gh("PATCH", `${base}/pulls/${i.prNumber}`, { state: "closed" });
      if (i.deleteBranch) await gh("DELETE", `${base}/git/refs/heads/${encodeURIComponent(pr.head.ref)}`);
      return { closed: true, simulated: false };
    },
  };

  const commentPr: ToolDefinition<z.infer<typeof PrRef> & { body: string }, { commentUrl: string; simulated: boolean }> = {
    id: "github.comment_pull_request",
    integration: "github",
    title: "Comment on a pull request",
    description: "Adds a comment (e.g. test results) to a PR.",
    category: "code",
    risk: "reversible",
    maxAutonomy: "auto",
    allowedRoles: ["dev", "cto", "devops"],
    input: PrRef.extend({ body: z.string().min(1).max(20_000) }),
    output: z.object({ commentUrl: z.string(), simulated: z.boolean() }),
    summarize: (i) => `Comment on PR #${i.prNumber}`,
    preview: (i) => `## Comment on PR #${i.prNumber}\n\n${i.body.slice(0, 3_000)}`,
    rateLimitPerHour: 30,
    mock: (i) => ({ commentUrl: `${i.repoUrl}/pull/${i.prNumber}#simulated`, simulated: true }),
    execute: async (i, ctx) => {
      const repo = parseGithubRepo(i.repoUrl)!;
      const c = await client(ctx.creds)<{ html_url: string }>("POST", `/repos/${repo.owner}/${repo.repo}/issues/${i.prNumber}/comments`, { body: i.body });
      return { commentUrl: c.html_url, simulated: false };
    },
  };

  const PrStatus = z.object({
    state: z.string(),
    draft: z.boolean(),
    merged: z.boolean(),
    mergeable: z.boolean().nullable(),
    checks: z.enum(["success", "failure", "pending", "none"]),
    headSha: z.string(),
    simulated: z.boolean(),
  });

  type CiResult = { status: string; conclusion: string | null };
  /**
   * CI results for a commit. Check runs need the "Checks" permission, which fine-grained personal tokens cannot have,
   * so on 403 we read the same signal from Actions workflow runs ("Actions: Read") and commit statuses ("Commit statuses: Read").
   * Nothing readable means "none", and merging stays refused.
   */
  async function ciResults(gh: ReturnType<typeof client>, base: string, sha: string): Promise<CiResult[]> {
    try {
      const runs = await gh<{ check_runs: CiResult[] }>("GET", `${base}/commits/${sha}/check-runs`);
      return runs.check_runs ?? [];
    } catch (err) {
      if (!(err instanceof GithubError) || (err.status !== 403 && err.status !== 404)) throw err;
    }
    const optional = async <T,>(path: string): Promise<T | null> => {
      try {
        return await gh<T>("GET", path);
      } catch (err) {
        if (err instanceof GithubError && (err.status === 403 || err.status === 404)) return null;
        throw err;
      }
    };
    const [actions, statuses] = await Promise.all([
      optional<{ workflow_runs: CiResult[] }>(`${base}/actions/runs?head_sha=${sha}&per_page=50`),
      optional<{ statuses: Array<{ state: string }> }>(`${base}/commits/${sha}/status`),
    ]);
    return [
      ...(actions?.workflow_runs ?? []).map((r) => ({ status: r.status, conclusion: r.conclusion })),
      ...(statuses?.statuses ?? []).map((s) => ({ status: s.state === "pending" ? "in_progress" : "completed", conclusion: s.state === "success" ? "success" : s.state === "pending" ? null : "failure" })),
    ];
  }

  async function prStatus(i: z.infer<typeof PrRef>, creds: Credentials): Promise<z.infer<typeof PrStatus>> {
    const repo = parseGithubRepo(i.repoUrl)!;
    const gh = client(creds);
    const base = `/repos/${repo.owner}/${repo.repo}`;
    const pr = await gh<{ state: string; draft: boolean; merged: boolean; mergeable: boolean | null; head: { sha: string } }>("GET", `${base}/pulls/${i.prNumber}`);
    const list = await ciResults(gh, base, pr.head.sha);
    const checks = list.length === 0 ? "none" : list.some((r) => r.status !== "completed") ? "pending" : list.every((r) => ["success", "skipped", "neutral"].includes(r.conclusion ?? "")) ? "success" : "failure";
    return { state: pr.state, draft: pr.draft, merged: pr.merged, mergeable: pr.mergeable, checks, headSha: pr.head.sha, simulated: false };
  }

  const getPr: ToolDefinition<z.infer<typeof PrRef>, z.infer<typeof PrStatus>> = {
    id: "github.get_pull_request",
    integration: "github",
    title: "Read pull request status",
    description: "Reads a PR's state, mergeability and CI check results.",
    category: "code",
    risk: "read",
    maxAutonomy: "auto",
    allowedRoles: ["dev", "cto", "critic", "devops"],
    input: PrRef,
    output: PrStatus,
    summarize: (i) => `Status of PR #${i.prNumber}`,
    preview: (i) => `Read status of PR #${i.prNumber} in ${i.repoUrl}`,
    mock: () => ({ state: "open", draft: true, merged: false, mergeable: true, checks: "success", headSha: "0".repeat(40), simulated: true }),
    execute: (i, ctx) => prStatus(i, ctx.creds),
  };

  const mergePr: ToolDefinition<z.infer<typeof PrRef> & { method: "squash" | "merge" | "rebase"; expectedHeadSha: string }, { merged: boolean; sha: string; simulated: boolean }> = {
    id: "github.merge_pull_request",
    integration: "github",
    title: "Merge a pull request",
    description: "Merges a PR into its base branch. Requires a non-draft PR, green CI and the exact reviewed commit.",
    category: "code",
    risk: "irreversible",
    maxAutonomy: "earned_trust",
    // No agent may merge: only the system on the CEO's behalf (e.g. from the dashboard or a trusted heal policy).
    allowedRoles: [],
    input: PrRef.extend({ method: z.enum(["squash", "merge", "rebase"]), expectedHeadSha: z.string().regex(/^[0-9a-f]{40}$/) }),
    output: z.object({ merged: z.boolean(), sha: z.string(), simulated: z.boolean() }),
    summarize: (i) => `Merge PR #${i.prNumber} (${i.method})`,
    preview: (i) =>
      `## Merge pull request #${i.prNumber}\n${i.repoUrl}\n\nMethod: **${i.method}** · reviewed commit \`${i.expectedHeadSha.slice(0, 12)}\`\n\n> Irreversible: the change lands on the base branch. Merging is refused unless the PR is not a draft, CI is green, and the head commit is exactly the one you reviewed.`,
    rollback: (i) => `Revert the merge commit of PR #${i.prNumber} with a new PR (git revert).`,
    recordChange: (i, o) => ({ kind: "code", title: `Merged PR #${i.prNumber}`, summary: `Merged with ${i.method} as ${o.sha.slice(0, 12)}.`, refs: { prNumber: i.prNumber, mergeSha: o.sha } }),
    rateLimitPerHour: 5,
    mock: (i) => ({ merged: true, sha: i.expectedHeadSha, simulated: true }),
    execute: async (i, ctx) => {
      const status = await prStatus(i, ctx.creds);
      if (status.merged) throw new Error("Already merged");
      if (status.draft) throw new Error("Refusing to merge a draft PR");
      if (status.checks !== "success") throw new Error(`Refusing to merge: CI checks are ${status.checks}`);
      if (status.headSha !== i.expectedHeadSha) throw new Error("Refusing to merge: the PR changed after it was reviewed");
      const repo = parseGithubRepo(i.repoUrl)!;
      const res = await client(ctx.creds)<{ merged: boolean; sha: string }>("PUT", `/repos/${repo.owner}/${repo.repo}/pulls/${i.prNumber}/merge`, {
        merge_method: i.method,
        sha: i.expectedHeadSha,
      });
      return { merged: res.merged, sha: res.sha, simulated: false };
    },
  };

  // ─── Repository setup (CEO-initiated only; no agent may call these) ──────────────────────────────

  const CreateRepoInput = z.object({
    /** null = the token's own account; otherwise an organization the token can create repositories in. */
    owner: z.string().regex(/^[A-Za-z0-9-]{1,39}$/).nullable(),
    name: z.string().regex(/^[A-Za-z0-9._-]{1,100}$/, "letters, digits, '.', '-' and '_' only").refine((n) => n !== "." && n !== "..", "invalid name"),
    description: z.string().max(350).nullable(),
    private: z.boolean(),
  });
  type CreateRepoInput = z.infer<typeof CreateRepoInput>;
  const CreateRepoOutput = z.object({ repoUrl: z.string(), fullName: z.string(), defaultBranch: z.string(), private: z.boolean(), simulated: z.boolean() });

  const createRepo: ToolDefinition<CreateRepoInput, z.infer<typeof CreateRepoOutput>> = {
    id: "github.create_repository",
    integration: "github",
    title: "Create a GitHub repository",
    description: "Creates a repository for a venture, initialized with a README so there is a default branch to build from.",
    category: "code",
    // A new repository is visible to its owner (and to everyone when public). Always confirmed by the CEO.
    risk: "irreversible",
    maxAutonomy: "always_ask",
    allowedRoles: [],
    input: CreateRepoInput,
    output: CreateRepoOutput,
    assessRisk: (i) => ({ factors: i.private ? [] : ["public repository: the code will be visible to everyone"] }),
    preflight: async (i, ctx) => {
      const gh = client(ctx.creds);
      const login = await gh<{ login: string }>("GET", "/user").then((u) => u.login, () => null);
      if (!login) return ["The GitHub token is not valid."];
      const owner = i.owner ?? login;
      const exists = await gh("GET", `/repos/${owner}/${i.name}`).then(() => true, (err) => !(err instanceof GithubError && err.status === 404));
      return exists ? [`${owner}/${i.name} already exists (or cannot be checked). Pick another name, or connect the existing repository.`] : [];
    },
    summarize: (i) => `${i.owner ? `${i.owner}/` : ""}${i.name} (${i.private ? "private" : "public"})`,
    preview: (i) =>
      [
        "## Create a GitHub repository",
        `**Name:** \`${i.owner ? `${i.owner}/` : "(your account)/"}${i.name}\` · **Visibility:** ${i.private ? "private" : "**public**"}`,
        i.description ? `**Description:** ${i.description}` : "",
        "",
        "Initialized with a README on the default branch, so agents can open draft pull requests against it.",
        "> Undo: delete the repository on GitHub (Settings → Danger zone). The studio never deletes repositories.",
      ]
        .filter(Boolean)
        .join("\n"),
    rollback: (i) => `Delete ${i.owner ?? "(owner)"}/${i.name} on GitHub if it is not needed (the studio never deletes repositories).`,
    recordChange: (i, o) => ({ kind: "config", title: `Created repository ${o.fullName}`, summary: `${o.private ? "Private" : "Public"} repository with default branch ${o.defaultBranch}.`, refs: { repo: o.fullName, repoUrl: o.repoUrl } }),
    rateLimitPerHour: 3,
    mock: (i) => ({ repoUrl: `https://github.com/${i.owner ?? "simulated"}/${i.name}`, fullName: `${i.owner ?? "simulated"}/${i.name}`, defaultBranch: "main", private: i.private, simulated: true }),
    execute: async (i, ctx) => {
      const gh = client(ctx.creds);
      const body = { name: i.name, description: i.description ?? undefined, private: i.private, auto_init: true, has_wiki: false };
      let created: { full_name: string; html_url: string; default_branch: string; private: boolean };
      try {
        created = await gh("POST", i.owner ? `/orgs/${i.owner}/repos` : "/user/repos", body);
      } catch (err) {
        if (err instanceof GithubError && err.status === 403) {
          throw new Error("The GitHub token may not create repositories (it needs Administration: Read and write with access to all repositories, or a classic token with the repo scope). Create it on GitHub instead and connect it.");
        }
        if (err instanceof GithubError && err.status === 422) throw new Error(`GitHub refused the name: ${err.message.split(": ").slice(1).join(": ")}`);
        throw err;
      }
      return { repoUrl: created.html_url, fullName: created.full_name, defaultBranch: created.default_branch, private: created.private, simulated: false };
    },
  };

  const InitRepoInput = z.object({ repoUrl: RepoUrl, productName: z.string().min(1).max(120) });
  const InitRepoOutput = z.object({ defaultBranch: z.string(), commitSha: z.string(), simulated: z.boolean() });

  const initRepo: ToolDefinition<z.infer<typeof InitRepoInput>, z.infer<typeof InitRepoOutput>> = {
    id: "github.initialize_repository",
    integration: "github",
    title: "Initialize an empty repository",
    description: "Adds a README as the first commit of an empty repository, which creates its default branch.",
    category: "code",
    risk: "reversible",
    maxAutonomy: "always_ask",
    allowedRoles: [],
    input: InitRepoInput,
    output: InitRepoOutput,
    preflight: async (i, ctx) => {
      const repo = parseGithubRepo(i.repoUrl)!;
      const empty = await client(ctx.creds)("GET", `/repos/${repo.owner}/${repo.repo}/commits?per_page=1`).then(() => false, (err) => err instanceof GithubError && err.status === 409);
      return empty ? [] : ["The repository already has commits; nothing to initialize."];
    },
    summarize: (i) => `First commit (README) in ${i.repoUrl.replace("https://github.com/", "")}`,
    preview: (i) => `## Initialize ${i.repoUrl.replace("https://github.com/", "")}\n\nCommits a README.md as the first commit, which creates the default branch.\n\n> Undo: edit or delete README.md in a later commit.`,
    recordChange: (i, o) => ({ kind: "code", title: "Initialized the repository", summary: `First commit ${o.commitSha.slice(0, 7)} on ${o.defaultBranch}.`, refs: { repoUrl: i.repoUrl, commitSha: o.commitSha } }),
    rateLimitPerHour: 3,
    mock: () => ({ defaultBranch: "main", commitSha: "0".repeat(40), simulated: true }),
    execute: async (i, ctx) => {
      const repo = parseGithubRepo(i.repoUrl)!;
      const readme = `# ${i.productName}\n\nManaged with Venture Studio OS. Agents propose changes here as draft pull requests.\n`;
      const res = await client(ctx.creds)<{ commit: { sha: string } }>("PUT", `/repos/${repo.owner}/${repo.repo}/contents/README.md`, {
        message: "chore: initial commit",
        content: Buffer.from(readme, "utf8").toString("base64"),
      });
      const meta = await client(ctx.creds)<{ default_branch: string }>("GET", `/repos/${repo.owner}/${repo.repo}`);
      return { defaultBranch: meta.default_branch, commitSha: res.commit.sha, simulated: false };
    },
  };

  return [proposeChange as AnyToolDefinition, closePr, commentPr, getPr, mergePr, createRepo as AnyToolDefinition, initRepo as AnyToolDefinition];
}

export const githubIntegration: IntegrationDefinition = {
  id: "github",
  name: "GitHub",
  description: "Read product repositories and propose changes as draft pull requests.",
  livePhase: 5,
  credentials: [
    {
      key: "token",
      label: "Fine-grained personal access token",
      secret: true,
      required: true,
      env: "GITHUB_TOKEN",
      pattern: /^(ghp_|github_pat_|gho_|ghs_)/,
      help: "GitHub → Settings → Developer settings → Fine-grained tokens. Repository access: only the product repo(s). Permissions: Contents read/write, Pull requests read/write, Metadata read, Commit statuses read, Actions read (fine-grained tokens have no Checks permission; CI is read from Actions and statuses instead).",
    },
  ],
  defaultSettings: {},
  docsUrl: "https://docs.github.com/en/rest",
  healthCheck: async (creds) => {
    try {
      const user = await githubClient(creds.token)<{ login: string }>("GET", "/user");
      return { ok: true, detail: `Authenticated as ${user.login}` };
    } catch (err) {
      return { ok: false, detail: err instanceof GithubError ? `GitHub answered ${err.status}` : "GitHub unreachable" };
    }
  },
};
