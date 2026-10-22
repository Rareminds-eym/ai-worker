import { KeywordsOutputSchema } from "@rareminds-eym/ai-protocol";
import type { KeywordsOutput } from "@rareminds-eym/ai-protocol";
import { WorkerError } from "../../gateway/errors.js";
import type { Meter, ModelPolicy, ModelTransport } from "../../integrations/llm/client.js";
import { chatWithFallback } from "../../integrations/llm/runner.js";
import { buildKeywordsMessages } from "./prompts/skillpassport/keywords-v1.js";

/**
 * Thin keywords runner: prompt assembly, one bounded model call, parse to a
 * typed list. Mirrors the source handler: raw comma text in, no dedupe (the
 * Pages adapter rejoins to the legacy comma string, whitespace-normalized).
 */
export async function runKeywords(
  transport: ModelTransport,
  policy: ModelPolicy,
  meter: Meter,
  input: { field: string },
): Promise<KeywordsOutput> {
  const outcome = await chatWithFallback(transport, policy, buildKeywordsMessages(input.field), meter);
  const keywords = outcome.text
    .split(/[\n,]/)
    .map((part) => part.replace(/^([-*•]\s+|\d+[.)]\s+)/, "").trim())
    .filter((part) => part.length > 0);
  if (keywords.length === 0) {
    throw new WorkerError("INVALID_MODEL_OUTPUT", "Model returned no keywords");
  }
  const parsed = KeywordsOutputSchema.safeParse({ keywords: keywords.slice(0, 300) });
  if (!parsed.success) {
    throw new WorkerError("INVALID_MODEL_OUTPUT", "Keywords failed schema validation");
  }
  return parsed.data;
}
