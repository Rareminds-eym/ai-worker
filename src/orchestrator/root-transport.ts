import type { ChatMessage, ModelPolicy, ModelTransport, ModelUsage } from '../integrations/llm/client.js';
import { WorkerError } from '../gateway/errors.js';

/** Conservative admission units, not provider token counts or monetary cost. */
export function rootTransport(transport: ModelTransport, options: {
  budget: number; maxAttempts: number; deadline: number; now: () => number;
}): ModelTransport {
  let remaining = options.budget;
  let attempts = 0;
  const remainingMs = () => {
    const timeLeft = options.deadline - options.now();
    if (timeLeft <= 0) throw new WorkerError('DOWNSTREAM_TIMEOUT', 'Execution deadline reached');
    return timeLeft;
  };
  const reserve = (messages: ChatMessage[], policy: ModelPolicy) => {
    const timeLeft = remainingMs();
    if (attempts >= options.maxAttempts) throw new WorkerError('BUDGET_EXCEEDED', 'Execution model attempt limit reached');
    const estimate = messages.reduce((total, message) => total + new TextEncoder().encode(message.content).byteLength + 64, 64) + policy.maxTokens;
    if (!Number.isSafeInteger(estimate) || estimate > remaining) throw new WorkerError('BUDGET_EXCEEDED', 'Execution context exceeds the remaining admission budget');
    attempts += 1;
    remaining -= estimate;
    // No refund from incomplete/unknown usage. Provider cost remains in the credit ledger.
    let firstDispatch = true;
    return { ...policy, timeoutMs: Math.min(policy.timeoutMs, timeLeft), executionGuard: {
      remainingMs,
      beforeAttempt() {
        remainingMs();
        if (firstDispatch) { firstDispatch = false; return; }
        // Hidden provider retries share the same root allowance as fallback models.
        reserve(messages, policy);
      },
    } };
  };
  const checkUsage = (usage: ModelUsage | null | undefined) => {
    if (usage && [usage.inputTokens, usage.outputTokens].some(value => value !== null && (!Number.isSafeInteger(value) || value < 0))) {
      throw new WorkerError('INVALID_MODEL_OUTPUT', 'Provider usage is malformed');
    }
  };
  return {
    async complete(model, messages, policy) {
      const result = await transport.complete(model, messages, reserve(messages, policy));
      checkUsage(result.usage);
      return result;
    },
    async *stream(model, messages, policy) {
      for await (const chunk of transport.stream(model, messages, reserve(messages, policy))) {
        checkUsage(chunk.usage);
        yield chunk;
      }
    },
  };
}
