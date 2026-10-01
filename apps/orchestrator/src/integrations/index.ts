import type { AppConfig } from "../config.js";
import { ToolRegistry } from "../actions/registry.js";
import { CATALOG } from "./catalog/index.js";
import { withFigmaLive } from "./catalog/figma-live.js";
import { withVercelLive } from "./catalog/vercel-live.js";
import { createGithubTools, githubIntegration } from "./github.js";
import { createSandboxTools, sandboxIntegration } from "./sandbox.js";

/** Every integration the studio knows. Live adapters: GitHub, Docker sandbox, Vercel, Figma; the rest are mock-only until their phase. */
export function buildToolRegistry(config: Pick<AppConfig, "SANDBOX_IMAGE" | "SANDBOX_ENABLED" | "PLAYWRIGHT_IMAGE">, fetchImpl: typeof fetch = fetch): ToolRegistry {
  const registry = new ToolRegistry()
    .register(githubIntegration, createGithubTools(fetchImpl))
    .register(
      {
        ...sandboxIntegration,
        defaultSettings: { ...sandboxIntegration.defaultSettings, image: config.SANDBOX_IMAGE, e2eImage: config.PLAYWRIGHT_IMAGE, enabled: config.SANDBOX_ENABLED },
      },
      createSandboxTools(),
    );
  // Live adapters for Vercel and Figma; the rest of the catalog stays simulated until its phase.
  const live: Record<string, (tools: typeof CATALOG[number]["tools"]) => typeof CATALOG[number]["tools"]> = {
    vercel: (tools) => withVercelLive(tools, fetchImpl),
    figma: (tools) => withFigmaLive(tools, fetchImpl),
  };
  for (const entry of CATALOG) registry.register(entry.integration, live[entry.integration.id]?.(entry.tools) ?? entry.tools);
  return registry;
}
