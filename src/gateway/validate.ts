import { CareerRequestSchema } from "@rareminds-eym/ai-protocol";
import type { CareerRequest } from "@rareminds-eym/ai-protocol";
import { WorkerError } from "./errors.js";

/** Hard cap for any inbound JSON body. Enforced before parsing. */
export const MAX_BODY_BYTES = 256 * 1024;

export async function readJsonBody(request: Request): Promise<unknown> {
  const contentType = request.headers.get("Content-Type") ?? "";
  if (!contentType.includes("application/json")) {
    throw new WorkerError("INVALID_INPUT", "Content-Type must be application/json");
  }
  const text = await request.text();
  if (text.length > MAX_BODY_BYTES) {
    throw new WorkerError("INVALID_INPUT", "Request body too large");
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new WorkerError("INVALID_INPUT", "Malformed JSON body");
  }
}

/** Career slice validation. Unknown features are denied here, before any spend. */
export function validateCareerRequest(body: unknown): CareerRequest {
  const parsed = CareerRequestSchema.safeParse(body);
  if (!parsed.success) {
    throw new WorkerError("INVALID_INPUT", "Invalid career request", parsed.error.flatten());
  }
  return parsed.data;
}
