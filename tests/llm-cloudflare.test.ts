import { describe, expect, it, vi } from "vitest";
import { cloudflareTransport, type WorkersAiBinding } from "../src/integrations/llm/cloudflareAdapter.js";
import {
  CLOUDFLARE_FALLBACK_MODEL,
  CLOUDFLARE_PRIMARY_MODEL,
  cloudflarePolicyTable,
  selectCloudflareModel,
} from "../src/config/cloudflarePolicy.js";
import { POLICY } from "../src/config/policy.js";
import { streamWithFallback } from "../src/integrations/llm/runner.js";
import type { ChatMessage, ModelPolicy, ModelTransport } from "../src/integrations/llm/client.js";
import { WorkerError } from "../src/gateway/errors.js";

const MESSAGES: ChatMessage[] = [{ role: "user", content: "hi" }];
const POLICY_10: ModelPolicy = { models: ["m"], maxTokens: 10, temperature: 0, timeoutMs: 1000 };

function bindingFake(run: WorkersAiBinding["run"]): WorkersAiBinding {
  return { run };
}

function sseStream(payloads: string[]): ReadableStream<Uint8Array> {
  const enc = new TextEncoder();
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const p of payloads) controller.enqueue(enc.encode(`data: ${p}\n\n`));
      controller.close();
    },
  });
}

async function collect(transport: ModelTransport): Promise<{ texts: string[]; done: boolean; usages: unknown[] }> {
  const texts: string[] = [];
  const usages: unknown[] = [];
  let done = false;
  for await (const chunk of transport.stream("m", MESSAGES, POLICY_10)) {
    if (chunk.text) texts.push(chunk.text);
    if (chunk.usage) usages.push(chunk.usage);
    if (chunk.done) done = true;
  }
  return { texts, done, usages };
}

describe("cloudflare adapter request shape", () => {
  it("sends max_completion_tokens (never max_tokens) with gateway options", async () => {
    const seen: Array<{ model: string; inputs: Record<string, unknown>; options: unknown }> = [];
    const transport = cloudflareTransport({
      ai: bindingFake(async (model, inputs, options) => {
        seen.push({ model, inputs: inputs as Record<string, unknown>, options });
        return { response: "ok", usage: { prompt_tokens: 5, completion_tokens: 2 } };
      }),
      gatewayId: "gw-1",
    });
    const out = await transport.complete(CLOUDFLARE_PRIMARY_MODEL, MESSAGES, POLICY_10);
    expect(out.text).toBe("ok");
    expect(out.usage).toEqual({ inputTokens: 5, outputTokens: 2 });
    expect(seen).toHaveLength(1);
    expect(seen[0].inputs).toMatchObject({ max_completion_tokens: 10, temperature: 0, stream: false });
    expect(seen[0].inputs).not.toHaveProperty("max_tokens");
    expect(seen[0].inputs).toMatchObject({ chat_template_kwargs: { enable_thinking: false } });
    expect(seen[0].options).toEqual({ gateway: { id: "gw-1", skipCache: true } });
  });

  it("accepts the OpenAI-compatible result shape", async () => {
    const transport = cloudflareTransport({
      ai: bindingFake(async () => ({ choices: [{ message: { content: "compat" } }] })),
    });
    const out = await transport.complete("m", MESSAGES, POLICY_10);
    expect(out.text).toBe("compat");
    expect(out.usage).toBeNull();
  });

  it("keeps reasoning out of user-visible text", async () => {
    const transport = cloudflareTransport({
      ai: bindingFake(async () => ({
        response: "final",
        reasoning_content: "secret chain of thought",
        reasoning: "more secrets",
      })),
    });
    const out = await transport.complete("m", MESSAGES, POLICY_10);
    expect(out.text).toBe("final");
  });

  it("treats truncation, provider errors and empty output as failure", async () => {
    for (const shape of [
      { response: "cut", finish_reason: "length" },
      { error: { message: "boom" } },
      { response: "" },
      { unexpected: true },
    ]) {
      const transport = cloudflareTransport({ ai: bindingFake(async () => shape) });
      await expect(transport.complete("m", MESSAGES, POLICY_10)).rejects.toMatchObject({
        code: "INVALID_MODEL_OUTPUT",
      });
    }
  });

  it("retries 429 then succeeds; never retries 400", async () => {
    let calls = 0;
    const flaky = cloudflareTransport({
      ai: bindingFake(async () => {
        calls += 1;
        if (calls < 3) {
          const err = new WorkerError("DEPENDENCY_UNAVAILABLE", "busy");
          throw err;
        }
        return { response: "recovered" };
      }),
    });
    await expect(flaky.complete("m", MESSAGES, POLICY_10)).resolves.toMatchObject({ text: "recovered" });
    expect(calls).toBe(3);

    let logic = 0;
    const bad = cloudflareTransport({
      ai: bindingFake(async () => {
        logic += 1;
        throw new WorkerError("INVALID_INPUT", "rejected");
      }),
    });
    await expect(bad.complete("m", MESSAGES, POLICY_10)).rejects.toMatchObject({ code: "INVALID_INPUT" });
    expect(logic).toBe(1);
  });

  it("enforces the full-attempt deadline including body reads", async () => {
    const hanging = cloudflareTransport({
      ai: bindingFake(() => new Promise(() => {})),
    });
    await expect(
      hanging.complete("m", MESSAGES, { ...POLICY_10, timeoutMs: 50 }),
    ).rejects.toMatchObject({ code: "DOWNSTREAM_TIMEOUT" });
  }, 10000);
});

describe("cloudflare adapter streaming", () => {
  it("yields text, coalesces usage into one terminal chunk, then done", async () => {
    const transport = cloudflareTransport({
      ai: bindingFake(async () =>
        sseStream([
          '{"choices":[{"delta":{"content":"Hel"}}]}',
          '{"choices":[{"delta":{"content":"lo"}}],"usage":{"prompt_tokens":9,"completion_tokens":2}}',
          "[DONE]",
        ]),
      ),
    });
    const out = await collect(transport);
    expect(out.texts).toEqual(["Hel", "lo"]);
    expect(out.done).toBe(true);
    expect(out.usages).toEqual([{ inputTokens: 9, outputTokens: 2 }]);
  });

  it("rejects EOF without a terminal marker after visible text as partial", async () => {
    const transport = cloudflareTransport({
      ai: bindingFake(async () => sseStream(['{"choices":[{"delta":{"content":"half"}}]}'])),
    });
    await expect(collect(transport)).rejects.toMatchObject({ code: "PARTIAL_MODEL_OUTPUT" });
  });

  it("rejects EOF without a terminal marker before any text as invalid output", async () => {
    const transport = cloudflareTransport({
      ai: bindingFake(async () => sseStream(['{"usage":{"prompt_tokens":1,"completion_tokens":0}}'])),
    });
    await expect(collect(transport)).rejects.toMatchObject({ code: "INVALID_MODEL_OUTPUT" });
  });

  it("rejects a non-stream binding result", async () => {
    const transport = cloudflareTransport({ ai: bindingFake(async () => ({ response: "nope" })) });
    await expect(collect(transport)).rejects.toMatchObject({ code: "INVALID_MODEL_OUTPUT" });
  });

  it("converts a mid-stream stall after visible text into PARTIAL, never a lock error", async () => {
    const enc = new TextEncoder();
    const stalled = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(enc.encode('data: {"choices":[{"delta":{"content":"half"}}]}\n\n'));
        // Never enqueue again and never close: the reader stalls mid-stream.
      },
    });
    const transport = cloudflareTransport({ ai: bindingFake(async () => stalled) });
    const seen: string[] = [];
    await expect(
      (async () => {
        for await (const chunk of transport.stream("m", MESSAGES, { ...POLICY_10, timeoutMs: 50 })) {
          if (chunk.text) seen.push(chunk.text);
        }
      })(),
    ).rejects.toMatchObject({ code: "PARTIAL_MODEL_OUTPUT" });
    expect(seen).toEqual(["half"]);
  }, 10000);
});

describe("partial-stream failure is never followed by another model", () => {
  it("runner rethrows PARTIAL_MODEL_OUTPUT without advancing", async () => {
    const attempted: string[] = [];
    const fake: ModelTransport = {
      async complete() {
        throw new WorkerError("DEPENDENCY_UNAVAILABLE", "unused");
      },
      async *stream(model: string) {
        attempted.push(model);
        yield { text: "visible" };
        throw new WorkerError("PARTIAL_MODEL_OUTPUT", "cut");
      },
    };
    const meter = { record: vi.fn() };
    const seen: string[] = [];
    await expect(
      (async () => {
        for await (const chunk of streamWithFallback(fake, { ...POLICY_10, models: ["one", "two"] }, MESSAGES, meter)) {
          if (chunk.text) seen.push(chunk.text);
        }
      })(),
    ).rejects.toMatchObject({ code: "PARTIAL_MODEL_OUTPUT" });
    expect(attempted).toEqual(["one"]);
    expect(seen).toEqual(["visible"]);
  });
});

describe("cloudflare policy mirror", () => {
  it("swaps chains to GLM/Nemotron while preserving every ceiling", () => {
    const table = cloudflarePolicyTable(POLICY);
    expect(Object.keys(table).sort()).toEqual(Object.keys(POLICY).sort());
    for (const [action, entry] of Object.entries(table)) {
      const base = POLICY[action];
      expect(entry.models).toEqual([CLOUDFLARE_PRIMARY_MODEL, CLOUDFLARE_FALLBACK_MODEL]);
      expect(entry.budgetCapTokens).toBe(base.budgetCapTokens);
      expect(entry.maxOutputTokens).toBe(base.maxOutputTokens);
      expect(entry.temperature).toBe(base.temperature);
      expect(entry.timeoutMs).toBe(base.timeoutMs);
      expect(entry.featureKey).toBe(base.featureKey);
      expect(entry.rateLimitPerMin).toBe(base.rateLimitPerMin);
    }
  });

  it("selects Nemotron before calling GLM only on context overflow", () => {
    expect(selectCloudflareModel({ estimatedInputTokens: 4000, outputAllowance: 500 }).modelId).toBe(
      CLOUDFLARE_PRIMARY_MODEL,
    );
    const overflow = selectCloudflareModel({ estimatedInputTokens: 130000, outputAllowance: 8000 });
    expect(overflow).toMatchObject({ model: "fallback", modelId: CLOUDFLARE_FALLBACK_MODEL, reason: "context-overflow" });
    expect(() => selectCloudflareModel({ estimatedInputTokens: 300000, outputAllowance: 8000 })).toThrowError(
      /exceeds the largest/,
    );
  });
});
