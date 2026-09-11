import { WorkerError } from "../gateway/errors.js";
import type { Meter } from "../integrations/llm/client.js";
import type { Plan, PlannedTask } from "../orchestrator/planSchema.js";
import { validatePlan } from "../orchestrator/planValidator.js";

export interface TaskRunner {
  runChat(task: PlannedTask, input: { conversationId: string; message: string }): Promise<Response>;
}

export type PlanOutcome =
  | { kind: "stream"; response: Response }
  | { kind: "clarify"; question: string }
  | { kind: "unsupported"; reason: string };

/**
 * v1 scheduler: exactly one sequential task per plan (chat slice).
 * Multi-task DAGs, fan-out and bounded follow-ups arrive with later slices
 * and their own tests — not silent extensions.
 */
export async function executePlan(
  plan: Plan,
  runner: TaskRunner,
  meter: Meter,
  input: { conversationId: string; message: string },
  maxHops: number,
): Promise<PlanOutcome> {
  void meter;
  if (plan.kind === "clarify") return { kind: "clarify", question: plan.question };
  if (plan.kind === "unsupported") return { kind: "unsupported", reason: plan.reason };
  validatePlan(plan, { maxHops });
  if (plan.tasks.length !== 1) {
    throw new WorkerError("INVALID_INPUT", "Only single-task plans are supported in v1");
  }
  const [task] = plan.tasks;
  const response = await runner.runChat(task, input);
  return { kind: "stream", response };
}
