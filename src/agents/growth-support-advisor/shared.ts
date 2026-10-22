import { WorkerError } from "../../gateway/errors.js";
import type { Meter, ModelPolicy, ModelTransport } from "../../integrations/llm/client.js";
import { chatWithFallback } from "../../integrations/llm/runner.js";
import { repairJson } from "../../integrations/llm/jsonRepair.js";
import { GrowthInputSchema, GrowthOutputSchema, type GrowthInput, type GrowthOutput } from "./schemas.js";

export async function runBounded(
  transport: ModelTransport,
  policy: ModelPolicy,
  meter: Meter,
  system: string,
  input: GrowthInput,
): Promise<GrowthOutput> {
  const parsed = GrowthInputSchema.safeParse(input);
  if (!parsed.success) throw new WorkerError("INVALID_INPUT", "Malformed growth input");
  const outcome = await chatWithFallback(
    transport,
    policy,
    [
      { role: "system", content: system },
      { role: "user", content: parsed.data.context ? `${parsed.data.topic}\n\nContext: ${parsed.data.context}` : parsed.data.topic },
    ],
    meter,
  );
  try {
    return repairJson(outcome.text, GrowthOutputSchema);
  } catch (err) {
    if (err instanceof WorkerError) throw err;
    throw new WorkerError("INVALID_MODEL_OUTPUT", "Growth output failed validation");
  }
}
