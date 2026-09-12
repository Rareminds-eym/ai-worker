import { describe, expect, it } from "vitest";
import { resolveAction } from "../src/coordinator/actionRegistry.js";
import { assertAcyclic, canDelegate } from "../src/coordinator/transitions.js";
import { getFeaturePolicy } from "../src/agents/career-talent-strategist/manifest.js";
import { WorkerError } from "../src/gateway/errors.js";

describe("action registry", () => {
  it("routes career chat and denies everything else", () => {
    const route = resolveAction("skillpassport", "careerTalentStrategist", "chat");
    expect(route.agentId).toBe("career-talent-strategist");
    expect(route.stream).toBe(true);
    expect(() => resolveAction("lte", "careerTalentStrategist", "chat")).toThrowError(WorkerError);
    expect(() => resolveAction("skillpassport", "careerTalentStrategist", "free-form")).toThrowError(WorkerError);
  });

  it("scopes educator features by product", () => {
    // LTE reaches exactly its evaluation feature.
    expect(resolveAction("lte", "seniorEducator", "grade-submission")).toMatchObject({
      agentId: "senior-educator",
      feature: "grade-submission",
    });
    expect(() => resolveAction("lte", "seniorEducator", "analyze")).toThrowError(WorkerError);
    expect(() => resolveAction("lte", "seniorEducator", "chat")).toThrowError(WorkerError);
    // SkillPassport reaches every educator feature except LTE-only grading.
    expect(resolveAction("skillpassport", "seniorEducator", "analyze").agentId).toBe("senior-educator");
    expect(() => resolveAction("skillpassport", "seniorEducator", "grade-submission")).toThrowError(WorkerError);
    expect(() => resolveAction("nope", "seniorEducator", "analyze")).toThrowError(WorkerError);
  });
});

describe("manifest policy", () => {
  it("enables chat, keywords and role-overview and keeps the rest dormant", () => {
    expect(getFeaturePolicy("chat").enabled).toBe(true);
    expect(getFeaturePolicy("keywords").enabled).toBe(true);
    expect(getFeaturePolicy("role-overview").enabled).toBe(true);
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
