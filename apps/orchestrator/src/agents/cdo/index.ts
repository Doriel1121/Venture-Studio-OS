import { blueprintTaskLine } from "../blueprint.js";
import { readUpstream, revisionBriefLine } from "../contracts.js";
import type { AgentContext, AgentDefinition, InsightCandidate } from "../types.js";
import { cdoActions } from "./actions.js";
import { mockDesignSpec } from "./mock.js";
import { SYSTEM_PROMPT } from "./prompt.js";
import { renderDesignSpec } from "./render.js";
import { DesignSpecSchema, type DesignSpec } from "./schema.js";
import { normalizeDesignSpec, validateDesignSpec } from "./validate.js";

function taskBrief(ctx: AgentContext): string {
  const prd = readUpstream(ctx, "cpo");
  const research = readUpstream(ctx, "researcher");
  const brand = ctx.product.profile.brand;
  const lines: string[] = [
    `Run goal: ${ctx.run.goal}`,
    `Produce the complete design specification for ${ctx.product.name}.`,
  ];
  if (ctx.run.options.instructions) lines.push(`CEO instructions for this run (binding): ${ctx.run.options.instructions}`);
  if (ctx.figma) lines.push(`The venture's Figma file "${ctx.figma.fileName}" already defines ${ctx.figma.tokens.length} token value(s) in <figma_design_tokens>. Build on them: keep their names and values for matching tokens, map them to your token ids, and list any change you make and why.`);
  const revisionLine = revisionBriefLine(ctx, "cdo");
  if (revisionLine) lines.push(revisionLine);

  if (prd) {
    const must = prd.requirements.filter((r) => r.priority === "must");
    const nfrs = prd.nonFunctionalRequirements ?? [];
    lines.push(
      `The PRD in <upstream_artifacts> is your contract. Coverage checklist — every one of these ${must.length} "must" requirements needs >= 1 screen ` +
        `(or, only if it has no user-facing surface at all, an entry in nonUiRequirementIds): ${must.map((r) => r.id).join(", ") || "(none)"}.`,
      `Realize every user story in at least one user flow: ${prd.userStories.map((s) => `${s.id} (persona ${s.personaId})`).join(", ") || "(none)"}.`,
      `Map analytics events to these success metric ids where relevant: ${prd.successMetrics.map((m) => m.id).join(", ") || "(none)"}.`,
    );
    if (nfrs.length) lines.push(`These non-functional ids are valid on a screen or in nonUiRequirementIds (they do not each need a screen): ${nfrs.map((n) => n.id).join(", ")}.`);
  } else {
    lines.push("No conforming PRD is available. Derive screens from the product profile's jobs-to-be-done, leave requirementIds/storyIds empty, and raise a blocking open question owned by the CPO.");
  }
  lines.push(
    research
      ? `Use persona ids from the research dossier (${research.personas.map((p) => p.id).join(", ")}) and address the highest-severity pain points visibly in the UI.`
      : "No research dossier is available: use persona ids from the product profile in <product>.",
  );
  lines.push(
    brand?.primaryColors.length
      ? `Build the accent palette from the brand colors (${brand.primaryColors.join(", ")}), adjusting lightness only as needed to pass contrast; say so in usage notes.`
      : "The profile defines no brand colors: choose an accent, justify it, and raise an open question for the CEO.",
  );
  if (brand?.bannedPhrases.length) lines.push(`Never use these banned phrases in any copy: ${brand.bannedPhrases.join(", ")}.`);
  lines.push(
    "Compute every declared contrast ratio from the hex values (both themes) — they are recomputed and must match within 0.2.",
    "Every screen needs loading, empty and error states with exact copy; every interactive component needs default, hover, focus and disabled states.",
    ctx.research ? "Cite only URLs from <research_evidence>; label everything else as an assumption." : "No research evidence was gathered: mark all evidence as assumptions (sourceUrl null).",
  );
  if (ctx.ceoFeedback.length) lines.push("Address every point in <ceo_feedback> explicitly.");
  if (ctx.previousAttempt) lines.push("Revise <previous_attempt>: fix every reviewer issue and keep ids stable so downstream references stay valid.");
  const blueprint = blueprintTaskLine("cdo", ctx.blueprint);
  if (blueprint) lines.push(blueprint);
  return lines.join("\n");
}

function summarize(o: DesignSpec) {
  const flowSteps = o.userFlows.reduce((s, f) => s + f.steps.length, 0);
  const edgeCases = o.userFlows.reduce((s, f) => s + f.edgeCases.length, 0);
  const textTokens = o.designTokens.colors.filter((c) => c.contrastRequirement !== "none");
  const minContrast = Math.min(...textTokens.flatMap((c) => [c.contrastRatioLight ?? 21, c.contrastRatioDark ?? 21]));
  return {
    title: `Design spec: ${o.screens.length} screens, ${o.components.length} components`,
    summary:
      `${o.overview.summary.split(". ").slice(0, 2).join(". ").replace(/\.?$/, ".")} ` +
      `The spec covers ${o.screens.length} screens, ${o.components.length} components, ${o.userFlows.length} user flows (${flowSteps} steps, ${edgeCases} edge cases) and a two-theme token set ` +
      `verified against WCAG 2.2 AA (${o.accessibilityChecklist.length} success criteria addressed).`,
    highlights: [
      ...o.designPrinciples.slice(0, 3).map((p) => `${p.name}: ${p.statement}`),
      `${o.designTokens.colors.length} color tokens in light + dark; lowest contrast-bearing pair ${Number.isFinite(minContrast) ? `${minContrast.toFixed(2)}:1` : "n/a"}`,
      `${o.dataVisualization.significanceStates.length} significance states defined with statistical conditions and allowed actions`,
      `Build order: ${o.handoffNotes.componentBuildOrder.join(" → ")}`,
      ...(o.openQuestions.some((q) => q.blocking) ? [`Blocking open questions: ${o.openQuestions.filter((q) => q.blocking).map((q) => q.id).join(", ")}`] : []),
    ],
  };
}

function insights(o: DesignSpec): InsightCandidate[] {
  const accent = o.designTokens.colors.find((c) => c.category === "accent");
  const fonts = o.designTokens.fontFamilies.map((f) => f.name).join(" + ");
  const out: InsightCandidate[] = [
    {
      kind: "fact",
      content: `Design system: ${fonts}; accent ${accent ? `${accent.lightHex} (light) / ${accent.darkHex} (dark)` : "undefined"}; ${o.designTokens.spacing.length}-step 4px spacing scale; breakpoints ${o.designTokens.breakpoints.map((b) => `${b.name} ${b.minWidthPx}px`).join(", ")}.`,
      tags: ["design-system", "tokens"],
    },
    {
      kind: "fact",
      content: `Screen inventory: ${o.screens.map((s) => `${s.id} (${s.route})`).join(", ")}. Components: ${o.components.map((c) => c.id).join(", ")}.`,
      tags: ["design", "ia", "screens"],
    },
    {
      kind: "strategy",
      content: `Design principles: ${o.designPrinciples.map((p) => `${p.name} — ${p.statement}`).join(" | ")}`,
      tags: ["design", "principles"],
    },
    {
      kind: "insight",
      content: `Results UI rules: ${o.dataVisualization.principles.slice(0, 4).join("; ")}.`,
      tags: ["data-viz", "statistics", "trust"],
    },
    {
      kind: "strategy",
      content: `Handoff stack: ${o.handoffNotes.componentLibrary}. Build order: ${o.handoffNotes.componentBuildOrder.join(" → ")}.`,
      tags: ["handoff", "frontend"],
    },
  ];
  const blocking = o.openQuestions.filter((q) => q.blocking);
  if (blocking.length) {
    out.push({
      kind: "insight",
      content: `Open design dependencies: ${blocking.map((q) => `${q.question} (owner ${q.owner}; default: ${q.proposedDefault})`).join(" | ")}`,
      tags: ["open-questions", "design"],
    });
  }
  return out;
}

export const agent: AgentDefinition<DesignSpec> = {
  actions: cdoActions,
  role: "cdo",
  title: "Chief Design Officer",
  description:
    "Turns the PRD into an implementation-ready design specification: principles, information architecture, two-theme design tokens with verified WCAG contrast, fully specified components, screens with every state and exact copy, user flows with edge cases, data-visualization rules, and developer handoff notes.",
  artifactType: "design_spec",
  dependsOn: ["analyst", "researcher", "cpo"],
  requires: ["cpo"],
  approval: { type: "design", required: true },
  schema: DesignSpecSchema,
  schemaName: "design_spec",
  systemPrompt: SYSTEM_PROMPT,
  rubric: {
    passThreshold: 7.5,
    criteria: [
      {
        id: "requirement_coverage",
        description:
          "Every PRD must-have requirement is realized by at least one screen (or justified as non-UI), every user story by a user flow, with correct PRD ids; no scope silently added or dropped; won't-haves not designed.",
        weight: 1.5,
        blocking: true,
      },
      {
        id: "accessibility",
        description:
          "Meets WCAG 2.2 AA by design: all contrast pairs pass in both themes with correct ratios, meaning never by color alone, complete keyboard maps and focus management per component, ARIA per APG, target size, focus not obscured, live regions; checklist has concrete verification.",
        weight: 1.5,
        blocking: true,
      },
      {
        id: "implementability",
        description:
          "A frontend engineer can build pixel-accurate UI with no questions: exact token values mapped to CSS variables/Tailwind, component anatomy with dimensions, precisely typed props, every state specified, data sources and formats per screen, build order and library choices.",
        weight: 1.5,
        blocking: false,
      },
      {
        id: "design_system_consistency",
        description:
          "Screens reuse a coherent component set; spacing on the grid; semantic tokens used consistently (status colors only for meaning, one accent); no one-off values; components referenced by id everywhere.",
        weight: 1,
        blocking: false,
      },
      {
        id: "flow_completeness_and_edge_cases",
        description:
          "Flows cover each story end to end with realistic system responses and target times; loading/empty/error/partial states and edge cases (permissions, integrations down, timeouts, limits, conflicts, destructive actions) have concrete recovery UX.",
        weight: 1.25,
        blocking: false,
      },
      {
        id: "visual_hierarchy_and_clarity",
        description:
          "Each screen has one clear purpose and one primary action; section priority and wireframes show a deliberate hierarchy; responsive layouts per breakpoint are specific; IA is shallow with shareable deep links.",
        weight: 1,
        blocking: false,
      },
      {
        id: "microcopy_quality",
        description:
          "Copy is exact, on-brand (voice, tone rules, no banned phrases), action-oriented, explains what happened and what to do next, labels AI output, and is i18n-ready with keys and placeholders.",
        weight: 0.75,
        blocking: false,
      },
      {
        id: "data_viz_honesty",
        description:
          "Data displays never overstate: intervals and sample sizes always shown, zero baselines, no truncated magnitude axes, significance states with precise conditions from the stats engine, winner treatment only when supported, accessible table equivalents, explicit anti-patterns.",
        weight: 1.25,
        blocking: false,
      },
    ],
  },
  webResearch: (ctx) => ({
    query: `${ctx.product.profile.category ?? ctx.product.name} product UX patterns: dashboard information architecture, results visualization, onboarding, accessibility (WCAG 2.2) — ${ctx.product.profile.knownCompetitors.map((c) => c.name).slice(0, 5).join(", ")}`,
    focus:
      "How leading products in this category structure navigation, present results with uncertainty, handle empty/error states and onboarding; published accessibility and data-visualization guidance; user complaints about competitor UX. Prefer primary sources (product docs, design system sites, W3C).",
  }),
  memoryQuery: (ctx) =>
    `Design system, UX patterns, accessibility, data visualization and design review lessons for ${ctx.product.name} (${ctx.product.profile.category ?? "SaaS"}): ${ctx.run.goal}`,
  taskBrief,
  normalize: normalizeDesignSpec,
  validate: validateDesignSpec,
  summarize,
  render: renderDesignSpec,
  insights,
  mock: mockDesignSpec,
};
