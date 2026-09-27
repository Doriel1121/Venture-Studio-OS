import { createHash, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { copyFile, mkdir, readFile, stat } from "node:fs/promises";
import { dirname, extname, isAbsolute, join, resolve } from "node:path";
import { and, desc, eq, type SQL } from "drizzle-orm";
import type { AssetKind } from "@vsos/shared";
import { assets, type Database } from "@vsos/db";
import { NotFoundError } from "../errors.js";

/** Walks up from the working directory to the monorepo root (the folder containing pnpm-workspace.yaml). */
export function repoRoot(from = process.cwd()): string {
  let dir = resolve(from);
  for (let i = 0; i < 8; i++) {
    if (existsSync(join(dir, "pnpm-workspace.yaml"))) return dir;
    const up = dirname(dir);
    if (up === dir) break;
    dir = up;
  }
  return resolve(from);
}

const ALLOWED_MIME: Record<string, string> = {
  ".webm": "video/webm",
  ".mp4": "video/mp4",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".json": "application/json",
  ".txt": "text/plain",
};

export interface StoredAsset {
  assetId: string;
  sha256: string;
  sizeBytes: number;
}

/**
 * Local-disk asset store (swap for S3/R2 in production: same interface). Files are content-hashed and
 * named by a random id, so a path from the database can never point outside the store.
 */
export class AssetStore {
  readonly baseDir: string;

  constructor(
    private readonly db: Database,
    dir: string,
  ) {
    this.baseDir = isAbsolute(dir) ? dir : join(repoRoot(), dir);
  }

  async saveFile(input: {
    filePath: string;
    kind: AssetKind;
    name: string;
    productId: string | null;
    runId?: string | null;
    taskId?: string | null;
    toolInvocationId?: string | null;
    metadata?: Record<string, unknown>;
  }): Promise<StoredAsset> {
    const ext = extname(input.filePath).toLowerCase();
    const mimeType = ALLOWED_MIME[ext];
    if (!mimeType) throw new Error(`Asset type ${ext || "(none)"} is not allowed`);
    const bytes = await readFile(input.filePath);
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    const now = new Date();
    const storageKey = `${now.getUTCFullYear()}/${String(now.getUTCMonth() + 1).padStart(2, "0")}/${randomUUID()}${ext}`;
    const target = join(this.baseDir, ...storageKey.split("/"));
    await mkdir(dirname(target), { recursive: true });
    await copyFile(input.filePath, target);
    const [row] = await this.db
      .insert(assets)
      .values({
        productId: input.productId,
        runId: input.runId ?? null,
        taskId: input.taskId ?? null,
        toolInvocationId: input.toolInvocationId ?? null,
        kind: input.kind,
        name: input.name.slice(0, 200),
        mimeType,
        sizeBytes: (await stat(target)).size,
        sha256,
        storageKey,
        metadata: input.metadata ?? {},
      })
      .returning({ id: assets.id, sizeBytes: assets.sizeBytes });
    return { assetId: row!.id, sha256, sizeBytes: row!.sizeBytes };
  }

  async get(id: string) {
    const [row] = await this.db.select().from(assets).where(eq(assets.id, id));
    if (!row) throw new NotFoundError("Asset", id);
    return { ...row, absolutePath: join(this.baseDir, ...row.storageKey.split("/")) };
  }

  async list(filter: { productId?: string; runId?: string; kind?: AssetKind; limit?: number }) {
    const where: SQL[] = [];
    if (filter.productId) where.push(eq(assets.productId, filter.productId));
    if (filter.runId) where.push(eq(assets.runId, filter.runId));
    if (filter.kind) where.push(eq(assets.kind, filter.kind));
    return this.db
      .select()
      .from(assets)
      .where(and(...where))
      .orderBy(desc(assets.createdAt))
      .limit(filter.limit ?? 100);
  }
}
