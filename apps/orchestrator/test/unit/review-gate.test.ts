import { describe, expect, it } from "vitest";
import { reviewAcceptanceBlock } from "../../src/services/run-service.js";

describe("review acceptance bar", () => {
  it("refuses a failed review escalation and names the score", () => {
    const message = reviewAcceptanceBlock({
      type: "escalation",
      payload: { review: { passed: false, weightedScore: 6.8 } },
    });
    expect(message).toMatch(/6\.8/);
    expect(message).toMatch(/did not pass review/);
  });

  it("allows send-back, a passing review, and escalations that are not a review", () => {
    expect(reviewAcceptanceBlock({ type: "escalation", payload: { review: { passed: true, weightedScore: 8 } } })).toBeNull();
    expect(reviewAcceptanceBlock({ type: "escalation", payload: { heal: true } })).toBeNull();
    expect(reviewAcceptanceBlock({ type: "prd", payload: { review: { passed: false, weightedScore: 6.8 } } })).toBeNull();
    expect(reviewAcceptanceBlock({ type: "action", payload: {} })).toBeNull();
  });
});
