import { describe, expect, it } from "vitest";
import { runKnowledgeQuestions } from "../src/agents/senior-educator/knowledge-questions.js";
import {
  buildKnowledgeBatchMessages,
  buildKnowledgeRefillMessages,
  KNOWLEDGE_QUESTION_COUNT,
  knowledgeBatchPlan,
  usesDynamicTopics,
} from "../src/agents/senior-educator/prompts/skillpassport/knowledge-questions-v1.js";
import { POLICY } from "../src/config/policy.js";
import { dispatchEducator } from "../src/gateway/dispatchEducator.js";
import { signAssertion } from "../src/security/executionAuth.js";
import { fakeStores } from "./fakes.js";
import type { Meter, ModelTransport } from "../src/integrations/llm/client.js";

const meter = (): Meter => ({ record: () => undefined });
const policy = { models: ["m1"], maxTokens: 5000, temperature: 0.7, timeoutMs: 5000 };
const college = { streamId: "phy", streamName: "Physics", topics: null, gradeLevel: "college", isCollegeLearner: true };
const school = { streamId: "after10", streamName: "Science", topics: ["Algebra"], gradeLevel: "after10", isCollegeLearner: false };

const WORDS = [
  "apples", "bridges", "clouds", "deltas", "engines", "forests", "gates", "harbors",
  "islands", "jungles", "kites", "ladders", "mirrors", "needles", "oceans", "puzzles",
  "quartz", "rivers", "stars", "tunnels", "umbrellas", "valleys", "wheels", "yachts",
  "zebras", "anchors", "bells", "clocks", "drums", "eagles", "flutes", "grapes",
];

const makeQuestion = (i: number) => ({
  question: `Explain principle ${i} of ${WORDS[i % WORDS.length]} with reasoning?`,
  options: [`Ans${i}A`, `Ans${i}B`, `Ans${i}C`, `Ans${i}D`],
  correct_answer: `Ans${i}A`,
  type: "mcq",
  difficulty: "medium",
  skill_tag: "physics",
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

describe("knowledge prompt pack", () => {
  it("forces the count to 20 and plans batches by branch", () => {
    expect(KNOWLEDGE_QUESTION_COUNT).toBe(20);
    expect(usesDynamicTopics(college)).toBe(true);
    expect(usesDynamicTopics({ ...college, gradeLevel: "higher_secondary", isCollegeLearner: false })).toBe(true);
    expect(usesDynamicTopics(school)).toBe(false);
    expect(knowledgeBatchPlan(college)).toEqual([20]);
    expect(knowledgeBatchPlan(school)).toEqual([10, 10]);
  });

  it("builds dynamic prompts with the college-only market block", () => {
    const messages = buildKnowledgeBatchMessages(college, 20, 2026);
    expect(messages[0]?.content).toContain("college/university learners");
    expect(messages[1]?.content).toContain("CURRENT (2026) industry-relevant");
    expect(messages[1]?.content).toContain("EXACTLY 20 questions about Physics");
    const hs = buildKnowledgeBatchMessages(
      { ...college, gradeLevel: "higher_secondary", isCollegeLearner: false },
      20,
      2026,
    );
    expect(hs[0]?.content).toContain("11th-12th grade learners");
    expect(hs[1]?.content).not.toContain("MARKET RELEVANCE");
  });

  it("builds static prompts without interpolating topics (source parity)", () => {
    const messages = buildKnowledgeBatchMessages(school, 10);
    expect(messages[0]?.content).toContain("about Science");
    expect(messages[1]?.content).toContain("multiple-choice questions about Science");
    expect(messages[1]?.content).not.toContain("Algebra");
    // Empty array is truthy: static branch, like the source condition.
    const emptyTopics = buildKnowledgeBatchMessages({ ...college, topics: [] }, 20);
    expect(emptyTopics[1]?.content).toContain("multiple-choice questions about Physics");
    expect(emptyTopics[1]?.content).not.toContain("MARKET RELEVANCE");
  });

  it("builds branch-matched refill prompts", () => {
    const dynamic = buildKnowledgeRefillMessages(college, 15);
    expect(dynamic[1]?.content).toContain("for a college/university learner studying Physics");
    const staticRefill = buildKnowledgeRefillMessages(school, 15);
    expect(staticRefill[1]?.content).toContain("additional multiple-choice questions about Science");
  });
});

describe("knowledge runner", () => {
  it("pins the source default model policy", () => {
    expect(POLICY["seniorEducator.generate-knowledge"]).toMatchObject({
      models: [
        "openai/gpt-3.5-turbo",
        "openai/gpt-4o-mini",
        "google/gemini-2.0-flash-001",
        "meta-llama/llama-3.2-3b-instruct:free",
      ],
      temperature: 0.7,
    });
  });

  it("generates 20 in one dynamic batch with sequential ids", async () => {
    const out = await runKnowledgeQuestions(
      sequencedTransport([batchPayload(20, 0)]),
      policy,
      meter(),
      college,
    );
    expect(out.streamName).toBe("Physics");
    expect(out.total_questions).toBe(20);
    expect(out.questions.map((q) => q.id)).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
  });

  it("generates 20 across two static batches", async () => {
    const out = await runKnowledgeQuestions(
      sequencedTransport([batchPayload(10, 0), batchPayload(10, 10)]),
      policy,
      meter(),
      school,
    );
    expect(out.total_questions).toBe(20);
  });

  it("refills short batches once, then fails typed when still short", async () => {
    const out = await runKnowledgeQuestions(
      sequencedTransport([batchPayload(14, 0), batchPayload(10, 14)]),
      policy,
      meter(),
      college,
    );
    expect(out.total_questions).toBe(20);
    await expect(
      runKnowledgeQuestions(
        sequencedTransport([batchPayload(8, 0), batchPayload(4, 8)]),
        policy,
        meter(),
        college,
      ),
    ).rejects.toMatchObject({ code: "INVALID_MODEL_OUTPUT" });
  });
});

describe("knowledge dispatch", () => {
  it("denies dormant generate-knowledge pre-spend with zero model calls", async () => {
    const secret = "knowledge-secret-min-32-chars-0000";
    const assertion = await signAssertion(secret, {
      issuer: "skillpassport",
      audience: "ai-api",
      action: "seniorEducator.generate-knowledge",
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
          newExecutionId: () => "exec-k",
          nowMs: () => 1_700_000_010_000,
          transport: counting as never,
          traceId: () => "t-k",
        },
        {
          contractVersion: "1",
          requestId: "r-k",
          operationId: "op-k",
          executionAssertion: assertion,
          actor: { actorId: "u-3", product: "skillpassport" },
          feature: "generate-knowledge",
          input: college,
        },
      ),
    ).rejects.toMatchObject({ code: "FEATURE_ACCESS_DENIED" });
    expect(spent).toBe(0);
  });
});
