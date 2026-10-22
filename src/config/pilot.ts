/**
 * Rollout flags for the orchestrator-only Career path (V2 phase 5).
 *
 * The flag is **off by default** and the decision is **operation-sticky**:
 * the same operation always takes the same path, so a retry can never
 * silently switch between the old and the new generator. The path is chosen
 * before the first dispatch, and a failure on the new path never falls back
 * to the old one.
 */

/** Flag values accepted from configuration. */
export type PilotMode = "off" | "on" | "rollout";

export interface PilotFlag {
  mode: PilotMode;
  /** Percentage of operations on the new path when mode is "rollout" (0-100). */
  percentage: number;
}

/**
 * Parse the flag from configuration.
 *
 * `off` (the default) keeps every operation on the existing path.
 * `on` sends every operation to the new path.
 * `rollout` sends a stable percentage, chosen per operation.
 */
export function parsePilotFlag(value: string | undefined, percentage = 0): PilotFlag {
  const raw = (value ?? "off").trim().toLowerCase();
  if (raw === "on" || raw === "true" || raw === "1") return { mode: "on", percentage: 100 };
  if (raw === "rollout") {
    const bounded = Math.max(0, Math.min(100, Math.floor(percentage)));
    return { mode: "rollout", percentage: bounded };
  }
  return { mode: "off", percentage: 0 };
}

/**
 * Stable bucket for an operation id.
 *
 * A plain FNV-1a hash: the same operation id always lands in the same
 * bucket, in every process, without coordination.
 */
export function operationBucket(operationId: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < operationId.length; i += 1) {
    hash ^= operationId.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash % 100;
}

/**
 * Decide whether one operation takes the orchestrator-only path.
 *
 * The decision is made from the operation id alone, so it is stable across
 * retries and across processes.
 */
export function shouldUseOrchestratorPath(operationId: string, flag: PilotFlag): boolean {
  if (flag.mode === "off") return false;
  if (flag.mode === "on") return true;
  return operationBucket(operationId) < flag.percentage;
}
