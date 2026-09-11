import { AptitudeQuestionsOutputSchema } from "@rareminds-eym/ai-protocol";
import type { AptitudeQuestion, AptitudeQuestionsInput, AptitudeQuestionsOutput } from "@rareminds-eym/ai-protocol";
import { WorkerError } from "../../gateway/errors.js";
import type { Meter, ModelPolicy, ModelTransport } from "../../integrations/llm/client.js";
import type { ChatMessage } from "../../integrations/llm/client.js";
import { chatWithFallback } from "../../integrations/llm/runner.js";
import {
  buildAptitudeBatchMessages,
  categoriesFor,
  splitBatches,
} from "./prompts/skillpassport/aptitude-questions-v1.js";
import type { AptitudeCategory } from "./prompts/skillpassport/aptitude-questions-v1.js";

/**
 * Levenshtein similarity, verbatim port of the helpers in SkillPassport
 * `functions/api/question-generation/handlers/career-aptitude.ts`. Pure and
 * exported for unit tests.
 */
export function levenshteinDistance(str1: string, str2: string): number {
  const matrix: number[][] = [];
  for (let i = 0; i <= str2.length; i++) {
    matrix[i] = [i];
  }
  for (let j = 0; j <= str1.length; j++) {
    matrix[0]![j] = j;
  }
  for (let i = 1; i <= str2.length; i++) {
    for (let j = 1; j <= str1.length; j++) {
      if (str2.charAt(i - 1) === str1.charAt(j - 1)) {
        matrix[i]![j] = matrix[i - 1]![j - 1]!;
      } else {
        matrix[i]![j] = Math.min(matrix[i - 1]![j - 1]! + 1, matrix[i]![j - 1]! + 1, matrix[i - 1]![j]! + 1);
      }
    }
  }
  return matrix[str2.length]![str1.length]!;
}

export function calculateSimilarity(str1: string, str2: string): number {
  const longer = str1.length > str2.length ? str1 : str2;
  const shorter = str1.length > str2.length ? str2 : str1;
  if (longer.length === 0) return 1.0;
  const editDistance = levenshteinDistance(longer, shorter);
  return (longer.length - editDistance) / longer.length;
}

/**
 * Refined image-reference list from the aptitude handler (shorter than the
 * course-assessment list — only explicit visual references). Mirrored
 * exactly, including the relaxed 0.95 similarity gate.
 */
export const APTITUDE_IMAGE_KEYWORDS = [
  "shown below", "shown above", "given figure", "following figure",
  "above figure", "below figure", "see the diagram", "see the image",
  "look at the diagram", "look at the image", "refer to the diagram",
  "refer to the image", "as depicted in the figure", "as shown in the figure",
  "observe the diagram", "observe the image",
];

/** Normalize array-form or `{A,B,C,D}`-form options (clerical allows 2). */
export function normalizeAptitudeOptions(options: unknown): string[] | null {
  if (Array.isArray(options)) {
    if (options.length < 2 || options.length > 4) return null;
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

export interface FilterState {
  seenTexts: Set<string>;
}

/** Resolve an `{A,B,C,D}`-form letter to its normalized array value. */
export function resolveLetterAnswer(letter: string, values: string[]): string | null {
  const idx = ["A", "B", "C", "D"].indexOf(letter);
  if (idx < 0 || idx >= values.length) return null;
  return values[idx] ?? null;
}

/**
 * Source-mirror validation filter: exact-duplicate drop, 0.95 similarity
 * drop, refined image-reference drop, options shape/uniqueness checks, and
 * the explanation-number auto-correct for `{A,B,C,D}`-form answers. Mutates
 * the question in place on auto-correct (source parity). Pure apart from
 * the shared `seenTexts` set, exported for unit tests.
 */
export function filterAptitudeQuestions(raw: unknown[], state?: FilterState): Array<Record<string, unknown>> {
  const seenTexts = state?.seenTexts ?? new Set<string>();
  const kept: Array<Record<string, unknown>> = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== "object") continue;
    let q = entry as Record<string, unknown>;
    const normalizedText = String(q.question ?? q.text ?? "").toLowerCase().trim();
    if (!normalizedText || seenTexts.has(normalizedText)) continue;
    let isSimilar = false;
    for (const seenText of seenTexts) {
      if (calculateSimilarity(normalizedText, seenText) > 0.95) {
        isSimilar = true;
        break;
      }
    }
    if (isSimilar) continue;
    if (APTITUDE_IMAGE_KEYWORDS.some((keyword) => normalizedText.includes(keyword))) continue;
    const values = normalizeAptitudeOptions(q.options);
    if (!values) continue;
    const uniqueOptions = new Set(values.map((v) => v.toLowerCase()));
    if (uniqueOptions.size < values.length) continue;
    const correctAnswer = String(q.correct_answer ?? q.correctAnswer ?? "").trim().toUpperCase();
    if (Array.isArray(q.options)) {
      const answerExists = values.some((opt) => opt.toLowerCase() === correctAnswer.toLowerCase());
      if (!answerExists) continue;
      q = { ...q, correct_answer: values.find((opt) => opt.toLowerCase() === correctAnswer.toLowerCase()) ?? correctAnswer };
    } else {
      if (!["A", "B", "C", "D"].includes(correctAnswer)) continue;
      const correctAnswerValue = (q.options as Record<string, unknown>)[correctAnswer];
      if (typeof correctAnswerValue !== "string" || correctAnswerValue.trim().length === 0) continue;
      // AUTO-CORRECT: explanation numbers may point at a different option.
      const explanation = typeof q.explanation === "string" ? q.explanation : "";
      const explanationNumbers = explanation.match(/=\s*(\d+\.?\d*)/g);
      if (explanationNumbers && explanationNumbers.length > 0) {
        const last = explanationNumbers[explanationNumbers.length - 1] ?? "";
        const explanationNum = parseFloat(last.replace(/[=\s]/g, ""));
        if (!Number.isNaN(explanationNum)) {
          let bestMatchOption: string | null = null;
          let bestMatchDiff = Infinity;
          for (const [optKey, optVal] of Object.entries(q.options as Record<string, unknown>)) {
            const optNumbers = String(optVal).match(/\d+\.?\d*/g);
            if (optNumbers && optNumbers.length > 0) {
              const optNum = parseFloat(optNumbers[0] ?? "");
              if (!Number.isNaN(optNum)) {
                const diff = Math.abs(explanationNum - optNum);
                if (diff < bestMatchDiff) {
                  bestMatchDiff = diff;
                  bestMatchOption = optKey;
                }
              }
            }
          }
          if (bestMatchOption && bestMatchOption !== correctAnswer && bestMatchDiff <= 1) {
            q.correct_answer = bestMatchOption;
            q.correctAnswer = bestMatchOption;
          }
        }
      }
      // Output contract carries array options + the answer *value*: resolve
      // the (possibly auto-corrected) letter to its normalized value.
      const resolvedLetter = String(q.correct_answer ?? q.correctAnswer ?? "").trim().toUpperCase();
      const resolvedValue = resolveLetterAnswer(resolvedLetter, values);
      if (!resolvedValue) continue;
      q = { ...q, correct_answer: resolvedValue };
    }
    seenTexts.add(normalizedText);
    kept.push({ ...q, options: values });
  }
  return kept;
}

/**
 * Lighter refill validation, mirroring the source's additional-batch loop:
 * exact-text dedupe against the shared set, image-reference drop, options
 * shape + uniqueness only (no similarity gate, no auto-correct).
 */
export function filterRefillQuestions(raw: unknown[], seenTexts: Set<string>): Array<Record<string, unknown>> {
  const kept: Array<Record<string, unknown>> = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== "object") continue;
    const q = entry as Record<string, unknown>;
    const normalizedText = String(q.question ?? q.text ?? "").toLowerCase().trim();
    if (!normalizedText || seenTexts.has(normalizedText)) continue;
    if (APTITUDE_IMAGE_KEYWORDS.some((keyword) => normalizedText.includes(keyword))) continue;
    const values = normalizeAptitudeOptions(q.options);
    if (!values) continue;
    const uniqueOptions = new Set(values.map((v) => v.toLowerCase()));
    if (uniqueOptions.size !== values.length) continue;
    // Array-form answers must be values; object-form letters resolve to values.
    let answer = String(q.correct_answer ?? q.correctAnswer ?? "").trim();
    if (!Array.isArray(q.options)) {
      const letter = answer.toUpperCase();
      if (!["A", "B", "C", "D"].includes(letter)) continue;
      const resolved = resolveLetterAnswer(letter, values);
      if (!resolved) continue;
      answer = resolved;
    } else if (!values.some((opt) => opt.toLowerCase() === answer.toLowerCase())) {
      continue;
    }
    seenTexts.add(normalizedText);
    kept.push({ ...q, correct_answer: answer, options: values });
  }
  return kept;
}

/** Sequential numeric IDs (source parity — Pages stamps UUIDs at cutover). */
export function finalizeAptitudeQuestions(
  kept: Array<Record<string, unknown>>,
  startId: number,
): AptitudeQuestion[] {
  return kept.map((entry, idx) => {
    const difficulty =
      entry.difficulty === "medium" || entry.difficulty === "hard" ? entry.difficulty : "easy";
    const repaired: Record<string, unknown> = {
      id: startId + idx,
      category: typeof entry.category === "string" ? entry.category : "",
      type: typeof entry.type === "string" && entry.type.length > 0 ? entry.type : "mcq",
      difficulty,
      question: String(entry.question ?? entry.text ?? "").trim(),
      options: entry.options,
      correct_answer: String(entry.correct_answer ?? entry.correctAnswer ?? "").trim(),
      skill_tag: typeof entry.skill_tag === "string" ? entry.skill_tag.slice(0, 256) : "",
      // No invented defaults: the aptitude source keeps the model value and
      // leaves it absent otherwise (schema default 0 applies downstream).
      estimated_time:
        typeof entry.estimated_time === "number" && Number.isFinite(entry.estimated_time)
          ? Math.max(0, Math.floor(entry.estimated_time))
          : 0,
    };
    if (typeof entry.subject === "string" && entry.subject.length > 0) {
      repaired.subject = entry.subject.slice(0, 128);
    }
    return repaired as AptitudeQuestion;
  });
}

async function completeJson(
  transport: ModelTransport,
  policy: ModelPolicy,
  meter: Meter,
  messages: ChatMessage[],
  maxTokens: number,
): Promise<unknown[]> {
  const outcome = await chatWithFallback(transport, { ...policy, maxTokens }, messages, meter);
  const stripped = outcome.text
    .replace(/```json\n?/gi, "")
    .replace(/```\n?/g, "")
    .trim();
  let data: unknown;
  try {
    data = JSON.parse(stripped) as unknown;
  } catch {
    throw new WorkerError("INVALID_MODEL_OUTPUT", "Aptitude questions output was not valid JSON");
  }
  const raw = (data as { questions?: unknown }).questions ?? data;
  if (!Array.isArray(raw)) {
    throw new WorkerError("INVALID_MODEL_OUTPUT", "Expected array of questions from AI response");
  }
  return raw;
}

/**
 * Bounded aptitude runner: two category batches (one model call each, token
 * cap `batchTotal * 150 + 500` per the source), shared-set validation, one
 * bounded refill with a 50% buffer distributed over short categories, then a
 * typed failure if still short. Cache/canonical logic stays in Pages.
 */
export async function runAptitudeQuestions(
  transport: ModelTransport,
  policy: ModelPolicy,
  meter: Meter,
  input: AptitudeQuestionsInput,
): Promise<AptitudeQuestionsOutput> {
  const categories = categoriesFor(input.gradeLevel);
  const totalQuestions = categories.reduce((sum, cat) => sum + cat.count, 0);
  const batches = splitBatches(categories);
  const seenTexts = new Set<string>();
  const valid: Array<Record<string, unknown>> = [];
  for (const batchCategories of batches) {
    const batchTotal = batchCategories.reduce((sum, cat) => sum + cat.count, 0);
    const raw = await completeJson(
      transport,
      policy,
      meter,
      buildAptitudeBatchMessages(input, batchCategories, batchTotal),
      batchTotal * 150 + 500,
    );
    valid.push(...filterAptitudeQuestions(raw, { seenTexts }));
  }
  if (valid.length < totalQuestions) {
    const needed = totalQuestions - valid.length;
    const categoryCounts = new Map<string, number>();
    for (const q of valid) {
      const cat = typeof q.category === "string" ? q.category : "unknown";
      categoryCounts.set(cat, (categoryCounts.get(cat) ?? 0) + 1);
    }
    const shortCategories: AptitudeCategory[] = [];
    let totalShortage = 0;
    for (const category of categories) {
      const current = categoryCounts.get(category.id) ?? 0;
      if (current < category.count) {
        const shortage = category.count - current;
        shortCategories.push({ ...category, count: shortage });
        totalShortage += shortage;
      }
    }
    if (shortCategories.length > 0) {
      const requestAmount = Math.ceil(needed * 1.5);
      for (const cat of shortCategories) {
        cat.count = Math.ceil((cat.count / totalShortage) * requestAmount);
      }
      const refillTotal = shortCategories.reduce((sum, cat) => sum + cat.count, 0);
      const raw = await completeJson(
        transport,
        policy,
        meter,
        buildAptitudeBatchMessages(input, shortCategories, refillTotal),
        requestAmount * 150 + 500,
      );
      for (const q of filterRefillQuestions(raw, seenTexts)) {
        if (valid.length >= totalQuestions) break;
        valid.push(q);
      }
    }
  }
  if (valid.length < totalQuestions) {
    throw new WorkerError(
      "INVALID_MODEL_OUTPUT",
      `Aptitude questions short: ${valid.length}/${totalQuestions} valid`,
    );
  }
  const trimmed = valid.slice(0, totalQuestions);
  const checked = AptitudeQuestionsOutputSchema.safeParse({
    streamId: input.streamId,
    gradeLevel: input.gradeLevel ?? "",
    total_questions: trimmed.length,
    questions: finalizeAptitudeQuestions(trimmed, 1),
  });
  if (!checked.success) {
    throw new WorkerError("INVALID_MODEL_OUTPUT", "Aptitude questions failed schema validation");
  }
  const allAnswersPresent = checked.data.questions.every((q) =>
    q.options.some((o) => o.toLowerCase() === q.correct_answer.toLowerCase()),
  );
  if (!allAnswersPresent) {
    throw new WorkerError("INVALID_MODEL_OUTPUT", "Aptitude question answer missing from options");
  }
  return checked.data;
}
