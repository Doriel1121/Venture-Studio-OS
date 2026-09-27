import { z } from "zod";
import type { AnyToolDefinition, Credentials, IntegrationDefinition } from "../../actions/types.js";
import { daysFromNow, defineTool, md, minor, mockId, mockInt, probe } from "./util.js";

/**
 * Stripe — products, prices, coupons and revenue metrics (live adapter: phase 8).
 *
 * Safety model:
 *  - Test mode by default (`settings.mode = "test"`). A live key is refused unless the CEO switched the
 *    connection to `mode: "live"` (see `stripeModeViolation`, used by the health check and the live adapter).
 *  - Every input names its `environment`; the live adapter refuses a mismatch with the key and settings,
 *    and live-environment writes are escalated to irreversible.
 *  - Pricing is a CFO decision. There is no CFO agent yet, so the CPO is the only role allowed to *propose*
 *    billing writes, and every billing write is capped at `always_ask` (the CEO approves each one).
 */

export const stripeIntegration: IntegrationDefinition = {
  id: "stripe",
  name: "Stripe",
  description: "Products, prices and coupons (always CEO-approved) plus read-only revenue metrics. Test mode by default.",
  livePhase: 8,
  docsUrl: "https://docs.stripe.com/api",
  credentials: [
    {
      key: "secretKey",
      label: "Restricted API key",
      secret: true,
      required: true,
      env: "STRIPE_SECRET_KEY",
      pattern: /^(sk|rk)_(test|live)_[A-Za-z0-9]+$/,
      help:
        "Stripe Dashboard → turn ON 'Test mode' → Developers → API keys (https://dashboard.stripe.com/test/apikeys) → 'Create restricted key' (starts with rk_test_). " +
        "Permissions — Write: Products, Prices, Coupons. Read: Balance, Charges, Subscriptions, Invoices, Customers. Everything else: None. " +
        "Do NOT use the standard secret key (sk_…). Create a separate rk_live_ key only when you deliberately switch this connection to live mode.",
    },
  ],
  defaultSettings: {
    /** "test" | "live". Live keys are refused while this is "test". */
    mode: "test",
  },
  healthCheck: async (creds, settings) => {
    const violation = stripeModeViolation(creds, settings);
    if (violation) return { ok: false, detail: violation };
    return probe("https://api.stripe.com/v1/balance", { Authorization: `Bearer ${creds.secretKey ?? ""}` }, (b) => {
      const currencies = Array.isArray(b?.available) ? b.available.map((x: { currency?: string }) => x.currency).join(", ") : "";
      return `Authenticated (${b?.livemode ? "LIVE" : "test"} mode${currencies ? `; balance in ${currencies}` : ""})`;
    });
  },
};

/** Refuses live keys unless settings.mode === "live" (and test keys when the connection claims live). For the health check and the live adapter. */
export function stripeModeViolation(creds: Credentials, settings: Record<string, unknown>, environment?: "test" | "live"): string | null {
  const key = creds.secretKey ?? "";
  const keyMode = /^(sk|rk)_live_/.test(key) ? "live" : /^(sk|rk)_test_/.test(key) ? "test" : null;
  const mode = settings.mode === "live" ? "live" : "test";
  if (!keyMode) return "Stripe key format not recognised (expected rk_test_… or rk_live_…)";
  if (keyMode === "live" && mode !== "live") return 'Live Stripe key refused: this connection is in test mode. Switch settings.mode to "live" deliberately first.';
  if (keyMode === "test" && mode === "live") return 'settings.mode is "live" but the key is a test key';
  if (environment && environment !== mode) return `Action targets the ${environment} environment but the connection is in ${mode} mode`;
  return null;
}

const environment = z.enum(["test", "live"]);
const currency = z.string().regex(/^[a-z]{3}$/, "ISO currency code, lowercase (e.g. usd)");
const liveEscalation = (env: "test" | "live", what: string) =>
  env === "live" ? { escalateTo: "irreversible" as const, factors: [`LIVE Stripe: ${what}`] } : { factors: ["Stripe test mode: no real money moves"] };

// ─── stripe.create_product_price ────────────────────────────────────────────

const MAX_UNIT_AMOUNT = 1_000_00; // 1,000.00 in minor units — anything above needs a human outside the OS
const MIN_UNIT_AMOUNT = 50; // Stripe's minimum charge is ~0.50 in most currencies

const productPriceInput = z.object({
  environment,
  product: z.object({ name: z.string().min(2).max(120), description: z.string().max(500).optional() }),
  price: z.object({
    currency,
    /** Minor units (cents). */
    unitAmount: z.number().int().positive(),
    recurring: z.object({ interval: z.enum(["month", "year"]) }).nullable(),
  }),
  lookupKey: z.string().regex(/^[a-z0-9_]{3,60}$/).optional(),
  reason: z.string().min(10).max(500),
});
const productPriceOutput = z.object({ productId: z.string(), priceId: z.string(), livemode: z.boolean(), simulated: z.boolean() });

const priceLabel = (p: z.infer<typeof productPriceInput>["price"]) => `${minor(p.unitAmount, p.currency)}${p.recurring ? ` / ${p.recurring.interval}` : " one-time"}`;

const createProductPrice = defineTool({
  id: "stripe.create_product_price",
  integration: "stripe",
  title: "Create a product and price",
  description: "Creates a Stripe product with one price. Prices cannot be edited or deleted once created (only archived).",
  category: "billing",
  risk: "reversible", // test mode; escalated to irreversible in live
  maxAutonomy: "always_ask",
  allowedRoles: ["cpo"], // CFO-equivalent until a CFO agent exists
  input: productPriceInput,
  output: productPriceOutput,
  // Refuses a live key while the connection is in test mode (and any environment mismatch) before approval.
  preflight: (i, ctx) => {
    const v = stripeModeViolation(ctx.creds, ctx.settings, i.environment);
    return v ? [v] : [];
  },
  guards: (i) => {
    const v: string[] = [];
    if (i.price.unitAmount < MIN_UNIT_AMOUNT) v.push(`Price ${minor(i.price.unitAmount, i.price.currency)} is below Stripe's minimum charge`);
    if (i.price.unitAmount > MAX_UNIT_AMOUNT) v.push(`Price ${minor(i.price.unitAmount, i.price.currency)} exceeds the ${minor(MAX_UNIT_AMOUNT, i.price.currency)} cap for agent-proposed prices`);
    return v;
  },
  assessRisk: (i) => liveEscalation(i.environment, "real customers can buy at this price; prices cannot be deleted"),
  summarize: (i) => `${i.environment === "live" ? "LIVE " : ""}${i.product.name} at ${priceLabel(i.price)}`,
  preview: (i) =>
    [
      `**Create a Stripe product and price** in **${i.environment.toUpperCase()}** mode${i.environment === "live" ? " — real customers will be able to pay this price" : " (test data, no real money)"}.`,
      ``,
      `| | |`,
      `|---|---|`,
      `| Product | ${md(i.product.name)} |`,
      i.product.description ? `| Description | ${md(i.product.description)} |` : null,
      `| Price | **${priceLabel(i.price)}** (${i.price.unitAmount} minor units) |`,
      i.lookupKey ? `| Lookup key | \`${i.lookupKey}\` |` : null,
      ``,
      `Reason: ${md(i.reason)}`,
      ``,
      `Prices are immutable: to change it later, create a new price and archive this one.`,
    ]
      .filter((l) => l !== null)
      .join("\n"),
  mock: (i) => ({ productId: mockId("prod_", i), priceId: mockId("price_", i, 24), livemode: i.environment === "live", simulated: true }),
  recordChange: (i, o) => ({
    kind: "billing",
    title: `New price: ${i.product.name} at ${priceLabel(i.price)}`,
    summary: `Created product ${o.productId} with price ${o.priceId} (${priceLabel(i.price)}, ${i.environment}). Reason: ${i.reason}`,
    refs: { productId: o.productId, priceId: o.priceId, environment: i.environment, lookupKey: i.lookupKey ?? null },
  }),
  rollback: (_i, o) => `Archive the price and product (POST /v1/prices/${o.priceId} active=false; POST /v1/products/${o.productId} active=false). Existing subscribers stay on it until migrated.`,
  rateLimitPerHour: 10,
});

// ─── stripe.create_coupon ───────────────────────────────────────────────────

const couponInput = z.object({
  environment,
  name: z.string().min(3).max(40),
  percentOff: z.number().positive().max(100),
  duration: z.enum(["once", "repeating", "forever"]),
  durationInMonths: z.number().int().positive().max(24).optional(),
  maxRedemptions: z.number().int().positive(),
  /** ISO-8601 expiry. Required: open-ended coupons are not allowed. */
  redeemBy: z.iso.datetime(),
  reason: z.string().min(10).max(500),
});
const couponOutput = z.object({ couponId: z.string(), livemode: z.boolean(), simulated: z.boolean() });

const couponLimits = { maxPercentOff: 50, maxRedemptions: 100, maxDays: 90, maxRepeatingMonths: 12 };

const createCoupon = defineTool({
  id: "stripe.create_coupon",
  integration: "stripe",
  title: "Create a discount coupon",
  description: "Creates a capped, expiring percentage coupon. Discounts already redeemed cannot be taken back.",
  category: "billing",
  risk: "irreversible",
  maxAutonomy: "always_ask",
  allowedRoles: ["cpo"], // CFO-equivalent until a CFO agent exists
  input: couponInput,
  output: couponOutput,
  // Refuses a live key while the connection is in test mode (and any environment mismatch) before approval.
  preflight: (i, ctx) => {
    const v = stripeModeViolation(ctx.creds, ctx.settings, i.environment);
    return v ? [v] : [];
  },
  guards: (i) => {
    const v: string[] = [];
    if (i.percentOff > couponLimits.maxPercentOff) v.push(`percentOff ${i.percentOff}% exceeds the ${couponLimits.maxPercentOff}% cap`);
    if (i.maxRedemptions > couponLimits.maxRedemptions) v.push(`maxRedemptions ${i.maxRedemptions} exceeds the cap of ${couponLimits.maxRedemptions}`);
    const days = daysFromNow(i.redeemBy);
    if (!(days > 0)) v.push("redeemBy must be in the future");
    else if (days > couponLimits.maxDays) v.push(`redeemBy is ${Math.ceil(days)} days away; coupons must expire within ${couponLimits.maxDays} days`);
    if (i.duration === "forever") v.push('duration "forever" is not allowed (permanent discount); use "once" or "repeating"');
    if (i.duration === "repeating" && !i.durationInMonths) v.push('duration "repeating" requires durationInMonths');
    if (i.durationInMonths && i.durationInMonths > couponLimits.maxRepeatingMonths) v.push(`durationInMonths ${i.durationInMonths} exceeds ${couponLimits.maxRepeatingMonths}`);
    if (i.duration !== "repeating" && i.durationInMonths) v.push('durationInMonths is only valid with duration "repeating"');
    return v;
  },
  assessRisk: (i) => liveEscalation(i.environment, `up to ${i.maxRedemptions} customers get ${i.percentOff}% off`),
  summarize: (i) => `${i.environment === "live" ? "LIVE " : ""}coupon ${i.name}: ${i.percentOff}% off, max ${i.maxRedemptions}`,
  preview: (i) =>
    [
      `**Create a Stripe coupon** in **${i.environment.toUpperCase()}** mode.`,
      ``,
      `| | |`,
      `|---|---|`,
      `| Name | ${md(i.name)} |`,
      `| Discount | **${i.percentOff}% off** |`,
      `| Applies | ${i.duration === "repeating" ? `for ${i.durationInMonths} month(s)` : i.duration} |`,
      `| Max redemptions | **${i.maxRedemptions}** |`,
      `| Expires | ${i.redeemBy} (${Math.max(0, Math.ceil(daysFromNow(i.redeemBy)))} days) |`,
      ``,
      `Reason: ${md(i.reason)}`,
      ``,
      `Deleting the coupon stops new redemptions; discounts already applied stay.`,
    ].join("\n"),
  mock: (i) => ({ couponId: mockId("", i, 8).toUpperCase(), livemode: i.environment === "live", simulated: true }),
  recordChange: (i, o) => ({
    kind: "billing",
    title: `Coupon ${i.name} (${i.percentOff}% off)`,
    summary: `Coupon ${o.couponId}: ${i.percentOff}% off, ${i.duration}, max ${i.maxRedemptions} redemptions, expires ${i.redeemBy} (${i.environment}). Reason: ${i.reason}`,
    refs: { couponId: o.couponId, environment: i.environment },
  }),
  rollback: (_i, o) => `Delete the coupon (DELETE /v1/coupons/${o.couponId}) to stop new redemptions. Discounts already applied remain.`,
  rateLimitPerHour: 5,
});

// ─── stripe.get_revenue_metrics ─────────────────────────────────────────────

const revenueInput = z.object({ environment, periodDays: z.number().int().min(1).max(365).default(30), currency: currency.default("usd") });
const revenueOutput = z.object({
  currency: z.string(),
  periodDays: z.number(),
  mrrMinor: z.number().int(),
  grossRevenueMinor: z.number().int(),
  refundsMinor: z.number().int(),
  activeSubscriptions: z.number().int(),
  newSubscriptions: z.number().int(),
  churnedSubscriptions: z.number().int(),
  livemode: z.boolean(),
  simulated: z.boolean(),
});

const getRevenueMetrics = defineTool({
  id: "stripe.get_revenue_metrics",
  integration: "stripe",
  title: "Read revenue metrics",
  description: "Aggregated MRR, revenue, refunds and subscription counts for a period. Read-only, no customer PII.",
  category: "analytics",
  risk: "read",
  maxAutonomy: "auto",
  allowedRoles: ["researcher", "cpo", "cmo", "critic"],
  input: revenueInput,
  output: revenueOutput,
  summarize: (i) => `Revenue metrics, last ${i.periodDays} days (${i.environment})`,
  preview: (i) => `**Read-only.** Aggregate Stripe revenue for the last ${i.periodDays} days in ${i.currency.toUpperCase()} (${i.environment} mode). Only totals are returned — no customer data.`,
  mock: (i) => {
    const active = mockInt(i, "active", 40, 400);
    const arpu = mockInt(i, "arpu", 900, 4900);
    return {
      currency: i.currency,
      periodDays: i.periodDays,
      mrrMinor: active * arpu,
      grossRevenueMinor: Math.round(active * arpu * (i.periodDays / 30)),
      refundsMinor: Math.round(active * arpu * 0.02),
      activeSubscriptions: active,
      newSubscriptions: Math.round(active * 0.12),
      churnedSubscriptions: Math.round(active * 0.04),
      livemode: i.environment === "live",
      simulated: true,
    };
  },
  rateLimitPerHour: 30,
});

export const stripeTools: AnyToolDefinition[] = [createProductPrice, createCoupon, getRevenueMetrics];
