import { describe, expect, it } from "vitest";
import { classifyRevision, parseGithubRepoEvent, revisionStages } from "../../src/repo/revisions.js";
import { latestPush, summarizeCommits } from "../../src/repo/sync-head.js";
import { coalesce, reviewStages, revisionPolicy } from "../../src/repo/dispatch.js";
import { budgetPatches } from "../../src/repo/github-diff.js";
import { resolvePipeline } from "../../src/agents/registry.js";
import { revisionProfilePatch } from "../../src/agents/analyst/render.js";
import { OPTIFLOW_PROFILE } from "@vsos/db";

describe("repository revisions", () => {
  it("treats a commit the studio already recorded as covered", () => {
    expect(classifyRevision({ paths: ["src/api/users.ts"], message: "feat: add users", knownSha: true })).toEqual({
      source: "studio",
      classification: "covered",
    });
  });

  it("keeps tests, docs, and copy inside the current approvals", () => {
    expect(classifyRevision({ paths: ["src/api/users.test.ts", "README.md"], message: "fix a typo in the readme", knownSha: false }).classification).toBe("in_scope");
    expect(revisionStages("in_scope")).toBeNull();
  });

  it("sends product-scope files to the CPO only", () => {
    expect(classifyRevision({ paths: ["docs/prd.md"], message: "clarify the requirement", knownSha: false }).classification).toBe("contract_product");
    expect(revisionStages("contract_product")).toEqual(["cpo"]);
  });

  it("sends code and schema changes to the CTO and Dev", () => {
    expect(classifyRevision({ paths: ["src/api/users.ts", "prisma/schema.prisma"], message: "adjust the handler", knownSha: false }).classification).toBe("contract_code");
    expect(revisionStages("contract_code")).toEqual(["cto", "dev"]);
  });

  it("stops a blueprint conflict before any swarm starts", () => {
    const result = classifyRevision({ paths: ["src/api/users.ts"], message: "pivot to a new market", knownSha: false });
    expect(result).toEqual({ source: "external", classification: "blueprint" });
    expect(revisionStages("blueprint")).toBeNull();
  });

  it("lets an already-approved studio sha win over a pivot message", () => {
    expect(classifyRevision({ paths: ["src/a.ts"], message: "pivot to a new market", knownSha: true }).classification).toBe("covered");
  });

  it("parses a branch push and ignores a deleted branch", () => {
    const parsed = parseGithubRepoEvent("push", {
      ref: "refs/heads/main",
      before: "abc123",
      after: "def456",
      repository: { full_name: "acme/app" },
      commits: [{ message: "docs: readme", modified: ["README.md"] }],
    });
    expect(parsed).toMatchObject({ fullName: "acme/app", branch: "main", commitSha: "def456", beforeSha: "abc123", paths: ["README.md"], event: "push" });
    expect(parseGithubRepoEvent("push", { ref: "refs/heads/main", after: "0".repeat(40), repository: { full_name: "acme/app" } })).toBeNull();
    expect(parseGithubRepoEvent("push", { ref: "refs/tags/v1", after: "def456", repository: { full_name: "acme/app" } })).toBeNull();
  });

  it("reads the newest push from the repository event list", () => {
    const push = latestPush("acme/app", [
      { type: "WatchEvent" },
      { type: "PushEvent", payload: { ref: "refs/heads/main", head: "def456", before: "abc123", commits: [{ message: "feat: checkout" }] } },
    ]);
    expect(push).toMatchObject({ fullName: "acme/app", branch: "main", commitSha: "def456", beforeSha: "abc123", message: "feat: checkout" });
    expect(latestPush("acme/app", [{ type: "PushEvent", payload: { ref: "refs/tags/v1", head: "def456" } }])).toBeNull();
  });

  it("defaults the auto-analysis policy to asking, and rejects nonsense settings", () => {
    expect(revisionPolicy({})).toEqual({ mode: "ask", dailyCap: 3, costLimitUsd: 10 });
    expect(revisionPolicy({ revisions: { mode: "auto", dailyCap: 1 } })).toEqual({ mode: "auto", dailyCap: 1, costLimitUsd: 10 });
    expect(revisionPolicy({ revisions: { mode: "yolo" } }).mode).toBe("ask");
    expect(revisionPolicy({ revisions: { mode: "auto", dailyCap: 500 } })).toEqual({ mode: "ask", dailyCap: 3, costLimitUsd: 10 });
  });

  it("starts every review with the analyst, then CPO / CTO + Dev in pipeline order", () => {
    expect(reviewStages([{ classification: "contract_code" }])).toEqual(["analyst", "cto", "dev"]);
    expect(reviewStages([{ classification: "contract_product" }])).toEqual(["analyst", "cpo"]);
    expect(reviewStages([{ classification: "contract_code" }, { classification: "contract_product" }])).toEqual(["analyst", "cpo", "cto", "dev"]);
  });

  it("keeps the analyst out of default missions", () => {
    expect(resolvePipeline("build")).toEqual(["researcher", "cpo", "cdo", "cto", "dev", "devops"]);
    expect(resolvePipeline("build", ["dev", "analyst"])).toEqual(["analyst", "dev"]);
  });

  it("applies an approved analysis to the profile exactly once", () => {
    const profile = { ...OPTIFLOW_PROFILE, currentCapabilities: ["A", "B"], knownGaps: ["G1", "G2"] };
    const analysis = {
      range: { branch: "main", fromSha: "a".repeat(40), toSha: "b".repeat(40), commitCount: 1 },
      capabilityUpdates: { added: [{ capability: "C", changeIds: ["chg-1"] }], updated: [{ before: "B", after: "B2", changeIds: ["chg-1"] }], removed: [{ capability: "A", reason: "gone", changeIds: ["chg-1"] }] },
      gapUpdates: { resolved: [{ gap: "G1", confidence: "high", changeIds: ["chg-1"] }], added: [{ gap: "G3", severity: "medium", changeIds: ["chg-1"] }] },
    } as never;
    const first = revisionProfilePatch(analysis, profile)!;
    expect(first.patch).toEqual({ currentCapabilities: ["B2", "C"], knownGaps: ["G2", "G3"] });
    expect(revisionProfilePatch(analysis, { ...profile, ...first.patch })).toBeNull();
  });

  it("gives schema and source patches priority over lock files in the analyst's budget", () => {
    const { files, truncated } = budgetPatches(
      [
        { filename: "pnpm-lock.yaml", patch: "x".repeat(5_000) },
        { filename: "src/a.ts", patch: "y".repeat(400) },
        { filename: "prisma/schema.prisma", patch: "z".repeat(400) },
      ],
      700,
    );
    expect(files.map((f) => f.path)).toEqual(["pnpm-lock.yaml", "src/a.ts", "prisma/schema.prisma"]);
    expect(files[0]!.patch).toBeNull();
    expect(files[2]!.patch).toBe("z".repeat(400));
    expect(files[1]!.patch!.startsWith("y".repeat(300))).toBe(true);
    expect(truncated).toBe(true);
  });

  it("folds several pushes into one review of the newest tip", () => {
    const row = (sha: string, paths: string[], before: string | null) =>
      ({ id: sha, commitSha: sha.repeat(40), beforeSha: before, branch: "main", changedPaths: paths, commitMessage: `feat ${sha}`, classification: "contract_code" }) as never;
    const c = coalesce([row("a", ["src/x.ts"], "0base"), row("b", ["src/x.ts", "src/y.ts"], "a".repeat(40))]);
    expect(c.latest.commitSha).toBe("b".repeat(40));
    expect(c.beforeSha).toBe("0base");
    expect(c.paths).toEqual(["src/x.ts", "src/y.ts"]);
    expect(c.commits).toHaveLength(2);
    expect(c.messages).toContain("feat a");
  });

  it("summarizes a compared range one commit per line", () => {
    expect(
      summarizeCommits([
        { sha: "21cd7e0aaaa", commit: { message: "Add AGENTS.md\n\nlong body" } },
        { sha: "e4883f1bbbb", commit: { message: "Update .gitignore" } },
      ]),
    ).toBe("21cd7e0 Add AGENTS.md\ne4883f1 Update .gitignore");
  });

  it("parses new commits on an open pull request", () => {
    const parsed = parseGithubRepoEvent("pull_request", {
      action: "synchronize",
      repository: { full_name: "acme/app" },
      pull_request: { title: "feat: users", head: { ref: "feat/users", sha: "abc999" } },
    });
    expect(parsed).toMatchObject({ branch: "feat/users", commitSha: "abc999", event: "pull_request", paths: [] });
    expect(classifyRevision({ paths: parsed!.paths, message: parsed!.message, knownSha: false }).classification).toBe("contract_code");
  });
});
