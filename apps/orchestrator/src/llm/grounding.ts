import type { WebSource } from "./types.js";

const REDIRECT = /^https:\/\/vertexaisearch\.cloud\.google\.com\/grounding-api-redirect\//;

export const isGroundingRedirect = (url: string) => REDIRECT.test(url);

/**
 * Google Search grounding returns opaque redirect links instead of the pages it read. Agents must cite sources
 * exactly (validated), and long opaque links get mangled; the CEO also needs to see where evidence came from.
 * One HEAD request per link (no body downloaded) resolves each to the real page. Unresolvable links are kept as-is.
 * Sources that resolve to the same page are merged.
 */
export async function resolveGroundingUrls(sources: WebSource[], fetchImpl: typeof fetch = fetch): Promise<WebSource[]> {
  if (!sources.some((s) => isGroundingRedirect(s.url))) return sources;
  const resolved = await Promise.all(
    sources.map(async (s) => {
      if (!isGroundingRedirect(s.url)) return s;
      try {
        const res = await fetchImpl(s.url, { method: "HEAD", redirect: "manual", signal: AbortSignal.timeout(8_000) });
        const location = res.headers.get("location");
        return location && /^https?:\/\//.test(location) ? { ...s, url: location } : s;
      } catch {
        return s;
      }
    }),
  );
  const byUrl = new Map<string, WebSource>();
  for (const s of resolved) if (!byUrl.has(s.url)) byUrl.set(s.url, s);
  return [...byUrl.values()];
}
