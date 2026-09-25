import { FIXTURE_IDS, readUpstream } from "../contracts.js";
import type { Evidence } from "../common.js";
import type { AgentContext } from "../types.js";
import { mockComponents } from "./mock-components.js";
import { mockTokens } from "./mock-tokens.js";
import type { DesignScreen, DesignSpec } from "./schema.js";

const [SCR_LIST, SCR_BUILDER, SCR_RESULTS, SCR_PR] = FIXTURE_IDS.screens;
const [CMP_SHELL, CMP_CARD, CMP_EDITOR, CMP_STATS, CMP_DIFF] = FIXTURE_IDS.designComponents;
const [REQ_EDGE, REQ_BUILDER, REQ_AI, REQ_STATS, REQ_DASH, REQ_PR] = FIXTURE_IDS.requirements;
const [US_LAUNCH, US_REVIEW, US_SHIP] = FIXTURE_IDS.userStories;
const [SM_EXPERIMENTS, SM_TIME_TO_SHIP, SM_LATENCY] = FIXTURE_IDS.successMetrics;
const [P_ENGINEER, P_GROWTH] = FIXTURE_IDS.personas;

/** Realistic, complete design spec for OptiFlow AI; stays consistent with whatever PRD fixture is upstream. */
export function mockDesignSpec(ctx: AgentContext): DesignSpec {
  const prd = readUpstream(ctx, "cpo");
  const knownReqs = prd ? new Set(prd.requirements.map((r) => r.id)) : null;
  const knownStories = prd ? new Set(prd.userStories.map((s) => s.id)) : null;
  const knownMetrics = prd ? new Set(prd.successMetrics.map((m) => m.id)) : null;
  const reqs = (...ids: string[]) => (knownReqs ? ids.filter((i) => knownReqs.has(i)) : ids);
  const stories = (...ids: string[]) => (knownStories ? ids.filter((i) => knownStories.has(i)) : ids);
  const metrics = (...ids: string[]) => (knownMetrics ? ids.filter((i) => knownMetrics.has(i)) : ids);
  const storyPersona = (storyId: string, fallback: string) => prd?.userStories.find((s) => s.id === storyId)?.personaId ?? fallback;

  const sources = ctx.research?.sources ?? [];
  const cite = (i: number, claim: string, fallbackConfidence: Evidence["confidence"]): Evidence => {
    const s = sources[i];
    return s
      ? { claim, sourceUrl: s.url, quote: s.quote ?? null, isAssumption: false, confidence: "medium" }
      : { claim, sourceUrl: null, quote: null, isAssumption: true, confidence: fallbackConfidence };
  };

  const screens: DesignScreen[] = [
    {
      id: SCR_LIST,
      name: "Experiments",
      route: "/experiments",
      purpose: "Show every experiment and what needs attention now (significant results to ship, SRM failures, stalled tests), and start a new experiment.",
      personaIds: [P_GROWTH, P_ENGINEER],
      requirementIds: reqs(REQ_DASH, REQ_EDGE),
      storyIds: stories(US_REVIEW),
      layout: {
        mobile: "Single column: title + 'New experiment' full-width button, filter chips horizontally scrollable, ExperimentCard rows stacked (sparkline hidden, lift + badge kept). Summary strip becomes 2x2 grid.",
        tablet: "Rail shell; summary strip 4 tiles in one row; ExperimentCard rows full width with sparkline.",
        desktop: "Expanded shell; header row (title left, 'New experiment' right); summary strip 4 tiles; toolbar (search, status filter, sort); list of ExperimentCard rows, max content width 1280px.",
      },
      sections: [
        { id: "sec-list-header", name: "Page header", priority: "primary", componentIds: [CMP_SHELL], content: "h1 'Experiments' (type-display) + primary button 'New experiment'. Breadcrumb: Workspace / Experiments." },
        { id: "sec-list-summary", name: "Attention summary", priority: "primary", componentIds: [], content: "4 stat tiles: 'Ready to ship' (significant winners without PR), 'Needs fixing' (SRM / setup errors), 'Running', 'Shipped this month' (north-star). Each tile filters the list on click." },
        { id: "sec-list-toolbar", name: "Toolbar", priority: "secondary", componentIds: [], content: "Search by name/URL, status multi-select, sort (Needs attention ▾ default, Newest, Lift). Filter state in query string." },
        { id: "sec-list-items", name: "Experiment list", priority: "primary", componentIds: [CMP_CARD], content: "ExperimentCard rows, 25 per page with cursor pagination; groups: 'Needs attention', 'Running', 'Drafts', 'Finished'." },
      ],
      dataDisplayed: [
        { field: "Experiment summaries", source: "GET /api/experiments?status=&q=&cursor= → items[]", format: "Card per experiment (see ExperimentCard content rules)", refresh: "On load + every 60 s while tab visible" },
        { field: "Primary metric lift + CI", source: "items[].primaryResult (stats engine)", format: "'+3.2% [+0.8%, +5.6%]', tabular numerals", refresh: "With list" },
        { field: "Attention counts", source: "GET /api/experiments/summary", format: "Integer, thousands separators", refresh: "On load" },
        { field: "Edge health", source: "GET /api/edge/health → { status, p99Ms }", format: "'Edge: healthy · p99 4.1 ms'", refresh: "Every 60 s" },
      ],
      primaryAction: { label: "New experiment", behavior: "Navigates to /experiments/new (creates nothing until the first save).", componentId: null, enabledWhen: "Always, unless the plan's experiment limit is reached → disabled with tooltip 'You've reached 3 running experiments on the Free plan. Stop one or upgrade.'" },
      secondaryActions: [
        { label: "Review results", behavior: "Per-card next action → results screen." },
        { label: "Ship winner", behavior: "Per-card next action on significant winners → PR review screen." },
        { label: "Pause / Archive (bulk)", behavior: "Bulk-select mode; confirmation dialog listing affected experiments." },
      ],
      states: [
        { state: "loading", trigger: "First load or filter change with no cached data", display: "Summary tiles and 5 ExperimentCard skeletons; toolbar interactive.", headline: null, body: null, cta: null },
        { state: "empty", trigger: "Workspace has zero experiments", display: "Summary strip hidden; centered empty state with 3-step checklist (Install edge snippet ✓/✗, Connect GitHub ✓/✗, Create experiment).", headline: "Run your first flicker-free experiment", body: "Pick a page, let AI propose variants, and launch at the edge in minutes. Winners ship as a pull request.", cta: "New experiment" },
        { state: "partial", trigger: "Filters return zero results", display: "List area message; filters remain visible.", headline: "No experiments match these filters", body: "Try a different status or clear the search.", cta: "Clear filters" },
        { state: "error", trigger: "GET /api/experiments fails or times out (> 10 s)", display: "Inline error banner above the list; summary tiles show '—'.", headline: "We couldn't load your experiments", body: "Your running experiments are unaffected: assignment continues at the edge. Try again in a moment.", cta: "Retry" },
        { state: "success", trigger: "Bulk action completes", display: "Toast; affected cards update in place.", headline: "2 experiments paused", body: "Traffic now goes 100% to control.", cta: "Undo" },
      ],
      analyticsEvents: [
        { name: "experiments_list_viewed", trigger: "Screen mounted with data", properties: ["experiment_count", "attention_count", "filter_status"], successMetricIds: metrics(SM_EXPERIMENTS) },
        { name: "experiment_create_started", trigger: "'New experiment' clicked", properties: ["source: header | empty_state"], successMetricIds: metrics(SM_EXPERIMENTS) },
        { name: "experiment_next_action_clicked", trigger: "Card next action clicked", properties: ["experiment_id", "action", "significance"], successMetricIds: metrics(SM_TIME_TO_SHIP) },
      ],
      wireframe: [
        "+--------+-------------------------------------------------------------+",
        "| LOGO   | Workspace / Experiments        [Edge: healthy p99 4.1ms] ⌘K |",
        "|--------|-------------------------------------------------------------|",
        "| > Exps | Experiments                             [ New experiment ]  |",
        "|   Sett | +------------+ +------------+ +-----------+ +------------+  |",
        "|        | |Ready: 2    | |Needs fix: 1| |Running: 5 | |Shipped: 3  |  |",
        "|        | +------------+ +------------+ +-----------+ +------------+  |",
        "|        | [Search...........] [Status v] [Sort: Needs attention v]    |",
        "|        | NEEDS ATTENTION                                             |",
        "|        | +---------------------------------------------------------+ |",
        "|        | | Pricing CTA copy  [Running]  /pricing · 3 variants      | |",
        "|        | | Checkout conv +3.2% [+0.8,+5.6] [Significant] ~~~ [Ship]| |",
        "|        | +---------------------------------------------------------+ |",
        "|        | | Hero headline  [Running]  / · 2 variants  [SRM] [Fix]   | |",
        "|        | +---------------------------------------------------------+ |",
        "+--------+-------------------------------------------------------------+",
      ].join("\n"),
      accessibilityNotes: ["One h1; group labels are h2", "Stat tiles are buttons with aria-pressed reflecting the active filter", "List is a <ul> of <li><article>; result count announced after filtering: '5 experiments shown'"],
    },
    {
      id: SCR_BUILDER,
      name: "Experiment builder",
      route: "/experiments/new",
      purpose: "Go from idea to a launched, pre-registered edge experiment in under 10 minutes: target page, hypothesis and primary metric, variants (AI-proposed or manual), traffic and targeting, then pre-launch checks.",
      personaIds: [P_GROWTH, P_ENGINEER],
      requirementIds: reqs(REQ_BUILDER, REQ_AI, REQ_EDGE),
      storyIds: stories(US_LAUNCH),
      layout: {
        mobile: "Read-only review of drafts only: stepper collapses to 'Step 2 of 4' header; VariantEditor preview replaced with 'Open on desktop to edit variants' notice; Setup and Review steps fully usable.",
        tablet: "Stepper as horizontal tabs; VariantEditor stacks proposal panel above preview (preview 100% width).",
        desktop: "Left: vertical stepper (Setup, Variants, Traffic & targeting, Review & launch) 220px; center: step content; VariantEditor uses 360px proposal panel + fluid preview; sticky footer with Back / Save draft / Continue.",
      },
      sections: [
        { id: "sec-builder-stepper", name: "Stepper", priority: "secondary", componentIds: [CMP_SHELL], content: "4 steps with completion checkmarks; steps are links (non-linear navigation once visited)." },
        { id: "sec-builder-setup", name: "Setup", priority: "primary", componentIds: [], content: "Name, target URL pattern (with live match count 'Matches 1,240 pages'), hypothesis (template-guided), primary metric (select from tracked events), up to 3 secondary/guardrail metrics, MDE (default 2% relative) → computed required sample and estimated runtime." },
        { id: "sec-builder-variants", name: "Variants", priority: "primary", componentIds: [CMP_EDITOR], content: "VariantEditor: 'Generate with AI' produces up to 3 proposals; user accepts/edits; control + ≤ 3 variants." },
        { id: "sec-builder-traffic", name: "Traffic & targeting", priority: "primary", componentIds: [], content: "Traffic allocation slider (% of eligible visitors, default 100%), per-variant split (equal default, must sum to 100%), targeting rules (country, device, new vs returning, URL query), edge rollout scope (all POPs), sticky assignment by first-party cookie note." },
        { id: "sec-builder-review", name: "Review & launch", priority: "primary", componentIds: [CMP_EDITOR], content: "Summary of pre-registration (hypothesis, primary metric, MDE, sample, runtime), pre-launch checks (edge snippet detected, selectors found, CLS 0.00, estimated added latency p99), side-by-side compare, 'Launch experiment'." },
      ],
      dataDisplayed: [
        { field: "URL match count", source: "POST /api/targeting/preview → { matchedPages }", format: "'Matches 1,240 pages'", refresh: "Debounced 500 ms on input" },
        { field: "Required sample & runtime", source: "POST /api/stats/power → { perVariant, estimatedDays }", format: "'52,000 visitors per variant · ~14 days at current traffic'", refresh: "On MDE/metric/traffic change" },
        { field: "AI proposals", source: "POST /api/experiments/:id/variants/generate (streamed)", format: "Hypothesis + change list per proposal", refresh: "On demand" },
        { field: "Edge latency estimate", source: "GET /api/edge/health → p99Ms", format: "'Adds ~1.2 ms p99 at the edge (target < 10 ms)'", refresh: "On review step load" },
      ],
      primaryAction: { label: "Launch experiment", behavior: "Confirmation dialog summarizing traffic and runtime → POST /launch → toast 'Experiment live at the edge' → navigate to results (collecting state).", componentId: CMP_EDITOR, enabledWhen: "All required fields valid and all blocking pre-launch checks pass; otherwise disabled with tooltip listing the first failing check." },
      secondaryActions: [
        { label: "Save draft", behavior: "Autosaves every 2 s; explicit button confirms 'Draft saved'." },
        { label: "Generate with AI", behavior: "Streams up to 3 proposals into VariantEditor." },
        { label: "Discard draft", behavior: "Confirmation dialog; destructive button color.status.danger." },
      ],
      states: [
        { state: "loading", trigger: "Opening an existing draft", display: "Stepper visible; step content skeleton.", headline: null, body: null, cta: null },
        { state: "empty", trigger: "New experiment, nothing entered", display: "Setup step with placeholder examples and an 'Edge snippet not detected' checklist item if applicable.", headline: "What do you want to learn?", body: "Start with the page and the metric. You can let AI propose variants in the next step.", cta: "Continue" },
        { state: "partial", trigger: "AI generation returns fewer than 3 proposals or one fails", display: "Successful proposals shown; failed slot shows inline message.", headline: "2 of 3 proposals generated", body: "One proposal couldn't be generated for this page. Regenerate or add a variant manually.", cta: "Regenerate" },
        { state: "error", trigger: "Save or launch request fails", display: "Inline banner at top of step; inputs keep their values.", headline: "Your experiment wasn't launched", body: "Nothing changed for your visitors. Check your connection and try again; your draft is saved.", cta: "Try again" },
        { state: "success", trigger: "Launch succeeds", display: "Toast then redirect to results.", headline: "Experiment live at the edge", body: "Visitors are being assigned now. First results appear after about 100 conversions per variant.", cta: "View results" },
      ],
      analyticsEvents: [
        { name: "experiment_step_completed", trigger: "Continue on a valid step", properties: ["experiment_id", "step", "duration_ms"], successMetricIds: metrics(SM_EXPERIMENTS) },
        { name: "ai_variants_generated", trigger: "Proposal stream completes", properties: ["experiment_id", "proposal_count", "latency_ms"], successMetricIds: [] },
        { name: "ai_variant_accepted", trigger: "'Use this variant' clicked", properties: ["experiment_id", "proposal_id", "edited_before_accept"], successMetricIds: [] },
        { name: "experiment_launched", trigger: "Launch succeeds", properties: ["experiment_id", "variant_count", "ai_variant_count", "traffic_pct", "time_to_launch_ms", "edge_p99_ms"], successMetricIds: metrics(SM_EXPERIMENTS, SM_LATENCY) },
      ],
      wireframe: [
        "+--------+-------------------------------------------------------------+",
        "| shell  | Experiments / New experiment                    Saved ✓     |",
        "|        |-------------------------------------------------------------|",
        "|        | (1) Setup ✓   | Variants                                    |",
        "|        | (2) Variants  | [Control A][Variant B 33%][Variant C 33%][+]|",
        "|        | (3) Traffic   | +-------------------+ +-------------------+ |",
        "|        | (4) Review    | | AI proposal       | | PREVIEW  [D][T][M]| |",
        "|        |               | | Because ... will  | |                   | |",
        "|        |               | | [Use] [Regenerate]| |  [ hero CTA ]     | |",
        "|        |               | | Changes:          | |                   | |",
        "|        |               | | .hero-cta text -> | |  [Pick element]   | |",
        "|        |               | +-------------------+ +-------------------+ |",
        "|        |               | ✓ Selector found 3/3  ✓ CLS 0.00            |",
        "|        | [Back]                     [Save draft] [ Continue ->     ] |",
        "+--------+-------------------------------------------------------------+",
      ].join("\n"),
      accessibilityNotes: ["Stepper is an <ol> with aria-current='step'", "On Continue with errors, focus moves to an error summary listing links to each invalid field (GOV.UK pattern)", "Traffic split uses number inputs alongside sliders (sliders alone are not precise enough; 2.5.7 Dragging Movements)"],
    },
    {
      id: SCR_RESULTS,
      name: "Experiment results",
      route: "/experiments/:experimentId/results",
      purpose: "Tell the user, honestly and in plain language, whether a variant won, lost or is inconclusive, how confident we are, whether the data is trustworthy (SRM, guardrails), and what to do next.",
      personaIds: [P_GROWTH, P_ENGINEER],
      requirementIds: reqs(REQ_STATS, REQ_DASH),
      storyIds: stories(US_REVIEW),
      layout: {
        mobile: "Single column: verdict banner, stat tiles 2x2, forest plot rows full width (labels above whiskers), cumulative chart 200px high with 7-day window, health checks, 'Show as table' defaults on.",
        tablet: "Verdict + tiles row (4), forest plot full width, cumulative chart full width, health checks below.",
        desktop: "8/4 grid: left 8 cols StatsPanel (verdict, tiles, forest plot, cumulative chart); right 4 cols sticky sidebar: experiment details (hypothesis, pre-registered metric, MDE, dates), health checks, primary action.",
      },
      sections: [
        { id: "sec-results-header", name: "Header", priority: "secondary", componentIds: [CMP_SHELL], content: "h1 experiment name, status badge, tabs 'Results | Variants | Settings', 'Updated 3 min ago'." },
        { id: "sec-results-verdict", name: "Verdict and key numbers", priority: "primary", componentIds: [CMP_STATS], content: "Verdict banner + stat tiles for the primary metric." },
        { id: "sec-results-metrics", name: "Metrics", priority: "primary", componentIds: [CMP_STATS], content: "Forest plot of all variants × metrics (primary first, then guardrails); cumulative lift chart for the selected metric." },
        { id: "sec-results-sidebar", name: "Details and health", priority: "secondary", componentIds: [], content: "Pre-registration details, SRM check, guardrails, novelty warning, and the primary action." },
      ],
      dataDisplayed: [
        { field: "Per-variant visitors, conversions, rate", source: "GET /api/experiments/:id/results → variants[]", format: "48,210 · 1,928 · 4.00%", refresh: "Every 5 min (server recompute cadence)" },
        { field: "Relative lift and 95% always-valid CI", source: "results.variants[].liftPct, ciLowPct, ciHighPct", format: "'+3.2% (95% CI +0.8% to +5.6%)'", refresh: "Every 5 min" },
        { field: "Significance state", source: "results.significance (stats engine)", format: "Badge label from significance states", refresh: "Every 5 min" },
        { field: "SRM check", source: "results.srm → { pValue, expected, observed }", format: "'Split 50.1% / 49.9% (expected 50/50), p = 0.64'", refresh: "Every 5 min" },
        { field: "Guardrails", source: "results.guardrails[]", format: "'LCP p75 unchanged (2.1 s vs 2.1 s)'", refresh: "Every 5 min" },
      ],
      primaryAction: { label: "Ship winner", behavior: "Opens a dialog confirming variant and repo/branch → POST /api/experiments/:id/ship → navigates to PR review while the PR is generated.", componentId: CMP_STATS, enabledWhen: "Only in 'significant_positive' state with no SRM and no breached guardrail; otherwise disabled with tooltip explaining why (e.g. 'Not enough evidence yet: about 6 more days needed')." },
      secondaryActions: [
        { label: "Stop experiment", behavior: "Confirmation dialog: choose 'Keep control' (100% control) — never ships a variant." },
        { label: "Share results", behavior: "Copies a read-only link; results summary text for Slack." },
        { label: "Download CSV", behavior: "Exports the table view." },
      ],
      states: [
        { state: "loading", trigger: "Results request in flight with no cache", display: "Header real; StatsPanel skeleton (no fake axes).", headline: null, body: null, cta: null },
        { state: "empty", trigger: "Fewer than 100 conversions per variant", display: "Verdict banner 'Collecting data' with progress toward required sample; charts hidden; details sidebar visible.", headline: "Collecting data", body: "{visitors} of {required} visitors so far. We'll show results after about 100 conversions per variant, usually in {days} days.", cta: null },
        { state: "partial", trigger: "Some metrics failed to compute or events delayed > 1 h", display: "Available metrics shown; missing rows show 'Delayed' with warning icon.", headline: "Some metrics are delayed", body: "Checkout events haven't arrived for 2 hours. Results for other metrics are up to date.", cta: "View event health" },
        { state: "error", trigger: "Results endpoint fails", display: "StatsPanel error banner; header and sidebar details remain.", headline: "We couldn't compute results", body: "Your experiment is still running and collecting data. Try again in a few minutes.", cta: "Retry" },
        { state: "success", trigger: "Significance state reached (positive or negative)", display: "Verdict banner with state color and icon; 'Ship winner' enabled for positive.", headline: "Variant B wins on Checkout conversion", body: "+3.2% (95% CI +0.8% to +5.6%). The result holds up under sequential testing, so it's safe to act now.", cta: "Ship winner" },
      ],
      analyticsEvents: [
        { name: "results_viewed", trigger: "Screen mounted with data", properties: ["experiment_id", "significance", "days_running"], successMetricIds: [] },
        { name: "results_table_toggled", trigger: "'Show as table' toggled", properties: ["experiment_id", "on"], successMetricIds: [] },
        { name: "winner_ship_started", trigger: "'Ship winner' confirmed", properties: ["experiment_id", "variant_id", "hours_since_significance"], successMetricIds: metrics(SM_TIME_TO_SHIP) },
      ],
      wireframe: [
        "+--------+-------------------------------------------------------------+",
        "| shell  | Pricing CTA copy [Running]   Results | Variants | Settings   |",
        "|        |-------------------------------------------------------------|",
        "|        | +-----------------------------------------+ +-------------+ |",
        "|        | |▌✓ Variant B wins on Checkout conversion | | Hypothesis  | |",
        "|        | |  +3.2% (95% CI +0.8% to +5.6%)          | | Metric: ... | |",
        "|        | +-----------------------------------------+ | MDE 2%      | |",
        "|        | [Lift +3.2%] [Visitors 48k/52k] [9/14 d]    |-------------| |",
        "|        | Forest plot            0                    | SRM ✓ p=.64 | |",
        "|        | B checkout   ----|-----[--●--]----         | LCP ✓       | |",
        "|        | C checkout   ---[---■---]----------         |-------------| |",
        "|        | Cumulative lift  ~~~~~~~====              | [Ship winner]| |",
        "|        | [Show as table]                             +-------------+ |",
        "+--------+-------------------------------------------------------------+",
      ].join("\n"),
      accessibilityNotes: ["Verdict banner is the first content after h1 and is a polite live region", "Each chart has aria-label summary plus the table toggle", "Sidebar is an <aside> landmark labelled 'Experiment details'"],
    },
    {
      id: SCR_PR,
      name: "Ship winner (PR review)",
      route: "/experiments/:experimentId/ship",
      purpose: "Let the growth engineer verify the auto-generated pull request that hard-codes the winning variant and removes experiment code, confirm CI passed, and merge on GitHub with confidence.",
      personaIds: [P_ENGINEER, P_GROWTH],
      requirementIds: reqs(REQ_PR),
      storyIds: stories(US_SHIP),
      layout: {
        mobile: "Read-focused: PR header, CI checks list, change summary; diff files collapsed and unified only; 'View on GitHub' as the primary action instead of merge.",
        tablet: "Single column: header, CI, summary, unified diff.",
        desktop: "Two columns: left 8 cols diff viewer; right 4 cols sticky: CI checks, experiment result recap (compact StatsPanel), actions.",
      },
      sections: [
        { id: "sec-pr-header", name: "PR header", priority: "primary", componentIds: [CMP_SHELL, CMP_DIFF], content: "Breadcrumb Experiments / {name} / Ship; PR title, branch, repo, GitHub link." },
        { id: "sec-pr-ci", name: "CI checks", priority: "primary", componentIds: [CMP_DIFF], content: "Checks list and summary — the merge gate." },
        { id: "sec-pr-result-recap", name: "Result recap", priority: "secondary", componentIds: [CMP_STATS], content: "Compact StatsPanel: verdict + forest plot for the primary metric, so the reviewer sees why this ships." },
        { id: "sec-pr-diff", name: "Diff", priority: "primary", componentIds: [CMP_DIFF], content: "Change summary (AI summary labelled) + files accordion with unified/split diff." },
      ],
      dataDisplayed: [
        { field: "PR metadata", source: "GET /api/experiments/:id/pull-request → { number, url, headBranch, baseBranch, state }", format: "'#482 optiflow/ship-pricing-cta → main'", refresh: "On load" },
        { field: "CI checks", source: "GET /api/experiments/:id/pull-request/checks (GitHub Checks API proxy)", format: "Status label + duration '2m 14s'", refresh: "Poll every 15 s until all complete" },
        { field: "Diff", source: "GET /api/experiments/:id/pull-request/files", format: "Unified diff, Shiki highlighted", refresh: "On load; on regenerate" },
        { field: "Result recap", source: "GET /api/experiments/:id/results (cached)", format: "As results screen", refresh: "On load" },
      ],
      primaryAction: { label: "Merge on GitHub", behavior: "Opens the PR on GitHub in a new tab (merge happens under the customer's branch protection); screen polls PR state and shows 'Shipped' when merged.", componentId: CMP_DIFF, enabledWhen: "All required CI checks passed and PR is open; otherwise disabled with 'Waiting for CI: {n} checks running' or 'CI failed: fix or regenerate'." },
      secondaryActions: [
        { label: "Regenerate PR", behavior: "Closes the current PR and generates a new one (confirmation dialog)." },
        { label: "Close without shipping", behavior: "Closes PR, keeps experiment stopped at control." },
        { label: "Copy branch name", behavior: "Copies head branch to clipboard; toast 'Branch name copied'." },
      ],
      states: [
        { state: "loading", trigger: "PR is being generated (typically 30-90 s)", display: "Progress list: 'Reading repository ✓ → Writing change → Opening pull request → Running CI'; result recap visible.", headline: "Preparing your pull request", body: "We're applying Variant B to your code and removing the experiment. This usually takes about a minute.", cta: null },
        { state: "empty", trigger: "Winning variant requires no code change (CMS-managed content)", display: "Diff viewer empty variant.", headline: "No code changes needed", body: "This variant only changed content managed in your CMS. Mark it as shipped once you've published it there.", cta: "Mark as shipped" },
        { state: "partial", trigger: "PR opened, CI still running", display: "Diff visible; CI rows running; merge disabled.", headline: "Waiting for CI", body: "{done} of {total} checks finished. We'll enable merging when all required checks pass.", cta: null },
        { state: "error", trigger: "PR generation failed or CI failed", display: "Error banner with the failing step or check; diff shown if available.", headline: "CI failed on the generated pull request", body: "1 of 5 checks failed (unit-tests). Nothing was merged. Review the failure, then regenerate or fix the branch.", cta: "View failing check" },
        { state: "success", trigger: "PR merged on GitHub", display: "Success banner; experiment status 'Shipped'; north-star counter increments.", headline: "Winner shipped", body: "PR #{number} was merged into {baseBranch}. The experiment is now archived and its edge rule removed.", cta: "Back to experiments" },
      ],
      analyticsEvents: [
        { name: "pr_review_viewed", trigger: "Screen mounted with PR data", properties: ["experiment_id", "pr_number", "ci_status"], successMetricIds: [] },
        { name: "pr_regenerated", trigger: "Regenerate confirmed", properties: ["experiment_id", "reason"], successMetricIds: [] },
        { name: "winner_shipped", trigger: "PR state becomes merged", properties: ["experiment_id", "pr_number", "hours_from_significance_to_merge"], successMetricIds: metrics(SM_TIME_TO_SHIP, SM_EXPERIMENTS) },
      ],
      wireframe: [
        "+--------+-------------------------------------------------------------+",
        "| shell  | Experiments / Pricing CTA copy / Ship                       |",
        "|        |-------------------------------------------------------------|",
        "|        | Ship Variant B: pricing CTA copy               View on GH ↗ |",
        "|        | optiflow/ship-pricing-cta -> main · acme/web                |",
        "|        | +-----------------------------------------+ +-------------+ |",
        "|        | | AI summary: 3 files, +42 -17            | | CI 5/5 ✓    | |",
        "|        | | v src/components/PricingCta.tsx  +12 -4 | | ✓ lint      | |",
        "|        | |   - <Button>Start trial</Button>        | | ✓ unit      | |",
        "|        | |   + <Button>Start free trial</Button>   | | ✓ e2e       | |",
        "|        | | > src/experiments/pricing-cta.ts  +0 -13| |-------------| |",
        "|        | +-----------------------------------------+ | B +3.2% ✓   | |",
        "|        |                                             |[Merge on GH]| |",
        "+--------+-------------------------------------------------------------+",
      ].join("\n"),
      accessibilityNotes: ["CI summary is a polite live region; each status change announced once", "External links state 'opens in new tab' in their accessible name", "Diff rows have text +/− prefixes read by screen readers"],
    },
  ];

  // Keep the mock coherent with any PRD fixture: extra must-have requirements / stories land where they belong best.
  if (prd) {
    const covered = new Set(screens.flatMap((s) => s.requirementIds));
    const extras = prd.requirements.filter((r) => r.priority === "must" && !covered.has(r.id)).map((r) => r.id);
    const builder = screens[1];
    if (builder && extras.length) builder.requirementIds.push(...extras);
  }

  const flowStories = (...ids: string[]) => stories(...ids);
  const userFlows: DesignSpec["userFlows"] = [
    {
      id: "flow-launch-experiment",
      name: "Launch an AI-assisted experiment",
      personaId: storyPersona(US_LAUNCH, P_GROWTH),
      storyIds: flowStories(US_LAUNCH),
      goal: "Launch a pre-registered edge experiment with AI-proposed variants without engineering help.",
      entryPoints: [SCR_LIST, "Empty-state checklist on first login"],
      steps: [
        { id: "step-start", screenId: SCR_LIST, userAction: "Clicks 'New experiment'.", systemResponse: "Opens builder at Setup; draft not persisted until first valid field.", componentIds: [CMP_SHELL] },
        { id: "step-setup", screenId: SCR_BUILDER, userAction: "Enters URL pattern '/pricing', hypothesis, primary metric 'Checkout started', keeps MDE 2%.", systemResponse: "Shows 'Matches 1,240 pages' and '52,000 visitors per variant · ~14 days'. Autosave 'Saved'.", componentIds: [] },
        { id: "step-generate", screenId: SCR_BUILDER, userAction: "Clicks 'Generate with AI'.", systemResponse: "Streams 3 proposals in ~20 s, each with hypothesis and change list, labelled 'AI-generated proposal'.", componentIds: [CMP_EDITOR] },
        { id: "step-accept", screenId: SCR_BUILDER, userAction: "Accepts 2 proposals, edits one headline, compares side by side.", systemResponse: "Creates Variant B and C tabs at 33% each; runs selector and CLS checks inline.", componentIds: [CMP_EDITOR] },
        { id: "step-traffic", screenId: SCR_BUILDER, userAction: "Keeps 100% traffic, equal split; adds 'Desktop only' targeting.", systemResponse: "Recomputes runtime '~19 days at current desktop traffic'.", componentIds: [] },
        { id: "step-launch", screenId: SCR_BUILDER, userAction: "Reviews pre-launch checks and clicks 'Launch experiment', confirms dialog.", systemResponse: "Toast 'Experiment live at the edge'; redirects to results in Collecting state.", componentIds: [CMP_EDITOR] },
        { id: "step-land-results", screenId: SCR_RESULTS, userAction: "Sees progress toward the required sample.", systemResponse: "Shows 'Collecting data · 0 of 52,000 visitors'.", componentIds: [CMP_STATS] },
      ],
      successCriteria: "Experiment status 'running' with ≥ 1 exposure recorded within 5 minutes of launch; event experiment_launched fired.",
      targetTime: "< 10 min for first experiment, < 5 min thereafter; ≤ 15 interactions",
      edgeCases: [
        { id: "edge-snippet-missing", scenario: "Edge integration not installed on the domain.", handling: "Review step blocks launch with 'Edge snippet not detected on acme.com' and a 'Setup guide' link; draft saved.", screenId: SCR_BUILDER },
        { id: "edge-selector-missing", scenario: "Selector not found on some sampled pages.", handling: "Inline error on the change: 'Selector .hero-cta not found on 1 of 3 sampled pages'; options 'Re-pick element' or 'Narrow URL pattern'.", screenId: SCR_BUILDER },
        { id: "edge-ai-timeout", scenario: "AI generation exceeds 45 s or fails.", handling: "Partial state with successful proposals kept; 'Regenerate' and 'Add blank variant' offered.", screenId: SCR_BUILDER },
        { id: "edge-plan-limit", scenario: "Running-experiment limit reached.", handling: "'Launch' disabled with tooltip and 'Stop an experiment' / 'Upgrade' links.", screenId: SCR_BUILDER },
        { id: "edge-underpowered", scenario: "Estimated runtime > 60 days.", handling: "Warning 'At current traffic this test needs ~74 days. Consider a larger MDE or more traffic.' — launch still allowed.", screenId: SCR_BUILDER },
      ],
    },
    {
      id: "flow-review-results",
      name: "Review results and decide",
      personaId: storyPersona(US_REVIEW, P_GROWTH),
      storyIds: flowStories(US_REVIEW),
      goal: "Understand whether the result is trustworthy and what to do, without statistics expertise.",
      entryPoints: [SCR_LIST, "Email/Slack notification 'Variant B reached significance'"],
      steps: [
        { id: "step-open", screenId: SCR_LIST, userAction: "Opens an experiment tagged 'Significant' from 'Needs attention'.", systemResponse: "Navigates to results; verdict banner announced.", componentIds: [CMP_CARD] },
        { id: "step-read-verdict", screenId: SCR_RESULTS, userAction: "Reads verdict and stat tiles.", systemResponse: "Shows 'Variant B wins on Checkout conversion · +3.2% (95% CI +0.8% to +5.6%)'.", componentIds: [CMP_STATS] },
        { id: "step-check-health", screenId: SCR_RESULTS, userAction: "Checks SRM and guardrails in the sidebar.", systemResponse: "SRM ✓ (p = 0.64), LCP ✓, error rate ✓.", componentIds: [CMP_STATS] },
        { id: "step-decide", screenId: SCR_RESULTS, userAction: "Clicks 'Ship winner' or 'Stop experiment'.", systemResponse: "Ship → confirmation dialog; Stop → 100% control.", componentIds: [CMP_STATS] },
      ],
      successCriteria: "Decision (ship/stop/continue) taken within 24 h of significance; winner_ship_started or stop event recorded.",
      targetTime: "< 2 min from notification to decision",
      edgeCases: [
        { id: "edge-srm-detected", scenario: "Sample ratio mismatch (p < 0.001).", handling: "Verdict replaced by 'Results unreliable: traffic split mismatch'; 'Ship winner' disabled; link to diagnostics guide.", screenId: SCR_RESULTS },
        { id: "edge-guardrail-breached", scenario: "Variant wins primary metric but degrades LCP p75 by > 10%.", handling: "Warning banner 'Variant B wins, but slows page load (LCP +14%)'; ship requires explicit acknowledgement checkbox.", screenId: SCR_RESULTS },
        { id: "edge-peeking", scenario: "User checks daily before significance.", handling: "Sequential CIs remain valid; copy explains 'It's safe to check anytime; we'll tell you when the result is reliable.'", screenId: SCR_RESULTS },
      ],
    },
    {
      id: "flow-ship-winner",
      name: "Ship the winner via pull request",
      personaId: storyPersona(US_SHIP, P_ENGINEER),
      storyIds: flowStories(US_SHIP),
      goal: "Get the winning variant into production code safely, with CI proof, in minutes.",
      entryPoints: [SCR_RESULTS, SCR_LIST],
      steps: [
        { id: "step-confirm-ship", screenId: SCR_RESULTS, userAction: "Confirms 'Ship winner' for Variant B to acme/web → main.", systemResponse: "PR generation starts; navigates to PR review in loading state.", componentIds: [CMP_STATS] },
        { id: "step-wait-ci", screenId: SCR_PR, userAction: "Watches progress and CI.", systemResponse: "Progress list advances; CI rows update every 15 s.", componentIds: [CMP_DIFF] },
        { id: "step-review-diff", screenId: SCR_PR, userAction: "Reviews diff: variant hard-coded, experiment flag and losing code removed.", systemResponse: "Files accordion with highlighted unified diff.", componentIds: [CMP_DIFF] },
        { id: "step-merge", screenId: SCR_PR, userAction: "Clicks 'Merge on GitHub' and merges there.", systemResponse: "Detects merge; shows 'Winner shipped'; experiment archived; edge rule removed.", componentIds: [CMP_DIFF] },
      ],
      successCriteria: "PR merged with all required checks green; winner_shipped event with hours_from_significance_to_merge recorded.",
      targetTime: "< 15 min of human time from significance to merge (CI time excluded)",
      edgeCases: [
        { id: "edge-ci-failed", scenario: "A required CI check fails.", handling: "Error state naming the check; 'Merge' disabled; 'View failing check ↗' and 'Regenerate PR'.", screenId: SCR_PR },
        { id: "edge-merge-conflict", scenario: "Base branch changed and PR has conflicts.", handling: "Banner 'This PR has conflicts with main' + 'Regenerate on latest main'.", screenId: SCR_PR },
        { id: "edge-github-disconnected", scenario: "GitHub App access revoked.", handling: "Blocking banner 'GitHub is disconnected' with 'Reconnect GitHub'; nothing is lost.", screenId: SCR_PR },
        { id: "edge-no-code-change", scenario: "Variant is CMS-only content.", handling: "Empty state offering 'Mark as shipped'.", screenId: SCR_PR },
      ],
    },
  ];

  // Any additional PRD stories: attach to the flow of the same persona (or the first flow).
  if (prd) {
    const inFlows = new Set(userFlows.flatMap((f) => f.storyIds));
    for (const s of prd.userStories) {
      if (inFlows.has(s.id)) continue;
      const target = userFlows.find((f) => f.personaId === s.personaId) ?? userFlows[0];
      target?.storyIds.push(s.id);
    }
  }

  return {
    overview: {
      summary:
        "OptiFlow's dashboard is a four-screen, decision-first workspace: see what needs attention, launch an edge experiment with AI-proposed variants, read an honest verdict, and ship the winner as a CI-verified pull request. The core bet is that trust (visible statistics, SRM checks, CI gates, labelled AI output) is what turns experiment results into shipped code. Visual language is calm and technical: neutral surfaces, one accent, status colors reserved for statistical meaning.",
      experienceGoals: [
        "First experiment launched in < 10 minutes from sign-up (median)",
        "Result verdict understood without statistics knowledge (≥ 80% correct in 5-user comprehension test)",
        "Significance → merged PR in < 15 minutes of human time",
        "WCAG 2.2 AA across all screens in both themes",
      ],
      outOfScope: ["Billing and plan management screens", "Onboarding / edge snippet installation wizard (separate spec)", "Workspace settings and member management", "Marketing site"],
    },
    designPrinciples: [
      {
        id: "dp-evidence-before-action",
        name: "Evidence before action",
        statement: "No action that changes production (launch, ship, merge) is enabled until the evidence that justifies it is visible on the same screen.",
        rationale: "Heads of growth object on statistical rigor and engineers on trusting AI code in production (persona objections); showing the proof next to the button addresses both.",
        inPractice: ["'Ship winner' lives next to the verdict and SRM check", "'Merge on GitHub' disabled until CI passes, with CI list above the diff", "Pre-launch checks listed on the Review step"],
        tradeoff: "Denser screens and occasionally disabled buttons instead of one-click flows.",
      },
      {
        id: "dp-honest-uncertainty",
        name: "Honest uncertainty",
        statement: "Every estimate is shown with its interval and every AI output is labelled as AI, so users never mistake noise or a guess for a fact.",
        rationale: "Untrustworthy results are a key pain point (pp-untrustworthy-results); brand voice is 'data-honest'.",
        inPractice: ["Lift always rendered with 95% CI", "No green/red before significance", "'AI estimate, unvalidated' labels"],
        tradeoff: "Results feel less exciting early in a test.",
      },
      {
        id: "dp-zero-performance-cost",
        name: "Zero performance cost, visibly",
        statement: "The UI continuously proves the product's core promise: no flicker, negligible edge latency.",
        rationale: "Client-side flicker and page-weight regressions are the buying trigger for growth engineers.",
        inPractice: ["Edge p99 in the top bar", "CLS check before launch", "LCP guardrail on results"],
        tradeoff: "Extra telemetry surfaces to maintain.",
      },
      {
        id: "dp-one-next-action",
        name: "One obvious next action",
        statement: "Each screen and each experiment card has exactly one primary action matched to its state.",
        rationale: "Experiment velocity (north-star) depends on users moving from result to ship quickly.",
        inPractice: ["State-driven next action on ExperimentCard", "One primary button per view", "Sort by 'Needs attention'"],
        tradeoff: "Less common actions sit in secondary menus.",
      },
      {
        id: "dp-calm-technical",
        name: "Calm, technical clarity",
        statement: "Neutral surfaces, one accent color, tabular numerals and monospace for code; color is reserved for meaning.",
        rationale: "Audience is engineers and growth leads reading numbers; brand bans hype.",
        inPractice: ["Status colors only for statistical/CI meaning", "type-metric tokens with tabular numerals", "No decorative gradients or illustrations beyond empty states"],
        tradeoff: "Less visual 'delight' than consumer-style marketing dashboards.",
      },
    ],
    informationArchitecture: {
      navigationModel: "Collapsible left sidebar (2 top-level items for MVP) + breadcrumbs + contextual tabs inside an experiment. Experiments are the only first-class object; everything else nests under them so URLs are shareable deep links.",
      sitemap: [
        { id: "nav-experiments", label: "Experiments", route: "/experiments", parentId: null, screenId: SCR_LIST, inPrimaryNav: true, navOrder: 0, icon: "flask-conical", description: "All experiments grouped by what needs attention." },
        { id: "nav-experiment-new", label: "New experiment", route: "/experiments/new", parentId: "nav-experiments", screenId: SCR_BUILDER, inPrimaryNav: false, navOrder: null, icon: null, description: "Builder: setup, variants, traffic, review & launch." },
        { id: "nav-experiment-detail", label: "{Experiment name}", route: "/experiments/:experimentId", parentId: "nav-experiments", screenId: null, inPrimaryNav: false, navOrder: null, icon: null, description: "Redirects to Results (running/finished) or the builder (draft)." },
        { id: "nav-experiment-results", label: "Results", route: "/experiments/:experimentId/results", parentId: "nav-experiment-detail", screenId: SCR_RESULTS, inPrimaryNav: false, navOrder: null, icon: null, description: "Verdict, metrics, health checks." },
        { id: "nav-experiment-ship", label: "Ship", route: "/experiments/:experimentId/ship", parentId: "nav-experiment-detail", screenId: SCR_PR, inPrimaryNav: false, navOrder: null, icon: null, description: "Generated pull request, CI, diff." },
        { id: "nav-settings", label: "Settings", route: "/settings", parentId: null, screenId: null, inPrimaryNav: true, navOrder: 1, icon: "settings", description: "Integrations (edge, GitHub, analytics) — designed in a separate spec." },
      ],
      urlConventions: ["Kebab-case static segments; ids as path params", "List filters/sort in query string (?status=running&sort=attention) so views are shareable", "Selected metric on results in ?metric=; diff view mode stored per user, not in URL"],
      globalElements: ["AppShell sidebar + top bar", "Edge health pill", "Command palette (⌘K)", "Toast region", "Skip link"],
    },
    designTokens: mockTokens(),
    components: mockComponents(),
    screens,
    nonUiRequirementIds: [],
    userFlows,
    microcopy: [
      { key: "list.empty.title", text: "Run your first flicker-free experiment", context: "Experiments list, no experiments", screenId: SCR_LIST, toneNotes: "States the outcome (flicker-free) plainly; no hype." },
      { key: "list.error.body", text: "Your running experiments are unaffected: assignment continues at the edge. Try again in a moment.", context: "List failed to load", screenId: SCR_LIST, toneNotes: "Reassure first — the user's fear is that live traffic broke." },
      { key: "builder.mde.help", text: "The smallest lift worth detecting. Smaller values need more visitors.", context: "Helper under MDE input", screenId: SCR_BUILDER, toneNotes: "Explain statistics plainly (brand rule)." },
      { key: "builder.runtime.estimate", text: "{perVariant, number} visitors per variant · ~{days, number} days at current traffic", context: "Setup step, power calculation", screenId: SCR_BUILDER, toneNotes: "Concrete numbers; '~' signals estimate." },
      { key: "builder.ai.label", text: "AI-generated proposal", context: "Label above each AI variant proposal", screenId: SCR_BUILDER, toneNotes: "Always visible; never abbreviated." },
      { key: "builder.ai.estimate", text: "AI estimate, unvalidated", context: "Next to any AI-predicted impact", screenId: SCR_BUILDER, toneNotes: "Data-honest: an estimate is not a result." },
      { key: "builder.launch.blocked.snippet", text: "Edge snippet not detected on {domain}. Install it to launch.", context: "Review step blocking check", screenId: SCR_BUILDER, toneNotes: "Name the problem and the fix in one line." },
      { key: "builder.launch.confirm", text: "Launch to {trafficPct}% of visitors on {urlPattern}? Variants start serving at the edge immediately.", context: "Launch confirmation dialog", screenId: SCR_BUILDER, toneNotes: "Spell out the production impact." },
      { key: "results.collecting", text: "{visitors, number} of {required, number} visitors so far. We'll show results after about 100 conversions per variant.", context: "Results empty state", screenId: SCR_RESULTS, toneNotes: "Progress, not a verdict." },
      { key: "results.verdict.positive", text: "{variant} wins on {metric}", context: "Verdict banner, significant positive", screenId: SCR_RESULTS, toneNotes: "Plain claim only when statistically supported." },
      { key: "results.verdict.inconclusive", text: "No reliable difference yet. About {days, number} more days needed to detect a {mde}% lift.", context: "Verdict banner, inconclusive", screenId: SCR_RESULTS, toneNotes: "Tell users what 'inconclusive' means and what to do." },
      { key: "results.srm", text: "Results unreliable: traffic split is {observed} but should be {expected}. Don't act on these numbers.", context: "SRM detected", screenId: SCR_RESULTS, toneNotes: "Direct imperative — this protects the user from a bad decision." },
      { key: "results.peeking", text: "It's safe to check anytime. We'll tell you when the result is reliable.", context: "Tooltip on 'Updated' timestamp", screenId: SCR_RESULTS, toneNotes: "Explains sequential testing without jargon." },
      { key: "ship.merge.disabled.ci", text: "Waiting for CI: {count, plural, one {# check} other {# checks}} running", context: "Disabled merge button tooltip", screenId: SCR_PR, toneNotes: "Explain why disabled." },
      { key: "ship.success", text: "Winner shipped. PR #{number} was merged into {baseBranch}.", context: "PR merged", screenId: SCR_PR, toneNotes: "Celebrate with facts, not exclamation marks." },
      { key: "common.retry", text: "Retry", context: "Generic retry button", screenId: null, toneNotes: "Verb, one word." },
    ],
    accessibilityChecklist: [
      { id: "a11y-non-text-content", successCriterion: "1.1.1", name: "Non-text Content", level: "A", howMet: "Charts have aria-label summaries and equivalent tables; icons in status badges are aria-hidden with text labels.", verification: "axe + screen reader pass (VoiceOver, NVDA)." },
      { id: "a11y-use-of-color", successCriterion: "1.4.1", name: "Use of Color", level: "A", howMet: "Significance, CI status and diff lines use icon + text label + shape; variant series differ by marker shape.", verification: "Grayscale screenshot review of results and PR screens." },
      { id: "a11y-contrast-minimum", successCriterion: "1.4.3", name: "Contrast (Minimum)", level: "AA", howMet: "All text tokens verified ≥ 4.5:1 against color.bg.surface (worst case) in both themes; ratios computed in the token table.", verification: "Automated token contrast test in CI + axe." },
      { id: "a11y-reflow", successCriterion: "1.4.10", name: "Reflow", level: "AA", howMet: "All screens usable at 320 CSS px; tables reflow to stacked rows; diff scrolls horizontally inside its own container only.", verification: "Manual at 320px / 400% zoom." },
      { id: "a11y-non-text-contrast", successCriterion: "1.4.11", name: "Non-text Contrast", level: "AA", howMet: "Input borders use color.border.strong (≥ 3:1), focus ring and chart marks ≥ 3:1 against surface.", verification: "Token contrast test." },
      { id: "a11y-keyboard", successCriterion: "2.1.1", name: "Keyboard", level: "A", howMet: "Every component defines keyboard interactions, incl. pick-element mode and forest plot row navigation.", verification: "Keyboard-only walkthrough of all three flows." },
      { id: "a11y-focus-visible", successCriterion: "2.4.7", name: "Focus Visible", level: "AA", howMet: "2px color.focus.ring outline with 2px offset on :focus-visible, never removed.", verification: "Manual tab-through." },
      { id: "a11y-focus-not-obscured", successCriterion: "2.4.11", name: "Focus Not Obscured (Minimum)", level: "AA", howMet: "scroll-padding-top 72px for the sticky top bar; sticky builder footer adds scroll-padding-bottom 80px; toasts never cover focused elements.", verification: "Tab through long forms with sticky elements." },
      { id: "a11y-dragging", successCriterion: "2.5.7", name: "Dragging Movements", level: "AA", howMet: "Traffic sliders have paired number inputs; no drag-only interactions.", verification: "Complete builder without dragging." },
      { id: "a11y-target-size", successCriterion: "2.5.8", name: "Target Size (Minimum)", level: "AA", howMet: "All targets ≥ 24x24 CSS px (buttons 32px high, icon buttons 32x32, diff line links padded to 24px).", verification: "Automated target-size lint + manual." },
      { id: "a11y-error-identification", successCriterion: "3.3.1", name: "Error Identification", level: "A", howMet: "Errors described in text next to the field and in an error summary.", verification: "Submit builder with invalid data." },
      { id: "a11y-redundant-entry", successCriterion: "3.3.7", name: "Redundant Entry", level: "A", howMet: "Builder autosaves; duplicating an experiment prefills all fields.", verification: "Manual." },
      { id: "a11y-name-role-value", successCriterion: "4.1.2", name: "Name, Role, Value", level: "A", howMet: "Radix primitives for tabs, accordion, dialogs, menus; custom forest plot rows use role='row' with aria-label.", verification: "axe + screen reader." },
      { id: "a11y-status-messages", successCriterion: "4.1.3", name: "Status Messages", level: "AA", howMet: "Autosave, verdict changes, CI status and filter result counts use polite live regions.", verification: "Screen reader announcement check." },
    ],
    responsiveStrategy: {
      approach: "Desktop-first for creation and code review (builder, diff), mobile-capable for monitoring (list, results) — personas review results from notifications on the go but build experiments at a desk. Implemented mobile-first in CSS.",
      perBreakpoint: [
        { breakpointId: "bp-mobile", behavior: "Drawer navigation; single column; builder variants read-only; diff unified and collapsed; charts simplified with table default." },
        { breakpointId: "bp-tablet", behavior: "Rail sidebar; 8-column grid; builder usable with stacked editor; results single column." },
        { breakpointId: "bp-desktop", behavior: "Expanded sidebar; 12-column grid; results 8/4 split; PR 8/4 split." },
        { breakpointId: "bp-wide", behavior: "Content max 1440px; split diff available; list tiles 3-up in board view." },
      ],
      tables: "Below 768px, tables become stacked definition lists per row (label: value); numeric columns keep tabular numerals; horizontal scroll only for the diff.",
      charts: "Below 768px, forest plot keeps full x-axis with labels above whiskers; cumulative chart limited to last 7 days with a 'Full range' toggle; tooltips become tap-to-pin.",
      touchTargets: "Minimum 44x44px on touch (pointer: coarse), 24x24px on fine pointers; ≥ 8px spacing between adjacent targets.",
    },
    dataVisualization: {
      principles: [
        "Always show uncertainty: every point estimate has a 95% interval; no bare lifts",
        "The stats engine decides significance; the UI never recomputes or rounds into a different verdict",
        "Zero is always on the lift axis and the axis is symmetric around it, so direction and magnitude aren't exaggerated",
        "Control is neutral grey; treatment colors are identities, never outcomes",
        "Show sample size and runtime progress alongside results so users know how much evidence exists",
        "Prefer sequential (always-valid) intervals so checking early never invalidates results",
      ],
      charts: [
        { id: "viz-lift-forest-plot", name: "Lift forest plot", chartType: "forest_plot", question: "Which variants beat control on each metric, and how sure are we?", encoding: "y: variant × metric rows (primary first); x: relative lift % symmetric around 0; dot/square = point estimate; whisker = 95% always-valid CI; dashed vertical zero line.", uncertainty: "Whisker is the CI; rows whose CI crosses 0 render the marker hollow and label 'Inconclusive'.", componentId: CMP_STATS, screenIds: [SCR_RESULTS, SCR_PR], colorTokenIds: ["color-viz-control", "color-viz-treatment", "color-viz-treatment-2", "color-border-strong"] },
        { id: "viz-cumulative-lift", name: "Cumulative lift over time", chartType: "line", question: "Is the effect stable, or still moving / showing a novelty effect?", encoding: "x: date (daily); y: cumulative relative lift %; line per variant; shaded CI band; annotations for config changes.", uncertainty: "CI band narrows as data accrues; band drawn at 40% opacity plus 1px boundary lines.", componentId: CMP_STATS, screenIds: [SCR_RESULTS], colorTokenIds: ["color-viz-treatment", "color-viz-treatment-2", "color-viz-ci-band"] },
        { id: "viz-sample-progress", name: "Sample progress tiles", chartType: "stat_tile", question: "How much evidence do we have versus what we pre-registered?", encoding: "Stat tiles with progress bar: visitors vs required, days vs minimum runtime.", uncertainty: "Required sample derived from pre-registered MDE; shown as a target, not a guarantee.", componentId: CMP_STATS, screenIds: [SCR_RESULTS], colorTokenIds: ["color-accent-primary"] },
        { id: "viz-card-sparkline", name: "Card lift sparkline", chartType: "sparkline", question: "At a glance, where is this experiment heading?", encoding: "80x24px cumulative lift line with CI band, zero baseline; no axes.", uncertainty: "CI band always drawn; aria-hidden with text summary.", componentId: CMP_CARD, screenIds: [SCR_LIST], colorTokenIds: ["color-viz-treatment", "color-viz-ci-band"] },
      ],
      significanceStates: [
        { id: "sig-collecting", label: "Collecting data", condition: "Any variant has < 100 conversions or runtime < 7 days (minimum full week for weekly seasonality).", visualTreatment: "Neutral badge, clock icon, color.text.secondary; charts hidden.", colorTokenId: "color-text-secondary", copy: "Not enough data to judge yet.", allowedActions: "Stop experiment only." },
        { id: "sig-significant-positive", label: "Significant", condition: "Always-valid 95% CI for primary-metric lift entirely > 0, SRM p ≥ 0.001, no breached guardrail.", visualTreatment: "color.status.success badge with check icon; filled marker.", colorTokenId: "color-status-success", copy: "This variant reliably beats control on the primary metric.", allowedActions: "Ship winner, Stop, Share." },
        { id: "sig-significant-negative", label: "Worse than control", condition: "Always-valid 95% CI for primary-metric lift entirely < 0.", visualTreatment: "color.status.danger badge with down-arrow icon.", colorTokenId: "color-status-danger", copy: "This variant reliably performs worse. Consider stopping it.", allowedActions: "Stop (recommended), Share. Ship disabled." },
        { id: "sig-inconclusive", label: "Inconclusive", condition: "Minimum runtime and sample reached, CI still crosses 0.", visualTreatment: "Neutral badge, minus-circle icon, hollow marker.", colorTokenId: "color-text-secondary", copy: "No reliable difference yet. Keep running or accept there's no meaningful effect.", allowedActions: "Continue, Stop. Ship disabled." },
        { id: "sig-srm", label: "Unreliable (SRM)", condition: "Chi-square test of observed vs configured split p < 0.001.", visualTreatment: "color.status.danger badge with alert-triangle icon; all lift numbers greyed with strikethrough label 'Unreliable'.", colorTokenId: "color-status-danger", copy: "Traffic split doesn't match the configuration, so results can't be trusted.", allowedActions: "View diagnostics, Stop. Ship disabled." },
        { id: "sig-guardrail", label: "Guardrail warning", condition: "Primary positive but a guardrail metric CI entirely beyond its threshold (e.g. LCP p75 +10%).", visualTreatment: "color.status.warning badge with gauge icon.", colorTokenId: "color-status-warning", copy: "This variant wins, but hurts {guardrail}. Review before shipping.", allowedActions: "Ship with explicit acknowledgement, Stop." },
      ],
      antiPatterns: [
        "Showing a 'winner' or green color before significance",
        "Bar charts of conversion rate with a truncated y-axis",
        "Displaying p-values without intervals or plain-language meaning",
        "'Chance to beat control' in frequentist mode",
        "Dual y-axes",
        "Animating numbers upward to create excitement",
      ],
    },
    handoffNotes: {
      componentLibrary: "shadcn/ui (Radix primitives) + Tailwind CSS v4, Recharts for time series, custom SVG forest plot, react-diff-view + Shiki for diffs, Lucide icons, sonner for toasts",
      componentLibraryRationale: "Radix gives accessible, headless primitives (tabs, dialog, accordion, menus) so WCAG 4.1.2 comes largely for free; shadcn copies source into the repo (no lock-in) and maps cleanly to our tokens; all fit the Next.js stack in the product profile.",
      styling: "Tokens emitted as CSS custom properties on :root and [data-theme='dark'] (theme follows prefers-color-scheme with a user override). Tailwind v4 @theme maps: colors → tailwindName (e.g. bg-surface, text-fg, border-line-strong), spacing keys = default Tailwind scale, custom text-* utilities for typography tokens, screens overridden to 768/1024/1440 (2xl = 1440).",
      iconography: "Lucide, 16px in dense UI and 20px in empty states, stroke 1.75, currentColor; decorative icons aria-hidden.",
      componentBuildOrder: [CMP_SHELL, CMP_CARD, CMP_STATS, CMP_EDITOR, CMP_DIFF],
      implementationNotes: [
        { id: "hn-tokens-first", area: "Tokens", note: "Generate tokens.css and the Tailwind @theme block from this spec's token tables; add a unit test that recomputes every declared contrast ratio.", priority: "must" },
        { id: "hn-theme-switching", area: "Theming", note: "Set data-theme before first paint (inline script) to avoid a theme flash — our product promises no flicker.", priority: "must" },
        { id: "hn-numbers", area: "Formatting", note: "Single formatLift(lift, lo, hi) helper using Intl.NumberFormat with signDisplay 'always' and U+2212 minus; tabular-nums class on all metrics.", priority: "must" },
        { id: "hn-stats-source", area: "Data", note: "Never derive significance client-side; render results.significance from the API.", priority: "must" },
        { id: "hn-preview-sandbox", area: "Security", note: "Variant preview iframe uses sandbox='allow-scripts' without allow-same-origin and is served from a separate preview origin.", priority: "must" },
        { id: "hn-polling", area: "Data", note: "Use TanStack Query with refetchInterval per screen (list 60s, results 5m, CI 15s), paused when the tab is hidden.", priority: "should" },
        { id: "hn-storybook", area: "Quality", note: "Storybook story per component state listed in this spec, with the a11y addon; Chromatic visual tests in both themes.", priority: "should" },
      ],
    },
    evidence: [
      cite(0, "Client-side testing tools cause visible flicker, so the UI must visibly prove the no-flicker promise (CLS check, edge health).", "medium"),
      cite(1, "Implementing variants costs engineering time, justifying AI-proposed variants and a point-and-click editor in the builder.", "medium"),
      cite(2, "Edge rendering removes flicker, so previews are rendered through the edge preview endpoint rather than client-side injection.", "medium"),
      { claim: "Showing intervals and plain-language verdicts improves correct interpretation of results by non-statisticians.", sourceUrl: null, quote: null, isAssumption: true, confidence: "medium" },
      { claim: "Users check results daily before significance, so sequential (always-valid) intervals are needed to make peeking safe.", sourceUrl: null, quote: null, isAssumption: true, confidence: "high" },
    ],
    openQuestions: [
      { id: "oq-bayesian-mode", question: "Do we offer a Bayesian 'chance to beat control' mode at launch?", impact: "Adds a stat tile variant, copy set and significance-state conditions.", owner: "cpo", blocking: false, proposedDefault: "Sequential frequentist only for MVP." },
      { id: "oq-mobile-builder", question: "Must variants be editable on mobile?", impact: "Would require a mobile VariantEditor layout.", owner: "cpo", blocking: false, proposedDefault: "Read-only on mobile." },
      { id: "oq-preview-endpoint", question: "Can the edge worker serve an authenticated preview of a variant for an arbitrary URL?", impact: "Builder preview fidelity; fallback is a client-side injected preview with a 'not edge-rendered' label.", owner: "cto", blocking: true, proposedDefault: "Edge preview endpoint with signed, short-lived preview tokens." },
      { id: "oq-brand-colors", question: "Is there a brand primary color? The profile lists none.", impact: "Accent token values only; all contrast pairs must be re-verified.", owner: "ceo", blocking: false, proposedDefault: "Indigo #4F46E5 accent." },
    ],
  };
}
