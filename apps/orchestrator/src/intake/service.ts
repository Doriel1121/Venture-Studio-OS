import { z } from "zod";
import { eq } from "drizzle-orm";
import {
  BlueprintDraftSchema,
  coerceDraft,
  emptyBlueprint,
  isBlueprintComplete,
  mergeBlueprint,
  missingBlueprintFields,
  profileFromBlueprint,
  sealBlueprint,
  type BlueprintDraft,
  type BlueprintField,
} from "@vsos/shared";
import { products } from "@vsos/db";
import type { Container } from "../container.js";
import { AppError } from "../errors.js";

const ChatMessageSchema = z.object({
  role: z.enum(["user", "assistant"]),
  content: z.string().trim().min(1).max(8_000),
});

export const IntakeTurnInputSchema = z.object({
  messages: z.array(ChatMessageSchema).min(1).max(40),
  blueprint: BlueprintDraftSchema.optional(),
});

export const ApproveIntakeSchema = z.object({
  name: z.string().trim().min(2).max(120),
  slug: z
    .string()
    .regex(/^[a-z0-9-]{2,60}$/)
    .optional(),
  monthlyBudgetUsd: z.number().nonnegative().max(1_000_000).default(200),
  blueprint: BlueprintDraftSchema,
  graph: z.enum(["build", "growth"]).default("build"),
});

const IntakeModelSchema = z.object({
  reply: z.string().min(1),
  coreProblem: z.string().nullable(),
  solution: z.string().nullable(),
  targetAudience: z.string().nullable(),
  businessModel: z.string().nullable(),
  technicalConstraints: z.string().nullable(),
});

const QUESTIONS: Record<BlueprintField, string> = {
  coreProblem: "What painful, specific problem should this product exist to solve? Describe the pain and why today's options fail — not the product.",
  solution: "What is the product, in one concrete sentence? Stay inside that problem and do not add adjacent products.",
  targetAudience: "Who is this for? Name the buyer and the user: role, company context, and what triggers them to look.",
  businessModel: "How does it make money? For example B2B subscription, usage-based, marketplace, or a hybrid. Say who pays.",
  technicalConstraints: "What technical limits are non-negotiable? Stack, latency, compliance, hosting, or integrations.",
};

const LABELS: Record<BlueprintField, RegExp> = {
  coreProblem: /^(?:problem|core problem)\s*:\s*(.+)$/i,
  solution: /^solution\s*:\s*(.+)$/i,
  targetAudience: /^(?:audience|target audience)\s*:\s*(.+)$/i,
  businessModel: /^(?:model|business model)\s*:\s*(.+)$/i,
  technicalConstraints: /^(?:constraints|technical constraints|technical)\s*:\s*(.+)$/i,
};

const SYSTEM_PROMPT = `You are the studio's Intake Strategy Agent. You interview the CEO and extract a Product Blueprint before any other agent is allowed to work.

The blueprint has exactly five fields:
- coreProblem: the painful problem, without the solution.
- solution: the product, and only that product.
- targetAudience: who buys and who uses it.
- businessModel: how it makes money.
- technicalConstraints: hard technical limits (stack, latency, compliance, hosting, integrations).

Rules:
- Ask one question at a time. The next question is the first field that is still null.
- Extract only what the CEO explicitly said. Never invent, infer a market, or fill a field to be helpful.
- If the CEO corrects a field, replace it. Otherwise repeat every field you already know verbatim.
- Use null for any field that is still unknown or too vague to constrain a build.
- Keep the reply under 120 words. Confirm what you captured in one sentence, then ask the next question.
- When every field is filled, say the blueprint is ready to approve and do not add new scope.
- Do not propose features, personas, or architecture beyond the five fields.`;

export interface IntakeTurnResult {
  reply: string;
  blueprint: BlueprintDraft;
  missing: BlueprintField[];
  complete: boolean;
}

function turnResult(reply: string, blueprint: BlueprintDraft): IntakeTurnResult {
  const missing = missingBlueprintFields(blueprint);
  return { reply, blueprint, missing, complete: missing.length === 0 };
}

/** Deterministic extractor for simulation mode and for tests. Fills one missing field per message unless the CEO uses a field label. */
export function mockIntakeTurn(messages: Array<{ role: "user" | "assistant"; content: string }>, current: BlueprintDraft): IntakeTurnResult {
  const last = [...messages].reverse().find((message) => message.role === "user")?.content.trim() ?? "";
  const next = { ...coerceDraft(current) };
  let labeled = false;
  for (const line of last.split("\n")) {
    const trimmed = line.trim();
    for (const field of Object.keys(LABELS) as BlueprintField[]) {
      const match = LABELS[field].exec(trimmed);
      if (match?.[1]) {
        next[field] = match[1].trim();
        labeled = true;
      }
    }
  }
  if (!labeled) {
    const gap = missingBlueprintFields(next)[0];
    if (gap) next[gap] = last;
  }
  const blueprint = coerceDraft(next);
  const missing = missingBlueprintFields(blueprint);
  const reply =
    missing.length === 0
      ? "The blueprint is complete. Review the card, then approve it to launch the swarm. I will not add anything you did not say."
      : `Captured. ${QUESTIONS[missing[0]!]}`;
  return turnResult(reply, blueprint);
}

function renderTranscript(messages: Array<{ role: "user" | "assistant"; content: string }>): string {
  return messages.map((message) => `${message.role === "user" ? "CEO" : "Intake"}: ${message.content}`).join("\n\n");
}

export async function runIntakeTurn(c: Container, raw: unknown): Promise<IntakeTurnResult> {
  const input = IntakeTurnInputSchema.parse(raw);
  const current = coerceDraft(input.blueprint ?? emptyBlueprint());
  const last = input.messages[input.messages.length - 1];
  if (!last || last.role !== "user") throw new AppError("The latest message must be from the CEO", "intake_turn", 400);

  const model = { ...c.models.get("cpo"), effort: "medium" as const, maxOutputTokens: 2_000 };
  try {
    const result = await c.gateway.generate({
      model,
      system: SYSTEM_PROMPT,
      user: `Current blueprint (null means not yet established):\n${JSON.stringify(current, null, 1)}\n\nConversation:\n${renderTranscript(input.messages)}\n\nReturn the updated blueprint and your next reply.`,
      schema: IntakeModelSchema,
      schemaName: "intake_turn",
      attribution: { productId: null, runId: null, taskId: null, agentRole: null, purpose: "intake" },
      mock: () => {
        const mocked = mockIntakeTurn(input.messages, current);
        return { reply: mocked.reply, ...mocked.blueprint };
      },
    });
    const blueprint = mergeBlueprint(current, result.data);
    return turnResult(result.data.reply.trim().slice(0, 2_000), blueprint);
  } catch (err) {
    if (err instanceof AppError && err.statusCode < 500) throw err;
    c.log.warn({ err }, "intake model call failed; extracting from the CEO's words directly");
    const fallback = mockIntakeTurn(input.messages, current);
    return turnResult(fallback.reply, fallback.blueprint);
  }
}

function slugify(name: string): string {
  const slug = name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return slug.length >= 2 ? slug : "venture";
}

async function uniqueSlug(c: Container, base: string): Promise<string> {
  let slug = base;
  for (let n = 2; n < 20; n++) {
    const [existing] = await c.db.select({ id: products.id }).from(products).where(eq(products.slug, slug)).limit(1);
    if (!existing) return slug;
    slug = `${base.slice(0, 54)}-${n}`;
  }
  throw new AppError("Could not allocate a unique slug", "slug_exhausted", 409);
}

function swarmGoal(name: string, blueprint: BlueprintDraft): string {
  return [
    `Build ${name} strictly within the approved Product Blueprint.`,
    `Problem: ${blueprint.coreProblem}`,
    `Solution: ${blueprint.solution}`,
    `Audience: ${blueprint.targetAudience}`,
    `Business model: ${blueprint.businessModel}`,
    `Technical constraints: ${blueprint.technicalConstraints}`,
  ]
    .join(" ")
    .slice(0, 2_000);
}

export async function approveIntake(c: Container, raw: unknown): Promise<{ productId: string; runId: string }> {
  const input = ApproveIntakeSchema.parse(raw);
  const draft = coerceDraft(input.blueprint);
  if (!isBlueprintComplete(draft)) {
    throw new AppError(`Blueprint is incomplete: ${missingBlueprintFields(draft).join(", ")}`, "blueprint_incomplete", 400);
  }
  const blueprint = sealBlueprint(draft);
  if (!blueprint) throw new AppError("Blueprint could not be sealed", "blueprint_incomplete", 400);

  const slug = await uniqueSlug(c, input.slug ?? slugify(input.name));
  const [product] = await c.db
    .insert(products)
    .values({
      slug,
      name: input.name,
      tagline: blueprint.solution.slice(0, 200),
      description: blueprint.coreProblem,
      status: "validating",
      monthlyBudgetUsd: input.monthlyBudgetUsd,
      profile: profileFromBlueprint(blueprint),
      blueprint,
    })
    .returning();
  if (!product) throw new AppError("Product was not created", "product_create_failed", 500);

  const run = await c.runs.create(product.id, {
    graph: input.graph,
    goal: swarmGoal(input.name, blueprint),
    instructions: "The Product Blueprint on this run is immutable. Do not expand its problem, solution, audience, business model, or technical constraints.",
  });

  return { productId: product.id, runId: run.id };
}
