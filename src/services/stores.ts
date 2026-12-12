/**
 * Store interfaces over the DO ledgers. Gateway/coordinator depend on these
 * interfaces — never on `env` or stubs directly — so admission, idempotency
 * and settlement stay unit-testable with fakes. The DO-backed implementations
 * below are thin RPC wrappers; their SQL is exercised in `wrangler dev`
 * and (later) pool-workers runtime tests.
 */

export interface ExecutionRecord {
  tenantId?: string;
  id: string;
  state: string;
  result: string | null;
  updatedAt: number | null;
  userId: string;
  product: string;
  action: string;
}

export interface ExecutionOwner {
  tenantId?: string;
  userId: string;
  product: string;
  action: string;
}

export interface IdempotencyIdentity {
  actor: string;
  action: string;
  payloadHash: string;
}

export interface CreditInvocationInput {
  invocationId: string;
  executionId: string;
  operationRecordId: string;
  model: string;
  now: number;
}

export interface CreditInvocationOutcome {
  logCandidate: string | null;
  inputTokens: number | null;
  outputTokens: number | null;
  latencyMs: number | null;
  ok: boolean;
  errorKind: string | null;
  now: number;
}

export interface CreditInvocationRecord {
  invocation_id: string;
  execution_id: string;
  operation_record_id: string;
  model: string;
  state: string;
  log_candidate: string | null;
  input_tokens: number | null;
  output_tokens: number | null;
  latency_ms: number | null;
  ok: number | null;
  error_kind: string | null;
}

export interface IExecutionStore {
  claimGraphLease?(executionId: string, runnerId: string, now: number, until: number): Promise<boolean>;
  releaseGraphLease?(executionId: string, runnerId: string): Promise<void>;
  getExecution(id: string): Promise<ExecutionRecord | null>;
  createExecution(id: string, now: number, owner?: ExecutionOwner): Promise<void>;
  setTerminal(id: string, state: string, result: string | null, now: number): Promise<void>;
  transitionTerminal(id: string, state: string, result: string | null, now: number): Promise<boolean>;
  getIdempotentOp(operationId: string): Promise<{ executionId: string; outcome: string } & IdempotencyIdentity | null>;
  putIdempotentOp(operationId: string, executionId: string, outcome: string, identity?: IdempotencyIdentity): Promise<boolean>;
  outboxAppend(executionId: string, event: string): Promise<number>;
  markDelivered(outboxId: number): Promise<void>;
  getOutbox(outboxId: number): Promise<{ execution_id: string; event: string; delivered: number } | null>;
  recordUsage(executionId: string, event: string, now: number): Promise<boolean>;
  putPlan(
    operationId: string,
    executionId: string,
    manifestVersion: string,
    feature: string,
    inputRevision: string,
    now: number,
  ): Promise<boolean>;
  getPlan(operationId: string): Promise<{
    execution_id: string;
    manifest_version: string;
    feature: string;
    input_revision: string;
  } | null>;
  listUndelivered(limit: number): Promise<Array<{ id: number; execution_id: string }>>;
  listRunningBefore(cutoffMs: number, limit: number): Promise<Array<{ id: string; created_at: number }>>;
  prepareCreditInvocation(inv: CreditInvocationInput): Promise<boolean>;
  markCreditDispatch(invocationId: string, now: number): Promise<boolean>;
  recordCreditOutcome(invocationId: string, outcome: CreditInvocationOutcome): Promise<boolean>;
  getCreditInvocation(invocationId: string): Promise<CreditInvocationRecord | null>;
  listStaleCreditInvocations(beforeMs: number, limit: number): Promise<Array<{ invocation_id: string; execution_id: string; operation_record_id: string; model: string }>>;
  markCreditStaleReported(invocationId: string, now: number): Promise<void>;
}

export interface IBudgetStore {
  reserve(executionId: string, cap: number, amount: number): Promise<boolean>;
  settle(executionId: string, actual: number): Promise<{ spent: number; remaining: number; overBudget: boolean } | null>;
}

export interface IRateStore {
  checkAndHit(bucket: string, limit: number, windowMs: number, now: number): Promise<boolean>;
}

/** Wire shape of the ExecutionLedger DO over RPC (all methods cross as promises). */
interface ExecutionLedgerRpc {
  claimGraphLease(executionId: string, runnerId: string, now: number, until: number): Promise<boolean>;
  releaseGraphLease(executionId: string, runnerId: string): Promise<void>;
  getExecution(
    id: string,
  ): Promise<{
    tenantId?: string;
    id: string;
    state: string;
    result: string | null;
    updatedAt: number | null;
    userId: string;
    product: string;
    action: string;
  } | null>;
  createExecution(id: string, now: number, owner?: ExecutionOwner): Promise<void>;
  setTerminal(id: string, state: string, result: string | null, now: number): Promise<void>;
  transitionTerminal(id: string, state: string, result: string | null, now: number): Promise<boolean>;
  getIdempotentOp(operationId: string): Promise<{
    execution_id: string;
    outcome: string;
    actor: string;
    action: string;
    payload_hash: string;
  } | null>;
  putIdempotentOp(
    operationId: string,
    executionId: string,
    outcome: string,
    identity?: IdempotencyIdentity,
  ): Promise<boolean>;
  outboxAppend(executionId: string, event: string): Promise<number>;
  markDelivered(outboxId: number): Promise<void>;
  getOutbox(outboxId: number): Promise<{ execution_id: string; event: string; delivered: number } | null>;
  recordUsage(executionId: string, event: string, now: number): Promise<boolean>;
  putPlan(
    operationId: string,
    executionId: string,
    manifestVersion: string,
    feature: string,
    inputRevision: string,
    now: number,
  ): Promise<boolean>;
  getPlan(operationId: string): Promise<{
    execution_id: string;
    manifest_version: string;
    feature: string;
    input_revision: string;
  } | null>;
  listUndelivered(limit: number): Promise<Array<{ id: number; execution_id: string }>>;
  listRunningBefore(cutoffMs: number, limit: number): Promise<Array<{ id: string; created_at: number }>>;
  prepareCreditInvocation(inv: CreditInvocationInput): Promise<boolean>;
  markCreditDispatch(invocationId: string, now: number): Promise<boolean>;
  recordCreditOutcome(invocationId: string, outcome: CreditInvocationOutcome): Promise<boolean>;
  getCreditInvocation(invocationId: string): Promise<CreditInvocationRecord | null>;
  listStaleCreditInvocations(beforeMs: number, limit: number): Promise<Array<{ invocation_id: string; execution_id: string; operation_record_id: string; model: string }>>;
  markCreditStaleReported(invocationId: string, now: number): Promise<void>;
}

interface RateLimiterRpc {
  checkAndHit(bucket: string, limit: number, windowMs: number, now: number): Promise<boolean>;
}

interface BudgetLedgerRpc {
  reserve(executionId: string, cap: number, amount: number): Promise<boolean>;
  settle(executionId: string, actual: number): Promise<{ spent: number; remaining: number; overBudget: boolean } | null>;
}

export function doExecutionStore(stub: DurableObjectStub): IExecutionStore {
  const rpc = stub as unknown as ExecutionLedgerRpc;
  return {
    claimGraphLease: (id, runner, now, until) => rpc.claimGraphLease(id, runner, now, until),
    releaseGraphLease: (id, runner) => rpc.releaseGraphLease(id, runner),
    getExecution: (id) => rpc.getExecution(id),
    createExecution: (id, now, owner) => rpc.createExecution(id, now, owner),
    setTerminal: (id, state, result, now) => rpc.setTerminal(id, state, result, now),
    transitionTerminal: (id, state, result, now) => rpc.transitionTerminal(id, state, result, now),
    getIdempotentOp: async (operationId) => {
      const row = await rpc.getIdempotentOp(operationId);
      return row
        ? {
            executionId: row.execution_id,
            outcome: row.outcome,
            actor: row.actor,
            action: row.action,
            payloadHash: row.payload_hash,
          }
        : null;
    },
    putIdempotentOp: (operationId, executionId, outcome, identity) =>
      rpc.putIdempotentOp(operationId, executionId, outcome, identity),
    outboxAppend: (executionId, event) => rpc.outboxAppend(executionId, event),
    markDelivered: (outboxId) => rpc.markDelivered(outboxId),
    getOutbox: (outboxId) => rpc.getOutbox(outboxId),
    listUndelivered: (limit) => rpc.listUndelivered(limit),
    listRunningBefore: (cutoffMs, limit) => rpc.listRunningBefore(cutoffMs, limit),
    recordUsage: (executionId, event, now) => rpc.recordUsage(executionId, event, now),
    prepareCreditInvocation: (inv) => rpc.prepareCreditInvocation(inv),
    markCreditDispatch: (invocationId, now) => rpc.markCreditDispatch(invocationId, now),
    recordCreditOutcome: (invocationId, outcome) => rpc.recordCreditOutcome(invocationId, outcome),
    getCreditInvocation: (invocationId) => rpc.getCreditInvocation(invocationId),
    listStaleCreditInvocations: (beforeMs, limit) => rpc.listStaleCreditInvocations(beforeMs, limit),
    markCreditStaleReported: (invocationId, now) => rpc.markCreditStaleReported(invocationId, now),
    putPlan: (operationId, executionId, manifestVersion, feature, inputRevision, now) =>
      rpc.putPlan(operationId, executionId, manifestVersion, feature, inputRevision, now),
    getPlan: (operationId) => rpc.getPlan(operationId),
  };
}

export function doBudgetStore(stub: DurableObjectStub): IBudgetStore {
  const rpc = stub as unknown as BudgetLedgerRpc;
  return {
    reserve: (executionId, cap, amount) => rpc.reserve(executionId, cap, amount),
    settle: (executionId, actual) => rpc.settle(executionId, actual),
  };
}

export function doRateStore(stub: DurableObjectStub): IRateStore {
  const rpc = stub as unknown as RateLimiterRpc;
  return {
    checkAndHit: (bucket, limit, windowMs, now) => rpc.checkAndHit(bucket, limit, windowMs, now),
  };
}
