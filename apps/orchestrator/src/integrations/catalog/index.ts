import type { AnyToolDefinition, IntegrationDefinition } from "../../actions/types.js";
import { figmaIntegration, figmaTools } from "./figma.js";
import { posthogIntegration, posthogTools } from "./posthog.js";
import { remotionIntegration, remotionTools } from "./remotion.js";
import { resendIntegration, resendTools } from "./resend.js";
import { sentryIntegration, sentryTools } from "./sentry.js";
import { stripeIntegration, stripeTools } from "./stripe.js";
import { vercelIntegration, vercelTools } from "./vercel.js";

/**
 * Future integrations. All tools are mock-only (no `execute`) until their integration's `livePhase`;
 * they are fully described so previews, guards and policies work today. See docs/INTEGRATIONS.md.
 */
export const CATALOG: Array<{ integration: IntegrationDefinition; tools: AnyToolDefinition[] }> = [
  { integration: vercelIntegration, tools: vercelTools },
  { integration: sentryIntegration, tools: sentryTools },
  { integration: posthogIntegration, tools: posthogTools },
  { integration: stripeIntegration, tools: stripeTools },
  { integration: figmaIntegration, tools: figmaTools },
  { integration: resendIntegration, tools: resendTools },
  { integration: remotionIntegration, tools: remotionTools },
];

export { stripeModeViolation } from "./stripe.js";
export { resendRecipientViolations } from "./resend.js";
