import { describe, expect, it } from "vitest";
import { filterStreamingQuestions, runStreamingAptitude } from "../src/agents/senior-educator/streaming-aptitude.js";
import {
  buildStreamingBatchMessages,
  resolveStreamingContext,
  splitBatches,
  streamingCategoriesFor,
  STREAMING_APTITUDE_CATEGORIES,
} from "../src/agents/senior-educator/prompts/skillpassport/streaming-aptitude-v1.js";
import { POLICY } from "../src/config/policy.js";
import { dispatchEducator } from "../src/gateway/dispatchEducator.js";
import { signAssertion } from "../src/security/executionAuth.js";
import { fakeStores } from "./fakes.js";
import type { Meter, ModelTransport } from "../src/integrations/llm/client.js";

const meter = (): Meter => ({ record: () => undefined });
const policy = { models: ["m1"], maxTokens: 5000, temperature: 0.7, timeoutMs: 5000 };
const input = { streamId: "btech-cse", gradeLevel: "college" };

const WORDS = [
  "apples", "bridges", "clouds", "deltas", "engines", "forests", "gates", "harbors",
  "islands", "jungles", "kites", "ladders", "mirrors", "needles", "oceans", "puzzles",
  "quartz", "rivers", "stars", "tunnels", "umbrellas", "valleys", "wheels", "yachts",
  "zebras", "anchors", "bells", "clocks", "drums", "eagles", "flutes", "grapes",
];

const makeQuestion = (i: number, overrides: Record<string, unknown> = {}) => ({
  question: `Stream probe ${i} about ${WORDS[i % WORDS.length]} explained fully?`,
  options: [`Val${i}A`, `Val${i}B`, `Val${i}C`, `Val${i}D`],
  correct_answer: `Val${i}A`,
  type: "mcq",
  difficulty: "easy",
  category: "verbal",
  skill_tag: "reasoning",
  ...overrides,
});

function sequencedTransport(texts: string[]): ModelTransport {
  let calls = 0;
  return {
    complete: async () => {
      const text = texts[Math.min(calls, texts.length - 1)] ?? "";
      calls += 1;
      return { text, usage: { inputTokens: 10, outputTokens: 5 } };
    },
    stream: async function* () {},
  };
}

const batchPayload = (n: number, offset = 0) =>
  JSON.stringify({ questions: Array.from({ length: n }, (_, k) => makeQuestion(offset + k)) });

describe("streaming-aptitude prompt pack", () => {
  it("uses the clerical-heavy variant counts", () => {
    expect(STREAMING_APTITUDE_CATEGORIES.reduce((s, c) => s + c.count, 0)).toBe(50);
    expect(streamingCategoriesFor("after10")).toHaveLength(5);
    const batches = splitBatches(STREAMING_APTITUDE_CATEGORIES);
    expect(batches.map((b) => b.reduce((s, c) => s + c.count, 0))).toEqual([25, 25]);
    expect(batches[0]?.map((c) => `${c.id}:${c.count}`)).toEqual([
      "verbal:8",
      "numerical:8",
      "abstract:8",
      "spatial:1",
    ]);
    expect(batches[1]?.map((c) => `${c.id}:${c.count}`)).toEqual(["spatial:5", "clerical:20"]);
  });

  it("resolves the variant context chain, quirks included", () => {
    expect(resolveStreamingContext("my-pcm-course").key).toBe("science_pcm");
    expect(resolveStreamingContext("pcm-pcb-combo").key).toBe("science_pcmb");
    expect(resolveStreamingContext("x-pcms-y").key).toBe("science_pcms");
    // Differs from the non-streaming chain: mbbs/medical maps to 'medical'.
    expect(resolveStreamingContext("mbbs-prep").key).toBe("medical");
    expect(resolveStreamingContext("btech-cse").key).toBe("engineering");
    expect(resolveStreamingContext("totally-unknown").key).toBe("college");
  });

  it("assembles prompts without stream-name interpolation (source parity)", () => {
    const batches = splitBatches(STREAMING_APTITUDE_CATEGORIES);
    const messages = buildStreamingBatchMessages(input, batches[0] ?? [], 25);
    expect(messages[0]?.content).toContain("EXACTLY 25 questions total");
    // Source parity quirk: {{STREAM_NAME}} is never replaced on this path.
    expect(messages[1]?.content).toContain("{{STREAM_NAME}}");
    expect(messages[1]?.content).toContain("ENG-789-SYS");
    expect(messages[1]?.content).not.toContain("{{QUESTION_COUNT}}");
  });
});

describe("streaming-aptitude validation (source mirror)", () => {
  it("keeps near-duplicates and unchecked answers (light validation lock)", () => {
    const a = makeQuestion(0);
    const nearDuplicate = { ...makeQuestion(1), question: "Stream probe 0 about apples explained fully!" };
    const badAnswer = { ...makeQuestion(2), correct_answer: "not-an-option" };
    const kept = filterStreamingQuestions([a, nearDuplicate, badAnswer]);
    // No similarity gate and no answer-in-options check on this path.
    expect(kept).toHaveLength(3);
  });

  it("still drops exact duplicates, images and bad options", () => {
    const base = makeQuestion(0);
    const kept = filterStreamingQuestions([
      base,
      { ...makeQuestion(0) },
      { ...makeQuestion(1), question: "See the diagram below and pick" },
      { ...makeQuestion(2), options: ["x", "x", "y", "z"] },
      { ...makeQuestion(3), options: ["x", "", "y", "z"] },
      makeQuestion(4),
    ]);
    expect(kept.map((q) => q.question)).toEqual([base.question, makeQuestion(4).question]);
  });

  it("validates each batch with a fresh set (source parity)", () => {
    const batch = [makeQuestion(0)];
    expect(filterStreamingQuestions(batch)).toHaveLength(1);
    // Same text in a later batch is kept: the source declares seenTexts per batch.
    expect(filterStreamingQuestions(batch)).toHaveLength(1);
  });
});

describe("streaming-aptitude runner", () => {
  it("pins the source default model policy", () => {
    expect(POLICY["seniorEducator.generate-aptitude-stream"]).toMatchObject({
      models: [
        "openai/gpt-3.5-turbo",
        "openai/gpt-4o-mini",
        "google/gemini-2.0-flash-001",
        "meta-llama/llama-3.2-3b-instruct:free",
      ],
      temperature: 0.7,
    });
  });

  it("generates 50 across two batches with sequential ids", async () => {
    const out = await runStreamingAptitude(
      sequencedTransport([batchPayload(25, 0), batchPayload(25, 25)]),
      policy,
      meter(),
      input,
    );
    expect(out.streamId).toBe("btech-cse");
    expect(out.total_questions).toBe(50);
    expect(out.questions.map((q) => q.id)).toEqual(Array.from({ length: 50 }, (_, i) => i + 1));
  });

  it("fails typed when short (no refill on this path)", async () => {
    await expect(
      runStreamingAptitude(
        sequencedTransport([batchPayload(25, 0), batchPayload(10, 25)]),
        policy,
        meter(),
        input,
      ),
    ).rejects.toMatchObject({ code: "INVALID_MODEL_OUTPUT" });
  });
});

describe("streaming-aptitude dispatch", () => {
  it.skip("denies dormant generate-aptitude-stream pre-spend with zero model calls", async () => {
    const secret = "streaming-secret-min-32-chars-0000";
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
});
