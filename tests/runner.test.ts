import { describe, expect, it } from "vitest";
import { chatWithFallback, streamWithFallback } from "../src/integrations/llm/runner.js";
import { WorkerError } from "../src/gateway/errors.js";
import { fakeTransport } from "./fakes.js";
import { CAREER_CHAT_SYSTEM, buildCareerChatMessages } from "../src/agents/career-talent-strategist/prompts/skillpassport/v1.js";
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
});

describe("prompt composition", () => {
  it("composes the shared standard into agent prompts without secrets", () => {
    const built = buildCareerChatMessages("hello");
    expect(built[0]?.content).toContain(CAREER_CHAT_SYSTEM);
    expect(built[0]?.content).toContain(INCLUSIVE_AI_STANDARD_V1);
    expect(built[1]).toEqual({ role: "user", content: "hello" });
    expect(JSON.stringify(built)).not.toMatch(/sk-or|Bearer|SECRET/i);
  });
});
