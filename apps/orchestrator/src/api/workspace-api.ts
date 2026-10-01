import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { Container } from "../container.js";
import { dockerAvailable } from "../integrations/sandbox.js";
import { dispatchIncident } from "../heal/dispatch.js";
import { eq } from "drizzle-orm";
import { products } from "@vsos/db";
import { AppError, NotFoundError } from "../errors.js";
import { figmaClient, figmaFileKey } from "../integrations/catalog/figma-live.js";
import { vercelReadiness } from "../integrations/catalog/vercel-live.js";
import { parseGithubRepo } from "../repo/github-snapshot.js";

const Id = z.object({ id: z.string().uuid() });

/** A venture's repository (verify / connect / create / initialize) and its local playground previews. */
export function registerWorkspaceRoutes(app: FastifyInstance, c: Container) {
  // ─── Repository ─────────────────────────────────────────────────────────────
  app.get("/products/:id/repo", async (req) => c.repos.setup(Id.parse(req.params).id));

  app.post("/products/:id/repo/verify", async (req) => {
    const { repoUrl } = z.object({ repoUrl: z.string().min(3).max(300) }).parse(req.body);
    return c.repos.verify(Id.parse(req.params).id, repoUrl);
  });

  app.put("/products/:id/repo", async (req) => {
    const body = z.object({ repoUrl: z.string().min(3).max(300), force: z.boolean().default(false) }).parse(req.body);
    return c.repos.connect(Id.parse(req.params).id, body.repoUrl, { force: body.force });
  });

  app.delete("/products/:id/repo", async (req, reply) => {
    await c.repos.disconnect(Id.parse(req.params).id);
    return reply.code(204).send();
  });

  app.post("/products/:id/repo/create", async (req) => {
    const body = z
      .object({ owner: z.string().max(39).nullable().default(null), name: z.string().min(1).max(100), description: z.string().max(350).nullable().default(null), private: z.boolean().default(true) })
      .parse(req.body);
    return c.repos.create(Id.parse(req.params).id, body);
  });

  app.post("/products/:id/repo/initialize", async (req) => c.repos.initialize(Id.parse(req.params).id));

  // ─── Design source (Figma) and cloud previews (Vercel) ───────────────────────
  const productRow = async (id: string) => {
    const [p] = await c.db.select().from(products).where(eq(products.id, id));
    if (!p) throw new NotFoundError("Product", id);
    return p;
  };

  app.get("/products/:id/figma", async (req) => {
    const p = await productRow(Id.parse(req.params).id);
    const conn = await c.connections.resolve(c.tools.integration("figma"), p.id).catch(() => null);
    return { connected: !!conn?.creds.token, settings: (p.settings as { figma?: unknown }).figma ?? null };
  });

  /** Link (or unlink) the venture's Figma file. The file is opened once to verify the token can read it. */
  app.put("/products/:id/figma", async (req) => {
    const p = await productRow(Id.parse(req.params).id);
    const body = z.object({ fileUrl: z.string().max(400).nullable(), source: z.enum(["styles", "variables"]).default("styles"), pushTokens: z.boolean().default(false) }).parse(req.body);
    const settings = { ...(p.settings as Record<string, unknown>) };
    if (!body.fileUrl) {
      delete settings.figma;
      await c.db.update(products).set({ settings }).where(eq(products.id, p.id));
      return { settings: null };
    }
    const fileKey = figmaFileKey(body.fileUrl);
    if (!fileKey) throw new AppError("That is not a Figma file link (figma.com/design/<key>/…).", "validation_error", 400);
    const conn = await c.connections.resolve(c.tools.integration("figma"), p.id).catch(() => null);
    if (!conn?.creds.token) throw new AppError("Figma is not connected. Add FIGMA_TOKEN to .env (or Integrations → Figma).", "not_connected", 409);
    const file = await figmaClient(conn.creds)<{ name: string }>("GET", `/v1/files/${fileKey}?depth=1`).catch((err: unknown) => {
      throw new AppError(err instanceof Error ? err.message : "The Figma file could not be opened.", "figma_unreachable", 409);
    });
    settings.figma = { fileKey, fileName: file.name, fileUrl: body.fileUrl, source: body.source, pushTokens: body.pushTokens };
    await c.db.update(products).set({ settings }).where(eq(products.id, p.id));
    await c.events.emit({ productId: p.id, type: "figma.linked", message: `Figma file linked: ${file.name}${body.pushTokens ? " (pushing approved tokens enabled)" : ""}`, data: { fileKey } });
    return { settings: settings.figma };
  });

  /** Whether cloud previews will work: project, repository link, and the Preview environment variables the app needs. */
  app.get("/products/:id/vercel", async (req) => {
    const p = await productRow(Id.parse(req.params).id);
    const conn = await c.connections.resolve(c.tools.integration("vercel"), p.id).catch(() => null);
    const repo = parseGithubRepo(p.repoUrl);
    const profile = await c.previews.profile(p.id);
    // Only what the studio cannot provide: profile variables without a test value. DATABASE_URL comes from Neon.
    const required = Object.entries(profile?.env ?? {}).filter(([k, v]) => v === "" && k !== "DATABASE_URL").map(([k]) => k);
    const neon = await c.connections.resolve(c.tools.integration("neon"), p.id).catch(() => null);
    const projectName = (p.slug.toLowerCase().replace(/[^a-z0-9._-]+/g, "-").replace(/^[^a-z0-9]+/, "") || "product").slice(0, 100);
    return vercelReadiness(conn?.creds ?? {}, projectName, repo ? `${repo.owner}/${repo.repo}` : null, required, fetch, { needed: profile?.database === "postgres", neonConnected: Boolean(neon?.creds.apiKey) });
  });

  // ─── Previews ───────────────────────────────────────────────────────────────
  app.get("/products/:id/preview", async (req) => {
    const { id } = Id.parse(req.params);
    const [profile, list, docker, ks] = await Promise.all([c.previews.profile(id), c.previews.list(id), dockerAvailable(), c.killSwitch.state()]);
    return { profile, previews: list, dockerAvailable: docker, killSwitch: ks.engaged };
  });

  app.get("/products/:id/preview/sources", async (req) => c.previews.sources(Id.parse(req.params).id));
  app.post("/products/:id/preview/detect", async (req) => c.previews.detect(Id.parse(req.params).id));
  app.put("/products/:id/preview/profile", async (req) => c.previews.saveProfile(Id.parse(req.params).id, req.body));

  app.post("/products/:id/previews", async (req, reply) => {
    const body = z
      .object({
        source: z.discriminatedUnion("kind", [
          z.object({ kind: z.literal("branch"), ref: z.string().min(1).max(200) }),
          z.object({ kind: z.literal("pull_request"), ref: z.string().min(1).max(10) }),
          z.object({ kind: z.literal("change_set"), ref: z.string().min(1).max(80) }),
        ]),
        acknowledgeUnapproved: z.boolean().default(false),
      })
      .parse(req.body);
    return reply.code(201).send(await c.previews.start(Id.parse(req.params).id, body.source, { acknowledgeUnapproved: body.acknowledgeUnapproved }));
  });

  app.get("/previews/:id", async (req) => c.previews.get(Id.parse(req.params).id));
  app.get("/previews/:id/logs", async (req) => {
    const { tail } = z.object({ tail: z.coerce.number().int().min(20).max(2_000).default(300) }).parse(req.query);
    return c.previews.logs(Id.parse(req.params).id, tail);
  });
  app.post("/previews/:id/stop", async (req) => c.previews.stop(Id.parse(req.params).id));
  app.post("/previews/:id/extend", async (req) => {
    const { minutes } = z.object({ minutes: z.number().int().min(15).max(240).default(60) }).parse(req.body ?? {});
    return c.previews.extend(Id.parse(req.params).id, minutes);
  });

  /**
   * What the CEO noticed while trying the product goes back into the loop: a bug becomes an incident (healed under the
   * venture's auto-healing policy), an idea or design note becomes product memory the CPO / CDO read in their next run.
   */
  app.post("/previews/:id/feedback", async (req, reply) => {
    const { id } = Id.parse(req.params);
    const body = z.object({ kind: z.enum(["bug", "idea", "design"]), text: z.string().trim().min(5).max(4_000), severity: z.enum(["low", "medium", "high", "critical"]).default("medium") }).parse(req.body);
    const row = await c.previews.get(id);
    const where = `${row.sourceLabel}${row.commitSha ? ` @ ${row.commitSha.slice(0, 7)}` : ""}`;
    if (body.kind === "bug") {
      const logs = await c.previews.logs(id, 60).catch(() => ({ build: "", app: "" }));
      const incident = await c.trail.upsertIncident({
        productId: row.productId,
        source: "manual",
        fingerprint: `preview:${crypto.randomUUID()}`,
        title: body.text.split("\n")[0]!.slice(0, 200),
        severity: body.severity,
        culprit: `Found in preview: ${where}`,
        evidence: `${body.text}\n\nFound while trying the preview of ${where}.\n\nRecent app log:\n${(logs.app || logs.build).slice(-6_000)}`,
        metadata: { previewId: id, sourceKind: row.sourceKind, sourceRef: row.sourceRef, commitSha: row.commitSha },
      });
      const heal = await dispatchIncident({ db: c.db, runs: c.runs, events: c.events }, incident.id).catch(() => null);
      return reply.code(201).send({ kind: "bug", incidentId: incident.id, heal });
    }
    const role = body.kind === "idea" ? "cpo" : "cdo";
    const memory = await c.memory.remember({
      scope: "product",
      productId: row.productId,
      agentRole: role,
      kind: "insight",
      content: `CEO feedback after trying the product (${where}): ${body.text}`,
      tags: ["preview-feedback", body.kind],
      outcomeScore: 0.5,
    });
    await c.events.emit({ productId: row.productId, agentRole: role, type: "preview.feedback", message: `CEO ${body.kind} note from a preview, for the ${role.toUpperCase()}: ${body.text.slice(0, 140)}`, data: { previewId: id, memoryId: memory.id } });
    return reply.code(201).send({ kind: body.kind, memoryId: memory.id, role });
  });
}
