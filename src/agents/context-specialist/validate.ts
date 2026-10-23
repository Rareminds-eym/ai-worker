import type { ContextItem } from "@rareminds-eym/ai-protocol";

/** Default provenance staleness horizon (ms) for kinds without a specific policy. */
export const STALENESS_HORIZON_MS = 30 * 60 * 1000;

/**
 * Per-kind freshness horizons (ms). A reviewed static guide, a live account
 * balance and a learner's own profile do not decay at the same rate, so each
 * kind carries its own horizon (default 30 minutes).
 */
export const FRESHNESS_HORIZON_BY_KIND: Readonly<Record<string, number>> = Object.freeze({
  "account.balance": 5 * 60 * 1000,
  "platform.guide": 7 * 24 * 60 * 60 * 1000,
  "learner.profile": 30 * 24 * 60 * 60 * 1000,
  "learner.skills": 30 * 24 * 60 * 60 * 1000,
  "assessment.summary": 180 * 24 * 60 * 60 * 1000,
  "learner.courses": 7 * 24 * 60 * 60 * 1000,
  "learner.progress": 7 * 24 * 60 * 60 * 1000,
  "opportunities.recommended": 24 * 60 * 60 * 1000,
  'roles.recommended': 10 * 60 * 1000,
  'courses.recommended': 10 * 60 * 1000,
});

/**
 * Clock-skew tolerance (ms). A timestamp slightly ahead of now is tolerated;
 * further ahead is untrustworthy provenance and is never used as evidence.
 */
export const FUTURE_TOLERANCE_MS = 60 * 1000;

/** Freshness horizon for one evidence kind. */
export function horizonForKind(kind: string): number {
  return FRESHNESS_HORIZON_BY_KIND[kind] ?? STALENESS_HORIZON_MS;
}

export interface ProvenanceReport {
  /** Items carrying both source and reference. Staleness is reported, never hidden. */
  valid: ContextItem[];
  /** References observed as stale (older than the kind's horizon, or caller-declared). */
  staleReferences: string[];
  /** References with unusable provenance: unparseable or future timestamps. */
  invalidReferences: string[];
}

function parseTimestamp(value: string | undefined): number | null {
  if (!value) return null;
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? null : parsed;
}

/**
 * Content age of an item.
 *
 * `gatheredAt` is when the evidence was *fetched*, so a freshly fetched row
 * always looks current �?" that would make every product projection look
 * fresh. `revision` carries the content's own version (the row's
 * `updated_at` for product evidence), so it is the better age source when
 * it parses as a timestamp. Revisions are opaque by contract, so a hash or
 * an opaque `v2` marker is identity, not staleness; `gatheredAt` is the
 * fallback for those.
 */
export function contentAgeMs(item: ContextItem, nowMs: number): number | null {
  const revisionMs = item.revision && /^\d{4}-\d{2}-\d{2}T/.test(item.revision) ? parseTimestamp(item.revision) : null;
  const gatheredAtMs = parseTimestamp(item.gatheredAt);
  const stamp = revisionMs ?? gatheredAtMs;
  if (stamp === null) return null;
  return nowMs - stamp;
}

/**
 * Provenance and freshness checks on already-gathered context. Every item
 * must carry source + reference. Items with an unusable `gatheredAt`
 * timestamp are reported as invalid and never treated as usable evidence;
 * an opaque `revision` is allowed, because `revision` is identity, not a
 * freshness stamp. Missing data is reported by the caller against required
 * kinds �?" never invented.
 */
export function checkProvenance(items: ContextItem[], nowMs: number): ProvenanceReport {
  const valid: ContextItem[] = [];
  const staleReferences: string[] = [];
  const invalidReferences: string[] = [];
  for (const item of items) {
    if (!item.source || !item.reference) continue;
    const revisionMs = item.revision && /^\d{4}-\d{2}-\d{2}T/.test(item.revision) ? parseTimestamp(item.revision) : null;
    const gatheredAtMs = parseTimestamp(item.gatheredAt);
    if (item.gatheredAt !== undefined && gatheredAtMs === null) {
      invalidReferences.push(item.reference);
      continue;
    }
    const stamp = revisionMs ?? gatheredAtMs;
    if (stamp === null) {
      // Unstamped: never trusted as fresh, but still a real observation.
      valid.push(item);
      staleReferences.push(item.reference);
      continue;
    }
    const ageMs = nowMs - stamp;
    if (ageMs < -FUTURE_TOLERANCE_MS) {
      // Future timestamp: provenance cannot be trusted, so it is never usable.
      invalidReferences.push(item.reference);
      continue;
    }
    valid.push(item);
    if (item.stale === true || ageMs > horizonForKind(item.kind)) {
      staleReferences.push(item.reference);
    }
  }
  return { valid, staleReferences, invalidReferences };
}
