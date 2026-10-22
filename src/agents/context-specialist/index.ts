import { WorkerError } from "../../gateway/errors.js";
import {
  ContextBundleSchema,
  CONTEXT_MAX_BYTES,
  utf8Bytes,
  type ContextBundle,
} from "@rareminds-eym/ai-protocol";
import { ContextRequestSchema, type ContextRequest } from "./schemas.js";
import { minimizeEvidence } from "./filter.js";
import { checkProvenance } from "./validate.js";
import { RELEVANCE_CRITERIA } from "./policy.js";

/**
 * Gather → validate → filter → organize pipeline runner. Pure and
 * deterministic: operates only on caller-supplied authorized evidence,
 * performs no reads, calls no model, delegates to nobody, and can never
 * return its own `needs_context`. Unusable until the gather contract,
 * target-scope checks and non-recursion proofs pass review (manifest
 * denies first).
 *
 * Freshness contract:
 * - Mandatory evidence must be fresh. A stale mandatory item is never handed
 *   to a persona; its kind is reported as missing instead.
 * - Optional evidence may be stale: it is kept and explicitly marked.
 * - Evidence with unusable provenance (unparseable or future timestamp) is
 *   never usable, whatever its kind.
 */
export function runGather(raw: unknown, nowMs = Date.now()): ContextBundle {
  const parsed = ContextRequestSchema.safeParse(raw);
  if (!parsed.success) {
    throw new WorkerError("INVALID_INPUT", "Malformed context request");
  }
  const input: ContextRequest = parsed.data;
  const required = [...input.requiredEvidence];
  const requiredSet = new Set(required);
  const optional = input.optionalEvidence.filter((kind) => !requiredSet.has(kind));
  const permitted = [...required, ...optional];

  const { kept } = minimizeEvidence(input.items, permitted, required, input.maxItems, RELEVANCE_CRITERIA);
  const { valid, staleReferences, invalidReferences } = checkProvenance(kept, nowMs);
  const staleSet = new Set(staleReferences);
  const invalidSet = new Set(invalidReferences);

  const usable = valid.filter((item) => {
    if (invalidSet.has(item.reference)) return false;
    // Mandatory stale evidence is withheld: a persona must never personalize
    // from an outdated projection.
    if (staleSet.has(item.reference) && requiredSet.has(item.kind)) return false;
    return true;
  });
  const evidence = usable.map((item) =>
    staleSet.has(item.reference) ? { ...item, stale: true } : item,
  );

  const bundle: ContextBundle = {
    evidence,
    sources: [],
    missing: [],
    absent: [],
    stale: staleReferences,
    invalid: invalidReferences,
    gatheredAt: new Date(nowMs).toISOString(),
  };
  const finalize = () => {
    bundle.sources = [...new Set(bundle.evidence.map(item => item.source))];
    const freshKinds = new Set(bundle.evidence.filter(item => !item.stale).map(item => item.kind));
    bundle.missing = required.filter(kind => !freshKinds.has(kind));
    const presentKinds = new Set(bundle.evidence.map(item => item.kind));
    bundle.absent = optional.filter(kind => !presentKinds.has(kind));
  };
  finalize();
  // Measure the final serialized shape including missing markers after each eviction.
  // Optional evidence is evicted first; never evict a required kind to retain an optional one.
  const dropOrder = [...bundle.evidence].sort((a, b) =>
    Number(requiredSet.has(a.kind)) - Number(requiredSet.has(b.kind)) ||
    Number(!a.stale) - Number(!b.stale));
  for (const candidate of dropOrder) {
    if (utf8Bytes(JSON.stringify(bundle)) <= CONTEXT_MAX_BYTES) break;
    const index = bundle.evidence.indexOf(candidate);
    if (index >= 0) bundle.evidence.splice(index, 1);
    finalize();
  }
  if (utf8Bytes(JSON.stringify(bundle)) > CONTEXT_MAX_BYTES) {
    throw new WorkerError("INVALID_INPUT", "Context metadata exceeds the byte budget");
  }
  const checked = ContextBundleSchema.safeParse(bundle);
  if (!checked.success) {
    throw new WorkerError("INTERNAL_ERROR", "Assembled bundle failed validation");
  }
  return checked.data;
}
