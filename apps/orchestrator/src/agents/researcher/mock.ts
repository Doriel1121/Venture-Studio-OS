import type { Evidence } from "../common.js";
import { FIXTURE_IDS } from "../contracts.js";
import type { AgentContext } from "../types.js";
import type { ResearchOutput } from "./schema.js";

type Confidence = Evidence["confidence"];

const [GROWTH_ENGINEER, HEAD_OF_GROWTH] = FIXTURE_IDS.personas;
const [PP_FLICKER, PP_EFFORT, PP_ROLLOUT, PP_TRUST] = FIXTURE_IDS.painPoints;
const [OPTIMIZELY, VWO, LAUNCHDARKLY, STATSIG, GROWTHBOOK] = FIXTURE_IDS.competitors;

const rice = (reach: number, impact: number, confidence: number, effort: number) => ({
  reach,
  impact,
  confidence,
  effort,
  score: Math.round(((reach * impact * (confidence / 100)) / effort) * 100) / 100,
});

/**
 * Builds evidence honestly from whatever research is available: a claim is sourced only when a
 * provided source's title/quote matches one of the keywords; otherwise it becomes an assumption.
 */
function evidenceFactory(ctx: AgentContext) {
  const sources = ctx.research?.sources ?? [];
  const used = new Set<string>();
  const cite = (claim: string, keywords: string[], confidence: Confidence): Evidence => {
    const src = sources.find((s) => keywords.some((k) => `${s.title ?? ""} ${s.quote}`.toLowerCase().includes(k.toLowerCase())));
    if (!src) return assume(claim, confidence === "high" ? "medium" : confidence);
    used.add(src.url);
    return { claim, sourceUrl: src.url, quote: src.quote, isAssumption: false, confidence };
  };
  const assume = (claim: string, confidence: Exclude<Confidence, "high"> = "low"): Evidence => ({
    claim,
    sourceUrl: null,
    quote: null,
    isAssumption: true,
    confidence,
  });
  return { cite, assume, usedCount: () => used.size };
}

export function mockResearch(ctx: AgentContext): ResearchOutput {
  const { cite, assume, usedCount } = evidenceFactory(ctx);
  const profileUrl = (name: string) => ctx.product.profile.knownCompetitors.find((c) => c.name === name)?.url ?? null;

  const flickerEv = cite("Teams using client-side testing tools report visible flicker on variant pages.", ["flicker"], "medium");
  const effortEv = cite("Implementing each variant consumes engineering time that competes with roadmap work.", ["engineering time", "implement"], "medium");
  const edgeEv = cite("Rendering variants at the edge removes the flicker caused by client-side DOM swaps.", ["edge"], "medium");

  const painPoints: ResearchOutput["painPoints"] = [
    {
      id: PP_FLICKER,
      title: "Client-side testing causes flicker and Core Web Vitals regressions",
      description:
        "Client-side snippets load asynchronously and swap the DOM after first paint, so visitors briefly see the control (flicker). Anti-flicker snippets hide the page until the tool loads, trading flicker for slower LCP. Engineers get blamed for CWV regressions they cannot fix without removing the tool.",
      personaIds: [GROWTH_ENGINEER, HEAD_OF_GROWTH],
      severity: 4,
      frequency: 5,
      currentWorkaround:
        "Anti-flicker snippet with a timeout, limiting tests to below-the-fold elements, or building a bespoke server-side split in the app — each costs either performance, test scope or weeks of engineering.",
      quantifiedImpact: null,
      evidence: [flickerEv, assume("Estimate: anti-flicker snippets add a few hundred ms to LCP on slow connections; needs measurement on a sample of sites.", "medium")],
      confidence: flickerEv.isAssumption ? "low" : "medium",
    },
    {
      id: PP_EFFORT,
      title: "Every variant needs hand-coded implementation and later cleanup",
      description:
        "Beyond trivial copy changes, variants require an engineer to implement, QA and later remove the losing code path. Visual editors break on component-based SPAs (React/Next.js), so engineer-led teams fall back to code, and experiment throughput is capped by sprint capacity.",
      personaIds: [GROWTH_ENGINEER, HEAD_OF_GROWTH],
      severity: 4,
      frequency: 4,
      currentWorkaround: "Feature flags wrapped around hand-written variants, tracked in Jira; stale flags cleaned up in periodic 'flag debt' sprints.",
      quantifiedImpact: null,
      evidence: [effortEv, assume("Estimate: 1-3 engineer-days per non-trivial variant including QA and cleanup; to be validated in interviews.", "low")],
      confidence: effortEv.isAssumption ? "low" : "medium",
    },
    {
      id: PP_ROLLOUT,
      title: "Winning variants take weeks to reach production",
      description:
        "After a test reaches significance, the winner must be re-implemented cleanly (the test code is often throwaway), reviewed and released. The result sits in a backlog while the gain is not realised, and sometimes never ships.",
      personaIds: [HEAD_OF_GROWTH, GROWTH_ENGINEER],
      severity: 3,
      frequency: 3,
      currentWorkaround: "Leave the experiment running at 100% allocation as a de-facto release, accumulating tool cost and technical debt.",
      quantifiedImpact: null,
      evidence: [assume("Assumption: time from significant result to merged winner is commonly 2-6 weeks; no source in this evidence set measures it.", "low")],
      confidence: "low",
    },
    {
      id: PP_TRUST,
      title: "Results are hard to trust (peeking, SRM, underpowered tests)",
      description:
        "Teams peek at fixed-horizon tests, miss sample-ratio mismatches caused by bots or redirects, and call winners on underpowered samples. Stakeholders learn to distrust results, which slows decisions further.",
      personaIds: [HEAD_OF_GROWTH],
      severity: 4,
      frequency: 2,
      currentWorkaround: "A data scientist re-analyses exports in notebooks, or the team adopts a warehouse-native stats tool alongside the testing tool.",
      quantifiedImpact: null,
      evidence: [assume("Assumption: SRM and peeking are widespread in teams without a dedicated experimentation data scientist; common in practitioner literature but not in this evidence set.", "medium")],
      confidence: "low",
    },
  ];

  const competitors: ResearchOutput["competitors"] = [
    {
      id: OPTIMIZELY,
      name: "Optimizely",
      url: profileUrl("Optimizely"),
      segment: "enterprise_suite",
      positioning: "Enterprise digital experience platform bundling web experimentation, feature experimentation, CMS and commerce.",
      targetCustomer: "Enterprises (1,000+ employees) with dedicated CRO and experimentation teams",
      pricingModel: "enterprise_quote",
      pricePoints: [{ plan: "Web / Feature Experimentation", priceUsdPerMonth: null, billingBasis: "Annual contract, traffic (MAU/impressions) based", notes: "No public list price; sales-led." }],
      keyFeatures: ["Visual editor", "Server-side / feature experimentation SDKs", "Stats Engine (sequential)", "Personalization", "Edge delivery option"],
      strengths: ["Brand trust with enterprise buyers", "Mature statistics and governance", "Broad DXP suite for cross-sell"],
      weaknesses: ["Sales-led, high minimum contract excludes mid-market", "Client-side web product carries flicker risk", "Implementation still engineer-heavy for code variants"],
      architecture: "hybrid",
      differentiationVsUs: "They win on breadth, governance and enterprise procurement; we win on self-serve price, edge-first zero-flicker by default and automated winner PRs.",
      threatLevel: 3,
      evidence: [assume("Positioning and sales-led pricing taken from the product profile and vendor positioning; verify on the pricing page.", "medium")],
    },
    {
      id: VWO,
      name: "VWO",
      url: profileUrl("VWO"),
      segment: "marketer_cro_tool",
      positioning: "Conversion optimization suite (testing, heatmaps, session recording) for marketers.",
      targetCustomer: "Marketing and CRO teams at SMB to mid-market companies",
      pricingModel: "tiered",
      pricePoints: [{ plan: "Starter", priceUsdPerMonth: 0, billingBasis: "Monthly tracked users (capped)", notes: "Free tier with limits; paid tiers by MTU — verify current numbers." }],
      keyFeatures: ["Visual editor", "Heatmaps and session recordings", "Bayesian stats", "Server-side testing add-on"],
      strengths: ["Marketer-friendly, no-code", "All-in-one CRO toolkit", "Accessible entry pricing"],
      weaknesses: ["Client-side snippet flicker / performance cost", "Weak fit for engineer-led, component-based apps", "Winning variants still require manual implementation"],
      architecture: "client_side",
      differentiationVsUs: "They win with non-technical marketers and qualitative insights; we win with engineering teams who refuse client-side performance cost.",
      threatLevel: 2,
      evidence: [flickerEv.isAssumption ? assume("Client-side snippet architecture implies flicker risk (structural inference).", "medium") : { ...flickerEv, claim: "Client-side tools in VWO's category are associated with visible flicker." }],
    },
    {
      id: LAUNCHDARKLY,
      name: "LaunchDarkly",
      url: profileUrl("LaunchDarkly"),
      segment: "feature_flag_platform",
      positioning: "Feature management platform with experimentation as an add-on.",
      targetCustomer: "Engineering organisations practising progressive delivery",
      pricingModel: "usage_based",
      pricePoints: [{ plan: "Experimentation add-on", priceUsdPerMonth: null, billingBasis: "Service connections / MAU plus add-on", notes: "Experimentation priced separately; verify." }],
      keyFeatures: ["Feature flags", "Progressive rollouts", "Edge SDKs", "Experimentation add-on"],
      strengths: ["Deep engineering adoption and trust", "Edge SDKs already exist", "Flags already wrap the code paths experiments need"],
      weaknesses: ["Experimentation is secondary to flags", "Variants are still hand-coded", "Cost escalates with MAU"],
      architecture: "hybrid",
      differentiationVsUs: "They own the flag layer inside engineering; we differentiate on AI-generated variants and automated winner PRs, and can coexist by integrating with their flags.",
      threatLevel: 4,
      evidence: [assume("Positioning from the product profile ('feature flags with experimentation').", "medium")],
    },
    {
      id: STATSIG,
      name: "Statsig",
      url: profileUrl("Statsig"),
      segment: "developer_experimentation",
      positioning: "Product experimentation, feature flags and analytics for engineers, with a generous free tier.",
      targetCustomer: "Product-led, engineer-heavy startups and scale-ups",
      pricingModel: "freemium",
      pricePoints: [{ plan: "Developer", priceUsdPerMonth: 0, billingBasis: "Event volume", notes: "Free tier; paid tiers metered by events — verify." }],
      keyFeatures: ["Feature gates", "Experiments with CUPED and sequential testing", "Product analytics", "Warehouse-native option"],
      strengths: ["Strong statistics", "Aggressive free tier", "Engineer-first developer experience"],
      weaknesses: ["Variants still hand-coded", "No automated winner-to-PR workflow", "Web visual testing is not the core"],
      architecture: "server_side",
      differentiationVsUs: "They win on stats depth and bundled analytics; we win on zero-code edge variants and closing the loop to a merged PR.",
      threatLevel: 5,
      evidence: [assume("Positioning from the product profile ('product experimentation and feature management for engineers').", "medium")],
    },
    {
      id: GROWTHBOOK,
      name: "GrowthBook",
      url: profileUrl("GrowthBook"),
      segment: "open_source",
      positioning: "Open-source, warehouse-native feature flags and experimentation.",
      targetCustomer: "Data-mature engineering teams that want self-hosting and warehouse control",
      pricingModel: "open_core",
      pricePoints: [
        { plan: "Open source (self-hosted)", priceUsdPerMonth: 0, billingBasis: "Free", notes: null },
        { plan: "Cloud Pro", priceUsdPerMonth: null, billingBasis: "Per seat", notes: "Per-seat pricing; verify current price." },
      ],
      keyFeatures: ["Warehouse-native stats", "Feature flags", "Visual editor", "Edge / SDK integrations"],
      strengths: ["Free self-hosting removes price objection", "Transparent stats", "Developer community"],
      weaknesses: ["Requires a data warehouse and setup effort", "No AI variant generation", "No automated winner PRs"],
      architecture: "hybrid",
      differentiationVsUs: "They anchor the price floor at $0; we must justify paid pricing with automation (AI variants + PRs) and hosted edge execution.",
      threatLevel: 4,
      evidence: [edgeEv.isAssumption ? assume("Open-source positioning from the product profile.", "medium") : { ...edgeEv, claim: "Edge rendering, which GrowthBook also supports via integrations, removes flicker — edge alone is not a moat." }],
    },
  ];

  return {
    executiveSummary:
      "Experimentation tooling is a mature, crowded market split between marketer-led client-side suites (VWO, Optimizely Web) and engineer-led flag/experimentation platforms (LaunchDarkly, Statsig, GrowthBook). The sharpest evidenced pains are client-side flicker and the engineering effort each variant requires; no competitor closes the loop from AI-generated variant to a merged winner pull request. Edge execution alone is not a moat — the defensible wedge is automation of the full lifecycle. Recommendation: go with conditions — validate the automated-PR value and willingness to pay with engineer-led mid-market teams on Next.js before expanding scope.",
    keyFindings: [
      "Flicker from client-side testing is the most frequently reported pain (severity 4, frequency 5).",
      "Variant implementation effort caps experiment throughput at sprint capacity (severity 4, frequency 4).",
      "5 of 5 analysed competitors require hand-coded or visual-editor variants; none generates a winner PR automatically.",
      "Statsig (free tier) and GrowthBook (open source) set a price floor of $0, so paid value must come from automation.",
      "Estimated SAM is ~$180M/yr across ~15,000 engineer-led teams in target markets (low confidence, bottom-up).",
    ],
    researchQuestions: [
      { id: "rq-flicker-prevalence", question: "Is client-side flicker a material, recurring pain for experimentation teams?", answer: "Yes — flicker is repeatedly reported and has an evidenced edge-side remedy; magnitude of CWV impact is still unmeasured.", status: "partially_answered", confidence: flickerEv.isAssumption ? "low" : "medium" },
      { id: "rq-implementation-bottleneck", question: "Does variant implementation effort limit how many experiments teams run?", answer: "Evidence indicates engineering time is the bottleneck; per-variant effort needs interview validation.", status: "partially_answered", confidence: effortEv.isAssumption ? "low" : "medium" },
      { id: "rq-winner-rollout", question: "How long does it take to ship a winning variant, and does anyone automate it?", answer: "No competitor automates winner PRs; time-to-ship is unmeasured in available evidence.", status: "partially_answered", confidence: "low" },
      { id: "rq-willingness-to-pay", question: "What will engineer-led mid-market teams pay given free alternatives?", answer: "Unknown; free tiers anchor expectations low. Requires a pricing test.", status: "unanswered", confidence: "low" },
    ],
    methodology: {
      approach: "Desk research over the live web evidence set, competitor positioning teardown from the product profile and vendor sites, structural analysis of client-side vs edge architectures, and bottom-up market sizing.",
      sourceTypes: [
        { type: "blog", count: usedCount(), notes: "Practitioner write-ups on flicker, engineering effort and edge rendering; anecdotal and possibly vendor-adjacent." },
        { type: "vendor_site", count: 0, notes: "Competitor positioning taken from the product profile; pricing pages not in the evidence set and must be verified." },
      ],
      sourcesConsulted: usedCount(),
      limitations: [
        "Small evidence set; no review-site (G2/Capterra) or community-thread sample large enough to quantify pain prevalence.",
        "Competitor price points not evidenced by pricing pages in this run; all marked 'verify'.",
        "Market sizing inputs are assumptions; no analyst report in the evidence set.",
        "No primary research (interviews) yet; all persona WTP signals are inferred.",
      ],
    },
    market: {
      categoryDefinition: "Software that assigns users to variants, measures outcomes and reports statistical results for web and product experiences (A/B, multivariate, feature experiments). Excludes pure analytics and pure feature-flag tools without experiment analysis.",
      adjacentCategories: ["Feature management", "Product analytics", "Digital experience platforms", "Personalization engines"],
      tam: {
        value: 1_080_000_000,
        low: 700_000_000,
        high: 1_500_000_000,
        unit: "usd_per_year",
        method: "bottom_up",
        calculation: "60,000 digital-product companies (50-5,000 employees) in NA, Western Europe and Israel × $18,000 average annual experimentation spend = $1.08B",
        assumptions: ["~60,000 companies of 50-5,000 employees with an in-house digital product in target regions", "$18,000 blended annual spend across tools and tiers"],
        confidence: "low",
        evidence: [assume("Estimate: company counts and average spend are studio assumptions pending analyst data.")],
      },
      sam: {
        value: 180_000_000,
        low: 110_000_000,
        high: 260_000_000,
        unit: "usd_per_year",
        method: "bottom_up",
        calculation: "60,000 × 25% engineer-led teams on edge-compatible stacks (Next.js, Vercel, Cloudflare) = 15,000 × $12,000 ACV = $180M",
        assumptions: ["25% of TAM companies are engineer-led and deploy on edge-capable platforms", "$12,000 ACV for a self-serve/pro tier"],
        confidence: "low",
        evidence: [edgeEv.isAssumption ? assume("Assumption: edge-capable hosting is common among modern web stacks.") : { ...edgeEv, claim: "Edge rendering is a viable delivery path for variants, defining the edge-compatible segment." }],
      },
      som: {
        value: 2_700_000,
        low: 1_200_000,
        high: 4_800_000,
        unit: "usd_per_year",
        method: "bottom_up",
        calculation: "15,000 SAM accounts × 1.5% share in 36 months = 225 customers × $12,000 ACV = $2.7M ARR",
        assumptions: ["1.5% share achievable via product-led GTM in 36 months", "Self-serve conversion without a sales team"],
        confidence: "low",
        evidence: [assume("Assumption: 1-2% SAM capture in 3 years is typical for a PLG developer tool entrant.")],
      },
      marketMaturity: "mature",
      buyingDynamics: "Head of Growth/PM owns budget; growth engineers hold veto via technical evaluation. Self-serve trials for < $15k ACV, security review above that. Switching cost is moderate: SDK swap plus historical results migration, usually timed at renewal.",
    },
    trends: [
      { id: "tr-edge-rendering", title: "Edge compute becomes the default delivery layer", description: "Modern frameworks and hosts run middleware at the CDN edge, making server-quality variant assignment available without origin changes.", direction: "tailwind", timeHorizon: "now", implication: "Ship first-class Next.js middleware and Cloudflare Workers integrations; edge is table stakes, not the moat.", confidence: edgeEv.isAssumption ? "low" : "medium", evidence: [edgeEv] },
      { id: "tr-ai-coding-agents", title: "AI coding agents normalise machine-authored pull requests", description: "Engineering teams increasingly accept PRs authored by AI tools when CI and review gates are in place.", direction: "tailwind", timeHorizon: "1_2_years", implication: "Position automated winner PRs as reviewed, CI-gated changes; trust features (diff clarity, tests) are critical.", confidence: "low", evidence: [assume("Assumption based on general market observation; no source in this evidence set.")] },
      { id: "tr-free-tier-compression", title: "Free tiers and open source compress entry pricing", description: "Developer-first competitors offer generous free tiers, anchoring price expectations near zero for basic testing.", direction: "headwind", timeHorizon: "now", implication: "Monetise automation (AI variants, PRs, guardrails) rather than assignment volume.", confidence: "medium", evidence: [assume("Structural inference from competitor packaging in the product profile.", "medium")] },
    ],
    competitors,
    competitiveLandscape: {
      summary: "The field splits into marketer-led client-side suites and engineer-led flag platforms. Enterprise suites own governance; developer platforms own statistics and flags; open source owns the price floor. Nobody owns the end-to-end automated loop from hypothesis to merged winner.",
      positioningAxes: {
        xAxis: "Marketer-led (−5) ↔ Engineer-led (+5)",
        yAxis: "Manual variant lifecycle (−5) ↔ Automated variant lifecycle (+5)",
        placements: [
          { competitorId: OPTIMIZELY, x: -1, y: -1 },
          { competitorId: VWO, x: -4, y: -2 },
          { competitorId: LAUNCHDARKLY, x: 4, y: -3 },
          { competitorId: STATSIG, x: 4, y: -2 },
          { competitorId: GROWTHBOOK, x: 3, y: -3 },
          { competitorId: "us", x: 3, y: 4 },
        ],
      },
      whitespace: ["Automated winner-to-pull-request workflow gated by customer CI", "AI-generated code variants for component-based apps (React/Next.js)", "Zero-flicker by default without a client snippet"],
      tableStakes: ["Sequential testing and SRM detection", "Next.js / edge SDKs", "SSO and audit log for mid-market", "GDPR-compliant data handling"],
    },
    personas: [
      {
        id: GROWTH_ENGINEER,
        name: "Growth Engineer",
        role: "Software engineer on a growth or experimentation team",
        firmographics: { companySize: "50-1000 employees", industries: ["B2B SaaS", "E-commerce", "Consumer subscription"], regions: ["North America", "Western Europe", "Israel"], techStack: ["Next.js / React", "Vercel or Cloudflare", "GitHub + CI"] },
        isBuyer: false,
        isUser: true,
        goals: ["Ship experiments without hand-coding each variant", "Keep Core Web Vitals green", "Avoid flag and variant code debt"],
        pains: ["Flicker and LCP regressions blamed on engineering", "Repetitive variant implementation and cleanup"],
        jobsToBeDone: ["When a PM asks for a test, I want the variant scaffolded and wired automatically, so I can review instead of build."],
        buyingTriggers: ["Performance regression traced to the testing snippet", "Experiment backlog exceeding sprint capacity"],
        objections: ["Trusting AI-generated code in production", "Vendor lock-in of experiment code", "Edge platform compatibility"],
        channels: ["r/nextjs", "r/webdev", "Hacker News", "X (engineering Twitter)", "Framework Discords"],
        willingnessToPay: { signal: "medium", rangeUsdPerMonth: "$0-$500 (influences, does not own budget)", rationale: "Strong free alternatives; engineers champion tools that remove toil but rarely hold budget." },
        evidence: [flickerEv, effortEv],
      },
      {
        id: HEAD_OF_GROWTH,
        name: "Head of Growth / PM",
        role: "Head of growth, product manager or CRO lead",
        firmographics: { companySize: "50-1000 employees", industries: ["B2B SaaS", "E-commerce", "Fintech"], regions: ["North America", "Western Europe", "Israel"], techStack: ["Product analytics (Amplitude/Mixpanel)", "Existing testing tool up for renewal"] },
        isBuyer: true,
        isUser: true,
        goals: ["Increase experiment velocity", "Prove revenue impact of experiments", "Reduce dependency on engineering"],
        pains: ["Few experiments per quarter due to engineering bottlenecks", "Winners stuck in the backlog", "Stakeholders distrust results"],
        jobsToBeDone: ["When a variant wins, I want it live in production the same week, so the gain shows up in this quarter's numbers."],
        buyingTriggers: ["New growth targets", "Testing-tool renewal", "Performance complaint from engineering"],
        objections: ["Price vs. incumbent", "Migration effort", "Statistical rigor"],
        channels: ["LinkedIn", "r/growthhacking", "r/SaaS", "Growth and CRO newsletters", "Experimentation conferences"],
        willingnessToPay: { signal: "medium", rangeUsdPerMonth: "$500-$2,000", rationale: "Owns tool budget; will pay above free tiers if time-to-ship winners and experiment volume measurably improve." },
        evidence: [effortEv, assume("Assumption: budget range inferred from mid-market SaaS tool spend; validate with a pricing test.")],
      },
    ],
    painPoints,
    jobsToBeDone: [
      { id: "jtbd-launch-without-sprint", personaId: HEAD_OF_GROWTH, situation: "When I have a conversion idea", motivation: "I want to launch a test without waiting for a sprint", outcome: "so I can learn this week", importance: 5, satisfaction: 2, painPointIds: [PP_EFFORT] },
      { id: "jtbd-ship-winner-safely", personaId: HEAD_OF_GROWTH, situation: "When a variant wins", motivation: "I want it merged to production safely", outcome: "so the gain is realised immediately", importance: 4, satisfaction: 1, painPointIds: [PP_ROLLOUT] },
      { id: "jtbd-zero-perf-cost", personaId: GROWTH_ENGINEER, situation: "When we run experiments on key pages", motivation: "I want zero performance cost", outcome: "so testing never hurts the metrics we optimise", importance: 5, satisfaction: 2, painPointIds: [PP_FLICKER] },
      { id: "jtbd-trust-results", personaId: HEAD_OF_GROWTH, situation: "When I present a result to leadership", motivation: "I want guardrails that catch invalid tests", outcome: "so decisions are not reversed later", importance: 4, satisfaction: 3, painPointIds: [PP_TRUST] },
    ],
    opportunities: [
      { id: "opp-edge-zero-flicker", title: "Zero-flicker edge assignment with no client snippet", rationale: "Most frequent pain with an evidenced technical remedy; a credible wedge for engineer-led teams.", painPointIds: [PP_FLICKER], personaIds: [GROWTH_ENGINEER], competitorGap: "VWO and Optimizely Web rely on client snippets; flag platforms need hand-coded variants.", estimatedImpact: "high", effortSignal: "medium", riceScore: rice(60, 2, 70, 3), confidence: "medium" },
      { id: "opp-ai-variant-generation", title: "AI-generated code variants for component apps", rationale: "Removes the engineering bottleneck that caps experiment throughput.", painPointIds: [PP_EFFORT], personaIds: [GROWTH_ENGINEER, HEAD_OF_GROWTH], competitorGap: "No analysed competitor generates code variants.", estimatedImpact: "high", effortSignal: "high", riceScore: rice(50, 2, 50, 4), confidence: "low" },
      { id: "opp-auto-winner-pr", title: "Winner shipped as a CI-gated pull request", rationale: "Closes the loop no competitor closes and directly moves the north-star metric.", painPointIds: [PP_ROLLOUT, PP_EFFORT], personaIds: [HEAD_OF_GROWTH, GROWTH_ENGINEER], competitorGap: "All competitors leave winner rollout as manual work.", estimatedImpact: "high", effortSignal: "medium", riceScore: rice(40, 2, 50, 3), confidence: "low" },
      { id: "opp-built-in-guardrails", title: "Sequential testing and SRM alerts by default", rationale: "Table stakes that also addresses result distrust.", painPointIds: [PP_TRUST], personaIds: [HEAD_OF_GROWTH], competitorGap: "Strong in Statsig/Optimizely, weak in marketer tools.", estimatedImpact: "medium", effortSignal: "low", riceScore: rice(30, 1, 80, 1.5), confidence: "medium" },
    ],
    risks: [
      { id: "risk-incumbent-copies-pr", category: "competitive", risk: "Statsig or LaunchDarkly ships AI variants and winner PRs, erasing the differentiator.", likelihood: 3, impact: 5, mitigation: "Move fast on PR quality and CI integration depth; build a data moat on variant outcomes.", earlyWarningSignal: "Competitor changelog or launch mentioning AI-generated variants or PRs." },
      { id: "risk-ai-code-trust", category: "technical", risk: "Generated variants or PRs break customer builds, destroying trust.", likelihood: 3, impact: 4, mitigation: "Only propose PRs that pass customer CI; small diffs; human review required.", earlyWarningSignal: "PR rejection rate > 30% in beta." },
      { id: "risk-free-tier-price-floor", category: "financial", risk: "Free alternatives prevent paid conversion at viable ACV.", likelihood: 4, impact: 4, mitigation: "Meter on automation (AI variants, PRs) rather than traffic; run a pricing test before launch.", earlyWarningSignal: "Trial-to-paid < 2% after 60 days." },
      { id: "risk-gdpr-edge-data", category: "regulatory", risk: "Edge assignment and event collection trigger GDPR consent requirements in the EU.", likelihood: 3, impact: 3, mitigation: "Cookie-less or first-party assignment keys, EU data residency, DPA template.", earlyWarningSignal: "Security questionnaires blocking EU deals." },
    ],
    validationPlan: [
      { id: "hyp-winner-pr-wtp", hypothesis: "We believe Heads of Growth at 50-1000 employee SaaS companies will pay ≥ $500/month for automated winner PRs.", riskiestAssumption: true, method: "fake_door", sampleSize: "200 targeted visitors from r/SaaS and LinkedIn to a pricing page with a 'Start trial' CTA", successThreshold: "≥ 6% click-through on the $500/month plan", linkedIds: ["opp-auto-winner-pr", HEAD_OF_GROWTH, "market-som"], costUsd: 120, durationDays: 14 },
      { id: "hyp-flicker-top-3-pain", hypothesis: "We believe growth engineers on Next.js rank flicker/CWV impact among their top-3 testing pains.", riskiestAssumption: false, method: "customer_interviews", sampleSize: "10 interviews with growth engineers at 50-1000 employee companies", successThreshold: "≥ 6/10 rank flicker in their top-3", linkedIds: [PP_FLICKER, GROWTH_ENGINEER], costUsd: 0, durationDays: 14 },
      { id: "hyp-ai-pr-acceptance", hypothesis: "We believe engineers will merge AI-generated variant PRs that pass CI with only minor edits.", riskiestAssumption: true, method: "concierge_mvp", sampleSize: "5 design partners, 20 generated PRs", successThreshold: "≥ 70% of PRs merged with ≤ 10 changed lines of review edits", linkedIds: ["opp-ai-variant-generation", "risk-ai-code-trust", PP_EFFORT], costUsd: 100, durationDays: 21 },
    ],
    profileCorrections: [
      { field: "problemStatement", currentBelief: "Client-side tools add flicker, need engineering time per variant and leave winners as manual work.", finding: "Flicker and engineering effort are supported by evidence; winner-rollout delay is plausible but unmeasured.", status: "refined" },
      { field: "differentiators", currentBelief: "Edge-side assignment is a key differentiator.", finding: "Edge delivery is increasingly table stakes (competitors offer edge SDKs); the defensible differentiator is automated variants and winner PRs.", status: "refined" },
      { field: "personas.head-of-growth.painPoints", currentBelief: "Few experiments per quarter due to engineering bottlenecks.", finding: "Consistent with evidence on engineering time; experiment counts not yet quantified.", status: "unverified" },
    ],
    recommendation: {
      decision: "go_with_conditions",
      rationale: "Evidenced pains (flicker, implementation effort) and an unoccupied automation whitespace justify building, but the biggest risk — willingness to pay against free tiers — is untested.",
      conditions: ["Fake-door pricing test reaches ≥ 6% CTR at $500/month", "≥ 70% of concierge AI PRs merged in design-partner pilot", "Edge assignment meets p99 < 10ms in prototype"],
      beachheadSegment: "Engineer-led growth teams at 50-1000 employee B2B SaaS companies running Next.js on Vercel or Cloudflare",
      mvpFocus: ["Edge assignment with zero flicker (Next.js middleware)", "Experiment builder with code-variant generation", "Sequential stats with SRM guardrails", "Automated winner PR to GitHub gated by CI"],
      explicitlyOutOfScope: ["Visual WYSIWYG editor for marketers (different persona)", "Personalization engine", "Mobile SDKs (web first)", "Warehouse-native analytics"],
      confidence: "medium",
    },
    openQuestions: [
      "What is the measured LCP cost of anti-flicker snippets across a sample of sites?",
      "How many experiments per quarter do target teams run today, and what caps them?",
      "Which metering unit (experiments, PRs, MTU) do buyers perceive as fair?",
      "Will security reviews permit a GitHub app with write access to open PRs?",
    ],
  };
}
