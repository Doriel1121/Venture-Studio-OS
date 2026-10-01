/**
 * Accepts every way people paste a GitHub repository and returns the canonical https URL, or null.
 *   https://github.com/o/r  ·  https://github.com/o/r.git  ·  https://github.com/o/r/tree/main/src  ·  github.com/o/r
 *   git@github.com:o/r.git  ·  ssh://git@github.com/o/r.git  ·  o/r
 */
export function normalizeRepoUrl(input: string | null | undefined): string | null {
  const raw = (input ?? "").trim();
  if (!raw) return null;
  const patterns = [
    /^(?:https?:\/\/)?(?:www\.)?github\.com\/([A-Za-z0-9-]{1,39})\/([A-Za-z0-9._-]{1,100})(?:[/?#].*)?$/i,
    /^git@github\.com:([A-Za-z0-9-]{1,39})\/([A-Za-z0-9._-]{1,100})$/i,
    /^ssh:\/\/git@github\.com\/([A-Za-z0-9-]{1,39})\/([A-Za-z0-9._-]{1,100})$/i,
    /^([A-Za-z0-9-]{1,39})\/([A-Za-z0-9._-]{1,100})$/,
  ];
  for (const re of patterns) {
    const m = re.exec(raw);
    if (!m?.[1] || !m[2]) continue;
    const repo = m[2].replace(/\.git$/i, "");
    if (!repo || repo === "." || repo === "..") return null;
    return `https://github.com/${m[1]}/${repo}`;
  }
  return null;
}

/** GitHub repository names: letters, digits, '.', '-', '_' (max 100). A slug is derived for suggestions. */
export const REPO_NAME = /^[A-Za-z0-9._-]{1,100}$/;

export function suggestRepoName(name: string): string {
  const slug = name
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^[-.]+|[-.]+$/g, "")
    .slice(0, 100);
  return slug || "new-venture";
}

/** The GitHub "new repository" page, pre-filled (used when the token may not create repositories). */
export function githubNewRepoUrl(input: { owner?: string | null; name: string; description?: string | null; private: boolean }): string {
  const q = new URLSearchParams({ name: input.name, visibility: input.private ? "private" : "public" });
  if (input.owner) q.set("owner", input.owner);
  if (input.description) q.set("description", input.description.slice(0, 350));
  return `https://github.com/new?${q.toString()}`;
}
