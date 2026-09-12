import { careerManifest } from "../agents/career-talent-strategist/manifest.js";
import { educatorManifest } from "../agents/senior-educator/manifest.js";
import { WorkerError } from "../gateway/errors.js";

export interface ActionRoute {
  agentId: string;
  agentVersion: string;
  feature: string;
  /** SSE streaming response. */
  stream: boolean;
}

/**
 * Product × method × feature allowlist, derived from the manifests so new
 * features cannot drift out of sync. A product may only reach its own
 * features: SkillPassport owns the full catalogue except LTE-only
 * evaluation, and LTE reaches exactly its evaluation feature. Unknown
 * features are invalid input; known-but-dormant or out-of-product features
 * are access denials — all deny pre-spend.
 */
function educatorFeaturesFor(product: "skillpassport" | "lte"): readonly string[] {
  const all = Object.keys(educatorManifest.features);
  return product === "lte" ? all.filter((f) => f === "grade-submission") : all.filter((f) => f !== "grade-submission");
}

const PRODUCT_METHODS: Record<string, Record<string, () => readonly string[]>> = {
  skillpassport: {
    careerTalentStrategist: () => Object.keys(careerManifest.features),
    seniorEducator: () => educatorFeaturesFor("skillpassport"),
  },
  lte: {
    seniorEducator: () => educatorFeaturesFor("lte"),
  },
};

export function resolveAction(product: string, method: string, feature: string): ActionRoute {
  const allowed = PRODUCT_METHODS[product]?.[method]?.();
  if (!allowed || !allowed.includes(feature)) {
    throw new WorkerError("INVALID_INPUT", `Unknown action '${product}.${method}.${feature}'`);
  }
  // Route only: enablement stays with the manifest check in admission, so
  // unknown actions are INVALID_INPUT while dormant-but-known actions deny
  // later as FEATURE_ACCESS_DENIED. Never conflate the two here.
  if (method === "careerTalentStrategist") {
    const entry = (careerManifest.features as Record<string, { stream: boolean } | undefined>)[feature];
    if (!entry) throw new WorkerError("INVALID_INPUT", `Unknown action '${product}.${method}.${feature}'`);
    return {
      agentId: careerManifest.id,
      agentVersion: careerManifest.version,
      feature,
      stream: entry.stream,
    };
  }
  if (method === "seniorEducator") {
    const entry = (educatorManifest.features as Record<string, { stream: boolean } | undefined>)[feature];
    if (!entry) throw new WorkerError("INVALID_INPUT", `Unknown action '${product}.${method}.${feature}'`);
    return {
      agentId: educatorManifest.id,
      agentVersion: educatorManifest.version,
      feature,
      stream: entry.stream,
    };
  }
  throw new WorkerError("INVALID_INPUT", `Unknown action '${product}.${method}.${feature}'`);
}
