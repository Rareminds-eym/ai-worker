import { WorkerError } from "../../gateway/errors.js";

/** Senior Educator v1. All features dormant until contracted + proven. */
export const EDUCATOR_AGENT_ID = "senior-educator" as const;
export const EDUCATOR_AGENT_VERSION = "1.0.0" as const;

export type EducatorFeatureName = "suggest" | "tutor-chat" | "summarize-video" | "generate-material";

export interface EducatorFeaturePolicy {
  enabled: boolean;
  budgetCapTokens: number;
  timeoutMs: number;
  stream: boolean;
}

export interface EducatorManifest {
  id: typeof EDUCATOR_AGENT_ID;
  version: typeof EDUCATOR_AGENT_VERSION;
  features: Record<EducatorFeatureName, EducatorFeaturePolicy>;
  allowedAgents: string[];
  maxHops: number;
  maxToolCalls: number;
}

export const educatorManifest: EducatorManifest = {
  id: EDUCATOR_AGENT_ID,
  version: EDUCATOR_AGENT_VERSION,
  features: {
    suggest: { enabled: true, budgetCapTokens: 3000, timeoutMs: 60000, stream: false },
    "tutor-chat": { enabled: true, budgetCapTokens: 4000, timeoutMs: 60000, stream: true },
    "summarize-video": { enabled: true, budgetCapTokens: 16000, timeoutMs: 300000, stream: false },
    "generate-material": { enabled: true, budgetCapTokens: 6000, timeoutMs: 300000, stream: true },
  },
  allowedAgents: [],
  maxHops: 1,
  maxToolCalls: 0,
};

export function getFeaturePolicy(feature: string): EducatorFeaturePolicy {
  const policy = (educatorManifest.features as Record<string, EducatorFeaturePolicy>)[feature];
  if (!policy) {
    throw new WorkerError("INVALID_INPUT", `Unknown feature '${feature}' for ${EDUCATOR_AGENT_ID}`);
  }
  if (!policy.enabled) {
    throw new WorkerError("FEATURE_ACCESS_DENIED", `Feature '${feature}' is not enabled`);
  }
  return policy;
}
