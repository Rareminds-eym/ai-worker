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
  },
): Promise<boolean> {
  const result = outcome.result === undefined ? outcome.state : outcome.result;
  const transitioned = await deps.execStore.transitionTerminal(executionId, outcome.state, result, deps.nowMs());
  if (!transitioned) return false;
  const total =
    (outcome.usage.inputTokens ?? 0) + (outcome.usage.outputTokens ?? 0);
  await deps.budgetStore.settle(executionId, total);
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
