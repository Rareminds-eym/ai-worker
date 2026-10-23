import { WorkerError } from "../gateway/errors.js";
import type { IExecutionStore } from "../services/stores.js";
import { resolveGatewayCost, statusForOutcome } from "../credit/costResolver.js";
import type { WorkersAiBinding } from "../integrations/llm/cloudflareAdapter.js";
import type { SsoCreditBinding } from "../credit/ssoCreditClient.js";

export interface UsageMessage {
  outboxId: number;
  executionId: string;
}

export interface ConsumerDeps {
  execStore: IExecutionStore;
  nowMs: () => number;
  /**
   * Credit settlement wiring. Absent in unit tests and non-credit
   * deployments; credit outbox events then fail loudly (never silently
   * dropped) so misconfiguration pages instead of leaking spend.
   */
  credit?: {
    ai: WorkersAiBinding;
    gatewayId?: string;
    sso: SsoCreditBinding;
    resolveTimeoutMs?: number;
  };
}

interface CreditInvocationEvent {
  kind: "credit-invocation";
  executionId: string;
  accountId: string;
  operationId: string;
  sessionId: string;
  operationRecordId: string;
  invocationId: string;
  model: string;
  ok: boolean;
  dispatched: boolean;
  inputTokens: number | null;
  outputTokens: number | null;
  latencyMs: number | null;
  logCandidate: string | null;
  errorKind: string | null;
  recordedAt: number;
}

interface CreditUnknownEvent {
  kind: "credit-invocation-unknown";
  executionId: string;
  operationRecordId: string;
  invocationId: string;
  model: string;
}

function parseMessage(raw: unknown): UsageMessage {
  const msg = raw as Partial<UsageMessage>;
  if (!msg || typeof msg.outboxId !== "number" || typeof msg.executionId !== "string" || !msg.executionId) {
    throw new WorkerError("INVALID_INPUT", "Malformed usage message");
  }
  return { outboxId: msg.outboxId, executionId: msg.executionId };
}

function parseCreditEvent(event: string): CreditInvocationEvent | CreditUnknownEvent | null {
  let json: Record<string, unknown>;
  try {
    json = JSON.parse(event) as Record<string, unknown>;
  } catch {
    return null;
  }
  if (json["kind"] === "credit-invocation-unknown" && typeof json["invocationId"] === "string") {
    return json as unknown as CreditUnknownEvent;
  }
  if (json["kind"] !== "credit-invocation" || typeof json["invocationId"] !== "string") return null;
  return json as unknown as CreditInvocationEvent;
}

function alert(detail: string): void {
  console.error(JSON.stringify({ level: "error", kind: "credit-settle", detail }));
}

/**
 * Queue consumer: legacy aggregate usage persists exactly once per execution
 * (unchanged); credit invocation events resolve Gateway cost and settle
 * remotely exactly once, then attempt the SSO finish when the worker
 * execution is terminal. Transient failures retry without acknowledgement;
 * the reconciler also recovers undelivered rows after queue retries expire. Permanent
 * evidence conflicts alert and mark delivered; the SSO pending state plus
 * the 24h waiver runbook own them from there.
 */
export async function handleUsageBatch(
  deps: ConsumerDeps,
  messages: Array<{ body: unknown; ack: () => void; retry?: () => void }>,
): Promise<void> {
  for (const message of messages) {
    const parsed = parseMessage(message.body);
    const row = await deps.execStore.getOutbox(parsed.outboxId);
    if (!row || row.execution_id !== parsed.executionId) {
      throw new WorkerError("INVALID_INPUT", "Usage message references unknown outbox row");
    }
    if (row.delivered) { message.ack(); continue; }
    const rootEvent = JSON.parse(row.event) as {kind?:string;executionId?:string;operationRecordId?:string};
    if (rootEvent.kind === 'credit-finish') {
      if (rootEvent.executionId !== parsed.executionId || !rootEvent.operationRecordId) throw new WorkerError('INVALID_INPUT','Invalid credit finish event');
      const root = await deps.execStore.getExecution(parsed.executionId);
      if (!deps.credit) throw new WorkerError('DEPENDENCY_UNAVAILABLE','Credit settlement not wired');
      if (root && root.state !== 'running') {
        const finished = await deps.credit.sso.finishCareerOperation({operationRecordId:rootEvent.operationRecordId,state:root.state==='completed'?'completed':'cancelled'});
        if (finished.ok) { await deps.execStore.markDelivered(parsed.outboxId); message.ack(); continue; }
      }
      if (message.retry) { message.retry(); continue; }
      throw new WorkerError('DEPENDENCY_UNAVAILABLE','Credit finish pending');
    }
    const creditEvent = parseCreditEvent(row.event);
    if (!creditEvent) {
      await deps.execStore.recordUsage(parsed.executionId, row.event, deps.nowMs());
      await deps.execStore.markDelivered(parsed.outboxId);
      message.ack();
      continue;
    }
    await settleCreditEvent(deps, parsed, creditEvent);
    const updated = await deps.execStore.getOutbox(parsed.outboxId);
    if (updated?.delivered) {
      message.ack();
    } else if (message.retry) {
      message.retry();
    } else {
      throw new WorkerError("DEPENDENCY_UNAVAILABLE", "Credit settlement pending; retry usage message");
    }
  }
}

async function settleCreditEvent(
  deps: ConsumerDeps,
  parsed: UsageMessage,
  evt: CreditInvocationEvent | CreditUnknownEvent,
): Promise<void> {
  const wiring = deps.credit;
  if (!wiring) {
    throw new WorkerError("DEPENDENCY_UNAVAILABLE", "Credit settlement not wired");
  }
  const execution = await deps.execStore.getExecution(evt.executionId);
  if (execution?.state === "failed" || execution?.state === "cancelled") {
    const released = await wiring.sso.finishCareerOperation({operationRecordId: evt.operationRecordId, state: "cancelled"});
    if (!released.ok) return;
  }
  if (evt.kind === "credit-invocation-unknown") {
    // Crash between dispatch and outcome: no evidence to settle. The SSO
    // usage stays pending (finish blocked) for the reconciler/waiver path;
    // this transport is done after one loud alert.
    alert(`outcome-unknown invocation=${evt.invocationId} execution=${evt.executionId} (reconciler/waiver owns)`);
    await deps.execStore.markDelivered(parsed.outboxId);
    return;
  }

  let resolution;
  try {
    resolution = await resolveGatewayCost(
      wiring.ai,
      wiring.gatewayId,
      { invocationId: evt.invocationId, model: evt.model },
      evt.logCandidate,
      { timeoutMs: wiring.resolveTimeoutMs ?? 30_000 },
    );
  } catch {
    // Transient (timeout/5xx): leave undelivered for queue retry/reconciliation.
    return;
  }
  if (resolution.state === "not-found") {
    // Log may simply not exist yet. Retry without generating another answer.
    try {
      await wiring.sso.settleCareerInvocation({invocationId: evt.invocationId, logId: null, costUsd: null,
        inputTokens: evt.inputTokens, outputTokens: evt.outputTokens,
        invocationStatus: statusForOutcome(evt.ok, evt.errorKind), durationMs: evt.latencyMs, costState: "unresolved"});
    } catch { /* The durable outbox retains the retry. */ }
    return;
  }
  if (resolution.state === "rejected") {
    alert(`cost-rejected invocation=${evt.invocationId} detail=${resolution.detail} (waiver runbook owns)`);
    return;
  }

  let settled;
  try {
    settled = await wiring.sso.settleCareerInvocation({
      invocationId: evt.invocationId,
      logId: resolution.logId,
      costUsd: resolution.cost,
      inputTokens: evt.inputTokens,
      outputTokens: evt.outputTokens,
      invocationStatus: statusForOutcome(evt.ok, evt.errorKind),
      durationMs: evt.latencyMs,
      costState: "resolved",
    });
  } catch {
    // Transient SSO failure: redelivery retries; duplicate-safe on success.
    return;
  }
  if (!settled.ok) {
    if (settled.error === "COST_PRECISION") {
      alert(`settle-denied invocation=${evt.invocationId} error=COST_PRECISION (retry after normalization fix)`);
      return;
    }
    if (settled.error === "EVIDENCE_CONFLICT") {
      alert(`evidence-conflict invocation=${evt.invocationId} clash=${settled.clash_usage_id ?? "unknown"} (operator review)`);
      return;
    }
    // Config-tier denial (POLICY_MISMATCH, NO_USAGE, ...): alert loudly and
    // stop redelivery; the SSO pending state preserves the evidence trail.
    alert(`settle-denied invocation=${evt.invocationId} error=${settled.error ?? "unknown"}`);
    return;
  }

  // Settlement recorded (or replay-confirmed). Finish when the worker
  // execution is terminal; PENDING_COST means siblings are still open and a
  // later debit retries finish.
  const root = execution;
  if (!root || root.state === "running") return;
  try {
    const finished = await wiring.sso.finishCareerOperation({ operationRecordId: evt.operationRecordId, state: root.state === "completed" ? "completed" : "cancelled" });
    if (!finished.ok) return;
  } catch {
    // Transient: redelivery re-settles (duplicate-safe) and retries finish.
    return;
  }
  await deps.execStore.markDelivered(parsed.outboxId);
}
