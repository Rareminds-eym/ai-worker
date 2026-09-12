/**
 * Per-product front-door admission mapping (blueprint §3.1). The door is
 * read-only guidance: each product maps to its existing entitlement key,
 * resolved against the caller's assertion claims before spend. Products not
 * listed here are denied. Key choices are pre-cutover decisions requiring
 * product review at activation — LTE has no AI-specific key today, so its
 * door maps to its evaluation entitlement until one is defined.
 */
export const FRONT_DOOR_PRODUCTS = ["skillpassport", "lte"] as const;

export type FrontDoorProduct = (typeof FRONT_DOOR_PRODUCTS)[number];

export const FRONT_DOOR_FEATURE_KEY: Record<FrontDoorProduct, string> = {
  skillpassport: "career_ai",
  lte: "artifact_evaluation",
};

export function frontDoorFeatureKey(product: string): string | null {
  if (product === "skillpassport" || product === "lte") return FRONT_DOOR_FEATURE_KEY[product];
  return null;
}
