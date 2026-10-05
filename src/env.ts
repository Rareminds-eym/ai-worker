export interface Env {
  ENVIRONMENT?: string;
  ALLOWED_ORIGINS?: string;
  OPENROUTER_API_KEY?: string;
  /** Shared HMAC secret for Pages-issued execution assertions. */
  AI_ASSERT_SECRET?: string;
  EXECUTION_LEDGER?: DurableObjectNamespace;
  BUDGET_LEDGER?: DurableObjectNamespace;
  RATE_LIMITER?: DurableObjectNamespace;
  USAGE_QUEUE?: Queue;
  /** Service binding to the existing embedding worker (embedding-api). */
  EMBEDDING_SERVICE?: {
    embedText(text: string, taskType?: string): Promise<unknown>;
  };
}
