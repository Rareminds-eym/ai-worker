import type { Env } from "../env.js";
import { SkillPassportEvidenceAdapter } from "./skillpassport/evidence.js";
import type { EvidenceAdapter, EvidenceAdapterRequest, EvidenceOutcome } from "./types.js";

/**
 * Product adapter registry.
 *
 * Exactly one adapter exists per verified product, and it is chosen from the
 * product the gateway already verified — never from the request. An unknown
 * product has no adapter and is reported as unsupported instead of falling
 * back to another product's endpoint.
 */
export function adapterFor(env: Env, product: string): EvidenceAdapter | null {
  switch (product) {
    case "skillpassport":
      return new SkillPassportEvidenceAdapter(env);
    default:
      return null;
  }
}

/**
 * Read evidence for one admitted request.
 *
 * Returns a typed outcome. `unavailable` covers an unreachable, unconfigured
 * or erroring dependency; `malformed` covers a dependency that broke the
 * contract; `forbidden` covers a refusal. An absent kind is reported by the
 * bundle itself, never as an error.
 */
export async function loadEvidence(
  env: Env,
  request: EvidenceAdapterRequest,
): Promise<EvidenceOutcome> {
  const adapter = adapterFor(env, request.product);
  if (!adapter) {
    return { kind: "unavailable", reason: `no evidence adapter for product '${request.product}'` };
  }
  return adapter.loadEvidence(request);
}
