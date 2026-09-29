import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { Container } from "../container.js";
import { ModelRegistry, type ModelSlot } from "../llm/model-registry.js";

const Slot = z.object({ slot: z.enum(ModelRegistry.slots() as [ModelSlot, ...ModelSlot[]]) });

/** Studio self-diagnosis: which model each role uses, whether it still answers, and switching it. */
export function registerSystemRoutes(app: FastifyInstance, c: Container) {
  app.get("/system/models", async () => {
    const [health, policy] = await Promise.all([c.modelHealth.lastReport(), c.modelHealth.policy()]);
    return { llmMode: c.config.LLM_MODE, slots: c.models.describe(), health, policy };
  });

  /** Probes every configured model now (a few tiny requests). */
  app.post("/system/models/check", async () => c.modelHealth.check());

  /** Switch one role to another model (it must answer a check first). `model: null` returns to the .env value. */
  app.put("/system/models/:slot", async (req) => {
    const { slot } = Slot.parse(req.params);
    const { model } = z.object({ model: z.string().regex(/^[a-z]+:[A-Za-z0-9._\-]+(:[a-z]+)?$/).nullable() }).parse(req.body);
    await c.modelHealth.setOverride(slot, model);
    return { slots: c.models.describe() };
  });

  app.put("/system/models-policy", async (req) => {
    const body = z.object({ autoSwitch: z.boolean() }).parse(req.body);
    return c.modelHealth.setPolicy(body);
  });
}
