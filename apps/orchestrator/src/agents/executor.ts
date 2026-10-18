import { createHash } from "node:crypto";
import { z } from "zod";
import { StructuredOutputError } from "../errors.js";
import type { ModelGateway } from "../llm/gateway.js";
import type { ModelRegistry } from "../llm/model-registry.js";
import type { CallAttribution, WebResearchResult } from "../llm/types.js";
import { STUDIO_OPERATING_PRINCIPLES } from "./common.js";
import { renderContext } from "./context.js";
import { partOutputLimit, pickKeys, planSections, sectionInstructions, usedIds } from "./sectioned.js";
import { CRITIC_SYSTEM_PROMPT, CriticReviewSchema, mockPassingReview, renderRubric, scoreReview, type CriticVerdict } from "./critic.js";
import type { AgentContext, AnyAgentDefinition } from "./types.js";

const WEB_RESEARCH_INSTRUCTIONS = `You are a meticulous research analyst gathering evidence for a venture studio.
Search the web thoroughly and compile an evidence dossier that answers the brief. Prioritize primary
and recent sources: official product and pricing pages, documentation, first-hand user discussions
(Reddit, Hacker News, X, forums), review sites (G2, Capterra), reputable industry reports and news.
For every important claim, cite the source. Separate facts from opinions, note dates, and flag
conflicting information. Do not speculate beyond the sources; state explicitly what you could not find.
Structure the dossier with clear headings. Be comprehensive but dense.`;

export interface ActResult<T> {
  output: T;
  costUsd: number;
  model: string;
  /** Set when the draft was corrected in place: the top-level fields that changed. */
  revisedFields?: string[];
}

const STALE_REJECTION_HEADER = /^fix every blocking issue the review found:?$/i;

/**
 * True when the CEO note only repeats validation issues.
 * Once those checks pass, every bullet under the standard escalation header is stale too:
 * earlier rounds quote checks that no longer apply, and rewriting a clean draft to chase them loops.
 */
/** A review that thinks tests[] is unused metadata and must be copied into files[]. The schema writes both. */
function devSchemaComplaint(text: string): boolean {
  const s = text.toLowerCase();
  if (!s.includes("test")) return false;
  return (
    s.includes("files array") ||
    s.includes("'files'") ||
    s.includes('"files"') ||
    s.includes("test metadata") ||
    s.includes("tests metadata") ||
    (s.includes("metadata") && s.includes("files")) ||
    s.includes("will not be written") ||
    (s.includes("remove") && s.includes("tests"))
  );
}

function withoutDevSchemaComplaints(notes: string[]): string[] {
  return notes.flatMap((note) => {
    const kept = note.split("\n").filter((line) => !devSchemaComplaint(line));
    const body = kept.join("\n").trim();
    if (!body || STALE_REJECTION_HEADER.test(body)) return [];
    return [body];
  });
}

function feedbackOnlyRestates(notes: string[], issues: string[], issuesNowClear = false): boolean {
  if (notes.length === 0) return true;
  const known = new Set(issues.map((issue) => issue.trim()));
  return notes.every((note) => {
    const lines = note
      .split("\n")
      .map((line) => line.trim().replace(/^[-*•]\s*/, "").replace(/^fix:\s*/i, ""))
      .filter(Boolean);
    const templated = lines.some((line) => STALE_REJECTION_HEADER.test(line));
    return lines.every((line) => STALE_REJECTION_HEADER.test(line) || known.has(line) || (issuesNowClear && templated));
  });
}

const REVISION_INSTRUCTIONS = `<revision_mode>
Your previous draft is in <previous_attempt>, with the reviewer's verdict. Correct it; do not rewrite it.
- Fix EVERY issue listed there (validationIssues, blockingIssues, requiredChanges, low scores) and follow any <ceo_feedback>.
- Return ONLY the top-level fields you change, and list their names in "revisedFields". Each returned field replaces
  the old one entirely, so write it in full. Every field you leave out is kept exactly as it was.
- Answer with the JSON object only: no commentary, no reasoning text inside it.
- Do not touch fields that need no change. Keep ids stable; if you must change an id, also return every field that
  references it, updated.
- Before answering, check each listed issue against your corrected fields: none may remain.
</revision_mode>`;

export class AgentExecutor {
  constructor(
    private readonly gateway: ModelGateway,
    private readonly models: ModelRegistry,
    private readonly options: { webResearchEnabled: boolean; maxSearches: number },
  ) {}

  /** Gathers live evidence for agents that request it. Callers cache the result per task. */
  async research(def: AnyAgentDefinition, ctx: AgentContext, attribution: CallAttribution): Promise<WebResearchResult | null> {
    if (!def.webResearch || !this.options.webResearchEnabled) return null;
    const brief = def.webResearch(ctx);
    if (!brief) return null;
    return this.gateway.webResearch({
      model: this.models.get("web_research"),
      query: `Research brief for ${ctx.product.name}.\n\nFocus: ${brief.focus}\n\n${brief.query}`,
      instructions: WEB_RESEARCH_INSTRUCTIONS,
      maxSearches: this.options.maxSearches,
      attribution: { ...attribution, purpose: "research" },
      mock: () => ({
        dossier: `Mock evidence dossier for ${ctx.product.name}: ${brief.focus}`,
        sources: ctx.research?.sources ?? [
          { url: "https://example.com/source-1", title: "Source 1", quote: "Client-side testing caused visible flicker." },
          { url: "https://example.com/source-2", title: "Source 2", quote: "Implementing variants takes engineering time." },
          { url: "https://example.com/source-3", title: "Source 3", quote: "Edge rendering removes flicker." },
        ],
      }),
    });
  }

  async act<T>(def: AnyAgentDefinition, ctx: AgentContext, attribution: CallAttribution): Promise<ActResult<T>> {
    const model = this.models.get(def.role);
    // A draft sent back by the automated checks is re-checked first, with today's rules and context: complaints
    // that no longer apply (a rule fixed since, code that now exists) are dropped. Asking a model to fix a problem
    // that is not there makes it deliberate without end (measured: 313k characters of reasoning, no answer).
    const prev = ctx.previousAttempt;
    if (prev?.output && prev.verdict.source === "validation" && !prev.verdict.passed && model.provider !== "mock") {
      const draft = def.normalize ? def.normalize(prev.output, ctx) : prev.output;
      const current = def.validate(draft, ctx);
      // A note that only repeats checks which now pass must not force another rewrite.
      const priorIssues = prev.verdict.validationIssues ?? prev.verdict.blockingIssues ?? [];
      if (current.length === 0 && feedbackOnlyRestates(ctx.ceoFeedback, priorIssues, true)) return { output: draft as T, costUsd: 0, model: model.model, revisedFields: [] };
      // "Fix: <issue>" required changes echo the issues: keep only those still true, plus any other guidance.
      const requiredChanges = (prev.verdict.requiredChanges ?? []).filter((r) => !r.startsWith("Fix: ") || current.includes(r.slice(5)));
      ctx = { ...ctx, previousAttempt: { ...prev, verdict: { ...prev.verdict, validationIssues: current, blockingIssues: current, requiredChanges } } };
    }
    // The critic sometimes scores a Dev change set as empty because tests live in tests[] rather than files[].
    // That is the schema. Once validation is clean, do not spend a rewrite on it.
    if (prev?.output && prev.verdict.source === "critic" && !prev.verdict.passed && def.role === "dev" && model.provider !== "mock") {
      const draft = def.normalize ? def.normalize(prev.output, ctx) : prev.output;
      const current = def.validate(draft, ctx);
      const complaints = [...(prev.verdict.blockingIssues ?? []), ...(prev.verdict.requiredChanges ?? [])];
      const onlySchema = complaints.length > 0 && complaints.every(devSchemaComplaint);
      const notes = withoutDevSchemaComplaints(ctx.ceoFeedback);
      if (current.length === 0 && onlySchema && feedbackOnlyRestates(notes, prev.verdict.validationIssues ?? [], true)) {
        return { output: draft as T, costUsd: 0, model: model.model, revisedFields: [] };
      }
    }
    const system = `${STUDIO_OPERATING_PRINCIPLES}\n\n${def.systemPrompt}`;
    const user = renderContext(def, ctx);
    if (model.provider !== "mock" && ctx.previousAttempt?.output && def.schema instanceof z.ZodObject) {
      try {
        const revised = await this.revise<T>(def, ctx, attribution, model, system, user);
        if (revised) return revised;
      } catch (err) {
        // A correction the model cannot finish (it deliberates or loops) falls back to a fresh draft, reviewed the
        // same way, instead of stopping the stage. Other errors (provider down, budget) still propagate.
        if (!(err instanceof StructuredOutputError && /truncat/i.test(err.message))) throw err;
      }
    }
    const plan = model.provider === "mock" ? null : planSections(def.schema, this.reference(def, ctx));

    let output: T;
    let costUsd = 0;
    let served = model.model;
    if (!plan) {
      const result = await this.gateway.generate<T>({ model, system, user, schema: def.schema, schemaName: def.schemaName, attribution: { ...attribution, purpose: "agent" }, mock: () => def.mock(ctx) as T, label: "Writing the draft", step: { kind: "draft" } });
      output = result.data;
      costUsd = result.costUsd;
      served = result.model;
    } else {
      // Large artifact: written part by part (see sectioned.ts), then checked as a whole.
      const shape = (def.schema as z.ZodObject).shape;
      // Parts already written for this exact task prompt survive a failed call (overload, network): a retry resumes
      // at the first missing part instead of paying for the whole artifact again. New feedback = new prompt = fresh.
      const resumeKey = `${attribution.taskId ?? "none"}:${createHash("sha256").update(user).digest("hex")}`;
      const written: Record<string, unknown> = { ...(this.partial.get(resumeKey) ?? {}) };
      for (const [i, part] of plan.entries()) {
        if (part.keys.every((k) => k in written)) continue;
        const partSchema = z.object(Object.fromEntries(part.keys.map((k) => [k, shape[k]!])));
        const result = await this.gateway.generate<Record<string, unknown>>({
          // A part that grows far past its expected size is bloat: capped, so it is cut early and rewritten compactly.
          model: { ...model, maxOutputTokens: partOutputLimit(part, model.maxOutputTokens) },
          system,
          user: `${user}\n\n${sectionInstructions(plan, i, written)}`,
          schema: partSchema,
          schemaName: `${def.schemaName}_part_${i + 1}_of_${plan.length}`,
          label: `Writing part ${i + 1} of ${plan.length} (${part.keys.join(", ")})`,
          step: { kind: "part", part: i + 1, parts: plan.length, fields: part.keys },
          attribution: { ...attribution, purpose: "agent" },
          mock: () => pickKeys(def.mock(ctx) as Record<string, unknown>, part.keys),
        });
        Object.assign(written, result.data);
        this.remember(resumeKey, written);
        costUsd += result.costUsd;
        served = result.model;
      }
      this.partial.delete(resumeKey);
      const whole = def.schema.safeParse(written);
      if (!whole.success) throw new StructuredOutputError(`${def.schemaName}: parts did not assemble into a valid artifact`, whole.error.issues.slice(0, 10));
      output = whole.data as T;
    }
    if (def.normalize) output = def.normalize(output, ctx) as T;
    return { output, costUsd, model: served };
  }

  /**
   * Targeted revision: the reviewed draft is corrected, not rewritten. The model returns only the top-level fields it
   * changes (each complete); everything else is kept verbatim. A full rewrite fixes the flagged issue but makes new
   * mistakes elsewhere, so revisions never converged; a correction keeps everything that already passed.
   * Returns null when the model changed nothing (then the caller writes a fresh draft).
   */
  private async revise<T>(def: AnyAgentDefinition, ctx: AgentContext, attribution: CallAttribution, model: ReturnType<ModelRegistry["get"]>, system: string, user: string): Promise<ActResult<T> | null> {
    const previous = ctx.previousAttempt!.output as Record<string, unknown>;
    const v = ctx.previousAttempt!.verdict;
    const issueCount = new Set([...(v.validationIssues ?? []), ...(v.blockingIssues ?? []), ...(v.requiredChanges ?? [])]).size + ctx.ceoFeedback.length;
    const schema = def.schema as z.ZodObject;
    const keys = Object.keys(schema.shape) as [string, ...string[]];
    // Strict structured output (Cohere) rejects an object without required fields, and the fallback without a
    // schema lets the model ramble: the list of changed fields is required, the fields themselves optional.
    const revisionSchema = schema.partial().extend({
      revisedFields: z.array(z.enum(keys)).min(1).describe("The top-level fields you return below (only those you changed)"),
    });
    // "References unknown id X" is only fixable when the valid ids are in view: list every id that exists.
    const known = [...new Set([...usedIds(previous), ...Object.values(ctx.upstream).flatMap((u) => (u ? [...usedIds(u.output)] : []))])];
    const knownIds = known.length ? `\n<known_ids>\nIds that exist (in your draft and the upstream artifacts). Reference only these, or ids you define in this answer:\n${known.slice(0, 600).join(", ")}\n</known_ids>` : "";
    const result = await this.gateway.generate<Record<string, unknown>>({
      model,
      system,
      user: `${user}\n\n${REVISION_INSTRUCTIONS}${knownIds}`,
      schema: revisionSchema,
      schemaName: `${def.schemaName}_revision`,
      label: `Correcting the draft (${issueCount} issue${issueCount === 1 ? "" : "s"})`,
      step: { kind: "revision", issues: issueCount },
      attribution: { ...attribution, purpose: "agent" },
      mock: () => ({}),
    });
    const changed = Object.keys(result.data).filter((k) => k !== "revisedFields" && k in schema.shape && result.data[k] !== undefined);
    if (!changed.length) return null;
    const merged = schema.safeParse({ ...previous, ...pickKeys(result.data, changed) });
    if (!merged.success) return null;
    let output = merged.data as T;
    if (def.normalize) output = def.normalize(output, ctx) as T;
    return { output, costUsd: result.costUsd, model: result.model, revisedFields: changed };
  }

  /** Parts written so far per task prompt (bounded: oldest dropped first). */
  private readonly partial = new Map<string, Record<string, unknown>>();

  private remember(key: string, written: Record<string, unknown>): void {
    this.partial.delete(key);
    this.partial.set(key, { ...written });
    while (this.partial.size > 20) this.partial.delete(this.partial.keys().next().value!);
  }

  /** The agent's reference example (same shape as a real answer), used only to estimate part sizes. */
  private reference(def: AnyAgentDefinition, ctx: AgentContext): unknown {
    try {
      return def.mock(ctx);
    } catch {
      return null;
    }
  }

  /**
   * Two-layer review: deterministic validation first (free, exact); only if it passes, the
   * independent critic model scores the work against the agent's rubric.
   */
  async review(def: AnyAgentDefinition, ctx: AgentContext, output: unknown, attempt: number, attribution: CallAttribution): Promise<CriticVerdict> {
    const validationIssues = def.validate(output, ctx);
    if (validationIssues.length > 0) {
      return {
        attempt,
        source: "validation",
        validationIssues,
        weightedScore: 0,
        passed: false,
        criteria: [],
        blockingIssues: validationIssues,
        requiredChanges: validationIssues.map((i) => `Fix: ${i}`),
        strengths: [],
        lessonsForAgent: [],
        summary: `Failed ${validationIssues.length} deterministic check(s); not sent to the critic.`,
      };
    }

    const user = [
      `<artifact_under_review agent="${def.role}" title="${def.title}">\n${JSON.stringify(output, null, 1)}\n</artifact_under_review>`,
      `<rubric>\n${renderRubric(def.rubric)}\n</rubric>`,
      `<author_context>\n${renderContext(def, { ...ctx, previousAttempt: null, ceoFeedback: def.role === "dev" ? withoutDevSchemaComplaints(ctx.ceoFeedback).filter((note) => !feedbackOnlyRestates([note], [], true)) : ctx.ceoFeedback })}\n</author_context>`,
      def.role === "dev"
        ? `<schema_contract>files[] is production code. tests[] is test code, including k6 scripts, and it is written to the repository. A test file in tests[] with content is implemented. Do not require it in files[] as well. k6 check() and thresholds are assertions.</schema_contract>`
        : "",
      `<review_task>Review attempt ${attempt} of the ${def.title}'s artifact. Score every rubric criterion by id.</review_task>`,
    ]
      .filter(Boolean)
      .join("\n\n");

    const result = await this.gateway.generate({
      model: this.models.get("critic"),
      system: CRITIC_SYSTEM_PROMPT,
      user,
      schema: CriticReviewSchema,
      schemaName: "critic_review",
      attribution: { ...attribution, purpose: "critic" },
      label: "Critic reviewing the draft",
      step: { kind: "review" },
      mock: () => mockPassingReview(def.rubric),
    });
    const review = result.data;
    const { weightedScore, passed, missing } = scoreReview(review, def.rubric);
    return {
      ...review,
      blockingIssues: missing.length ? [...review.blockingIssues, `Reviewer did not score: ${missing.join(", ")}`] : review.blockingIssues,
      attempt,
      source: "critic",
      validationIssues: [],
      weightedScore,
      passed,
    };
  }
}
