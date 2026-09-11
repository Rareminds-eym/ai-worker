import type { StreamingAptitudeInput } from "@rareminds-eym/ai-protocol";
import type { ChatMessage } from "../../../../integrations/llm/client.js";
import {
  APTITUDE_PROMPT,
  SCHOOL_SUBJECT_PROMPT,
  SCHOOL_SUBJECT_CATEGORIES,
  STREAM_CONTEXTS,
  splitBatches,
} from "./aptitude-questions-v1.js";
import type { AptitudeCategory, StreamContext } from "./aptitude-questions-v1.js";

/**
 * Streaming-aptitude prompt pack (v1, skillpassport).
 *
 * Verbatim port of the generation assets in SkillPassport
 * `functions/api/question-generation/handlers/streaming.ts`
 * (`handleStreamingAptitude`). Shared templates (`APTITUDE_PROMPT`,
 * `SCHOOL_SUBJECT_PROMPT`), the school-subject table and `STREAM_CONTEXTS`
 * are reused from the aptitude slice — only this producer's variant category
 * counts and variant context chain live here. Stream validation, grade
 * reconciliation, per-question UUID stamping, the SSE framing and the
 * canonical save stay in Pages.
 */

export { splitBatches };

/** Verbatim: streaming variant counts (clerical-heavy), 50 total. */
export const STREAMING_APTITUDE_CATEGORIES: AptitudeCategory[] = [
  { id: "verbal", name: "Verbal Reasoning", description: "Language comprehension, vocabulary, analogies", count: 8 },
  { id: "numerical", name: "Numerical Ability", description: "Mathematical reasoning, data interpretation", count: 8 },
  { id: "abstract", name: "Abstract / Logical Reasoning", description: "Pattern recognition, deductive reasoning, sequences", count: 8 },
  { id: "spatial", name: "Spatial / Mechanical Reasoning", description: "Visual-spatial relationships, gears, rotation", count: 6 },
  { id: "clerical", name: "Clerical Speed & Accuracy", description: "String comparison, attention to detail - mark Same or Different", count: 20 },
];

export function streamingCategoriesFor(gradeLevel: string | undefined): AptitudeCategory[] {
  return gradeLevel === "after10" ? SCHOOL_SUBJECT_CATEGORIES : STREAMING_APTITUDE_CATEGORIES;
}

/**
 * Variant stream-id → context-key resolution (streaming.ts verbatim). Note
 * the differences from the non-streaming chain: science pcm/pcb/pcmb/pcms
 * branches resolve first, `mbbs`/`medical` maps to `medical` (not
 * `management`), and there are no economics/psychology branches. Same
 * missing-`general`-key quirk at the end.
 */
export function resolveStreamingContext(streamId: string): { key: string; context: StreamContext | undefined } {
  let contextKey = streamId;
  if (!STREAM_CONTEXTS[contextKey]) {
    if (streamId.includes("pcm") && streamId.includes("pcb")) contextKey = "science_pcmb";
    else if (streamId.includes("pcms")) contextKey = "science_pcms";
    else if (streamId.includes("pcm")) contextKey = "science_pcm";
    else if (streamId.includes("pcb")) contextKey = "science_pcb";
    else if (streamId.includes("btech") || streamId.includes("engineering")) contextKey = "engineering";
    else if (streamId.includes("mbbs") || streamId.includes("medical")) contextKey = "medical";
    else if (streamId.includes("bba") || streamId.includes("mba") || streamId.includes("management")) contextKey = "management";
    else if (streamId.includes("bca") || streamId.includes("mca") || streamId.includes("cs") || streamId.includes("it")) contextKey = "it_software";
    else if (streamId.includes("com")) contextKey = "commerce";
    else if (streamId.includes("sc")) contextKey = "science";
    else if (streamId.includes("art") || streamId.includes("ba")) contextKey = "arts";
    else contextKey = "college";
  }
  const streamContext =
    STREAM_CONTEXTS[contextKey] ||
    STREAM_CONTEXTS.college ||
    (STREAM_CONTEXTS as Record<string, StreamContext | undefined>).general;
  return { key: contextKey, context: streamContext };
}

export function buildStreamingBatchMessages(
  input: StreamingAptitudeInput,
  batchCategories: AptitudeCategory[],
  batchTotal: number,
): ChatMessage[] {
  if (input.gradeLevel === "after10") {
    const prompt = SCHOOL_SUBJECT_PROMPT.replace(/{{CATEGORIES}}/g, JSON.stringify(batchCategories, null, 2));
    const systemPrompt = `You are an expert educational assessment creator for 10th grade learners. Generate EXACTLY ${batchTotal} questions total covering school subjects. Generate ONLY valid JSON.`;
    return [
      { role: "system", content: systemPrompt },
      { role: "user", content: prompt },
    ];
  }
  const { context } = resolveStreamingContext(input.streamId);
  // Source parity quirk: {{STREAM_NAME}} is never replaced here (unlike the
  // non-streaming aptitude path), so the template's stream-specific lines
  // keep their placeholder. Locked by test.
  const prompt = APTITUDE_PROMPT.replace(/{{QUESTION_COUNT}}/g, batchTotal.toString())
    .replace(/{{CATEGORIES}}/g, JSON.stringify(batchCategories, null, 2))
    .replace(/{{STREAM_CONTEXT}}/g, context?.context || "General aptitude context")
    .replace(/{{CLERICAL_EXAMPLE}}/g, context?.clericalExample || "GEN-123-TST");
  const systemPrompt = `You are an expert psychometric assessment creator. Generate EXACTLY ${batchTotal} questions total. Generate ONLY valid JSON.`;
  return [
    { role: "system", content: systemPrompt },
    { role: "user", content: prompt },
  ];
}
