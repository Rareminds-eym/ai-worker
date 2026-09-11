import { CourseQuestionsOutputSchema } from "@rareminds-eym/ai-protocol";
import type { CourseQuestion, CourseQuestionsInput, CourseQuestionsOutput } from "@rareminds-eym/ai-protocol";
import { WorkerError } from "../../gateway/errors.js";
import type { Meter, ModelPolicy, ModelTransport } from "../../integrations/llm/client.js";
import { chatWithFallback } from "../../integrations/llm/runner.js";
import { buildCourseQuestionsMessages, maxTokensForCount } from "./prompts/skillpassport/course-questions-v1.js";

/**
 * Image-reference keywords, verbatim from `generateAssessment` in
 * SkillPassport `functions/api/question-generation/handlers/course-assessment.ts`.
 * Matching questions are filtered, never repaired.
 */
export const COURSE_IMAGE_KEYWORDS = [
  "graph", "chart", "table", "diagram", "image", "picture", "figure",
  "shown below", "shown above", "visual", "illustration", "drawing",
  "sketch", "photo", "photograph", "display", "depicts", "shows",
  "given figure", "following figure", "above figure", "below figure",
  "mirror image", "reflection", "rotate", "flip", "shape", "pattern",
  "look at", "observe", "see the", "view the", "refer to",
  "as shown", "as depicted", "as illustrated",
];

/** Normalize array-form or `{A,B,C,D}`-form options to a string[4], else null. */
export function normalizeOptions(options: unknown): string[] | null {
  if (Array.isArray(options)) {
    if (options.length !== 4) return null;
    const values = options.map((v) => String(v ?? "").trim());
    if (values.some((v) => v.length === 0)) return null;
    return values;
  }
  if (options && typeof options === "object") {
    const record = options as Record<string, unknown>;
    const values: string[] = [];
    for (const key of ["A", "B", "C", "D"]) {
      const value = record[key];
      if (typeof value !== "string" || value.trim().length === 0) return null;
      values.push(value.trim());
    }
    return values;
  }
  return null;
}

/**
 * Source-mirror validation filter (`generateAssessment` post-processing):
 * drop image-reference questions, drop duplicate/empty-option questions.
 * Pure and exported for unit tests.
 */
export function filterCourseQuestions(raw: unknown[]): Array<Record<string, unknown>> {
  const kept: Array<Record<string, unknown>> = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== "object") continue;
    const question = entry as Record<string, unknown>;
    const text = String(question.question ?? question.text ?? "").toLowerCase().trim();
    if (text.length === 0) continue;
    if (COURSE_IMAGE_KEYWORDS.some((keyword) => text.includes(keyword))) continue;
    const values = normalizeOptions(question.options);
    if (!values) continue;
    const unique = new Set(values.map((v) => v.toLowerCase()));
    if (unique.size < values.length) continue;
    kept.push({ ...question, options: values });
  }
  return kept;
}

/**
 * Source-mirror repair step: sequential numeric IDs, `correct_answer`
 * fallback to the first option, `estimated_time` defaults by difficulty,
 * option shuffle preserving the correct answer. The shuffle mirrors the
 * source (`sort(() => Math.random() - 0.5)`); `rand` is injectable so tests
 * stay deterministic. Pure and exported for unit tests.
 */
export function repairCourseQuestions(
  kept: Array<Record<string, unknown>>,
  rand: () => number = Math.random,
): CourseQuestion[] {
  return kept.map((entry, idx) => {
    const options = [...(entry.options as string[])].sort(() => rand() - 0.5);
    const rawAnswer = typeof entry.correct_answer === "string" && entry.correct_answer.trim().length > 0
      ? entry.correct_answer.trim()
      : typeof entry.correctAnswer === "string" && entry.correctAnswer.trim().length > 0
        ? entry.correctAnswer.trim()
        : options[0] ?? "";
    const difficulty = entry.difficulty === "medium" || entry.difficulty === "hard" ? entry.difficulty : "easy";
    const estimatedTime = typeof entry.estimated_time === "number" && Number.isFinite(entry.estimated_time)
      ? Math.max(0, Math.floor(entry.estimated_time))
      : difficulty === "easy"
        ? 50
        : difficulty === "medium"
          ? 80
          : 110;
    return {
      id: idx + 1,
      type: "mcq",
      difficulty,
      question: String(entry.question ?? entry.text ?? "").trim(),
      options,
      correct_answer: rawAnswer,
      skill_tag: typeof entry.skill_tag === "string" ? entry.skill_tag.slice(0, 256) : "",
      estimated_time: estimatedTime,
    } as CourseQuestion;
  });
}

/**
 * Bounded course-questions runner: prompt assembly, one bounded model call
 * with the source's scaled token cap, source-mirror validate/repair, strict
 * validation. Fewer valid questions than requested is a typed failure, never
 * padded — Pages owns the `generated_external_assessment` cache read at
 * cutover and retries or serves cache on failure.
 */
export async function runCourseQuestions(
  transport: ModelTransport,
  policy: ModelPolicy,
  meter: Meter,
  input: CourseQuestionsInput,
): Promise<CourseQuestionsOutput> {
  const count = input.questionCount ?? 10;
  const callPolicy: ModelPolicy = { ...policy, maxTokens: maxTokensForCount(count) };
  const outcome = await chatWithFallback(transport, callPolicy, buildCourseQuestionsMessages(input), meter);
  const stripped = outcome.text
    .replace(/```json\n?/gi, "")
    .replace(/```\n?/g, "")
    .trim();
  let data: unknown;
  try {
    data = JSON.parse(stripped) as unknown;
  } catch {
    throw new WorkerError("INVALID_MODEL_OUTPUT", "Course questions output was not valid JSON");
  }
  const raw = (data as { questions?: unknown }).questions ?? data;
  if (!Array.isArray(raw)) {
    throw new WorkerError("INVALID_MODEL_OUTPUT", "Expected array of questions from AI response");
  }
  const repaired = repairCourseQuestions(filterCourseQuestions(raw));
  if (repaired.length < count) {
    throw new WorkerError(
      "INVALID_MODEL_OUTPUT",
      `Course questions short: ${repaired.length}/${count} valid`,
    );
  }
  const checked = CourseQuestionsOutputSchema.safeParse({
    course: input.courseName,
    level: input.level,
    total_questions: repaired.length,
    questions: repaired,
  });
  if (!checked.success) {
    throw new WorkerError("INVALID_MODEL_OUTPUT", "Course questions failed schema validation");
  }
  const allAnswersPresent = checked.data.questions.every((q) =>
    q.options.some((o) => o.toLowerCase() === q.correct_answer.toLowerCase()),
  );
  if (!allAnswersPresent) {
    throw new WorkerError("INVALID_MODEL_OUTPUT", "Course question answer missing from options");
  }
  return checked.data;
}
