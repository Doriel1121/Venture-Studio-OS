import { and, desc, eq } from "drizzle-orm";
import { artifacts, type Database } from "@vsos/db";
import { AGENTS } from "../agents/registry.js";
import type { DevWorkItem } from "../agents/common.js";

/**
 * The venture's build plan: the work items of its latest approved architecture, in dependency order, split into
 * those already built (an approved Dev change set exists for the id) and those still to build. A mission that
 * starts at the Dev stage (no CTO) continues with the remaining ones, so "build the rest" never restarts from item 1.
 */
export async function buildPlan(db: Database, productId: string): Promise<{ architectureId: string | null; planned: DevWorkItem[]; built: string[]; remaining: DevWorkItem[] }> {
  const [arch] = await db
    .select({ id: artifacts.id, data: artifacts.data })
    .from(artifacts)
    .where(and(eq(artifacts.productId, productId), eq(artifacts.type, "architecture")))
    .orderBy(desc(artifacts.createdAt))
    .limit(1);
  if (!arch) return { architectureId: null, planned: [], built: [], remaining: [] };
  let planned: DevWorkItem[] = [];
  try {
    planned = AGENTS.cto!.producesWorkItems!(arch.data as never);
  } catch {
    planned = [];
  }
  const changeSets = await db.select({ data: artifacts.data }).from(artifacts).where(and(eq(artifacts.productId, productId), eq(artifacts.type, "code_change")));
  const builtIds = new Set(changeSets.map((c) => (c.data as { workItemId?: unknown }).workItemId).filter((x): x is string => typeof x === "string"));
  return { architectureId: arch.id, planned, built: planned.filter((w) => builtIds.has(w.id)).map((w) => w.id), remaining: planned.filter((w) => !builtIds.has(w.id)) };
}
