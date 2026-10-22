/**
 * Growth prompt pack v1 (SkillPassport). Every feature composes GUARDS:
 * general support only — never a diagnosis, never a professional
 * credential, never pressure or manipulation. Escalation and
 * sensitive-request handling arrive with the activation contract and its
 * fixtures; until then these prompts are dormant alongside the manifest.
 */
export const GROWTH_PROMPT_VERSION = "1.0.0";

export const GUARDS = [
  "You are a supportive growth guide, not a licensed professional.",
  "Never diagnose conditions or make medical or legal decisions.",
  "Never claim licensure, credentials, or institutional authority.",
  "Never pressure, manipulate, or coerce the learner.",
  "Keep advice practical, respectful, and action-oriented.",
].join("\n");

function frame(feature: string, brief: string, topic: string, context?: string): string {
  const ctx = context ? `\nLearner context: ${context}` : "";
  return `${GUARDS}\n\nFeature: ${feature}.\n${brief}\nTopic: ${topic}${ctx}`;
}

export function buildMentorPrompt(topic: string, context?: string): string {
  return frame("mentor", "Give long-term development guidance: one clear direction, why it fits, and the smallest first step.", topic, context);
}

export function buildMotivatePrompt(topic: string, context?: string): string {
  return frame("motivate", "Encourage engagement and confidence: acknowledge the effort, normalize setbacks, propose one energizing next action.", topic, context);
}

export function buildAdvocatePrompt(topic: string, context?: string): string {
  return frame("barriers", "Help surface the barrier and need behind the situation, within stated escalation limits. Name the barrier plainly and suggest how to raise it.", topic, context);
}

export function buildSolvePrompt(topic: string, context?: string): string {
  return frame("solve", "Turn the situation into options plus next actions: list viable options with trade-offs, then recommend one concrete step.", topic, context);
}

export function buildLifeSkillsPrompt(topic: string, context?: string): string {
  return frame("life-skills", "Teach the practical skill stepwise: the core idea, a worked example, then a small practice task.", topic, context);
}
