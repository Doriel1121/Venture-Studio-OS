import { hashInput, scrubEvidence } from "../../actions/guards.js";
import type { ToolDefinition } from "../../actions/types.js";

/** Identity helper so each tool's input/output types are inferred from its zod schemas. */
export const defineTool = <I, O>(tool: ToolDefinition<I, O>): ToolDefinition<I, O> => tool;

/** Deterministic pseudo-id for mocks (same input → same simulated id). */
export const mockId = (prefix: string, input: unknown, length = 14) => `${prefix}${hashInput(input).slice(0, length)}`;

/** Deterministic integer in [min, max] derived from the input (realistic but stable mock numbers). */
export function mockInt(input: unknown, salt: string, min: number, max: number): number {
  const n = parseInt(hashInput({ input, salt }).slice(0, 8), 16);
  return min + (n % (max - min + 1));
}

/** Escapes characters that would break a markdown table cell or inline code. */
export const md = (s: string) => s.replace(/[|`\r\n]/g, (c) => (c === "|" ? "\\|" : c === "`" ? "'" : " "));

export const minor = (amount: number, currency: string) => `${(amount / 100).toFixed(2)} ${currency.toUpperCase()}`;

type Probe = { ok: boolean; detail: string };

/**
 * Harmless read-only HTTP GET for health checks. Never throws and never echoes credentials:
 * the detail is either `describe(body)` or the HTTP status.
 */
export async function probe(url: string, headers: Record<string, string>, describe: (body: any) => string, onError?: (status: number, body: any) => Probe | null): Promise<Probe> {
  try {
    const res = await fetch(url, { method: "GET", headers: { Accept: "application/json", ...headers }, signal: AbortSignal.timeout(10_000) });
    const body = await res.json().catch(() => null);
    if (!res.ok) {
      const custom = onError?.(res.status, body);
      if (custom) return custom;
      const hint = res.status === 401 ? " (credential rejected)" : res.status === 403 ? " (missing permission/scope)" : res.status === 404 ? " (not found: check the org/project identifiers)" : "";
      return { ok: false, detail: `HTTP ${res.status}${hint}` };
    }
    try {
      return { ok: true, detail: scrubEvidence(describe(body)).slice(0, 200) };
    } catch {
      return { ok: true, detail: `HTTP ${res.status}` };
    }
  } catch (err) {
    const name = err instanceof Error ? err.name : "Error";
    return { ok: false, detail: name === "TimeoutError" ? "Request timed out after 10s" : `Request failed (${name})` };
  }
}

/** Calendar-day distance from now (negative = in the past). */
export const daysFromNow = (iso: string) => (Date.parse(iso) - Date.now()) / 86_400_000;
