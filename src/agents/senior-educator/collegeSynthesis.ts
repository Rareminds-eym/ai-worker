import { CollegeSynthesisSchema } from "@rareminds-eym/ai-protocol";
import type { CollegeSynthesis } from "@rareminds-eym/ai-protocol";
import { WorkerError } from "../../gateway/errors.js";
import type { Meter, ModelPolicy, ModelTransport } from "../../integrations/llm/client.js";
import { chatWithFallback } from "../../integrations/llm/runner.js";
import { repairJson } from "../../integrations/llm/jsonRepair.js";
import { buildCollegeSynthesisPrompt } from "./prompts/synthesis/college.js";
import type { SynthesisNarrativeContext, SynthesisStudentProfile } from "./prompts/synthesis/college.js";

/**
 * Source model chain for college synthesis
 * (`synthesis-college.ts` SYNTHESIS_CONFIG): gpt-4o-mini first,
 * llama-3.3-70b fallback, 2500 tokens, temperature 0.1. The admission
 * POLICY ceiling (budget/timeout) still bounds the execution; this chain
 * only selects models within it.
 */
export const COLLEGE_SYNTHESIS_POLICY: ModelPolicy = {
  models: ["openai/gpt-4o-mini", "meta-llama/llama-3.3-70b-instruct"],
  maxTokens: 2500,
  temperature: 0.1,
  timeoutMs: 300000,
};

export interface CollegeSynthesizeInput {
  student: SynthesisStudentProfile;
  context: SynthesisNarrativeContext;
}

/**
 * Bounded college synthesizer: prompt assembly, up to 2 model attempts,
 * repair + strict validation. Upgrade over the source (which returns
 * unvalidated model JSON and nulls on missing key): the worker fails typed
 * instead — Pages owns fallback at cutover. Partial synthesis (missing
 * skillGap/roadmap/finalNote/overallSummary) is applicable; missing
 * profileNarrative/employability is not.
 */
export async function runCollegeSynthesis(
  transport: ModelTransport,
  policy: ModelPolicy,
  meter: Meter,
  input: CollegeSynthesizeInput,
): Promise<CollegeSynthesis> {
  const { system, user } = buildCollegeSynthesisPrompt(input.student, input.context);
  const messages = [
    { role: "system" as const, content: system },
    { role: "user" as const, content: user },
  ];
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    const outcome = await chatWithFallback(transport, policy, messages, meter);
    try {
      return repairJson(outcome.text, CollegeSynthesisSchema);
    } catch {
      continue;
    }
  }
  throw new WorkerError("INVALID_MODEL_OUTPUT", "College synthesis failed validation");
}
