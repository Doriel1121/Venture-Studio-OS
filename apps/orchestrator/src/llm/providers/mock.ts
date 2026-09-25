import type {
  LlmProvider,
  ProviderStructuredResult,
  ProviderWebResearchResult,
  WebResearchRequest,
} from "../types.js";

const approxTokens = (s: string) => Math.ceil(s.length / 4);

export interface MockCall {
  schemaName: string;
  system: string;
  user: string;
}

/**
 * Deterministic offline provider. Returns each caller's own fixture (`mock()`), so every agent
 * ships a realistic, schema-valid example output. Records calls so tests can assert on prompts.
 */
export class MockProvider implements LlmProvider {
  readonly name = "mock" as const;
  readonly calls: MockCall[] = [];
  /** Test hook: override the output for a schema; return undefined to fall through to the fixture. */
  override?: (call: MockCall) => unknown;

  async generateStructured(req: Parameters<LlmProvider["generateStructured"]>[0]): Promise<ProviderStructuredResult> {
    const call = { schemaName: req.schemaName, system: req.system, user: req.user };
    this.calls.push(call);
    if (!req.mock) throw new Error(`No mock fixture provided for ${req.schemaName}`);
    const output = this.override?.(call) ?? req.mock();
    const text = JSON.stringify(output);
    return {
      text,
      usage: {
        inputTokens: approxTokens(req.system + req.user),
        outputTokens: approxTokens(text),
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        webSearchRequests: 0,
      },
      model: "mock",
      stopReason: "end_turn",
    };
  }

  async webResearch(req: WebResearchRequest): Promise<ProviderWebResearchResult> {
    this.calls.push({ schemaName: "web_research", system: req.instructions, user: req.query });
    const result = req.mock();
    return {
      ...result,
      usage: {
        inputTokens: approxTokens(req.instructions + req.query),
        outputTokens: approxTokens(result.dossier),
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        webSearchRequests: result.sources.length,
      },
      model: "mock",
    };
  }

  reset(): void {
    this.calls.length = 0;
    this.override = undefined;
  }
}
