import { createMeter, finalizeExecution } from "../../gateway/finalizeExecution.js";
import { checkExecutionOpen, policyForAction, wrapMeter } from "../shared/jobPorts.js";
import type { JobPorts } from "../shared/jobPorts.js";
import { runGradeSubmission } from "../../agents/senior-educator/evaluation.js";
import type { EvaluationJobParams, EvaluationJobResult } from "./schema.js";

/** Minimal structural step runner (the real `WorkflowStep` satisfies this). */
export interface StepRunner {
  do<T>(name: string, fn: () => Promise<T>): Promise<T>;
}

/**
 * Durable LTE artifact evaluation body (blueprint
 * `artifact-evaluation/ArtifactEvaluationWorkflow`): admit-check, execute
 * (the validated evaluation runner — fallbacks still finalize `completed`
 * with a human_review proposal, exactly like the bounded path), settle.
 * The full proposal is stored in the execution record for status polling,
 * which is how LTE receives it (no callback endpoint in v1). LTE applies
 * the proposal through its own apply path; review handoff stays app-owned.
 */
export async function executeEvaluationJob(
  ports: JobPorts,
  params: EvaluationJobParams,
  step: StepRunner,
): Promise<EvaluationJobResult> {
  const open = await step.do("admit-check", () => checkExecutionOpen(ports.execStore, params.executionId));
  if (!open) return { state: "cancelled" };
  const meter = createMeter();
  meter.record({ inputTokens: params.planningUsage.inputTokens, outputTokens: params.planningUsage.outputTokens });
  const modelMeter = wrapMeter(meter);
  const policy = policyForAction("seniorEducator.grade-submission");
  const settle = (state: "completed" | "failed", result?: string | null) =>
    finalizeExecution(
      {
        execStore: ports.execStore,
        budgetStore: ports.budgetStore,
        nowMs: ports.nowMs,
        sendUsage: ports.sendUsage,
      },
      params.executionId,
      { state, usage: meter, requestId: params.requestId, traceId: params.traceId, result },
    );
  try {
    // The full proposal crosses the step boundary into the settle step,
    // which stores it in the execution record for status polling. The step
    // also checkpoints the meter so a replayed cached output restores its
    // token accounting for settlement.
    const analyzed = await step.do("execute", async () => {
      const output = await runGradeSubmission(ports.transport, policy, modelMeter, params.input);
      return {
        output,
        usage: { inputTokens: meter.inputTokens, outputTokens: meter.outputTokens, attempts: meter.attempts },
      };
    });
    meter.inputTokens = analyzed.usage.inputTokens;
    meter.outputTokens = analyzed.usage.outputTokens;
    meter.attempts = analyzed.usage.attempts;
    await step.do("settle", () =>
      settle(
        "completed",
        JSON.stringify({ kind: "grade-proposal", executionId: params.executionId, proposal: analyzed.output }),
      ),
    );
    return { state: "completed" };
  } catch {
    await step.do("settle-failed", () => settle("failed"));
    return { state: "failed" };
  }
}
