import type { SsoCreditBinding } from "@/credit/ssoCreditClient.js";
import type { WalletBinding } from '@/credit/wallet-client.js';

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
  /** Optional compatibility HTTP secret; service-binding RPC does not use it. */
  EMBEDDING_API_KEY?: string;
  /** Shared HMAC secret for Pages-issued execution assertions. */
  AI_ASSERT_SECRET?: string;
  EXECUTION_LEDGER?: DurableObjectNamespace;
  BUDGET_LEDGER?: DurableObjectNamespace;
  RATE_LIMITER?: DurableObjectNamespace;
  USAGE_QUEUE?: Queue;
  /**
   * Request-scoped SSO binding for shared-wallet actions and legacy Career
   * reconciliation. Platform-funded actions do not require a customer wallet.
   */
  SSO_SERVICE?: SsoCreditBinding & Partial<WalletBinding>;
}
