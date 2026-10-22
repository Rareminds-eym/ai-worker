import { ContextBundleSchema, type ContextBundle } from "@rareminds-eym/ai-protocol";
import type { ContextSnapshotClaim, ContextSnapshotRecord } from "../services/stores.js";

/**
 * Pinned context snapshots.
 *
 * A snapshot freezes the evidence selected for one stable root/turn/task so
 * a retry of the same turn reuses the same evidence instead of reading the
 * product again and getting a different answer.
 *
 * The rules this service enforces:
 * - The claim is atomic: exactly one caller owns the scope. Concurrent
 *   callers reuse the winner's snapshot or are told it is in progress.
 * - The same scope with a different input hash is a conflict and is never
 *   silently replaced.
 * - A snapshot is re-authorized on replay: revoked access denies the replay
 *   even though the evidence is still pinned.
 * - A persistence failure stops new inference. It never degrades into an
 *   unpinned read.
 */

/** How long a pinned snapshot stays usable. */
export const CONTEXT_SNAPSHOT_TTL_MS = 10 * 60 * 1000;

/** The store surface the service needs (satisfied by the execution store). */
export interface ContextSnapshotStore {
  claimContextSnapshot(snapshot: ContextSnapshotClaim): Promise<boolean>;
  getContextSnapshot(rootId: string, turnId: string, taskId: string): Promise<ContextSnapshotRecord | null>;
  completeContextSnapshot(
    rootId: string,
    turnId: string,
    taskId: string,
    bundle: string,
    knowledgeVersion: string | null,
    now: number,
    expiresAt: number,
  ): Promise<boolean>;
  deleteContextSnapshot(rootId: string, turnId: string, taskId: string): Promise<boolean>;
}

export interface SnapshotScope {
  rootId: string;
  turnId: string;
  taskId: string;
}

export interface SnapshotClaimInput extends SnapshotScope {
  /** Hash of the task input. A different hash on the same scope is a conflict. */
  inputHash: string;
  productId: string;
  actorId: string;
  /** Verified tenant, when the product is tenant-scoped. Part of the identity. */
  tenantId?: string;
  resources: Array<{ kind: string; id: string }>;
  nowMs?: number;
  ttlMs?: number;
}

export type SnapshotClaimOutcome =
  /** This caller owns the scope and must gather, then complete it. */
  | { kind: "claimed"; snapshotId: string; expiresAt: number }
  /** A ready snapshot exists for the same input: reuse it. */
  | { kind: "reused"; snapshot: ContextSnapshotRecord; bundle: ContextBundle }
  /** Another caller is still gathering this scope. */
  | { kind: "in_progress" }
  /** The same scope was claimed with different input — never replaced silently. */
  | { kind: "conflict"; reason: string }
  /** The pinned snapshot failed to persist: new inference must stop. */
  | { kind: "failed"; reason: string };

/**
 * Claim the snapshot scope.
 *
 * Returns `claimed` for the single winner. A later caller with the same
 * input hash either reuses the ready snapshot or is told the claim is still
 * in progress. A different input hash on the same scope is a conflict.
 */
export async function claimSnapshot(
  store: ContextSnapshotStore,
  input: SnapshotClaimInput,
): Promise<SnapshotClaimOutcome> {
  const now = input.nowMs ?? Date.now();
  const ttl = input.ttlMs ?? CONTEXT_SNAPSHOT_TTL_MS;
  const expiresAt = now + ttl;
  const resources = JSON.stringify(input.resources);
  const tenantId = input.tenantId ?? "";
  const claim: ContextSnapshotClaim = {
    snapshotId: `${input.rootId}:${input.turnId}:${input.taskId}`,
    rootId: input.rootId,
    turnId: input.turnId,
    taskId: input.taskId,
    inputHash: input.inputHash,
    productId: input.productId,
    actorId: input.actorId,
    tenantId,
    resources,
    now,
    expiresAt,
  };

  try {
    if (await store.claimContextSnapshot(claim)) {
      return { kind: "claimed", snapshotId: claim.snapshotId, expiresAt };
    }
  } catch (error) {
    return { kind: "failed", reason: describe(error) };
  }

  let existing: ContextSnapshotRecord | null = null;
  try {
    existing = await store.getContextSnapshot(input.rootId, input.turnId, input.taskId);
  } catch (error) {
    return { kind: "failed", reason: describe(error) };
  }
  if (!existing) {
    // The row vanished between the claim and the read (retention). Try once
    // more; if it is still gone the scope is contended, not failed.
    try {
      if (await store.claimContextSnapshot(claim)) {
        return { kind: "claimed", snapshotId: claim.snapshotId, expiresAt };
      }
    } catch (error) {
      return { kind: "failed", reason: describe(error) };
    }
    return { kind: "in_progress" };
  }

  // Identity is more than the input hash: the same scope replayed by a
  // different product, actor, tenant or resource set is not the same read.
  // `probe.kind !== "forbidden"` is deliberately not used here — a quiet
  // mismatch must be a conflict, not a silent reuse.
  const pinnedResources = JSON.stringify(input.resources);
  if (
    existing.input_hash !== input.inputHash ||
    existing.product_id !== input.productId ||
    existing.actor_id !== input.actorId ||
    (existing.tenant_id ?? "") !== tenantId ||
    existing.resources !== pinnedResources
  ) {
    return {
      kind: "conflict",
      reason: "the turn was already pinned with a different identity",
    };
  }

  if (existing.expires_at <= now) {
    // Retention: an expired snapshot no longer pins anything.
    try {
      await store.deleteContextSnapshot(input.rootId, input.turnId, input.taskId);
      if (await store.claimContextSnapshot(claim)) {
        return { kind: "claimed", snapshotId: claim.snapshotId, expiresAt };
      }
    } catch (error) {
      return { kind: "failed", reason: describe(error) };
    }
    return { kind: "in_progress" };
  }

  if (existing.state !== "ready" || !existing.bundle) {
    return { kind: "in_progress" };
  }

  const parsed = ContextBundleSchema.safeParse(parseJson(existing.bundle));
  if (!parsed.success) {
    // A stored bundle that no longer satisfies the contract is not usable
    // evidence: treat it as a failed pin rather than passing it on.
    return { kind: "failed", reason: "the pinned bundle does not satisfy the contract" };
  }
  return { kind: "reused", snapshot: existing, bundle: parsed.data };
}

/**
 * Store the prepared evidence against a claimed snapshot. Only the claim
 * owner can complete it, and a completed snapshot is never overwritten.
 */
export async function completeSnapshot(
  store: ContextSnapshotStore,
  scope: SnapshotScope,
  bundle: ContextBundle,
  options: { knowledgeVersion?: string | null; nowMs?: number; ttlMs?: number } = {},
): Promise<boolean> {
  const now = options.nowMs ?? Date.now();
  const ttl = options.ttlMs ?? CONTEXT_SNAPSHOT_TTL_MS;
  try {
    return await store.completeContextSnapshot(
      scope.rootId,
      scope.turnId,
      scope.taskId,
      JSON.stringify(bundle),
      options.knowledgeVersion ?? null,
      now,
      now + ttl,
    );
  } catch {
    return false;
  }
}

/**
 * Release a claimed scope without pinning anything.
 *
 * Used when the turn produced no usable evidence: leaving the claim open
 * would make every later retry wait behind a pin that never completes.
 */
export async function releaseSnapshot(
  store: ContextSnapshotStore,
  scope: SnapshotScope,
): Promise<boolean> {
  try {
    return await store.deleteContextSnapshot(scope.rootId, scope.turnId, scope.taskId);
  } catch {
    return false;
  }
}

/** What a re-authorization probe learned about the pinned resources. */
export type SnapshotReauthorization = "allowed" | "denied" | "unknown";

export type SnapshotReplayOutcome =
  /** The pinned evidence may be used. */
  | { kind: "ok"; bundle: ContextBundle; snapshot: ContextSnapshotRecord }
  /** Access to the pinned resources was revoked: the replay is denied. */
  | { kind: "revoked"; reason: string }
  /** Authorization could not be established: the replay must not proceed. */
  | { kind: "unverified"; reason: string }
  /** Nothing is pinned for this scope. */
  | { kind: "absent" }
  /** The pin is still being prepared. */
  | { kind: "in_progress" }
  /** The pin failed to load or no longer satisfies the contract. */
  | { kind: "failed"; reason: string };

/**
 * Replay a pinned snapshot.
 *
 * The pinned evidence is only handed back after the current authorization
 * has been rechecked: revoked access denies the replay even though the
 * evidence is still stored. An inconclusive check is never read as consent —
 * a probe that errors or cannot decide denies the replay.
 */
export async function replaySnapshot(
  store: ContextSnapshotStore,
  scope: SnapshotScope,
  reauthorize: (resources: Array<{ kind: string; id: string }>) => Promise<SnapshotReauthorization>,
  nowMs = Date.now(),
): Promise<SnapshotReplayOutcome> {
  let existing: ContextSnapshotRecord | null;
  try {
    existing = await store.getContextSnapshot(scope.rootId, scope.turnId, scope.taskId);
  } catch (error) {
    return { kind: "failed", reason: describe(error) };
  }
  if (!existing) return { kind: "absent" };
  if (existing.expires_at <= nowMs) return { kind: "absent" };
  if (existing.state !== "ready" || !existing.bundle) return { kind: "in_progress" };

  const resources = parseJson(existing.resources);
  let authorization: SnapshotReauthorization;
  try {
    authorization = await reauthorize(Array.isArray(resources) ? resources : []);
  } catch {
    authorization = "unknown";
  }
  if (authorization === "denied") {
    return { kind: "revoked", reason: "access to the pinned resources was revoked" };
  }
  if (authorization !== "allowed") {
    return { kind: "unverified", reason: "authorization for the pinned resources could not be established" };
  }

  const parsed = ContextBundleSchema.safeParse(parseJson(existing.bundle));
  if (!parsed.success) {
    return { kind: "failed", reason: "the pinned bundle does not satisfy the contract" };
  }
  return { kind: "ok", bundle: parsed.data, snapshot: existing };
}

function parseJson(value: string): unknown {
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : "unknown error";
}
