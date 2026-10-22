import type { Meter, ModelPolicy, ModelTransport } from "../../integrations/llm/client.js";
import type { GrowthInput, GrowthOutput } from "./schemas.js";
import { buildMentorPrompt } from "./prompts/v1.js";
import { runBounded } from "./shared.js";

/** DORMANT: long-term development guidance. No contract, no goldens â€” never scheduled. */
export function runMentor(
  transport: ModelTransport,
  policy: ModelPolicy,
  meter: Meter,
  input: GrowthInput,
): Promise<GrowthOutput> {
  return runBounded(transport, policy, meter, buildMentorPrompt(input.topic, input.context), input);
}
