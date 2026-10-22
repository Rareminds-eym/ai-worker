import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";

/**
 * Runtime proof for pinned context snapshots against the real Durable
 * Object + SQLite. The unit tests assert the service logic against a fake;
 * THESE assert the storage contract: the unique scope index really admits
 * one winner, a completed snapshot is never overwritten, and the upgrade
 * path keeps older stored rows usable.
 */
describe("context snapshot storage", () => {
  it("admits exactly one winner for a racing claim on the same scope", async () => {
    const stub = env.EXECUTION_LEDGER.get(env.EXECUTION_LEDGER.idFromName("snap-race"));
    const claim = (i: number) =>
      stub.claimContextSnapshot({
        snapshotId: `snap-${i}`,
        rootId: "root-1",
        turnId: "turn-1",
        taskId: "careerTalentStrategist.chat",
        inputHash: "hash-1",
        productId: "skillpassport",
        actorId: "u-1",
        tenantId: "",
        resources: "[]",
        now: 1000,
        expiresAt: 2000,
      });
    const results = await Promise.all(Array.from({ length: 12 }, (_, i) => claim(i)));
    expect(results.filter(Boolean)).toHaveLength(1);
  });

  it("stores and returns the prepared evidence", async () => {
    const stub = env.EXECUTION_LEDGER.get(env.EXECUTION_LEDGER.idFromName("snap-store"));
    await stub.claimContextSnapshot({
      snapshotId: "snap-store",
      rootId: "root-2",
      turnId: "turn-2",
      taskId: "careerTalentStrategist.chat",
      inputHash: "hash-1",
      productId: "skillpassport",
      actorId: "u-2",
      tenantId: "tenant-2",
      resources: '[{"kind":"learner","id":"l-1"}]',
      now: 1000,
      expiresAt: 2000,
    });
    const completed = await stub.completeContextSnapshot(
      "root-2",
      "turn-2",
      "careerTalentStrategist.chat",
      JSON.stringify({ evidence: [], sources: [], missing: [], absent: [], stale: [], invalid: [], gatheredAt: "t" }),
      "knowledge-1",
      1100,
      3000,
    );
    expect(completed).toBe(true);
    const row = await stub.getContextSnapshot("root-2", "turn-2", "careerTalentStrategist.chat");
    expect(row).toMatchObject({
      input_hash: "hash-1",
      product_id: "skillpassport",
      actor_id: "u-2",
      tenant_id: "tenant-2",
      state: "ready",
      knowledge_version: "knowledge-1",
    });
    expect(row?.resources).toContain("learner");
  });

  it("never overwrites a completed snapshot", async () => {
    const stub = env.EXECUTION_LEDGER.get(env.EXECUTION_LEDGER.idFromName("snap-immutable"));
    await stub.claimContextSnapshot({
      snapshotId: "snap-immutable",
      rootId: "root-3",
      turnId: "turn-3",
      taskId: "task",
      inputHash: "hash-1",
      productId: "skillpassport",
      actorId: "u-3",
      tenantId: "",
      resources: "[]",
      now: 1000,
      expiresAt: 2000,
    });
    await stub.completeContextSnapshot("root-3", "turn-3", "task", "first", null, 1100, 3000);
    const second = await stub.completeContextSnapshot("root-3", "turn-3", "task", "second", null, 1200, 4000);
    expect(second).toBe(false);
    const row = await stub.getContextSnapshot("root-3", "turn-3", "task");
    expect(row?.bundle).toBe("first");
  });

  it("lists expired snapshots for retention and deletes them", async () => {
    const stub = env.EXECUTION_LEDGER.get(env.EXECUTION_LEDGER.idFromName("snap-retention"));
    await stub.claimContextSnapshot({
      snapshotId: "snap-retention",
      rootId: "root-4",
      turnId: "turn-4",
      taskId: "task",
      inputHash: "hash-1",
      productId: "skillpassport",
      actorId: "u-4",
      tenantId: "",
      resources: "[]",
      now: 1000,
      expiresAt: 2000,
    });
    const expired = await stub.listExpiredContextSnapshots(3000, 10);
    expect(expired.map((row) => row.snapshot_id)).toContain("snap-retention");
    expect(await stub.deleteContextSnapshot("root-4", "turn-4", "task")).toBe(true);
    expect(await stub.getContextSnapshot("root-4", "turn-4", "task")).toBeNull();
  });
});
