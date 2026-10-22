import { describe, expect, it } from "vitest";
import type { ContextBundle } from "@rareminds-eym/ai-protocol";
import {
  CONTEXT_SNAPSHOT_TTL_MS,
  claimSnapshot,
  completeSnapshot,
  releaseSnapshot,
  replaySnapshot,
  type ContextSnapshotStore,
} from "../src/context/snapshot.js";
import type { ContextSnapshotClaim, ContextSnapshotRecord } from "../src/services/stores.js";

const NOW = Date.parse("2026-10-21T12:00:00.000Z");

const bundle: ContextBundle = {
  evidence: [
    {
      kind: "learner.profile",
      reference: "learner:l-1",
      text: "Name: Asha",
      source: "skillpassport:learners",
      gatheredAt: new Date(NOW).toISOString(),
    },
  ],
  sources: ["skillpassport:learners"],
  missing: [],
  absent: [],
  stale: [],
  invalid: [],
  gatheredAt: new Date(NOW).toISOString(),
};

const scope = { rootId: "root-1", turnId: "turn-1", taskId: "career-talent-strategist.chat" };

/**
 * In-memory store with the same atomicity contract as the Durable Object:
 * a unique scope index, so only one claim can win.
 */
function fakeStore(): ContextSnapshotStore & { rows: Map<string, ContextSnapshotRecord> } {
  const rows = new Map<string, ContextSnapshotRecord>();
  const key = (rootId: string, turnId: string, taskId: string) => `${rootId}|${turnId}|${taskId}`;
  return {
    rows,
    async claimContextSnapshot(claim: ContextSnapshotClaim) {
      const k = key(claim.rootId, claim.turnId, claim.taskId);
      if (rows.has(k)) return false;
      rows.set(k, {
        snapshot_id: claim.snapshotId,
        root_id: claim.rootId,
        turn_id: claim.turnId,
        task_id: claim.taskId,
        input_hash: claim.inputHash,
        product_id: claim.productId,
        actor_id: claim.actorId,
        tenant_id: claim.tenantId,
        resources: claim.resources,
        bundle: null,
        knowledge_version: null,
        state: "claimed",
        created_at: claim.now,
        updated_at: claim.now,
        expires_at: claim.expiresAt,
      });
      return true;
    },
    async getContextSnapshot(rootId, turnId, taskId) {
      return rows.get(key(rootId, turnId, taskId)) ?? null;
    },
    async completeContextSnapshot(rootId, turnId, taskId, bundleJson, knowledgeVersion, now, expiresAt) {
      const k = key(rootId, turnId, taskId);
      const row = rows.get(k);
      if (!row || row.state !== "claimed") return false;
      rows.set(k, {
        ...row,
        bundle: bundleJson,
        knowledge_version: knowledgeVersion,
        state: "ready",
        updated_at: now,
        expires_at: expiresAt,
      });
      return true;
    },
    async deleteContextSnapshot(rootId, turnId, taskId) {
      return rows.delete(key(rootId, turnId, taskId));
    },
  };
}

const claimInput = {
  ...scope,
  inputHash: "hash-1",
  productId: "skillpassport",
  actorId: "u-1",
  resources: [],
  nowMs: NOW,
};

describe("snapshot claim", () => {
  it("gives the claim to exactly one caller", async () => {
    const store = fakeStore();
    const first = await claimSnapshot(store, claimInput);
    expect(first.kind).toBe("claimed");
    const second = await claimSnapshot(store, claimInput);
    expect(second.kind).toBe("in_progress");
  });

  it("reuses a ready snapshot for the same input", async () => {
    const store = fakeStore();
    await claimSnapshot(store, claimInput);
    await completeSnapshot(store, scope, bundle, { nowMs: NOW });
    const replay = await claimSnapshot(store, claimInput);
    expect(replay.kind).toBe("reused");
    if (replay.kind === "reused") {
      expect(replay.bundle.evidence).toHaveLength(1);
    }
  });

  it("rejects the same scope with a different input", async () => {
    const store = fakeStore();
    await claimSnapshot(store, claimInput);
    await completeSnapshot(store, scope, bundle, { nowMs: NOW });
    const conflicting = await claimSnapshot(store, { ...claimInput, inputHash: "hash-2" });
    expect(conflicting.kind).toBe("conflict");
  });

  it("binds the pin to actor, product, tenant and resources, not just the input", async () => {
    const changes = [
      { actorId: "u-2" },
      { productId: "lte" },
      { tenantId: "t-1" },
      { resources: [{ kind: "learner", id: "l-1" }] },
    ];
    for (const change of changes) {
      const store = fakeStore();
      await claimSnapshot(store, claimInput);
      await completeSnapshot(store, scope, bundle, { nowMs: NOW });
      const outcome = await claimSnapshot(store, { ...claimInput, ...change });
      expect(outcome.kind).toBe("conflict");
    }
  });

  it("lets a new claim take over an expired snapshot", async () => {
    const store = fakeStore();
    await claimSnapshot(store, claimInput);
    await completeSnapshot(store, scope, bundle, { nowMs: NOW });
    const later = await claimSnapshot(store, {
      ...claimInput,
      nowMs: NOW + CONTEXT_SNAPSHOT_TTL_MS + 1,
    });
    expect(later.kind).toBe("claimed");
  });

  it("reports a persistence failure instead of continuing unpinned", async () => {
    const store = fakeStore();
    store.claimContextSnapshot = async () => {
      throw new Error("durable object unavailable");
    };
    const outcome = await claimSnapshot(store, claimInput);
    expect(outcome.kind).toBe("failed");
    if (outcome.kind === "failed") {
      expect(outcome.reason).toContain("durable object unavailable");
    }
  });

  it("treats a stored bundle that breaks the contract as a failed pin", async () => {
    const store = fakeStore();
    await claimSnapshot(store, claimInput);
    await store.completeContextSnapshot(
      scope.rootId,
      scope.turnId,
      scope.taskId,
      JSON.stringify({ evidence: [{ kind: "x" }] }),
      null,
      NOW,
      NOW + CONTEXT_SNAPSHOT_TTL_MS,
    );
    const outcome = await claimSnapshot(store, claimInput);
    expect(outcome.kind).toBe("failed");
  });
});

describe("snapshot replay", () => {
  it("hands back the pinned evidence when access is still allowed", async () => {
    const store = fakeStore();
    await claimSnapshot(store, claimInput);
    await completeSnapshot(store, scope, bundle, { nowMs: NOW });
    const replay = await replaySnapshot(store, scope, async () => "allowed", NOW);
    expect(replay.kind).toBe("ok");
    if (replay.kind === "ok") {
      expect(replay.bundle.evidence).toHaveLength(1);
    }
  });

  it("denies the replay when access was revoked", async () => {
    const store = fakeStore();
    await claimSnapshot(store, claimInput);
    await completeSnapshot(store, scope, bundle, { nowMs: NOW });
    const replay = await replaySnapshot(store, scope, async () => "denied", NOW);
    expect(replay.kind).toBe("revoked");
  });

  it("does not treat an inconclusive authorization check as consent", async () => {
    const store = fakeStore();
    await claimSnapshot(store, claimInput);
    await completeSnapshot(store, scope, bundle, { nowMs: NOW });
    const replay = await replaySnapshot(
      store,
      scope,
      async () => {
        throw new Error("product unreachable");
      },
      NOW,
    );
    expect(replay.kind).toBe("unverified");

    const inconclusive = await replaySnapshot(store, scope, async () => "unknown", NOW);
    expect(inconclusive.kind).toBe("unverified");
  });

  it("does not replay an expired pin", async () => {
    const store = fakeStore();
    await claimSnapshot(store, claimInput);
    await completeSnapshot(store, scope, bundle, { nowMs: NOW });
    const replay = await replaySnapshot(
      store,
      scope,
      async () => "allowed",
      NOW + CONTEXT_SNAPSHOT_TTL_MS + 1,
    );
    expect(replay.kind).toBe("absent");
  });

  it("reports nothing pinned for an unknown scope", async () => {
    const store = fakeStore();
    const replay = await replaySnapshot(store, scope, async () => "allowed", NOW);
    expect(replay.kind).toBe("absent");
  });
});

describe("snapshot release", () => {
  it("frees the scope so a later retry can claim it", async () => {
    const store = fakeStore();
    await claimSnapshot(store, claimInput);
    await releaseSnapshot(store, scope);
    const retry = await claimSnapshot(store, claimInput);
    expect(retry.kind).toBe("claimed");
  });
});
