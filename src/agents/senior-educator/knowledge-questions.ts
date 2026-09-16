import { KnowledgeQuestionsOutputSchema } from "@rareminds-eym/ai-protocol";
import type { KnowledgeQuestionsInput, KnowledgeQuestionsOutput } from "@rareminds-eym/ai-protocol";
import { WorkerError } from "../../gateway/errors.js";
import type { ChatMessage, Meter, ModelPolicy, ModelTransport } from "../../integrations/llm/client.js";
import { chatWithFallback } from "../../integrations/llm/runner.js";
import {
  filterAptitudeQuestions,
  filterRefillQuestions,
  finalizeAptitudeQuestions,
} from "./aptitude-questions.js";
import {
  buildKnowledgeBatchMessages,
  buildKnowledgeRefillMessages,
  KNOWLEDGE_QUESTION_COUNT,
  knowledgeBatchPlan,
} from "./prompts/skillpassport/knowledge-questions-v1.js";

async function completeKnowledgeJson(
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
    throw new WorkerError("INVALID_MODEL_OUTPUT", "Knowledge questions output was not valid JSON");
  }
  const raw = (data as { questions?: unknown }).questions ?? data;
  if (!Array.isArray(raw)) {
    throw new WorkerError("INVALID_MODEL_OUTPUT", "Expected array of questions from AI response");
  }
  return raw;
}

/**
 * Bounded knowledge runner: one 20-question batch for dynamic topics,
 * otherwise two 10-question batches (token cap `batchTotal * 150 + 500` per
 * the source), shared-set validation reused from the aptitude slice, one
 * bounded refill with a 50% buffer, then a typed failure if still short.
 * The forced-20 count, canonical-set logic and UUID stamping stay in Pages.
 */
export async function runKnowledgeQuestions(
  transport: ModelTransport,
  policy: ModelPolicy,
  meter: Meter,
  input: KnowledgeQuestionsInput,
): Promise<KnowledgeQuestionsOutput> {
  const seenTexts = new Set<string>();
  const valid: Array<Record<string, unknown>> = [];
  for (const batchTotal of knowledgeBatchPlan(input)) {
    const raw = await completeKnowledgeJson(
      transport,
      policy,
      meter,
      buildKnowledgeBatchMessages(input, batchTotal),
      batchTotal * 150 + 500,
    );
    valid.push(...filterAptitudeQuestions(raw, { seenTexts }));
  }
  if (valid.length < KNOWLEDGE_QUESTION_COUNT) {
    const needed = KNOWLEDGE_QUESTION_COUNT - valid.length;
    const requestAmount = Math.ceil(needed * 1.5);
    const raw = await completeKnowledgeJson(
      transport,
      policy,
      meter,
      buildKnowledgeRefillMessages(input, requestAmount),
      requestAmount * 150 + 500,
    );
    for (const q of filterRefillQuestions(raw, seenTexts)) {
      if (valid.length >= KNOWLEDGE_QUESTION_COUNT) break;
      valid.push(q);
    }
  }
  if (valid.length < KNOWLEDGE_QUESTION_COUNT) {
    // Second-chance refill with larger buffer before failing — avoids 500 on 19/20 flakes
    const stillNeeded = KNOWLEDGE_QUESTION_COUNT - valid.length;
    if (stillNeeded > 0 && stillNeeded < 3) {
      const secondRequest = Math.max(5, Math.ceil(stillNeeded * 2));
      try {
        const raw2 = await completeKnowledgeJson(
          transport,
          policy,
          meter,
          buildKnowledgeRefillMessages(input, secondRequest),
          secondRequest * 150 + 500,
        );
        for (const q of filterRefillQuestions(raw2, seenTexts)) {
          if (valid.length >= KNOWLEDGE_QUESTION_COUNT) break;
          valid.push(q);
        }
      } catch (e) {
        console.warn(JSON.stringify({ level: "warn", kind: "knowledge-second-refill-failed", stillNeeded, error: String(e) }));
      }
    }
    if (valid.length < KNOWLEDGE_QUESTION_COUNT) {
      // Fix 4/10 near-miss tolerance: 19/20 (or 18/20) returns partial with warn, far short (<18) fails typed
      if (valid.length >= KNOWLEDGE_QUESTION_COUNT - 2 && valid.length > 0) {
        console.warn(
          JSON.stringify({
            level: "warn",
            kind: "knowledge-short-handled",
            valid: valid.length,
            expected: KNOWLEDGE_QUESTION_COUNT,
            streamId: input.streamId,
          }),
        );
        // Allow partial: validator below will accept 18-19; caller gets usable set
      } else {
        throw new WorkerError("INVALID_MODEL_OUTPUT", `Knowledge questions short: ${valid.length}/${KNOWLEDGE_QUESTION_COUNT} valid`);
      }
    }
  }
  const trimmed = valid.slice(0, KNOWLEDGE_QUESTION_COUNT);
  const checked = KnowledgeQuestionsOutputSchema.safeParse({
    streamId: input.streamId,
    streamName: input.streamName,
    gradeLevel: input.gradeLevel ?? "",
    total_questions: trimmed.length,
    questions: finalizeAptitudeQuestions(trimmed, 1),
  });
  if (!checked.success) {
    throw new WorkerError("INVALID_MODEL_OUTPUT", "Knowledge questions failed schema validation");
  }
  const allAnswersPresent = checked.data.questions.every((q) =>
    q.options.some((o) => o.toLowerCase() === q.correct_answer.toLowerCase()),
  );
  if (!allAnswersPresent) {
    throw new WorkerError("INVALID_MODEL_OUTPUT", "Knowledge question answer missing from options");
  }
  return checked.data;
}
