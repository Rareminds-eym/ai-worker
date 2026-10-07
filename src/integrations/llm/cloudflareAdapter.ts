import type { ChatMessage, ModelPolicy, ModelTransport, ModelUsage, StreamChunk } from "./client.js";
import { isRetryable, withRetry } from "./retryPolicy.js";
import { SseDecoder } from "./streamDecoder.js";
import { WorkerError } from "../../gateway/errors.js";

/**
 * Minimal structural shape of the Workers AI binding call used by this
 * adapter. Deliberately narrower than the generated `Ai` type so the adapter
 * stays decoupled from a specific Wrangler/workers-types version; the real
 * `env.AI` is assignable where binding options match. Verified by conformance
 * fakes in tests — recheck against generated types when wiring `env.AI`.
 */
export interface WorkersAiBinding {
  run(
    model: string,
    inputs: Record<string, unknown>,
    options?: { gateway?: { id: string; skipCache?: boolean } },
  ): Promise<unknown>;
}

export interface CloudflareAdapterConfig {
  /** Request-scoped binding. Never module-global (per-request RPC rule). */
  ai: WorkersAiBinding;
  /** AI Gateway ID. Must belong to the worker's account. Omit only in tests. */
  gatewayId?: string;
  /** Personalized assessment/chat content must not be cached. Default true. */
  skipCache?: boolean;
}

interface BindingUsage {
  prompt_tokens?: number;
  completion_tokens?: number;
}

interface BindingResponse {
  response?: unknown;
  usage?: BindingUsage;
  finish_reason?: string;
  reasoning_content?: unknown;
  reasoning?: unknown;
  error?: { message?: string } | string;
  choices?: Array<{ message?: { content?: unknown }; finish_reason?: string }>;
}

function toUsage(usage?: BindingUsage): ModelUsage | null {
  if (!usage) return null;
  return {
    inputTokens: usage.prompt_tokens ?? null,
    outputTokens: usage.completion_tokens ?? null,
  };
}

/**
 * Extract user-visible text from binding result shapes. Internal reasoning
 * fields are dropped here and must never reach logs, JSON parsing or UI.
 * Tolerates the native binding shape and the OpenAI-compatible shape so the
 * same adapter can front a Cloudflare-only REST transport later.
 *
 * Reasoning-model note (probe-verified): with thinking enabled the provider
 * returns content=null and puts everything in reasoning_content while burning
 * the completion budget. All current actions run with thinking disabled (see
 * ModelPolicy.thinking), so a null content is genuinely empty output — never
 * fall back to reasoning text here.
 */
function extractText(json: BindingResponse): string | null {
  if (typeof json.response === "string") return json.response;
  const content = json.choices?.[0]?.message?.content;
  if (typeof content === "string") return content;
  return null;
}

function errorMessage(json: BindingResponse): string | null {
  if (!json.error) return null;
  if (typeof json.error === "string") return json.error;
  return json.error.message ?? "Provider error";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/**
 * Full-attempt deadline: one timer spans request, headers AND body/stream
 * consumption. The OpenRouter adapter cleared its timer at headers; this one
 * must not. Binding `run()` does not accept an AbortSignal in every runtime,
 * so the deadline is enforced as a timeout race: the caller observes
 * DOWNSTREAM_TIMEOUT, but upstream inference may continue server-side. If
 * binding cancellation proves unreliable, prefer the Cloudflare-only
 * OpenAI-compatible REST transport with a real AbortSignal (later stage).
 */
function withDeadline<T>(work: Promise<T>, timeoutMs: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new WorkerError("DOWNSTREAM_TIMEOUT", "Provider timed out"));
    }, timeoutMs);
  });
  return Promise.race([work, timeout]).finally(() => {
    if (timer !== undefined) clearTimeout(timer);
  });
}

/** Cloudflare Workers AI transport. Binding arrives per-request at construction. */
export function cloudflareTransport(config: CloudflareAdapterConfig): ModelTransport {
  const gatewayOptions =
    config.gatewayId != null && config.gatewayId !== ""
      ? { gateway: { id: config.gatewayId, skipCache: config.skipCache ?? true } }
      : undefined;

  async function runWithRetry(model: string, inputs: Record<string, unknown>, policy: ModelPolicy): Promise<unknown> {
    const outcome = await withRetry(
      async () => withDeadline(config.ai.run(model, inputs, gatewayOptions), policy.timeoutMs),
      { attempts: 3, baseMs: 500 },
    );
    return outcome;
  }

  return {
    async complete(model, messages: ChatMessage[], policy: ModelPolicy) {
      const raw = await runWithRetry(
        model,
        {
          messages,
          max_completion_tokens: policy.maxTokens,
          temperature: policy.temperature,
          stream: false,
          chat_template_kwargs: { enable_thinking: policy.thinking ?? false },
        },
        policy,
      );
      if (!isRecord(raw)) throw new WorkerError("INVALID_MODEL_OUTPUT", "Empty provider response");
      const json = raw as unknown as BindingResponse;
      const providerError = errorMessage(json);
      if (providerError) throw new WorkerError("INVALID_MODEL_OUTPUT", providerError.slice(0, 200));
      if (json.finish_reason === "length") {
        throw new WorkerError("INVALID_MODEL_OUTPUT", "Truncated provider response");
      }
      const text = extractText(json);
      if (typeof text !== "string" || text.length === 0) {
        throw new WorkerError("INVALID_MODEL_OUTPUT", "Empty provider response");
      }
      return { text, usage: toUsage(json.usage) };
    },

    async *stream(model, messages: ChatMessage[], policy: ModelPolicy): AsyncIterable<StreamChunk> {
      const raw = await runWithRetry(
        model,
        {
          messages,
          max_completion_tokens: policy.maxTokens,
          temperature: policy.temperature,
          stream: true,
          chat_template_kwargs: { enable_thinking: policy.thinking ?? false },
        },
        policy,
      );
      if (!(raw instanceof ReadableStream)) {
        throw new WorkerError("INVALID_MODEL_OUTPUT", "Provider returned no stream");
      }
      const decoder = new SseDecoder();
      const reader = raw.getReader();
      const textDecoder = new TextDecoder();
      // Last cumulative usage snapshot wins; emitted once before done so
      // runner-side summation cannot double-count deltas. If the provider
      // reports deltas instead of cumulative snapshots, totals undercount —
      // open probe item for the authorized live evaluation.
      let usage: ModelUsage | null = null;
      let emittedText = false;
      const failAfterText = (message: string): WorkerError =>
        new WorkerError(emittedText ? "PARTIAL_MODEL_OUTPUT" : "INVALID_MODEL_OUTPUT", message);
      try {
        for (;;) {
          const read = await withDeadline(reader.read(), policy.timeoutMs);
          if (read.done) break;
          for (const chunk of decoder.feed(textDecoder.decode(read.value, { stream: true }))) {
            if (chunk.text) {
              emittedText = true;
              yield { text: chunk.text };
            }
            if (chunk.usage) usage = chunk.usage;
            if (chunk.done) {
              if (usage) yield { usage };
              yield { done: true };
              return;
            }
          }
        }
        // Eof without a terminal marker is not success: the SseDecoder treats
        // bare EOF as completion, so the adapter must not.
        throw failAfterText("Stream ended without completion");
      } catch (err) {
        // Transport/retryable failures before visible text stay advanceable;
        // anything after visible text must surface as a partial failure so the
        // runner cannot concatenate a second model's restarted answer.
        // Cancel first: withDeadline is a timeout race, so a timed-out read
        // may still be pending — releaseLock would throw and mask the real
        // error. Cancel settles pending reads; the guarded release below
        // can never replace the thrown failure.
        try {
          await reader.cancel();
        } catch {
          // Cancel is best-effort; the original error still propagates.
        }
        if (emittedText && (isRetryable(err) || (err instanceof WorkerError && err.code === "INVALID_MODEL_OUTPUT"))) {
          throw new WorkerError("PARTIAL_MODEL_OUTPUT", err instanceof Error ? err.message : "Partial stream");
        }
        throw err;
      } finally {
        try {
          reader.releaseLock();
        } catch {
          // Lock release must never mask the streamed failure above.
        }
      }
    },
  };
}
