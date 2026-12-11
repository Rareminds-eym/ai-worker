import type { AttemptTraceContext } from '@/observability/attemptTrace.js';
import type { ModelTransport } from "@/integrations/llm/client.js";
import type { CreditFallbackGate } from "@/integrations/llm/runner.js";
import type { CreditAttemptRecorder } from '@/credit/invocationRecorder.js';

/** Canonical wallet implementations are adapters, not platform branches in execution. */
export interface CoreBillingAdmission {
  traceContext?: AttemptTraceContext;
  settlement: "sso-credit" | "platform-funded" | 'shared-wallet';
  walletOperationRecordId?: string;
  recorder?: CreditAttemptRecorder;
  operationRecordId: string;
  transport: ModelTransport;
  fallbackGate?: CreditFallbackGate;
}
export interface CoreBilling {
  /** Rebuild transport for a durably admitted graph; must not admit a wallet again. */
  resume?(receipt: { settlement: CoreBillingAdmission['settlement']; operationRecordId: string; traceContext?: AttemptTraceContext }): Promise<CoreBillingAdmission>;
  admit(input: {
    platform: string; profile: string; userId: string; tenantId?: string;
    operationId: string; executionId: string; sessionId: string; action: string; payloadHash: string;
    wallet?: { productId: string; featureKey: string };
  }): Promise<CoreBillingAdmission>;
  finish(operationRecordId: string, state: "completed" | "cancelled" | "failed_no_dispatch"): Promise<{ ok: boolean; error?: string }>;
}
