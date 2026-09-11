import { describe, expect, it } from "vitest";
import { resolveAction } from "../src/coordinator/actionRegistry.js";
import { createBudget, remaining, settle, tryReserve } from "../src/coordinator/executionBudget.js";
import { assertAcyclic, canDelegate } from "../src/coordinator/transitions.js";
import { getFeaturePolicy } from "../src/agents/career-talent-strategist/manifest.js";
import { WorkerError } from "../src/gateway/errors.js";

describe("budgets", () => {
  it("reserves within cap, denies over cap, settles actuals", () => {
    const b = createBudget(100);
    expect(tryReserve(b, 60)).toBe(true);
    expect(tryReserve(b, 50)).toBe(false);
    expect(remaining(b)).toBe(40);
    settle(b, 30);
    expect(b.spentTokens).toBe(30);
    expect(remaining(b)).toBe(70);
  });
});

describe("action registry", () => {
  it("routes career chat and denies everything else", () => {
    const route = resolveAction("skillpassport", "careerTalentStrategist", "chat");
    expect(route.agentId).toBe("career-talent-strategist");
    expect(route.stream).toBe(true);
    expect(() => resolveAction("lte", "careerTalentStrategist", "chat")).toThrowError(WorkerError);
    expect(() => resolveAction("skillpassport", "careerTalentStrategist", "free-form")).toThrowError(WorkerError);
  });
});

describe("manifest policy", () => {
  it("enables chat and keeps the rest dormant", () => {
    expect(getFeaturePolicy("chat").enabled).toBe(true);
    for (const f of ["role-overview", "keywords"]) {
      try {
        getFeaturePolicy(f);
        expect.unreachable(`feature ${f} should be dormant`);
      } catch (err) {
        expect((err as WorkerError).code).toBe("FEATURE_ACCESS_DENIED");
      }
    }
    expect(() => getFeaturePolicy("nope")).toThrowError(WorkerError);
  });
});

describe("transitions", () => {
  it("is acyclic and denies all delegation in v1", () => {
    expect(() => assertAcyclic()).not.toThrow();
    expect(canDelegate({ fromAgent: "career-talent-strategist", toAgent: "career-talent-strategist" })).toBe(false);
    expect(canDelegate({ fromAgent: "unknown", toAgent: "career-talent-strategist" })).toBe(false);
  });
});
