import type { IExecutionStore } from "./stores.js";

export interface ReconcileDeps {
  execStore: IExecutionStore;
  sendUsage: (message: { outboxId: number; executionId: string }) => Promise<void>;
  nowMs: () => number;
  onAlert: (alert: { kind: string; detail: string }) => void;
}

export interface ReconcileReport {
  redelivered: number;
  stuck: Array<{ executionId: string; createdAt: number }>;
  staleInvocationsReported: number;
}

/**
 * Evidence-driven recovery sweep. Idempotent by construction:
 * - redelivery re-sends outbox rows; the consumer dedupes on recordUsage.
 * - stuck executions are ALERTED, never auto-settled or auto-retried —
 *   reservations stay conservative until a human or a reviewed policy acts.
 * Bounded batches only; leases arrive with multi-instance scheduling needs.
 */
export async function reconcile(
  deps: ReconcileDeps,
  opts: { batchLimit?: number; stuckAfterMs?: number; staleInvocationAfterMs?: number } = {},
): Promise<ReconcileReport> {
  const batchLimit = Math.max(1, Math.min(100, opts.batchLimit ?? 25));
  const stuckAfterMs = opts.stuckAfterMs ?? 15 * 60 * 1000;
  const staleAfterMs = opts.staleInvocationAfterMs ?? 60 * 60 * 1000;
  const now = deps.nowMs();

  let redelivered = 0;
  const pending = await deps.execStore.listUndelivered(batchLimit);
  for (const row of pending) {
    try {
      await deps.sendUsage({ outboxId: row.id, executionId: row.execution_id });
      redelivered += 1;
    } catch {
      deps.onAlert({ kind: "usage-resend-failed", detail: `outbox=${row.id} execution=${row.execution_id}` });
    }
  }

  const stuck = await deps.execStore.listRunningBefore(now - stuckAfterMs, batchLimit);
  for (const s of stuck) {
    deps.onAlert({ kind: "stuck-execution", detail: `execution=${s.id} created_at=${s.created_at}` });
  }

  // Crash-boundary sweep: invocations dispatched but never outcome-recorded.
  // Exactly one unknown-outcome outbox event each; the consumer alerts once
  // and the SSO pending usage keeps the durable signal for waiver/ops.
  let staleInvocationsReported = 0;
  try {
    const stale = await deps.execStore.listStaleCreditInvocations(now - staleAfterMs, batchLimit);
    for (const s of stale) {
      const outboxId = await deps.execStore.outboxAppendOnce(
        s.execution_id,
        `unknown:${s.invocation_id}`,
        JSON.stringify({
          kind: "credit-invocation-unknown",
          executionId: s.execution_id,
          operationRecordId: s.operation_record_id,
          invocationId: s.invocation_id,
          model: s.model,
        }),
      );
      await deps.execStore.markCreditStaleReported(s.invocation_id, now);
      try {
        await deps.sendUsage({ outboxId, executionId: s.execution_id });
      } catch {
        deps.onAlert({ kind: "usage-resend-failed", detail: `outbox=${outboxId} execution=${s.execution_id}` });
      }
      staleInvocationsReported += 1;
    }
  } catch (err) {
    deps.onAlert({
      kind: "stale-sweep-failed",
      detail: err instanceof Error ? err.message : String(err),
    });
  }

  return {
    redelivered,
    stuck: stuck.map((s) => ({ executionId: s.id, createdAt: s.created_at })),
    staleInvocationsReported,
  };
}
