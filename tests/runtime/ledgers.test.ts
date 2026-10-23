import { env, runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";

/**
 * Runtime atomicity proof against real Durable Objects + SQLite.
 * Fake-store unit tests assert logic; THESE tests assert that concurrent
 * admissions serialize (exactly-once idempotency, capped budgets/rate).
 */
describe("ledger atomicity under concurrency", () => {
  it('rolls back outcome when settlement event persistence fails, then converges on one event', async () => {
    const stub=env.EXECUTION_LEDGER.get(env.EXECUTION_LEDGER.idFromName('atomic-credit-outcome'));
    await stub.prepareCreditInvocation({invocationId:'inv-atomic',executionId:'root-atomic',operationRecordId:'op-atomic',model:'m',now:1});
    await stub.markCreditDispatch('inv-atomic',2);
    const outcome={logCandidate:'log',inputTokens:10,outputTokens:5,latencyMs:2,ok:true,errorKind:null,now:3};
    const event=JSON.stringify({kind:'credit-invocation',invocationId:'inv-atomic',executionId:'root-atomic'});
    await runInDurableObject(stub,(_instance,state)=>{
      state.storage.sql.exec("CREATE TRIGGER fail_outbox BEFORE INSERT ON outbox BEGIN SELECT RAISE(ABORT,'injected outbox failure'); END");
    });
    const failed=await runInDurableObject(stub,async instance=>{
      try { await instance.recordCreditOutcomeAndEvent('inv-atomic',outcome,event); return false; }
      catch { return true; }
    });
    expect(failed).toBe(true);
    expect((await stub.getCreditInvocation('inv-atomic'))?.state).toBe('dispatched');
    expect(await stub.listUndelivered(10)).toHaveLength(0);
    await runInDurableObject(stub,(_instance,state)=>{state.storage.sql.exec('DROP TRIGGER fail_outbox');});
    const ids=await Promise.all(Array.from({length:6},()=>stub.recordCreditOutcomeAndEvent('inv-atomic',outcome,event)));
    expect(new Set(ids).size).toBe(1);
    expect((await stub.getCreditInvocation('inv-atomic'))?.state).toBe('outcome-recorded');
    expect(await stub.listUndelivered(10)).toHaveLength(1);
  });

  it('deduplicates root finish intents even after delivery',async()=>{
    const stub=env.EXECUTION_LEDGER.get(env.EXECUTION_LEDGER.idFromName('finish-intent'));
    const id=await stub.outboxAppendOnce('root-finish','credit-finish:root-finish','{}');
    await stub.markDelivered(id);
    expect(await stub.outboxAppendOnce('root-finish','credit-finish:root-finish','{}')).toBe(id);
    expect(await stub.listUndelivered(10)).toHaveLength(0);
  });
  it('expires only bounded completed video replay payloads while preserving execution identity', async () => {
    const stub = env.EXECUTION_LEDGER.get(env.EXECUTION_LEDGER.idFromName('video-replay-retention'));
    for (const [id, result] of [['expired', JSON.stringify({ kind: 'video-replay-v1', expiresAt: 1000 })],
      ['fresh', JSON.stringify({ kind: 'video-replay-v1', expiresAt: 5000 })], ['other', 'completed']]) {
      await stub.createExecution(id, 1);
      await stub.setTerminal(id, 'completed', result, 2);
    }
    await stub.expireVideoReplayResults(2000, 25);
    expect(await stub.getExecution('expired')).toMatchObject({ id: 'expired', state: 'completed', result: null });
    expect((await stub.getExecution('fresh'))?.result).toContain('5000');
    expect((await stub.getExecution('other'))?.result).toBe('completed');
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
    await stub.createExecution("e-own", 1, { userId: "u-7", product: "lte", action: "seniorEducator.grade-submission" });
    const rec = await stub.getExecution("e-own");
    expect(rec).toMatchObject({ userId: "u-7", product: "lte", action: "seniorEducator.grade-submission" });
    await stub.putIdempotentOp("op-idem", "e-own", "admitted", {
      actor: "u-7",
      action: "seniorEducator.grade-submission",
      payloadHash: "abc123",
    });
    const row = await stub.getIdempotentOp("op-idem");
    expect(row).toMatchObject({
      execution_id: "e-own",
      actor: "u-7",
      action: "seniorEducator.grade-submission",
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
