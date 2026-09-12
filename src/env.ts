export interface Env {
  ENVIRONMENT?: string;
  ALLOWED_ORIGINS?: string;
  AI_API_KEY?: string;
  OPENROUTER_API_KEY?: string;
  /** Shared HMAC secret for Pages-issued execution assertions. */
  AI_ASSERT_SECRET?: string;
  /** Base URL of the SkillPassport app for internal service calls. */
  SKILLPASSPORT_INTERNAL_URL?: string;
  /** Shared HMAC secret for worker-to-Pages internal calls. */
  AI_INTERNAL_SECRET?: string;
  EXECUTION_LEDGER?: DurableObjectNamespace;
  BUDGET_LEDGER?: DurableObjectNamespace;
  RATE_LIMITER?: DurableObjectNamespace;
  USAGE_QUEUE?: Queue;
  /** Service binding to the existing embedding worker (embedding-api). */
  EMBEDDING_SERVICE?: {
    embedText(text: string, taskType?: string): Promise<unknown>;
  };
  /** Durable assessment-analysis Workflow (declared in wrangler.toml). */
  ANALYSIS_WORKFLOW?: {
    create(options: { id: string; params?: unknown }): Promise<{ id: string }>;
    get(id: string): Promise<unknown>;
  };
  /** Durable artifact-evaluation Workflow (declared in wrangler.toml). */
  ARTIFACT_WORKFLOW?: {
    create(options: { id: string; params?: unknown }): Promise<{ id: string }>;
    get(id: string): Promise<unknown>;
  };
}
