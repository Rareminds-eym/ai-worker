import { CAREER_AGENT_ID, careerManifest } from "../agents/career-talent-strategist/manifest.js";
import { EDUCATOR_AGENT_ID, educatorManifest } from "../agents/senior-educator/manifest.js";
import { WorkerError } from "../gateway/errors.js";
import type { Plan } from "./planSchema.js";

export interface ValidationContext {
  /** Maximum hops the admitted execution allows. */
  maxHops: number;
}

const KNOWN_AGENTS: Record<string, { features: Record<string, { enabled: boolean } | undefined> }> = {
  [CAREER_AGENT_ID]: careerManifest,
  [EDUCATOR_AGENT_ID]: educatorManifest,
};

/**
 * Code-enforced plan acceptance. Model output is a proposal; only this
 * function (plus the manifests) decides what runs.
 */
export function validatePlan(plan: Plan, ctx: ValidationContext): void {
  if (plan.kind !== "delegate") return;
  if (plan.tasks.length > ctx.maxHops) {
    throw new WorkerError("BUDGET_EXCEEDED", "Plan exceeds admitted hop budget");
  }
  const ids = new Set(plan.tasks.map((t) => t.id));
  for (const task of plan.tasks) {
    const manifest = KNOWN_AGENTS[task.agentId];
    if (!manifest) {
      throw new WorkerError("INVALID_INPUT", `Unknown agent '${task.agentId}'`);
    }
    const policy = manifest.features[task.feature];
    if (!policy || !policy.enabled) {
      throw new WorkerError("FEATURE_ACCESS_DENIED", `Feature '${task.feature}' is not enabled`);
    }
    for (const dep of task.dependsOn) {
      if (!ids.has(dep)) {
        throw new WorkerError("INVALID_INPUT", `Task '${task.id}' depends on unknown task '${dep}'`);
      }
      if (dep === task.id) {
        throw new WorkerError("INVALID_INPUT", `Task '${task.id}' depends on itself`);
      }
    }
  }
}
