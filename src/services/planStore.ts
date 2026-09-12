import type { IExecutionStore } from "./stores.js";

/**
 * Accepted-plan store: adapter over the execution ledger's `plans` table,
 * not a second authority. Dispatch persists the accepted plan (manifest
 * version, feature, input revision) before scheduling; scheduling retries
 * and Workflow resumes read it back instead of minting new versions.
 */
export interface AcceptedPlan {
  executionId: string;
  manifestVersion: string;
  feature: string;
  inputRevision: string;
}

export async function recordAcceptedPlan(
  execStore: IExecutionStore,
  operationId: string,
  plan: AcceptedPlan,
  nowMs: number,
): Promise<boolean> {
  return execStore.putPlan(
    operationId,
    plan.executionId,
    plan.manifestVersion,
    plan.feature,
    plan.inputRevision,
    nowMs,
  );
}

export async function readAcceptedPlan(
  execStore: IExecutionStore,
  operationId: string,
): Promise<AcceptedPlan | null> {
  const row = await execStore.getPlan(operationId);
  if (!row) return null;
  return {
    executionId: row.execution_id,
    manifestVersion: row.manifest_version,
    feature: row.feature,
    inputRevision: row.input_revision,
  };
}
