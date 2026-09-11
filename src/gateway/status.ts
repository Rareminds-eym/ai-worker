import { ExecutionStatusSchema } from "@rareminds-eym/ai-protocol";
import type { ExecutionStatus } from "@rareminds-eym/ai-protocol";
import { WorkerError } from "./errors.js";
import type { IExecutionStore } from "../services/stores.js";

export interface StatusDeps {
  execStore: IExecutionStore;
  nowMs: () => number;
}

function toStatus(
  executionId: string,
  rec: { state: string; result: string | null; updatedAt: number | null },
): ExecutionStatus {
  const parsed = ExecutionStatusSchema.safeParse({
    executionId,
    state: rec.state,
    result: rec.result,
    updatedAt: rec.updatedAt,
  });
  if (!parsed.success) {
    throw new WorkerError("INTERNAL_ERROR", "Stored execution state is invalid");
  }
  return parsed.data;
}

/** Ownership-checked status read. Unknown executions are denied, not probed. */
export async function getStatus(deps: StatusDeps, executionId: string): Promise<ExecutionStatus> {
  if (!executionId) throw new WorkerError("INVALID_INPUT", "executionId required");
  const rec = await deps.execStore.getExecution(executionId);
  if (!rec) throw new WorkerError("INVALID_INPUT", "Unknown execution");
  return toStatus(executionId, rec);
}

/**
 * Cancel a running execution. Terminal states are returned unchanged
 * (idempotent). Cancellation never undoes committed work and never settles
 * spend as a guess: the outbox records the cancel and the reconciler
 * resolves reservations from persisted evidence.
 */
export async function cancelExecution(deps: StatusDeps, executionId: string): Promise<ExecutionStatus> {
  if (!executionId) throw new WorkerError("INVALID_INPUT", "executionId required");
  const rec = await deps.execStore.getExecution(executionId);
  if (!rec) throw new WorkerError("INVALID_INPUT", "Unknown execution");
  if (rec.state !== "running") return toStatus(executionId, rec);
  await deps.execStore.setTerminal(executionId, "cancelled", rec.result, deps.nowMs());
  await deps.execStore.outboxAppend(
    executionId,
    JSON.stringify({ executionId, state: "cancelled", unsettledSpend: true }),
  );
  const after = await deps.execStore.getExecution(executionId);
  if (!after) throw new WorkerError("INTERNAL_ERROR", "Execution record lost");
  return toStatus(executionId, after);
}
