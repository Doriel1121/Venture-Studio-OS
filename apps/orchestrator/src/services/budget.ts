import { and, eq, gte, sql, sum } from "drizzle-orm";
import type { BudgetCategory } from "@vsos/shared";
import { budgetLedger, llmUsage, products, workflowRuns, type Database } from "@vsos/db";
import { BudgetExceededError, NotFoundError } from "../errors.js";

export interface BudgetStatus {
  periodStart: string;
  monthlyBudgetUsd: number;
  allocatedUsd: number;
  spentUsd: number;
  remainingUsd: number;
  spentByCategory: Record<string, number>;
}

export const monthStart = (d = new Date()) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));

export class BudgetService {
  constructor(
    private readonly db: Database,
    private readonly defaultRunCapUsd: number,
  ) {}

  /** Ensures the current month has its allocation from the product's monthly budget (idempotent). */
  async ensureMonthlyAllocation(productId: string): Promise<void> {
    const [product] = await this.db
      .select({ budget: products.monthlyBudgetUsd })
      .from(products)
      .where(eq(products.id, productId));
    if (!product) throw new NotFoundError("Product", productId);
    const start = monthStart();
    await this.db.transaction(async (tx) => {
      // Serialize concurrent callers for this product so the allocation is written once.
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`budget:${productId}`}))`);
      const existing = await tx
        .select({ id: budgetLedger.id })
        .from(budgetLedger)
        .where(
          and(
            eq(budgetLedger.productId, productId),
            eq(budgetLedger.entryType, "allocation"),
            gte(budgetLedger.occurredAt, start),
            sql`${budgetLedger.ref}->>'kind' = 'monthly'`,
          ),
        )
        .limit(1);
      if (existing.length === 0 && product.budget > 0) {
        await tx.insert(budgetLedger).values({
          productId,
          entryType: "allocation",
          category: "other",
          amountUsd: product.budget,
          description: `Monthly allocation ${start.toISOString().slice(0, 7)}`,
          ref: { kind: "monthly" },
          occurredAt: start,
        });
      }
    });
  }

  async status(productId: string): Promise<BudgetStatus> {
    await this.ensureMonthlyAllocation(productId);
    const start = monthStart();
    const [product] = await this.db
      .select({ budget: products.monthlyBudgetUsd })
      .from(products)
      .where(eq(products.id, productId));
    const rows = await this.db
      .select({ entryType: budgetLedger.entryType, category: budgetLedger.category, total: sum(budgetLedger.amountUsd) })
      .from(budgetLedger)
      .where(and(eq(budgetLedger.productId, productId), gte(budgetLedger.occurredAt, start)))
      .groupBy(budgetLedger.entryType, budgetLedger.category);

    let allocated = 0;
    let spent = 0;
    const byCategory: Record<string, number> = {};
    for (const r of rows) {
      const amount = Number(r.total ?? 0);
      if (r.entryType === "allocation" || (r.entryType === "adjustment" && amount > 0)) allocated += amount;
      else {
        spent += -amount;
        byCategory[r.category] = (byCategory[r.category] ?? 0) - amount;
      }
    }
    return {
      periodStart: start.toISOString(),
      monthlyBudgetUsd: product?.budget ?? 0,
      allocatedUsd: round(allocated),
      spentUsd: round(spent),
      remainingUsd: round(allocated - spent),
      spentByCategory: Object.fromEntries(Object.entries(byCategory).map(([k, v]) => [k, round(v)])),
    };
  }

  async runSpendUsd(runId: string): Promise<number> {
    const [row] = await this.db.select({ total: sum(llmUsage.costUsd) }).from(llmUsage).where(eq(llmUsage.runId, runId));
    return Number(row?.total ?? 0);
  }

  /** Throws BudgetExceededError if spending `estimateUsd` would exceed the product month or the run cap. */
  async assertCanSpend(productId: string | null, runId: string | null, estimateUsd: number): Promise<void> {
    if (productId) {
      const s = await this.status(productId);
      if (s.remainingUsd - estimateUsd < 0) {
        throw new BudgetExceededError(
          `Monthly budget exhausted: $${s.remainingUsd.toFixed(2)} left, next call estimated at $${estimateUsd.toFixed(2)}`,
          "product_month",
          s.remainingUsd,
        );
      }
    }
    if (runId) {
      const [run] = await this.db.select({ input: workflowRuns.input }).from(workflowRuns).where(eq(workflowRuns.id, runId));
      const cap = Number((run?.input as { costLimitUsd?: number } | undefined)?.costLimitUsd ?? this.defaultRunCapUsd);
      const spent = await this.runSpendUsd(runId);
      if (spent + estimateUsd > cap) {
        throw new BudgetExceededError(
          `Run cost cap reached: $${spent.toFixed(2)} of $${cap.toFixed(2)} spent`,
          "run",
          Math.max(0, cap - spent),
        );
      }
    }
  }

  async recordSpend(input: {
    productId: string;
    category: BudgetCategory;
    amountUsd: number;
    description: string;
    ref?: Record<string, unknown>;
    approvalId?: string | null;
  }): Promise<void> {
    if (input.amountUsd <= 0) return;
    await this.db.insert(budgetLedger).values({
      productId: input.productId,
      entryType: "spend",
      category: input.category,
      amountUsd: -input.amountUsd,
      description: input.description,
      ref: input.ref ?? {},
      approvalId: input.approvalId ?? null,
    });
  }

  async allocate(productId: string, amountUsd: number, description: string, approvalId?: string): Promise<void> {
    await this.db.insert(budgetLedger).values({
      productId,
      entryType: "adjustment",
      category: "other",
      amountUsd,
      description,
      approvalId: approvalId ?? null,
    });
  }
}

const round = (n: number) => Math.round(n * 1_000_000) / 1_000_000;
