import type { ContextItem } from "./schemas.js";

/** Provenance staleness horizon for v1 (ms). Items without timestamps are never trusted as fresh. */
export const STALENESS_HORIZON_MS = 30 * 60 * 1000;

export interface ProvenanceReport {
  valid: ContextItem[];
  staleReferences: string[];
}

/**
 * Provenance and staleness checks on already-gathered context. Every item
 * must carry source + reference; staleness is marked, never hidden. Missing
 * data is reported by the caller against required kinds — never invented.
 */
export function checkProvenance(items: ContextItem[], nowMs: number): ProvenanceReport {
  const valid: ContextItem[] = [];
  const staleReferences: string[] = [];
  for (const item of items) {
    if (!item.source || !item.reference) continue;
    valid.push(item);
    const age = item.gatheredAt ? nowMs - Date.parse(item.gatheredAt) : Number.POSITIVE_INFINITY;
    if (item.stale === true || Number.isNaN(age) || age > STALENESS_HORIZON_MS) {
      staleReferences.push(item.reference);
    }
  }
  return { valid, staleReferences };
}
