import { WorkerError } from "../../gateway/errors.js";

/** Growth Support Advisor v1. All features greenfield and dormant until approved. */
export const GROWTH_AGENT_ID = "growth-support-advisor" as const;
export const GROWTH_AGENT_VERSION = "1.0.0" as const;

export type GrowthFeatureName = "mentor" | "motivate" | "barriers" | "solve" | "life-skills";

export interface GrowthFeaturePolicy {
  enabled: boolean;
  /** Max tokens this feature may consume. 0 = no spend authorized pre-activation. */
  budgetCapTokens: number;
  timeoutMs: number;
  stream: boolean;
}

export interface GrowthManifest {
  id: typeof GROWTH_AGENT_ID;
  version: typeof GROWTH_AGENT_VERSION;
  features: Record<GrowthFeatureName, GrowthFeaturePolicy>;
  /** Delegation targets. Empty: growth tasks never delegate. */
  allowedAgents: string[];
  maxHops: number;
  maxToolCalls: number;
}

export const growthManifest: GrowthManifest = {
  id: GROWTH_AGENT_ID,
  version: GROWTH_AGENT_VERSION,
  features: {
    // Each activates only with its own contract + goldens. Budget 0 =
    // prohibited, not undecided.
    mentor: { enabled: false, budgetCapTokens: 0, timeoutMs: 60000, stream: false },
    motivate: { enabled: false, budgetCapTokens: 0, timeoutMs: 60000, stream: false },
    barriers: { enabled: false, budgetCapTokens: 0, timeoutMs: 60000, stream: false },
    solve: { enabled: false, budgetCapTokens: 0, timeoutMs: 60000, stream: false },
    "life-skills": { enabled: false, budgetCapTokens: 0, timeoutMs: 60000, stream: false },
  },
  allowedAgents: [],
  maxHops: 1,
  maxToolCalls: 0,
};

export function getFeaturePolicy(feature: string): GrowthFeaturePolicy {
  const policy = (growthManifest.features as Record<string, GrowthFeaturePolicy>)[feature];
  if (!policy) {
    throw new WorkerError("INVALID_INPUT", `Unknown feature '${feature}' for ${GROWTH_AGENT_ID}`);
  }
  if (!policy.enabled) {
    throw new WorkerError("FEATURE_ACCESS_DENIED", `Feature '${feature}' is not enabled`);
  }
  return policy;
}
