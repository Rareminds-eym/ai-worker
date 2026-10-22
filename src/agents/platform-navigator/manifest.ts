import { WorkerError } from "../../gateway/errors.js";

/** Platform Navigator v1. Read-only product guidance; no mutations. */
export const NAVIGATOR_AGENT_ID = "platform-navigator" as const;
export const NAVIGATOR_AGENT_VERSION = "1.0.0" as const;

export type NavigatorFeatureName = "navigate" | "feature-info" | "account-info";

export interface NavigatorFeaturePolicy {
  enabled: boolean;
  /** Max tokens this feature may consume. 0 = no spend authorized pre-activation. */
  budgetCapTokens: number;
  timeoutMs: number;
  stream: boolean;
}

export interface NavigatorManifest {
  id: typeof NAVIGATOR_AGENT_ID;
  version: typeof NAVIGATOR_AGENT_VERSION;
  features: Record<NavigatorFeatureName, NavigatorFeaturePolicy>;
  /** Delegation targets. Empty: guidance never delegates. */
  allowedAgents: string[];
  maxHops: number;
  maxToolCalls: number;
}

export const navigatorManifest: NavigatorManifest = {
  id: NAVIGATOR_AGENT_ID,
  version: NAVIGATOR_AGENT_VERSION,
  features: {
    // Each activates with its contract + dependencies (knowledge base for
    // navigate/feature-info, owner-service projection for account-info).
    // Budget 0 = prohibited, not undecided.
    navigate: { enabled: false, budgetCapTokens: 0, timeoutMs: 30000, stream: false },
    "feature-info": { enabled: false, budgetCapTokens: 0, timeoutMs: 30000, stream: false },
    "account-info": { enabled: false, budgetCapTokens: 0, timeoutMs: 30000, stream: false },
  },
  allowedAgents: [],
  maxHops: 1,
  maxToolCalls: 0,
};

export function getFeaturePolicy(feature: string): NavigatorFeaturePolicy {
  const policy = (navigatorManifest.features as Record<string, NavigatorFeaturePolicy>)[feature];
  if (!policy) {
    throw new WorkerError("INVALID_INPUT", `Unknown feature '${feature}' for ${NAVIGATOR_AGENT_ID}`);
  }
  if (!policy.enabled) {
    throw new WorkerError("FEATURE_ACCESS_DENIED", `Feature '${feature}' is not enabled`);
  }
  return policy;
}
