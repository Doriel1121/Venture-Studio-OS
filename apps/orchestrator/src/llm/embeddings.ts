import { createHash } from "node:crypto";
import { GoogleGenAI } from "@google/genai";
import { CohereClientV2 } from "cohere-ai";
import OpenAI from "openai";
import { EMBEDDING_DIMENSIONS } from "@vsos/shared";
import type { ModelGateway } from "./gateway.js";
import type { PriceBook } from "./pricing.js";
import type { BudgetService } from "../services/budget.js";
import { emptyUsage, type ModelRef, type ProviderName } from "./types.js";

export interface EmbedContext {
  productId: string | null;
  /** Query vs document so retrieval models embed both sides of a search correctly. */
  kind?: "query" | "document";
}

export interface Embedder {
  readonly model: string;
  embed(texts: string[], context?: EmbedContext): Promise<number[][]>;
}

interface VectorBatch {
  vectors: number[][];
  inputTokens: number;
}

interface VectorEmbedder {
  readonly provider: Exclude<ProviderName, "mock">;
  readonly model: string;
  embed(texts: string[], kind: "query" | "document"): Promise<VectorBatch>;
}

export class OpenAIEmbedder implements VectorEmbedder {
  readonly provider = "openai" as const;
  private readonly client: OpenAI;

  constructor(
    apiKey: string,
    readonly model: string,
  ) {
    this.client = new OpenAI({ apiKey, maxRetries: 3 });
  }

  async embed(texts: string[], _kind: "query" | "document"): Promise<VectorBatch> {
    if (texts.length === 0) return { vectors: [], inputTokens: 0 };
    const res = await this.client.embeddings.create({ model: this.model, input: texts, dimensions: EMBEDDING_DIMENSIONS });
    return {
      vectors: res.data.sort((a, b) => a.index - b.index).map((d) => d.embedding),
      inputTokens: res.usage?.prompt_tokens ?? 0,
    };
  }
}

export class GeminiEmbedder implements VectorEmbedder {
  readonly provider = "gemini" as const;
  private readonly ai: GoogleGenAI;

  constructor(
    apiKey: string,
    readonly model: string,
  ) {
    this.ai = new GoogleGenAI({ apiKey });
  }

  async embed(texts: string[], kind: "query" | "document"): Promise<VectorBatch> {
    if (texts.length === 0) return { vectors: [], inputTokens: 0 };
    const res = await this.ai.models.embedContent({
      model: this.model,
      contents: texts,
      config: {
        taskType: kind === "query" ? "RETRIEVAL_QUERY" : "RETRIEVAL_DOCUMENT",
        outputDimensionality: EMBEDDING_DIMENSIONS,
      },
    });
    const vectors = (res.embeddings ?? []).map((e) => {
      if (!e.values || e.values.length !== EMBEDDING_DIMENSIONS) {
        throw new Error(`Gemini embedding length ${e.values?.length ?? 0} does not match ${EMBEDDING_DIMENSIONS}`);
      }
      return e.values;
    });
    const counted = (res.embeddings ?? []).reduce((sum, e) => sum + (e.statistics?.tokenCount ?? 0), 0);
    return { vectors, inputTokens: counted || texts.reduce((sum, t) => sum + Math.ceil(t.length / 4), 0) };
  }
}

export class CohereEmbedder implements VectorEmbedder {
  readonly provider = "cohere" as const;
  private readonly client: CohereClientV2;

  constructor(
    apiKey: string,
    readonly model: string,
  ) {
    this.client = new CohereClientV2({ token: apiKey });
  }

  async embed(texts: string[], kind: "query" | "document"): Promise<VectorBatch> {
    if (texts.length === 0) return { vectors: [], inputTokens: 0 };
    const res = await this.client.embed(
      {
        model: this.model,
        texts,
        inputType: kind === "query" ? "search_query" : "search_document",
        embeddingTypes: ["float"],
        outputDimension: EMBEDDING_DIMENSIONS,
      },
      { maxRetries: 3 },
    );
    const vectors = res.embeddings.float ?? [];
    if (vectors.some((v) => v.length !== EMBEDDING_DIMENSIONS)) {
      throw new Error(`Cohere embedding length does not match ${EMBEDDING_DIMENSIONS}`);
    }
    return { vectors, inputTokens: res.meta?.billedUnits?.inputTokens ?? texts.reduce((sum, t) => sum + Math.ceil(t.length / 4), 0) };
  }
}

/** Wraps a live embedder so every batch is budget-checked and written to llm_usage. */
export class MeteredEmbedder implements Embedder {
  readonly model: string;

  constructor(
    private readonly inner: VectorEmbedder,
    private readonly gateway: ModelGateway,
    private readonly prices: PriceBook,
    private readonly budget: BudgetService,
  ) {
    this.model = inner.model;
  }

  async embed(texts: string[], context?: EmbedContext): Promise<number[][]> {
    if (texts.length === 0) return [];
    const ref: ModelRef = { provider: this.inner.provider, model: this.inner.model, effort: "low", maxOutputTokens: 1 };
    const estimate = this.prices.estimate(ref, texts.reduce((sum, t) => sum + t.length, 0));
    await this.budget.assertCanSpend(context?.productId ?? null, null, estimate);
    const started = Date.now();
    const batch = await this.inner.embed(texts, context?.kind ?? "document");
    await this.gateway.recordEmbedding(
      ref,
      { ...emptyUsage(), inputTokens: batch.inputTokens },
      context?.productId ?? null,
      Date.now() - started,
    );
    return batch.vectors;
  }
}

/**
 * Deterministic offline embedder (feature hashing of words and word bigrams).
 * Texts sharing vocabulary get high cosine similarity — enough for tests and mock mode.
 */
export class HashingEmbedder implements Embedder {
  readonly model = "hashing-v1";

  async embed(texts: string[]): Promise<number[][]> {
    return texts.map((t) => hashEmbed(t));
  }
}

export function hashEmbed(text: string): number[] {
  const vec = new Array<number>(EMBEDDING_DIMENSIONS).fill(0);
  const words = text.toLowerCase().match(/[a-z0-9]+/g) ?? [];
  const features = [...words, ...words.slice(1).map((w, i) => `${words[i]}_${w}`)];
  for (const f of features) {
    const h = createHash("md5").update(f).digest();
    const idx = h.readUInt32BE(0) % EMBEDDING_DIMENSIONS;
    vec[idx]! += h[4]! & 1 ? 1 : -1;
  }
  const norm = Math.sqrt(vec.reduce((s, v) => s + v * v, 0)) || 1;
  return vec.map((v) => v / norm);
}
