import type { ChatMessage, ModelPolicy, ModelTransport, ModelUsage, StreamChunk } from "./client.js";
import { toProviderError, withRetry } from "./retryPolicy.js";
import { SseDecoder } from "./streamDecoder.js";
import { WorkerError } from "../../gateway/errors.js";

export interface OpenRouterConfig {
  apiKey: string;
  siteUrl: string;
  siteName: string;
}

interface OpenRouterResponse {
  choices?: Array<{ message?: { content?: string } }>;
  usage?: { prompt_tokens?: number; completion_tokens?: number };
  error?: { message?: string };
}

function toUsage(usage?: OpenRouterResponse["usage"]): ModelUsage | null {
  if (!usage) return null;
  return {
    inputTokens: usage.prompt_tokens ?? null,
    outputTokens: usage.completion_tokens ?? null,
  };
}

/** OpenRouter chat transport. Credentials arrive from env at construction. */
export function openRouterTransport(config: OpenRouterConfig, baseUrl: string): ModelTransport {
  const headers = {
    Authorization: `Bearer ${config.apiKey}`,
    "Content-Type": "application/json",
    "HTTP-Referer": config.siteUrl,
    "X-Title": config.siteName,
  };

  async function post(model: string, body: Record<string, unknown>, policy: ModelPolicy): Promise<globalThis.Response> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), policy.timeoutMs);
    try {
      const res = await withRetry(
        async () => {
          const r = await fetch(`${baseUrl}/chat/completions`, {
            method: "POST",
            headers,
            body: JSON.stringify({ model, ...body }),
            signal: controller.signal,
          });
          if (!r.ok) throw toProviderError(r.status, await r.text().catch(() => ""));
          return r;
        },
        { attempts: 3, baseMs: 500 },
      );
      return res;
    } catch (err) {
      if (err instanceof Error && err.name === "AbortError") {
        throw new WorkerError("DOWNSTREAM_TIMEOUT", "Provider timed out");
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    async complete(model, messages: ChatMessage[], policy: ModelPolicy) {
      const res = await post(model, { messages, max_tokens: policy.maxTokens, temperature: policy.temperature }, policy);
      const json = (await res.json()) as OpenRouterResponse;
      if (json.error || typeof json.choices?.[0]?.message?.content !== "string") {
        throw new WorkerError("INVALID_MODEL_OUTPUT", json.error?.message ?? "Empty provider response");
      }
      return { text: json.choices[0].message.content, usage: toUsage(json.usage) };
    },

    async *stream(model, messages: ChatMessage[], policy: ModelPolicy): AsyncIterable<StreamChunk> {
      const res = await post(
        model,
        { messages, max_tokens: policy.maxTokens, temperature: policy.temperature, stream: true },
        policy,
      );
      if (!res.body) throw new WorkerError("INVALID_MODEL_OUTPUT", "Provider returned no stream");
      const decoder = new SseDecoder();
      const reader = res.body.getReader();
      const textDecoder = new TextDecoder();
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          for (const chunk of decoder.feed(textDecoder.decode(value, { stream: true }))) {
            if (chunk.text) yield { text: chunk.text };
            if (chunk.usage) yield { usage: chunk.usage };
            if (chunk.done) {
              yield { done: true };
              return;
            }
          }
        }
        yield { done: true };
      } finally {
        reader.releaseLock();
      }
    },
  };
}
