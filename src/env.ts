import type { SsoCreditBinding } from "./credit/ssoCreditClient.js";

export interface Env {  ENVIRONMENT?: string;
  /** Requires matching Pages flag, catalog migration and indexed 1536-D documents. */
  ALLOWED_ORIGINS?: string;
  /** Workers AI binding for text generation (GLM/Nemotron). Required. */
  AI: Ai;
  /** AI Gateway ID for Workers AI observability. Must belong to the worker's account. */
  AI_GATEWAY_ID?: string;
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
  /**
   * Service binding to the SSO worker (sso-api) for the Career AI credit
   * wallet. Required for chat; other features never touch it.
   */
  SSO_SERVICE?: SsoCreditBinding;
  /**
   * Origin of the SkillPassport product API used for authorized evidence
   * reads. Configuration only — a request never chooses its destination.
   */
  SKILLPASSPORT_URL?: string;
  /**
   * Shared HMAC secret for the product evidence API. Server-only.
   */
  EVIDENCE_SHARED_SECRET?: string;
  /**
   * Orchestrator-only Career path rollout flag: `off` (default), `on`, or
   * `rollout`. Off keeps every operation on the existing path.
   */
  ORCHESTRATOR_PILOT?: string;
  /** Percentage of operations on the new path when `ORCHESTRATOR_PILOT=rollout`. */
  ORCHESTRATOR_PILOT_PERCENT?: string;
}
