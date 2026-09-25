import { contrastRatio } from "./contrast.js";
import type { ColorToken, DesignSpec } from "./schema.js";

type ColorSeed = Omit<ColorToken, "contrastRatioLight" | "contrastRatioDark">;

const COLOR_SEEDS: ColorSeed[] = [
  { id: "color-bg-canvas", name: "color.bg.canvas", category: "background", lightHex: "#FFFFFF", darkHex: "#0B0D12", contrastRequirement: "none", pairedBackgroundTokenId: null, cssVariable: "--color-bg-canvas", tailwindName: "canvas", usage: "Page background behind all content. Never use for cards (use color.bg.surface) so cards remain distinguishable." },
  { id: "color-bg-surface", name: "color.bg.surface", category: "surface", lightHex: "#F6F7F9", darkHex: "#141821", contrastRequirement: "none", pairedBackgroundTokenId: null, cssVariable: "--color-bg-surface", tailwindName: "surface", usage: "Cards, sidebar, table headers, panels. This is the worst-case background every text token is verified against." },
  { id: "color-bg-raised", name: "color.bg.raised", category: "surface", lightHex: "#FFFFFF", darkHex: "#1B2030", contrastRequirement: "none", pairedBackgroundTokenId: null, cssVariable: "--color-bg-raised", tailwindName: "raised", usage: "Popovers, dropdown menus, dialogs, toasts (always combined with an elevation token)." },
  { id: "color-border-subtle", name: "color.border.subtle", category: "border", lightHex: "#E5E7EB", darkHex: "#262B36", contrastRequirement: "none", pairedBackgroundTokenId: null, cssVariable: "--color-border-subtle", tailwindName: "line", usage: "Decorative dividers and card outlines only. Never the sole boundary of an input or control (fails 1.4.11)." },
  { id: "color-border-strong", name: "color.border.strong", category: "border", lightHex: "#6B7280", darkHex: "#6B7280", contrastRequirement: "ui_3", pairedBackgroundTokenId: "color-bg-surface", cssVariable: "--color-border-strong", tailwindName: "line-strong", usage: "Boundaries of inputs, checkboxes, radio buttons, toggles, and the unselected segmented-control outline." },
  { id: "color-text-primary", name: "color.text.primary", category: "text", lightHex: "#111827", darkHex: "#F3F4F6", contrastRequirement: "text_4_5", pairedBackgroundTokenId: "color-bg-surface", cssVariable: "--color-text-primary", tailwindName: "fg", usage: "Headings, body copy, metric values, table cell values." },
  { id: "color-text-secondary", name: "color.text.secondary", category: "text", lightHex: "#4B5563", darkHex: "#A1A8B3", contrastRequirement: "text_4_5", pairedBackgroundTokenId: "color-bg-surface", cssVariable: "--color-text-secondary", tailwindName: "fg-muted", usage: "Supporting text, timestamps, helper text, axis labels, table headers. The lightest text allowed; no lighter 'tertiary' grey exists by design." },
  { id: "color-text-link", name: "color.text.link", category: "text", lightHex: "#4338CA", darkHex: "#A5B4FC", contrastRequirement: "text_4_5", pairedBackgroundTokenId: "color-bg-surface", cssVariable: "--color-text-link", tailwindName: "link", usage: "Inline links (always underlined on hover and when inside body copy, WCAG 1.4.1)." },
  { id: "color-accent-primary", name: "color.accent.primary", category: "accent", lightHex: "#4F46E5", darkHex: "#818CF8", contrastRequirement: "ui_3", pairedBackgroundTokenId: "color-bg-surface", cssVariable: "--color-accent-primary", tailwindName: "accent", usage: "Primary button fill, selected nav item indicator, active tab underline, checked controls. One primary button per view." },
  { id: "color-text-on-accent", name: "color.text.on-accent", category: "text", lightHex: "#FFFFFF", darkHex: "#0B0D12", contrastRequirement: "text_4_5", pairedBackgroundTokenId: "color-accent-primary", cssVariable: "--color-text-on-accent", tailwindName: "on-accent", usage: "Label and icon color on color.accent.primary fills only." },
  { id: "color-focus-ring", name: "color.focus.ring", category: "focus", lightHex: "#4F46E5", darkHex: "#A5B4FC", contrastRequirement: "ui_3", pairedBackgroundTokenId: "color-bg-surface", cssVariable: "--color-focus-ring", tailwindName: "ring", usage: "2px solid outline with 2px offset on :focus-visible for every interactive element." },
  { id: "color-status-success", name: "color.status.success", category: "status", lightHex: "#047857", darkHex: "#34D399", contrastRequirement: "text_4_5", pairedBackgroundTokenId: "color-bg-surface", cssVariable: "--color-status-success", tailwindName: "success", usage: "Significant positive result, CI passed, PR merged. Always paired with an icon and a text label." },
  { id: "color-status-danger", name: "color.status.danger", category: "status", lightHex: "#B91C1C", darkHex: "#F87171", contrastRequirement: "text_4_5", pairedBackgroundTokenId: "color-bg-surface", cssVariable: "--color-status-danger", tailwindName: "danger", usage: "Significant negative result, SRM detected, CI failed, destructive actions, field errors." },
  { id: "color-status-warning", name: "color.status.warning", category: "status", lightHex: "#B45309", darkHex: "#FBBF24", contrastRequirement: "text_4_5", pairedBackgroundTokenId: "color-bg-surface", cssVariable: "--color-status-warning", tailwindName: "warning", usage: "Guardrail approaching threshold, underpowered test, stale data. Never used for success/failure." },
  { id: "color-viz-control", name: "color.viz.control", category: "data_viz", lightHex: "#6B7280", darkHex: "#9CA3AF", contrastRequirement: "ui_3", pairedBackgroundTokenId: "color-bg-surface", cssVariable: "--color-viz-control", tailwindName: "viz-control", usage: "Control / baseline series in every chart. Control is always neutral grey so treatment colors never imply a result." },
  { id: "color-viz-treatment", name: "color.viz.treatment", category: "data_viz", lightHex: "#4F46E5", darkHex: "#818CF8", contrastRequirement: "ui_3", pairedBackgroundTokenId: "color-bg-surface", cssVariable: "--color-viz-treatment", tailwindName: "viz-1", usage: "First treatment variant (B). Series color is identity, not outcome: winners are marked by badge, not by recoloring." },
  { id: "color-viz-treatment-2", name: "color.viz.treatment-2", category: "data_viz", lightHex: "#0E7490", darkHex: "#22D3EE", contrastRequirement: "ui_3", pairedBackgroundTokenId: "color-bg-surface", cssVariable: "--color-viz-treatment-2", tailwindName: "viz-2", usage: "Second treatment variant (C). Also distinguished by marker shape (square) for color-blind users." },
  { id: "color-viz-ci-band", name: "color.viz.ci-band", category: "data_viz", lightHex: "#C7D2FE", darkHex: "#312E81", contrastRequirement: "none", pairedBackgroundTokenId: null, cssVariable: "--color-viz-ci-band", tailwindName: "viz-band", usage: "Fill of confidence bands at 40% opacity. Decorative reinforcement: the interval is also drawn as 1.5px whisker lines in the series color." },
  { id: "color-diff-added", name: "color.diff.added", category: "status", lightHex: "#E6FFEC", darkHex: "#0F2A1A", contrastRequirement: "none", pairedBackgroundTokenId: null, cssVariable: "--color-diff-added", tailwindName: "diff-add", usage: "Background of added lines in the PR diff; the '+' gutter glyph carries the meaning (not color alone)." },
  { id: "color-diff-removed", name: "color.diff.removed", category: "status", lightHex: "#FFEBE9", darkHex: "#3A1618", contrastRequirement: "none", pairedBackgroundTokenId: null, cssVariable: "--color-diff-removed", tailwindName: "diff-del", usage: "Background of removed lines in the PR diff; the '−' gutter glyph carries the meaning." },
];

function withContrast(seeds: ColorSeed[]): ColorToken[] {
  const byId = new Map(seeds.map((s) => [s.id, s]));
  return seeds.map((s) => {
    const bg = s.pairedBackgroundTokenId ? byId.get(s.pairedBackgroundTokenId) : undefined;
    return {
      ...s,
      contrastRatioLight: bg ? contrastRatio(s.lightHex, bg.lightHex) : null,
      contrastRatioDark: bg ? contrastRatio(s.darkHex, bg.darkHex) : null,
    };
  });
}

export function mockTokens(): DesignSpec["designTokens"] {
  return {
    colors: withContrast(COLOR_SEEDS),
    fontFamilies: [
      { id: "font-sans", name: "Inter", stack: "'Inter Variable', Inter, ui-sans-serif, system-ui, -apple-system, 'Segoe UI', sans-serif", source: "Self-hosted variable font via next/font/local, latin subset, font-display: swap, SIL OFL 1.1", usage: "All UI text and numbers (with tabular numerals for metrics)." },
      { id: "font-mono", name: "JetBrains Mono", stack: "'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, Consolas, monospace", source: "Self-hosted via next/font/local, latin subset, weights 400/600, SIL OFL 1.1", usage: "Code, diffs, selectors, experiment keys, snippet blocks." },
    ],
    typography: [
      { id: "type-display", name: "text.display", fontFamilyId: "font-sans", sizePx: 30, lineHeightPx: 36, weight: 600, letterSpacingEm: -0.02, textTransform: "none", numeric: "proportional", tailwindClass: "text-display", usage: "Page title (one per screen, h1)." },
      { id: "type-heading-lg", name: "text.heading.lg", fontFamilyId: "font-sans", sizePx: 20, lineHeightPx: 28, weight: 600, letterSpacingEm: -0.01, textTransform: "none", numeric: "proportional", tailwindClass: "text-heading-lg", usage: "Section headings (h2)." },
      { id: "type-heading-md", name: "text.heading.md", fontFamilyId: "font-sans", sizePx: 16, lineHeightPx: 24, weight: 600, letterSpacingEm: -0.005, textTransform: "none", numeric: "proportional", tailwindClass: "text-heading-md", usage: "Card titles, panel headings (h3)." },
      { id: "type-body-md", name: "text.body.md", fontFamilyId: "font-sans", sizePx: 14, lineHeightPx: 20, weight: 400, letterSpacingEm: 0, textTransform: "none", numeric: "proportional", tailwindClass: "text-body-md", usage: "Default body, form inputs, table cells." },
      { id: "type-body-sm", name: "text.body.sm", fontFamilyId: "font-sans", sizePx: 13, lineHeightPx: 18, weight: 400, letterSpacingEm: 0, textTransform: "none", numeric: "proportional", tailwindClass: "text-body-sm", usage: "Helper text, timestamps, chart annotations. Minimum size for any text." },
      { id: "type-label", name: "text.label", fontFamilyId: "font-sans", sizePx: 13, lineHeightPx: 16, weight: 500, letterSpacingEm: 0.01, textTransform: "none", numeric: "proportional", tailwindClass: "text-label", usage: "Form labels, button labels, tab labels, badges." },
      { id: "type-overline", name: "text.overline", fontFamilyId: "font-sans", sizePx: 12, lineHeightPx: 16, weight: 600, letterSpacingEm: 0.06, textTransform: "uppercase", numeric: "proportional", tailwindClass: "text-overline", usage: "Stat tile captions and table group headers only; never for sentences." },
      { id: "type-metric-xl", name: "text.metric.xl", fontFamilyId: "font-sans", sizePx: 28, lineHeightPx: 36, weight: 600, letterSpacingEm: -0.02, textTransform: "none", numeric: "tabular", tailwindClass: "text-metric-xl", usage: "Headline lift and key numbers in stat tiles." },
      { id: "type-metric-md", name: "text.metric.md", fontFamilyId: "font-sans", sizePx: 14, lineHeightPx: 20, weight: 500, letterSpacingEm: 0, textTransform: "none", numeric: "tabular", tailwindClass: "text-metric-md", usage: "Numbers inside tables and cards (conversion rates, visitors, CIs)." },
      { id: "type-mono-sm", name: "text.mono.sm", fontFamilyId: "font-mono", sizePx: 13, lineHeightPx: 20, weight: 400, letterSpacingEm: 0, textTransform: "none", numeric: "tabular", tailwindClass: "text-mono-sm", usage: "Code in diffs, selectors, snippet blocks." },
    ],
    spacing: [
      { id: "space-0-5", name: "space.0.5", px: 2, tailwindKey: "0.5", usage: "Hairline offsets (badge icon nudge) only." },
      { id: "space-1", name: "space.1", px: 4, tailwindKey: "1", usage: "Icon-to-label gap in dense controls." },
      { id: "space-2", name: "space.2", px: 8, tailwindKey: "2", usage: "Gap between related inline items; badge padding-x." },
      { id: "space-3", name: "space.3", px: 12, tailwindKey: "3", usage: "Control padding-x (md), table cell padding-x." },
      { id: "space-4", name: "space.4", px: 16, tailwindKey: "4", usage: "Card padding (compact), form field vertical gap, mobile page margin." },
      { id: "space-6", name: "space.6", px: 24, tailwindKey: "6", usage: "Card padding (default), gap between cards, desktop gutter." },
      { id: "space-8", name: "space.8", px: 32, tailwindKey: "8", usage: "Gap between page sections; desktop page margin." },
      { id: "space-12", name: "space.12", px: 48, tailwindKey: "12", usage: "Empty-state vertical padding." },
    ],
    radii: [
      { id: "radius-sm", name: "radius.sm", px: 4, tailwindClass: "rounded-sm", usage: "Badges, checkboxes, diff line highlights." },
      { id: "radius-md", name: "radius.md", px: 6, tailwindClass: "rounded-md", usage: "Buttons, inputs, selects, tabs." },
      { id: "radius-lg", name: "radius.lg", px: 10, tailwindClass: "rounded-lg", usage: "Cards, panels, dialogs." },
      { id: "radius-full", name: "radius.full", px: 9999, tailwindClass: "rounded-full", usage: "Avatars, status dots, toggle tracks." },
    ],
    elevation: [
      { id: "elevation-0", name: "elevation.0", level: 0, shadowLight: "none", shadowDark: "none", zIndex: 0, usage: "Flat content; cards use a 1px color.border.subtle outline instead of a shadow." },
      { id: "elevation-1", name: "elevation.1", level: 1, shadowLight: "0 1px 2px 0 rgb(17 24 39 / 0.06)", shadowDark: "0 0 0 1px rgb(255 255 255 / 0.06)", zIndex: 10, usage: "Sticky headers, hovered cards." },
      { id: "elevation-2", name: "elevation.2", level: 2, shadowLight: "0 4px 12px -2px rgb(17 24 39 / 0.12)", shadowDark: "0 0 0 1px rgb(255 255 255 / 0.08), 0 8px 24px rgb(0 0 0 / 0.5)", zIndex: 50, usage: "Dropdowns, popovers, tooltips." },
      { id: "elevation-3", name: "elevation.3", level: 3, shadowLight: "0 16px 40px -8px rgb(17 24 39 / 0.25)", shadowDark: "0 0 0 1px rgb(255 255 255 / 0.1), 0 16px 48px rgb(0 0 0 / 0.6)", zIndex: 100, usage: "Dialogs and side sheets (with 50% black scrim)." },
      { id: "elevation-4", name: "elevation.4", level: 4, shadowLight: "0 8px 24px -4px rgb(17 24 39 / 0.2)", shadowDark: "0 0 0 1px rgb(255 255 255 / 0.1), 0 8px 24px rgb(0 0 0 / 0.6)", zIndex: 200, usage: "Toasts (top of stack, never covers focused element — WCAG 2.4.11)." },
    ],
    motion: [
      { id: "motion-instant", name: "motion.instant", durationMs: 100, easing: "linear", usage: "Hover/pressed color changes.", reducedMotion: "Unchanged (color only)." },
      { id: "motion-fast", name: "motion.fast", durationMs: 150, easing: "cubic-bezier(0.2, 0, 0, 1)", usage: "Tooltips, dropdown open, tab indicator slide.", reducedMotion: "Opacity fade only; no translate." },
      { id: "motion-base", name: "motion.base", durationMs: 220, easing: "cubic-bezier(0.2, 0, 0, 1)", usage: "Dialog/side-sheet enter, accordion expand.", reducedMotion: "0ms transform, 100ms opacity." },
      { id: "motion-exit", name: "motion.exit", durationMs: 150, easing: "cubic-bezier(0.3, 0, 1, 1)", usage: "All exits (exits are faster than enters).", reducedMotion: "0ms." },
      { id: "motion-data", name: "motion.data", durationMs: 400, easing: "cubic-bezier(0.4, 0, 0.2, 1)", usage: "Chart transitions when data refreshes (interval widths animate, never jump).", reducedMotion: "0ms; data swaps instantly." },
    ],
    breakpoints: [
      { id: "bp-mobile", name: "mobile", minWidthPx: 0, columns: 4, gutterPx: 16, marginPx: 16, maxContentWidthPx: null, tailwindPrefix: "" },
      { id: "bp-tablet", name: "tablet", minWidthPx: 768, columns: 8, gutterPx: 24, marginPx: 24, maxContentWidthPx: null, tailwindPrefix: "md:" },
      { id: "bp-desktop", name: "desktop", minWidthPx: 1024, columns: 12, gutterPx: 24, marginPx: 32, maxContentWidthPx: 1280, tailwindPrefix: "lg:" },
      { id: "bp-wide", name: "wide", minWidthPx: 1440, columns: 12, gutterPx: 32, marginPx: 32, maxContentWidthPx: 1440, tailwindPrefix: "2xl:" },
    ],
  };
}
