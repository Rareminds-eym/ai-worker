import { WorkerError } from "../gateway/errors.js";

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
  beginCareerOperation(input: {
    userId: string; operationId: string; executionId: string;
    sessionId: string; action: string; payloadHash: string;
  }): Promise<BeginCareerOperationResult>;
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

export interface CreditOperationContext {
  accountId: string;
  operationRecordId: string;
  policyId: string;
}

export interface BeginCareerOperationResult {
  ok: boolean;
  error?: string;
  duplicate?: boolean;
  account_id?: string;
  operation_record_id?: string;
  policy_id?: string;
  execution_id?: string;
  revision?: number;
  active_operation_id?: string;
  spent_credits?: string;
  granted_credits?: string;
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

function transportFailure(err: unknown): WorkerError {
  if (err instanceof WorkerError) return err;
  return new WorkerError(
    "DEPENDENCY_UNAVAILABLE",
    `Credit service unreachable: ${err instanceof Error ? err.message : String(err)}`.slice(0, 200),
  );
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
    beginCareerOperation: (input) => race("beginCareerOperation", sso.beginCareerOperation(input)),
    registerCareerInvocation: (input) => race("registerCareerInvocation", sso.registerCareerInvocation(input)),
    settleCareerInvocation: (input) => race("settleCareerInvocation", sso.settleCareerInvocation(input)),
    finishCareerOperation: (input) => race("finishCareerOperation", sso.finishCareerOperation(input)),
    waiveCareerInvocation: (input) => race("waiveCareerInvocation", sso.waiveCareerInvocation(input)),
  };
}

/**
 * Admit one Career turn against the SSO wallet. Returns the durable
 * operation context for invocation tracking. Denials throw typed,
 * non-retryable credit errors; NOTHING may be inferred on denial.
 * Transport failures throw DEPENDENCY_UNAVAILABLE (fail closed).
 */
export async function beginCreditOperation(
  sso: SsoCreditBinding,
  input: {
    userId: string; operationId: string; executionId: string;
    sessionId: string; action: string; payloadHash: string;
  },
): Promise<CreditOperationContext & { duplicate: boolean }> {
  let res: BeginCareerOperationResult;
  try {
    res = await sso.beginCareerOperation(input);
  } catch (err) {
    throw transportFailure(err);
  }
  if (!res.ok) {
    switch (res.error) {
      case "EXHAUSTED":
        throw new WorkerError("AI_CREDITS_EXHAUSTED", "You've reached your free Career AI credit limit.");
      case "IN_PROGRESS":
        throw new WorkerError("AI_REQUEST_IN_PROGRESS", "A Career AI request is already in progress.");
      case "PENDING_COST":
        throw new WorkerError("AI_CREDITS_PENDING", "The previous request is awaiting cost evidence.");
      case "IDENTITY_CONFLICT":
        throw new WorkerError("IDEMPOTENCY_CONFLICT", "Operation was already admitted with a different request.");
      case "NO_POLICY":
        throw new WorkerError("DEPENDENCY_UNAVAILABLE", "Credit service misconfigured.");
      case "NO_PRODUCT":
        throw new WorkerError("INTERNAL_ERROR", "Credit service misconfigured.");
      default:
        throw new WorkerError("INTERNAL_ERROR", `Credit admission denied (${res.error ?? "unknown"}).`);
    }
  }
  if (!res.account_id || !res.operation_record_id || !res.policy_id) {
    throw new WorkerError("INTERNAL_ERROR", "Credit admission returned an incomplete context.");
  }
  return {
    accountId: res.account_id,
    operationRecordId: res.operation_record_id,
    policyId: res.policy_id,
    duplicate: res.duplicate === true,
  };
}
