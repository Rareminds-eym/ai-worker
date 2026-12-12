import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";

/**
 * Runtime atomicity proof against real Durable Objects + SQLite.
 * Fake-store unit tests assert logic; THESE tests assert that concurrent
 * admissions serialize (exactly-once idempotency, capped budgets/rate).
 */
describe("ledger atomicity under concurrency", () => {
  it("persists tenant ownership separately from actor and product", async () => {
    const stub = env.EXECUTION_LEDGER.get(env.EXECUTION_LEDGER.idFromName("core-tenant-owner"));
    await stub.createExecution("tenant-execution", 1, { userId: "same-user", product: "registered-product", action: "intelligentCore.guidance", tenantId: "tenant-a" });
    expect(await stub.getExecution("tenant-execution")).toMatchObject({ tenantId: "tenant-a", product: "registered-product", userId: "same-user" });
  });
  it("admits one winner for racing duplicate operations", async () => {
    const stub = env.EXECUTION_LEDGER.get(env.EXECUTION_LEDGER.idFromName("race-op"));
    const results = await Promise.all(
      Array.from({ length: 20 }, (_, i) => stub.putIdempotentOp("op-race", `exec-${i}`, "admitted")),
    );
    expect(results.filter(Boolean)).toHaveLength(1);
  });

  it("never exceeds the budget cap under parallel reserves", async () => {
    const stub = env.BUDGET_LEDGER.get(env.BUDGET_LEDGER.idFromName("race-budget"));
    const results = await Promise.all(
      Array.from({ length: 10 }, () => stub.reserve("exec-cap", 100, 100)),
    );
    expect(results.filter(Boolean)).toHaveLength(1);
    const settled = await stub.settle("exec-cap", 40);
    expect(settled).toEqual({ spent: 40, remaining: 60, overBudget: false });
  });

  it("records overspend honestly instead of clamping it", async () => {
    const stub = env.BUDGET_LEDGER.get(env.BUDGET_LEDGER.idFromName("race-over"));
    await stub.reserve("exec-over", 100, 100);
    const settled = await stub.settle("exec-over", 130);
    expect(settled).toEqual({ spent: 130, remaining: 0, overBudget: true });
  });

  it("grants the terminal transition exactly once (cancel wins over late completion)", async () => {
    const stub = env.EXECUTION_LEDGER.get(env.EXECUTION_LEDGER.idFromName("race-terminal"));
    await stub.createExecution("e-term", 1, { userId: "u-1", product: "skillpassport", action: "a" });
    expect(await stub.transitionTerminal("e-term", "cancelled", "cancelled", 2)).toBe(true);
    // Late completion moves zero rows: the cancelled state is never overwritten.
    expect(await stub.transitionTerminal("e-term", "completed", "completed", 3)).toBe(false);
    const rec = await stub.getExecution("e-term");
    expect(rec).toMatchObject({ state: "cancelled", userId: "u-1", product: "skillpassport", action: "a" });
  });

  it("round-trips execution owners and idempotency identity", async () => {
    const stub = env.EXECUTION_LEDGER.get(env.EXECUTION_LEDGER.idFromName("race-identity"));
    await stub.createExecution("e-own", 1, { userId: "u-7", product: "lte", action: "intelligentCore.artifact.evaluate" });
    const rec = await stub.getExecution("e-own");
    expect(rec).toMatchObject({ userId: "u-7", product: "lte", action: "intelligentCore.artifact.evaluate" });
    await stub.putIdempotentOp("op-idem", "e-own", "admitted", {
      actor: "u-7",
      action: "intelligentCore.artifact.evaluate",
      payloadHash: "abc123",
    });
    const row = await stub.getIdempotentOp("op-idem");
    expect(row).toMatchObject({
      execution_id: "e-own",
      actor: "u-7",
      action: "intelligentCore.artifact.evaluate",
      payload_hash: "abc123",
    });
  });

  it("enforces the sliding-window rate cap under parallel hits", async () => {
    const stub = env.RATE_LIMITER.get(env.RATE_LIMITER.idFromName("race-rate"));
    const now = Date.now();
    const results = await Promise.all(
      Array.from({ length: 20 }, () => stub.checkAndHit("bucket-race", 5, 60000, now)),
    );
    expect(results.filter(Boolean)).toHaveLength(5);
    // Another RPC stub represents another caller instance using the same durable identity.
    const otherCaller = env.RATE_LIMITER.get(env.RATE_LIMITER.idFromName("race-rate"));
    expect(await otherCaller.checkAndHit("bucket-race", 5, 60000, now + 59999)).toBe(false);
    expect(await otherCaller.checkAndHit("other-user", 5, 60000, now)).toBe(true);
    // Hits expire at the exact sliding-window boundary; rejected attempts did not extend it.
    expect(await otherCaller.checkAndHit("bucket-race", 5, 60000, now + 60000)).toBe(true);
  });

  it("persists terminal state and usage exactly once across replays", async () => {
    const stub = env.EXECUTION_LEDGER.get(env.EXECUTION_LEDGER.idFromName("race-usage"));
    await stub.createExecution("e-replay", 1);
    const first = await stub.recordUsage("e-replay", JSON.stringify({ state: "completed" }), 2);
    const second = await stub.recordUsage("e-replay", JSON.stringify({ state: "completed" }), 3);
    expect(first).toBe(true);
    expect(second).toBe(false);
    await stub.setTerminal("e-replay", "completed", "completed", 4);
    const rec = await stub.getExecution("e-replay");
    expect(rec?.state).toBe("completed");
  });
});
