import type { Meter, ModelPolicy, ModelTransport } from "../../integrations/llm/client.js";
import type { GrowthInput, GrowthOutput } from "./schemas.js";
import { buildSolvePrompt } from "./prompts/skillpassport/v1.js";
import { runBounded } from "./shared.js";

/** DORMANT: situation to options to next actions. No contract, no goldens — never scheduled. */
export function runSolve(
  transport: ModelTransport,
  policy: ModelPolicy,
  meter: Meter,
  input: GrowthInput,
): Promise<GrowthOutput> {
  return runBounded(transport, policy, meter, buildSolvePrompt(input.topic, input.context), input);
}
