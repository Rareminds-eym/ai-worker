import { WorkerError } from "../../gateway/errors.js";

/** Senior Educator v1. All features dormant until contracted + proven. */
export const EDUCATOR_AGENT_ID = "senior-educator" as const;
export const EDUCATOR_AGENT_VERSION = "1.0.0" as const;

export type EducatorFeatureName = "growth-plan" | "program-paths" | "analyze" | "suggest" | "tutor-chat" | "generate-course" | "generate-aptitude" | "generate-knowledge" | "generate-aptitude-stream" | "summarize-video" | "grade-submission" | "generate-material";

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
    "growth-plan": { enabled: false, budgetCapTokens: 3000, timeoutMs: 60000, stream: false },
    "program-paths": { enabled: false, budgetCapTokens: 4000, timeoutMs: 90000, stream: false },
    // AnalysisWorkflow slice lands here next; dormant until its goldens pass.
    analyze: { enabled: false, budgetCapTokens: 12000, timeoutMs: 300000, stream: false },
    suggest: { enabled: false, budgetCapTokens: 3000, timeoutMs: 60000, stream: false },
    "tutor-chat": { enabled: false, budgetCapTokens: 4000, timeoutMs: 60000, stream: true },
    // Course-assessment generation slice lands here next; dormant until its goldens pass.
    "generate-course": { enabled: false, budgetCapTokens: 12000, timeoutMs: 300000, stream: false },
    // Career-aptitude generation slice; dormant until its goldens pass.
    "generate-aptitude": { enabled: false, budgetCapTokens: 24000, timeoutMs: 300000, stream: false },
    // Career-knowledge generation slice; dormant until its goldens pass.
    "generate-knowledge": { enabled: false, budgetCapTokens: 12000, timeoutMs: 300000, stream: false },
    // Streaming-aptitude variant slice; dormant until its goldens pass.
    "generate-aptitude-stream": { enabled: false, budgetCapTokens: 12000, timeoutMs: 300000, stream: false },
    // Video-summary aggregate slice; dormant until its goldens pass.
    "summarize-video": { enabled: false, budgetCapTokens: 16000, timeoutMs: 300000, stream: false },
    // LTE evaluation slice (first cross-app surface); dormant until goldens pass.
    "grade-submission": { enabled: false, budgetCapTokens: 48000, timeoutMs: 300000, stream: false },
    // Educator worksheet/lesson-plan generation slice; dormant until goldens pass.
    "generate-material": { enabled: false, budgetCapTokens: 6000, timeoutMs: 300000, stream: true },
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
