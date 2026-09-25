import { md } from "../common.js";
import type { DesignSpec } from "./schema.js";

const code = (s: string) => `\`${s}\``;
const ratio = (r: number | null) => (r === null ? "—" : `${r.toFixed(2)}:1`);

export function renderDesignSpec(o: DesignSpec): string {
  const t = o.designTokens;
  const componentName = new Map(o.components.map((c) => [c.id, c.name]));
  const screenName = new Map(o.screens.map((s) => [s.id, s.name]));
  const out: string[] = [];

  out.push("# Design Specification", "", o.overview.summary, "");
  out.push("## Experience goals", md.list(o.overview.experienceGoals), "", "**Out of scope**", md.list(o.overview.outOfScope), "");

  out.push("## Design principles");
  for (const p of o.designPrinciples) {
    out.push(`### ${p.name} (${code(p.id)})`, `**${p.statement}**`, "", `_Why:_ ${p.rationale}`, "", md.list(p.inPractice), "", `_Tradeoff:_ ${p.tradeoff}`, "");
  }

  out.push("## Information architecture", o.informationArchitecture.navigationModel, "");
  out.push(
    md.table(
      ["Node", "Label", "Route", "Parent", "Screen", "Primary nav"],
      o.informationArchitecture.sitemap.map((n) => [code(n.id), n.label, code(n.route), n.parentId, n.screenId ? screenName.get(n.screenId) ?? n.screenId : null, n.inPrimaryNav ? `#${n.navOrder ?? "?"}` : "no"]),
    ),
    "",
    "**URL conventions**",
    md.list(o.informationArchitecture.urlConventions),
    "",
    "**Global elements**",
    md.list(o.informationArchitecture.globalElements),
    "",
  );

  out.push("## Design tokens", "### Color");
  out.push(
    md.table(
      ["Token", "Light", "Dark", "Requirement", "On", "Contrast (L / D)", "CSS / Tailwind", "Usage"],
      t.colors.map((c) => [
        c.name,
        code(c.lightHex),
        code(c.darkHex),
        c.contrastRequirement,
        c.pairedBackgroundTokenId,
        c.contrastRequirement === "none" ? "—" : `${ratio(c.contrastRatioLight)} / ${ratio(c.contrastRatioDark)}`,
        `${code(c.cssVariable)} / ${code(c.tailwindName)}`,
        c.usage,
      ]),
    ),
    "",
    "### Typography",
    md.table(["Family", "Stack", "Source"], t.fontFamilies.map((f) => [f.name, code(f.stack), f.source])),
    "",
    md.table(
      ["Token", "Family", "Size / LH", "Weight", "Tracking", "Numerals", "Class", "Usage"],
      t.typography.map((x) => [x.name, x.fontFamilyId, `${x.sizePx}/${x.lineHeightPx}px`, x.weight, `${x.letterSpacingEm}em${x.textTransform === "uppercase" ? " UPPER" : ""}`, x.numeric, code(x.tailwindClass), x.usage]),
    ),
    "",
    "### Spacing, radii, elevation",
    md.table(["Spacing", "px", "Tailwind", "Usage"], t.spacing.map((s) => [s.name, s.px, s.tailwindKey, s.usage])),
    "",
    md.table(["Radius", "px", "Class", "Usage"], t.radii.map((r) => [r.name, r.px, code(r.tailwindClass), r.usage])),
    "",
    md.table(["Elevation", "Light shadow", "Dark strategy", "z", "Usage"], t.elevation.map((e) => [e.name, code(e.shadowLight), code(e.shadowDark), e.zIndex, e.usage])),
    "",
    "### Motion",
    md.table(["Token", "Duration", "Easing", "Usage", "Reduced motion"], t.motion.map((m) => [m.name, `${m.durationMs}ms`, code(m.easing), m.usage, m.reducedMotion])),
    "",
    "### Breakpoints",
    md.table(
      ["Breakpoint", "Min width", "Columns", "Gutter", "Margin", "Max content", "Prefix"],
      t.breakpoints.map((b) => [b.name, `${b.minWidthPx}px`, b.columns, `${b.gutterPx}px`, `${b.marginPx}px`, b.maxContentWidthPx === null ? "fluid" : `${b.maxContentWidthPx}px`, code(b.tailwindPrefix || "(base)")]),
    ),
    "",
  );

  out.push("## Components");
  for (const c of o.components) {
    out.push(`### ${c.name} (${code(c.id)}) — ${c.category}`, c.purpose, "");
    if (c.basePrimitive) out.push(`_Built on:_ ${c.basePrimitive}`, "");
    if (c.composedOf.length) out.push(`_Composed of:_ ${c.composedOf.map((id) => componentName.get(id) ?? id).join(", ")}`, "");
    out.push("**Anatomy**", md.table(["Part", "Spec", "Tokens"], c.anatomy.map((a) => [a.part, a.description, a.tokenIds.join(", ")])), "");
    out.push("**Variants**", md.table(["Variant", "Description", "When to use"], c.variants.map((v) => [v.name, v.description, v.whenToUse])), "");
    out.push("**Sizes**", md.list(c.sizes.map((s) => `${s.name}: ${s.spec}`)), "");
    out.push("**States**", md.table(["State", "Visual", "Behavior"], c.states.map((s) => [s.state, s.visual, s.behavior])), "");
    out.push("**Props**", md.table(["Prop", "Type", "Required", "Default", "Description"], c.props.map((p) => [code(p.name), code(p.type), p.required ? "yes" : "no", p.defaultValue, p.description])), "");
    out.push(
      "**Accessibility**",
      md.list([
        `Role: ${c.accessibility.role}`,
        ...c.accessibility.ariaAttributes.map((a) => `ARIA: ${a}`),
        ...c.accessibility.keyboard.map((k) => `Keyboard ${code(k.keys)}: ${k.action}`),
        `Focus: ${c.accessibility.focusManagement}`,
        `Screen reader: ${c.accessibility.screenReader}`,
      ]),
      "",
      "**Content rules**",
      md.list(c.contentRules),
      "",
      "**Do**",
      md.list(c.dos),
      "",
      "**Don't**",
      md.list(c.donts),
      "",
    );
  }

  out.push("## Screens");
  for (const s of o.screens) {
    out.push(`### ${s.name} (${code(s.id)}) — ${code(s.route)}`, s.purpose, "");
    out.push(
      md.list([
        `Personas: ${s.personaIds.join(", ")}`,
        `Requirements: ${s.requirementIds.join(", ") || "—"}`,
        `Stories: ${s.storyIds.join(", ") || "—"}`,
      ]),
      "",
      "**Wireframe (desktop)**",
      "```",
      s.wireframe,
      "```",
      "",
      "**Layout**",
      md.table(["Breakpoint", "Layout"], [["Mobile", s.layout.mobile], ["Tablet", s.layout.tablet], ["Desktop", s.layout.desktop]]),
      "",
      "**Sections (in order)**",
      md.table(["Section", "Priority", "Components", "Content"], s.sections.map((x) => [x.name, x.priority, x.componentIds.map((id) => componentName.get(id) ?? id).join(", ") || "—", x.content])),
      "",
      "**Data displayed**",
      md.table(["Field", "Source", "Format", "Refresh"], s.dataDisplayed.map((d) => [d.field, code(d.source), d.format, d.refresh])),
      "",
      `**Primary action:** "${s.primaryAction.label}" — ${s.primaryAction.behavior} _Enabled when:_ ${s.primaryAction.enabledWhen}`,
      "",
      "**Secondary actions**",
      md.list(s.secondaryActions.map((a) => `"${a.label}" — ${a.behavior}`)),
      "",
      "**States**",
      md.table(["State", "Trigger", "Display", "Headline", "Body", "CTA"], s.states.map((x) => [x.state, x.trigger, x.display, x.headline, x.body, x.cta])),
      "",
      "**Analytics events**",
      md.table(["Event", "Trigger", "Properties", "Success metrics"], s.analyticsEvents.map((e) => [code(e.name), e.trigger, e.properties.join(", "), e.successMetricIds.join(", ") || "—"])),
      "",
      "**Accessibility notes**",
      md.list(s.accessibilityNotes),
      "",
    );
  }
  if (o.nonUiRequirementIds.length) out.push(`_Requirements without UI surface:_ ${o.nonUiRequirementIds.join(", ")}`, "");

  out.push("## User flows");
  for (const f of o.userFlows) {
    out.push(`### ${f.name} (${code(f.id)})`, `Persona: ${f.personaId} · Stories: ${f.storyIds.join(", ") || "—"} · Target: ${f.targetTime}`, "", f.goal, "");
    out.push(`_Entry points:_ ${f.entryPoints.map((e) => screenName.get(e) ?? e).join("; ")}`, "");
    out.push(md.table(["#", "Screen", "User action", "System response"], f.steps.map((s, i) => [i + 1, screenName.get(s.screenId) ?? s.screenId, s.userAction, s.systemResponse])), "");
    out.push(`**Success:** ${f.successCriteria}`, "", "**Edge cases**", md.table(["Scenario", "Handling", "Screen"], f.edgeCases.map((e) => [e.scenario, e.handling, e.screenId ? screenName.get(e.screenId) ?? e.screenId : null])), "");
  }

  out.push("## Data visualization", "**Principles**", md.list(o.dataVisualization.principles), "");
  out.push(
    md.table(["Chart", "Type", "Question", "Encoding", "Uncertainty", "Screens"], o.dataVisualization.charts.map((c) => [c.name, c.chartType, c.question, c.encoding, c.uncertainty, c.screenIds.map((id) => screenName.get(id) ?? id).join(", ")])),
    "",
    "**Significance states**",
    md.table(["Label", "Condition", "Treatment", "Copy", "Allowed actions"], o.dataVisualization.significanceStates.map((s) => [s.label, s.condition, s.visualTreatment, s.copy, s.allowedActions])),
    "",
    "**Never do**",
    md.list(o.dataVisualization.antiPatterns),
    "",
  );

  out.push("## Microcopy", md.table(["Key", "Text", "Context", "Tone"], o.microcopy.map((m) => [code(m.key), m.text, m.context, m.toneNotes])), "");

  out.push(
    "## Accessibility (WCAG 2.2 AA)",
    md.table(["SC", "Name", "Level", "How met", "Verification"], o.accessibilityChecklist.map((a) => [a.successCriterion, a.name, a.level, a.howMet, a.verification])),
    "",
  );

  const r = o.responsiveStrategy;
  out.push(
    "## Responsive strategy",
    r.approach,
    "",
    md.table(["Breakpoint", "Behavior"], r.perBreakpoint.map((p) => [p.breakpointId, p.behavior])),
    "",
    md.list([`Tables: ${r.tables}`, `Charts: ${r.charts}`, `Touch targets: ${r.touchTargets}`]),
    "",
  );

  const h = o.handoffNotes;
  out.push(
    "## Developer handoff",
    md.list([`Component library: ${h.componentLibrary}`, `Why: ${h.componentLibraryRationale}`, `Styling: ${h.styling}`, `Icons: ${h.iconography}`]),
    "",
    `**Build order:** ${h.componentBuildOrder.map((id) => componentName.get(id) ?? id).join(" → ")}`,
    "",
    md.table(["Priority", "Area", "Note"], h.implementationNotes.map((n) => [n.priority, n.area, n.note])),
    "",
  );

  out.push(
    "## Evidence and assumptions",
    md.table(["Claim", "Source", "Type", "Confidence"], o.evidence.map((e) => [e.claim, e.sourceUrl, e.isAssumption ? "assumption" : "evidence", e.confidence])),
    "",
    "## Open questions",
    md.table(["Question", "Owner", "Blocking", "Impact", "Default until answered"], o.openQuestions.map((q) => [q.question, q.owner, q.blocking ? "yes" : "no", q.impact, q.proposedDefault])),
    "",
  );

  return out.join("\n");
}
