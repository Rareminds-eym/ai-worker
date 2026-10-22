import type { Meter, ModelPolicy, ModelTransport } from "../../integrations/llm/client.js";
import type { GrowthInput, GrowthOutput } from "./schemas.js";
import { buildLifeSkillsPrompt } from "./prompts/skillpassport/v1.js";
import { runBounded } from "./shared.js";

/** DORMANT: practical-skills teaching voice. No contract, no goldens — never scheduled. */
export function runLifeSkills(
  transport: ModelTransport,
  policy: ModelPolicy,
  meter: Meter,
  input: GrowthInput,
): Promise<GrowthOutput> {
  return runBounded(transport, policy, meter, buildLifeSkillsPrompt(input.topic, input.context), input);
}
