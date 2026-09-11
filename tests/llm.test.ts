import { describe, expect, it } from "vitest";
import { SseDecoder } from "../src/integrations/llm/streamDecoder.js";
import { toProviderError, withRetry } from "../src/integrations/llm/retryPolicy.js";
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
