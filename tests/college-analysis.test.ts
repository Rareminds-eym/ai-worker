import { describe, expect, it } from "vitest";
import {
  buildAptitudeInsights,
  flattenAccuracyBySubtag,
  getTopCategories,
  hasValidCollegeScores,
  scoreCollege,
  scoreStreamMcq,
} from "../src/domain/collegeScoring.js";
import { buildCollegeSynthesisPrompt } from "../src/agents/senior-educator/prompts/synthesis/college.js";
import { COLLEGE_SYNTHESIS_POLICY, runCollegeSynthesis } from "../src/agents/senior-educator/collegeSynthesis.js";
import { runAnalysisWorkflow } from "../src/workflows/analysis.js";
import { dispatchEducator } from "../src/gateway/dispatchEducator.js";
import { signAssertion } from "../src/security/executionAuth.js";
import { WorkerError } from "../src/gateway/errors.js";
import { fakeStores, fakeTransport } from "./fakes.js";
import type { Meter } from "../src/integrations/llm/client.js";

const meter = (): Meter => ({ record: () => undefined });
const attemptId = "22222222-2222-4222-8222-222222222222";

const SECTIONS = [
  { id: "s-riasec", name: "riasec" },
  { id: "s-bigfive", name: "bigfive" },
  { id: "s-values", name: "values" },
  { id: "s-emp", name: "employability" },
  { id: "s-apt", name: "aptitude" },
  { id: "s-kn", name: "knowledge" },
];

const QUESTIONS = [
  { id: "q-r1", section_id: "s-riasec", category_mapping: { type: "R" }, metadata: {}, question_type: "rating" },
  { id: "q-r2", section_id: "s-riasec", category_mapping: { type: "R" }, metadata: {}, question_type: "rating" },
  { id: "q-i1", section_id: "s-riasec", category_mapping: { type: "I" }, metadata: {}, question_type: "rating" },
  { id: "q-b1", section_id: "s-bigfive", category_mapping: { type: "O" }, metadata: {}, question_type: "rating" },
  { id: "q-b2", section_id: "s-bigfive", category_mapping: { type: "O" }, metadata: {}, question_type: "rating" },
  { id: "q-v1", section_id: "s-values", category_mapping: null, metadata: { value_type: "Impact" }, question_type: "rating" },
  { id: "q-e1", section_id: "s-emp", category_mapping: { type: "Communication" }, metadata: {}, question_type: "rating" },
  { id: "q-sjt", section_id: "s-emp", category_mapping: { best: "A", worst: "B" }, metadata: {}, question_type: "sjt" },
  { id: "q-ap", section_id: "s-apt", category_mapping: null, metadata: {}, question_type: "mcq", correct_answer: "Paris" },
  { id: "q-kn", section_id: "s-kn", category_mapping: null, metadata: {}, question_type: "mcq", correct_answer: "X" },
];

const RESPONSES: Record<string, unknown> = {
  "q-r1": 4,
  "q-r2": 5,
  "q-i1": 3,
  "q-b1": 4,
  "q-b2": 5,
  "q-v1": 5,
  "q-e1": 4,
  "q-sjt": { best: "A", worst: "C" },
  "q-ap": "Paris",
  "q-kn": "Y",
};

function validSynthesis() {
  return {
    profileNarrative: "A focused engineering learner with strong analytical interests.",
    employability: {
      overallReadiness: "High",
      strengthAreas: ["Communication"],
      improvementAreas: ["Leadership"],
      recommendation: "Seek internships.",
    },
  };
}

describe("college scoring domain", () => {
  it("scores RIASEC likert sums, percentages and hexagon-ordered code", () => {
    const out = scoreCollege(RESPONSES, QUESTIONS, SECTIONS);
    expect(out.riasecScores).toMatchObject({ realistic: 9, investigative: 3 });
    expect(out.riasecPercentages).toMatchObject({ realistic: 90, investigative: 60 });
    expect(out.riasecCode).toBe("RIE");
  });

  it("aggregates Big Five, values, employability and SJT credits", () => {
    const out = scoreCollege(RESPONSES, QUESTIONS, SECTIONS);
    expect(out.bigFive).toMatchObject({ openness: 4.5 });
    expect(out.values).toMatchObject({ Impact: 5 });
    expect(out.employability).toMatchObject({ Communication: 80, SJT: 50 });
  });

  it("grades section aptitude/knowledge against correct answers", () => {
    const out = scoreCollege(RESPONSES, QUESTIONS, SECTIONS);
    expect(out.aptitudePercentage).toBe(100);
    expect(out.knowledgePercentage).toBe(0);
  });

  it("counts option-text RIASEC selections without likert percentages", () => {
    const out = scoreCollege(
      { "q-o": "Build things" },
      [{ id: "q-o", section_id: "s-riasec", category_mapping: { "Build things": "R" }, metadata: {}, question_type: "choice" }],
      SECTIONS,
    );
    expect(out.riasecScores).toMatchObject({ realistic: 1 });
    expect(out.riasecPercentages).toMatchObject({ realistic: 0 });
  });

  it("breaks RIASEC ties by Holland hexagon order", () => {
    expect(getTopCategories({ realistic: 0, investigative: 0, artistic: 0, social: 0, enterprising: 0, conventional: 0 })).toEqual([
      "E",
      "I",
      "A",
    ]);
  });

  it("fails validity on empty data and flattens subtag shapes", () => {
    expect(hasValidCollegeScores(scoreCollege({}, [], []))).toBe(false);
    expect(hasValidCollegeScores(scoreCollege(RESPONSES, QUESTIONS, SECTIONS))).toBe(true);
    expect(flattenAccuracyBySubtag({ a: { accuracy: 80 }, b: 70, c: "x" })).toEqual({ a: 80, b: 70 });
    expect(flattenAccuracyBySubtag(null)).toBeUndefined();
  });

  it("scores stream MCQ resolving letters to full option text", () => {
    const sets = [
      {
        question_type: "aptitude",
        questions: [
          { id: "a1", options: ["A. Alpha", "B. Beta"], correct_answer: "A", difficulty: "Easy" },
          { id: "a2", options: ["A. Alpha", "B. Beta"], correct_answer: "B", difficulty: "Hard" },
        ],
      },
      {
        question_type: "knowledge",
        questions: [{ id: "k1", options: ["A. Alpha", "B. Beta"], correct_answer: "B", skill_tag: "OS" }],
      },
      { question_type: "aptitude", questions: "not-json{{{" },
    ];
    const out = scoreStreamMcq(sets, { a1: "A. Alpha", a2: "A. Alpha", k1: "B. Beta" });
    expect(out.streamAptitudeScore).toBe(50);
    expect(out.streamAptitudeDetails?.byDifficulty).toMatchObject({
      easy: { correct: 1, total: 1, percentage: 100 },
      hard: { correct: 0, total: 1, percentage: 0 },
    });
    expect(out.knowledgeScore).toBe(100);
    expect(out.knowledgeDetails?.strongTopics).toEqual(["OS"]);
    expect(out.knowledgeDetails?.recommendation).toContain("Solid domain knowledge");
    expect(scoreStreamMcq([], {}).streamAptitudeScore).toBeNull();
  });

  it("builds aptitude insights from adaptive subtags, null without signals", () => {
    expect(buildAptitudeInsights(undefined, undefined, null)).toBeNull();
    const insights = buildAptitudeInsights(
      { logic: { accuracy: 80, total: 10 }, memory: { accuracy: 30, total: 10 } },
      undefined,
      null,
    );
    expect(insights).toMatchObject({ strongTopics: ["logic"], weakTopics: ["memory"] });
    expect(insights?.recommendation).toContain("memory");
  });
});

describe("college synthesis prompt (verbatim port)", () => {
  it("grounds the narrative in measured data with n/a degradation", () => {
    const { system, user } = buildCollegeSynthesisPrompt(
      { riasec_scores: { realistic: 90 }, riasec_code: "RIE" },
      { adaptive: undefined, aptitudeInsights: null },
    );
    expect(system).toContain("Do NOT recommend specific occupations");
    expect(user).toContain("RIASEC code: RIE");
    expect(user).toContain("Program / stream: Not specified");
    expect(user).toContain("overall n/a%");
  });
});

describe("college synthesis runner", () => {
  const policy = { models: ["m1"], maxTokens: 2500, temperature: 0.1, timeoutMs: 5000 };
  const input = {
    student: { riasec_scores: { realistic: 90 }, riasec_code: "RIE" },
    context: { adaptive: undefined, aptitudeInsights: null },
  };

  it("pins the source model chain", () => {
    expect(COLLEGE_SYNTHESIS_POLICY).toMatchObject({
      models: ["openai/gpt-4o-mini", "meta-llama/llama-3.3-70b-instruct"],
      maxTokens: 2500,
      temperature: 0.1,
    });
  });

  it("accepts valid and partial synthesis, rejects unvalidated shapes", async () => {
    const out = await runCollegeSynthesis(
      fakeTransport([{ text: JSON.stringify(validSynthesis()) }, { done: true }]),
      policy,
      meter(),
      input,
    );
    expect(out.employability?.overallReadiness).toBe("High");
    await expect(
      runCollegeSynthesis(fakeTransport([{ text: "garbage {{{" }, { done: true }]), policy, meter(), input),
    ).rejects.toMatchObject({ code: "INVALID_MODEL_OUTPUT" });
    await expect(
      runCollegeSynthesis(
        fakeTransport([{ text: JSON.stringify({ employability: { overallReadiness: "High" } }) }, { done: true }]),
        policy,
        meter(),
        input,
      ),
    ).rejects.toMatchObject({ code: "INVALID_MODEL_OUTPUT" });
    await expect(
      runCollegeSynthesis(
        fakeTransport([
          { text: JSON.stringify({ profileNarrative: "x", employability: { overallReadiness: "medium" } }) },
          { done: true },
        ]),
        policy,
        meter(),
        input,
      ),
    ).rejects.toMatchObject({ code: "INVALID_MODEL_OUTPUT" });
  });
});

describe("AnalysisWorkflow college branch", () => {
  const creds = { secret: "s", baseUrl: "https://sp.test", userId: "u-1" };
  const policy = { models: ["m1"], maxTokens: 8000, temperature: 0.1, timeoutMs: 5000 };
  const sessionId = "44444444-4444-4444-8444-444444444444";
  const attempt = {
    id: attemptId,
    learner_id: "l-1",
    grade_level: "college",
    stream_id: "btech-cs",
    adaptive_aptitude_session_id: sessionId,
    all_responses: { ...RESPONSES, "sq-1": "A. Options", "sq-2": "A. Options" },
    learner_context: { programName: "B.Tech CS", degreeLevel: "undergraduate" },
  };
  const streamSets = [
    {
      question_type: "aptitude",
      questions: [{ id: "sq-1", options: ["A. Options", "B. Choices"], correct_answer: "A", difficulty: "easy" }],
    },
    {
      question_type: "knowledge",
      questions: [{ id: "sq-2", options: ["A. Options", "B. Choices"], correct_answer: "B", skill_tag: "OS" }],
    },
  ];
  const adaptive = {
    session: { id: sessionId, questions_answered: 10, current_difficulty: "medium" },
    results: {
      aptitude_level: "High",
      confidence_tag: "Steady",
      tier: 1,
      total_questions: 10,
      total_correct: 8,
      overall_accuracy: 80,
      accuracy_by_difficulty: null,
      accuracy_by_subtag: { logic: { accuracy: 80, total: 10 }, memory: { accuracy: 30, total: 10 } },
      path_classification: null,
      average_response_time_ms: null,
    },
  };
  const careerFit = {
    clusters: [
      {
        title: "Data & Analytics Engineering",
        matchScore: 82,
        fit: "High",
        derivation: "d",
        description: "d",
        examples: ["Data Analyst"],
        whatYoullDo: "w",
        whyItFits: "w",
        evidence: { interest: "i", aptitude: "a", personality: "p", values: "v" },
        roles: { entry: [], mid: [] },
        domains: ["Data"],
        futureOutlook: "f",
        occupationIds: ["f2"],
      },
    ],
  };
  const depsFor = (transport: ReturnType<typeof fakeTransport>, proposed: unknown[]) => ({
    creds,
    transport,
    policy,
    meter: meter(),
    embedding: { embedText: async () => ({ embedding: new Array(1536).fill(0.01) }) },
    getAttemptFn: (async () => attempt) as never,
    getQuestionsFn: (async () => QUESTIONS) as never,
    getSectionsFn: (async () => SECTIONS) as never,
    getStreamQuestionSetsFn: (async () => streamSets) as never,
    getAdaptiveFn: (async () => adaptive) as never,
    runMatchingFn: (async () => careerFit) as never,
    submitProposalFn: (async (_c: unknown, input: unknown) => {
      proposed.push(input);
      return { attemptId, applied: true, duplicate: false, at: new Date(0).toISOString() };
    }) as never,
  });

  it("scores stream MCQ + adaptive, matches and proposes whole college attempts", async () => {
    const proposed: unknown[] = [];
    const out = await runAnalysisWorkflow(
      depsFor(fakeTransport([{ text: JSON.stringify(validSynthesis()) }, { done: true }]), proposed),
      { attemptId, gradeLevel: "college", operationId: "op-c1" },
    );
    expect(out.gradeLevel).toBe("college");
    if (out.gradeLevel !== "college") throw new Error("narrow");
    expect(out.scores.riasecCode).toBe("RIE");
    expect(out.scores.bigFive).toMatchObject({ openness: 4.5 });
    expect(out.scores.employability).toMatchObject({ SJT: 50 });
    expect(out.scores.streamAptitudeScore).toBe(100);
    expect(out.scores.knowledgeScore).toBe(0);
    expect(out.synthesis.employability?.overallReadiness).toBe("High");
    expect(out.careerFit.clusters).toHaveLength(1);
    expect(out.careerFit.clusters[0]?.fit).toBe("High");
    expect(proposed).toHaveLength(1);
    const proposal = proposed[0] as { report: { careerFit: unknown } };
    expect(proposal.report.careerFit).toBeDefined();
  });

  it("fails the run typed when matching fails, proposing nothing", async () => {
    const proposed: unknown[] = [];
    const deps = depsFor(fakeTransport([{ text: JSON.stringify(validSynthesis()) }, { done: true }]), proposed);
    await expect(
      runAnalysisWorkflow(
        {
          ...deps,
          runMatchingFn: (async () => {
            throw new WorkerError("DEPENDENCY_UNAVAILABLE", "No occupation candidates retrieved");
          }) as never,
        },
        { attemptId, gradeLevel: "college", operationId: "op-c9" },
      ),
    ).rejects.toMatchObject({ code: "DEPENDENCY_UNAVAILABLE" });
    expect(proposed).toHaveLength(0);
  });

  it("denies empty college scores and non-live grades without model spend", async () => {
    let spent = 0;
    const counting = {
      complete: async () => {
        spent += 1;
        throw new Error("must not spend");
      },
      stream: async function* () {},
    };
    await expect(
      runAnalysisWorkflow(
        {
          ...depsFor(counting as never, []),
          getAttemptFn: (async () => ({ ...attempt, all_responses: {} })) as never,
        },
        { attemptId, gradeLevel: "college", operationId: "op-c2" },
      ),
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });
    for (const grade of ["highschool", "higher_secondary", "after10", "after12"]) {
      await expect(
        runAnalysisWorkflow(depsFor(counting as never, []), { attemptId, gradeLevel: grade, operationId: "op-c3" }),
      ).rejects.toMatchObject({ code: "INVALID_INPUT" });
    }
    expect(spent).toBe(0);
  });

  it("keeps college analyze dormant at dispatch", async () => {
    const secret = "college-secret-min-32-chars-000000";
    const assertion = await signAssertion(secret, {
      issuer: "skillpassport",
      audience: "ai-api",
      action: "seniorEducator.analyze",
      userId: "u-3",
      product: "skillpassport",
      entitlements: ["career_ai"],
      issuedAt: 1_700_000_000_000,
      expiresAt: 1_700_000_060_000,
    });
    const stores = fakeStores();
    await expect(
      dispatchEducator(
        {
          execStore: stores.exec,
          budgetStore: stores.budget,
          rateStore: stores.rate,
          assertSecret: secret,
          newExecutionId: () => "exec-c",
          nowMs: () => 1_700_000_010_000,
          transport: fakeTransport([{ text: "must not spend" }, { done: true }]),
          traceId: () => "t-c",
          internalSecret: "internal",
          internalBaseUrl: "https://sp.test",
        },
        {
          contractVersion: "1",
          requestId: "r-c",
          operationId: "op-c",
          executionAssertion: assertion,
          actor: { actorId: "u-3", product: "skillpassport" },
          feature: "analyze",
          input: { attemptId, gradeLevel: "college" },
        },
      ),
    ).rejects.toMatchObject({ code: "FEATURE_ACCESS_DENIED" });
  });
});
