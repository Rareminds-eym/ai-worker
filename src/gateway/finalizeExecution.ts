import type { IBudgetStore, IExecutionStore } from "../services/stores.js";

/** Meter collecting model attempts for one execution. Totals stay honest. */
export interface UsageMeter {
  inputTokens: number | null;
  outputTokens: number | null;
  attempts: number;
}

export function createMeter(): UsageMeter & {
  record(a: {
    inputTokens: number | null;
    outputTokens: number | null;
  }): void;
} {
  const meter = {
    inputTokens: null as number | null,
    outputTokens: null as number | null,
    attempts: 0,
    record(a: { inputTokens: number | null; outputTokens: number | null }): void {
      meter.attempts += 1;
      if (a.inputTokens != null) meter.inputTokens = (meter.inputTokens ?? 0) + a.inputTokens;
      if (a.outputTokens != null) meter.outputTokens = (meter.outputTokens ?? 0) + a.outputTokens;
    },
  };
  return meter;
}

export interface FinalizeDeps {
  execStore: IExecutionStore;
  budgetStore: IBudgetStore;
  nowMs: () => number;
  /** Best-effort durable delivery hook. Absent in unit tests; required in production wiring. */
  sendUsage?: (message: { outboxId: number; executionId: string }) => Promise<void>;
  /**
   * SSO credit finish hook (30-credit plan). Set per-request when the turn
   * is credit-gated; absent everywhere else. Failures are never fatal here:
   * PENDING_COST means consumer-side settlement finishes later.
   */
  creditFinisher?: {
    finish(operationRecordId: string, state: string): Promise<{ ok: boolean; error?: string }>;
  };
}

/**
 * Best-effort SSO credit finish after the worker execution is terminal.
 * PENDING_COST (sibling invocations still open) is normal: the consumer
 * retries finish with every debit. All other outcomes are terminal as far
 * as this path is concerned — settlement truth lives in SSO, and the
 * reconciler/waiver path owns anything left behind.
 */
async function attemptCreditFinish(
  deps: FinalizeDeps,
  operationRecordId: string | undefined,
  state: string = "completed",
  outboxId?: number,
): Promise<void> {
  if (!operationRecordId || !deps.creditFinisher) return;
  try {
    const result = await deps.creditFinisher.finish(operationRecordId, state);
    if (result.ok && outboxId !== undefined) await deps.execStore.markDelivered(outboxId);
  } catch (err) {
    console.error(JSON.stringify({
      level: "error",
      kind: "credit-finish",
      operationRecordId,
      error: err instanceof Error ? err.message : String(err),
    }));
  }
}

/**
 * Single settlement point: budget actuals, terminal state, durable usage
 * outbox. Runs at the real terminal event, including stream close and
 * failure — never on Response creation alone. Exactly-once per execution:
 * the terminal transition is guarded on `running`, so a repeat finalization
 * (retry, double terminal event) or a late completion after cancellation
 * moves zero rows and appends no outbox row.
 */
export async function finalizeExecution(
  deps: FinalizeDeps,
  executionId: string,
  outcome: {
    state: "completed" | "failed" | "cancelled";
    usage: UsageMeter;
    requestId: string;
    traceId: string;
    /**
     * Stored in the execution record for status polling. Defaults to the
     * state string; durable jobs store a small JSON receipt (callers read
     * the full proposal from the owning app's idempotent apply path).
     */
    result?: string | null;
    /**
     * SSO credit operation to finish once accounting is terminal. Attempted
     * after the terminal transition wins; PENDING_COST (siblings still open)
     * is left for consumer-side settlement, which retries finish per debit.
     */
    creditOperationRecordId?: string;
  },
): Promise<boolean> {
  const result = outcome.result === undefined ? outcome.state : outcome.result;
  const total = (outcome.usage.inputTokens ?? 0) + (outcome.usage.outputTokens ?? 0);
  // Settlement must precede the terminal transition; otherwise a crash after
  // marking terminal but before settling leaves accounting permanently
  // incomplete because a retry sees the terminal guard and exits early.
  // Settlement is idempotent (UPDATE spent = actual), so a retry that
  // re-settles the same total is safe.
  try {
    await deps.budgetStore.settle(executionId, total);
  } catch {
    // Settlement failure keeps the execution in 'running' so a retry can
    // re-attempt settlement. Do not mark terminal yet.
    throw new Error("FINALIZE_SETTLE_FAILED");
  }

  // Persist closure intent BEFORE terminal state, including zero-invocation roots.
  // A queue consumer derives the winning state from storage (cancel may win).
  const finishId = outcome.creditOperationRecordId ? await deps.execStore.outboxAppendOnce(
    executionId, `credit-finish:${executionId}`,
    JSON.stringify({kind:'credit-finish',executionId,operationRecordId:outcome.creditOperationRecordId}),
  ) : undefined;
  const transitioned = await deps.execStore.transitionTerminal(executionId, outcome.state, result, deps.nowMs());
  let finishQueued=false;
  if (finishId !== undefined && deps.sendUsage) {
    try { await deps.sendUsage({outboxId:finishId,executionId});finishQueued=true; } catch { /* durable redelivery */ }
  }
  if (transitioned) {
    // The durable queue owns closure when acknowledged; no foreground SSO wait.
    if(!finishQueued)await attemptCreditFinish(deps, outcome.creditOperationRecordId, outcome.state === "completed" ? "completed" : "cancelled",finishId);
    const now = deps.nowMs();
    const outboxId = await deps.execStore.outboxAppend(
      executionId,
      JSON.stringify({
        executionId,
        requestId: outcome.requestId,
        traceId: outcome.traceId,
        state: outcome.state,
        inputTokens: outcome.usage.inputTokens,
        outputTokens: outcome.usage.outputTokens,
        attempts: outcome.usage.attempts,
        settledAt: now,
      }),
    );
    // Queue delivery is best-effort here; the outbox row is the durable truth
    // and the consumer dedupes on it. A send failure must not fail finalization.
    if (deps.sendUsage) {
      try {
        await deps.sendUsage({ outboxId, executionId });
      } catch {
        // Left undelivered for the reconciler; never throws.
      }
    }
    return true;
  }

  // Transition lost: execution is already terminal (duplicate finalization or
  // a concurrent winner). If the winner already appended an undelivered
  // outbox, we must not create a second one – exactly-once delivery.
  // If no undelivered outbox exists, the winner crashed after settling but
  // before appending; this retry is the recovery path and must append.
  try {
    const undelivered = await deps.execStore.listUndelivered(100);
    const hasPending = undelivered.some((r) => r.execution_id === executionId);
    if (hasPending) return false;
    // No pending outbox: check if execution is terminal and recovery is needed.
    const exec = await deps.execStore.getExecution(executionId);
    if (exec && exec.state !== "running") {
      const now = deps.nowMs();
      const outboxId = await deps.execStore.outboxAppend(
        executionId,
        JSON.stringify({
          executionId,
          requestId: outcome.requestId,
          traceId: outcome.traceId,
          state: outcome.state,
          inputTokens: outcome.usage.inputTokens,
          outputTokens: outcome.usage.outputTokens,
          attempts: outcome.usage.attempts,
          settledAt: now,
        }),
      );
      if (deps.sendUsage) {
        try {
          await deps.sendUsage({ outboxId, executionId });
        } catch {
          // Left undelivered for reconciler
        }
      }
      if(!finishQueued)await attemptCreditFinish(deps, outcome.creditOperationRecordId, exec.state === "completed" ? "completed" : "cancelled",finishId);
    }
  } catch {
    // Recovery outbox failures are best-effort; reconciler will retry via
    // listUndelivered / missing-delivery scan.
  }
  return false;
}
