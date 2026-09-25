import type { ModelGateway } from "../llm/gateway.js";
import type { ModelRegistry } from "../llm/model-registry.js";
import type { CallAttribution, WebResearchResult } from "../llm/types.js";
import { STUDIO_OPERATING_PRINCIPLES } from "./common.js";
import { renderContext } from "./context.js";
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
}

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
    const result = await this.gateway.generate<T>({
      model: this.models.get(def.role),
      system: `${STUDIO_OPERATING_PRINCIPLES}\n\n${def.systemPrompt}`,
      user: renderContext(def, ctx),
      schema: def.schema,
      schemaName: def.schemaName,
      attribution: { ...attribution, purpose: "agent" },
      mock: () => def.mock(ctx) as T,
    });
    return { output: result.data, costUsd: result.costUsd, model: result.model };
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
      `<author_context>\n${renderContext(def, { ...ctx, previousAttempt: null })}\n</author_context>`,
      `<review_task>Review attempt ${attempt} of the ${def.title}'s artifact. Score every rubric criterion by id.</review_task>`,
    ].join("\n\n");

    const result = await this.gateway.generate({
      model: this.models.get("critic"),
      system: CRITIC_SYSTEM_PROMPT,
      user,
      schema: CriticReviewSchema,
      schemaName: "critic_review",
      attribution: { ...attribution, purpose: "critic" },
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
