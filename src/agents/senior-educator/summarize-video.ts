import {
  NotableQuoteSchema,
  SummarizeVideoOutputSchema,
  VideoChapterSchema,
  VideoFlashcardSchema,
  VideoQuizQuestionSchema,
} from "@rareminds-eym/ai-protocol";
import type {
  NotableQuote,
  SummarizeVideoInput,
  SummarizeVideoOutput,
  VideoChapter,
  VideoFlashcard,
  VideoQuizQuestion,
} from "@rareminds-eym/ai-protocol";
import type { ChatMessage, Meter, ModelPolicy, ModelTransport } from "../../integrations/llm/client.js";
import { chatWithFallback } from "../../integrations/llm/runner.js";
import {
  buildFlashcardsMessages,
  buildNotableQuotesMessages,
  buildQuizQuestionsMessages,
  buildVideoSummaryMessages,
} from "./prompts/video-v1.js";
import { platformMessages, renderPlatformTemplate } from '../../prompts/platform.js';
import { WorkerError } from '../../gateway/errors.js';

/**
 * Parse one model response to JSON, returning undefined on any failure.
 * The source uses `repairAndParseJSON(content, true)`; the worker strips
 * fences and parses strictly — unparseable output degrades to the empty
 * fallback, never a typed failure (source parity).
 */
function tryParseObject(text: string): Record<string, unknown> | undefined {
  const stripped = text
    .replace(/```json\n?/gi, "")
    .replace(/```\n?/g, "")
    .trim();
  try {
    const data: unknown = JSON.parse(stripped) as unknown;
    if (data && typeof data === "object" && !Array.isArray(data)) {
      return data as Record<string, unknown>;
    }
  } catch {
    // Degrade below.
  }
  return undefined;
}

/** Keep only items passing the schema (degradation-shaped, never throws). */
function filterValid<T>(items: unknown, schema: { safeParse: (v: unknown) => { success: boolean; data?: T } }): T[] {
  if (!Array.isArray(items)) return [];
  const kept: T[] = [];
  for (const item of items) {
    const checked = schema.safeParse(item);
    if (checked.success && checked.data !== undefined) kept.push(checked.data);
  }
  return kept;
}

async function completeJson(
  transport: ModelTransport,
  policy: ModelPolicy,
  meter: Meter,
  messages: ChatMessage[],
  maxTokens: number,
): Promise<Record<string, unknown> | undefined> {
  try {
    const outcome = await chatWithFallback(transport, { ...policy, maxTokens: Math.min(policy.maxTokens, maxTokens) }, messages, meter);
    return tryParseObject(outcome.text);
  } catch (error) {
    // Admission/accounting decisions must survive optional-output degradation.
    // Retrying a decided denial can duplicate spend or hide an exhausted root.
    if (error instanceof WorkerError && !['DEPENDENCY_UNAVAILABLE', 'DOWNSTREAM_TIMEOUT', 'INVALID_MODEL_OUTPUT'].includes(error.code)) throw error;
    return undefined;
  }
}

/**
 * Bounded summarize-video runner. Mirrors the source orchestration in
 * `ai-video-summarizer.ts`: summary first (quiz/flashcards consume it),
 * then quotes + quiz + flashcards in parallel. Every piece degrades to its
 * empty fallback on transport/parse/validation failure. Decided admission or
 * accounting failures propagate (each generator otherwise mirrors Pages,
 * additionally `.catch → []`s quiz/flashcards).
 */
export async function runSummarizeVideo(
  transport: ModelTransport,
  policy: ModelPolicy,
  meter: Meter,
  input: SummarizeVideoInput,
): Promise<SummarizeVideoOutput> {
  const transcript = input.transcript ?? "";
  const segments = input.segments ?? [];
  const root = 'seniorEducator.summarize-video';
  const pack = input.prompts;
  if (pack) {
    platformMessages(pack.summary, `${root}.summary`);
    platformMessages(pack.quotes, `${root}.quotes`);
    if (input.enableQuiz && !pack.quiz || input.enableFlashcards && !pack.flashcards) throw new WorkerError('INVALID_INPUT', 'Video prompt pack is incomplete');
    if (pack.quiz) renderPlatformTemplate(pack.quiz, `${root}.quiz`, { summary: '', keyPoints: '' });
    if (pack.flashcards) renderPlatformTemplate(pack.flashcards, `${root}.flashcards`, { keyPoints: '', topics: '' });
  }
  const summaryData = await completeJson(
    transport,
    policy,
    meter,
    pack ? platformMessages(pack.summary, `${root}.summary`) : buildVideoSummaryMessages(transcript, segments),
    4000,
  );
  const summary = typeof summaryData?.summary === "string" ? summaryData.summary.slice(0, 20000) : "";
  const keyPoints = Array.isArray(summaryData?.keyPoints)
    ? summaryData.keyPoints.filter((k): k is string => typeof k === "string").map((k) => k.slice(0, 1000)).slice(0, 32)
    : [];
  const chapters: VideoChapter[] = filterValid(summaryData?.chapters, VideoChapterSchema).slice(0, 32);
  const topics = Array.isArray(summaryData?.topics)
    ? summaryData.topics.filter((t): t is string => typeof t === "string").map((t) => t.slice(0, 256)).slice(0, 32)
    : [];
  const [quotesData, quizData, flashcardsData] = await Promise.all([
    completeJson(transport, policy, meter, pack ? platformMessages(pack.quotes, `${root}.quotes`) : buildNotableQuotesMessages(segments), 2000),
    input.enableQuiz
      ? completeJson(transport, policy, meter, pack?.quiz ? renderPlatformTemplate(pack.quiz, `${root}.quiz`, { summary, keyPoints: keyPoints.join('\n') }) : buildQuizQuestionsMessages(transcript, summary, keyPoints), 3000)
      : Promise.resolve(undefined),
    input.enableFlashcards
      ? completeJson(transport, policy, meter, pack?.flashcards ? renderPlatformTemplate(pack.flashcards, `${root}.flashcards`, { keyPoints: keyPoints.join('\n'), topics: topics.join(', ') }) : buildFlashcardsMessages(transcript, keyPoints, topics), 3000)
      : Promise.resolve(undefined),
  ]);
  const quotes: NotableQuote[] = filterValid(quotesData?.quotes, NotableQuoteSchema).slice(0, 16);
  const quiz: VideoQuizQuestion[] = filterValid(quizData?.questions, VideoQuizQuestionSchema).slice(0, 16);
  const flashcards: VideoFlashcard[] = filterValid(flashcardsData?.flashcards, VideoFlashcardSchema).slice(0, 32);
  const checked = SummarizeVideoOutputSchema.safeParse({
    summary,
    keyPoints,
    chapters,
    topics,
    quotes,
    quiz,
    flashcards,
  });
  if (!checked.success) {
    // Unreachable in practice (every piece is pre-validated), but never
    // return an unvalidated contract: degrade to the empty result.
    return { summary: "", keyPoints: [], chapters: [], topics: [], quotes: [], quiz: [], flashcards: [] };
  }
  return checked.data;
}
