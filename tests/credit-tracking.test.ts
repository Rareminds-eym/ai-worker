import { describe, expect, it } from "vitest";
import { cloudflareTransport } from "@/integrations/llm/cloudflareAdapter.js";
import type { WorkersAiBinding } from "@/integrations/llm/cloudflareAdapter.js";
import { createCreditRecorder } from "@/credit/invocationRecorder.js";
import type { CreditInvocationOutcome } from "@/credit/invocationRecorder.js";
import { fakeCredit, fakeStores, fakeTransport } from "./fakes.js";
import { WorkerError } from "@/gateway/errors.js";

const POLICY = { models: ["m1"], maxTokens: 50, temperature: 0.5, timeoutMs: 5000 };
const MSGS = [{ role: "user" as const, content: "hi" }];

interface Call { model: string; inputs: Record<string, unknown>; options: unknown }

function fakeBinding(response: unknown, opts: { logId?: string | null; failFirst?: unknown } = {}): WorkersAiBinding & { calls: Call[] } {
  const calls: Call[] = [];
  let n = 0;
  return {
    calls,
    aiGatewayLogId: opts.logId ?? null,
    async run(model: string, inputs: Record<string, unknown>, options?: Record<string, unknown>) {
      calls.push({ model, inputs, options });
      n += 1;
      if (opts.failFirst && n === 1) throw opts.failFirst;
      return response;
    },
  } as unknown as WorkersAiBinding & { calls: Call[] };
}

function tracking(stores: ReturnType<typeof fakeStores>, credit = fakeCredit(), logId = "log-1", recover = false) {
  const events: Array<{ kind: string; id: string }> = [];
  const recorder = createCreditRecorder(
    {
      accountId: "acct-1", operationRecordId: "oprec-1", policyId: "pol-1",
      sessionId: "sess-1", operationId: "op-1", executionId: "exec-1",
    },
    {
      store: stores.exec,
      sso: credit,
      gatewayId: "gw",
      ai: {run: async () => ({}), gateway: () => ({
        getLog: async () => ({id: logId, model: "m1", cost: 0.001, metadata: {invocation_id: "inv-1"}}),
        ...(recover ? { findLog: async () => ({id: logId, model: "m1", cost: 0.001, metadata: {invocation_id: "inv-1"}}) } : {}),
      })},
      nowMs: () => 1000,
      newInvocationId: (() => { let i = 0; return () => `inv-${(i += 1)}`; })(),
    },
  );
  void logId;
  return { recorder, events, credit };
}

describe("credit-tracked transport", () => {
  it("records a Cloudflare upstream failure and does not retry when its cost is unknown", async () => {
    const stores = fakeStores();
    const upstream = new Error("internal error; reference = test-reference");
    upstream.name = "InferenceUpstreamError";
    const binding = fakeBinding({response: "must not run"}, {failFirst: upstream, logId: null});
    const {recorder} = tracking(stores);
    let id = 0;
    const transport = cloudflareTransport({ai: binding, gatewayId: "gw", credit: {
      recorder, newInvocationId: () => `inv-${++id}`, executionId: "exec-1", operationId: "op-1", sessionId: "sess-1",
    }});
    await expect(transport.complete("m1", MSGS, POLICY)).rejects.toMatchObject({code: "AI_CREDITS_PENDING"});
    expect(binding.calls).toHaveLength(1);
    expect(await stores.exec.getCreditInvocation("inv-1")).toMatchObject({ok: 0, error_kind: "transport", log_candidate: null});
  });

  it.each(["pending", "exhausted"])("never retries a billable call when prior credits are %s", async (state) => {
    const stores = fakeStores();
    const credit = fakeCredit({settleCareerInvocation: async () => ({ok: true, remaining_credits: "0"})});
    const binding = fakeBinding({response: "must not run"}, {
      logId: state === "pending" ? null : "log-1",
      failFirst: new WorkerError("DOWNSTREAM_TIMEOUT", "slow"),
    });
    const {recorder} = tracking(stores, credit, 'log-1', state === 'exhausted');
    let id = 0;
    const transport = cloudflareTransport({ai: binding, gatewayId: "gw", credit: {
      recorder, newInvocationId: () => `inv-${++id}`, executionId: "exec-1", operationId: "op-1", sessionId: "sess-1",
    }});
    await expect(transport.complete("m1", MSGS, POLICY)).rejects.toMatchObject({
      code: state === "pending" ? "AI_CREDITS_PENDING" : "AI_CREDITS_EXHAUSTED",
    });
    expect(binding.calls).toHaveLength(1);
    expect(credit.calls.register).toBe(1);
  });

  it("leaves unbilled transports untouched", async () => {
    const binding = fakeBinding({ response: "hi", usage: { prompt_tokens: 3, completion_tokens: 2 } });
    const t = cloudflareTransport({ ai: binding, gatewayId: "gw" });
    const out = await t.complete("m1", MSGS, POLICY);
    expect(out.text).toBe("hi");
    expect(binding.calls[0]?.options).toEqual({ gateway: { id: "gw", skipCache: true } });
  });

  it("registers, dispatches, runs with metadata, and records success", async () => {
    const stores = fakeStores();
    const credit = fakeCredit();
    const binding = fakeBinding(
      { response: "hello", usage: { prompt_tokens: 10, completion_tokens: 5 } },
      { logId: "log-9" },
    );
    const { recorder } = tracking(stores, credit);
    const t = cloudflareTransport({
      ai: binding, gatewayId: "gw",
      credit: { recorder, newInvocationId: () => "inv-1", executionId: "exec-1", operationId: "op-1", sessionId: "sess-1" },
    });
    const out = await t.complete("m1", MSGS, POLICY);
    expect(out.text).toBe("hello");
    expect(credit.calls.register).toBe(1);
    const opts = binding.calls[0]?.options as { gateway: Record<string, unknown> };
    expect(opts.gateway).toMatchObject({
      id: "gw", skipCache: true, collectLog: true,
      metadata: { service: "ai-worker", invocation_id: "inv-1", execution_id: "exec-1", operation_id: "op-1", session_id: "sess-1" },
    });
    const row = await stores.exec.getCreditInvocation("inv-1");
    expect(row).toMatchObject({ state: "outcome-recorded", model: "m1", log_candidate: "log-9", ok: 1 });
    const undelivered = await stores.exec.listUndelivered(10);
    expect(undelivered).toHaveLength(1);
    const evt = JSON.parse((await stores.exec.getOutbox(undelivered[0]!.id))!.event) as Record<string, unknown>;
    expect(evt).toMatchObject({ kind: "credit-invocation", invocationId: "inv-1", ok: true, logCandidate: "log-9" });
  });

  it("creates one invocation per retry with failed outcomes for losers", async () => {
    const stores = fakeStores();
    const credit = fakeCredit();
    const binding = fakeBinding(
      { response: "recovered", usage: { prompt_tokens: 1, completion_tokens: 1 } },
      { logId: "log-r", failFirst: new WorkerError("DOWNSTREAM_TIMEOUT", "slow") },
    );
    let n = 0;
    const { recorder } = tracking(stores, credit, 'log-r', true);
    const t = cloudflareTransport({
      ai: binding, gatewayId: "gw",
      credit: { recorder, newInvocationId: () => `inv-${(n += 1)}`, executionId: "exec-1", operationId: "op-1", sessionId: "sess-1" },
    });
    const out = await t.complete("m1", MSGS, POLICY);
    expect(out.text).toBe("recovered");
    expect(credit.calls.register).toBe(2);
    expect(await stores.exec.getCreditInvocation("inv-1")).toMatchObject({ state: "outcome-recorded", ok: 0 });
    expect(await stores.exec.getCreditInvocation("inv-2")).toMatchObject({ state: "outcome-recorded", ok: 1 });
  });

  it("records invalid output as failed without retrying validation", async () => {
    const stores = fakeStores();
    const credit = fakeCredit();
    const binding = fakeBinding({ response: null }, { logId: "log-bad" });
    const { recorder } = tracking(stores, credit);
    const t = cloudflareTransport({
      ai: binding, gatewayId: "gw",
      credit: { recorder, newInvocationId: () => "inv-1", executionId: "exec-1", operationId: "op-1", sessionId: "sess-1" },
    });
    await expect(t.complete("m1", MSGS, POLICY)).rejects.toMatchObject({ code: "INVALID_MODEL_OUTPUT" });
    expect(credit.calls.register).toBe(1);
    expect(await stores.exec.getCreditInvocation("inv-1")).toMatchObject({ ok: 0, error_kind: "invalid-output", log_candidate: "log-bad" });
  });

  it("records stream termination with the latest log candidate", async () => {
    const stores = fakeStores();
    const credit = fakeCredit();
    const binding = fakeBinding(null);
    let reads = 0;
    Object.defineProperty(binding, "aiGatewayLogId", { get: () => (++reads === 1 ? "log-early" : "log-final") });
    (binding as unknown as { run: unknown }).run = async () => {
      const s = "data: " + JSON.stringify({ response: "hi" }) + "\n\ndata: [DONE]\n\n";
      return new ReadableStream({
        start(c) { c.enqueue(new TextEncoder().encode(s)); c.close(); },
      });
    };
    const { recorder } = tracking(stores, credit);
    const t = cloudflareTransport({
      ai: binding, gatewayId: "gw",
      credit: { recorder, newInvocationId: () => "inv-s", executionId: "exec-1", operationId: "op-1", sessionId: "sess-1" },
    });
    const chunks = [];
    for await (const c of t.stream("m1", MSGS, POLICY)) chunks.push(c);
    expect(chunks.some((c) => c.done)).toBe(true);
    const row = await stores.exec.getCreditInvocation("inv-s");
    expect(row).toMatchObject({ state: "outcome-recorded", ok: 1, log_candidate: "log-final" });
  });
});

describe("invocation recorder", () => {
  it("refuses inference when remote registration fails", async () => {
    const stores = fakeStores();
    const credit = fakeCredit({ registerCareerInvocation: async () => ({ ok: false, error: "NO_OPERATION" }) });
    const { recorder } = tracking(stores, credit);
    await expect(recorder.registerInvocation("inv-x", "m1")).rejects.toMatchObject({ code: "INTERNAL_ERROR" });
    expect(await stores.exec.getCreditInvocation("inv-x")).toBeNull();
  });

  it("settles proven-unsent when local dispatch is not durable", async () => {
    const stores = fakeStores();
    const settled: unknown[] = [];
    const credit = fakeCredit({
      settleCareerInvocation: (async (input: unknown) => {
        settled.push(input);
        return { ok: true };
      }) as never,
    });
    const broken = {
      ...stores.exec,
      markCreditDispatch: async () => { throw new Error("DO down"); },
    };
    const { recorder } = tracking({ ...stores, exec: broken }, credit);
    await recorder.registerInvocation("inv-y", "m1");
    await expect(recorder.recordDispatch("inv-y", "m1")).rejects.toThrow();
    expect(settled).toHaveLength(1);
    expect(settled[0]).toMatchObject({ costState: "not_applicable", invocationStatus: "not_dispatched" });
  });

    it("appends a consumer-readable outbox event per outcome", async () => {    const stores = fakeStores();
    const { recorder } = tracking(stores, fakeCredit());
    await recorder.registerInvocation("inv-z", "m1");
    await recorder.recordDispatch("inv-z", "m1");
    const outcome: CreditInvocationOutcome = {
      invocationId: "inv-z", model: "m1", dispatched: true, ok: true,
      inputTokens: 4, outputTokens: 2, latencyMs: 9, logCandidate: "log-z", errorKind: null,
    };
    await recorder.recordOutcome(outcome);
    const rows = await stores.exec.listUndelivered(10);
    expect(rows).toHaveLength(1);
    const evt = JSON.parse((await stores.exec.getOutbox(rows[0]!.id))!.event) as Record<string, unknown>;
    expect(evt).toMatchObject({
      kind: "credit-invocation", executionId: "exec-1", operationRecordId: "oprec-1",
      invocationId: "inv-z", model: "m1", ok: true, logCandidate: "log-z",
    });
  });
});

describe("timeboxed SSO binding", () => {
  it("converts a hung wallet call into a fast denial", async () => {
    const { timeboxedSso } = await import("@/credit/ssoCreditClient.js");
    const hanging = new Proxy({}, { get: () => async () => { await new Promise(() => undefined); } });
    const boxed = timeboxedSso(hanging as never, 50);
    await expect(boxed.finishCareerOperation({ operationRecordId: "op", state: "completed" })).rejects.toMatchObject({ code: "DEPENDENCY_UNAVAILABLE" });
  });

  it("passes through healthy calls untouched", async () => {
    const { timeboxedSso } = await import("@/credit/ssoCreditClient.js");
    const inner = fakeCredit();
    const boxed = timeboxedSso(inner, 1000);
    const res = await boxed.finishCareerOperation({ operationRecordId: "op", state: "completed" });
    expect(res).toMatchObject({ ok: true });
    expect(inner.calls.finish).toBe(1);
  });
});
