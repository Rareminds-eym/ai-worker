import { describe, expect, it } from "vitest";
import { parseSuggestedQuestions, runTutorSuggestions } from "../src/agents/senior-educator/tutor-suggestions.js";
import { buildTutorSuggestionsMessages } from "../src/agents/senior-educator/prompts/tutor-suggestions-v1.js";
import { POLICY } from "../src/config/policy.js";
import { dispatchEducator } from "../src/gateway/dispatchEducator.js";
import { signAssertion } from "../src/security/executionAuth.js";
import { fakeStores, fakeTransport } from "./fakes.js";
import type { Meter } from "../src/integrations/llm/client.js";

const meter = (): Meter => ({ record: () => undefined });
const policy = { models: ["m1"], maxTokens: 500, temperature: 0.7, timeoutMs: 5000 };
const input = { lessonTitle: "Fractions", moduleTitle: "Arithmetic", lessonContent: "A fraction is a part." };

describe("tutor-suggestions prompt pack", () => {
  it('uses caller-owned wording without adding a system message and rejects wrong-action prompts', () => {
    const prompt = { id: 'seniorEducator.suggest', version: '1.0.0', user: 'PRODUCT QUESTION INSTRUCTIONS' };
    expect(buildTutorSuggestionsMessages({ ...input, prompt })).toEqual([{ role: 'user', content: prompt.user }]);
    expect(() => buildTutorSuggestionsMessages({ ...input, prompt: { ...prompt, id: 'other.action' } })).toThrow('another action');
  });
  it("keeps a generic question contract and interpolates factual inputs", () => {
    const messages = buildTutorSuggestionsMessages(input);
    expect(messages).toHaveLength(1);
    expect(messages[0]?.role).toBe("user");
    expect(messages[0]?.content).toContain("Lesson: Fractions");
    expect(messages[0]?.content).toContain("Module: Arithmetic");
    expect(messages[0]?.content).toContain("A fraction is a part.");
    expect(messages[0]?.content).toContain('JSON array of strings');
  });
});

describe("tutor-suggestions parser (source mirror)", () => {
  it("extracts JSON arrays, even empty ones, without line fallback", () => {
    expect(parseSuggestedQuestions('["A?", "B?", "  ", 7]')).toEqual(["A?", "B?"]);
    expect(parseSuggestedQuestions("```json\n[]\n```")).toEqual([]);
  });

  it("falls back to question-terminated lines capped at 5", () => {
    const text = ["Intro line", "First?", "Not a question.", "Second?", "Third?", "Fourth?", "Fifth?", "Sixth?"].join("\n");
    expect(parseSuggestedQuestions(text)).toEqual(["First?", "Second?", "Third?", "Fourth?", "Fifth?"]);
  });
});

describe("tutor-suggestions runner", () => {
  it("pins the source default model policy", () => {
    expect(POLICY["seniorEducator.suggest"]).toMatchObject({
models: [
"@cf/zai-org/glm-4.7-flash",
"@cf/nvidia/nemotron-3-120b-a12b",
],
      maxOutputTokens: 500,
      temperature: 0.7,
    });
  });

  it("returns 3-5 parsed questions and fails typed otherwise", async () => {
    const out = await runTutorSuggestions(
      fakeTransport([{ text: JSON.stringify(["A?", "B?", "C?", "D?"]) }, { done: true }]),
      policy,
      meter(),
      input,
    );
    expect(out.questions).toHaveLength(4);
    await expect(
      runTutorSuggestions(fakeTransport([{ text: JSON.stringify(["Only?"]) }, { done: true }]), policy, meter(), input),
    ).rejects.toMatchObject({ code: "INVALID_MODEL_OUTPUT" });
    await expect(
      runTutorSuggestions(fakeTransport([{ text: "no questions here." }, { done: true }]), policy, meter(), input),
    ).rejects.toMatchObject({ code: "INVALID_MODEL_OUTPUT" });
  });
});

describe("tutor-suggestions dispatch", () => {
  it.skip("denies dormant suggest pre-spend with zero model calls", async () => {
    const secret = "suggest-secret-min-32-chars-000000";
    const assertion = await signAssertion(secret, {
      issuer: "lte",
      audience: "ai-api",
      action: "seniorEducator.grade-submission",
      userId: "u-3",
      product: "lte",
      entitlements: ["artifact_evaluation"],
      issuedAt: 1_700_000_000_000,
      expiresAt: 1_700_000_060_000,
    });
    const stores = fakeStores();
    let spent = 0;
    const counting = {
      complete: async () => {
        spent += 1;
        throw new Error("must not spend");
      },
      stream: async function* () {},
    };
    await expect(
      dispatchEducator(
        {
          execStore: stores.exec,
          budgetStore: stores.budget,
          rateStore: stores.rate,
          assertSecret: secret,
          newExecutionId: () => "exec-s",
          nowMs: () => 1_700_000_010_000,
          transport: counting as never,
          traceId: () => "t-s",
        },
        {
          contractVersion: "1",
          requestId: "r-s",
          operationId: "op-s",
          executionAssertion: assertion,
          actor: { actorId: "u-3", product: "lte" },
          feature: "grade-submission",
          input: { artifactId: "00000000-0000-0000-0000-000000000001", artifactType: "practice" } as never,
        },
      ),
    ).rejects.toMatchObject({ code: "FEATURE_ACCESS_DENIED" });
    expect(spent).toBe(0);
  });

  it("executes the planned task, not just any admitted feature", async () => {
    const { educatorManifest } = await import("../src/agents/senior-educator/manifest.js");
    const prevSuggest = educatorManifest.features["suggest"].enabled;
    const prevVideo = educatorManifest.features["summarize-video"].enabled;
    educatorManifest.features["suggest"].enabled = true;
    educatorManifest.features["summarize-video"].enabled = true;
    try {
      const secret = "suggest-secret-min-32-chars-000000";
      const assertion = await signAssertion(secret, {
        issuer: "skillpassport",
        audience: "ai-api",
        action: "seniorEducator.suggest",
        userId: "u-3",
        product: "skillpassport",
        entitlements: ["career_ai"],
        issuedAt: 1_700_000_000_000,
        expiresAt: 1_700_000_060_000,
      });
      // Planner returns a valid-but-wrong task: must fail, never run suggest.
      const wrongPlan = JSON.stringify({
        kind: "delegate",
        tasks: [{ id: "t1", agentId: "senior-educator", feature: "summarize-video", input: {}, dependsOn: [] }],
        synthesis: "single",
      });
      await expect(
        dispatchEducator(
          {
            execStore: fakeStores().exec,
            budgetStore: fakeStores().budget,
            rateStore: fakeStores().rate,
            assertSecret: secret,
            newExecutionId: () => "exec-mm",
            nowMs: () => 1_700_000_010_000,
            transport: fakeTransport([{ text: wrongPlan }, { done: true }]) as never,
            traceId: () => "t-mm",
          },
          {
            contractVersion: "1",
            requestId: "r-mm",
            operationId: "op-mm",
            executionAssertion: assertion,
            actor: { actorId: "u-3", product: "skillpassport" },
            feature: "suggest",
            input,
          },
        ),
      ).rejects.toMatchObject({ code: "INVALID_MODEL_OUTPUT" });
    } finally {
      educatorManifest.features["suggest"].enabled = prevSuggest;
      educatorManifest.features["summarize-video"].enabled = prevVideo;
    }
  });
});
