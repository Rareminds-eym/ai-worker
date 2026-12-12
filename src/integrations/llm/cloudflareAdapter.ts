import type { ChatMessage, ModelPolicy, ModelTransport, ModelUsage, StreamChunk } from "@/integrations/llm/client.js";
import { isRetryable, withRetry, normalizeBindingError } from "@/integrations/llm/retryPolicy.js";
import { SseDecoder } from "@/integrations/llm/streamDecoder.js";
import { WorkerError } from "@/gateway/errors.js";
import type { CreditAttemptRecorder } from "@/credit/invocationRecorder.js";
import { MODELS } from '@/config/models.js';

/** Verified Gateway log shape used for cost settlement (30-credit plan). */
export interface GatewayLogEntry {
  id: string;
  model?: string;
  provider?: string;
  cost?: number;
  metadata?: Record<string, unknown>;
}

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
    options?: {
      gateway?: { id: string; skipCache?: boolean; collectLog?: boolean; metadata?: Record<string, string> };
    },
  ): Promise<unknown>;
  /** Most-recent-run Gateway log id. Correlation is verified, never assumed. */
  readonly aiGatewayLogId?: string | null;
  gateway?(id: string): { getLog(logId: string): Promise<GatewayLogEntry>; findLog?(invocationId: string): Promise<GatewayLogEntry | null> };
}

export interface CreditAttemptTracking {
  /** Per-attempt lifecycle hooks; absent for unbilled transports/tests. */
  recorder: CreditAttemptRecorder;
  newInvocationId: () => string;
  executionId: string;
  operationId: string;
  sessionId: string;
  platform?: string;
  action?: string;
}

export interface CloudflareAdapterConfig {
  /** Request-scoped binding. Never module-global (per-request RPC rule). */
  ai: WorkersAiBinding;
  /** AI Gateway ID. Must belong to the worker's account. Omit only in tests. */
  gatewayId?: string;
  /** Personalized assessment/chat content must not be cached. Default true. */
  skipCache?: boolean;
  /** Credit tracking for billed operations. Absent → zero behavior change. */
  credit?: CreditAttemptTracking;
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
 * consumption; the timer remains active after headers. Binding `run()` does
 * not accept an AbortSignal in every runtime,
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
  function gatewayOptions(invocationId: string | null) {
    if (config.gatewayId == null || config.gatewayId === "") return undefined;
    if (!config.credit || invocationId === null) {
      return { gateway: { id: config.gatewayId, skipCache: config.skipCache ?? true } };
    }
    // Billed attempt: request Gateway log collection with invocation
    // correlation. Cost is resolved from the log, never inferred.
    return {
      gateway: {
        id: config.gatewayId,
        skipCache: config.skipCache ?? true,
        collectLog: true,
        metadata: {
          service: "ai-worker",
          invocation_id: invocationId,
          execution_id: config.credit.executionId,
          operation_id: config.credit.operationId,
          session_id: config.credit.sessionId,
          ...(config.credit.platform ? { platform: config.credit.platform } : {}),
          ...(config.credit.action ? { action: config.credit.action } : {}),
        },
      },
    };
  }

  function readLogCandidate(): string | null {
    const id = config.ai.aiGatewayLogId;
    return typeof id === "string" && id !== "" ? id : null;
  }

  function classifyError(err: unknown): string {
    if (err instanceof WorkerError) {
      if (err.code === "DOWNSTREAM_TIMEOUT") return "timeout";
      if (err.code === "INVALID_MODEL_OUTPUT") return "invalid-output";
      return "transport";
    }
    if (err instanceof Error && (err.name === "AbortError" || err.name === "TimeoutError")) return "timeout";
    return "transport";
  }

  async function recordFailedAttempt(
    invocationId: string | null,
    model: string,
    start: number,
    err: unknown,
  ): Promise<void> {
    if (!config.credit || invocationId === null) return;
    try {
      await config.credit.recorder.recordOutcome({
        invocationId,
        model,
        dispatched: true,
        ok: false,
        inputTokens: null,
        outputTokens: null,
        latencyMs: Date.now() - start,
        // A rejected/timed-out run may leave the binding's previous log ID.
        // Recover this attempt by invocation metadata, never by that stale ID.
        logCandidate: null,
        errorKind: classifyError(err),
      });
    } catch {
      // Outcome-loss must never mask the provider failure or force a retry;
      // the outbox/stale-sweep path owns the missing row state.
    }
  }

  async function runWithRetry(
    model: string,
    inputs: Record<string, unknown>,
    policy: ModelPolicy,
  ): Promise<{ raw: unknown; invocationId: string | null; logCandidate: string | null; latencyMs: number }> {
    // A fresh invocation per retry attempt: hidden retries are billed work
    // and each needs separate durable usage (30-credit plan).
    let attemptNumber = 0;
    return withRetry(
      async () => {
        if (++attemptNumber > 1 && config.credit) {
          if (!config.credit.recorder.authorizeRetry) {
            throw new WorkerError("AI_CREDITS_PENDING", "Credit retry authorization is unavailable");
          }
          await config.credit.recorder.authorizeRetry();
        }
        const invocationId = config.credit ? config.credit.newInvocationId() : null;
        if (config.credit && invocationId) {
          await config.credit.recorder.registerInvocation(invocationId, model);
          await config.credit.recorder.recordDispatch(invocationId, model);
        }
        const start = Date.now();
        try {
          const raw = await withDeadline(
            config.ai.run(model, inputs, gatewayOptions(invocationId)),
            policy.timeoutMs,
          );
          return { raw, invocationId, logCandidate: readLogCandidate(), latencyMs: Date.now() - start };
        } catch (err) {
          const failure = normalizeBindingError(err);
          if (invocationId) await recordFailedAttempt(invocationId, model, start, failure);
          throw failure;
        }
      },
      { attempts: Math.max(1, Math.min(3, Math.floor(policy.transportAttempts ?? 3))), baseMs: 500 },
    );
  }

  return {
    async complete(model, messages: ChatMessage[], policy: ModelPolicy) {
      const attempt = await runWithRetry(
        model,
        {
          messages,
          max_completion_tokens: policy.maxTokens,
          temperature: policy.temperature,
          stream: false,
          ...(model === MODELS.reasoning_primary ? { chat_template_kwargs: { enable_thinking: policy.thinking ?? false } } : {}),
        },
        policy,
      );
      const raw = attempt.raw;
      // Validation-failure outcome. Awaited before throwing so the failed
      // attempt is durably recorded (billable) before the runner advances.
      const recordInvalid = async (): Promise<void> => {
        if (config.credit && attempt.invocationId) {
          try {
            await config.credit.recorder.recordOutcome({
              invocationId: attempt.invocationId,
              model,
              dispatched: true,
              ok: false,
              inputTokens: null,
              outputTokens: null,
              latencyMs: attempt.latencyMs,
              logCandidate: attempt.logCandidate,
              errorKind: "invalid-output",
            });
          } catch {
            // Outcome-loss path (see recordFailedAttempt).
          }
        }
      };
      if (!isRecord(raw)) {
        await recordInvalid();
        throw new WorkerError("INVALID_MODEL_OUTPUT", "Empty provider response");
      }
      const json = raw as unknown as BindingResponse;
      const providerError = errorMessage(json);
      if (providerError) {
        await recordInvalid();
        throw new WorkerError("INVALID_MODEL_OUTPUT", providerError.slice(0, 200));
      }
      if (json.finish_reason === "length" || json.choices?.[0]?.finish_reason === 'length') {
        await recordInvalid();
        throw new WorkerError("INVALID_MODEL_OUTPUT", "Truncated provider response");
      }
      const text = extractText(json);
      if (typeof text !== "string" || text.length === 0) {
        await recordInvalid();
        throw new WorkerError("INVALID_MODEL_OUTPUT", "Empty provider response");
      }
      if (config.credit && attempt.invocationId) {
        const usage = toUsage(json.usage);
        try {
          await config.credit.recorder.recordOutcome({
            invocationId: attempt.invocationId,
            model,
            dispatched: true,
            ok: true,
            inputTokens: usage?.inputTokens ?? null,
            outputTokens: usage?.outputTokens ?? null,
            latencyMs: attempt.latencyMs,
            logCandidate: attempt.logCandidate,
            errorKind: null,
          });
        } catch {
          // Outcome-loss path (see recordFailedAttempt).
        }
      }
      return { text, usage: toUsage(json.usage) };
    },

    async *stream(model, messages: ChatMessage[], policy: ModelPolicy): AsyncIterable<StreamChunk> {
      const attempt = await runWithRetry(
        model,
        {
          messages,
          max_completion_tokens: policy.maxTokens,
          temperature: policy.temperature,
          stream: true,
          ...(model === MODELS.reasoning_primary ? { chat_template_kwargs: { enable_thinking: policy.thinking ?? false } } : {}),
        },
        policy,
      );
      const raw = attempt.raw;
      if (!(raw instanceof ReadableStream)) {
        if (config.credit && attempt.invocationId) {
          try {
            await config.credit.recorder.recordOutcome({
              invocationId: attempt.invocationId,
              model,
              dispatched: true,
              ok: false,
              inputTokens: null,
              outputTokens: null,
              latencyMs: attempt.latencyMs,
              logCandidate: attempt.logCandidate,
              errorKind: "invalid-output",
            });
          } catch {
            // Outcome-loss path (see recordFailedAttempt).
          }
        }
        throw new WorkerError("INVALID_MODEL_OUTPUT", "Provider returned no stream");
      }
      const decoder = new SseDecoder();
      const streamStartedAt = Date.now() - attempt.latencyMs;
      const reader = raw.getReader();
      const textDecoder = new TextDecoder();
      // Last cumulative usage snapshot wins; emitted once before done so
      // runner-side summation cannot double-count deltas. If the provider
      // reports deltas instead of cumulative snapshots, totals undercount —
      // open probe item for the authorized live evaluation.
      let usage: ModelUsage | null = null;
      let emittedText = false;
      let outcomeRecorded = false;
      // Terminal accounting: exactly one outcome per invocation, settled on
      // stream end/error/cancel — never on AI.run return alone. The log id
      // is re-read at termination (most-recent binding value).
      const recordTerminal = async (ok: boolean, errorKind: string | null): Promise<void> => {
        if (!config.credit || !attempt.invocationId || outcomeRecorded) return;
        outcomeRecorded = true;
        try {
          await config.credit.recorder.recordOutcome({
            invocationId: attempt.invocationId,
            model,
            dispatched: true,
            ok,
            inputTokens: usage?.inputTokens ?? null,
            outputTokens: usage?.outputTokens ?? null,
            latencyMs: Date.now() - streamStartedAt,
            logCandidate: readLogCandidate() ?? attempt.logCandidate,
            errorKind,
          });
        } catch {
          // Outcome-loss path (see recordFailedAttempt).
        }
      };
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
            if (chunk.finishReason === 'length') throw new WorkerError('PARTIAL_MODEL_OUTPUT', 'MODEL_OUTPUT_LIMIT');
            if (chunk.finishReason && chunk.finishReason !== 'stop') throw failAfterText('Provider did not complete the response');
            if (chunk.done) {
              if (usage) yield { usage };
              yield { done: true };
              await recordTerminal(true, null);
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
          await withDeadline(reader.cancel(), 1000);
        } catch {
          // Cancel is best-effort; the original error still propagates.
        }
        const failure = normalizeBindingError(err);
        if (emittedText && (isRetryable(failure) || (failure instanceof WorkerError && failure.code === "INVALID_MODEL_OUTPUT"))) {
          await recordTerminal(false, classifyError(failure));
          throw new WorkerError("PARTIAL_MODEL_OUTPUT", failure instanceof Error ? failure.message : "Partial stream");
        }
        await recordTerminal(false, classifyError(failure));
        throw failure;
      } finally {
        try { await withDeadline(reader.cancel(), 1000); } catch { /* Preserve the original outcome. */ }
        try {
          reader.releaseLock();
        } catch {
          // Lock release must never mask the streamed failure above.
        }
        // Early consumer break lands here without a terminal marker: the
        // invocation ran and may have cost. Record once (guarded).
        await recordTerminal(false, "cancelled");
      }
    },
  };
}
