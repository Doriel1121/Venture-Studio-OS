import { githubClient } from "../integrations/github.js";
import { parseGithubRepo } from "../repo/github-snapshot.js";
import { PreviewProfileSchema, RESERVED_ENV, type PreviewProfile } from "./profile.js";

export interface PreviewCandidate {
  workingDirectory: string;
  name: string;
  framework: string;
  profile: PreviewProfile;
  notes: string[];
  score: number;
}

interface PackageJson {
  name?: string;
  private?: boolean;
  scripts?: Record<string, string>;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  workspaces?: unknown;
  prisma?: { seed?: string; schema?: string };
}

type Framework = { id: string; label: string; port: number; start: (port: number) => string; env?: Record<string, string> };

/** Dev servers that must be told to listen on all interfaces, or the published port shows nothing. */
const FRAMEWORKS: Array<{ dep: string; fw: Framework }> = [
  { dep: "next", fw: { id: "next", label: "Next.js", port: 3000, start: (p) => `npx next dev -H 0.0.0.0 -p ${p}` } },
  { dep: "nuxt", fw: { id: "nuxt", label: "Nuxt", port: 3000, start: (p) => `npx nuxi dev --host 0.0.0.0 --port ${p}` } },
  { dep: "astro", fw: { id: "astro", label: "Astro", port: 4321, start: (p) => `npx astro dev --host 0.0.0.0 --port ${p}` } },
  { dep: "@sveltejs/kit", fw: { id: "sveltekit", label: "SvelteKit", port: 5173, start: (p) => `npx vite dev --host 0.0.0.0 --port ${p} --strictPort` } },
  { dep: "@angular/core", fw: { id: "angular", label: "Angular", port: 4200, start: (p) => `npx ng serve --host 0.0.0.0 --port ${p}` } },
  { dep: "react-scripts", fw: { id: "cra", label: "Create React App", port: 3000, start: () => "npx react-scripts start", env: { BROWSER: "none" } } },
  { dep: "vite", fw: { id: "vite", label: "Vite", port: 5173, start: (p) => `npx vite --host 0.0.0.0 --port ${p} --strictPort` } },
];
const SERVERS = ["express", "fastify", "koa", "@nestjs/core", "hono", "@hapi/hapi"];

const deps = (pkg: PackageJson) => ({ ...(pkg.dependencies ?? {}), ...(pkg.devDependencies ?? {}) });
const dirOf = (path: string) => (path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : ".");
const LOCKS: Array<[string, string]> = [
  ["pnpm-lock.yaml", "pnpm install --frozen-lockfile"],
  ["yarn.lock", "yarn install --frozen-lockfile"],
  ["package-lock.json", "npm ci"],
  ["bun.lockb", "bun install --frozen-lockfile"],
];
const LOOKS_SECRET = /(secret|token|password|passwd|private|api[_-]?key|dsn|credential)/i;

/** Parses KEY=value lines of a .env.example (comments and quotes handled; values that look sensitive are blanked). */
export function parseEnvExample(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*(?:export\s+)?([A-Z_][A-Z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (!m?.[1]) continue;
    let value = (m[2] ?? "").replace(/\s+#.*$/, "").trim().replace(/^(['"])(.*)\1$/, "$2");
    if (LOOKS_SECRET.test(m[1]) && value && !/^(test|dummy|changeme|x+|your[-_].*|<.*>)$/i.test(value)) value = "";
    out[m[1]] = value.slice(0, 500);
  }
  return out;
}

/** Scores and describes one package.json as a preview candidate. Pure, for tests. */
export function candidateFrom(input: {
  path: string;
  pkg: PackageJson;
  rootPkg: PackageJson | null;
  paths: Set<string>;
  envExample: Record<string, string> | null;
  prismaProvider: string | null;
}): PreviewCandidate | null {
  const { pkg, paths } = input;
  const wd = dirOf(input.path);
  const all = { ...deps(input.rootPkg ?? {}), ...deps(pkg) };
  const scripts = pkg.scripts ?? {};
  const hit = FRAMEWORKS.find((f) => f.dep in deps(pkg));
  const isServer = SERVERS.some((s) => s in deps(pkg));
  if (!hit && !isServer && !scripts.dev && !scripts.start) return null;

  // Install where the lockfile / workspace root is: nearest ancestor with a lockfile, else the app folder.
  const ancestors = wd === "." ? ["."] : [wd, ...wd.split("/").map((_, i, a) => a.slice(0, a.length - 1 - i).join("/") || ".")];
  let installDirectory = wd;
  let installCommand: string | null = null;
  for (const dir of ancestors) {
    const lock = LOCKS.find(([file]) => paths.has(dir === "." ? file : `${dir}/${file}`));
    if (lock) {
      installDirectory = dir;
      installCommand = lock[1];
      break;
    }
  }
  const notes: string[] = [];
  if (!installCommand) notes.push("No lockfile found: dependencies install with `npm install` (versions may drift).");

  const port = hit?.fw.port ?? 3000;
  let startCommand: string;
  if (hit) startCommand = hit.fw.start(port);
  else if (scripts.dev) startCommand = "npm run dev";
  else startCommand = "npm start";
  if (!hit) notes.push("Unknown framework: the app must listen on 0.0.0.0 and the PORT environment variable.");

  const env: Record<string, string> = { ...(hit?.fw.env ?? {}) };
  for (const [k, v] of Object.entries(input.envExample ?? {})) if (!(RESERVED_ENV as readonly string[]).includes(k)) env[k] = v;
  const blanks = Object.entries(env).filter(([, v]) => v === "").map(([k]) => k);
  if (blanks.length) notes.push(`Fill test values for: ${blanks.slice(0, 8).join(", ")}${blanks.length > 8 ? " …" : ""}.`);

  const setupCommands: string[] = [];
  let seedCommand: string | null = null;
  let database: "none" | "postgres" = "none";
  if ("prisma" in all || "@prisma/client" in all) {
    setupCommands.push("npx prisma generate");
    const hasMigrations = [...paths].some((p) => p.startsWith(wd === "." ? "prisma/migrations/" : `${wd}/prisma/migrations/`) || p.startsWith("prisma/migrations/"));
    if (input.prismaProvider === "postgresql" || input.prismaProvider === null) {
      database = "postgres";
      setupCommands.push(hasMigrations ? "npx prisma migrate deploy" : "npx prisma db push --skip-generate");
      notes.push("Prisma detected: a throwaway Postgres runs next to the app (DATABASE_URL is set automatically).");
    } else if (input.prismaProvider === "sqlite") {
      setupCommands.push("npx prisma db push --skip-generate");
      notes.push("Prisma with SQLite: the database file is created inside the preview.");
    } else {
      notes.push(`Prisma provider "${input.prismaProvider}" is not provided by previews; set DATABASE_URL to a test database.`);
    }
    if (pkg.prisma?.seed || input.rootPkg?.prisma?.seed) seedCommand = "npx prisma db seed";
  } else if ("drizzle-orm" in all || "pg" in all || "postgres" in all) {
    database = "postgres";
    notes.push("A Postgres client was found: a throwaway Postgres runs next to the app. Add the migration command under setup if the app needs one.");
  }
  if (!seedCommand && (scripts.seed || scripts["db:seed"])) seedCommand = `npm run ${scripts.seed ? "seed" : "db:seed"}`;

  // Apps under apps/ or the root first; libraries under packages/ last.
  let score = hit ? 50 : isServer ? 30 : 10;
  if (/^(apps|web|frontend|site|dashboard)(\/|$)/.test(wd) || wd === ".") score += 20;
  if (/^(packages|libs|tooling|examples?)\//.test(wd)) score -= 30;
  if (scripts.dev) score += 5;

  const profile = PreviewProfileSchema.parse({
    workingDirectory: wd,
    installDirectory,
    installCommand,
    setupCommands,
    seedCommand,
    startCommand,
    port,
    database,
    env,
    detected: { framework: hit?.fw.label ?? (isServer ? "Node server" : "Node app"), notes },
  });
  return { workingDirectory: wd, name: pkg.name ?? (wd === "." ? "(root)" : wd), framework: profile.detected!.framework, profile, notes, score };
}

/** Reads the repository (tree + package.json / .env.example / prisma schema) and returns runnable apps, best first. */
export async function detectPreviewCandidates(repoUrl: string, token: string | undefined, fetchImpl: typeof fetch = fetch, branch?: string): Promise<{ candidates: PreviewCandidate[]; truncated: boolean; defaultBranch: string; ref: string }> {
  const ref = parseGithubRepo(repoUrl);
  if (!ref) throw new Error("Not a GitHub repository URL");
  const gh = githubClient(token, fetchImpl);
  const base = `/repos/${ref.owner}/${ref.repo}`;
  const meta = await gh<{ default_branch: string }>("GET", base);
  const gitRef = branch ?? meta.default_branch;
  const tree = await gh<{ tree: Array<{ path: string; type: string }>; truncated: boolean }>("GET", `${base}/git/trees/${encodeURIComponent(gitRef)}?recursive=1`);
  const files = tree.tree.filter((t) => t.type === "blob" && !/(^|\/)node_modules\//.test(t.path)).map((t) => t.path);
  const paths = new Set(files);
  const read = async (path: string) => {
    const f = await gh<{ content?: string; encoding?: string }>("GET", `${base}/contents/${path.split("/").map(encodeURIComponent).join("/")}?ref=${encodeURIComponent(gitRef)}`).catch(() => null);
    return f?.content ? Buffer.from(f.content, "base64").toString("utf8") : null;
  };
  const json = async (path: string) => {
    const t = await read(path);
    try {
      return t ? (JSON.parse(t) as PackageJson) : null;
    } catch {
      return null;
    }
  };
  const pkgPaths = files.filter((p) => /(^|\/)package\.json$/.test(p) && p.split("/").length <= 4).slice(0, 15);
  const rootPkg = paths.has("package.json") ? await json("package.json") : null;
  const candidates: PreviewCandidate[] = [];
  for (const path of pkgPaths) {
    const pkg = path === "package.json" ? rootPkg : await json(path);
    if (!pkg) continue;
    const wd = dirOf(path);
    const envPath = [".env.example", ".env.sample", ".env.template"].map((n) => (wd === "." ? n : `${wd}/${n}`)).find((p) => paths.has(p)) ?? [".env.example", ".env.sample"].find((p) => paths.has(p));
    const schemaPath = [wd === "." ? "prisma/schema.prisma" : `${wd}/prisma/schema.prisma`, "prisma/schema.prisma"].find((p) => paths.has(p));
    const schema = schemaPath ? await read(schemaPath) : null;
    const provider = schema ? (/datasource\s+\w+\s*\{[^}]*provider\s*=\s*"([^"]+)"/s.exec(schema)?.[1] ?? null) : null;
    const c = candidateFrom({ path, pkg, rootPkg, paths, envExample: envPath ? parseEnvExample((await read(envPath)) ?? "") : null, prismaProvider: provider });
    if (c) candidates.push(c);
  }
  candidates.sort((a, b) => b.score - a.score);
  return { candidates, truncated: tree.truncated, defaultBranch: meta.default_branch, ref: gitRef };
}
