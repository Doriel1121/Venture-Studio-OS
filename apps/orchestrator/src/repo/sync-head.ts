import { and, asc, eq, inArray } from "drizzle-orm";
import { approvals, type Database } from "@vsos/db";
import { parseGithubRepo } from "./github-snapshot.js";
import { CODE_BOUND_APPROVALS, ingestRepoEvent, type RepoEvent, type RevisionRunCreator } from "./revisions.js";
import type { EventBus } from "../services/events.js";

const ZERO = /^0+$/;

export interface HeadSyncTarget {
  id: string;
  repoUrl: string | null;
  headSha: string | null;
}

/** The newest PushEvent on a repository, or null when the payload has none. */
export function latestPush(fullName: string, events: unknown): Omit<RepoEvent, "paths"> | null {
  if (!Array.isArray(events)) return null;
  for (const item of events) {
    if (!item || typeof item !== "object") continue;
    const event = item as { type?: string; payload?: { ref?: string; head?: string; before?: string; commits?: Array<{ message?: string }> } };
    if (event.type !== "PushEvent") continue;
    const ref = event.payload?.ref ?? "";
    const sha = event.payload?.head ?? "";
    if (!ref.startsWith("refs/heads/") || !sha || ZERO.test(sha)) continue;
    const before = event.payload?.before;
    const message = (event.payload?.commits ?? []).map((commit) => commit.message).filter((line): line is string => !!line).join("\n");
    return {
      fullName,
      branch: ref.slice("refs/heads/".length),
      commitSha: sha,
      beforeSha: before && !ZERO.test(before) ? before : null,
      message: message.slice(0, 2_000),
      event: "push",
    };
  }
  return null;
}

interface CompareBody {
  commits?: Array<{ sha: string; commit?: { message?: string } }>;
  files?: Array<{ filename?: string }>;
}

/** One line per commit ("abc1234 subject"), newest last, as the classifier and the reviewers read it. */
export function summarizeCommits(commits: CompareBody["commits"]): string {
  return (commits ?? [])
    .map((c) => `${c.sha.slice(0, 7)} ${(c.commit?.message ?? "").split("\n")[0]}`.trim())
    .join("\n")
    .slice(0, 2_000);
}

/**
 * Read the tip of the tracked branch and, when it moved, record the whole range since the last SHA the studio saw.
 * The first time a venture is synced there is no SHA on record, so the baseline is the commit that was on the branch
 * when its oldest code-bound approval was made: everything merged since then is what those approvals never saw.
 */
export async function syncProductHead(
  deps: { db: Database; runs: RevisionRunCreator; events: EventBus; fetchImpl?: typeof fetch; log?: { warn: (obj: object, msg: string) => void } },
  product: HeadSyncTarget,
  token: string | undefined,
): Promise<void> {
  const repo = parseGithubRepo(product.repoUrl);
  if (!repo) return;
  const fetchImpl = deps.fetchImpl ?? fetch;
  const headers: Record<string, string> = {
    Accept: "application/vnd.github+json",
    "User-Agent": "venture-studio-os",
    "X-GitHub-Api-Version": "2022-11-28",
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
  const fullName = `${repo.owner}/${repo.repo}`;
  const api = `https://api.github.com/repos/${repo.owner}/${repo.repo}`;
  const get = async <T,>(path: string): Promise<T | null> => {
    const res = await fetchImpl(`${api}${path}`, { headers, signal: AbortSignal.timeout(10_000) });
    return res.ok ? ((await res.json()) as T) : null;
  };
  try {
    // Always the default branch: feature branches reach the studio as pull requests (webhook), not as the product's head.
    const meta = await get<{ default_branch?: string }>("");
    if (!meta) {
      deps.log?.warn({ repo: fullName }, "could not read the product repository");
      return;
    }
    const branch = meta.default_branch ?? "main";
    const tip = await get<{ sha?: string; commit?: { message?: string } }>(`/commits/${encodeURIComponent(branch)}`);
    if (!tip?.sha || tip.sha === product.headSha) return;

    const base = product.headSha ?? (await baselineSha(deps.db, product.id, branch, get));
    let message = tip.commit?.message ?? "";
    let paths: string[] = [];
    const range = base && base !== tip.sha ? await get<CompareBody>(`/compare/${base}...${tip.sha}`) : null;
    if (range) {
      message = summarizeCommits(range.commits) || message;
      paths = (range.files ?? []).map((f) => f.filename).filter((p): p is string => !!p);
    } else {
      const detail = await get<CompareBody>(`/commits/${tip.sha}`);
      paths = (detail?.files ?? []).map((f) => f.filename).filter((p): p is string => !!p);
    }
    await ingestRepoEvent(deps, { fullName, branch, commitSha: tip.sha, beforeSha: base, message: message.slice(0, 2_000), paths: paths.slice(0, 300), event: "push" });
  } catch (err) {
    deps.log?.warn({ err, repo: fullName }, "repository head sync failed");
  }
}

async function baselineSha(db: Database, productId: string, branch: string, get: <T>(path: string) => Promise<T | null>): Promise<string | null> {
  const [oldest] = await db
    .select({ createdAt: approvals.createdAt })
    .from(approvals)
    .where(and(eq(approvals.productId, productId), inArray(approvals.type, [...CODE_BOUND_APPROVALS])))
    .orderBy(asc(approvals.createdAt))
    .limit(1);
  if (!oldest) return null;
  const before = await get<Array<{ sha: string }>>(`/commits?sha=${encodeURIComponent(branch)}&until=${oldest.createdAt.toISOString()}&per_page=1`);
  return before?.[0]?.sha ?? null;
}
