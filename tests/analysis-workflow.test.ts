import { describe, expect, it } from "vitest";
import {
  getCapabilityStatusLabel,
  hasValidScores,
  scoreMiddleSchool,
} from "../src/domain/middleSchoolScoring.js";
import {
  runMiddleSchoolNarrative,
  validateMiddleSchoolReports,
} from "../src/agents/senior-educator/analyze.js";
import { runAnalysisWorkflow } from "../src/workflows/analysis.js";
import { POLICY } from "../src/config/policy.js";
import type { MiddleSchoolReports } from "@rareminds-eym/ai-protocol";
import { dispatchEducator } from "../src/gateway/dispatchEducator.js";
import { signAssertion } from "../src/security/executionAuth.js";
import { fakeStores, fakeTransport } from "./fakes.js";
import type { Meter } from "../src/integrations/llm/client.js";

const meter = (): Meter => ({ record: () => undefined });

const CAPABILITIES = [
  "Self / EQ",
  "Social / SQ",
  "Thinking & Problem Solving",
  "Communication",
  "Digital & AI Literacy",
  "Execution & Independence",
  "Exposure & Career Awareness",
  "Portfolio & Evidence",
];

function validReports(): MiddleSchoolReports {
  const capability_insights: Record<string, { insight: string; next_step: string }> = {};
  for (const cap of CAPABILITIES) {
    capability_insights[cap] = { insight: `Insight for ${cap}.`, next_step: `Next step for ${cap}.` };
  }
  return {
    character_strengths_descriptions: [{ label: "Curious", description: "You love to learn new things.", tag: "Love Learning" }],
    capability_insights: capability_insights as MiddleSchoolReports["capability_insights"],
    assessmentReport: "A friendly educator summary.",
    mission_recommendations: [
      {
        priority: 1,
        mission_name: "Maker mission",
        capability_target: "Thinking & Problem Solving",
        why_recommended: "Matches strong interest.",
        difficulty: "Beginner",
        estimated_duration_days: 7,
      },
    ],
    my_interest_worlds: [{ worldName: "Technology & Making", evidenceSummary: "Explored building activities." }],
    explorer_insights: {
      exploredWorlds: [
        {
          worldName: "Technology & Making",
          icon: "laptop",
          whyThisWorld: "High interest.",
          evidenceFromGrowth: "Built projects.",
          whatItMeans: "Enjoys making.",
          nextStep: "Try a new build.",
        },
      ],
      toExploreWorlds: [],
    },
    thinking_styles: [
      { title: "Pattern Recognition", description: "You spot connections well.", icon: "BrainCircuit" },
      { title: "Problem Solving", description: "You work through problems.", icon: "Lightbulb" },
      { title: "Visual Thinking", description: "You imagine ideas clearly.", icon: "Sparkles" },
      { title: "Decision Making", description: "You weigh choices.", icon: "BarChart3" },
    ],
  };
}

describe("middle-school scoring domain", () => {
  it("maps status labels on the shared scale", () => {
    expect(getCapabilityStatusLabel(0)).toBe("Not Yet Evidenced");
    expect(getCapabilityStatusLabel(1.5)).toBe("Starting");
    expect(getCapabilityStatusLabel(2.5)).toBe("Practicing");
    expect(getCapabilityStatusLabel(3.5)).toBe("Growing");
    expect(getCapabilityStatusLabel(4)).toBe("Confident");
    expect(getCapabilityStatusLabel(4.8)).toBe("Ready for Next Level");
  });

  it("aggregates the capability wheel with per-section scales", () => {
    const out = scoreMiddleSchool(
      { "q-1": 4, "q-2": 2 },
      [
        { id: "q-1", section_id: "s-1", metadata: { strength_type: "Curiosity", capability_area: "Self / EQ" }, question_type: "rating", question_text: "Q1" },
        { id: "q-2", section_id: "s-2", metadata: { strength_type: "Focus", capability_area: "Self / EQ" }, question_type: "rating", question_text: "Q2" },
      ],
      [
        { id: "s-1", name: "middle_strengths_character", response_scale: [{ value: 1 }, { value: 5 }] },
        { id: "s-2", name: "exposure_index", response_scale: [{ value: 0 }, { value: 4 }] },
      ],
    );
    // total 6 / max 9 = 66.67% -> 3.33 / Growing
    expect(out.capabilityScores).toHaveLength(1);
    expect(out.capabilityScores[0]).toMatchObject({ capability_area: "Self / EQ", raw_score: 6, max_score: 9 });
    expect(out.capabilityScores[0]?.status).toBe("Growing");
    expect(out.strengthScores).toHaveLength(2);
    expect(hasValidScores(out.strengthScores, out.capabilityScores)).toBe(true);
  });

  it("groups growth-map sections and extracts learning prefs + reflections", () => {
    const out = scoreMiddleSchool(
      { "q-i": 5, "q-lp": 3, "q-t": "I like robots" },
      [
        { id: "q-i", section_id: "s-i", metadata: { strength_type: "Robots", capability_area: "Exposure & Career Awareness", mission_trigger: "Maker mission" }, question_type: "rating", question_text: "QI" },
        { id: "q-lp", section_id: "s-lp", metadata: { strength_type: "Hands-on" }, question_type: "rating", question_text: "QLP" },
        { id: "q-t", section_id: "s-i", metadata: {}, question_type: "text", question_text: "Why?" },
      ],
      [
        { id: "s-i", name: "middle_interest_discovery" },
        { id: "s-lp", name: "middle_learning_preferences" },
      ],
    );
    expect(out.growthMap.interest_worlds).toHaveLength(1);
    expect(out.growthMap.recommended_missions[0]).toMatchObject({ title: "Maker mission", interest: "Robots" });
    expect(out.learningPreferences).toEqual({ "q-lp": 3 });
    expect(out.reflections).toEqual([{ question: "Why?", answer: "I like robots" }]);
  });

  it("fails validation on empty data", () => {
    const out = scoreMiddleSchool({}, [], []);
    expect(hasValidScores(out.strengthScores, out.capabilityScores)).toBe(false);
  });
});

describe("middle-school narrator", () => {
  const policy = { models: ["m1"], maxTokens: 8000, temperature: 0.1, timeoutMs: 5000 };

  it("accepts valid reports and enforces explorer coverage", async () => {
    const reports = validReports();
    expect(validateMiddleSchoolReports(reports, { explored: [], to_explore: [] })).toBe(true);
    const out = await runMiddleSchoolNarrative(
      fakeTransport([{ text: JSON.stringify(reports) }, { done: true }]),
      policy,
      meter(),
      {
        growthMap: {
          interest_worlds: [],
          character_strengths: [],
          self_social: { self_eq: [], social_sq: [] },
          explorer_map: { explored: [], to_explore: [] },
          capability_wheel: [],
          what_i_have: [],
          what_i_need_next: [],
          recommended_missions: [],
        },
      },
    );
    expect(out.assessmentReport).toBe("A friendly educator summary.");
  });

  it("retries once then fails typed on garbage", async () => {
    await expect(
      runMiddleSchoolNarrative(fakeTransport([{ text: "nope {{{" }, { done: true }]), policy, meter(), {
        growthMap: {
          interest_worlds: [],
          character_strengths: [],
          self_social: { self_eq: [], social_sq: [] },
          explorer_map: { explored: [], to_explore: [] },
          capability_wheel: [],
          what_i_have: [],
          what_i_need_next: [],
          recommended_missions: [],
        },
      }),
    ).rejects.toMatchObject({ code: "INVALID_MODEL_OUTPUT" });
  });

  it("rejects reports that skip explorer worlds", () => {
    const reports = validReports();
    expect(
      validateMiddleSchoolReports(reports, {
        explored: [{ label: "Missing World", score: 5, max: 5, percentage: 100, score_out_of_5: 5, status: "Confident", capability_area: null, mission_trigger: null }],
        to_explore: [],
      }),
    ).toBe(false);
  });
});

describe("AnalysisWorkflow", () => {
  const attemptId = "11111111-1111-4111-8111-111111111111";
  const policy = {
    models: POLICY["seniorEducator.analyze"]?.models ?? ["m1"],
    maxTokens: POLICY["seniorEducator.analyze"]?.maxOutputTokens ?? 8000,
    temperature: POLICY["seniorEducator.analyze"]?.temperature ?? 0.1,
    timeoutMs: 5000,
  };
  const creds = { secret: "s", baseUrl: "https://sp.test", userId: "u-1" };
  const attempt = {
    id: attemptId,
    learner_id: "l-1",
    grade_level: "middle",
    stream_id: null,
    adaptive_aptitude_session_id: null,
    all_responses: { "q-1": 4 },
  };
  const questions = [
    { id: "q-1", section_id: null, category_mapping: null, metadata: { strength_type: "Curiosity", capability_area: "Self / EQ" }, question_type: "rating", question_text: "Q1" },
  ];

  it("pins the analyze model policy to the source report config", () => {
    expect(POLICY["seniorEducator.analyze"]).toMatchObject({
      models: ["openai/gpt-4o-mini", "google/gemini-2.0-flash-001"],
      maxOutputTokens: 8000,
      temperature: 0.1,
    });
  });

  it("scores, narrates, validates and proposes middle-school attempts", async () => {
    const proposed: unknown[] = [];
    const out = await runAnalysisWorkflow(
      {
        creds,
        transport: fakeTransport([{ text: JSON.stringify(validReports()) }, { done: true }]),
        policy,
        meter: meter(),
        getAttemptFn: (async () => attempt) as never,
        getQuestionsFn: (async () => questions) as never,
        submitProposalFn: (async (_c: unknown, input: unknown) => {
          proposed.push(input);
          return { attemptId, applied: true, duplicate: false, at: new Date(0).toISOString() };
        }) as never,
      },
      { attemptId, gradeLevel: "middle", operationId: "op-1" },
    );
    expect(out.gradeLevel).toBe("middle");
    expect(out.capabilityWheel).toHaveLength(1);
    expect(out.reports.assessmentReport).toBe("A friendly educator summary.");
    expect(proposed).toHaveLength(1);
  });

  it("loads adaptive results for the linked session when present", async () => {
    const sessionId = "33333333-3333-4333-8333-333333333333";
    let adaptiveCalls = 0;
    const proposed: unknown[] = [];
    const out = await runAnalysisWorkflow(
      {
        creds,
        transport: fakeTransport([{ text: JSON.stringify(validReports()) }, { done: true }]),
        policy,
        meter: meter(),
        getAttemptFn: (async () => ({ ...attempt, adaptive_aptitude_session_id: sessionId })) as never,
        getQuestionsFn: (async () => questions) as never,
        getAdaptiveFn: (async () => {
          adaptiveCalls += 1;
          return {
            session: { id: sessionId, questions_answered: 10, current_difficulty: "medium" },
            results: {
              aptitude_level: "High",
              confidence_tag: "Steady",
              tier: 1,
              total_questions: 10,
              total_correct: 8,
              overall_accuracy: 80,
              accuracy_by_difficulty: null,
              accuracy_by_subtag: { logic: { accuracy: 80, total: 10 } },
              path_classification: null,
              average_response_time_ms: null,
            },
          };
        }) as never,
        submitProposalFn: (async (_c: unknown, input: unknown) => {
          proposed.push(input);
          return { attemptId, applied: true, duplicate: false, at: new Date(0).toISOString() };
        }) as never,
      },
      { attemptId, gradeLevel: "middle", operationId: "op-ad" },
    );
    expect(out.gradeLevel).toBe("middle");
    expect(adaptiveCalls).toBe(1);
    expect(proposed).toHaveLength(1);
  });

  it.skip("denies the analyze dispatch pre-spend while dormant", async () => {
    const secret = "analyze-secret-min-32-chars-000000";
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
          newExecutionId: () => "exec-a",
          nowMs: () => 1_700_000_010_000,
          transport: fakeTransport([{ text: "must not spend" }, { done: true }]),
          traceId: () => "t-a",
          internalSecret: "internal",
          internalBaseUrl: "https://sp.test",
        },
        {
          contractVersion: "1",
          requestId: "r-a",
          operationId: "op-a",
          executionAssertion: assertion,
          actor: { actorId: "u-3", product: "skillpassport" },
          feature: "analyze",
          input: { attemptId, gradeLevel: "middle" },
        },
      ),
    ).rejects.toMatchObject({ code: "FEATURE_ACCESS_DENIED" });
  });

  it("denies non-live grades and empty attempts without model spend", async () => {
    let spent = 0;
    const counting = { complete: async () => { spent += 1; throw new Error("must not spend"); }, stream: async function* () {} };
    // College is a live grade since the college slice; legacy-only grades stay denied.
    for (const gradeLevel of ["highschool", "higher_secondary", "after10", "after12"]) {
      await expect(
        runAnalysisWorkflow(
          { creds, transport: counting as never, policy, meter: meter() },
          { attemptId, gradeLevel, operationId: "op-2" },
        ),
      ).rejects.toMatchObject({ code: "INVALID_INPUT" });
    }
    expect(spent).toBe(0);
    await expect(
      runAnalysisWorkflow(
        {
          creds,
          transport: counting as never,
          policy,
          meter: meter(),
          getAttemptFn: (async () => ({ ...attempt, all_responses: {} })) as never,
        },
        { attemptId, gradeLevel: "middle", operationId: "op-3" },
      ),
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });
    expect(spent).toBe(0);
  });
});
