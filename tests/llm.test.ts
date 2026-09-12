import { describe, expect, it } from "vitest";
import { SseDecoder } from "../src/integrations/llm/streamDecoder.js";
import { toProviderError, withRetry } from "../src/integrations/llm/retryPolicy.js";
import { openRouterTransport } from "../src/integrations/llm/openRouterAdapter.js";
import { OPENROUTER_API_URL } from "../src/config/policy.js";
import { WorkerError } from "../src/gateway/errors.js";

describe("retry policy", () => {
  it("retries transient failures with a bound and stops on logic errors", async () => {
    let calls = 0;
    const result = await withRetry(
      async () => {
        calls += 1;
        if (calls < 3) throw toProviderError(503, "x");
        return "ok";
      },
      { attempts: 3, baseMs: 1 },
    );
    expect(result).toBe("ok");
    expect(calls).toBe(3);

    let logic = 0;
    await expect(
      withRetry(
        async () => {
          logic += 1;
          throw toProviderError(400, "bad");
        },
        { attempts: 3, baseMs: 1 },
      ),
    ).rejects.toBeInstanceOf(WorkerError);
    expect(logic).toBe(1);
  });
});

describe("provider transport", () => {
  it("posts exactly once to the chat-completions endpoint", async () => {
    const seen: string[] = [];
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async (url: unknown) => {
      seen.push(String(url));
      return {
        ok: true,
        json: async () => ({
          choices: [{ message: { content: "hi" } }],
          usage: { prompt_tokens: 3, completion_tokens: 1 },
        }),
      };
    }) as typeof fetch;
    try {
      const transport = openRouterTransport(
        { apiKey: "k", siteUrl: "https://x.test", siteName: "t" },
        OPENROUTER_API_URL,
      );
      const out = await transport.complete("m", [{ role: "user", content: "hi" }], {
        models: ["m"],
        maxTokens: 10,
        temperature: 0,
        timeoutMs: 1000,
      });
      expect(out.text).toBe("hi");
      expect(seen).toEqual(["https://openrouter.ai/api/v1/chat/completions"]);
    } finally {
      globalThis.fetch = realFetch;
    }
  });
});

describe("SSE decoder", () => {
  it("frames events split across byte chunks and handles DONE", () => {
    const decoder = new SseDecoder();
    const first = decoder.feed('data: {"choices":[{"delta":{"content":"Hel');
    expect(first).toEqual([]);
    const second = decoder.feed('lo"}}]}\n\ndata: [DONE]\n\n');
    expect(second.filter((c) => !c.done).map((c) => c.text)).toEqual(["Hello"]);
    expect(second[second.length - 1]?.done).toBe(true);
    expect(decoder.finished).toBe(true);
  });

  it("skips malformed lines without breaking framing", () => {
    const decoder = new SseDecoder();
    const out = decoder.feed('data: nope{\n\ndata: {"choices":[{"delta":{"content":"ok"}}]}\n\n');
    expect(out.map((c) => c.text)).toEqual(["ok"]);
  });
});
