import { describe, expect, it } from "vitest";
import { WorkerError } from "../src/gateway/errors.js";
import { getFeaturePolicy } from "../src/agents/growth-support-advisor/manifest.js";
import { runGrowthFeature } from "../src/agents/growth-support-advisor/index.js";
import { GUARDS } from "../src/agents/growth-support-advisor/prompts/skillpassport/v1.js";
import {
  buildMentorPrompt,
  buildMotivatePrompt,
  buildAdvocatePrompt,
  buildSolvePrompt,
  buildLifeSkillsPrompt,
} from "../src/agents/growth-support-advisor/prompts/skillpassport/v1.js";

describe("growth-support-advisor manifest", () => {
  it("denies all five features while dormant and rejects unknown ones", () => {
    for (const feature of ["mentor", "motivate", "barriers", "solve", "life-skills"]) {
      try {
        getFeaturePolicy(feature);
        expect.unreachable(feature);
      } catch (err) {
        expect((err as WorkerError).code).toBe("FEATURE_ACCESS_DENIED");
      }
    }
    expect(() => getFeaturePolicy("therapy")).toThrowError(WorkerError);
  });
});

describe("growth dispatcher", () => {
  const stub = { complete: async () => ({ text: "{}", usage: null }), stream: async function* () {} };
  const meter = { record() {} };
  const policy = { models: ["m"], maxTokens: 100, temperature: 0, timeoutMs: 1000 };

  it("rejects unknown features before touching the model", async () => {
    let calls = 0;
    const counting = {
      ...stub,
      complete: async () => {
        calls += 1;
        return { text: "{}", usage: null };
      },
    };
    try {
      runGrowthFeature("therapy", counting as never, policy, meter as never, { topic: "x" });
      expect.unreachable();
    } catch (err) {
      expect((err as WorkerError).code).toBe("INVALID_INPUT");
    }
    expect(calls).toBe(0);  });
});

describe("growth prompt guards", () => {
  it("every feature prompt carries the non-diagnostic, non-coercive guards", () => {
    const prompts = [
      buildMentorPrompt("t"),
      buildMotivatePrompt("t"),
      buildAdvocatePrompt("t"),
      buildSolvePrompt("t"),
      buildLifeSkillsPrompt("t"),
    ];
    for (const prompt of prompts) {
      expect(prompt).toContain(GUARDS);
      expect(prompt).toContain("Never diagnose");
    }
  });
});
