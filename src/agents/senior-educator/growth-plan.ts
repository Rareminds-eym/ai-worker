import { GrowthPlanOutputSchema } from "@rareminds-eym/ai-protocol";
import type { GrowthPlanInput, GrowthPlanOutput } from "@rareminds-eym/ai-protocol";
import { WorkerError } from "../../gateway/errors.js";
import type { Meter, ModelPolicy, ModelTransport } from "../../integrations/llm/client.js";
import { chatWithFallback } from "../../integrations/llm/runner.js";
import { repairJson } from "../../integrations/llm/jsonRepair.js";
import { buildGrowthPlanPrompt } from "./prompts/skillpassport/growth-plan-v1.js";

/**
 * Thin growth-plan runner: prompt assembly, one bounded model call, repair
 * + strict validation. Reads (occupations, capabilities) and writes
 * (gemini_results merge incl. per-role cache check) stay in Pages.
 */
export async function runGrowthPlan(
  transport: ModelTransport,
  policy: ModelPolicy,
  meter: Meter,
  input: GrowthPlanInput,
): Promise<GrowthPlanOutput> {
  const outcome = await chatWithFallback(transport, policy, buildGrowthPlanPrompt(input), meter);
  try {
    return repairJson(outcome.text, GrowthPlanOutputSchema);
  } catch (err) {
    if (err instanceof WorkerError) throw err;
    throw new WorkerError("INVALID_MODEL_OUTPUT", "Growth plan output failed validation");
  }
}
