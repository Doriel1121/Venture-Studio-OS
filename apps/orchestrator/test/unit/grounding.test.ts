import { describe, expect, it } from "vitest";
import { resolveGroundingUrls } from "../../src/llm/grounding.js";

const redirect = (n: number) => `https://vertexaisearch.cloud.google.com/grounding-api-redirect/ABC${n}`;

describe("grounding links", () => {
  it("resolves Google grounding redirects to the real pages, merges duplicates and keeps what cannot be resolved", async () => {
    const targets: Record<string, string | null> = { [redirect(1)]: "https://vwo.com/blog/ab-testing", [redirect(2)]: "https://vwo.com/blog/ab-testing", [redirect(3)]: null };
    const fake = (async (url: string) => new Response(null, { status: targets[url] ? 302 : 404, headers: targets[url] ? { location: targets[url]! } : {} })) as unknown as typeof fetch;
    const out = await resolveGroundingUrls(
      [
        { url: redirect(1), title: "VWO", quote: "a" },
        { url: redirect(2), title: "VWO again", quote: "b" },
        { url: redirect(3), title: "Gone", quote: "c" },
        { url: "https://example.org/direct", title: null, quote: "d" },
      ],
      fake,
    );
    expect(out.map((s) => s.url)).toEqual(["https://vwo.com/blog/ab-testing", redirect(3), "https://example.org/direct"]);
  });
});