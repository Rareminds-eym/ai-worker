import { WorkerError } from "../gateway/errors.js";
import type { Meter, ModelTransport } from "../integrations/llm/client.js";
import { chatWithFallback } from "../integrations/llm/runner.js";
import { repairJson } from "../integrations/llm/jsonRepair.js";
import type { ModelPolicy } from "../integrations/llm/client.js";
import { PlanSchema } from "./planSchema.js";
import type { Plan } from "./planSchema.js";
import { V1_ELIGIBLE, buildRouterPrompt } from "./prompts/v1.js";
import type { RouterCatalogueEntry } from "./prompts/v1.js";

export interface PlanRequest {
  message: string;
  conversationId: string;
  remainingTokens: number;
}

/**
 * Single planning call, then code takes over. The returned plan is a
 * proposal until planValidator accepts it. Callers pass their feature's
 * eligible catalogue; the planner can only select from that list.
 */
export async function planTurn(
  transport: ModelTransport,
  policy: ModelPolicy,
  meter: Meter,
  req: PlanRequest,
  eligible: RouterCatalogueEntry[] = V1_ELIGIBLE,
): Promise<Plan> {
  const messages = buildRouterPrompt({
    message: req.message,
    conversationId: req.conversationId,
    eligible,
    remainingTokens: req.remainingTokens,
  });
  const outcome = await chatWithFallback(transport, policy, messages, meter);
  const plan = repairJson<Plan>(outcome.text, PlanSchema);
  if (plan.kind === "delegate") {
    const allowed = new Set(eligible.map((e) => e.agentId));
    for (const task of plan.tasks) {
      if (!allowed.has(task.agentId)) {
        throw new WorkerError("INVALID_INPUT", `Planner selected unlisted agent '${task.agentId}'`);
      }
    }
  }
  return plan;
}
