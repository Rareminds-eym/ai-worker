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
  opts: { batchLimit?: number; stuckAfterMs?: number } = {},
): Promise<ReconcileReport> {
  const batchLimit = Math.max(1, Math.min(100, opts.batchLimit ?? 25));
  const stuckAfterMs = opts.stuckAfterMs ?? 15 * 60 * 1000;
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

  return {
    redelivered,
    stuck: stuck.map((s) => ({ executionId: s.id, createdAt: s.created_at })),
  };
}
