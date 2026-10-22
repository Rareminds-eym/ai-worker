import { WorkerError } from "../../gateway/errors.js";
import {
  CONTEXT_MAX_BYTES,
  CONTEXT_MAX_ITEMS,
  utf8Bytes,
  type ContextItem,
} from "@rareminds-eym/ai-protocol";

export interface MinimizationCriteria {
  kindMustBeRequired: boolean;
  preferProvenance: boolean;
}

export interface MinimizationResult {
  kept: ContextItem[];
  /** Kinds that ended up with no surviving item (not permitted, or dropped by a cap). */
  droppedKinds: string[];
  /** References of items dropped by the item or byte cap. */
  droppedReferences: string[];
}

/**
 * Deterministic minimization to the requesting task's minimum needs.
 *
 * - Only explicitly permitted kinds survive; scope is never expanded.
 * - Mandatory kinds are offered to the budget before optional ones, so
 *   optional evidence can never evict mandatory evidence.
 * - Sizes are measured in UTF-8 bytes, not UTF-16 code units.
 * - An item that does not fit is skipped rather than ending the scan, so a
 *   later smaller item can still be used. Everything dropped is reported.
 */
export function minimizeEvidence(
  items: ContextItem[],
  permittedKinds: string[],
  requiredKinds: string[],
  maxItems: number,
  criteria: MinimizationCriteria,
): MinimizationResult {
  if (maxItems < 1 || maxItems > CONTEXT_MAX_ITEMS) {
    throw new WorkerError("INVALID_INPUT", "maxItems outside allowed bounds");
  }
  const permitted = new Set(permittedKinds);
  const required = new Set(requiredKinds);
  const candidates = criteria.kindMustBeRequired
    ? items.filter((item) => permitted.has(item.kind))
    : [...items];
  const ordered = orderCandidates(candidates, required, criteria);
  const kept: ContextItem[] = [];
  const droppedReferences: string[] = [];
  let bytes = 0;
  for (const item of ordered) {
    if (kept.length >= maxItems) {
      droppedReferences.push(item.reference);
      continue;
    }
    const size = utf8Bytes(item.text);
    if (bytes + size > CONTEXT_MAX_BYTES) {
      droppedReferences.push(item.reference);
      continue;
    }
    bytes += size;
    kept.push(item);
  }
  const keptKinds = new Set(kept.map((item) => item.kind));
  const droppedKinds = [...new Set(items.map((item) => item.kind))].filter((kind) => !keptKinds.has(kind));
  return { kept, droppedKinds, droppedReferences };
}

/** Mandatory kinds first, then better provenance. Stable within each group. */
function orderCandidates(
  candidates: ContextItem[],
  required: Set<string>,
  criteria: MinimizationCriteria,
): ContextItem[] {
  const rank = (item: ContextItem): number => (required.has(item.kind) ? 0 : 1);
  return [...candidates].sort((a, b) => {
    const rankDelta = rank(a) - rank(b);
    if (rankDelta !== 0) return rankDelta;
    if (criteria.preferProvenance) {
      const provenanceDelta = Number(Boolean(b.revision)) - Number(Boolean(a.revision));
      if (provenanceDelta !== 0) return provenanceDelta;
    }
    return 0;
  });
}
