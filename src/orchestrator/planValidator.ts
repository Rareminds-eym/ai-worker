import { CAREER_AGENT_ID, CAREER_AGENT_VERSION, careerManifest } from "../agents/career-talent-strategist/manifest.js";
import { EDUCATOR_AGENT_ID, EDUCATOR_AGENT_VERSION, educatorManifest } from "../agents/senior-educator/manifest.js";
import { GROWTH_AGENT_ID, GROWTH_AGENT_VERSION, growthManifest } from "../agents/growth-support-advisor/manifest.js";
import { CONTEXT_AGENT_ID, CONTEXT_AGENT_VERSION, contextManifest } from "../agents/context-specialist/manifest.js";
import { NAVIGATOR_AGENT_ID, NAVIGATOR_AGENT_VERSION, navigatorManifest } from "../agents/platform-navigator/manifest.js";
import { WorkerError } from "../gateway/errors.js";
import type { Plan } from "./planSchema.js";

export interface ValidationContext {
  /** Maximum hops the admitted execution allows. */
  maxHops: number;
  /**
   * Catalogue the plan was proposed over. Every delegated task must match
   * an (agentId, feature) pair in it — agent identity alone is not
   * authorization for any feature of that agent.
   */
  eligible?: Array<{ agentId: string; features: string[] }>;
}

const KNOWN_AGENTS: Record<string, { version: string; features: Record<string, { enabled: boolean } | undefined> }> = {
  [CAREER_AGENT_ID]: { version: CAREER_AGENT_VERSION, features: careerManifest.features },
  [EDUCATOR_AGENT_ID]: { version: EDUCATOR_AGENT_VERSION, features: educatorManifest.features },
  // Dormant greenfield personas: known so denial is precise
  // (FEATURE_ACCESS_DENIED) rather than unknown-agent noise. None is
  // schedulable — manifests are fully disabled and catalogues exclude them.
  [GROWTH_AGENT_ID]: { version: GROWTH_AGENT_VERSION, features: growthManifest.features },
  [CONTEXT_AGENT_ID]: { version: CONTEXT_AGENT_VERSION, features: contextManifest.features },
  [NAVIGATOR_AGENT_ID]: { version: NAVIGATOR_AGENT_VERSION, features: navigatorManifest.features },
};

/**
 * Resolve a planner-supplied agent id to a known bare id. The router
 * prompt renders catalogue entries as `id@version`, so a model may echo
 * that display form back. Accept it only when the base is a known agent
 * AND the suffix equals that agent's pinned manifest version — anything
 * else (unknown base, wrong version) stays INVALID_INPUT. Bare ids pass
 * through unchanged, so existing authorization is preserved exactly.
 */
export function resolveAgentId(raw: string): string {
  if (KNOWN_AGENTS[raw]) return raw;
  const at = raw.lastIndexOf("@");
  if (at > 0) {
    const base = raw.slice(0, at);
    const entry = KNOWN_AGENTS[base];
    if (entry && raw.slice(at + 1) === entry.version) return base;
  }
  throw new WorkerError("INVALID_INPUT", `Unknown agent '${raw}'`);
}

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
    const agentId = resolveAgentId(task.agentId);
    const manifest = KNOWN_AGENTS[agentId];
    if (!manifest) {
      throw new WorkerError("INVALID_INPUT", `Unknown agent '${task.agentId}'`);
    }
    const policy = manifest.features[task.feature];
    if (!policy || !policy.enabled) {
      throw new WorkerError("FEATURE_ACCESS_DENIED", `Feature '${task.feature}' is not enabled`);
    }
    if (ctx.eligible) {
      const entry = ctx.eligible.find((e) => e.agentId === agentId);
      if (!entry || !entry.features.includes(task.feature)) {
        throw new WorkerError(
          "INVALID_INPUT",
          `Task '${task.agentId}.${task.feature}' is outside the admitted catalogue`,
        );
      }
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
