import type { AiErrorCode } from "@rareminds-eym/ai-protocol";

/** Stable machine-readable failure codes. Never HTTP-200-for-errors. */
export const ERROR_STATUS: Record<AiErrorCode, number> = {
  INVALID_INPUT: 400,
  UNAUTHORIZED: 401,
  FEATURE_ACCESS_DENIED: 403,
  RATE_LIMIT_EXCEEDED: 429,
  BUDGET_EXCEEDED: 429,
  IDEMPOTENCY_CONFLICT: 409,
  DEPENDENCY_UNAVAILABLE: 502,
  DOWNSTREAM_TIMEOUT: 504,
  INVALID_MODEL_OUTPUT: 502,
  PARTIAL_MODEL_OUTPUT: 502,
  AI_CREDITS_EXHAUSTED: 429,
  AI_REQUEST_IN_PROGRESS: 429,
  AI_CREDITS_PENDING: 429,
  INTERNAL_ERROR: 500,
};

export function toHttpStatus(code: AiErrorCode): number {
  return ERROR_STATUS[code] ?? 500;
}

export class WorkerError extends Error {
  readonly code: AiErrorCode;
  readonly details?: unknown;

  constructor(code: AiErrorCode, message: string, details?: unknown) {
    super(message);
    this.name = "WorkerError";
    this.code = code;
    this.details = details;
  }

  /** RPC-safe serialization. Never leaks stacks, tokens or provider text. */
  toPrefix(): string {
    return `${this.code}: ${this.message}`;
  }

  static fromPrefix(prefix: string): WorkerError {
    const idx = prefix.indexOf(":");
    if (idx < 0) return new WorkerError("INTERNAL_ERROR", "Unknown worker failure");
    const code = prefix.slice(0, idx).trim() as AiErrorCode;
    const message = prefix.slice(idx + 1).trim() || "Worker failure";
    if (!(code in ERROR_STATUS)) return new WorkerError("INTERNAL_ERROR", message);
    return new WorkerError(code, message);
  }
}

/** Only locally authored diagnostics may cross the streaming boundary. */
export function publicExecutionFailure(error: unknown): { code: AiErrorCode; message: string } {
  if (error instanceof WorkerError) {
    if (error.code === 'DOWNSTREAM_TIMEOUT') {
      return { code: 'DOWNSTREAM_TIMEOUT', message: 'The AI response timed out; usage verification is pending' };
    }
    if (['AI_CREDITS_EXHAUSTED','AI_CREDITS_PENDING','AI_REQUEST_IN_PROGRESS'].includes(error.code)) {
      return { code:error.code, message:error.code==='AI_CREDITS_EXHAUSTED' ? 'AI credits are exhausted or reserved by pending requests'
        : 'AI credit settlement is pending; check your balance before retrying' };
    }
    const safe = /^(OpenRouter rejected the request \([1-5]\d{2}\)|OpenRouter API key is not configured|OpenRouter request failed; reconcile execution before retrying|OpenRouter reported a generation failure|Provider returned no stream|Empty provider response|Stream ended without completion|Provider did not complete the response|MODEL_OUTPUT_LIMIT)$/;
    if (safe.test(error.message)) return { code: error.code, message: error.message };
  }
  return { code: 'DEPENDENCY_UNAVAILABLE', message: 'AI execution failed; check execution status before retrying' };
}
