import { KeywordsOutputSchema } from "@rareminds-eym/ai-protocol";
import type { KeywordsOutput, KeywordsInput } from "@rareminds-eym/ai-protocol";
import { WorkerError } from "../../gateway/errors.js";
import type { Meter, ModelPolicy, ModelTransport } from "../../integrations/llm/client.js";
import { chatWithFallback } from "../../integrations/llm/runner.js";
import type { CreditFallbackGate } from '../../integrations/llm/runner.js';
import { buildKeywordsMessages } from "./prompts/keywords-v1.js";

/**
 * Thin keywords runner: prompt assembly, one bounded model call, parse to a
 * typed list. Mirrors the source handler: raw comma text in, no dedupe (the
 * Pages adapter rejoins to the legacy comma string, whitespace-normalized).
 */
export async function runKeywords(
  transport: ModelTransport,
  policy: ModelPolicy,
  meter: Meter,
  input: KeywordsInput,
  creditGate?: CreditFallbackGate,
): Promise<KeywordsOutput> {
  const outcome = await chatWithFallback(transport, policy, buildKeywordsMessages(input.field, input.prompt), meter, creditGate);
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
