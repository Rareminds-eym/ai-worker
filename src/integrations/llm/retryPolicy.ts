import { WorkerError } from "../../gateway/errors.js";

export interface RetryPolicy {
  attempts: number;
  baseMs: number;
}

/** Workers AI binding failures have no HTTP status to classify. */
export function normalizeBindingError(err: unknown): unknown {
  if (err instanceof WorkerError) return err;
  if (err instanceof Error && (err.name === "InferenceUpstreamError" || err.message.startsWith("InferenceUpstreamError:"))) {
    return new WorkerError("DEPENDENCY_UNAVAILABLE", "Cloudflare AI is temporarily unavailable. Please try again once usage has settled.");
  }
  return err;
}

/** Retry transient failures only: 429, 5xx, timeouts/aborts. Never 4xx logic errors. */
export function isRetryable(err: unknown): boolean {
  if (err instanceof WorkerError) {
    return err.code === "DOWNSTREAM_TIMEOUT" || err.code === "DEPENDENCY_UNAVAILABLE";
  }
  if (err instanceof Error) {
    return err.name === "AbortError" || err.name === "TimeoutError";
  }
  return false;
}

export function toProviderError(status: number, body: string): WorkerError {
  if (status === 429 || (status >= 500 && status <= 599)) {
    return new WorkerError("DEPENDENCY_UNAVAILABLE", `Provider unavailable (status ${status})`);
  }
  if (status === 408 || status === 504) {
    throw new WorkerError("DOWNSTREAM_TIMEOUT", `Provider timed out (status ${status})`);
  }
  // Other 4xx are client/logic errors: never retried, never billed twice.
  return new WorkerError("INVALID_INPUT", `Provider rejected request (status ${status}): ${body.slice(0, 200)}`);
}

export async function withRetry<T>(fn: () => Promise<T>, policy: RetryPolicy): Promise<T> {
  let last: unknown = null;
  for (let attempt = 1; attempt <= policy.attempts; attempt++) {
    try {
      return await fn();
    } catch (err) {
      last = err;
      if (!isRetryable(err) || attempt === policy.attempts) throw err;
      const delay = policy.baseMs * 2 ** (attempt - 1);
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
  throw last;
}
