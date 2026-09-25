import { createHash } from "node:crypto";
import OpenAI from "openai";
import { EMBEDDING_DIMENSIONS } from "@vsos/shared";

export interface Embedder {
  readonly model: string;
  embed(texts: string[]): Promise<number[][]>;
}

export class OpenAIEmbedder implements Embedder {
  private readonly client: OpenAI;

  constructor(
    apiKey: string,
    readonly model: string,
  ) {
    this.client = new OpenAI({ apiKey, maxRetries: 3 });
  }

  async embed(texts: string[]): Promise<number[][]> {
    if (texts.length === 0) return [];
    const res = await this.client.embeddings.create({ model: this.model, input: texts, dimensions: EMBEDDING_DIMENSIONS });
    return res.data.sort((a, b) => a.index - b.index).map((d) => d.embedding);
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
