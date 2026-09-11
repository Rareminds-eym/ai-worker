import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";

/**
 * Runtime atomicity proof against real Durable Objects + SQLite.
 * Fake-store unit tests assert logic; THESE tests assert that concurrent
 * admissions serialize (exactly-once idempotency, capped budgets/rate).
 */
describe("ledger atomicity under concurrency", () => {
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
    expect(settled).toEqual({ spent: 40, remaining: 60 });
  });

  it("enforces the sliding-window rate cap under parallel hits", async () => {
    const stub = env.RATE_LIMITER.get(env.RATE_LIMITER.idFromName("race-rate"));
    const now = Date.now();
    const results = await Promise.all(
      Array.from({ length: 20 }, () => stub.checkAndHit("bucket-race", 5, 60000, now)),
    );
    expect(results.filter(Boolean)).toHaveLength(5);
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
