import type { RevisionContext } from "../agents/types.js";
import { parseGithubRepo } from "./github-snapshot.js";

/** Characters of patch text given to the analyst. Paths and line counts are always complete. */
export const PATCH_BUDGET = 90_000;
const PER_FILE = 6_000;
const LOW_VALUE = /(^|\/)(pnpm-lock\.yaml|package-lock\.json|yarn\.lock|bun\.lockb?)$|\.(min\.(js|css)|map|snap|svg|png|jpe?g|gif|ico|woff2?|lock)$|(^|\/)(dist|build|\.next|generated|__generated__)\//i;

interface CompareFile {
  filename?: string;
  status?: string;
  additions?: number;
  deletions?: number;
  patch?: string;
}

/**
 * Fit patches into the budget: schema, API and source files first, low-value files (lock files, assets, build
 * output) last; each patch is capped so one huge file cannot crowd out the rest.
 */
export function budgetPatches(files: CompareFile[], budget = PATCH_BUDGET): { files: RevisionContext["files"]; truncated: boolean } {
  const rank = (f: CompareFile) => {
    const p = f.filename ?? "";
    if (LOW_VALUE.test(p)) return 3;
    if (/schema\.(prisma|sql|ts)$|migrations?\//i.test(p)) return 0;
    if (/\.(md|txt)$/i.test(p)) return 2;
    return 1;
  };
  const order = files.map((f, i) => ({ f, i })).sort((a, b) => rank(a.f) - rank(b.f) || a.i - b.i);
  let left = budget;
  let truncated = false;
  const patches = new Map<number, string | null>();
  for (const { f, i } of order) {
    const raw = f.patch ?? null;
    if (raw === null) {
      patches.set(i, null);
      continue;
    }
    if (rank(f) === 3 || left <= 200) {
      patches.set(i, null);
      truncated = true;
      continue;
    }
    let patch = raw.length > PER_FILE ? `${raw.slice(0, PER_FILE)}\n… (${raw.length - PER_FILE} more characters)` : raw;
    if (patch.length > left) patch = `${patch.slice(0, left)}\n… (cut to fit)`;
    if (patch !== raw) truncated = true;
    left -= patch.length;
    patches.set(i, patch);
  }
  return {
    files: files.map((f, i) => ({ path: f.filename ?? "", status: f.status ?? "modified", additions: f.additions ?? 0, deletions: f.deletions ?? 0, patch: patches.get(i) ?? null })),
    truncated,
  };
}

/** The range between two commits as the analyst reads it. Null when the repository cannot be read. */
export async function loadRevisionDiff(
  repoUrl: string,
  range: { branch: string; fromSha: string | null; toSha: string },
  fetchImpl: typeof fetch = fetch,
  token?: string,
): Promise<Omit<RevisionContext, "approvals"> | null> {
  const repo = parseGithubRepo(repoUrl);
  if (!repo) return null;
  const headers: Record<string, string> = {
    Accept: "application/vnd.github+json",
    "User-Agent": "venture-studio-os",
    "X-GitHub-Api-Version": "2022-11-28",
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
  const api = `https://api.github.com/repos/${repo.owner}/${repo.repo}`;
  const path = range.fromSha ? `/compare/${range.fromSha}...${range.toSha}` : `/commits/${range.toSha}`;
  const res = await fetchImpl(`${api}${path}`, { headers, signal: AbortSignal.timeout(15_000) });
  if (!res.ok) return null;
  const body = (await res.json()) as { commits?: Array<{ sha: string; commit?: { message?: string } }>; files?: CompareFile[]; sha?: string; commit?: { message?: string } };
  const commits = body.commits ?? (body.sha ? [{ sha: body.sha, commit: body.commit }] : []);
  const { files, truncated } = budgetPatches((body.files ?? []).slice(0, 300));
  return {
    branch: range.branch,
    fromSha: range.fromSha,
    toSha: range.toSha,
    commits: commits.map((c) => ({ sha: c.sha, message: (c.commit?.message ?? "").slice(0, 1_000) })),
    files,
    truncated: truncated || (body.files?.length ?? 0) > 300,
  };
}
