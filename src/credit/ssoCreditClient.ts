import { WorkerError } from "@/gateway/errors.js";

/**
 * Structural SSO_SERVICE binding surface for the Career AI credit wallet.
 * Mirrors sso-worker/src/types.ts (CareerCredit* interfaces) without a
 * cross-repo import: amounts cross as decimal strings, denials as data.
 * The binding is the trust boundary — user identity was verified from the
 * Pages execution assertion before any call here.
 */
export interface SsoCreditBinding {
  cancelCareerExecution?(input: {userId: string; executionId: string}): Promise<FinishCareerOperationResult>;
  getCareerCredits(userId: string): Promise<CareerCreditBalance>;
  registerCareerInvocation(input: {
    operationRecordId: string; invocationId: string; model: string;
  }): Promise<RegisterCareerInvocationResult>;
  settleCareerInvocation(input: {
    invocationId: string; logId: string | null; costUsd: string | null;
    inputTokens: number | null; outputTokens: number | null;
    invocationStatus: string; durationMs: number | null; costState?: string;
  }): Promise<SettleCareerInvocationResult>;
  finishCareerOperation(input: {
    operationRecordId: string; state: string;
  }): Promise<FinishCareerOperationResult>;
  waiveCareerInvocation(input: {
    invocationId: string; operator: string; reason: string;
  }): Promise<{ ok: boolean; cost_state?: string; error?: string }>;
}

export interface CareerCreditBalance {
  scope?: string;
  reserved_credits?: string;
  ok: boolean;
  error?: string;
  account_id?: string;
  product_id?: string;
  granted_credits?: string;
  spent_credits?: string;
  remaining_credits?: string;
  revision?: number;
  active_operation_id?: string | null;
  has_pending_cost?: boolean;
}

export interface RegisterCareerInvocationResult {
  ok: boolean;
  error?: string;
  usage_id?: string;
  revision?: number;
  duplicate?: boolean;
  state?: string;
}

export interface SettleCareerInvocationResult {
  ok: boolean;
  error?: string;
  duplicate?: boolean;
  credits_used?: string;
  spent_credits?: string;
  remaining_credits?: string;
  revision?: number;
  cost_state?: string;
  clash_usage_id?: string;
}

export interface FinishCareerOperationResult {
  ok: boolean;
  error?: string;
  duplicate?: boolean;
  state?: string;
  open_invocations?: number;
}

/**
 * Timebox every SSO wallet call. Service-binding RPCs have no built-in
 * deadline; a wedged dev registry or stalled SSO would otherwise hang the
 * request until the runtime kills it ("hung and would never generate a
 * response"). Timeouts surface as DEPENDENCY_UNAVAILABLE (fail closed,
 * retryable upstream) — never as silent success.
 */
export function timeboxedSso(sso: SsoCreditBinding, timeoutMs: number): SsoCreditBinding {
  const race = <T>(label: string, work: Promise<T>): Promise<T> => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(new WorkerError("DEPENDENCY_UNAVAILABLE", `Credit service timed out (${label}).`)),
        timeoutMs,
      );
    });
    return Promise.race([work, timeout]).finally(() => {
      if (timer !== undefined) clearTimeout(timer);
    });
  };
  return {
    cancelCareerExecution: (input) => sso.cancelCareerExecution
      ? race("cancelCareerExecution", sso.cancelCareerExecution(input))
      : Promise.reject(new WorkerError("DEPENDENCY_UNAVAILABLE", "Cancellation service unavailable")),
    getCareerCredits: (userId) => race("getCareerCredits", sso.getCareerCredits(userId)),
    registerCareerInvocation: (input) => race("registerCareerInvocation", sso.registerCareerInvocation(input)),
    settleCareerInvocation: (input) => race("settleCareerInvocation", sso.settleCareerInvocation(input)),
    finishCareerOperation: (input) => race("finishCareerOperation", sso.finishCareerOperation(input)),
    waiveCareerInvocation: (input) => race("waiveCareerInvocation", sso.waiveCareerInvocation(input)),
  };
}
