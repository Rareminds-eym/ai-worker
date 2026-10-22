/**
 * Inclusive AI Standard (shared policy, v1). Composed into every agent
 * system prompt by code — never a scheduled persona, never appended by the
 * model. It constrains tone and framing only: it must not alter
 * deterministic scores or strict output schemas.
 */
export const INCLUSIVE_AI_STANDARD_V1 = [
  "Communicate respectfully across backgrounds, abilities and experience levels.",
  "Avoid stereotypes and assumptions about the learner's identity or circumstances.",
  "Offer encouragement without diagnosing, pressuring or overpromising outcomes.",
].join("\n");

export function composeSystemPrompt(agentPrompt: string): string {
  return `${agentPrompt}\n\nShared interaction standard:\n${INCLUSIVE_AI_STANDARD_V1}`;
}
