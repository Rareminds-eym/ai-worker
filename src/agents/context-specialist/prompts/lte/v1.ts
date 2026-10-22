/**
 * Relevance criteria v1 (LTE). Same deterministic pipeline as the
 * SkillPassport pack; only the product scope marker differs. Imported by
 * `filter.ts` when the requesting task is LTE-scoped.
 */
export const LTE_RELEVANCE_VERSION = "1.0.0";

export interface LteRelevanceCriteria {
  version: string;
  product: "lte";
  kindMustBeRequired: boolean;
  preferProvenance: boolean;
  neverExpandScope: boolean;
}

export const LTE_RELEVANCE_CRITERIA: LteRelevanceCriteria = {
  version: LTE_RELEVANCE_VERSION,
  product: "lte",
  kindMustBeRequired: true,
  preferProvenance: true,
  neverExpandScope: true,
};
