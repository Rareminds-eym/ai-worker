import { careerManifest } from "../agents/career-talent-strategist/manifest.js";
import type { RouterCatalogueEntry } from "./prompts/v1.js";

/**
 * v1 door-executable tasks per agent. The door only advertises tasks whose
 * inputs are fully plannable from the help-box message with no authorized
 * context reads (blueprint §3.1 bounded initial scope): career chat and
 * keywords. Every other feature needs its executor + activation evidence
 * before it appears here — the planner can never be routed work the door
 * cannot run. Entries are further filtered by manifest enablement at call
 * time, so dormant tasks stay unplannable.
 */
const DOOR_EXECUTABLE: Record<string, string[]> = {
  [careerManifest.id]: ["chat", "keywords"],
};

/**
 * Per-product door catalogue. LTE has no v1-executable tasks (its only
 * feature needs a full submission context), so its catalogue is empty and
 * the door answers unsupported with zero model spend until an LTE executor
 * lands. Unknown products get no catalogue (admission denies them first).
 */
export function buildFrontDoorCatalogue(product: string): RouterCatalogueEntry[] {
  if (product !== "skillpassport") return [];
  const features = (DOOR_EXECUTABLE[careerManifest.id] ?? []).filter((feature) => {
    const policy = careerManifest.features[feature as keyof typeof careerManifest.features] as
      | { enabled: boolean }
      | undefined;
    return policy?.enabled === true;
  });
  if (features.length === 0) return [];
  return [
    {
      agentId: careerManifest.id,
      version: careerManifest.version,
      useWhen: "open-ended help-box turns routable to career chat or keyword tasks",
      features,
    },
  ];
}
