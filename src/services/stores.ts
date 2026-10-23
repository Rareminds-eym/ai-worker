/**
 * Store interfaces over the DO ledgers. Gateway/coordinator depend on these
 * interfaces â€” never on `env` or stubs directly â€” so admission, idempotency
 * and settlement stay unit-testable with fakes. The DO-backed implementations
 * below are thin RPC wrappers; their SQL is exercised in `wrangler dev`
 * and (later) pool-workers runtime tests.
 */

export interface ExecutionRecord {
  id: string;
  state: string;
  result: string | null;
  updatedAt: number | null;
  userId: string;
  product: string;
  action: string;
}

export interface ExecutionOwner {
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

/** Claim payload for a pinned context snapshot. */
export interface ContextSnapshotClaim {
  snapshotId: string;
  rootId: string;
  turnId: string;
  taskId: string;
  inputHash: string;
  productId: string;
  actorId: string;
  /** Verified tenant, or '' when the product is not tenant-scoped. */
  tenantId: string;
  /** JSON-encoded resource references the snapshot depends on. */
  resources: string;
  now: number;
  expiresAt: number;
}

/** Stored snapshot row. */
export interface ContextSnapshotRecord {
  snapshot_id: string;
  root_id: string;
  turn_id: string;
  task_id: string;
  input_hash: string;
  product_id: string;
  actor_id: string;
  tenant_id: string;
  resources: string;
  bundle: string | null;
  knowledge_version: string | null;
  state: string;
  created_at: number;
  updated_at: number;
  expires_at: number;
}

export interface IExecutionStore {
  expireVideoReplayResults?(now: number, limit: number): Promise<void>;
  getExecution(id: string): Promise<ExecutionRecord | null>;
  createExecution(id: string, now: number, owner?: ExecutionOwner): Promise<void>;
  setTerminal(id: string, state: string, result: string | null, now: number): Promise<void>;
  transitionTerminal(id: string, state: string, result: string | null, now: number): Promise<boolean>;
  getIdempotentOp(operationId: string): Promise<{ executionId: string; outcome: string } & IdempotencyIdentity | null>;
  putIdempotentOp(operationId: string, executionId: string, outcome: string, identity?: IdempotencyIdentity): Promise<boolean>;
  outboxAppend(executionId: string, event: string): Promise<number>;
  outboxAppendOnce(executionId: string, eventKey: string, event: string): Promise<number>;
  recordCreditOutcomeAndEvent(invocationId: string, outcome: CreditInvocationOutcome, event: string): Promise<number>;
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
  expireAcceptedPlans(now: number, limit: number): Promise<number>;
  listUndelivered(limit: number): Promise<Array<{ id: number; execution_id: string }>>;
  listRunningBefore(cutoffMs: number, limit: number): Promise<Array<{ id: string; created_at: number }>>;
  prepareCreditInvocation(inv: CreditInvocationInput): Promise<boolean>;
  markCreditDispatch(invocationId: string, now: number): Promise<boolean>;
  recordCreditOutcome(invocationId: string, outcome: CreditInvocationOutcome): Promise<boolean>;
  getCreditInvocation(invocationId: string): Promise<CreditInvocationRecord | null>;
  listStaleCreditInvocations(beforeMs: number, limit: number): Promise<Array<{ invocation_id: string; execution_id: string; operation_record_id: string; model: string }>>;
  markCreditStaleReported(invocationId: string, now: number): Promise<void>;
  claimContextSnapshot(snapshot: ContextSnapshotClaim): Promise<boolean>;
  getContextSnapshot(rootId: string, turnId: string, taskId: string): Promise<ContextSnapshotRecord | null>;
  completeContextSnapshot(
    rootId: string,
    turnId: string,
    taskId: string,
    bundle: string,
    knowledgeVersion: string | null,
    now: number,
    expiresAt: number,
  ): Promise<boolean>;
  deleteContextSnapshot(rootId: string, turnId: string, taskId: string): Promise<boolean>;
  listExpiredContextSnapshots(
    now: number,
    limit: number,
  ): Promise<Array<{ snapshot_id: string; root_id: string; turn_id: string; task_id: string }>>;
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
  outboxAppendOnce(executionId: string, eventKey: string, event: string): Promise<number>;
  recordCreditOutcomeAndEvent(invocationId: string, outcome: CreditInvocationOutcome, event: string): Promise<number>;
  expireVideoReplayResults(now: number, limit: number): Promise<void>;
  getExecution(
    id: string,
  ): Promise<{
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
  expireAcceptedPlans(now: number, limit: number): Promise<number>;
  listUndelivered(limit: number): Promise<Array<{ id: number; execution_id: string }>>;
  listRunningBefore(cutoffMs: number, limit: number): Promise<Array<{ id: string; created_at: number }>>;
  prepareCreditInvocation(inv: CreditInvocationInput): Promise<boolean>;
  markCreditDispatch(invocationId: string, now: number): Promise<boolean>;
  recordCreditOutcome(invocationId: string, outcome: CreditInvocationOutcome): Promise<boolean>;
  getCreditInvocation(invocationId: string): Promise<CreditInvocationRecord | null>;
  listStaleCreditInvocations(beforeMs: number, limit: number): Promise<Array<{ invocation_id: string; execution_id: string; operation_record_id: string; model: string }>>;
  markCreditStaleReported(invocationId: string, now: number): Promise<void>;
  claimContextSnapshot(snapshot: ContextSnapshotClaim): Promise<boolean>;
  getContextSnapshot(rootId: string, turnId: string, taskId: string): Promise<ContextSnapshotRecord | null>;
  completeContextSnapshot(
    rootId: string,
    turnId: string,
    taskId: string,
    bundle: string,
    knowledgeVersion: string | null,
    now: number,
    expiresAt: number,
  ): Promise<boolean>;
  deleteContextSnapshot(rootId: string, turnId: string, taskId: string): Promise<boolean>;
  listExpiredContextSnapshots(
    now: number,
    limit: number,
  ): Promise<Array<{ snapshot_id: string; root_id: string; turn_id: string; task_id: string }>>;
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
    outboxAppendOnce: (executionId, key, event) => rpc.outboxAppendOnce(executionId,key,event),
    recordCreditOutcomeAndEvent: (invocationId, outcome, event) => rpc.recordCreditOutcomeAndEvent(invocationId,outcome,event),
    expireVideoReplayResults: (now, limit) => rpc.expireVideoReplayResults(now, limit),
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
    expireAcceptedPlans: (now, limit) => rpc.expireAcceptedPlans(now, limit),
    claimContextSnapshot: (snapshot) => rpc.claimContextSnapshot(snapshot),
    getContextSnapshot: (rootId, turnId, taskId) =>
      rpc.getContextSnapshot(rootId, turnId, taskId),
    completeContextSnapshot: (rootId, turnId, taskId, bundle, knowledgeVersion, now, expiresAt) =>
      rpc.completeContextSnapshot(rootId, turnId, taskId, bundle, knowledgeVersion, now, expiresAt),
    deleteContextSnapshot: (rootId, turnId, taskId) =>
      rpc.deleteContextSnapshot(rootId, turnId, taskId),
    listExpiredContextSnapshots: (now, limit) => rpc.listExpiredContextSnapshots(now, limit),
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
