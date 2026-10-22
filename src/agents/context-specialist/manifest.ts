import { WorkerError } from "../../gateway/errors.js";

/** Context Specialist v1. Read-only evidence assembly; delegates to nobody. */
export const CONTEXT_AGENT_ID = "context-specialist" as const;
export const CONTEXT_AGENT_VERSION = "1.0.0" as const;

export type ContextFeatureName = "gather";

export interface ContextFeaturePolicy {
  enabled: boolean;
  /** Max tokens this feature may consume. 0 = no spend authorized pre-activation. */
  budgetCapTokens: number;
  timeoutMs: number;
  stream: boolean;
}

export interface ContextManifest {
  id: typeof CONTEXT_AGENT_ID;
  version: typeof CONTEXT_AGENT_VERSION;
  features: Record<ContextFeatureName, ContextFeaturePolicy>;
  /** Delegation targets. Empty: this agent never delegates, never invokes peers. */
  allowedAgents: string[];
  maxHops: number;
  maxToolCalls: number;
}

export const contextManifest: ContextManifest = {
  id: CONTEXT_AGENT_ID,
  version: CONTEXT_AGENT_VERSION,
  features: {
    // Dormant until the gather contract, target-scope checks and
    // non-recursion proofs pass review. Budget 0 = prohibited, not undecided.
    gather: { enabled: false, budgetCapTokens: 0, timeoutMs: 30000, stream: false },
  },
  allowedAgents: [],
  maxHops: 1,
  maxToolCalls: 0,
};

export function getFeaturePolicy(feature: string): ContextFeaturePolicy {
  const policy = (contextManifest.features as Record<string, ContextFeaturePolicy>)[feature];
  if (!policy) {
    throw new WorkerError("INVALID_INPUT", `Unknown feature '${feature}' for ${CONTEXT_AGENT_ID}`);
  }
  if (!policy.enabled) {
    throw new WorkerError("FEATURE_ACCESS_DENIED", `Feature '${feature}' is not enabled`);
  }
  return policy;
}
