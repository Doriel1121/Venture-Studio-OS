import type { AppConfig } from "../config.js";
import { ToolRegistry } from "../actions/registry.js";
import { CATALOG } from "./catalog/index.js";
import { createGithubTools, githubIntegration } from "./github.js";
import { createSandboxTools, sandboxIntegration } from "./sandbox.js";

/** Every integration the studio knows. Live adapters: GitHub + Docker sandbox; the rest are mock-only until their phase. */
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
  for (const entry of CATALOG) registry.register(entry.integration, entry.tools);
  return registry;
}
