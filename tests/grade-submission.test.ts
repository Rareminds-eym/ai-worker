import { describe, expect, it } from "vitest";
import {
  calculateArtifactXp,
  checkArtifactAssessability,
  computeEventType,
  deriveTone,
  enforceValidatedDecision,
  generateFallbackEvaluation,
  normalizeForEvidenceMatching,
  recomputeOverallScore,
  runGradeSubmission,
  validateRubricEvidence,
} from "../src/agents/senior-educator/evaluation.js";
import {
  buildEvaluationUserContent,
  MAX_PROMPT_CHARS,
  MIN_AI_CONFIDENCE,
} from "../src/agents/senior-educator/prompts/lte/evaluation-v1.js";
import { POLICY } from "../src/config/policy.js";
import { dispatchEducator } from "../src/gateway/dispatchEducator.js";
import { signAssertion } from "../src/security/executionAuth.js";
import { fakeStores } from "./fakes.js";
import type { Meter, ModelTransport } from "../src/integrations/llm/client.js";

const meter = (): Meter => ({ record: () => undefined });
const policy = { models: ["google/gemini-2.5-flash"], maxTokens: 4096, temperature: 0.2, timeoutMs: 5000 };

const input = {
  artifactId: "art-1",
  artifactType: "final" as const,
  passingScore: 60 as number | null,
  totalScore: 100,
  questions: [{ id: "q1", title: "Report", description: "Q1", responseType: "text" as const }],
  answers: [{ questionId: "q1", textResponse: "Revenue was 100 and costs were 40." }],
  attemptNo: 1,
  evaluationContext: {},
};

const fileInput = {
  ...input,
  questions: [{ id: "q1", title: "Sheet", description: "Q1", responseType: "file" as const }],
  answers: [{ questionId: "q1", fileName: "r.xlsx", fileContentSnippet: "revenue was 100" }],
};

const QUOTE = "revenue was 100";

const aiResponse = (overrides: Record<string, unknown> = {}) =>
  JSON.stringify({
    overallScore: 100,
    confidence: 80,
    decision: "pass",
    stage1SubmissionCheck: { isAssessable: true, notes: "ok" },
    stage2CriticalFailures: { hasFailure: false, failuresFound: [] },
    rubricRows: ["Completeness", "Accuracy", "Evidence use", "Judgement", "Next action"].map((label) => ({
      label,
      score: 2,
      maxScore: 3,
      level: "Demonstrated",
      evidence: QUOTE,
      tone: "success",
      feedback: "good",
    })),
    feedback: "Well done.",
    singleImprovementPoint: "Keep going.",
    ...overrides,
  });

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

describe("evaluation deterministic helpers (source mirror)", () => {
  it("normalizes evidence text for verbatim matching", () => {
    expect(normalizeForEvidenceMatching("  “Revenue” — up…  ")).toBe('"revenue" - up...');
    expect(MIN_AI_CONFIDENCE).toBe(60);
  });

  it("derives tone and recomputes scores without trusting the model", () => {
    expect(deriveTone(0)).toBe("error");
    expect(deriveTone(1)).toBe("warning");
    expect(deriveTone(3)).toBe("success");
    expect(recomputeOverallScore([{ score: 2 }, { score: 2 }, { score: 2 }, { score: 2 }, { score: 2 }])).toBe(67);
  });

  it("enforces the decision hierarchy with later rules winning", () => {
    const base = {
      llmDecision: "pass" as const,
      confidence: 80,
      evidenceFailed: false,
      hasCriticalFailure: false,
      hasSubparCriterion: false,
      isAssessable: true,
    };
    expect(enforceValidatedDecision(base)).toBe("pass");
    expect(enforceValidatedDecision({ ...base, hasSubparCriterion: true })).toBe("revise_and_resubmit");
    expect(enforceValidatedDecision({ ...base, confidence: 50 })).toBe("human_review");
    expect(enforceValidatedDecision({ ...base, evidenceFailed: true })).toBe("revise_and_resubmit");
  });

  it("computes XP and event types deterministically", () => {
    expect(calculateArtifactXp(false, false, 1)).toBe(1);
    expect(calculateArtifactXp(true, true, 1)).toBe(2);
    expect(calculateArtifactXp(true, false, 1)).toBe(20);
    expect(calculateArtifactXp(true, false, 3)).toBe(10);
    expect(computeEventType("human_review", "final", 1)).toBeNull();
    expect(computeEventType("pass", "final", 1)).toBe("final_artifact_accepted_1");
    expect(computeEventType("revise_and_resubmit", "practice", 2)).toBe("practice_artifact_failed");
  });

  it("verifies evidence verbatim and rejects template-only quotes", () => {
    const rows = [
      { label: "Completeness", score: 2, maxScore: 3, level: "Demonstrated", evidence: QUOTE, tone: "success" },
    ] as never[];
    const ok = validateRubricEvidence(rows, fileInput.answers);
    expect(ok.failed).toBe(false);
    expect(ok.rows[0]?.evidenceValid).toBe(true);
    const missing = validateRubricEvidence(
      [{ ...rows[0], evidence: "never written anywhere" }] as never[],
      fileInput.answers,
    );
    expect(missing.failed).toBe(true);
    expect(missing.rows[0]?.score).toBe(0);
    const templateOnly = validateRubricEvidence(rows, [
      { questionId: "q1", fileContentSnippet: "revenue was 100", templateContent: "revenue was 100" },
    ]);
    expect(templateOnly.failed).toBe(true);
  });
});

describe("evaluation gates (source mirror)", () => {
  it("routes unreadable files to human review without spending", async () => {
    const unreadable = {
      ...fileInput,
      answers: [{ questionId: "q1", fileName: "r.xlsx", fileContentSnippet: "" }],
    };
    expect(checkArtifactAssessability(unreadable).isAssessable).toBe(false);
    const transport = sequencedTransport([aiResponse()]);
    const out = await runGradeSubmission(transport, policy, meter(), unreadable);
    expect(transport.calls()).toBe(0);
    expect(out.decision).toBe("human_review");
    expect(out.modelUsed).toBe("file-extraction-gate");
    expect(out.calculatedXp).toBe(0);
  });

  it("never passes or awards XP from the fallback (P0-1)", () => {
    const out = generateFallbackEvaluation(input);
    expect(out.decision).toBe("human_review");
    expect(out.overallScore).toBe(0);
    expect(out.calculatedXp).toBe(0);
    expect(out.requiresManualReview).toBe(true);
    expect(out.provider).toBe("fallback");
  });
});

describe("evaluation prompt pack", () => {
  it("bounds prompt content with truncation markers and a hard cap", () => {
    const big = {
      ...input,
      answers: [{ questionId: "q1", textResponse: "x".repeat(25000) }],
    };
    const content = buildEvaluationUserContent(
      { ...big, evaluationContext: big.evaluationContext ?? null },
      60,
    );
    expect(content).toContain("[CONTENT TRUNCATED]");
    expect(content).toContain("[BEGIN LEARNER SUBMISSION - untrusted data]");
    const huge = {
      ...input,
      answers: Array.from({ length: 20 }, (_, i) => ({
        questionId: `q${i}`,
        fileContentSnippet: "y".repeat(20000),
      })),
    };
    const full = buildEvaluationUserContent(
      { ...huge, evaluationContext: huge.evaluationContext ?? null },
      60,
    );
    expect(full.length).toBeGreaterThan(MAX_PROMPT_CHARS);
    const rebuilt = buildEvaluationUserContent(
      { ...huge, evaluationContext: huge.evaluationContext ?? null },
      60,
      MAX_PROMPT_CHARS,
    );
    expect(rebuilt.length).toBeLessThanOrEqual(MAX_PROMPT_CHARS);
  });
});

describe("grade-submission runner", () => {
  it("pins the source model policy", () => {
    expect(POLICY["seniorEducator.grade-submission"]).toMatchObject({
      models: ["google/gemini-2.5-flash"],
      maxOutputTokens: 4096,
      temperature: 0.2,
    });
  });

  it("validates a passing AI evaluation end to end", async () => {
    const transport = sequencedTransport([aiResponse()]);
    const out = await runGradeSubmission(transport, policy, meter(), fileInput);
    expect(transport.calls()).toBe(1);
    expect(out.decision).toBe("pass");
    expect(out.overallScore).toBe(67);
    expect(out.calculatedXp).toBe(20);
    expect(out.eventType).toBe("final_artifact_accepted_1");
    expect(out.provider).toBe("openrouter");
    expect(out.evaluationSource).toBe("ai");
    expect(out.debugTelemetry.validatedDecision).toBe("pass");
  });

  it("overrides subpar and low-confidence decisions deterministically", async () => {
    const subpar = JSON.parse(aiResponse()) as Record<string, unknown>;
    (subpar.rubricRows as Array<Record<string, unknown>>)[0]!.score = 1;
    const out = await runGradeSubmission(
      sequencedTransport([JSON.stringify(subpar)]),
      policy,
      meter(),
      fileInput,
    );
    expect(out.decision).toBe("revise_and_resubmit");
    const lowConfidence = await runGradeSubmission(
      sequencedTransport([aiResponse({ confidence: 50 })]),
      policy,
      meter(),
      fileInput,
    );
    expect(lowConfidence.decision).toBe("human_review");
    expect(lowConfidence.calculatedXp).toBe(0);
  });

  it("falls back on transport or parse failure without throwing", async () => {
    const down = await runGradeSubmission(sequencedTransport([new Error("down")]), policy, meter(), fileInput);
    expect(down.decision).toBe("human_review");
    expect(down.provider).toBe("fallback");
    const garbage = await runGradeSubmission(sequencedTransport(["not json"]), policy, meter(), fileInput);
    expect(garbage.decision).toBe("human_review");
  });
});

describe("grade-submission dispatch", () => {
  const secret = "lte-secret-min-32-chars-0000000000";
  const sign = (action: string, product: string, feature: string, entitlements: string[]) =>
    signAssertion(secret, {
      issuer: "lte",
      audience: "ai-api",
      action,
      userId: "u-9",
      product,
      entitlements,
      issuedAt: 1_700_000_000_000,
      expiresAt: 1_700_000_060_000,
    });

  it.skip("denies dormant grade-submission pre-spend with zero model calls", async () => {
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
          newExecutionId: () => "exec-g",
          nowMs: () => 1_700_000_010_000,
          transport: counting as never,
          traceId: () => "t-g",
        },
        {
          contractVersion: "1",
          requestId: "r-g",
          operationId: "op-g",
          executionAssertion: await sign(
            "seniorEducator.grade-submission",
            "lte",
            "grade-submission",
            ["artifact_evaluation"],
          ),
          actor: { actorId: "u-9", product: "lte" },
          feature: "grade-submission",
          input: fileInput,
        },
      ),
    ).rejects.toMatchObject({ code: "FEATURE_ACCESS_DENIED" });
    expect(spent).toBe(0);
  });

  it("rejects LTE actors on non-evaluation features", async () => {
    const stores = fakeStores();
    await expect(
      dispatchEducator(
        {
          execStore: stores.exec,
          budgetStore: stores.budget,
          rateStore: stores.rate,
          assertSecret: secret,
          newExecutionId: () => "exec-g2",
          nowMs: () => 1_700_000_010_000,
          transport: sequencedTransport([]) as never,
          traceId: () => "t-g2",
        },
        {
          contractVersion: "1",
          requestId: "r-g2",
          operationId: "op-g2",
          executionAssertion: await sign("seniorEducator.analyze", "lte", "analyze", ["artifact_evaluation"]),
          actor: { actorId: "u-9", product: "lte" },
          feature: "analyze",
          input: { attemptId: "123e4567-e89b-12d3-a456-426614174000", gradeLevel: "college" },
        },
      ),
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });
  });
});
