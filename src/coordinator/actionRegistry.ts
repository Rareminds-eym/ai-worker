import { careerManifest } from "../agents/career-talent-strategist/manifest.js";
import { getFeaturePolicy as getCareerFeaturePolicy } from "../agents/career-talent-strategist/manifest.js";
import { educatorManifest } from "../agents/senior-educator/manifest.js";
import { getFeaturePolicy as getEducatorFeaturePolicy } from "../agents/senior-educator/manifest.js";
import { WorkerError } from "../gateway/errors.js";

export interface ActionRoute {
  agentId: string;
  agentVersion: string;
  feature: string;
  /** SSE streaming response. */
  stream: boolean;
}

/**
 * Fixed action routing. Message text never selects an agent; only this
 * table plus the caller's manifest do. Unknown features are invalid input;
 * known-but-dormant features are access denials — both deny pre-spend.
 */
export function resolveAction(product: string, method: string, feature: string): ActionRoute {
  // LTE may only reach its own evaluation feature: the first cross-app
  // surface. Every other product/method/feature combination stays denied.
  const isLteEvaluation = product === "lte" && method === "seniorEducator" && feature === "grade-submission";
  if (product !== "skillpassport" && !isLteEvaluation) {
    throw new WorkerError("INVALID_INPUT", `Unknown action '${product}.${method}.${feature}'`);
  }
  if (method === "careerTalentStrategist") {
    const policy = getCareerFeaturePolicy(feature);
    return {
      agentId: careerManifest.id,
      agentVersion: careerManifest.version,
      feature,
      stream: policy.stream,
    };
  }
  if (method === "seniorEducator") {
    const policy = getEducatorFeaturePolicy(feature);
    return {
      agentId: educatorManifest.id,
      agentVersion: educatorManifest.version,
      feature,
      stream: policy.stream,
    };
  }
  throw new WorkerError("INVALID_INPUT", `Unknown action '${product}.${method}.${feature}'`);
}
