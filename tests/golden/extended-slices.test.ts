import { describe, expect, it } from "vitest";
import { openRouterTransport } from "../../src/integrations/llm/openRouterAdapter.js";
import type { Meter } from "../../src/integrations/llm/client.js";
import { OPENROUTER_API_URL, OPENROUTER_SITE_NAME, OPENROUTER_SITE_URL, POLICY } from "../../src/config/policy.js";
import { runTutorSuggestions } from "../../src/agents/senior-educator/tutor-suggestions.js";
import { runGrowthPlan } from "../../src/agents/senior-educator/growth-plan.js";
import { runCourseQuestions } from "../../src/agents/senior-educator/course-questions.js";
import { runGradeSubmission } from "../../src/agents/senior-educator/evaluation.js";
import { runSummarizeVideo } from "../../src/agents/senior-educator/summarize-video.js";

/**
 * Extended live-model goldens (Step-1 campaign). Same double gate as the
 * career harness: run ONLY with AI_GOLDEN_LIVE=1 plus an authorized
 * OPENROUTER_API_KEY. Small synthetic fixtures, cheap models, structural
 * assertions only — a successful runner return already proves strict
 * schema validity, so asserts check discriminant fields, never prose.
 */
const LIVE =
  process.env.AI_GOLDEN_LIVE === "1" && typeof process.env.OPENROUTER_API_KEY === "string";

const transport = () =>
  openRouterTransport(
    {
      apiKey: process.env.OPENROUTER_API_KEY ?? "",
      siteUrl: OPENROUTER_SITE_URL,
      siteName: OPENROUTER_SITE_NAME,
    },
    OPENROUTER_API_URL,
  );

const meter = (): Meter => ({ record: () => undefined });

const live = (key: string) => {
  const entry = POLICY[key];
  if (!entry) throw new Error(`Missing policy for ${key}`);
  return { models: entry.models, maxTokens: entry.maxOutputTokens, temperature: entry.temperature, timeoutMs: 60000 };
};

describe.skipIf(!LIVE)("extended slice goldens (live model)", () => {
  it("tutor-suggest returns 3-5 questions", async () => {
    const out = await runTutorSuggestions(transport(), live("seniorEducator.suggest"), meter(), {
      lessonTitle: "Fractions",
      moduleTitle: "Arithmetic",
      lessonContent: "A fraction is a part of a whole.",
    });
    expect(out.questions.length).toBeGreaterThanOrEqual(3);
    expect(out.questions.length).toBeLessThanOrEqual(5);
  }, 120000);

  it("growth-plan returns strengths and a timeline", async () => {
    const out = await runGrowthPlan(transport(), live("seniorEducator.growth-plan"), meter(), {
      roleName: "Nurse",
      capabilities: ["Care"],
      learnerRiasec: {},
    });
    expect(out.strengths.length).toBeGreaterThanOrEqual(1);
    expect(out.timeline.length).toBeGreaterThanOrEqual(1);
  }, 120000);

  it("generate-course returns exactly the requested count", async () => {
    const out = await runCourseQuestions(transport(), live("seniorEducator.generate-course"), meter(), {
      courseName: "Python Basics",
      level: "Beginner",
      questionCount: 2,
    });
    expect(out.questions).toHaveLength(2);
  }, 120000);

  it("grade-submission returns a validated decision", async () => {
    const out = await runGradeSubmission(transport(), live("seniorEducator.grade-submission"), meter(), {
      artifactId: "golden-1",
      artifactType: "final",
      passingScore: 60,
      totalScore: 100,
      questions: [{ id: "q1", title: "Report", description: "Q1", responseType: "text" }],
      answers: [{ questionId: "q1", textResponse: "Revenue was 100 and costs were 40." }],
      attemptNo: 1,
      evaluationContext: {},
    });
    expect(["pass", "revise_and_resubmit", "human_review"]).toContain(out.decision);
    expect(typeof out.overallScore).toBe("number");
  }, 180000);

  it("summarize-video returns summary, chapters and flagged outputs", async () => {
    const out = await runSummarizeVideo(transport(), live("seniorEducator.summarize-video"), meter(), {
      transcript: "Photosynthesis converts light to energy. ".repeat(20),
      segments: [
        { start: 0, text: "Welcome to photosynthesis." },
        { start: 125.5, text: "Chlorophyll captures light." },
        { start: 300, text: "Glucose is produced." },
      ],
      enableQuiz: true,
      enableFlashcards: true,
    });
    expect(out.summary.trim().length).toBeGreaterThan(0);
    expect(Array.isArray(out.chapters)).toBe(true);
    expect(Array.isArray(out.quotes)).toBe(true);
  }, 180000);
});
