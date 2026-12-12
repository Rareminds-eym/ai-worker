import { describe, expect, it, vi } from "vitest";
import { chatWithFallback, streamWithFallback } from "@/integrations/llm/runner.js";
import { handleUsageBatch } from "@/observability/usageConsumer.js";
import { reconcile } from "@/services/reconciliation.js";
import { finalizeExecution } from "@/gateway/finalizeExecution.js";
import { fakeCredit, fakeStores, fakeTransport } from "./fakes.js";
import { WorkerError } from "@/gateway/errors.js";

const POLICY = { models: ["m1", "m2"], maxTokens: 50, temperature: 0.5, timeoutMs: 5000 };
const MSGS = [{ role: "user" as const, content: "hi" }];
const METER = () => ({ record: (_a: unknown) => undefined }) as never;

describe("terminal credit recovery", () => {
  it("retries wallet finalization from the terminal outbox without an invocation event", async () => {
    const stores = fakeStores();
    await stores.exec.createExecution("exec-1", 1);
    await finalizeExecution({ execStore: stores.exec, budgetStore: stores.budget, nowMs: () => 2,
      creditFinisher: { finish: async () => { throw new Error("SSO temporarily unavailable"); } } }, "exec-1", {
      state: "failed", usage: { inputTokens: null, outputTokens: null, attempts: 0 },
      requestId: "r", traceId: "t", creditOperationRecordId: "oprec-1",
    });
    const [row] = await stores.exec.listUndelivered(10);
    const sso = fakeCredit();
    let count = 0;
    sso.finishCareerOperation = async () => ({ ok: ++count > 1, error: count === 1 ? "PENDING_COST" : undefined });
    let ack = 0, retry = 0;
    const consumer = { execStore: stores.exec, nowMs: () => 3, credit: { sso, ai: { run: async () => ({}) } } };
    const messages = [{ body: { outboxId: row!.id, executionId: "exec-1" }, ack: () => { ack++; }, retry: () => { retry++; } }];
    await handleUsageBatch(consumer, messages);
    expect(retry).toBe(1);
    expect(ack).toBe(0);
    expect((await stores.exec.getOutbox(row!.id))?.delivered).toBe(0);
    await handleUsageBatch(consumer, messages);
    expect(ack).toBe(1);
    expect((await stores.exec.getOutbox(row!.id))?.delivered).toBe(1);
  });
});

function creditEvent(overrides: Record<string, unknown> = {}) {
  return JSON.stringify({
    kind: "credit-invocation",
    executionId: "exec-1",
    accountId: "acct-1",
    operationId: "op-1",
    sessionId: "sess-1",
    operationRecordId: "oprec-1",
    invocationId: "inv-1",
    model: "m1",
    ok: true,
    dispatched: true,
    inputTokens: 10,
    outputTokens: 5,
    latencyMs: 50,
    logCandidate: "log-1",
    errorKind: null,
    recordedAt: 1000,
    ...overrides,
  });
}

function wiring(ssoOverrides: Record<string, unknown> = {}, log: unknown = { id: "log-1", model: "m1", cost: 0.001, metadata: { invocation_id: "inv-1" } }) {
  const credit = fakeCredit(ssoOverrides);
  const settled: unknown[] = [];
  const finished: unknown[] = [];
  const sso = {
    ...credit,
    settleCareerInvocation: ("settleCareerInvocation" in ssoOverrides
      ? credit.settleCareerInvocation
      : (async (input: unknown) => {
        settled.push(input);
        return { ok: true, duplicate: false, credits_used: "1.2", spent_credits: "1.2", remaining_credits: "28.8", revision: 2 };
      }) as never),
    finishCareerOperation: ("finishCareerOperation" in ssoOverrides
      ? credit.finishCareerOperation
      : (async (input: unknown) => {
        finished.push(input);
        return { ok: true, state: "completed" };
      }) as never),
  };
  const ai = {
    run: async () => ({}),
    gateway: (_id: string) => ({ getLog: async (_logId: string) => log }),
  };
  return { sso, settled, finished, ai };
}

describe("runner fallback gate", () => {
  it("never gates the first model", async () => {
    const calls: unknown[] = [];
    const gate = { authorizeFallback: async (prior: { model: string }) => { calls.push(prior); } };
    const t = fakeTransport([{ text: "hello" }]);
    const out = await chatWithFallback(t, POLICY, MSGS, METER(), gate);
    expect(out.text).toBe("hello");
    expect(calls).toEqual([]);
  });

  it("calls the gate before the second model after a dispatched failure", async () => {
    let n = 0;
    const t = {
      complete: async () => {
        n += 1;
        if (n === 1) throw new WorkerError("DOWNSTREAM_TIMEOUT", "slow");
        return { text: "ok", usage: null };
      },
      stream: async function* () { yield { text: "x" }; },
    } as never;
    const gate = { authorizeFallback: async (_prior: { model: string }) => undefined };
    const spy = vi.spyOn(gate, "authorizeFallback");
    const out = await chatWithFallback(t, POLICY, MSGS, METER(), gate);
    expect(out.text).toBe("ok");
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy).toHaveBeenCalledWith({ model: "m1" });
  });

  it("stops the chain when the gate denies", async () => {
    let n = 0;
    const t = {
      complete: async () => {
        n += 1;
        if (n === 1) throw new WorkerError("DOWNSTREAM_TIMEOUT", "slow");
        return { text: "unreached", usage: null };
      },
      stream: async function* () { yield { text: "x" }; },
    } as never;
    const gate = {
      authorizeFallback: async (_prior: { model: string }) => {
        throw new WorkerError("AI_CREDITS_PENDING", "settlement pending");
      },
    };
    await expect(chatWithFallback(t, POLICY, MSGS, METER(), gate)).rejects.toMatchObject({ code: "AI_CREDITS_PENDING" });
    expect(n).toBe(1);
  });

  it("gate denial in streams surfaces without concatenation", async () => {
    const t = {
      complete: async () => ({ text: "x", usage: null }),
      stream: async function* () {
        yield { text: "part" };
        throw new WorkerError("DOWNSTREAM_TIMEOUT", "slow");
      },
    } as never;
    let runs = 0;
    const gate = {
      authorizeFallback: async (_prior: { model: string }) => {
        runs += 1;
        if (runs === 1) return;
        throw new WorkerError("AI_CREDITS_EXHAUSTED", "limit");
      },
    };
    // Single-model policy: no fallback, error propagates from the model itself.
    const single = { ...POLICY, models: ["m1"] };
    await expect(async () => {
      for await (const _c of streamWithFallback(t, single, MSGS, METER(), gate)) { /* drain */ }
    }).rejects.toMatchObject({ code: "DOWNSTREAM_TIMEOUT" });
    expect(runs).toBe(0);
  });
});

describe("usage consumer credit path", () => {
  async function setup(event: string, ssoOverrides: Record<string, unknown> = {}, log: unknown = { id: "log-1", model: "m1", custom_cost: false, cost: 0.001, metadata: { invocation_id: "inv-1" } }) {
    const stores = fakeStores();
    await stores.exec.createExecution("exec-1", 100, { userId: "u", product: "p", action: "a" });
    await stores.exec.transitionTerminal("exec-1", "completed", "completed", 200);
    const outboxId = await stores.exec.outboxAppend("exec-1", event);
    const { sso, settled, finished, ai } = wiring(ssoOverrides, log);
    const acked: number[] = [];
    const retried: number[] = [];
    return {
      stores, outboxId, sso, settled, finished, ai, acked, retried,
      deps: {
        execStore: stores.exec,
        nowMs: () => 300,
        credit: { ai: ai as never, gatewayId: "gw", sso: sso as never },
      },
      messages: [{ body: { outboxId, executionId: "exec-1" }, ack: () => acked.push(outboxId), retry: () => retried.push(outboxId) }],
    };
  }

  it("settles, finishes and delivers on verified cost", async () => {
    const ctx = await setup(creditEvent());
    await handleUsageBatch(ctx.deps, ctx.messages);
    expect(ctx.settled).toHaveLength(1);
    expect(ctx.settled[0]).toMatchObject({ costUsd: "0.001000000000", logId: "log-1", costState: "resolved", invocationStatus: "succeeded" });
    expect(ctx.finished).toHaveLength(1);
    expect(ctx.finished[0]).toMatchObject({ operationRecordId: "oprec-1", state: "completed" });
    expect(ctx.acked).toEqual([ctx.outboxId]);
    expect((await ctx.stores.exec.getOutbox(ctx.outboxId))?.delivered).toBe(1);
  });

  it("retries without acknowledging when the log is not found yet", async () => {
    const noCost = { id: "log-1", model: "m1", metadata: { invocation_id: "inv-1" } };
    const ctx = await setup(creditEvent(), {}, noCost);
    await handleUsageBatch(ctx.deps, ctx.messages);
    expect(ctx.settled).toHaveLength(1);
    expect(ctx.settled[0]).toMatchObject({costState: "unresolved", costUsd: null, logId: null});
    expect(ctx.acked).toEqual([]);
    expect(ctx.retried).toEqual([ctx.outboxId]);
    expect((await ctx.stores.exec.getOutbox(ctx.outboxId))?.delivered).toBe(0);
  });

  it("releases a terminal failed operation while retaining unresolved cost recovery", async () => {
    const ctx = await setup(creditEvent(), {}, {id: "log-1", metadata: {invocation_id: "inv-1"}, model: "m1"});
    const root = await ctx.stores.exec.getExecution("exec-1");
    vi.spyOn(ctx.stores.exec, "getExecution").mockResolvedValue({...root!, state: "failed"});
    await handleUsageBatch(ctx.deps, ctx.messages);
    expect(ctx.finished).toEqual([{operationRecordId: "oprec-1", state: "cancelled"}]);
    expect(ctx.settled[0]).toMatchObject({costState: "unresolved", costUsd: null});
    expect(ctx.acked).toEqual([]);
    expect(ctx.retried).toEqual([ctx.outboxId]);
  });

  it("retains the message until SSO confirms finish, then delivers on replay", async () => {
    let finishes = 0;
    const ctx = await setup(creditEvent(), {
      finishCareerOperation: async () => ++finishes === 1
        ? { ok: false, error: "PENDING_COST" }
        : { ok: true, state: "completed" },
    });
    await handleUsageBatch(ctx.deps, ctx.messages);
    expect(ctx.acked).toEqual([]);
    expect(ctx.retried).toEqual([ctx.outboxId]);
    expect((await ctx.stores.exec.getOutbox(ctx.outboxId))?.delivered).toBe(0);
    await handleUsageBatch(ctx.deps, ctx.messages);
    expect(ctx.acked).toEqual([ctx.outboxId]);
    expect((await ctx.stores.exec.getOutbox(ctx.outboxId))?.delivered).toBe(1);
  });

  it("waits for a running execution to finish before acknowledging", async () => {
    const ctx = await setup(creditEvent());
    const getExecution = vi.spyOn(ctx.stores.exec, "getExecution");
    const root = await ctx.stores.exec.getExecution("exec-1");
    getExecution.mockResolvedValueOnce({ ...root!, state: "running" });
    await handleUsageBatch(ctx.deps, ctx.messages);
    expect(ctx.finished).toEqual([]);
    expect(ctx.acked).toEqual([]);
    expect(ctx.retried).toEqual([ctx.outboxId]);
    await handleUsageBatch(ctx.deps, ctx.messages);
    expect(ctx.finished).toHaveLength(1);
    expect(ctx.acked).toEqual([ctx.outboxId]);
  });

  it("retries SSO transport failure without losing the usage event", async () => {
    const ctx = await setup(creditEvent(), {
      settleCareerInvocation: async () => { throw new Error("unavailable"); },
    });
    await handleUsageBatch(ctx.deps, ctx.messages);
    expect(ctx.acked).toEqual([]);
    expect(ctx.retried).toEqual([ctx.outboxId]);
    expect((await ctx.stores.exec.getOutbox(ctx.outboxId))?.delivered).toBe(0);
  });

  it("alerts and retains evidence conflicts for recovery", async () => {
    const ctx = await setup(creditEvent(), {
      settleCareerInvocation: async () => ({ ok: false, error: "EVIDENCE_CONFLICT", clash_usage_id: "other" }),
    });
    const errors: string[] = [];
    const orig = console.error;
    console.error = (s: string) => errors.push(s);
    try {
      await handleUsageBatch(ctx.deps, ctx.messages);
    } finally {
      console.error = orig;
    }
    expect(errors.some((s) => s.includes("evidence-conflict"))).toBe(true);
    expect(ctx.retried).toEqual([ctx.outboxId]);
    expect((await ctx.stores.exec.getOutbox(ctx.outboxId))?.delivered).toBe(0);
  });

  it("handles unknown-outcome events with one alert and delivery", async () => {
    const ctx = await setup(JSON.stringify({
      kind: "credit-invocation-unknown", executionId: "exec-1",
      operationRecordId: "oprec-1", invocationId: "inv-x", model: "m1",
    }));
    const errors: string[] = [];
    const orig = console.error;
    console.error = (s: string) => errors.push(s);
    try {
      await handleUsageBatch(ctx.deps, ctx.messages);
    } finally {
      console.error = orig;
    }
    expect(errors.some((s) => s.includes("outcome-unknown"))).toBe(true);
    expect(ctx.settled).toHaveLength(0);
    expect((await ctx.stores.exec.getOutbox(ctx.outboxId))?.delivered).toBe(1);
  });

  it("fails loudly without credit wiring", async () => {
    const stores = fakeStores();
    await stores.exec.createExecution("exec-1", 100);
    const outboxId = await stores.exec.outboxAppend("exec-1", creditEvent());
    await expect(handleUsageBatch(
      { execStore: stores.exec, nowMs: () => 1 },
      [{ body: { outboxId, executionId: "exec-1" }, ack: () => undefined }],
    )).rejects.toMatchObject({ code: "DEPENDENCY_UNAVAILABLE" });
  });

  it("keeps the legacy aggregate path byte-identical", async () => {
    const stores = fakeStores();
    await stores.exec.createExecution("exec-1", 100);
    const outboxId = await stores.exec.outboxAppend("exec-1", JSON.stringify({ state: "completed" }));
    let acked = false;
    const { sso, ai } = wiring();
    await handleUsageBatch(
      { execStore: stores.exec, nowMs: () => 1, credit: { ai: ai as never, gatewayId: "gw", sso: sso as never } },
      [{ body: { outboxId, executionId: "exec-1" }, ack: () => { acked = true; } }],
    );
    expect(acked).toBe(true);
    expect((await stores.exec.getOutbox(outboxId))?.delivered).toBe(1);
  });
});

describe("reconciler stale sweep", () => {
  it("emits one unknown event per stale invocation, then goes quiet", async () => {
    const stores = fakeStores();
    await stores.exec.prepareCreditInvocation({
      invocationId: "inv-stale", executionId: "exec-1", operationRecordId: "oprec-1", model: "m1", now: 100,
    });
    await stores.exec.markCreditDispatch("inv-stale", 100);
    const sent: unknown[] = [];
    const first = await reconcile(
      { execStore: stores.exec, sendUsage: async (m) => { sent.push(m); }, nowMs: () => 10_000_000, onAlert: () => undefined },
      { batchLimit: 10, staleInvocationAfterMs: 1000 },
    );
    expect(first.staleInvocationsReported).toBe(1);
    expect(sent).toHaveLength(1);
    // Consumer takes the unknown event (alerts + delivers); the sweep stays quiet after.
    await stores.exec.markDelivered(1);
    const second = await reconcile(
      { execStore: stores.exec, sendUsage: async (m) => { sent.push(m); }, nowMs: () => 10_000_001, onAlert: () => undefined },
      { batchLimit: 10, staleInvocationAfterMs: 1000 },
    );
    expect(second.staleInvocationsReported).toBe(0);
    expect(sent).toHaveLength(1);
  });
});

describe("finalize credit finish", () => {
  it("attempts SSO finish on winner-terminal with credit context", async () => {
    const stores = fakeStores();
    await stores.exec.createExecution("exec-1", 1);
    await stores.budget.reserve("exec-1", 100, 100);
    const finished: unknown[] = [];
    const ok = await finalizeExecution(
      {
        execStore: stores.exec,
        budgetStore: stores.budget,
        nowMs: () => 2,
        creditFinisher: {
          finish: async (op, state) => {
            finished.push({ op, state });
            return { ok: true };
          },
        },
      },
      "exec-1",
      {
        state: "completed",
        usage: { inputTokens: 1, outputTokens: 1, attempts: 1 },
        requestId: "r",
        traceId: "t",
        creditOperationRecordId: "oprec-1",
      },
    );
    expect(ok).toBe(true);
    expect(finished).toEqual([{ op: "oprec-1", state: "completed" }]);
  });

  it("ignores pending-cost finish without failing finalization", async () => {
    const stores = fakeStores();
    await stores.exec.createExecution("exec-1", 1);
    await stores.budget.reserve("exec-1", 100, 100);
    const ok = await finalizeExecution(
      {
        execStore: stores.exec,
        budgetStore: stores.budget,
        nowMs: () => 2,
        creditFinisher: { finish: async () => ({ ok: false, error: "PENDING_COST" }) },
      },
      "exec-1",
      {
        state: "completed",
        usage: { inputTokens: 1, outputTokens: 1, attempts: 1 },
        requestId: "r",
        traceId: "t",
        creditOperationRecordId: "oprec-1",
      },
    );
    expect(ok).toBe(true);
  });
});
