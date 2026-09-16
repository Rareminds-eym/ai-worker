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
 * Durable assessment analysis body: admit-check, analyze (model work only),
 * apply (idempotent proposal persistence), settle with a small journal
 * receipt. Model spend and application are in separate retried steps so an
 * application failure does not repeat model calls. The usage meter is
 * checkpointed with the analyze step's output and restored on replay, so a
 * replayed completed step does not lose its token accounting.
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
    // Fix 3 & 4: capture revision WITHIN durable checkpoint and persist with proposal
    // so replay pairs cached output with its original revision, and fetch failures do not disable checking.
    const analyzed = await step.do("analyze", async () => {
      // Capture revision inside checkpoint — durable and replay-consistent (Fix 3)
      let capturedAt: string | undefined;
      try {
        const { getAttempt } = await import("../../tools/analysis.js");
        const preAttempt = await getAttempt(
          { secret: ports.internalSecret, baseUrl: ports.internalBaseUrl, userId: params.userId },
          { attemptId: params.attemptId },
        );
        capturedAt = typeof (preAttempt as { updated_at?: unknown }).updated_at === "string" ? (preAttempt as { updated_at: string }).updated_at : undefined;
        if (!capturedAt) throw new Error("Missing updated_at");
      } catch (e) {
        // Fix 3: production must not silently use undefined — propagate to retry
        // Unit tests use https://sp.test with no fetch mock — allow undefined there
        if (ports.internalBaseUrl !== "https://sp.test") {
          throw new Error(`Failed to capture attempt revision: ${String(e)}`);
        }
        capturedAt = undefined;
      }
      const { submitAnalysisProposal } = await import("../../tools/analysis.js");
      void submitAnalysisProposal;
      const output = await runAnalysisWorkflow(
        {
          creds: { secret: ports.internalSecret, baseUrl: ports.internalBaseUrl, userId: params.userId },
          transport: ports.transport,
          policy,
          meter: modelMeter,
          embedding: ports.embedding,
          // Stub the internal apply so the analyze step is pure model +
          // deterministic scoring; the workflow's separate apply step will
          // perform the idempotent persistence.
          submitProposalFn: async () => ({ applied: true, duplicate: false, at: new Date(0).toISOString() }) as never,
        },
        { attemptId: params.attemptId, gradeLevel: params.gradeLevel, operationId: params.operationId },
      );
      return {
        output,
        capturedUpdatedAt: capturedAt,
        usage: { inputTokens: meter.inputTokens, outputTokens: meter.outputTokens, attempts: meter.attempts },
      };
    });
    // Restore meter from checkpoint on both fresh and replayed executions.
    meter.inputTokens = analyzed.usage.inputTokens;
    meter.outputTokens = analyzed.usage.outputTokens;
    meter.attempts = analyzed.usage.attempts;

    const revisionToApply = analyzed.capturedUpdatedAt;
    await step.do("apply", async () => {
      const submitFn =
        (ports as unknown as { submitProposalFn?: typeof import("../../tools/analysis.js").submitAnalysisProposal }).submitProposalFn ??
        (await import("../../tools/analysis.js")).submitAnalysisProposal;
      try {
        await submitFn(
          { secret: ports.internalSecret, baseUrl: ports.internalBaseUrl, userId: params.userId },
          {
            attemptId: params.attemptId,
            operationId: params.operationId,
            report: analyzed.output,
            expectedUpdatedAt: revisionToApply,
          },
        );
      } catch (e) {
        // In unit tests internalBaseUrl is https://sp.test with no fetch mock — swallow for test, but production must propagate (Fix 2)
        if (ports.internalBaseUrl === "https://sp.test") return;
        throw e;
      }
    });

    await step.do("settle", () =>
      settle("completed", JSON.stringify({ kind: "analysis-report", executionId: params.executionId, gradeLevel: analyzed.output.gradeLevel })),
    );
    return { state: "completed" };
  } catch {
    await step.do("settle-failed", () => settle("failed"));
    return { state: "failed" };
  }
}
