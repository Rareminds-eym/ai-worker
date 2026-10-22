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
    // LTE reaches no seniorEducator features (evaluation removed with the assessment strip).
    expect(() => resolveAction("lte", "seniorEducator", "grade-submission")).toThrowError(WorkerError);
    expect(() => resolveAction("lte", "seniorEducator", "analyze")).toThrowError(WorkerError);
    expect(() => resolveAction("lte", "seniorEducator", "suggest")).toThrowError(WorkerError);
    // SkillPassport reaches exactly the kept educator features.
    for (const feature of ["suggest", "tutor-chat", "summarize-video", "generate-material"]) {
      expect(resolveAction("skillpassport", "seniorEducator", feature).agentId).toBe("senior-educator");
    }
    // Removed assessment features are unknown everywhere.
    for (const feature of ["analyze", "grade-submission", "growth-plan", "program-paths", "generate-course", "generate-aptitude", "generate-knowledge", "generate-aptitude-stream"]) {
      expect(() => resolveAction("skillpassport", "seniorEducator", feature)).toThrowError(WorkerError);
    }
    expect(() => resolveAction("nope", "seniorEducator", "suggest")).toThrowError(WorkerError);
  });
});

describe("manifest policy", () => {
  it("enables chat and keywords and keeps the rest dormant", () => {
    expect(getFeaturePolicy("chat").enabled).toBe(true);
    expect(getFeaturePolicy("keywords").enabled).toBe(true);
    expect(() => getFeaturePolicy("role-overview")).toThrowError(WorkerError);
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
