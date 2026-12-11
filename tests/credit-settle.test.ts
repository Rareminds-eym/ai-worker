import { describe, expect, it } from "vitest";
import { resolveInvocationCost, statusForOutcome } from "@/credit/costResolver.js";
import { createCreditRecorder } from "@/credit/invocationRecorder.js";
import { fakeCredit, fakeStores } from "./fakes.js";

function fakeAi(log: unknown, opts: { hang?: boolean } = {}) {
  return {
    run: async () => ({}),
    aiGatewayLogId: null,
    gateway: (_id: string) => ({
      getLog: async (_logId: string) => {
        if (opts.hang) await new Promise(() => undefined);
        if (log instanceof Error) throw log;
        return log;
      },
    }),
  };
}

const REF = {
  accountId: "acct-1", operationRecordId: "oprec-1", policyId: "pol-1",
  sessionId: "sess-1", operationId: "op-1", executionId: "exec-1",
};

function recorderWith(stores: ReturnType<typeof fakeStores>, credit = fakeCredit(), ai: unknown = fakeAi({})) {
  return createCreditRecorder(REF, {
    store: stores.exec,
    sso: credit,
    nowMs: () => 1000,
    newInvocationId: (() => { let i = 0; return () => `inv-${(i += 1)}`; })(),
    ai: ai as never,
    gatewayId: "gw",
    resolveTimeoutMs: 200,
  });
}

describe("credit outbox dispatch", () => {
  it.each([false, true])("queues the persisted invocation; queue failure=%s retains recovery evidence", async (fail) => {
    const stores = fakeStores();
    const sent: Array<{ outboxId: number; executionId: string }> = [];
    const rec = createCreditRecorder(REF, {
      store: stores.exec, sso: fakeCredit(), nowMs: () => 1000, newInvocationId: () => "inv-1",
      sendUsage: async (message) => {
        const row = await stores.exec.getOutbox(message.outboxId);
        expect(JSON.parse(row!.event)).toMatchObject({ kind: "credit-invocation", invocationId: "inv-1" });
        sent.push(message);
        if (fail) throw new Error("queue unavailable");
      },
    });
    await rec.recordOutcome({ invocationId: "inv-1", model: "m1", dispatched: true, ok: true,
      inputTokens: 10, outputTokens: 5, latencyMs: 50, logCandidate: "log-1", errorKind: null });
    expect(sent).toHaveLength(1);
    expect(sent[0]!.executionId).toBe(REF.executionId);
    expect((await stores.exec.getOutbox(sent[0]!.outboxId))?.delivered).toBe(0);
  });
});

describe("cost resolver", () => {
  const exp = { invocationId: "inv-1", model: "m1" };

  it("maps outcome states to SSO invocation statuses", () => {
    expect(statusForOutcome(true, null)).toBe("succeeded");
    expect(statusForOutcome(false, "timeout")).toBe("timed_out");
    expect(statusForOutcome(false, "cancelled")).toBe("cancelled");
    expect(statusForOutcome(false, "transport")).toBe("failed");
    expect(statusForOutcome(false, "invalid-output")).toBe("failed");
  });

  it.each([undefined, false])("resolves standard gateway cost with custom_cost=%s", async (custom_cost) => {
    const ai = fakeAi({ id: "log-1", model: "m1", provider: "workers-ai", custom_cost, cost: 0.001, metadata: { invocation_id: "inv-1" } });
    expect(await resolveInvocationCost(ai as never, "gw", exp, "log-1", { timeoutMs: 500 })).toEqual({
      state: "resolved", logId: "log-1", cost: "0.001000000000", gatewayMetadata: { invocation_id: "inv-1" },
    });
  });

  it("expands exponent-form micro-costs to plain decimals", async () => {
    const ai = fakeAi({ id: "log-1", model: "m1", cost: 4.0596e-7, metadata: { invocation_id: "inv-1" } });
    expect(await resolveInvocationCost(ai as never, "gw", { invocationId: "inv-1", model: "m1" }, "log-1", { timeoutMs: 500 })).toEqual({
      state: "resolved", logId: "log-1", cost: "0.000000405960", gatewayMetadata: { invocation_id: "inv-1" },
    });
  });

  it("holds beyond-precision costs for waiver instead of zeroing", async () => {
    const { toDecimalCost } = await import("@/credit/costResolver.js");
    expect(toDecimalCost(0.001)).toBe("0.001000000000");
    expect(toDecimalCost(0)).toBe("0.000000000000");
    expect(toDecimalCost(4.0596e-7)).toBe("0.000000405960");
    expect(toDecimalCost(1e-13)).toBeNull();
    expect(toDecimalCost(-1)).toBeNull();
    expect(toDecimalCost("0.001")).toBeNull();
  });

  it("returns not-found without a candidate", async () => {
    const ai = fakeAi({});
    expect(await resolveInvocationCost(ai as never, "gw", exp, null, { timeoutMs: 50 })).toEqual({ state: "not-found" });
  });

  it("normalizes a real Gateway float tail to the SSO decimal scale", async () => {
    const ai = fakeAi({id: "l", model: "m1", cost: 0.00004614830000000001, custom_cost: false, metadata: {invocation_id: "inv-1"}});
    expect(await resolveInvocationCost(ai as never, "gw", exp, "l", {timeoutMs: 100})).toEqual({state: "resolved", logId: "l", cost: "0.000046148300", gatewayMetadata: {invocation_id: "inv-1"}});
  });

  it("rejects correlation mismatch, identity mismatch and custom cost", async () => {
    const ai = fakeAi({});
    const mismatch = await resolveInvocationCost(
      fakeAi({ id: "l", model: "m1", cost: 1, metadata: { invocation_id: "other" } }) as never,
      "gw", exp, "l", { timeoutMs: 100 },
    );
    expect(mismatch).toMatchObject({ state: "rejected", detail: "GATEWAY_CORRELATION_MISMATCH" });
    const identity = await resolveInvocationCost(
      fakeAi({ id: "l", model: "other-model", cost: 1, metadata: { invocation_id: "inv-1" } }) as never,
      "gw", exp, "l", { timeoutMs: 100 },
    );
    expect(identity).toMatchObject({ state: "rejected", detail: "GATEWAY_IDENTITY_MISMATCH" });
    const custom = await resolveInvocationCost(
      fakeAi({ id: "l", model: "m1", cost: 1, custom_cost: 5, metadata: { invocation_id: "inv-1" } }) as never,
      "gw", exp, "l", { timeoutMs: 100 },
    );
    expect(custom).toMatchObject({ state: "rejected", detail: "UNAPPROVED_CUSTOM_COST" });
    const badCost = await resolveInvocationCost(
      fakeAi({ id: "l", model: "m1", cost: -2, metadata: { invocation_id: "inv-1" } }) as never,
      "gw", exp, "l", { timeoutMs: 100 },
    );
    expect(badCost).toEqual({ state: "not-found" });
    expect(ai).toBeDefined();
  });

  it("throws transient failures for retry instead of resolving", async () => {
    const hanging = fakeAi({}, { hang: true });
    await expect(resolveInvocationCost(hanging as never, "gw", exp, "l", { timeoutMs: 20 })).rejects.toMatchObject({
      code: "DOWNSTREAM_TIMEOUT",
    });
    const broken = fakeAi(new Error("socket hang up"));
    await expect(resolveInvocationCost(broken as never, "gw", exp, "l", { timeoutMs: 100 })).rejects.toMatchObject({
      code: "DEPENDENCY_UNAVAILABLE",
    });
  });
});

describe("fallback gate", () => {
  async function priorAttempt(stores: ReturnType<typeof fakeStores>, credit = fakeCredit(), logCandidate: string | null = "log-1") {
    const rec = recorderWith(stores, credit);
    await rec.registerInvocation("inv-1", "m1");
    await rec.recordDispatch("inv-1", "m1");
    await rec.recordOutcome({
      invocationId: "inv-1", model: "m1", dispatched: true, ok: false,
      inputTokens: 10, outputTokens: 0, latencyMs: 50, logCandidate, errorKind: "transport",
    });
    return rec;
  }

  it("no-ops when nothing was dispatched yet", async () => {
    const stores = fakeStores();
    const rec = recorderWith(stores);
    await expect(rec.authorizeFallback({ model: "m1" })).resolves.toBeUndefined();
  });

  it("settles the prior attempt and proceeds while funded", async () => {
    const stores = fakeStores();
    const settled: unknown[] = [];
    const credit = fakeCredit({
      settleCareerInvocation: (async (input: unknown) => {
        settled.push(input);
        return { ok: true, duplicate: false, credits_used: "1.2", spent_credits: "1.2", remaining_credits: "28.8", revision: 2 };
      }) as never,
    });
    const ai = fakeAi({ id: "log-1", model: "m1", cost: 0.001, metadata: { invocation_id: "inv-1" } });
    const rec = recorderWith(stores, credit, ai);
    await rec.registerInvocation("inv-1", "m1");
    await rec.recordDispatch("inv-1", "m1");
    await rec.recordOutcome({
      invocationId: "inv-1", model: "m1", dispatched: true, ok: true,
      inputTokens: 10, outputTokens: 5, latencyMs: 50, logCandidate: "log-1", errorKind: null,
    });
    await expect(rec.authorizeFallback({ model: "m2" })).resolves.toBeUndefined();
    expect(settled).toHaveLength(1);
    expect(settled[0]).toMatchObject({ costState: "resolved", costUsd: "0.001000000000", logId: "log-1", invocationStatus: "succeeded" });
  });

  it("blocks the turn when the debit crosses the allowance", async () => {
    const stores = fakeStores();
    const credit = fakeCredit({
      settleCareerInvocation: (async () => ({
        ok: true, duplicate: false, credits_used: "30.6", spent_credits: "30.6", remaining_credits: "0", revision: 2,
      })) as never,
    });
    const ai = fakeAi({ id: "log-1", model: "m1", cost: 0.0255, metadata: { invocation_id: "inv-1" } });
    const rec = recorderWith(stores, credit, ai);
    await rec.registerInvocation("inv-1", "m1");
    await rec.recordDispatch("inv-1", "m1");
    await rec.recordOutcome({
      invocationId: "inv-1", model: "m1", dispatched: true, ok: true,
      inputTokens: 1, outputTokens: 1, latencyMs: 5, logCandidate: "log-1", errorKind: null,
    });
    await expect(rec.authorizeFallback({ model: "m2" })).rejects.toMatchObject({ code: "AI_CREDITS_EXHAUSTED" });
  });

  it("marks unresolved and pends when the log never appears", async () => {
    const stores = fakeStores();
    const settled: unknown[] = [];
    const credit = fakeCredit({
      settleCareerInvocation: (async (input: unknown) => {
        settled.push(input);
        return { ok: true };
      }) as never,
    });
    const rec = await priorAttempt(stores, credit, null);
    await expect(rec.authorizeFallback({ model: "m2" })).rejects.toMatchObject({ code: "AI_CREDITS_PENDING" });
    expect(settled).toHaveLength(1);
    expect(settled[0]).toMatchObject({ costState: "unresolved" });
  });

  it("pends without marking on transient resolve failures", async () => {
    const stores = fakeStores();
    const settled: unknown[] = [];
    const credit = fakeCredit({
      settleCareerInvocation: (async (input: unknown) => {
        settled.push(input);
        return { ok: true };
      }) as never,
    });
    const rec = await priorAttempt(stores, credit, "log-1");
    // Swap the reader for a hanging one: timeout must not mark, only pend.
    const hanging = recorderWith(stores, credit, fakeAi({}, { hang: true }));
    await hanging.registerInvocation("inv-9", "m1");
    await expect(hanging.authorizeFallback({ model: "m2" })).rejects.toMatchObject({ code: "AI_CREDITS_PENDING" });
    expect(settled).toHaveLength(0);
    void rec;
  });

  it("stops loudly on evidence conflict", async () => {
    const stores = fakeStores();
    const credit = fakeCredit({
      settleCareerInvocation: (async () => ({ ok: false, error: "EVIDENCE_CONFLICT", clash_usage_id: "x" })) as never,
    });
    const ai = fakeAi({ id: "log-1", model: "m1", cost: 0.001, metadata: { invocation_id: "inv-1" } });
    const rec = recorderWith(stores, credit, ai);
    await rec.registerInvocation("inv-1", "m1");
    await rec.recordDispatch("inv-1", "m1");
    await rec.recordOutcome({
      invocationId: "inv-1", model: "m1", dispatched: true, ok: false,
      inputTokens: 10, outputTokens: 0, latencyMs: 50, logCandidate: "log-1", errorKind: "transport",
    });
    await expect(rec.authorizeFallback({ model: "m2" })).rejects.toMatchObject({ code: "INTERNAL_ERROR" });
  });
});
