/**
 * Generic deterministic relevance policy. Single source of truth imported by
 * `filter.ts` — deterministic minimization only. Model relevance judgment
 * stays off until a task policy explicitly requires (and budgets) it.
 */
export const RELEVANCE_VERSION = "1.0.0";

export interface RelevanceCriteria {
  version: string;
  /** Keep an item only when its kind is required for the requesting purpose. */
  kindMustBeRequired: boolean;
  /** Prefer items carrying revision + gatheredAt provenance. */
  preferProvenance: boolean;
  /** Never expand scope: unknown kinds are dropped, never fetched. */
  neverExpandScope: boolean;
}

export const RELEVANCE_CRITERIA: RelevanceCriteria = {
  version: RELEVANCE_VERSION,
  kindMustBeRequired: true,
  preferProvenance: true,
  neverExpandScope: true,
};
