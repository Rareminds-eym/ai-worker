import { WorkerError } from "../../gateway/errors.js";
import type { NavigatorAnswer } from "./schemas.js";
import { NavigatorFeatureSchema, type NavigatorFeature } from "./schemas.js";
import { searchDocs } from "./docsSearch.js";
import { getAccountView } from "./account.js";

/** Thin navigation runner: validates the feature, then delegates. Manifest gating happens upstream. */
export function runNavigatorFeature(feature: string, raw: unknown): Promise<NavigatorAnswer> {
  const parsed = NavigatorFeatureSchema.safeParse(feature);
  if (!parsed.success) throw new WorkerError("INVALID_INPUT", `Unknown navigator feature '${feature}'`);
  const name: NavigatorFeature = parsed.data;
  switch (name) {
    case "navigate":
    case "feature-info":
      return searchDocs(raw);
    case "account-info":
      return getAccountView(raw);
  }
}
