import type { Meter, ModelPolicy, ModelTransport } from "../../integrations/llm/client.js";
import type { GrowthInput, GrowthOutput } from "./schemas.js";
import { buildAdvocatePrompt } from "./prompts/skillpassport/v1.js";
import { runBounded } from "./shared.js";

/** DORMANT: barrier and need surfacing within escalation limits. No contract, no goldens — never scheduled. */
export function runAdvocate(
  transport: ModelTransport,
  policy: ModelPolicy,
  meter: Meter,
  input: GrowthInput,
): Promise<GrowthOutput> {
  return runBounded(transport, policy, meter, buildAdvocatePrompt(input.topic, input.context), input);
}
