import { duplicateIds, findCycle, uncitedUrls, unknownRefs } from "../common.js";
import { readUpstream } from "../contracts.js";
import type { AgentContext } from "../types.js";
import { CONTRAST_MINIMUM, contrastRatio, isHex, nearestPassingShade } from "./contrast.js";
import type { DesignSpec } from "./schema.js";

/**
 * Derived values and mechanical links are filled in here, for every product. Contrast is recomputed from the hex
 * values (the model cannot do the WCAG arithmetic reliably). A sitemap screen id that does not exist is pointed at
 * the one screen with the same route, and any screen still missing from the sitemap gets a node. A user story the
 * model already placed on a screen is added to a flow that already visits that screen. Requirement coverage is not
 * guessed: which screen owns a requirement is a design decision, and validation still checks it.
 */
export function normalizeDesignSpec(o: DesignSpec): DesignSpec {
  const byId = new Map(o.designTokens.colors.map((c) => [c.id, c]));
  const colors = o.designTokens.colors.map((c) => {
    const bg = c.pairedBackgroundTokenId ? byId.get(c.pairedBackgroundTokenId) : undefined;
    if (!bg || bg.id === c.id) return c;
    return { ...c, contrastRatioLight: contrastRatio(c.lightHex, bg.lightHex) ?? c.contrastRatioLight, contrastRatioDark: contrastRatio(c.darkHex, bg.darkHex) ?? c.contrastRatioDark };
  });
  const spec = { ...o, designTokens: { ...o.designTokens, colors } };
  if (!spec.screens || !spec.informationArchitecture?.sitemap) return spec;
  return {
    ...spec,
    informationArchitecture: { ...spec.informationArchitecture, sitemap: alignSitemap(spec) },
    userFlows: spec.userFlows ? alignStoryCoverage(spec) : spec.userFlows,
  };
}

function alignSitemap(o: DesignSpec): DesignSpec["informationArchitecture"]["sitemap"] {
  const screenIds = new Set(o.screens.map((s) => s.id));
  const byRoute = new Map<string, string[]>();
  for (const s of o.screens) {
    const ids = byRoute.get(s.route) ?? [];
    ids.push(s.id);
    byRoute.set(s.route, ids);
  }
  const sitemap = o.informationArchitecture.sitemap.map((n) => {
    if (!n.screenId || screenIds.has(n.screenId)) return n;
    const matches = byRoute.get(n.route) ?? [];
    return matches.length === 1 ? { ...n, screenId: matches[0]! } : { ...n, screenId: null };
  });
  const linked = new Set(sitemap.flatMap((n) => (n.screenId ? [n.screenId] : [])));
  const usedIds = new Set(sitemap.map((n) => n.id));
  for (const s of o.screens) {
    if (linked.has(s.id)) continue;
    let id = `nav-${s.id.replace(/^scr-/, "")}`;
    while (usedIds.has(id)) id = `${id}-screen`;
    usedIds.add(id);
    linked.add(s.id);
    sitemap.push({
      id,
      label: s.name,
      route: s.route,
      parentId: null,
      screenId: s.id,
      inPrimaryNav: false,
      navOrder: null,
      icon: null,
      description: s.name,
    });
  }
  return sitemap;
}

/** Stories already assigned to a screen belong on a flow that visits that screen. Stories with no such flow stay uncovered. */
function alignStoryCoverage(o: DesignSpec): DesignSpec["userFlows"] {
  const flows = o.userFlows.map((f) => ({ ...f, storyIds: [...f.storyIds] }));
  const covered = new Set(flows.flatMap((f) => f.storyIds));
  for (const screen of o.screens) {
    const flow = flows.find((f) => f.steps.some((step) => step.screenId === screen.id) || f.entryPoints.includes(screen.id));
    if (!flow) continue;
    for (const storyId of screen.storyIds) {
      if (covered.has(storyId)) continue;
      flow.storyIds.push(storyId);
      covered.add(storyId);
    }
  }
  return flows;
}

/** WCAG 2.2 AA success criteria every OptiFlow-style dashboard spec must address explicitly. */
export const REQUIRED_WCAG_CRITERIA = ["1.4.3", "1.4.11", "1.4.1", "2.1.1", "2.4.7", "2.4.11", "2.5.8", "4.1.2", "4.1.3"] as const;
const REQUIRED_SCREEN_STATES = ["loading", "empty", "error"] as const;
const REQUIRED_INTERACTIVE_STATES = ["default", "hover", "focus", "disabled"] as const;
const CONTRAST_TOLERANCE = 0.2;

export function validateDesignSpec(o: DesignSpec, ctx: AgentContext): string[] {
  const issues: string[] = [];
  const dup = (label: string, items: Array<{ id: string }>) => {
    const d = duplicateIds(items);
    if (d.length) issues.push(`Duplicate ${label} ids: ${d.join(", ")}`);
  };
  const refs = (label: string, list: string[], known: Iterable<string>) => {
    const u = unknownRefs(list, known);
    if (u.length) issues.push(`${label} references unknown ids: ${u.join(", ")}`);
  };

  const t = o.designTokens;
  const ia = o.informationArchitecture;

  // ── Duplicate ids ──────────────────────────────────────────────────────────
  dup("design principle", o.designPrinciples);
  dup("sitemap node", ia.sitemap);
  dup("color token", t.colors);
  dup("font family", t.fontFamilies);
  dup("typography token", t.typography);
  dup("spacing token", t.spacing);
  dup("radius token", t.radii);
  dup("elevation token", t.elevation);
  dup("motion token", t.motion);
  dup("breakpoint", t.breakpoints);
  dup("component", o.components);
  dup("screen", o.screens);
  dup("user flow", o.userFlows);
  dup("accessibility item", o.accessibilityChecklist);
  dup("chart", o.dataVisualization.charts);
  dup("significance state", o.dataVisualization.significanceStates);
  dup("handoff note", o.handoffNotes.implementationNotes);
  dup("open question", o.openQuestions);
  dup("microcopy key", o.microcopy.map((m) => ({ id: m.key })));
  dup("component name", o.components.map((c) => ({ id: c.name })));
  dup("screen route", o.screens.map((s) => ({ id: s.route })));
  for (const s of o.screens) dup(`section (screen ${s.id})`, s.sections);
  for (const f of o.userFlows) {
    dup(`step (flow ${f.id})`, f.steps);
    dup(`edge case (flow ${f.id})`, f.edgeCases);
  }

  // ── Tokens ─────────────────────────────────────────────────────────────────
  const tokenIds = new Set<string>([
    ...t.colors.map((c) => c.id),
    ...t.typography.map((x) => x.id),
    ...t.spacing.map((x) => x.id),
    ...t.radii.map((x) => x.id),
    ...t.elevation.map((x) => x.id),
    ...t.motion.map((x) => x.id),
    ...t.fontFamilies.map((x) => x.id),
  ]);
  const colorById = new Map(t.colors.map((c) => [c.id, c]));

  for (const c of t.colors) {
    const badHex = [c.lightHex, c.darkHex].filter((h) => !isHex(h));
    if (badHex.length) {
      issues.push(`Color ${c.id} has invalid hex value(s) ${badHex.join(", ")} (expected #RRGGBB)`);
      continue;
    }
    if (c.category === "text" && c.contrastRequirement !== "text_4_5" && c.contrastRequirement !== "large_text_3") {
      issues.push(`Text color ${c.id} must declare contrastRequirement text_4_5 or large_text_3 (got ${c.contrastRequirement})`);
    }
    if (c.category === "focus" && c.contrastRequirement === "none") {
      issues.push(`Focus color ${c.id} must meet at least ui_3 (WCAG 1.4.11 / 2.4.7)`);
    }
    if (c.contrastRequirement === "none") continue;
    if (!c.pairedBackgroundTokenId) {
      issues.push(`Color ${c.id} requires ${c.contrastRequirement} but has no pairedBackgroundTokenId`);
      continue;
    }
    const bg = colorById.get(c.pairedBackgroundTokenId);
    if (!bg) {
      issues.push(`Color ${c.id} pairs with unknown background token ${c.pairedBackgroundTokenId}`);
      continue;
    }
    if (bg.id === c.id) {
      issues.push(`Color ${c.id} is paired with itself`);
      continue;
    }
    const min = CONTRAST_MINIMUM[c.contrastRequirement];
    for (const [theme, fg, bgHex, declared] of [
      ["light", c.lightHex, bg.lightHex, c.contrastRatioLight],
      ["dark", c.darkHex, bg.darkHex, c.contrastRatioDark],
    ] as const) {
      const actual = contrastRatio(fg, bgHex);
      if (actual === null) continue; // background hex invalid; reported on the background token
      if (declared === null) issues.push(`Color ${c.id} (${theme}) must declare its contrast ratio (actual ${actual}:1 vs ${bg.id})`);
      else if (Math.abs(declared - actual) > CONTRAST_TOLERANCE)
        issues.push(`Color ${c.id} (${theme}) declares contrast ${declared}:1 but ${fg} on ${bgHex} is ${actual}:1`);
      if (actual < min) {
        const fix = nearestPassingShade(fg, bgHex, min);
        issues.push(
          `Color ${c.id} (${theme}) fails ${c.contrastRequirement}: ${fg} on ${bgHex} is ${actual}:1 (< ${min}:1)` +
            (fix ? `. Nearest passing shade of the same hue: ${fix.hex} (${fix.ratio}:1)` : ""),
        );
      }
    }
  }

  refs("Typography tokens (fontFamilyId)", t.typography.map((x) => x.fontFamilyId), t.fontFamilies.map((f) => f.id));
  for (const x of t.typography) {
    if (x.lineHeightPx < x.sizePx) issues.push(`Typography ${x.id} has lineHeightPx ${x.lineHeightPx} < sizePx ${x.sizePx}`);
  }
  for (const s of t.spacing) {
    if (s.px > 2 && s.px % 4 !== 0) issues.push(`Spacing ${s.id} (${s.px}px) is off the 4px grid`);
  }
  const bpWidths = t.breakpoints.map((b) => b.minWidthPx);
  if (!bpWidths.includes(0)) issues.push("Breakpoints must include a base breakpoint with minWidthPx 0 (mobile-first)");
  if (new Set(bpWidths).size !== bpWidths.length) issues.push("Breakpoints have duplicate minWidthPx values");
  for (const m of t.motion) {
    if (m.durationMs > 700) issues.push(`Motion ${m.id} (${m.durationMs}ms) is too slow for product UI (max 700ms)`);
  }

  // ── Components ─────────────────────────────────────────────────────────────
  const componentIds = new Set(o.components.map((c) => c.id));
  for (const c of o.components) {
    refs(`Component ${c.id} composedOf`, c.composedOf, componentIds);
    if (c.composedOf.includes(c.id)) issues.push(`Component ${c.id} lists itself in composedOf`);
    refs(`Component ${c.id} anatomy tokenIds`, c.anatomy.flatMap((a) => a.tokenIds), tokenIds);
    const states = c.states.map((s) => s.state);
    const dupStates = duplicateIds(states.map((s) => ({ id: s })));
    if (dupStates.length) issues.push(`Component ${c.id} defines state(s) more than once: ${dupStates.join(", ")}`);
    const needed = c.interactive ? REQUIRED_INTERACTIVE_STATES : (["default"] as const);
    const missing = needed.filter((s) => !states.includes(s));
    if (missing.length) issues.push(`Component ${c.id} is missing required state(s): ${missing.join(", ")}`);
    if (c.interactive && c.accessibility.keyboard.length === 0) issues.push(`Interactive component ${c.id} defines no keyboard interactions`);
    const dupProps = duplicateIds(c.props.map((p) => ({ id: p.name })));
    if (dupProps.length) issues.push(`Component ${c.id} has duplicate props: ${dupProps.join(", ")}`);
  }
  const compCycle = findCycle(o.components.map((c) => ({ id: c.id, dependsOn: c.composedOf })));
  if (compCycle) issues.push(`Component composition cycle: ${compCycle.join(" → ")}`);

  // ── Upstream ───────────────────────────────────────────────────────────────
  const prd = readUpstream(ctx, "cpo");
  const research = readUpstream(ctx, "researcher");
  const personaIds = new Set<string>([
    ...(research?.personas.map((p) => p.id) ?? []),
    ...ctx.product.profile.personas.map((p) => p.id),
  ]);
  // Functional musts still need a screen or a non-UI listing. NFR ids (nfr-*) are real PRD ids too:
  // storage, latency, retention. Rejecting them as "unknown" makes the check impossible to pass.
  const functionalIds = prd ? prd.requirements.map((r) => r.id) : null;
  const reqIds = functionalIds ? [...functionalIds, ...(prd?.nonFunctionalRequirements ?? []).map((n) => n.id)] : null;
  const storyIds = prd ? prd.userStories.map((s) => s.id) : null;
  const metricIds = prd ? prd.successMetrics.map((m) => m.id) : null;

  // ── Information architecture ──────────────────────────────────────────────
  const screenIds = new Set(o.screens.map((s) => s.id));
  const nodeIds = new Set(ia.sitemap.map((n) => n.id));
  refs("Sitemap parentId", ia.sitemap.flatMap((n) => (n.parentId ? [n.parentId] : [])), nodeIds);
  refs("Sitemap screenId", ia.sitemap.flatMap((n) => (n.screenId ? [n.screenId] : [])), screenIds);
  const iaCycle = findCycle(ia.sitemap.map((n) => ({ id: n.id, dependsOn: n.parentId ? [n.parentId] : [] })));
  if (iaCycle) issues.push(`Sitemap parent cycle: ${iaCycle.join(" → ")}`);
  for (const n of ia.sitemap) {
    if (n.inPrimaryNav && n.navOrder === null) issues.push(`Sitemap node ${n.id} is in primary nav but has no navOrder`);
  }
  const screensInSitemap = new Set(ia.sitemap.flatMap((n) => (n.screenId ? [n.screenId] : [])));
  const routes = new Set(ia.sitemap.map((n) => n.route));

  // ── Screens ────────────────────────────────────────────────────────────────
  const usedComponents = new Set<string>(o.components.flatMap((c) => c.composedOf));
  for (const s of o.screens) {
    if (!screensInSitemap.has(s.id)) issues.push(`Screen ${s.id} is not reachable from the sitemap`);
    if (!routes.has(s.route)) issues.push(`Screen ${s.id} route ${s.route} does not match any sitemap node route`);
    if (personaIds.size) refs(`Screen ${s.id} personaIds`, s.personaIds, personaIds);
    if (reqIds) refs(`Screen ${s.id} requirementIds`, s.requirementIds, reqIds);
    if (storyIds) refs(`Screen ${s.id} storyIds`, s.storyIds, storyIds);
    const sectionComponents = s.sections.flatMap((sec) => sec.componentIds);
    sectionComponents.forEach((c) => usedComponents.add(c));
    refs(`Screen ${s.id} sections`, sectionComponents, componentIds);
    if (s.primaryAction.componentId) refs(`Screen ${s.id} primaryAction`, [s.primaryAction.componentId], componentIds);
    const states = s.states.map((x) => x.state);
    const missing = REQUIRED_SCREEN_STATES.filter((x) => !states.includes(x));
    if (missing.length) issues.push(`Screen ${s.id} is missing required state(s): ${missing.join(", ")}`);
    for (const st of s.states) {
      if ((st.state === "empty" || st.state === "error") && !st.headline) issues.push(`Screen ${s.id} ${st.state} state has no headline copy`);
    }
    if (s.wireframe.split("\n").filter((l) => l.trim()).length < 8) issues.push(`Screen ${s.id} wireframe is too thin (< 8 lines)`);
    if (metricIds) refs(`Screen ${s.id} analytics successMetricIds`, s.analyticsEvents.flatMap((e) => e.successMetricIds), metricIds);
    const badEvents = s.analyticsEvents.filter((e) => !/^[a-z][a-z0-9]*(_[a-z0-9]+)+$/.test(e.name)).map((e) => e.name);
    if (badEvents.length) issues.push(`Screen ${s.id} analytics event names must be snake_case object_action: ${badEvents.join(", ")}`);
  }
  const orphans = [...componentIds].filter((c) => !usedComponents.has(c));
  if (orphans.length) issues.push(`Components not used by any screen or component: ${orphans.join(", ")}`);

  // ── Requirement & story coverage ──────────────────────────────────────────
  if (prd && reqIds) {
    refs("nonUiRequirementIds", o.nonUiRequirementIds, reqIds);
    const covered = new Set(o.screens.flatMap((s) => s.requirementIds));
    const both = o.nonUiRequirementIds.filter((r) => covered.has(r));
    if (both.length) issues.push(`Requirements listed as non-UI but also mapped to screens: ${both.join(", ")}`);
    const nonUi = new Set(o.nonUiRequirementIds);
    const uncovered = prd.requirements.filter((r) => r.priority === "must" && !nonUi.has(r.id) && !covered.has(r.id)).map((r) => r.id);
    if (uncovered.length) issues.push(`Must-have requirements not covered by any screen: ${uncovered.join(", ")}`);
    const wont = prd.requirements.filter((r) => r.priority === "wont" && covered.has(r.id)).map((r) => r.id);
    if (wont.length) issues.push(`Screens design "won't have" requirements: ${wont.join(", ")}`);
  }
  if (prd && storyIds) {
    const inFlows = new Set(o.userFlows.flatMap((f) => f.storyIds));
    const uncoveredStories = storyIds.filter((s) => !inFlows.has(s));
    if (uncoveredStories.length) issues.push(`User stories not realized by any user flow: ${uncoveredStories.join(", ")}`);
  }

  // ── Flows ──────────────────────────────────────────────────────────────────
  for (const f of o.userFlows) {
    if (personaIds.size) refs(`Flow ${f.id} personaId`, [f.personaId], personaIds);
    if (storyIds) refs(`Flow ${f.id} storyIds`, f.storyIds, storyIds);
    refs(`Flow ${f.id} steps`, f.steps.map((s) => s.screenId), screenIds);
    refs(`Flow ${f.id} step components`, f.steps.flatMap((s) => s.componentIds), componentIds);
    refs(`Flow ${f.id} edge cases`, f.edgeCases.flatMap((e) => (e.screenId ? [e.screenId] : [])), screenIds);
  }

  // ── Microcopy ──────────────────────────────────────────────────────────────
  refs("Microcopy screenId", o.microcopy.flatMap((m) => (m.screenId ? [m.screenId] : [])), screenIds);
  const banned = (ctx.product.profile.brand?.bannedPhrases ?? []).map((b) => b.toLowerCase());
  if (banned.length) {
    const texts = [
      ...o.microcopy.map((m) => ({ where: `microcopy ${m.key}`, text: m.text })),
      ...o.screens.flatMap((s) =>
        s.states.map((st) => ({ where: `screen ${s.id} ${st.state} state`, text: [st.headline, st.body, st.cta].filter(Boolean).join(" ") })),
      ),
      ...o.dataVisualization.significanceStates.map((x) => ({ where: `significance state ${x.id}`, text: `${x.label} ${x.copy}` })),
    ];
    for (const { where, text } of texts) {
      const hit = banned.filter((b) => text.toLowerCase().includes(b));
      if (hit.length) issues.push(`Banned brand phrase(s) in ${where}: ${hit.join(", ")}`);
    }
  }

  // ── Accessibility ──────────────────────────────────────────────────────────
  const scs = new Set(o.accessibilityChecklist.map((a) => a.successCriterion.trim()));
  const missingSc = REQUIRED_WCAG_CRITERIA.filter((sc) => !scs.has(sc));
  if (missingSc.length) issues.push(`Accessibility checklist is missing WCAG 2.2 criteria: ${missingSc.join(", ")}`);

  // ── Responsive & data viz ─────────────────────────────────────────────────
  const bpIds = t.breakpoints.map((b) => b.id);
  refs("Responsive strategy breakpointId", o.responsiveStrategy.perBreakpoint.map((p) => p.breakpointId), bpIds);
  const dv = o.dataVisualization;
  refs("Chart componentId", dv.charts.map((c) => c.componentId), componentIds);
  refs("Chart screenIds", dv.charts.flatMap((c) => c.screenIds), screenIds);
  refs("Chart colorTokenIds", dv.charts.flatMap((c) => c.colorTokenIds), colorById.keys());
  refs("Significance state colorTokenId", dv.significanceStates.map((s) => s.colorTokenId), colorById.keys());

  // ── Handoff ────────────────────────────────────────────────────────────────
  refs("Handoff componentBuildOrder", o.handoffNotes.componentBuildOrder, componentIds);
  const notInOrder = [...componentIds].filter((c) => !o.handoffNotes.componentBuildOrder.includes(c));
  if (notInOrder.length) issues.push(`Components missing from handoff componentBuildOrder: ${notInOrder.join(", ")}`);
  const buildPos = new Map(o.handoffNotes.componentBuildOrder.map((c, i) => [c, i]));
  for (const c of o.components) {
    for (const child of c.composedOf) {
      const cp = buildPos.get(child);
      const pp = buildPos.get(c.id);
      if (cp !== undefined && pp !== undefined && cp > pp) issues.push(`Build order: ${child} must be built before ${c.id} (it composes it)`);
    }
  }

  // ── Evidence (anti-hallucination) ─────────────────────────────────────────
  if (ctx.research) {
    const bad = uncitedUrls(o.evidence.map((e) => e.sourceUrl), ctx.research.sources.map((s) => s.url));
    if (bad.length) issues.push(`Evidence cites URLs not in the research sources: ${bad.join(", ")}`);
  }
  for (const e of o.evidence) {
    if (!e.isAssumption && !e.sourceUrl) issues.push(`Evidence "${e.claim.slice(0, 60)}" is not an assumption but has no sourceUrl`);
  }

  return issues;
}
