import { StreamingAptitudeOutputSchema } from "@rareminds-eym/ai-protocol";
import type { AptitudeQuestion, StreamingAptitudeInput, StreamingAptitudeOutput } from "@rareminds-eym/ai-protocol";
import { WorkerError } from "../../gateway/errors.js";
import type { ChatMessage, Meter, ModelPolicy, ModelTransport } from "../../integrations/llm/client.js";
import { chatWithFallback } from "../../integrations/llm/runner.js";
import {
  buildStreamingBatchMessages,
  splitBatches,
  streamingCategoriesFor,
} from "./prompts/skillpassport/streaming-aptitude-v1.js";

/**
 * Long image-reference list from `handleStreamingAptitude` (course-style
 * list, not the refined aptitude list). Mirrored exactly.
 */
export const STREAMING_IMAGE_KEYWORDS = [
  "graph", "chart", "table", "diagram", "image", "picture", "figure",
  "shown below", "shown above", "visual", "illustration", "drawing",
  "sketch", "photo", "photograph", "display", "depicts", "shows",
  "given figure", "following figure", "above figure", "below figure",
  "mirror image", "reflection", "rotate", "flip", "shape", "pattern",
  "look at", "observe", "see the", "view the", "refer to",
  "as shown", "as depicted", "as illustrated",
];

/**
 * Source-mirror light validation: exact-text dedupe, image-reference drop,
 * options uniqueness + non-empty. Deliberately no similarity gate, no
 * answer-in-options check, no auto-correct, no options-shape check — the
 * source performs none of those here (locked by tests). Pure and exported
 * for unit tests.
 */
export function filterStreamingQuestions(raw: unknown[]): Array<Record<string, unknown>> {
  const seenTexts = new Set<string>();
  const kept: Array<Record<string, unknown>> = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== "object") continue;
    const question = entry as Record<string, unknown>;
    const questionText = String(question.question ?? question.text ?? "").toLowerCase().trim();
    if (!questionText || seenTexts.has(questionText)) continue;
    if (STREAMING_IMAGE_KEYWORDS.some((keyword) => questionText.includes(keyword))) continue;
    const options = question.options ?? {};
    const optionValues = Object.values(options).map((v) => String(v ?? "").toLowerCase().trim());
    const uniqueOptions = new Set(optionValues);
    if (uniqueOptions.size < optionValues.length) continue;
    if (optionValues.some((v) => !v || v.length === 0)) continue;
    seenTexts.add(questionText);
    kept.push(question);
  }
  return kept;
}

async function completeStreamingJson(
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
    throw new WorkerError("INVALID_MODEL_OUTPUT", "Streaming aptitude output was not valid JSON");
  }
  const raw = (data as { questions?: unknown }).questions ?? data;
  if (!Array.isArray(raw)) {
    throw new WorkerError("INVALID_MODEL_OUTPUT", "Expected array of questions from AI response");
  }
  return raw;
}

/**
 * Bounded streaming-aptitude runner: two category batches with per-batch
 * fresh validation state (source parity — duplicates across batches are not
 * filtered), token cap `batchTotal * 150 + 500`. No refill in the source:
 * short generations fail typed (never padded). Per-question UUID stamping,
 * SSE framing and the canonical save stay in Pages.
 */
export async function runStreamingAptitude(
  transport: ModelTransport,
  policy: ModelPolicy,
  meter: Meter,
  input: StreamingAptitudeInput,
): Promise<StreamingAptitudeOutput> {
  const categories = streamingCategoriesFor(input.gradeLevel);
  const totalQuestions = categories.reduce((sum, cat) => sum + cat.count, 0);
  const valid: Array<Record<string, unknown>> = [];
  for (const batchCategories of splitBatches(categories)) {
    const batchTotal = batchCategories.reduce((sum, cat) => sum + cat.count, 0);
    const raw = await completeStreamingJson(
      transport,
      policy,
      meter,
      buildStreamingBatchMessages(input, batchCategories, batchTotal),
      batchTotal * 150 + 500,
    );
    valid.push(...filterStreamingQuestions(raw));
  }
  if (valid.length < totalQuestions) {
    throw new WorkerError(
      "INVALID_MODEL_OUTPUT",
      `Streaming aptitude short: ${valid.length}/${totalQuestions} valid`,
    );
  }
  const trimmed = valid.slice(0, totalQuestions);
  const questions: AptitudeQuestion[] = trimmed.map((entry, idx) => ({
    id: idx + 1,
    category: typeof entry.category === "string" ? entry.category : "",
    type: typeof entry.type === "string" && entry.type.length > 0 ? entry.type : "mcq",
    difficulty: entry.difficulty === "medium" || entry.difficulty === "hard" ? entry.difficulty : "easy",
    question: String(entry.question ?? entry.text ?? "").trim(),
    options: (Array.isArray(entry.options) ? entry.options : Object.values(entry.options ?? {})).map((v) =>
      String(v ?? "").trim(),
    ),
    correct_answer: String(entry.correct_answer ?? entry.correctAnswer ?? "").trim(),
    skill_tag: typeof entry.skill_tag === "string" ? entry.skill_tag.slice(0, 256) : "",
    estimated_time:
      typeof entry.estimated_time === "number" && Number.isFinite(entry.estimated_time)
        ? Math.max(0, Math.floor(entry.estimated_time))
        : 0,
  }));
  const checked = StreamingAptitudeOutputSchema.safeParse({
    streamId: input.streamId,
    gradeLevel: input.gradeLevel ?? "",
    total_questions: questions.length,
    questions,
  });
  if (!checked.success) {
    throw new WorkerError("INVALID_MODEL_OUTPUT", "Streaming aptitude failed schema validation");
  }
  return checked.data;
}
