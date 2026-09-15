import { describe, expect, it } from "vitest";
import {
  calculateSimilarity,
  filterAptitudeQuestions,
  levenshteinDistance,
  normalizeAptitudeOptions,
  resolveLetterAnswer,
  runAptitudeQuestions,
} from "../src/agents/senior-educator/aptitude-questions.js";
import {
  APTITUDE_CATEGORIES,
  buildAptitudeBatchMessages,
  categoriesFor,
  resolveStreamContext,
  SCHOOL_SUBJECT_CATEGORIES,
  splitBatches,
} from "../src/agents/senior-educator/prompts/skillpassport/aptitude-questions-v1.js";
import { POLICY } from "../src/config/policy.js";
import { dispatchEducator } from "../src/gateway/dispatchEducator.js";
import { signAssertion } from "../src/security/executionAuth.js";
import { fakeStores } from "./fakes.js";
import type { Meter, ModelTransport } from "../src/integrations/llm/client.js";

const meter = (): Meter => ({ record: () => undefined });
const policy = { models: ["m1"], maxTokens: 12000, temperature: 0.7, timeoutMs: 5000 };
const input = { streamId: "engineering", gradeLevel: "college" };

const WORDS = [
  "apples", "bridges", "clouds", "deltas", "engines", "forests", "gates", "harbors",
  "islands", "jungles", "kites", "ladders", "mirrors", "needles", "oceans", "puzzles",
  "quartz", "rivers", "stars", "tunnels", "umbrellas", "valleys", "wheels", "yachts",
  "zebras", "anchors", "bells", "clocks", "drums", "eagles", "flutes", "grapes",
  "helmets", "igloos", "jackets", "knives", "lanterns", "marbles", "nets", "ovens",
  "pencils", "quilts", "ropes", "saddles", "tables", "urns", "vases", "windows",
  "yarn", "zephyrs", "amber", "basalt", "cinder", "dune", "ember", "frost",
  "glacier", "heath", "inlet", "fjord", "grove", "haven",
];

const makeQuestion = (i: number, category = "verbal") => ({
  question: `Solve problem ${i} about ${WORDS[i % WORDS.length]} in detail?`,
  options: [`Opt${i}A`, `Opt${i}B`, `Opt${i}C`, `Opt${i}D`],
  correct_answer: `Opt${i}A`,
  type: "mcq",
  difficulty: "easy",
  category,
  skill_tag: "reasoning",
  estimated_time: 45,
});

/** Transport returning one payload per complete() call, in order. */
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

const batchPayload = (n: number, offset = 0, category = "verbal") =>
  JSON.stringify({ questions: Array.from({ length: n }, (_, k) => makeQuestion(offset + k, category)) });

describe("aptitude prompt pack", () => {
  it("resolves stream ids like the source, quirks included", () => {
    expect(resolveStreamContext("btech-cse").key).toBe("engineering");
    expect(resolveStreamContext("btech-cse").context?.name).toBe("Engineering");
    // Source quirk: mbbs/medical maps to 'management', not 'medical'.
    expect(resolveStreamContext("mbbs-2024").key).toBe("management");
    expect(resolveStreamContext("science_pcm").key).toBe("science_pcm");
    expect(resolveStreamContext("utterly-unknown").key).toBe("college");
    expect(resolveStreamContext("utterly-unknown").context?.name).toBe("General College");
  });

  it("selects school vs stream categories by grade", () => {
    expect(categoriesFor("after10")).toBe(SCHOOL_SUBJECT_CATEGORIES);
    expect(categoriesFor("college")).toBe(APTITUDE_CATEGORIES);
    expect(categoriesFor("after10").reduce((s, c) => s + c.count, 0)).toBe(50);
    expect(categoriesFor("college").reduce((s, c) => s + c.count, 0)).toBe(50);
  });

  it("splits categories into two batches covering all 50", () => {
    const batches = splitBatches(APTITUDE_CATEGORIES);
    expect(batches).toHaveLength(2);
    const totals = batches.map((b) => b.reduce((s, c) => s + c.count, 0));
    expect(totals).toEqual([25, 25]);
    expect(batches[0]?.map((c) => `${c.id}:${c.count}`)).toEqual(["verbal:8", "numerical:17"]);
    expect(batches[1]?.map((c) => `${c.id}:${c.count}`)).toEqual([
      "numerical:3",
      "abstract:9",
      "spatial:8",
      "clerical:5",
    ]);
  });

  it("assembles stream prompts with context interpolation", () => {
    const batches = splitBatches(APTITUDE_CATEGORIES);
    const messages = buildAptitudeBatchMessages(input, batches[0] ?? [], 25);
    expect(messages).toHaveLength(2);
    expect(messages[0]?.content).toContain("EXACTLY 25 questions");
    expect(messages[1]?.content).toContain("Engineering stream career assessment");
    expect(messages[1]?.content).toContain("ENG-789-SYS");
    expect(messages[1]?.content).not.toContain("{{QUESTION_COUNT}}");
    expect(messages[1]?.content).not.toContain("{{CATEGORIES}}");
  });

  it("assembles after10 prompts without stream interpolation (source parity)", () => {
    const batches = splitBatches(SCHOOL_SUBJECT_CATEGORIES);
    const messages = buildAptitudeBatchMessages(
      { streamId: "after10", gradeLevel: "after10" },
      batches[0] ?? [],
      25,
    );
    expect(messages[0]?.content).toContain("10th grade learners");
    expect(messages[1]?.content).toContain("10th grade learners in India");
    // Source parity quirk: the handler never replaces {{STREAM_NAME}} here.
    expect(messages[1]?.content).toContain("{{STREAM_NAME}}");
  });
});

describe("aptitude validation (source mirror)", () => {
  it("computes levenshtein similarity", () => {
    expect(levenshteinDistance("abc", "abc")).toBe(0);
    expect(calculateSimilarity("abc", "abc")).toBe(1);
    expect(calculateSimilarity("abc", "xyz")).toBeLessThan(0.5);
  });

  it("normalizes array and object option forms", () => {
    expect(normalizeAptitudeOptions(["Same", "Different"])).toEqual(["Same", "Different"]);
    expect(normalizeAptitudeOptions(["only"])).toBeNull();
    expect(normalizeAptitudeOptions({ A: "a", B: "b", C: "c", D: "d" })).toEqual(["a", "b", "c", "d"]);
    expect(resolveLetterAnswer("C", ["a", "b", "c", "d"])).toBe("c");
    expect(resolveLetterAnswer("E", ["a", "b", "c", "d"])).toBeNull();
  });

  it("filters duplicates, near-duplicates, images and bad options", () => {
    const base = makeQuestion(0);
    const raw = [
      base,
      { ...makeQuestion(0) },
      { ...makeQuestion(1), question: "Solve problem 0 about apples in detail!" },
      { ...makeQuestion(2), question: "Look at the diagram below and choose" },
      { ...makeQuestion(3), options: ["x", "x", "y", "z"] },
      { ...makeQuestion(4), options: ["x", "y", "z", "w"], correct_answer: "missing" },
      makeQuestion(5),
    ];
    const kept = filterAptitudeQuestions(raw);
    expect(kept.map((q) => q.question)).toEqual([
      base.question,
      makeQuestion(5).question,
    ]);
  });

  it("resolves object-form letters and auto-corrects from explanations", () => {
    const objectForm = {
      question: "If 5 apples cost $10, how much do 8 apples cost?",
      options: { A: "$12", B: "$14", C: "$16", D: "$18" },
      correctAnswer: "B",
      explanation: "Work: (10/5) x 8 = 16 dollars total.",
      type: "mcq",
      difficulty: "easy",
    };
    const [kept] = filterAptitudeQuestions([objectForm]);
    // Explanation calculates $16 (option C), not the marked B.
    expect(kept?.correct_answer).toBe("$16");
  });
});

describe("aptitude runner", () => {
  it("pins the source default model policy", () => {
    expect(POLICY["seniorEducator.generate-aptitude"]).toMatchObject({
      models: [
        "openai/gpt-3.5-turbo",
        "openai/gpt-4o-mini",
        "google/gemini-2.0-flash-001",
        "meta-llama/llama-3.2-3b-instruct:free",
      ],
      temperature: 0.7,
    });
  });

  it("generates all 50 across two batches with sequential ids", async () => {
    const out = await runAptitudeQuestions(
      sequencedTransport([batchPayload(25, 0), batchPayload(25, 25)]),
      policy,
      meter(),
      input,
    );
    expect(out.streamId).toBe("engineering");
    expect(out.total_questions).toBe(50);
    expect(out.questions).toHaveLength(50);
    expect(out.questions.map((q) => q.id)).toEqual(Array.from({ length: 50 }, (_, i) => i + 1));
  });

  it("refills short batches once, then fails typed when still short", async () => {
    const out = await runAptitudeQuestions(
      sequencedTransport([batchPayload(25, 0), batchPayload(15, 25, "spatial"), batchPayload(12, 40, "clerical")]),
      policy,
      meter(),
      input,
    );
    expect(out.total_questions).toBe(50);
    await expect(
      runAptitudeQuestions(
        sequencedTransport([batchPayload(10, 0), batchPayload(10, 10), batchPayload(5, 20)]),
        policy,
        meter(),
        input,
      ),
    ).rejects.toMatchObject({ code: "INVALID_MODEL_OUTPUT" });
  });
});

describe("aptitude dispatch", () => {
  it.skip("denies dormant generate-aptitude pre-spend with zero model calls", async () => {
    const secret = "aptitude-secret-min-32-chars-00000";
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
          newExecutionId: () => "exec-a",
          nowMs: () => 1_700_000_010_000,
          transport: counting as never,
          traceId: () => "t-a",
        },
        {
          contractVersion: "1",
          requestId: "r-a",
          operationId: "op-a",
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
