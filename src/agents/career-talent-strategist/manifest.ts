import { WorkerError } from "../../gateway/errors.js";

/** Career Talent Strategist v1. `chat`, `keywords` and `role-overview` are enabled; the rest stay dormant. */
export const CAREER_AGENT_ID = "career-talent-strategist" as const;
export const CAREER_AGENT_VERSION = "1.0.0" as const;

export type CareerFeatureName = "chat" | "role-overview" | "keywords";

export interface FeaturePolicy {
  enabled: boolean;
  /** Max tokens this feature may consume (planning excluded for v1 slice). */
  budgetCapTokens: number;
  /** Timeout for the feature execution. */
  timeoutMs: number;
  stream: boolean;
}

export interface AgentManifest {
  id: typeof CAREER_AGENT_ID;
  version: typeof CAREER_AGENT_VERSION;
  features: Record<CareerFeatureName, FeaturePolicy>;
  /** Delegation targets. Empty: this agent never delegates in v1. */
  allowedAgents: string[];
  maxHops: number;
  maxToolCalls: number;
}

export const careerManifest: AgentManifest = {
  id: CAREER_AGENT_ID,
  version: CAREER_AGENT_VERSION,
  features: {
    chat: { enabled: true, budgetCapTokens: 4000, timeoutMs: 60000, stream: true },
    // NOTE: resume-parse and opportunities are intentionally absent.
    // Both were audited and are deterministic Pages-side logic with no LLM
    // call (script-based resume parsing; vector-RPC + math job matching).
    // They stay in SkillPassport permanently; the worker never serves them.
    "role-overview": { enabled: true, budgetCapTokens: 8000, timeoutMs: 120000, stream: false },
    keywords: { enabled: true, budgetCapTokens: 2000, timeoutMs: 60000, stream: false },
  },
  allowedAgents: [],
  maxHops: 1,
  maxToolCalls: 0,
};

export function getFeaturePolicy(feature: string): FeaturePolicy {
  const policy = (careerManifest.features as Record<string, FeaturePolicy>)[feature];
  if (!policy) {
    throw new WorkerError("INVALID_INPUT", `Unknown feature '${feature}' for ${CAREER_AGENT_ID}`);
  }
  if (!policy.enabled) {
    throw new WorkerError("FEATURE_ACCESS_DENIED", `Feature '${feature}' is not enabled`);
  }
  return policy;
}
