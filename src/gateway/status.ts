import { ExecutionStatusSchema } from "@rareminds-eym/ai-protocol";
import type { ExecutionStatus } from "@rareminds-eym/ai-protocol";
import { WorkerError } from "./errors.js";
import type { IExecutionStore } from "../services/stores.js";

export interface StatusDeps {
  cancelCredit?: (executionId: string, userId: string) => Promise<void>;
  execStore: IExecutionStore;
  nowMs: () => number;
}

export interface StatusOwner {
  userId: string;
  product: string;
}

function checkOwner(
  rec: { userId: string; product: string },
  owner: StatusOwner,
  executionId: string,
): void {
  if (rec.userId !== owner.userId || rec.product !== owner.product) {
    throw new WorkerError("UNAUTHORIZED", `Not authorized for execution '${executionId}'`);
  }
}

function toStatus(
  executionId: string,
  rec: { state: string; result: string | null; updatedAt: number | null },
): ExecutionStatus {
  let result = rec.result;
  try {
    // Artifact output requires the fresh resource gate in orchestrator replay.
    // Generic status/cancel authority alone must not disclose the receipt.
    if (result && JSON.parse(result)?.kind === 'video-replay-v1') result = null;
  } catch { /* Preserve existing opaque receipts for other actions. */ }
  const parsed = ExecutionStatusSchema.safeParse({
    executionId,
    state: rec.state,
    result,
    updatedAt: rec.updatedAt,
  });
  if (!parsed.success) {
    throw new WorkerError("INTERNAL_ERROR", "Stored execution state is invalid");
  }
  return parsed.data;
}

/** Ownership-checked status read. Unknown executions are denied, not probed. */
export async function getStatus(
  deps: StatusDeps,
  executionId: string,
  owner: StatusOwner,
): Promise<ExecutionStatus> {
  if (!executionId) throw new WorkerError("INVALID_INPUT", "executionId required");
  const rec = await deps.execStore.getExecution(executionId);
  if (!rec) throw new WorkerError("INVALID_INPUT", "Unknown execution");
  checkOwner(rec, owner, executionId);
  return toStatus(executionId, rec);
}

/**
 * Cancel a running execution. Terminal states are returned unchanged
 * (idempotent). The guarded transition means a concurrent completion wins
 * atomically instead of interleaving: exactly one of cancel/finalize moves
 * the row. Cancellation never undoes committed work and never settles
 * spend as a guess: the outbox records the cancel and the reconciler
 * resolves reservations from persisted evidence.
 */
export async function cancelExecution(
  deps: StatusDeps,
  executionId: string,
  owner: StatusOwner,
): Promise<ExecutionStatus> {
  if (!executionId) throw new WorkerError("INVALID_INPUT", "executionId required");
  const rec = await deps.execStore.getExecution(executionId);
  if (!rec) throw new WorkerError("INVALID_INPUT", "Unknown execution");
  checkOwner(rec, owner, executionId);
  if (rec.state !== "running") {
    if ((rec.state === "cancelled" || rec.state === "failed") && deps.cancelCredit) await deps.cancelCredit(executionId, owner.userId);
    return toStatus(executionId, rec);
  }
  const won = await deps.execStore.transitionTerminal(executionId, "cancelled", rec.result, deps.nowMs());
  if (won) {
    await deps.execStore.outboxAppend(
      executionId,
      JSON.stringify({ executionId, state: "cancelled", unsettledSpend: true }),
    );
    if (deps.cancelCredit) await deps.cancelCredit(executionId, owner.userId);
  }
  const after = await deps.execStore.getExecution(executionId);
  if (!after) throw new WorkerError("INTERNAL_ERROR", "Execution record lost");
  return toStatus(executionId, after);
}
