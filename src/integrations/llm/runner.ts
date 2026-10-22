import { WorkerError } from "../../gateway/errors.js";
import type { ChatMessage, Meter, ModelPolicy, ModelTransport, ModelUsage } from "./client.js";

export interface AttemptOutcome {
  text: string;
  usage: ModelUsage | null;
  model: string;
}

/**
 * Runner fallback gate (30-credit plan). Before spending on another model,
 * the prior dispatched attempt must settle; exhausted/pending stops the
 * chain with a typed, non-advanceable error. Absent → legacy behavior.
 */
export interface CreditFallbackGate {
  authorizeFallback(prior: { model: string }): Promise<void>;
}

/**
 * Explicit model fallback: try models in policy order, advancing on
 * retryable/transport/invalid-output failures. Auth, budget and validation
 * failures stop immediately — never billed twice for a decided outcome.
 */
function advanceable(err: unknown): boolean {
  return (
    err instanceof WorkerError &&
    (err.code === "DEPENDENCY_UNAVAILABLE" ||
      err.code === "DOWNSTREAM_TIMEOUT" ||
      err.code === "INVALID_MODEL_OUTPUT")
  );
}

export async function chatWithFallback(
  transport: ModelTransport,
  policy: ModelPolicy,
  messages: ChatMessage[],
  meter: Meter,
  creditGate?: CreditFallbackGate,
): Promise<AttemptOutcome> {
  let last: unknown = new WorkerError("DEPENDENCY_UNAVAILABLE", "No models configured");
  let first = true;
  let failedModel: string | null = null;
  for (const model of policy.models) {
    if (!first && creditGate) await creditGate.authorizeFallback({ model: failedModel ?? model });
    first = false;
    const start = Date.now();
    try {
      const res = await transport.complete(model, messages, policy);
      meter.record({
        kind: "model",
        label: "chat",
        inputTokens: res.usage?.inputTokens ?? null,
        outputTokens: res.usage?.outputTokens ?? null,
        latencyMs: Date.now() - start,
        model,
      });
      return { text: res.text, usage: res.usage, model };
    } catch (err) {
      meter.record({
        kind: "model",
        label: "chat-failed",
        inputTokens: null,
        outputTokens: null,
        latencyMs: Date.now() - start,
        model,
      });
      last = err;
      failedModel = model;
      if (!advanceable(err)) throw err;
    }
  }
  throw last;
}

export async function* streamWithFallback(
  transport: ModelTransport,
  policy: ModelPolicy,
  messages: ChatMessage[],
  meter: Meter,
  creditGate?: CreditFallbackGate,
): AsyncIterable<{ text?: string; done?: boolean; usage?: ModelUsage | null; model?: string }> {
  let last: unknown = new WorkerError("DEPENDENCY_UNAVAILABLE", "No models configured");
  let first = true;
  let failedModel: string | null = null;
  for (const model of policy.models) {
    if (!first && creditGate) await creditGate.authorizeFallback({ model: failedModel ?? model });
    first = false;
    const start = Date.now();
    // Provider-reported usage accumulates across chunks; the finally below
    // records exactly one attempt per model try — including when the
    // consumer breaks early on `done` (generator return skips trailing
    // code, but finally always runs) and when the transport throws.
    let inputTokens: number | null = null;
    let outputTokens: number | null = null;
    let failed = false;
    let emittedText = false;
    try {
      for await (const chunk of transport.stream(model, messages, policy)) {
        if (typeof chunk.usage?.inputTokens === "number") {
          inputTokens = (inputTokens ?? 0) + chunk.usage.inputTokens;
        }
        if (typeof chunk.usage?.outputTokens === "number") {
          outputTokens = (outputTokens ?? 0) + chunk.usage.outputTokens;
        }
        if (chunk.text) emittedText = true;
        yield { ...chunk, model };
      }
      return;
    } catch (err) {
      failed = true;
      failedModel = model;
      last = err;
      // Once visible output exists, restarting would concatenate two answers.
      // Preserve the original failure so the caller can terminate the partial turn.
      if (emittedText || !advanceable(err)) throw err;
    } finally {
      meter.record({
        kind: "model",
        label: failed ? "stream-failed" : "stream",
        inputTokens,
        outputTokens,
        latencyMs: Date.now() - start,
        model,
      });
    }
  }
  throw last;
}
