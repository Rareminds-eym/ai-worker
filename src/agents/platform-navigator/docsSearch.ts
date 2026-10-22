import { WorkerError } from "../../gateway/errors.js";
import {
  NavigatorQuerySchema,
  type NavigatorAnswer,
} from "./schemas.js";
import { NAVIGATOR_POLICY_VERSION } from './policy.js';

/**
 * Product documentation and feature lookup. The versioned knowledge base
 * does not exist yet, so every call fails typed DEPENDENCY_UNAVAILABLE
 * with the exact missing piece — never an invented answer. Input is still
 * strictly validated first, so malformed queries report INVALID_INPUT.
 */
export async function searchDocs(raw: unknown): Promise<NavigatorAnswer> {
  const parsed = NavigatorQuerySchema.safeParse(raw);
  if (!parsed.success) throw new WorkerError("INVALID_INPUT", "Malformed navigator query");
  const policyVersion = NAVIGATOR_POLICY_VERSION;
  throw new WorkerError(
    "DEPENDENCY_UNAVAILABLE",
    `Product knowledge base not configured (policy ${policyVersion})`,
  );
}
