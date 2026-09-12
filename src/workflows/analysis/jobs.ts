import { createMeter, finalizeExecution } from "../../gateway/finalizeExecution.js";
import { checkExecutionOpen, policyForAction, wrapMeter } from "../shared/jobPorts.js";
import type { JobPorts } from "../shared/jobPorts.js";
import { runAnalysisWorkflow } from "../analysis.js";
import type { AnalysisJobParams, AnalysisJobResult } from "./schema.js";

/** Minimal structural step runner (the real `WorkflowStep` satisfies this). */
export interface StepRunner {
  do<T>(name: string, fn: () => Promise<T>): Promise<T>;
}

/**
 * Durable assessment analysis body: admit-check, execute (the validated
 * execution core — same tested units as the bounded path), settle with a
 * small journal receipt. Cancellation is honored at admission; a mid-flight
 * cancel leaves the ledger state for the reconciler.
 */
export async function executeAnalysisJob(
  ports: JobPorts,
  params: AnalysisJobParams,
  step: StepRunner,
): Promise<AnalysisJobResult> {
  const open = await step.do("admit-check", () => checkExecutionOpen(ports.execStore, params.executionId));
  if (!open) return { state: "cancelled" };
  const meter = createMeter();
  meter.record({ inputTokens: params.planningUsage.inputTokens, outputTokens: params.planningUsage.outputTokens });
  const modelMeter = wrapMeter(meter);
  const policy = policyForAction("seniorEducator.analyze");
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
    const output = await step.do("execute", () =>
      runAnalysisWorkflow(
        {
          creds: { secret: ports.internalSecret, baseUrl: ports.internalBaseUrl, userId: params.userId },
          transport: ports.transport,
          policy,
          meter: modelMeter,
          embedding: ports.embedding,
        },
        { attemptId: params.attemptId, gradeLevel: params.gradeLevel, operationId: params.operationId },
      ),
    );
    await step.do("settle", () =>
      settle("completed", JSON.stringify({ kind: "analysis-report", executionId: params.executionId, gradeLevel: output.gradeLevel })),
    );
    return { state: "completed" };
  } catch {
    await step.do("settle-failed", () => settle("failed"));
    return { state: "failed" };
  }
}
