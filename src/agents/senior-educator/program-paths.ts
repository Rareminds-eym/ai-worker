import { ProgramPathsOutputSchema } from "@rareminds-eym/ai-protocol";
import type { CareerPath, ProgramPathsInput, ProgramPathsOutput } from "@rareminds-eym/ai-protocol";
import { WorkerError } from "../../gateway/errors.js";
import type { Meter, ModelPolicy, ModelTransport } from "../../integrations/llm/client.js";
import { chatWithFallback } from "../../integrations/llm/runner.js";
import { buildProgramPathsMessages } from "./prompts/skillpassport/program-paths-v1.js";

/**
 * Thin program-paths runner. Mirrors the source parser: strip fences, slice
 * array boundaries, normalize each entry with the source's defaults, then
 * strict-validate. No cache, no writes — pure function of the request.
 */
export async function runProgramPaths(
  transport: ModelTransport,
  policy: ModelPolicy,
  meter: Meter,
  input: ProgramPathsInput,
): Promise<ProgramPathsOutput> {
  const outcome = await chatWithFallback(transport, policy, buildProgramPathsMessages(input), meter);
  const stripped = outcome.text
    .replace(/```json\n?/gi, "")
    .replace(/```\n?/g, "")
    .trim();
  const start = stripped.indexOf("[");
  const end = stripped.lastIndexOf("]");
  if (start < 0 || end <= start) {
    throw new WorkerError("INVALID_MODEL_OUTPUT", "Program paths output contained no JSON array");
  }
  let items: unknown;
  try {
    items = JSON.parse(stripped.slice(start, end + 1)) as unknown;
  } catch {
    throw new WorkerError("INVALID_MODEL_OUTPUT", "Program paths output was not valid JSON");
  }
  if (!Array.isArray(items)) {
    throw new WorkerError("INVALID_MODEL_OUTPUT", "Program paths output was not an array");
  }
  const normalized: CareerPath[] = items.map((entry) => {
    const path = (entry ?? {}) as Record<string, unknown>;
    const salary = (path.salary ?? {}) as Record<string, unknown>;
    const toNumber = (value: unknown, fallback: number): number =>
      typeof value === "number" && Number.isFinite(value) ? value : fallback;
    return {
      role: typeof path.role === "string" && path.role.length > 0 ? path.role : "Unknown Role",
      salary: { min: toNumber(salary.min, 40000), max: toNumber(salary.max, 80000) },
      matchScore: typeof path.matchScore === "number" ? path.matchScore : 70,
      whyItFits:
        typeof path.whyItFits === "string" && path.whyItFits.length > 0
          ? path.whyItFits
          : "This role aligns with your program and profile.",
      requiredSkills: Array.isArray(path.requiredSkills) ? path.requiredSkills.map(String) : [],
      growthPotential:
        typeof path.growthPotential === "string" && path.growthPotential.length > 0
          ? path.growthPotential
          : "Good growth potential in this field.",
    };
  });
  const checked = ProgramPathsOutputSchema.safeParse({ careerPaths: normalized });
  if (!checked.success) {
    throw new WorkerError("INVALID_MODEL_OUTPUT", "Program paths failed schema validation");
  }
  return checked.data;
}
