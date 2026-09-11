import { describe, expect, it } from "vitest";
import { parseSuggestedQuestions, runTutorSuggestions } from "../src/agents/senior-educator/tutor-suggestions.js";
import { buildTutorSuggestionsMessages } from "../src/agents/senior-educator/prompts/skillpassport/tutor-suggestions-v1.js";
import { POLICY } from "../src/config/policy.js";
import { dispatchEducator } from "../src/gateway/dispatchEducator.js";
import { signAssertion } from "../src/security/executionAuth.js";
import { fakeStores, fakeTransport } from "./fakes.js";
import type { Meter } from "../src/integrations/llm/client.js";

const meter = (): Meter => ({ record: () => undefined });
const policy = { models: ["m1"], maxTokens: 500, temperature: 0.7, timeoutMs: 5000 };
const input = { lessonTitle: "Fractions", moduleTitle: "Arithmetic", lessonContent: "A fraction is a part." };

describe("tutor-suggestions prompt pack", () => {
  it("mirrors the source template and interpolates inputs", () => {
    const messages = buildTutorSuggestionsMessages(input);
    expect(messages).toHaveLength(1);
    expect(messages[0]?.role).toBe("user");
    expect(messages[0]?.content).toContain("## Lesson: Fractions");
    expect(messages[0]?.content).toContain("## Module: Arithmetic");
    expect(messages[0]?.content).toContain("A fraction is a part.");
    expect(messages[0]?.content).toContain('["Question 1?", "Question 2?", "Question 3?"]');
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
        "openai/gpt-3.5-turbo",
        "openai/gpt-4o-mini",
        "google/gemini-2.0-flash-001",
        "meta-llama/llama-3.2-3b-instruct:free",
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
  it("denies dormant suggest pre-spend with zero model calls", async () => {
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
          actor: { actorId: "u-3", product: "skillpassport" },
          feature: "suggest",
          input,
        },
      ),
    ).rejects.toMatchObject({ code: "FEATURE_ACCESS_DENIED" });
    expect(spent).toBe(0);
  });
});
