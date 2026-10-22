import { WorkerError } from "../../gateway/errors.js";
import type { Meter, ModelPolicy, ModelTransport } from "../../integrations/llm/client.js";
import type { GrowthFeature, GrowthInput, GrowthOutput } from "./schemas.js";
import { GrowthFeatureSchema } from "./schemas.js";
import { runMentor } from "./mentor.js";
import { runMotivate } from "./motivate.js";
import { runAdvocate } from "./advocate.js";
import { runSolve } from "./solve.js";
import { runLifeSkills } from "./lifeSkills.js";

/** Thin growth runner: validates the feature, then delegates to its module. Manifest gating happens upstream. */
export function runGrowthFeature(
  feature: string,
  transport: ModelTransport,
  policy: ModelPolicy,
  meter: Meter,
  input: GrowthInput,
): Promise<GrowthOutput> {
  const parsed = GrowthFeatureSchema.safeParse(feature);
  if (!parsed.success) throw new WorkerError("INVALID_INPUT", `Unknown growth feature '${feature}'`);
  const name: GrowthFeature = parsed.data;
  switch (name) {
    case "mentor":
      return runMentor(transport, policy, meter, input);
    case "motivate":
      return runMotivate(transport, policy, meter, input);
    case "barriers":
      return runAdvocate(transport, policy, meter, input);
    case "solve":
      return runSolve(transport, policy, meter, input);
    case "life-skills":
      return runLifeSkills(transport, policy, meter, input);
  }
}
