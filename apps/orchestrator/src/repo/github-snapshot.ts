export interface RepoRef {
  owner: string;
  repo: string;
}

export interface CodebaseFile {
  path: string;
  content: string;
  truncated: boolean;
}

export interface CodebaseSnapshot {
  repoUrl: string;
  defaultBranch: string;
  commitSha: string;
  tree: string[];
  files: CodebaseFile[];
  omitted: number;
}

const SKIP = /(^|\/)(node_modules|\.git|dist|\.next|coverage)(\/|$)|(^|\/)(package-lock\.json|pnpm-lock\.yaml|yarn\.lock)$|\.(png|jpg|jpeg|gif|webp|ico|woff2?|pdf|lock)$/i;
const PREFERRED = /^(README\.md|package\.json|tsconfig\.json|next\.config\.[a-z]+|prisma\/schema\.prisma|src\/.*\.(ts|tsx))$/i;
const MAX_FILES = 12;
const MAX_FILE_CHARS = 12_000;
const MAX_TREE = 400;

export function parseGithubRepo(url: string | null | undefined): RepoRef | null {
  if (!url) return null;
  const match = /^https?:\/\/github\.com\/([^/\s]+)\/([^/\s#?]+)/i.exec(url.trim());
  if (!match?.[1] || !match[2]) return null;
  return { owner: match[1], repo: match[2].replace(/\.git$/, "") };
}

/** Picks a small set of real files: project entry points, then paths named in the work item. */
export function selectRepoPaths(paths: string[], hint: string): { chosen: string[]; omitted: number } {
  const files = paths.filter((p) => p && !SKIP.test(p) && !p.endsWith("/"));
  const hinted = new Set<string>();
  for (const path of files) {
    const base = path.split("/").pop() ?? path;
    if (base.length >= 4 && hint.includes(base)) hinted.add(path);
  }
  const preferred = files.filter((p) => PREFERRED.test(p) || hinted.has(p));
  const chosen = [...new Set(preferred)].slice(0, MAX_FILES);
  return { chosen, omitted: Math.max(0, files.length - chosen.length) };
}

export async function loadGithubSnapshot(repoUrl: string, hint = "", fetchImpl: typeof fetch = fetch, token?: string): Promise<CodebaseSnapshot | null> {
  const ref = parseGithubRepo(repoUrl);
  if (!ref) return null;
  // With a token, private repositories can be read too (read-only use of the same GitHub connection).
  const headers: Record<string, string> = { Accept: "application/vnd.github+json", "User-Agent": "venture-studio-os", ...(token ? { Authorization: `Bearer ${token}` } : {}) };
  const metaRes = await fetchImpl(`https://api.github.com/repos/${ref.owner}/${ref.repo}`, { headers });
  if (!metaRes.ok) return null;
  const meta = (await metaRes.json()) as { default_branch?: string };
  const branch = meta.default_branch ?? "main";
  const treeRes = await fetchImpl(`https://api.github.com/repos/${ref.owner}/${ref.repo}/git/trees/${branch}?recursive=1`, { headers });
  if (!treeRes.ok) return null;
  const treeBody = (await treeRes.json()) as { sha?: string; tree?: { path?: string; type?: string }[] };
  const paths = (treeBody.tree ?? []).filter((n) => n.type === "blob" && n.path).map((n) => n.path!);
  const { chosen, omitted } = selectRepoPaths(paths, hint);
  const files: CodebaseFile[] = [];
  for (const path of chosen) {
    const raw = await fetchImpl(`https://raw.githubusercontent.com/${ref.owner}/${ref.repo}/${branch}/${path}`, { headers });
    if (!raw.ok) continue;
    const text = await raw.text();
    files.push({ path, content: text.slice(0, MAX_FILE_CHARS), truncated: text.length > MAX_FILE_CHARS });
  }
  return {
    repoUrl,
    defaultBranch: branch,
    commitSha: treeBody.sha ?? "",
    tree: paths.filter((p) => !SKIP.test(p)).slice(0, MAX_TREE),
    files,
    omitted,
  };
}

export function renderCodebase(snapshot: CodebaseSnapshot): string {
  const tree = snapshot.tree.join("\n");
  const files = snapshot.files
    .map((f) => `<file path="${f.path}"${f.truncated ? ' truncated="true"' : ""}>\n${f.content}\n</file>`)
    .join("\n");
  return `Repository ${snapshot.repoUrl} @ ${snapshot.defaultBranch} (${snapshot.commitSha.slice(0, 12)}). ${snapshot.omitted} other files exist and were not inlined.\n<tree>\n${tree}\n</tree>\n${files}`;
}
