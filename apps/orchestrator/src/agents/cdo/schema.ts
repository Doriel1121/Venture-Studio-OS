import { z } from "zod";
import { EvidenceSchema } from "../common.js";

/**
 * CDO output: a complete, implementation-ready design specification.
 * Superset of DesignContract (screens[{id,name,requirementIds}], components[{id,name}]).
 * Everything referencable has a stable kebab-case id; validate.ts enforces referential integrity.
 */

const id = (example: string) => z.string().describe(`Stable kebab-case id, e.g. '${example}'. Referenced elsewhere; never rename between revisions.`);
const hex = (d: string) => z.string().describe(`${d}. Exactly '#RRGGBB' (6 hex digits, no alpha, no shorthand).`);

// ─── Principles & IA ──────────────────────────────────────────────────────────

export const DesignPrincipleSchema = z.object({
  id: id("dp-evidence-before-action"),
  name: z.string().describe("2-5 word principle name"),
  statement: z.string().describe("One-sentence, testable statement of the principle"),
  rationale: z.string().describe("Why this principle, tied to personas, pain points, research evidence or product constraints"),
  inPractice: z.array(z.string()).min(1).describe("Concrete design decisions in THIS spec that apply the principle"),
  tradeoff: z.string().describe("What we deliberately give up by following it"),
});

export const SitemapNodeSchema = z.object({
  id: id("nav-experiments"),
  label: z.string().describe("Exact label shown in navigation / breadcrumbs"),
  route: z.string().describe("URL path pattern, e.g. '/experiments/:experimentId/results'"),
  parentId: z.string().nullable().describe("Id of the parent sitemap node; null for top-level nodes"),
  screenId: z.string().nullable().describe("Screen id rendered at this node; null for pure grouping nodes"),
  inPrimaryNav: z.boolean().describe("Shown in the persistent primary navigation"),
  navOrder: z.number().int().min(0).nullable().describe("Order within primary nav (0-based); null when not in primary nav"),
  icon: z.string().nullable().describe("Icon name from the chosen icon set (e.g. Lucide 'flask-conical'); null if none"),
  description: z.string().describe("What the user finds here"),
});

export const InformationArchitectureSchema = z.object({
  navigationModel: z.string().describe("Navigation pattern and why (e.g. collapsible left sidebar + breadcrumbs + contextual tabs)"),
  sitemap: z.array(SitemapNodeSchema).min(1).describe("Flat list of nodes; hierarchy via parentId. Every screen must appear at least once."),
  urlConventions: z.array(z.string()).describe("Rules for routes, query-string state (filters, tabs), deep-linking"),
  globalElements: z.array(z.string()).describe("Elements present on every authenticated screen (shell, command palette, toasts...)"),
});

// ─── Design tokens ────────────────────────────────────────────────────────────

export const ColorTokenSchema = z.object({
  id: id("color-text-primary"),
  name: z.string().describe("Semantic token name, dot-separated, e.g. 'color.text.primary'"),
  category: z.enum(["background", "surface", "text", "border", "accent", "status", "focus", "data_viz"]),
  lightHex: hex("Value in light theme"),
  darkHex: hex("Value in dark theme"),
  contrastRequirement: z
    .enum(["text_4_5", "large_text_3", "ui_3", "none"])
    .describe(
      "WCAG 2.2 minimum against the paired background: text_4_5 (1.4.3 body text), large_text_3 (>=24px or >=18.66px bold), " +
        "ui_3 (1.4.11 non-text: borders of inputs, icons, focus rings, chart marks), none (backgrounds, decorative). Every 'text' token needs text_4_5 or large_text_3.",
    ),
  pairedBackgroundTokenId: z
    .string()
    .nullable()
    .describe("Color token id this color is rendered on (worst-case background). Required unless contrastRequirement is 'none'."),
  contrastRatioLight: z.number().min(1).max(21).nullable().describe("WCAG contrast ratio vs paired background in light theme, 2 decimals. Null only when requirement is 'none'."),
  contrastRatioDark: z.number().min(1).max(21).nullable().describe("WCAG contrast ratio vs paired background in dark theme, 2 decimals. Null only when requirement is 'none'."),
  cssVariable: z.string().describe("CSS custom property, e.g. '--color-text-primary'"),
  tailwindName: z.string().describe("Tailwind theme key, e.g. 'fg' used as 'text-fg'"),
  usage: z.string().describe("Where to use it and where NOT to use it"),
});

export const FontFamilySchema = z.object({
  id: id("font-sans"),
  name: z.string().describe("Family name, e.g. 'Inter'"),
  stack: z.string().describe("Full CSS font-family stack with fallbacks"),
  source: z.string().describe("How it is loaded (e.g. next/font self-hosted, variable font, subset latin) and its license"),
  usage: z.string(),
});

export const TypographyTokenSchema = z.object({
  id: id("type-body-md"),
  name: z.string().describe("Token name, e.g. 'text.body.md'"),
  fontFamilyId: z.string().describe("FontFamily id"),
  sizePx: z.number().min(10).max(96),
  lineHeightPx: z.number().min(10).max(128).describe("Absolute line height in px; must be >= sizePx"),
  weight: z.number().int().min(100).max(900),
  letterSpacingEm: z.number().min(-0.1).max(0.2).describe("Tracking in em, e.g. -0.01"),
  textTransform: z.enum(["none", "uppercase"]),
  numeric: z.enum(["proportional", "tabular"]).describe("font-variant-numeric; use 'tabular' for metrics, tables, counters"),
  tailwindClass: z.string().describe("Tailwind utility (custom) e.g. 'text-body-md'"),
  usage: z.string(),
});

export const SpacingTokenSchema = z.object({
  id: id("space-4"),
  name: z.string().describe("e.g. 'space.4'"),
  px: z.number().min(0).max(256).describe("Value in px; on a 4px grid (2px allowed only for hairline adjustments)"),
  tailwindKey: z.string().describe("Tailwind spacing key, e.g. '4' (=16px)"),
  usage: z.string(),
});

export const RadiusTokenSchema = z.object({
  id: id("radius-md"),
  name: z.string(),
  px: z.number().min(0).max(9999),
  tailwindClass: z.string(),
  usage: z.string(),
});

export const ElevationTokenSchema = z.object({
  id: id("elevation-2"),
  name: z.string(),
  level: z.number().int().min(0).max(5),
  shadowLight: z.string().describe("Full CSS box-shadow for light theme"),
  shadowDark: z.string().describe("Full CSS box-shadow (or border/overlay strategy) for dark theme"),
  zIndex: z.number().int().min(0).max(10000).describe("Stacking context for this layer"),
  usage: z.string(),
});

export const MotionTokenSchema = z.object({
  id: id("motion-fast"),
  name: z.string(),
  durationMs: z.number().int().min(0).max(2000),
  easing: z.string().describe("CSS easing, e.g. 'cubic-bezier(0.2, 0, 0, 1)'"),
  usage: z.string(),
  reducedMotion: z.string().describe("Behaviour under prefers-reduced-motion: reduce (e.g. 'opacity only, 0ms transform')"),
});

export const BreakpointSchema = z.object({
  id: id("bp-desktop"),
  name: z.enum(["mobile", "tablet", "desktop", "wide"]),
  minWidthPx: z.number().int().min(0).max(4000),
  columns: z.number().int().min(1).max(24),
  gutterPx: z.number().min(0).max(64),
  marginPx: z.number().min(0).max(128).describe("Outer page margin"),
  maxContentWidthPx: z.number().int().min(0).max(4000).nullable(),
  tailwindPrefix: z.string().describe("Tailwind responsive prefix, '' for base, e.g. 'md:'"),
});

export const DesignTokensSchema = z.object({
  colors: z.array(ColorTokenSchema).min(1),
  fontFamilies: z.array(FontFamilySchema).min(1),
  typography: z.array(TypographyTokenSchema).min(1),
  spacing: z.array(SpacingTokenSchema).min(1),
  radii: z.array(RadiusTokenSchema).min(1),
  elevation: z.array(ElevationTokenSchema).min(1),
  motion: z.array(MotionTokenSchema).min(1),
  breakpoints: z.array(BreakpointSchema).min(1),
});

// ─── Components ───────────────────────────────────────────────────────────────

export const COMPONENT_STATES = ["default", "hover", "focus", "active", "selected", "disabled", "loading", "error", "empty"] as const;

export const ComponentSchema = z.object({
  id: id("cmp-experiment-card"),
  name: z.string().describe("PascalCase component name used in code, e.g. 'ExperimentCard'"),
  category: z.enum(["layout", "navigation", "data_display", "input", "feedback", "overlay", "data_viz", "composite"]),
  purpose: z.string().describe("What job it does and when to use it vs alternatives"),
  interactive: z.boolean().describe("True if it receives focus or user input (then hover/focus/disabled states are mandatory)"),
  composedOf: z.array(z.string()).describe("Ids of other components in this spec it is built from"),
  basePrimitive: z.string().nullable().describe("Underlying library primitive, e.g. 'Radix Tabs' or 'shadcn/ui Card'; null if custom"),
  anatomy: z
    .array(z.object({ part: z.string(), description: z.string().describe("Content, size, spacing and alignment of the part"), tokenIds: z.array(z.string()).describe("Token ids used by this part") }))
    .min(1),
  variants: z.array(z.object({ name: z.string(), description: z.string(), whenToUse: z.string() })).describe("Visual/semantic variants"),
  sizes: z.array(z.object({ name: z.string(), spec: z.string().describe("Exact height/padding/typography, e.g. 'h 32px, px 12px, type-body-sm'") })),
  states: z
    .array(
      z.object({
        state: z.enum(COMPONENT_STATES),
        visual: z.string().describe("Exact visual change (token ids, borders, opacity, icons)"),
        behavior: z.string().describe("Interaction/behaviour in this state, incl. copy shown if any"),
      }),
    )
    .min(1),
  props: z
    .array(
      z.object({
        name: z.string(),
        type: z.string().describe("TypeScript type, e.g. \"'running' | 'paused'\" or '(id: string) => void'"),
        required: z.boolean(),
        defaultValue: z.string().nullable(),
        description: z.string(),
      }),
    )
    .min(1),
  accessibility: z.object({
    role: z.string().describe("ARIA role or native element, e.g. 'article', 'button', 'tablist'"),
    ariaAttributes: z.array(z.string()).describe("Required ARIA attributes and their values/source"),
    keyboard: z.array(z.object({ keys: z.string(), action: z.string() })).describe("Keyboard interactions; empty only for non-interactive components"),
    focusManagement: z.string().describe("Where focus goes on open/close/submit/error; focus-visible styling"),
    screenReader: z.string().describe("What is announced and when (live regions, labels)"),
  }),
  contentRules: z.array(z.string()).describe("Microcopy/content rules: max lengths, truncation, number formats"),
  dos: z.array(z.string()).min(1),
  donts: z.array(z.string()).min(1),
});

// ─── Screens ──────────────────────────────────────────────────────────────────

export const SCREEN_STATES = ["loading", "empty", "error", "partial", "success"] as const;

export const ScreenSchema = z.object({
  id: id("scr-results"),
  name: z.string(),
  route: z.string().describe("Route; must match a sitemap node"),
  purpose: z.string().describe("The single job the screen does for the user"),
  personaIds: z.array(z.string()).min(1).describe("Persona ids (from research / product profile)"),
  requirementIds: z.array(z.string()).describe("PRD requirement ids this screen implements"),
  storyIds: z.array(z.string()).describe("PRD user story ids served by this screen"),
  layout: z.object({
    mobile: z.string().describe("Layout < tablet breakpoint: columns, stacking order, what collapses/hides"),
    tablet: z.string(),
    desktop: z.string(),
  }),
  sections: z
    .array(
      z.object({
        id: id("sec-results-summary"),
        name: z.string(),
        priority: z.enum(["primary", "secondary", "tertiary"]).describe("Visual hierarchy weight"),
        componentIds: z.array(z.string()).describe("Component ids rendered in this section (in order)"),
        content: z.string().describe("Exactly what is shown, with sizes/tokens where relevant"),
      }),
    )
    .min(1)
    .describe("In top-to-bottom / reading order"),
  dataDisplayed: z
    .array(
      z.object({
        field: z.string(),
        source: z.string().describe("API/entity field it comes from, e.g. 'GET /experiments/:id → metrics[].liftCI95'"),
        format: z.string().describe("Exact formatting, e.g. '+2.4% (95% CI −0.3% to +5.1%)', tabular numerals"),
        refresh: z.string().describe("Freshness: static, on load, poll interval, realtime"),
      }),
    )
    .min(1),
  primaryAction: z.object({
    label: z.string().describe("Exact button label"),
    behavior: z.string().describe("What happens, incl. confirmation, optimistic update, navigation"),
    componentId: z.string().nullable(),
    enabledWhen: z.string().describe("Condition under which it is enabled; disabled-state tooltip copy"),
  }),
  secondaryActions: z.array(z.object({ label: z.string(), behavior: z.string() })),
  states: z
    .array(
      z.object({
        state: z.enum(SCREEN_STATES),
        trigger: z.string().describe("Exact condition that puts the screen in this state"),
        display: z.string().describe("What renders (skeletons, illustration, banner, which sections stay visible)"),
        headline: z.string().nullable().describe("Exact headline copy; null if none (e.g. skeleton)"),
        body: z.string().nullable().describe("Exact supporting copy"),
        cta: z.string().nullable().describe("Exact CTA label; null if none"),
      }),
    )
    .min(3)
    .describe("Must include loading, empty and error; add partial/success where relevant"),
  analyticsEvents: z
    .array(
      z.object({
        name: z.string().describe("snake_case object_action event name, e.g. 'experiment_launched'"),
        trigger: z.string(),
        properties: z.array(z.string()).describe("Event properties (no PII)"),
        successMetricIds: z.array(z.string()).describe("PRD success metric ids this event feeds; may be empty"),
      }),
    )
    .min(1),
  wireframe: z.string().describe("ASCII wireframe of the desktop layout (monospace, >= 8 lines, box-drawing or +-| characters) labelling sections by name"),
  accessibilityNotes: z.array(z.string()).describe("Screen-specific a11y: landmarks, heading order, focus on load, live regions"),
});

// ─── Flows ────────────────────────────────────────────────────────────────────

export const UserFlowSchema = z.object({
  id: id("flow-launch-experiment"),
  name: z.string(),
  personaId: z.string(),
  storyIds: z.array(z.string()).describe("PRD user story ids this flow realizes"),
  goal: z.string(),
  entryPoints: z.array(z.string()).min(1).describe("How users arrive (screen ids or external triggers like 'email notification')"),
  steps: z
    .array(
      z.object({
        id: id("step-configure-traffic"),
        screenId: z.string(),
        userAction: z.string(),
        systemResponse: z.string().describe("Exact system response, incl. feedback copy and timing"),
        componentIds: z.array(z.string()).describe("Components involved in this step"),
      }),
    )
    .min(2),
  successCriteria: z.string().describe("Observable end state; how we measure the flow succeeded"),
  targetTime: z.string().describe("Target task time / click count, e.g. '< 5 min, <= 12 interactions'"),
  edgeCases: z
    .array(
      z.object({
        id: id("edge-ci-failed"),
        scenario: z.string(),
        handling: z.string().describe("Exact UX handling incl. copy and recovery path"),
        screenId: z.string().nullable(),
      }),
    )
    .min(1),
});

// ─── Microcopy, a11y, responsive, data viz, handoff ───────────────────────────

export const MicrocopySchema = z.object({
  key: z.string().describe("i18n key, dot-separated, e.g. 'results.banner.inconclusive'"),
  text: z.string().describe("Exact English copy; ICU placeholders like {count} allowed"),
  context: z.string().describe("Where/when it appears"),
  screenId: z.string().nullable(),
  toneNotes: z.string().describe("Tone guidance and why this wording"),
});

export const AccessibilityItemSchema = z.object({
  id: id("a11y-contrast-minimum"),
  successCriterion: z.string().describe("WCAG 2.2 SC number, e.g. '1.4.3'"),
  name: z.string().describe("SC name, e.g. 'Contrast (Minimum)'"),
  level: z.enum(["A", "AA"]),
  howMet: z.string().describe("Concrete design decision that satisfies it, referencing tokens/components"),
  verification: z.string().describe("How Dev/QA verifies it (tool, manual test)"),
});

export const ResponsiveStrategySchema = z.object({
  approach: z.string().describe("Mobile-first / desktop-first and why, given personas and usage contexts"),
  perBreakpoint: z.array(z.object({ breakpointId: z.string(), behavior: z.string() })).min(1),
  tables: z.string().describe("How data tables adapt on small screens"),
  charts: z.string().describe("How charts adapt on small screens"),
  touchTargets: z.string().describe("Minimum target sizes and spacing"),
});

export const DataVisualizationSchema = z.object({
  principles: z.array(z.string()).min(1).describe("Statistical-honesty principles for showing experiment results"),
  charts: z
    .array(
      z.object({
        id: id("viz-lift-ci-forest"),
        name: z.string(),
        chartType: z.enum(["forest_plot", "line", "area", "bar", "sparkline", "stat_tile", "table", "funnel"]),
        question: z.string().describe("The single question the chart answers"),
        encoding: z.string().describe("x/y/color/shape encodings, axes, baselines, units"),
        uncertainty: z.string().describe("How confidence/credible intervals and sample size are shown"),
        componentId: z.string().describe("Component id that renders it"),
        screenIds: z.array(z.string()).min(1),
        colorTokenIds: z.array(z.string()).min(1),
      }),
    )
    .min(1),
  significanceStates: z
    .array(
      z.object({
        id: id("sig-significant-positive"),
        label: z.string().describe("Exact badge label"),
        condition: z.string().describe("Precise statistical condition that triggers it"),
        visualTreatment: z.string().describe("Color token, icon, weight — never color alone"),
        colorTokenId: z.string(),
        copy: z.string().describe("Exact explanatory copy shown next to the result"),
        allowedActions: z.string().describe("Which actions are enabled in this state (e.g. 'Ship winner' disabled)"),
      }),
    )
    .min(3),
  antiPatterns: z.array(z.string()).min(1).describe("Misleading patterns the UI must never show"),
});

export const HandoffNotesSchema = z.object({
  componentLibrary: z.string().describe("Recommended component library / primitives"),
  componentLibraryRationale: z.string(),
  styling: z.string().describe("Styling approach, Tailwind config mapping, CSS variables per theme"),
  iconography: z.string(),
  componentBuildOrder: z.array(z.string()).min(1).describe("Component ids in the order Dev should build them (foundations first)"),
  implementationNotes: z
    .array(z.object({ id: id("hn-theme-switching"), area: z.string(), note: z.string(), priority: z.enum(["must", "should", "could"]) }))
    .min(1),
});

export const OpenQuestionSchema = z.object({
  id: id("oq-mobile-support"),
  question: z.string(),
  impact: z.string().describe("What in the design changes depending on the answer"),
  owner: z.enum(["ceo", "cpo", "cdo", "cto", "researcher"]),
  blocking: z.boolean().describe("True if Dev cannot proceed without an answer"),
  proposedDefault: z.string().describe("What the design assumes until answered"),
});

// ─── Root ─────────────────────────────────────────────────────────────────────

export const DesignSpecSchema = z.object({
  overview: z.object({
    summary: z.string().describe("3-5 sentences: the experience being designed and its core bet"),
    experienceGoals: z.array(z.string()).min(1).describe("Measurable UX goals (e.g. 'Launch first experiment in < 10 min')"),
    outOfScope: z.array(z.string()).describe("What this spec intentionally does not design"),
  }),
  designPrinciples: z.array(DesignPrincipleSchema).min(3).max(7),
  informationArchitecture: InformationArchitectureSchema,
  designTokens: DesignTokensSchema,
  components: z.array(ComponentSchema).min(1),
  screens: z.array(ScreenSchema).min(1),
  nonUiRequirementIds: z
    .array(z.string())
    .describe("Functional or non-functional PRD ids with NO user-facing surface (storage, latency, retention, token entropy). Every functional 'must' requirement must be covered by >= 1 screen or listed here. Never invent ids."),
  userFlows: z.array(UserFlowSchema).min(1),
  microcopy: z.array(MicrocopySchema).min(1),
  accessibilityChecklist: z.array(AccessibilityItemSchema).min(1),
  responsiveStrategy: ResponsiveStrategySchema,
  dataVisualization: DataVisualizationSchema,
  handoffNotes: HandoffNotesSchema,
  evidence: z.array(EvidenceSchema).describe("Research evidence or labelled assumptions behind key design decisions"),
  openQuestions: z.array(OpenQuestionSchema),
});

export type DesignSpec = z.infer<typeof DesignSpecSchema>;
export type ColorToken = z.infer<typeof ColorTokenSchema>;
export type DesignComponent = z.infer<typeof ComponentSchema>;
export type DesignScreen = z.infer<typeof ScreenSchema>;
