import { WorkerError } from "@/gateway/errors.js";
import type { IExecutionStore } from "@/services/stores.js";
import { resolveInvocationCost, statusForOutcome } from "@/credit/costResolver.js";
import type { WorkersAiBinding } from "@/integrations/llm/cloudflareAdapter.js";
import type { SsoCreditBinding } from "@/credit/ssoCreditClient.js";
import type { WalletBinding } from '@/credit/wallet-client.js';

export interface UsageMessage {
  outboxId: number;
  executionId: string;
}

export interface ConsumerDeps {
  wallet?: WalletBinding;
  gateway?: { ai: WorkersAiBinding; gatewayId?: string; openRouterApiKey?: string };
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
 * Queue consumer: execution aggregate usage persists exactly once per execution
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
    const creditEvent = parseCreditEvent(row.event);
    const trace = JSON.parse(row.event) as Record<string, unknown>;
    if (trace.kind === 'wallet-admission' || trace.kind === 'wallet-invocation') {
      if(!deps.wallet)throw new WorkerError('DEPENDENCY_UNAVAILABLE','Shared wallet settlement not wired');
      const execution=await deps.execStore.getExecution(parsed.executionId);
      if(trace.kind==='wallet-admission'){
        if(!execution||execution.state==='running'){message.retry?.();continue;}
        const receipt=await deps.wallet.beginAiCreditExecution(trace.context as Parameters<WalletBinding['beginAiCreditExecution']>[0]);
        if(!receipt.ok){
          if(['EXHAUSTED','NO_FUNDING_POLICY','LEGACY_PENDING','LEGACY_PENDING_COST'].includes(receipt.error??'')){await deps.execStore.markDelivered(parsed.outboxId);message.ack();continue;}
          message.retry?.();continue;
        }
        let final=await deps.wallet.finalizeAiCredits({operationRecordId:receipt.operation_record_id!,noDispatch:true});
        if(final.error==='DISPATCHED')final=await deps.wallet.finalizeAiCredits({operationRecordId:receipt.operation_record_id!});
        if(!final.ok){message.retry?.();continue;}
      }else{
        if(!deps.gateway||typeof trace.invocationId!=='string'||typeof trace.model!=='string'||typeof trace.operationRecordId!=='string'){
          throw new WorkerError('DEPENDENCY_UNAVAILABLE','Shared wallet evidence unavailable');
        }
        const resolution=await resolveInvocationCost(deps.gateway.ai,deps.gateway.gatewayId,{invocationId:trace.invocationId,model:trace.model,
          ...(trace.provider==='openrouter'?{provider:'openrouter' as const,providerRequestId:typeof trace.providerRequestId==='string'?trace.providerRequestId:undefined}:{}),
          ...(trace.ok===true&&trace.embedding===true?{completedEmbedding:true}:{}),
          ...(trace.ok===true&&(trace.mediaKind==='transcribe'||trace.mediaKind==='speak')?{completedMedia:trace.mediaKind}:{})},
          typeof trace.logCandidate==='string'?trace.logCandidate:null,{timeoutMs:30000,openRouterApiKey:deps.gateway.openRouterApiKey});
        if(resolution.state!=='resolved'){
          if(resolution.state==='rejected')alert(`wallet-cost-rejected invocation=${trace.invocationId} detail=${resolution.detail}`);
          message.retry?.();continue;
        }
        const recorded=await deps.wallet.recordAiCreditInvocation({operationRecordId:trace.operationRecordId,invocationId:trace.invocationId,
          model:trace.model,transition:'resolved',logId:resolution.logId,costUsd:resolution.cost});
        if(!recorded.ok){message.retry?.();continue;}
        await deps.execStore.putPlan(`trace-cost:${trace.invocationId}`,parsed.executionId,JSON.stringify(resolution),String(trace.action),trace.invocationId,deps.nowMs());
        if(execution&&execution.state!=='running'){
          const final=await deps.wallet.finalizeAiCredits({operationRecordId:trace.operationRecordId});
          if(!final.ok){message.retry?.();continue;}
        }
      }
      await deps.execStore.markDelivered(parsed.outboxId);message.ack();continue;
    }
    if (trace.kind === 'platform-invocation') {
      if (trace.stage === 'outcome' && typeof trace.invocationId === 'string' && typeof trace.model === 'string') {
        // Older audio outbox rows predate mediaKind; preserve their recovery.
        const mediaKind = trace.mediaKind ?? (trace.action === 'facilitator.transcribe' ? 'transcribe'
          : trace.action === 'facilitator.speak' ? 'speak' : undefined);
        const resolution = deps.gateway ? await resolveInvocationCost(deps.gateway.ai, deps.gateway.gatewayId,
          { invocationId: trace.invocationId, model: trace.model,
            ...(trace.provider === 'openrouter' ? { provider: 'openrouter' as const,
              providerRequestId: typeof trace.providerRequestId === 'string' ? trace.providerRequestId : undefined,
              ...(trace.ok === true && (mediaKind === 'transcribe' || mediaKind === 'speak')
                ? { completedMedia: mediaKind } : {}) } : {}) },
          typeof trace.logCandidate === 'string' ? trace.logCandidate : null,
          { timeoutMs: 30000, openRouterApiKey: deps.gateway.openRouterApiKey }) : { state: 'not-found' as const };
        if (resolution.state === 'not-found' && deps.nowMs() - Number(trace.recordedAt) < 86400000) {
          message.retry?.();
          continue; // Durable outbox/reconciliation owns pending evidence, never substitute zero.
        }
        await deps.execStore.putPlan(`trace-cost:${trace.invocationId}`, parsed.executionId,
          JSON.stringify(resolution), String(trace.action), String(trace.invocationId), deps.nowMs());
        console.log(JSON.stringify({ kind: 'platform-invocation-cost', executionId: parsed.executionId,
          invocationId: trace.invocationId, resolution }));
      }
      await deps.execStore.markDelivered(parsed.outboxId);
      message.ack();
      continue;
    }
    if (!creditEvent) {
      // The terminal outbox must also recover wallet finalization when there
      // were no invocation events (or all of them settled before a crash).
      const terminal = JSON.parse(row.event) as { creditOperationRecordId?: unknown; walletOperationRecordId?:unknown; state?: unknown };
      if(typeof terminal.walletOperationRecordId==='string'){
        if(!deps.wallet)throw new WorkerError('DEPENDENCY_UNAVAILABLE','Shared wallet settlement not wired');
        let final=await deps.wallet.finalizeAiCredits({operationRecordId:terminal.walletOperationRecordId,noDispatch:terminal.state!=='completed'});
        if(final.error==='DISPATCHED')final=await deps.wallet.finalizeAiCredits({operationRecordId:terminal.walletOperationRecordId});
        if(!final.ok){message.retry?.();continue;}
      }
      if (typeof terminal.creditOperationRecordId === "string") {
        if (!deps.credit) throw new WorkerError("DEPENDENCY_UNAVAILABLE", "Credit settlement not wired");
        const result = await deps.credit.sso.finishCareerOperation({
          operationRecordId: terminal.creditOperationRecordId,
          state: terminal.state === "completed" ? "completed" : "cancelled",
        });
        if (!result.ok) {
          if (message.retry) { message.retry(); continue; }
          throw new WorkerError("DEPENDENCY_UNAVAILABLE", "Credit operation finalization pending");
        }
      }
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
    resolution = await resolveInvocationCost(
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
