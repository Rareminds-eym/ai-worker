import { TutorSuggestionsOutputSchema } from "@rareminds-eym/ai-protocol";
import type { ContextBundle, TutorSuggestionsInput, TutorSuggestionsOutput } from "@rareminds-eym/ai-protocol";
import { renderEvidenceBlock } from '../../context/render.js';
import { WorkerError } from "../../gateway/errors.js";
import type { Meter, ModelPolicy, ModelTransport } from "../../integrations/llm/client.js";
import { chatWithFallback } from "../../integrations/llm/runner.js";
import { buildTutorSuggestionsMessages } from "./prompts/tutor-suggestions-v1.js";

/**
 * Source-mirror question parser (`parseQuestionsFromResponse`): JSON-array
 * extraction first, then `?`-terminated line fallback. Pure and exported
 * for unit tests.
 */
export function parseSuggestedQuestions(content: string): string[] {
  try {
    const jsonMatch = content.match(/\[[\s\S]*\]/);
    if (jsonMatch) {
      const parsed: unknown = JSON.parse(jsonMatch[0]);
      if (Array.isArray(parsed)) {
        // Source parity: an array result returns as-is (even empty) with no
        // line fallback; emptiness fails validation downstream instead.
        return parsed.filter((q): q is string => typeof q === "string" && q.trim().length > 0);
      }
    }
  } catch {
    // Fall through to line-by-line parsing (source parity).
  }
  return content
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.endsWith("?"))
    .slice(0, 5);
}

/**
 * Bounded tutor-suggestions runner: prompt assembly, one bounded model call,
 * source-mirror parse (max 5), strict 3-5 validation. Fewer than 3 is a
 * typed failure, never padded — Pages owns the static `getDefaultQuestions`
 * fallback at cutover (role-overview precedent).
 */
export async function runTutorSuggestions(
  transport: ModelTransport,
  policy: ModelPolicy,
  meter: Meter,
  input: TutorSuggestionsInput,
  evidence?: ContextBundle,
): Promise<TutorSuggestionsOutput> {
  const messages = buildTutorSuggestionsMessages(input);
  if (evidence) messages.push({ role: 'user', content: renderEvidenceBlock(evidence) });
  const outcome = await chatWithFallback(transport, policy, messages, meter);
  const questions = parseSuggestedQuestions(outcome.text).slice(0, 5);
  const checked = TutorSuggestionsOutputSchema.safeParse({ questions });
  if (!checked.success) {
    throw new WorkerError("INVALID_MODEL_OUTPUT", "Tutor suggestions failed schema validation");
  }
  return checked.data;
}
