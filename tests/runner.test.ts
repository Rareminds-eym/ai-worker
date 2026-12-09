import { describe, expect, it } from "vitest";
import { chatWithFallback, streamWithFallback } from "@/integrations/llm/runner.js";
import { WorkerError } from "@/gateway/errors.js";
import { fakeTransport } from "./fakes.js";

const policy = { models: ["m1", "m2"], maxTokens: 100, temperature: 0, timeoutMs: 1000 };
const messages = [{ role: "user" as const, content: "hi" }];
const meter = () => {
  const calls: unknown[] = [];
  return {
    calls,
    record: ((a: unknown) => {
      calls.push(a);
    }) as import("@/integrations/llm/client.js").Meter["record"],
  };
};

describe("model fallback runner", () => {
  it("advances on retryable/invalid failures and stops on decided ones", async () => {
    const flaky = (() => {
      let n = 0;
      return {
        complete: async () => {
          n += 1;
          if (n === 1) throw new WorkerError("DOWNSTREAM_TIMEOUT", "t");
          return { text: "ok", usage: null };
        },
        stream: async function* () {
          yield { text: "ok" };
          yield { done: true };
        },
      };
    })();
    const m = meter();
    const res = await chatWithFallback(flaky, policy, messages, m);
    expect(res.text).toBe("ok");
    expect(res.model).toBe("m2");
    expect(m.calls).toHaveLength(2);

    const denied = {
      complete: async () => {
        throw new WorkerError("BUDGET_EXCEEDED", "cap");
      },
      stream: async function* () {
        throw new WorkerError("BUDGET_EXCEEDED", "cap");
      },
    };
    await expect(chatWithFallback(denied, policy, messages, meter())).rejects.toMatchObject({
      code: "BUDGET_EXCEEDED",
    });
  });

  it("streams through the first working model", async () => {
    const transport = fakeTransport([{ text: "a" }, { text: "b" }, { done: true }]);
    const seen: string[] = [];
    for await (const c of streamWithFallback(transport, policy, messages, meter())) {
      if (c.text) seen.push(c.text);
      if (c.done) break;
    }
    expect(seen.join("")).toBe("ab");
  });

  it("records the attempt even when the consumer breaks early on done", async () => {
    const transport = fakeTransport([{ text: "a" }, { done: true }]);
    const m = meter();
    for await (const c of streamWithFallback(transport, policy, messages, m)) {
      if (c.done) break;
    }
    expect(m.calls).toHaveLength(1);
  });

  it("accumulates provider-reported usage across chunks", async () => {
    const transport = {
      complete: async () => ({ text: "", usage: null }),
      stream: async function* () {
        yield { text: "a", usage: { inputTokens: 10, outputTokens: 2 } };
        yield { text: "b", usage: { inputTokens: 0, outputTokens: 3 } };
        yield { done: true };
      },
    };
    const m = meter();
    for await (const _ of streamWithFallback(transport, policy, messages, m)) {
      // drain fully
    }
    expect(m.calls).toMatchObject([{ inputTokens: 10, outputTokens: 5 }]);
  });
});
