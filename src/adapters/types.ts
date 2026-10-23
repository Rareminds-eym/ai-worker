import type { ContextBundle, EvidenceKind } from "@rareminds-eym/ai-protocol";

/**
 * Product adapter registry types.
 *
 * An adapter reads evidence for ONE verified product through that product's
 * own authorized API. The worker never holds product database credentials,
 * and the destination is never taken from a request — it comes from the
 * registry, keyed by the product the gateway already verified.
 */

/** Everything an adapter is allowed to know about the request. */
export interface EvidenceAdapterRequest {
  /** Verified product the execution was admitted for. */
  product: string;
  /** Verified actor id (SSO subject). */
  actorId: string;
  /** Verified tenant, when the product is tenant-scoped. */
  tenantId?: string;
  /** The already-selected task, e.g. `careerTalentStrategist.chat`. */
  task: string;
  query?: string;
  catalogPins?: Array<{kind:'role'|'course';id:string;revision:string}>;
  /** Root execution time remaining; local transport budget, never authority. */
  remainingMs?: number;
  /** Allowlisted evidence kinds the task needs. */
  kinds: EvidenceKind[];
  /** Task-required resource references; the product reauthorizes each one. */
  resources: Array<{ kind: string; id: string }>;
  /** Correlation id for logs. */
  requestId: string;
}

/**
 * Typed outcome of one evidence read.
 *
 * The four failure shapes stay distinct on purpose: an absent kind is not an
 * error, and an unavailable service is not a forbidden resource. Callers
 * decide the policy; the adapter only reports what happened.
 */
export type EvidenceOutcome =
  | { kind: "ok"; bundle: ContextBundle }
  /** The product answered, but at least one required kind had no data. */
  | { kind: "absent"; bundle: ContextBundle }
  /** The product refused: wrong product, wrong audience, or unowned resource. */
  | { kind: "forbidden"; reason: string }
  /** The product could not be reached, timed out, or answered with an error. */
  | { kind: "unavailable"; reason: string }
  /** The product answered with something that does not satisfy the contract. */
  | { kind: "malformed"; reason: string };

export interface EvidenceAdapter {
  /** The verified product this adapter serves. */
  readonly product: string;
  loadEvidence(request: EvidenceAdapterRequest): Promise<EvidenceOutcome>;
}
