import type { ProposedAction } from "../../actions/types.js";
import { cdoTokensForFigma } from "../../integrations/catalog/figma-live.js";
import type { AgentContext } from "../types.js";
import type { DesignSpec } from "./schema.js";

/**
 * After the CEO approves the design: push its tokens to the venture's Figma file, but only when the CEO enabled
 * "push tokens" for that venture (Figma Enterprise). Each push is a separate CEO decision with an exact preview
 * (no pre-approval from the design gate), creates/updates only, and records previous values for a revert.
 */
export function cdoActions(output: DesignSpec, ctx: AgentContext): ProposedAction[] {
  const figma = ctx.figma;
  if (!figma?.pushTokens) return [];
  const { colors, scale } = cdoTokensForFigma(output.designTokens);
  const name = ctx.product.name.slice(0, 60);
  return [
    { tokens: colors, collection: `${name} · Colors` },
    { tokens: scale, collection: `${name} · Tokens` },
  ]
    .filter((c) => c.tokens.length > 0)
    .map((c) => ({
      toolId: "figma.push_design_tokens",
      input: { fileKey: figma.fileKey, collectionName: c.collection, tokens: c.tokens, reason: `Sync the approved design tokens of ${name} to the Figma file "${figma.fileName}".` },
      rationale: `Keep the Figma file in step with the approved design (${c.tokens.length} variable value(s) in "${c.collection}").`,
    }));
}
