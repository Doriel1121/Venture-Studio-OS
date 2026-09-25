import type { ProductProfile } from "@vsos/shared";

/**
 * Initial knowledge about OptiFlow AI. Items not yet validated by research are phrased as
 * hypotheses; the Researcher and CPO agents are expected to confirm or correct them.
 */
export const OPTIFLOW_PROFILE: ProductProfile = {
  vision:
    "Every product team ships decisions backed by experiments, with the winning variant merged to production automatically.",
  mission:
    "Make experimentation fast, flicker-free and hands-off: AI proposes experiments, the edge runs them, and the winner ships as a pull request.",
  problemStatement:
    "Hypothesis: client-side A/B testing tools add page weight and flicker, require engineering time to implement each variant, and leave winning variants as manual follow-up work, so teams run few experiments and act on results slowly.",
  valueProposition:
    "Run experiments at the edge with no flicker and no client SDK weight, let AI generate variants and analyse results, and ship the winner via an automatically generated pull request.",
  differentiators: [
    "Shipped: automated pull request for the winning variant, validated (test/lint/build) before it is proposed",
    "Shipped: deterministic statistical decision with guardrails; the LLM only explains it and can never override it",
    "Shipped: peeking protection while an experiment is live",
    "Planned: edge-side variant assignment (no client-side flicker, minimal latency)",
    "Planned: AI-generated experiment hypotheses and variant code",
    "Planned: sample-ratio-mismatch detection and sequential testing",
  ],
  category: "Experimentation and A/B testing platform",
  businessModel: "b2b_saas",
  targetMarkets: ["North America", "Western Europe", "Israel tech ecosystem"],
  personas: [
    {
      id: "growth-engineer",
      name: "Growth Engineer",
      role: "Software engineer on a growth or experimentation team",
      companySize: "50-1000 employees",
      goals: ["Ship experiments without hand-coding each variant", "Keep Core Web Vitals green", "Trustworthy results"],
      painPoints: [
        "Hypothesis: client-side SDKs cause flicker and hurt LCP/CLS",
        "Hypothesis: implementing and cleaning up variants is repetitive work",
      ],
      buyingTriggers: ["Performance regression traced to the testing tool", "Experiment backlog growing faster than capacity"],
      objections: ["Vendor lock-in", "Trusting AI-generated code in production", "Edge platform compatibility"],
      isBuyer: false,
      isUser: true,
    },
    {
      id: "head-of-growth",
      name: "Head of Growth / PM",
      role: "Head of growth, product manager or CRO lead",
      companySize: "50-1000 employees",
      goals: ["Increase experiment velocity", "Prove revenue impact", "Reduce dependency on engineering"],
      painPoints: ["Hypothesis: few experiments per quarter due to engineering bottlenecks", "Slow time from result to shipped winner"],
      buyingTriggers: ["New growth targets", "Replacing a legacy testing tool at renewal"],
      objections: ["Price vs. incumbent tools", "Migration effort", "Statistical rigor"],
      isBuyer: true,
      isUser: true,
    },
  ],
  jobsToBeDone: [
    "When I have a conversion idea, I want to launch a test without waiting on a sprint, so I can learn this week.",
    "When a variant wins, I want it merged to production safely, so the gain is realized immediately.",
    "When I run experiments, I want zero performance cost, so testing never hurts the metrics I'm optimizing.",
  ],
  pricing: [],
  knownCompetitors: [
    { name: "Optimizely", url: "https://www.optimizely.com", positioning: "Enterprise digital experience and experimentation", notes: null },
    { name: "VWO", url: "https://vwo.com", positioning: "Conversion optimization suite for marketers", notes: null },
    { name: "LaunchDarkly", url: "https://launchdarkly.com", positioning: "Feature flags with experimentation", notes: null },
    { name: "Statsig", url: "https://www.statsig.com", positioning: "Product experimentation and feature management for engineers", notes: null },
    { name: "GrowthBook", url: "https://www.growthbook.io", positioning: "Open-source feature flags and experimentation", notes: null },
  ],
  northStarMetric: {
    name: "Winning experiments shipped per customer per month",
    definition: "Count of experiments that reached significance and whose winning variant was merged to production",
    target: null,
  },
  okrs: [],
  brand: {
    voice: "Confident, technical, data-honest",
    toneRules: ["Lead with measurable outcomes", "Explain statistics plainly", "No hype words"],
    bannedPhrases: ["revolutionary", "game-changing", "10x"],
    primaryColors: [],
    typography: null,
  },
  technical: {
    preferredStack: [
      "TypeScript",
      "Next.js 15.2 (App Router, route handlers on the Node runtime)",
      "React 19",
      "Tailwind CSS 4",
      "PostgreSQL 16 + Prisma 6",
      "Vitest 4",
      "npm, three independent packages (platform, packages/optiflow-js, demo-shop)",
    ],
    hosting: "Local development only today (docker-compose Postgres); no deploy config yet",
    repositories: [
      {
        name: "optiflow",
        url: "https://github.com/Doriel1121/optiflow",
        purpose: "platform/ (dashboard + API + domain modules), packages/optiflow-js (React SDK), demo-shop/ (sample customer app the coding agent edits), docs/adr",
      },
    ],
    integrations: [
      "OpenAI Chat Completions (decision explanations only; template fallback without a key)",
      "GitHub REST API via personal access token (repository lookup, create pull request)",
      "git CLI (branch, commit, push, shallow clone)",
      "@optiflow/js React SDK (local file dependency)",
    ],
    constraints: [
      "The stats engine decides; the LLM only explains and must not alter the decision",
      "OptiFlow never merges pull requests; human review is required",
      "The coding agent needs filesystem, git and npm on the server (not serverless/edge compatible today)",
      "No PII: users are anonymous localStorage UUIDs",
      "demo-shop must stay independently clonable",
      "Target: edge variant assignment p99 < 10ms with no client-side flicker",
    ],
  },
  compliance: ["GDPR", "CCPA"],
  gtm: {
    motion: "product_led",
    channels: ["Developer communities", "Technical content / SEO", "X (Twitter)", "Reddit", "LinkedIn"],
    communities: ["r/webdev", "r/SaaS", "r/growthhacking", "r/nextjs"],
    launchDate: null,
  },
  constraints: ["Monthly budget is set in the Venture Studio OS", "Small AI-agent team; prefer managed services"],
  currentCapabilities: [
    "Create experiments with hypothesis, primary KPI, guardrail, date window and code mapping (POST /api/experiments)",
    "Experiment lifecycle state machine: start, stop, resume, keep control, auto-stop when the window ends",
    "React SDK @optiflow/js: <OptiFlowExperiment>/<Control>/<Treatment>, deterministic FNV-1a 50/50 assignment, forceVariant",
    "Exposure and conversion ingestion endpoints with per-user exposure dedupe and window enforcement",
    "Traffic simulator (20k users, flagged as simulated) and a simulated 'collect more' extension",
    "Frequentist two-proportion z-test with 95% CI, minimum sample (1,000/variant) and minimum practical lift (5%) policy",
    "Guardrail threshold checks producing GUARDRAIL_FAILED decisions",
    "Peeking protection: live experiments return EXPERIMENT_RUNNING until the window ends",
    "Plain-language AI explanation of each decision (OpenAI) with deterministic template fallback",
    "Promote-winner coding agent with deterministic code transforms (WRAPPER_JSX, COMPONENT_IMPORT, GET_VARIANT_LITERAL)",
    "Automated validation of the generated change (git diff --check, npm test/lint/build) before commit",
    "Branch/isolated-clone workspaces, push and GitHub PR creation (draft if validation fails), one PR per experiment",
    "Persisted, staged agent-run log and full audit trail with an activity page",
    "Live experiment snapshot (per-variant counts, window progress) and GitHub repository connect",
  ],
  knownGaps: [
    "No authentication, API keys or multi-tenancy; ingestion endpoints are public (CORS *)",
    "No edge/middleware assignment despite the edge positioning; assignment is client-side only",
    "No SRM check, sequential testing, Bayesian option, power calculator or multi-variant support; allocation is ignored (always 50/50)",
    "Analytics computed in memory from raw rows; no event batching, rate limiting or conversion dedupe",
    "Long synchronous API calls (PR generation up to 180s); the job queue is a stub",
    "Shell execution of user-supplied validation commands (remote code execution risk)",
    "Code changes are regex-based; the LLM code-generation interface exists but is unused",
    "No PR merge/close tracking (no GitHub webhook or App); token embedded in clone URL",
    "SDK is not built or published to npm; server and SDK hash keys can differ",
    "No CI, no deploy config, and no API/integration/e2e tests (23 unit tests only)",
  ],
  glossary: [
    { term: "Flicker", definition: "Original content briefly visible before a client-side variant is applied" },
    { term: "SRM", definition: "Sample ratio mismatch: observed traffic split deviates from the configured split" },
    { term: "Edge", definition: "Compute running in CDN points of presence close to the user" },
  ],
  links: [],
};
