import { z } from "zod";
import { WorkerError } from "../../gateway/errors.js";

/**
 * Bounded repair for model JSON: strip fences, extract the outer object,
 * then strict-schema validate. Failure is typed, never a guessed object.
 */
export function repairJson<T>(text: string, schema: z.ZodType<T, z.ZodTypeDef, unknown>): T {
  const stripped = text
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/, "")
    .trim();
  const start = stripped.indexOf("{");
  const end = stripped.lastIndexOf("}");
  if (start < 0 || end <= start) {
    throw new WorkerError("INVALID_MODEL_OUTPUT", "Model output contained no JSON object");
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(stripped.slice(start, end + 1)) as unknown;
  } catch {
    throw new WorkerError("INVALID_MODEL_OUTPUT", "Model output was not valid JSON");
  }
  const checked = schema.safeParse(parsed);
  if (!checked.success) {
    throw new WorkerError("INVALID_MODEL_OUTPUT", "Model output failed schema validation");
  }
  return checked.data;
}
