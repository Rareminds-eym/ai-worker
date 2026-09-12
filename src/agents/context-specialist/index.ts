import { WorkerError } from "../../gateway/errors.js";
import {
  ContextBundleSchema,
  ContextRequestSchema,
  type ContextBundle,
  type ContextRequest,
} from "./schemas.js";
import { minimizeEvidence } from "./filter.js";
import { checkProvenance } from "./validate.js";
import { RELEVANCE_CRITERIA } from "./prompts/skillpassport/v1.js";

/**
 * Gather → validate → filter → organize pipeline runner. Pure and
 * deterministic: operates only on caller-supplied authorized evidence,
 * performs no reads, calls no model, delegates to nobody, and can never
 * return its own `needs_context`. Unusable until the gather contract,
 * target-scope checks and non-recursion proofs pass review (manifest
 * denies first).
 */
export function runGather(raw: unknown, nowMs = Date.now()): ContextBundle {
  const parsed = ContextRequestSchema.safeParse(raw);
  if (!parsed.success) {
    throw new WorkerError("INVALID_INPUT", "Malformed context request");
  }
  const input: ContextRequest = parsed.data;
  const { kept } = minimizeEvidence(input.items, input.requiredEvidence, input.maxItems, RELEVANCE_CRITERIA);
  const { valid, staleReferences } = checkProvenance(kept, nowMs);
  const keptKinds = new Set(valid.map((item) => item.kind));
  const missing = input.requiredEvidence.filter((kind) => !keptKinds.has(kind));
  const sources = [...new Set(valid.map((item) => item.source))];
  const bundle: ContextBundle = {
    evidence: valid,
    sources,
    missing,
    stale: staleReferences,
    gatheredAt: new Date(nowMs).toISOString(),
  };
  const checked = ContextBundleSchema.safeParse(bundle);
  if (!checked.success) {
    throw new WorkerError("INTERNAL_ERROR", "Assembled bundle failed validation");
  }
  return checked.data;
}
