import { WorkerError } from "../../gateway/errors.js";
import {
  NavigatorQuerySchema,
  type NavigatorQuery,
} from "./schemas.js";
import { NAVIGATOR_PROMPT_VERSION } from "./prompts/skillpassport/v1.js";
import { LTE_NAVIGATOR_PROMPT_VERSION } from "./prompts/lte/v1.js";

/**
 * Read-only subscription/access/capability views. The owner-service
 * projection does not exist yet, so every call fails typed
 * DEPENDENCY_UNAVAILABLE — lookup failure is reported, never confused
 * with lack of access, and access is never granted or inferred.
 */
export async function getAccountView(raw: unknown): Promise<never> {
  const parsed = NavigatorQuerySchema.safeParse(raw);
  if (!parsed.success) throw new WorkerError("INVALID_INPUT", "Malformed navigator query");
  const input: NavigatorQuery = parsed.data;
  const policyVersion =
    input.product === "lte" ? LTE_NAVIGATOR_PROMPT_VERSION : NAVIGATOR_PROMPT_VERSION;
  throw new WorkerError(
    "DEPENDENCY_UNAVAILABLE",
    `Account projection not configured (policy ${policyVersion})`,
  );
}
