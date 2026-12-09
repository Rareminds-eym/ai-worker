import type { SsoCreditBinding } from "@/credit/ssoCreditClient.js";

export interface Env {  ENVIRONMENT?: string;
  AI_CORE_LTE_ASSERT_SECRET?: string;
  ALLOWED_ORIGINS?: string;
  /** Workers AI binding for the shared model configuration. Required. */
  AI: Ai;
  /** AI Gateway ID for Workers AI observability. Must belong to the worker's account. */
  AI_GATEWAY_ID?: string;
  CF_ACCOUNT_ID?: string;
  CF_AIG_TOKEN?: string;
  OPENROUTER_API_KEY?: string;
  /** Shared HMAC secret for Pages-issued execution assertions. */
  AI_ASSERT_SECRET?: string;
  EXECUTION_LEDGER?: DurableObjectNamespace;
  BUDGET_LEDGER?: DurableObjectNamespace;
  RATE_LIMITER?: DurableObjectNamespace;
  USAGE_QUEUE?: Queue;
  /**
   * Service binding to the SSO worker (sso-api) for the Career AI credit
   * wallet. Required for chat; other features never touch it.
   */
  SSO_SERVICE?: SsoCreditBinding;
}
