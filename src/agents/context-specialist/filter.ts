import { WorkerError } from "../../gateway/errors.js";
import { CONTEXT_MAX_BYTES, CONTEXT_MAX_ITEMS } from "./schemas.js";
import type { ContextItem } from "./schemas.js";

/**
 * Deterministic minimization to the requesting task's minimum needs.
 * Drops non-required kinds, enforces item/byte caps (first-kept wins),
 * and reports what was removed instead of silently discarding it.
 */
export function minimizeEvidence(
  items: ContextItem[],
  requiredKinds: string[],
  maxItems: number,
  criteria: { kindMustBeRequired: boolean; preferProvenance: boolean },
): { kept: ContextItem[]; droppedKinds: string[] } {
  if (maxItems < 1 || maxItems > CONTEXT_MAX_ITEMS) {
    throw new WorkerError("INVALID_INPUT", "maxItems outside allowed bounds");
  }
  const required = new Set(requiredKinds);
  const candidates = criteria.kindMustBeRequired
    ? items.filter((item) => required.has(item.kind))
    : [...items];
  const droppedKinds = [...new Set(items.map((item) => item.kind))].filter((kind) => !required.has(kind));
  const ordered = criteria.preferProvenance
    ? [...candidates].sort((a, b) => Number(Boolean(b.revision)) - Number(Boolean(a.revision)))
    : candidates;
  const kept: ContextItem[] = [];
  let bytes = 0;
  for (const item of ordered) {
    if (kept.length >= maxItems) break;
    const size = item.text.length;
    if (bytes + size > CONTEXT_MAX_BYTES) break;
    bytes += size;
    kept.push(item);
  }
  return { kept, droppedKinds };
}
