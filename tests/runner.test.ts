import { describe, expect, it } from "vitest";
import { chatWithFallback, streamWithFallback } from "../src/integrations/llm/runner.js";
import { WorkerError } from "../src/gateway/errors.js";
import { fakeTransport } from "./fakes.js";
import { CAREER_CHAT_SYSTEM, buildCareerChatMessages } from "../src/agents/career-talent-strategist/prompts/v1.js";
import { INCLUSIVE_AI_STANDARD_V1 } from "../src/prompts/shared/inclusive.js";

const policy = { models: ["m1", "m2"], maxTokens: 100, temperature: 0, timeoutMs: 1000 };
const messages = [{ role: "user" as const, content: "hi" }];
const meter = () => {
  const calls: unknown[] = [];
  return {
    calls,
    record: ((a: unknown) => {
      calls.push(a);
    }) as import("../src/integrations/llm/client.js").Meter["record"],
  };
};

describe("model fallback runner", () => {
  it("does not restart a partially emitted answer on another model", async () => {
    const models: string[] = [];
    const failure = new WorkerError("DOWNSTREAM_TIMEOUT", "interrupted");
    const transport = {
      complete: async () => ({ text: "", usage: null }),
      stream: async function* (model: string) {
        models.push(model);
        yield { text: "partial answer" };
        throw failure;
      },
    };
    const seen: string[] = [];
    const m = meter();
    await expect((async () => {
      for await (const chunk of streamWithFallback(transport, policy, messages, m)) {
        if (chunk.text) seen.push(chunk.text);
      }
    })()).rejects.toBe(failure);
    expect(models).toEqual(["m1"]);
    expect(seen).toEqual(["partial answer"]);
    expect(m.calls).toMatchObject([{ label: "stream-failed", model: "m1" }]);
  });

  it("can fall back when a stream fails before emitting text", async () => {
    const transport = {
      complete: async () => ({ text: "", usage: null }),
      stream: async function* (model: string) {
        if (model === "m1") throw new WorkerError("DOWNSTREAM_TIMEOUT", "unavailable");
        yield { text: "answer" };
      },
    };
    const seen: string[] = [];
    for await (const chunk of streamWithFallback(transport, policy, messages, meter())) {
      if (chunk.text) seen.push(chunk.text);
    }
    expect(seen).toEqual(["answer"]);
  });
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

describe("prompt composition", () => {
  it("composes the shared standard into agent prompts without secrets", () => {
    const built = buildCareerChatMessages("hello");
    expect(built[0]?.content).toContain(CAREER_CHAT_SYSTEM);
    expect(built[0]?.content).toContain(INCLUSIVE_AI_STANDARD_V1);
    expect(built[1]).toEqual({ role: "user", content: "hello" });
    expect(JSON.stringify(built)).not.toMatch(/sk-or|Bearer|SECRET/i);
  });

  it("uses Pages-assembled context verbatim when provided, bare prompt otherwise", () => {
    const withContext = buildCareerChatMessages("hi", {
      system: "Pages system",
      history: [{ role: "assistant", content: "prior" }],
    });
    expect(withContext).toEqual([
      { role: "system", content: expect.stringContaining("Pages system") },
      { role: "assistant", content: "prior" },
      { role: "user", content: "hi" },
    ]);
    // Inclusive Standard still composed on the cutover path.
    expect(withContext[0]?.content).toContain(INCLUSIVE_AI_STANDARD_V1);
    const bare = buildCareerChatMessages("hi", {});
    expect(bare[1]).toEqual({ role: "user", content: "hi" });
  });
});
