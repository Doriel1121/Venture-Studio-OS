import type { IntegrationId } from "@vsos/shared";
import type { AnyToolDefinition, IntegrationDefinition } from "./types.js";

/** Catalog of integrations and their tools. The gateway only executes tools registered here. */
export class ToolRegistry {
  private readonly integrations = new Map<IntegrationId, IntegrationDefinition>();
  private readonly tools = new Map<string, AnyToolDefinition>();

  register(integration: IntegrationDefinition, tools: AnyToolDefinition[]): this {
    this.integrations.set(integration.id, integration);
    for (const tool of tools) {
      if (tool.integration !== integration.id) throw new Error(`Tool ${tool.id} registered under the wrong integration`);
      if (this.tools.has(tool.id)) throw new Error(`Duplicate tool id ${tool.id}`);
      if (!/^[a-z]+\.[a-z0-9_]+$/.test(tool.id)) throw new Error(`Tool id ${tool.id} must look like "integration.verb_noun"`);
      this.tools.set(tool.id, tool);
    }
    return this;
  }

  tool(id: string): AnyToolDefinition {
    const t = this.tools.get(id);
    if (!t) throw new Error(`Unknown tool "${id}"`);
    return t;
  }

  integration(id: IntegrationId): IntegrationDefinition {
    const i = this.integrations.get(id);
    if (!i) throw new Error(`Unknown integration "${id}"`);
    return i;
  }

  allIntegrations(): IntegrationDefinition[] {
    return [...this.integrations.values()];
  }

  allTools(): AnyToolDefinition[] {
    return [...this.tools.values()];
  }

  toolsOf(integration: IntegrationId): AnyToolDefinition[] {
    return this.allTools().filter((t) => t.integration === integration);
  }
}
