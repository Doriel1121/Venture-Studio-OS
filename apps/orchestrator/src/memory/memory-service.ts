import { and, eq, inArray, isNotNull, isNull, ne, or, sql } from "drizzle-orm";
import type { AgentRole, MemoryKind, MemoryScope } from "@vsos/shared";
import { memories, type Database } from "@vsos/db";
import type { Embedder } from "../llm/embeddings.js";
import type { Logger } from "../logger.js";

export interface RecalledMemory {
  id: string;
  scope: MemoryScope;
  agentRole: AgentRole | null;
  kind: MemoryKind;
  content: string;
  tags: string[];
  outcomeScore: number;
  usageCount: number;
  similarity: number;
  score: number;
  createdAt: Date;
}

export interface RememberInput {
  scope: MemoryScope;
  productId: string | null;
  agentRole: AgentRole | null;
  kind: MemoryKind;
  content: string;
  tags?: string[];
  sourceTaskId?: string | null;
  outcomeScore?: number;
  metadata?: Record<string, unknown>;
}

/** Similarity above which a new memory is merged into an existing one instead of inserted. */
export const DUPLICATE_SIMILARITY = 0.92;
const MIN_SIMILARITY = 0.2;
const CANDIDATE_POOL = 40;

const clamp = (n: number, lo = -1, hi = 1) => Math.min(hi, Math.max(lo, n));

/**
 * Rank = semantic similarity, weighted by how well the memory worked in practice (outcome score),
 * with a small boost for mistakes (avoiding repeat failures matters more than repeating successes)
 * and a mild decay for stale memories that were never reused.
 */
export function rankScore(m: { similarity: number; outcomeScore: number; kind: MemoryKind; usageCount: number; createdAt: Date }, now = new Date()): number {
  const ageDays = (now.getTime() - m.createdAt.getTime()) / 86_400_000;
  const staleness = m.usageCount === 0 ? Math.min(0.15, ageDays / 365) : 0;
  const mistakeBoost = m.kind === "mistake" ? 0.05 : 0;
  return m.similarity * (1 + 0.35 * m.outcomeScore) + mistakeBoost - staleness;
}

export class MemoryService {
  constructor(
    private readonly db: Database,
    private readonly embedder: Embedder,
    private readonly log: Logger,
  ) {}

  /**
   * Retrieves the most useful memories for an agent working on a product:
   * studio-wide lessons (the agents' own self-improvement) + this product's insights,
   * restricted to memories for this role or shared with all roles.
   */
  async recall(input: { productId: string; agentRole: AgentRole; query: string; limit?: number }): Promise<RecalledMemory[]> {
    const [queryVec] = await this.embedder.embed([input.query], { productId: input.productId, kind: "query" });
    const vec = JSON.stringify(queryVec);
    const distance = sql<number>`(${memories.embedding} <=> ${vec}::vector)`;

    const rows = await this.db
      .select({
        id: memories.id,
        scope: memories.scope,
        agentRole: memories.agentRole,
        kind: memories.kind,
        content: memories.content,
        tags: memories.tags,
        outcomeScore: memories.outcomeScore,
        usageCount: memories.usageCount,
        createdAt: memories.createdAt,
        distance,
      })
      .from(memories)
      .where(
        and(
          isNotNull(memories.embedding),
          // Vectors from different embedding models are not comparable.
          eq(memories.embeddingModel, this.embedder.model),
          or(eq(memories.scope, "studio"), eq(memories.productId, input.productId)),
          or(isNull(memories.agentRole), eq(memories.agentRole, input.agentRole)),
        ),
      )
      .orderBy(distance)
      .limit(CANDIDATE_POOL);

    const now = new Date();
    const ranked = rows
      .map((r) => {
        const similarity = 1 - Number(r.distance);
        return { ...r, similarity, score: rankScore({ ...r, similarity }, now) };
      })
      .filter((r) => r.similarity >= MIN_SIMILARITY)
      .sort((a, b) => b.score - a.score)
      .slice(0, input.limit ?? 8)
      .map(({ distance: _d, ...r }) => r);

    if (ranked.length > 0) {
      await this.db
        .update(memories)
        .set({ usageCount: sql`${memories.usageCount} + 1`, lastUsedAt: now })
        .where(inArray(memories.id, ranked.map((r) => r.id)));
    }
    return ranked;
  }

  /** Stores a memory, merging it into a near-duplicate (same scope/product/role) when one exists. */
  async remember(input: RememberInput): Promise<{ id: string; merged: boolean }> {
    const content = input.content.trim();
    const [vec] = await this.embedder.embed([content], { productId: input.productId, kind: "document" });
    const vecLiteral = JSON.stringify(vec);
    const distance = sql<number>`(${memories.embedding} <=> ${vecLiteral}::vector)`;

    const [nearest] = await this.db
      .select({ id: memories.id, outcomeScore: memories.outcomeScore, metadata: memories.metadata, distance })
      .from(memories)
      .where(
        and(
          isNotNull(memories.embedding),
          eq(memories.embeddingModel, this.embedder.model),
          eq(memories.scope, input.scope),
          input.productId ? eq(memories.productId, input.productId) : isNull(memories.productId),
          input.agentRole ? eq(memories.agentRole, input.agentRole) : isNull(memories.agentRole),
        ),
      )
      .orderBy(distance)
      .limit(1);

    if (nearest && 1 - Number(nearest.distance) >= DUPLICATE_SIMILARITY) {
      const reinforcements = Number((nearest.metadata as { reinforcements?: number }).reinforcements ?? 0) + 1;
      await this.db
        .update(memories)
        .set({
          // Repeated observation of the same lesson moves its score toward the new evidence.
          outcomeScore: clamp(nearest.outcomeScore * 0.7 + (input.outcomeScore ?? 0) * 0.3),
          metadata: { ...(nearest.metadata as Record<string, unknown>), reinforcements, lastObservedAt: new Date().toISOString() },
        })
        .where(eq(memories.id, nearest.id));
      return { id: nearest.id, merged: true };
    }

    const [row] = await this.db
      .insert(memories)
      .values({
        scope: input.scope,
        productId: input.scope === "product" ? input.productId : null,
        agentRole: input.agentRole,
        kind: input.kind,
        content,
        tags: input.tags ?? [],
        embedding: vec,
        embeddingModel: this.embedder.model,
        sourceTaskId: input.sourceTaskId ?? null,
        outcomeScore: clamp(input.outcomeScore ?? 0),
        metadata: input.metadata ?? {},
      })
      .returning({ id: memories.id });
    return { id: row!.id, merged: false };
  }

  /** Outcome-based learning: memories that were in context when work succeeded/failed gain/lose weight. */
  async reinforce(ids: string[], delta: number): Promise<void> {
    if (ids.length === 0 || delta === 0) return;
    await this.db
      .update(memories)
      .set({ outcomeScore: sql`LEAST(1, GREATEST(-1, ${memories.outcomeScore} + ${delta}))` })
      .where(inArray(memories.id, ids));
  }

  /** Embeds memories without a vector (seed data, CEO notes) or embedded by a different model. */
  async backfillEmbeddings(batchSize = 64): Promise<number> {
    let total = 0;
    for (;;) {
      const rows = await this.db
        .select({ id: memories.id, content: memories.content })
        .from(memories)
        .where(or(isNull(memories.embedding), isNull(memories.embeddingModel), ne(memories.embeddingModel, this.embedder.model)))
        .limit(batchSize);
      if (rows.length === 0) break;
      const vectors = await this.embedder.embed(rows.map((r) => r.content), { productId: null, kind: "document" });
      for (let i = 0; i < rows.length; i++) {
        await this.db
          .update(memories)
          .set({ embedding: vectors[i], embeddingModel: this.embedder.model })
          .where(eq(memories.id, rows[i]!.id));
      }
      total += rows.length;
    }
    if (total > 0) this.log.info({ total }, "backfilled memory embeddings");
    return total;
  }
}
