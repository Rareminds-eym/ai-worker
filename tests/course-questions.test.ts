import { describe, expect, it } from "vitest";
import {
  filterCourseQuestions,
  normalizeOptions,
  repairCourseQuestions,
  runCourseQuestions,
} from "../src/agents/senior-educator/course-questions.js";
import {
  buildCourseQuestionsMessages,
  maxTokensForCount,
} from "../src/agents/senior-educator/prompts/skillpassport/course-questions-v1.js";
import { POLICY } from "../src/config/policy.js";
import { dispatchEducator } from "../src/gateway/dispatchEducator.js";
import { signAssertion } from "../src/security/executionAuth.js";
import { fakeStores, fakeTransport } from "./fakes.js";
import type { Meter } from "../src/integrations/llm/client.js";

const meter = (): Meter => ({ record: () => undefined });
const policy = { models: ["m1"], maxTokens: 9000, temperature: 0.7, timeoutMs: 5000 };
const input = { courseName: "Python Basics", level: "Beginner", questionCount: 2 };

const good = (overrides: Record<string, unknown> = {}) => ({
  question: "What is a list?",
  options: ["A sequence", "A number", "A loop", "A file"],
  correct_answer: "A sequence",
  type: "mcq",
  difficulty: "easy",
  skill_tag: "lists",
  estimated_time: 45,
  ...overrides,
});

describe("course-questions prompt pack", () => {
  it("mirrors the source template and interpolates inputs", () => {
    const messages = buildCourseQuestionsMessages(input);
    expect(messages).toHaveLength(2);
    expect(messages[0]?.role).toBe("system");
    expect(messages[0]?.content).toContain("Python Basics");
    expect(messages[0]?.content).toContain("EXACTLY 2 questions");
    expect(messages[1]?.role).toBe("user");
    expect(messages[1]?.content).toContain("SPECIFICALLY for the course: Python Basics");
    expect(messages[1]?.content).toContain('"level": "Beginner"');
    expect(messages[1]?.content).toContain("EXACTLY 2 questions");
    expect(messages[1]?.content).not.toContain("{{");
  });

  it("scales the token cap like the source handler", () => {
    expect(maxTokensForCount(1)).toBe(1200);
    expect(maxTokensForCount(10)).toBe(1800);
    expect(maxTokensForCount(50)).toBe(9000);
  });
});

describe("course-questions validation (source mirror)", () => {
  it("normalizes array and object option forms", () => {
    expect(normalizeOptions(["a", "b", "c", "d"])).toEqual(["a", "b", "c", "d"]);
    expect(normalizeOptions(["a", "b"])).toBeNull();
    expect(normalizeOptions({ A: "a", B: "b", C: "c", D: "d" })).toEqual(["a", "b", "c", "d"]);
    expect(normalizeOptions({ A: "a", B: "", C: "c", D: "d" })).toBeNull();
  });

  it("filters image references, duplicates and empty options", () => {
    const raw = [
      good(),
      good({ question: "Look at the diagram below and answer" }),
      good({ question: "Dup options", options: ["x", "x", "y", "z"] }),
      good({ question: "Empty option", options: ["x", "", "y", "z"] }),
      good({ question: "  " }),
    ];
    const kept = filterCourseQuestions(raw);
    expect(kept).toHaveLength(1);
    expect((kept[0] as Record<string, unknown>).question).toBe("What is a list?");
  });
});

describe("course-questions repair (source mirror)", () => {
  it("assigns sequential ids, falls back the answer, defaults the time", () => {
    const repaired = repairCourseQuestions(
      filterCourseQuestions([
        good({ correct_answer: undefined, estimated_time: undefined, difficulty: "hard" }),
        good({ question: "Second?", difficulty: "medium", estimated_time: undefined }),
      ]),
      () => 0.5,
    );
    expect(repaired.map((q) => q.id)).toEqual([1, 2]);
    expect(repaired[0]?.correct_answer).toBe("A sequence");
    expect(repaired[0]?.estimated_time).toBe(110);
    expect(repaired[1]?.estimated_time).toBe(80);
  });

  it("preserves the correct answer value through the shuffle", () => {
    let flip = false;
    const rand = () => {
      flip = !flip;
      return flip ? 0.1 : 0.9;
    };
    const [only] = repairCourseQuestions(filterCourseQuestions([good()]), rand);
    expect(only?.options).toHaveLength(4);
    expect(only?.options).toContain("A sequence");
    expect(only?.options).toContain(only?.correct_answer as string);
  });
});

describe("course-questions runner", () => {
  it("pins the source default model policy", () => {
    expect(POLICY["seniorEducator.generate-course"]).toMatchObject({
      models: [
        "openai/gpt-3.5-turbo",
        "openai/gpt-4o-mini",
        "google/gemini-2.0-flash-001",
        "meta-llama/llama-3.2-3b-instruct:free",
      ],
      temperature: 0.7,
    });
  });

  it("returns repaired questions and fails typed when short", async () => {
    const payload = JSON.stringify({
      course: "Python Basics",
      level: "Beginner",
      total_questions: 2,
      questions: [good(), good({ question: "What is a tuple?" })],
    });
    const out = await runCourseQuestions(
      fakeTransport([{ text: payload }, { done: true }]),
      policy,
      meter(),
      input,
    );
    expect(out.course).toBe("Python Basics");
    expect(out.total_questions).toBe(2);
    expect(out.questions.map((q) => q.id)).toEqual([1, 2]);
    await expect(
      runCourseQuestions(
        fakeTransport([{ text: JSON.stringify({ questions: [good()] }) }, { done: true }]),
        policy,
        meter(),
        input,
      ),
    ).rejects.toMatchObject({ code: "INVALID_MODEL_OUTPUT" });
    await expect(
      runCourseQuestions(fakeTransport([{ text: "not json" }, { done: true }]), policy, meter(), input),
    ).rejects.toMatchObject({ code: "INVALID_MODEL_OUTPUT" });
  });
});

describe("course-questions dispatch", () => {
  it.skip("denies dormant generate-course pre-spend with zero model calls", async () => {
    const secret = "course-secret-min-32-chars-0000000";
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
          newExecutionId: () => "exec-c",
          nowMs: () => 1_700_000_010_000,
          transport: counting as never,
          traceId: () => "t-c",
        },
        {
          contractVersion: "1",
          requestId: "r-c",
          operationId: "op-c",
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
