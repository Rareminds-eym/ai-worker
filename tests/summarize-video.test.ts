import { describe, expect, it } from "vitest";
import { runSummarizeVideo } from "../src/agents/senior-educator/summarize-video.js";
import { POLICY } from "../src/config/policy.js";
import { WorkerError } from '../src/gateway/errors.js';
import { dispatchEducator } from "../src/gateway/dispatchEducator.js";
import { signAssertion } from "../src/security/executionAuth.js";
import { fakeStores } from "./fakes.js";
import type { Meter, ModelTransport } from "../src/integrations/llm/client.js";

const meter = (): Meter => ({ record: () => undefined });
const policy = { models: ["m1"], maxTokens: 4000, temperature: 0.3, timeoutMs: 5000 };
const segments = [
  { start: 0, text: "Welcome to photosynthesis." },
  { start: 125.5, text: "Chlorophyll captures light." },
  { start: 300, text: "Glucose is produced." },
];
const input = {
  transcript: "Photosynthesis converts light to energy. ".repeat(20),
  segments,
  // Parsed protocol input carries schema defaults (both true, like the handler).
  enableQuiz: true,
  enableFlashcards: true,
};

const summaryPayload = JSON.stringify({
  summary: "Plants convert light.",
  keyPoints: ["Chlorophyll", "Glucose"],
  chapters: [{ timestamp: 0, title: "Intro", summary: "Start" }],
  topics: ["Biology"],
});
const quotesPayload = JSON.stringify({
  quotes: [{ text: "Light is life", timestamp: 125, context: "Intro" }],
});
const quizPayload = JSON.stringify({
  questions: [{ question: "What?", options: ["a", "b", "c", "d"], correctAnswer: 0, explanation: "Yes" }],
});
const flashcardsPayload = JSON.stringify({
  flashcards: [{ front: "Q", back: "A", topic: "Biology" }],
});

/** Transport replaying one payload (or Error) per complete() call, in order. */
function sequencedTransport(steps: Array<string | Error>): ModelTransport & { calls: () => number } {
  let calls = 0;
  return {
    calls: () => calls,
    complete: async () => {
      const step = steps[Math.min(calls, steps.length - 1)];
      calls += 1;
      if (step instanceof Error) throw step;
      return { text: step ?? "", usage: { inputTokens: 10, outputTokens: 5 } };
    },
    stream: async function* () {},
  };
}

describe("summarize-video runner", () => {
  it('does not convert an exhausted root or denied scope into empty success', async () => {
    for (const code of ['BUDGET_EXCEEDED', 'FEATURE_ACCESS_DENIED', 'AI_CREDITS_PENDING'] as const) {
      const transport = sequencedTransport([new WorkerError(code, 'Decided failure')]);
      await expect(runSummarizeVideo(transport, policy, meter(), input)).rejects.toMatchObject({ code });
      expect(transport.calls()).toBe(1);
    }
  });

  it('propagates a decided failure after the summary succeeds', async () => {
    const transport = sequencedTransport([summaryPayload, new WorkerError('BUDGET_EXCEEDED', 'Root exhausted')]);
    await expect(runSummarizeVideo(transport, policy, meter(), input)).rejects.toMatchObject({ code: 'BUDGET_EXCEEDED' });
  });
  it('uses product prompt packs and inserts generated summary facts only into approved slots', async () => {
    const seen: string[] = [];
    let at = 0;
    const transport: ModelTransport = { complete: async (_model, messages) => { seen.push(messages.at(-1)!.content); return { text: [summaryPayload, quotesPayload, quizPayload, flashcardsPayload][at++], usage: { inputTokens: 1, outputTokens: 1 } }; }, stream: async function* () {} };
    const root = 'seniorEducator.summarize-video';
    await runSummarizeVideo(transport, policy, meter(), { ...input, prompts: {
      summary: { id: `${root}.summary`, version: '1', user: 'PRODUCT SUMMARY' }, quotes: { id: `${root}.quotes`, version: '1', user: 'PRODUCT QUOTES' },
      quiz: { id: `${root}.quiz`, version: '1', parts: [{ text: 'PRODUCT QUIZ ' }, { slot: 'summary' }] },
      flashcards: { id: `${root}.flashcards`, version: '1', parts: [{ text: 'PRODUCT CARDS ' }, { slot: 'topics' }] },
    } });
    expect(seen).toEqual(['PRODUCT SUMMARY', 'PRODUCT QUOTES', 'PRODUCT QUIZ Plants convert light.', 'PRODUCT CARDS Biology']);
  });
  it("pins the source model chain and temperature", () => {
    expect(POLICY["seniorEducator.summarize-video"]).toMatchObject({
      models: ["@cf/zai-org/glm-4.7-flash", "@cf/nvidia/nemotron-3-120b-a12b"],
      maxOutputTokens: 4000,
      temperature: 0.3,
    });
  });

  it("orchestrates summary-first then parallel pieces", async () => {
    const transport = sequencedTransport([summaryPayload, quotesPayload, quizPayload, flashcardsPayload]);
    const out = await runSummarizeVideo(transport, policy, meter(), input);
    expect(transport.calls()).toBe(4);
    expect(out.summary).toBe("Plants convert light.");
    expect(out.keyPoints).toEqual(["Chlorophyll", "Glucose"]);
    expect(out.chapters).toHaveLength(1);
    expect(out.topics).toEqual(["Biology"]);
    expect(out.quotes).toHaveLength(1);
    expect(out.quiz).toHaveLength(1);
    expect(out.flashcards).toHaveLength(1);
  });

  it("skips disabled quiz and flashcards without spending", async () => {
    const transport = sequencedTransport([summaryPayload, quotesPayload]);
    const out = await runSummarizeVideo(transport, policy, meter(), {
      ...input,
      enableQuiz: false,
      enableFlashcards: false,
    });
    expect(transport.calls()).toBe(2);
    expect(out.quiz).toEqual([]);
    expect(out.flashcards).toEqual([]);
    expect(out.summary).toBe("Plants convert light.");
  });

  it("degrades pieces to empty fallbacks instead of throwing", async () => {
    const transport = sequencedTransport([
      summaryPayload,
      new Error("quotes down"),
      "not json",
      flashcardsPayload,
    ]);
    const out = await runSummarizeVideo(transport, policy, meter(), input);
    expect(out.summary).toBe("Plants convert light.");
    expect(out.quotes).toEqual([]);
    expect(out.quiz).toEqual([]);
    expect(out.flashcards).toHaveLength(1);
  });

  it("returns the empty result when everything fails", async () => {
    const transport = sequencedTransport([new Error("all down")]);
    const out = await runSummarizeVideo(transport, policy, meter(), input);
    expect(out).toEqual({
      summary: "",
      keyPoints: [],
      chapters: [],
      topics: [],
      quotes: [],
      quiz: [],
      flashcards: [],
    });
  });
});

describe("summarize-video dispatch", () => {
  it.skip("denies dormant summarize-video pre-spend with zero model calls", async () => {
    const secret = "video-secret-min-32-chars-00000000";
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
          newExecutionId: () => "exec-v",
          nowMs: () => 1_700_000_010_000,
          transport: counting as never,
          traceId: () => "t-v",
        },
        {
          contractVersion: "1",
          requestId: "r-v",
          operationId: "op-v",
          executionAssertion: assertion,
          actor: { actorId: "u-3", product: "lte" },
          feature: "grade-submission",
          input: { artifactId: "00000000-0000-0000-0000-000000000001", artifactType: "practice" } as never,
        },
      ),
    ).rejects.toMatchObject({ code: "FEATURE_ACCESS_DENIED" });
    expect(spent).toBe(0);
  });
});
