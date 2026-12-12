import { runAdmittedTask, streamAdmittedTask } from "@/core/admitted-task.js";
import { CoreRequestSchema, CoreOutputSchema, serializeCoreIdentity } from "@rareminds-eym/ai-protocol";
import type { CoreOutput, ChatEvent } from "@rareminds-eym/ai-protocol";
import type { ExecutionDeps } from "@/core/dependencies.js";
import { verifyAssertion } from "@/security/executionAuth.js";
import { WorkerError, publicExecutionFailure } from "@/gateway/errors.js";
import { createMeter, finalizeExecution } from "@/gateway/finalizeExecution.js";
import type { FinalizeDeps } from "@/gateway/finalizeExecution.js";
import { toSseResponse } from "@/gateway/streamSession.js";
import { chatWithFallback, streamWithFallback } from "@/integrations/llm/runner.js";
import { composeCoreMessages } from "@/core/prompt.js";
import { GraphPendingError, validateCoreGraph, runCoreGraph, readGraphRecord, saveGraphRecord } from "@/core/orchestration.js";
import { resolveCoreAction } from "@/core/registry.js";
import type { CorePlatform } from "@/core/registry.js";
import type { CoreBilling, CoreBillingAdmission } from "@/core/billing.js";
import { executeMedia } from '@/core/media.js';
import { executeEmbedding } from '@/core/embedding.js';

export interface CoreDeps extends Pick<ExecutionDeps, "execStore" | "budgetStore" | "rateStore" | "newExecutionId" | "nowMs">, Pick<FinalizeDeps, "sendUsage"> {
  aiBinding?: ExecutionDeps['aiBinding'];
  openRouter?: ExecutionDeps['openRouter'];
  gatewayId?: string;
  platforms: readonly CorePlatform[];
  billing: CoreBilling;
}

/** One platform-neutral execution boundary. No database queries or persona selection. */
export async function executeCore(deps: CoreDeps, body: unknown): Promise<CoreOutput | Response | { executionId: string; duplicate: true }> {
  const parsed = CoreRequestSchema.safeParse(body);
  if (!parsed.success) throw new WorkerError("INVALID_INPUT", "Invalid Intelligent Core request");
  const request = parsed.data;
  const { platform, action: registered } = resolveCoreAction(deps.platforms, request);
  const action = { ...registered, model: { ...registered.model,
    maxTokens: request.input.generation?.maxOutputTokens ?? registered.model.maxTokens,
    temperature: request.input.generation?.temperature ?? registered.model.temperature } };
  const claims = await verifyAssertion(platform.assertionSecret, request.executionAssertion, { audience: "ai-api", nowMs: deps.nowMs() });
  const expectedAction = `intelligentCore.${action.action}`;
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(serializeCoreIdentity(request)));
  const inputHash = [...new Uint8Array(digest)].map(value => value.toString(16).padStart(2, "0")).join("");
  if (claims.issuer !== platform.issuer || claims.product !== platform.id || claims.userId !== request.actor.actorId
      || claims.tenantId !== request.actor.tenantId || claims.action !== expectedAction
      || claims.operationId !== request.operationId || claims.sessionId !== request.input.sessionId
      || claims.workerInputHash !== inputHash) {
    throw new WorkerError("UNAUTHORIZED", "Execution assertion does not match the frozen request");
  }
  if (!Array.isArray(claims.entitlements) || !claims.entitlements.includes(action.featureKey)) {
    throw new WorkerError("FEATURE_ACCESS_DENIED", "Required feature access is missing");
  }
  const messages = composeCoreMessages(request.input, deps.nowMs());
  if (action.requiresGateway && !deps.gatewayId) throw new WorkerError('DEPENDENCY_UNAVAILABLE', 'AI Gateway is required for this action');
  const graph = request.input.orchestration
    ? validateCoreGraph(deps.platforms, request, action, claims.entitlements, deps.nowMs()) : undefined;
  if (graph && (!deps.execStore.claimGraphLease || !deps.execStore.releaseGraphLease || !deps.billing.resume)) {
    throw new WorkerError("DEPENDENCY_UNAVAILABLE", "Durable graph execution is not configured");
  }
  // Namespace by platform and tenant; the payload hash also binds their identities.
  const operationBytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify([platform.id, request.actor.tenantId ?? null, request.operationId])));
  const operationKey = "core:" + [...new Uint8Array(operationBytes)].map(value => value.toString(16).padStart(2, "0")).join("");
  const identity = { actor: claims.userId, action: expectedAction, payloadHash: inputHash };
  let prior = await deps.execStore.getIdempotentOp(operationKey);
  let resuming = false;
  if (prior) {
    const previous = await replay(prior);
    if (!graph || !('duplicate' in previous) || (await deps.execStore.getExecution(prior.executionId))?.state !== 'running') return previous;
    resuming = true;
  }
  if (!resuming && !await deps.rateStore.checkAndHit(JSON.stringify([platform.id, claims.tenantId ?? null, claims.userId, action.action]), action.rateLimitPerMinute, 60000, deps.nowMs())) {
    throw new WorkerError("RATE_LIMIT_EXCEEDED", "Too many requests");
  }
  const executionId = resuming ? prior!.executionId : deps.newExecutionId();
  if (!resuming) {
    await deps.execStore.createExecution(executionId, deps.nowMs(), { userId: claims.userId, product: platform.id, action: expectedAction, tenantId: claims.tenantId });
    const won = await deps.execStore.putIdempotentOp(operationKey, executionId, "running", identity);
    if (!won) {
      await deps.execStore.transitionTerminal(executionId, "cancelled", "DUPLICATE_ADMISSION", deps.nowMs());
      prior = await deps.execStore.getIdempotentOp(operationKey);
      if (!prior) throw new WorkerError("DEPENDENCY_UNAVAILABLE", "Execution identity unavailable");
      return replay(prior);
    }
  }
  const runnerId = graph ? crypto.randomUUID() : '';
  if (graph && !await deps.execStore.claimGraphLease!(executionId, runnerId, deps.nowMs(), deps.nowMs() + 30000)) {
    return { executionId, duplicate: true };
  }
  const meter = createMeter();
  let billing: CoreBillingAdmission | undefined;
  let started = false;
  const finalizer = { ...deps, creditFinisher: { finish: (id: string, state: string) => deps.billing.finish(id, state === "completed" ? "completed" : "cancelled") } };
  async function finish(state: "completed" | "failed" | "cancelled", result?: string) {
    return finalizeExecution(finalizer, executionId, { state, usage: meter, requestId: request.requestId, traceId: executionId,
      result, creditOperationRecordId: billing?.settlement === "sso-credit" ? billing.operationRecordId : undefined,
      walletOperationRecordId: billing?.walletOperationRecordId });
  }
  try {
    const manifest = JSON.stringify({ wire: 'core/1', actionVersion: action.version,
      promptId: request.input.prompt.id, promptVersion: request.input.prompt.version, billingProfile: action.billingProfile,
      ...(graph ? { policies: [action, ...graph.map(item => item.action)] } : {}),
    });
    if (resuming && (await deps.execStore.getPlan(operationKey))?.manifest_version !== manifest) {
      throw new GraphPendingError('Pinned execution policy changed; reconcile before resuming');
    }
    await deps.execStore.putPlan(operationKey, executionId, manifest,
      action.action, inputHash, deps.nowMs());
    if (resuming) {
      const ready = await readGraphRecord(deps.execStore, executionId, 'ready') as { settlement: CoreBillingAdmission['settlement']; operationRecordId: string; traceContext?: CoreBillingAdmission['traceContext']; deadline: number } | null;
      if (!ready) throw new GraphPendingError('Admission acknowledgement requires reconciliation');
      billing = await deps.billing.resume!(ready);
    } else {
      billing = await deps.billing.admit({ platform: platform.id, profile: action.billingProfile, userId: claims.userId,
        tenantId: claims.tenantId, operationId: operationKey, executionId, sessionId: request.input.sessionId,
        action: expectedAction, payloadHash: inputHash,
        ...(action.walletProductId ? { wallet: {productId:action.walletProductId,featureKey:action.action} } : {}) });
      if (!await deps.budgetStore.reserve(executionId, action.tokenBudget, action.tokenBudget)) throw new WorkerError("BUDGET_EXCEEDED", "Budget reservation rejected");
      if (graph) await saveGraphRecord(deps.execStore, executionId, 'ready', {
        settlement: billing.settlement, operationRecordId: billing.operationRecordId, traceContext: billing.traceContext,
        deadline: deps.nowMs() + action.orchestration!.maxDurationMs,
      }, deps.nowMs());
    }
    if (graph) {
      started = true;
      const ready = await readGraphRecord(deps.execStore, executionId, 'ready') as { deadline: number };
      let leaseLost = false;
      let renewal = Promise.resolve();
      const heartbeat = setInterval(() => {
        renewal = renewal.then(async () => {
          if (!await deps.execStore.claimGraphLease!(executionId, runnerId, deps.nowMs(), deps.nowMs() + 30000)) leaseLost = true;
        }).catch(() => { leaseLost = true; });
      }, 5000);
      try {
        const result = await runCoreGraph({ store: deps.execStore, request, root: action, steps: graph,
          executionId, billing, meter, nowMs: deps.nowMs, deadline: ready.deadline,
          admitStep: async stepAction => {
            if (!await deps.rateStore.checkAndHit(JSON.stringify([platform.id, claims.tenantId ?? null, claims.userId, stepAction.action]), stepAction.rateLimitPerMinute, 60000, deps.nowMs())) {
              throw new WorkerError('RATE_LIMIT_EXCEEDED', 'Step rate limit exceeded');
            }
          },
          ensureLease: () => { if (leaseLost) throw new GraphPendingError('Runner lease lost'); },
        });
        if (leaseLost) throw new GraphPendingError('Runner lease lost');
        if (!await finish("completed", JSON.stringify(result))) throw new WorkerError('INVALID_INPUT', 'Execution is already terminal');
        return result;
      } finally { clearInterval(heartbeat); await renewal; }
    }
    if (action.embedding) {
      started=true;
      meter.record({inputTokens:null,outputTokens:null});
      const embedded=await executeEmbedding(deps,request,action,billing.recorder);
      meter.inputTokens=embedded.inputTokens;
      if ((await deps.execStore.getExecution(executionId))?.state !== 'running') throw new WorkerError('INVALID_INPUT','Execution is no longer running');
      const result:CoreOutput={executionId,text:'',model:action.model.models[0],structured:action.output!.parse(embedded.output)};
      await finish('completed',JSON.stringify(result));
      return result;
    }
    if (action.media) {
      started = true;
      meter.record({ inputTokens: null, outputTokens: null });
      const { output, usage } = await executeMedia(deps, request, action, executionId, billing.recorder);
      meter.inputTokens = usage?.inputTokens ?? null;
      meter.outputTokens = usage?.outputTokens ?? null;
      if ((await deps.execStore.getExecution(executionId))?.state !== 'running') throw new WorkerError('INVALID_INPUT', 'Execution is no longer running');
      if (output instanceof Response) {
        await finish('completed'); // Audio bytes are not persisted in the execution ledger.
        return output;
      }
      const result: CoreOutput = { executionId, text: output, model: action.model.models[0] };
      await finish('completed', JSON.stringify(result));
      return result;
    }
    if (request.mode === "stream") {
      if (action.output) throw new WorkerError("INVALID_INPUT", "Structured output requires response mode");
      const streamBilling = billing;
      async function* events(): AsyncIterable<ChatEvent> {
        yield { type: "started", requestId: request.requestId, executionId };
        let sequence = 0;
        try {
          if ((await deps.execStore.getExecution(executionId))?.state !== 'running') throw new WorkerError('INVALID_INPUT', 'Execution is no longer running');
          started = true;
          for await (const chunk of streamWithFallback(streamBilling.transport, action.model, messages, meter, streamBilling.fallbackGate)) {
            if ((await deps.execStore.getExecution(executionId))?.state !== 'running') throw new WorkerError('INVALID_INPUT', 'Execution is no longer running');
            if (chunk.text) yield { type: "delta", sequence: sequence++, text: chunk.text };
          }
          yield { type: "completed", executionId, outcome: "answered" };
        } catch (error) {
          const limited = error instanceof WorkerError && error.code === 'PARTIAL_MODEL_OUTPUT' && error.message === 'MODEL_OUTPUT_LIMIT';
          const failure = publicExecutionFailure(error);
          console.error(JSON.stringify({ event: 'core.stream_failed', executionId, requestId: request.requestId,
            action: action.action, code: failure.code, reason: failure.message }));
          yield { type: "failed", error: { code: limited ? 'PARTIAL_MODEL_OUTPUT' : failure.code, message: limited ? 'MODEL_OUTPUT_LIMIT' : failure.message, requestId: request.requestId, retryable: false } };
        }
      }
      return toSseResponse(streamAdmittedTask({ execStore: deps.execStore, executionId, requestId: request.requestId }, events()), terminal => finish(terminal.outcome).then(() => undefined));
    }
    if ((await deps.execStore.getExecution(executionId))?.state !== 'running') throw new WorkerError('INVALID_INPUT', 'Execution is no longer running');
    started = true;
    const answer = await runAdmittedTask({ execStore: deps.execStore, executionId, requestId: request.requestId }, () => chatWithFallback(billing!.transport, action.model, messages, meter, billing!.fallbackGate));
    if ((await deps.execStore.getExecution(executionId))?.state !== 'running') throw new WorkerError('INVALID_INPUT', 'Execution is no longer running');
    let structured: unknown;
    if (action.output) {
      try { structured = action.output.parse(JSON.parse(answer.text)); }
      catch { throw new WorkerError('INVALID_MODEL_OUTPUT', 'Model output does not match the registered schema'); }
    }
    const result: CoreOutput = { executionId, text: answer.text, model: answer.model, ...(structured === undefined ? {} : { structured }) };
    await finish("completed", JSON.stringify(result));
    return result;
  } catch (error) {
    if (error instanceof GraphPendingError) return { executionId, duplicate: true };
    if (resuming && !started) return { executionId, duplicate: true };
    if (billing && !started) await deps.billing.finish(billing.operationRecordId, "failed_no_dispatch").catch(() => ({ ok: false }));
    const partial = graph ? await Promise.all(graph.map(async item => ({ id: item.step.id,
      checkpoint: await readGraphRecord(deps.execStore, executionId, `result:${item.step.id}`),
    }))) : undefined;
    await finish("failed", partial ? JSON.stringify({ executionId, outcome: 'failed', partial }) : undefined).catch(() => undefined);
    throw error;
  } finally {
    if (graph) await deps.execStore.releaseGraphLease!(executionId, runnerId);
  }

  async function replay(record: NonNullable<typeof prior>): Promise<CoreOutput | { executionId: string; duplicate: true }> {
    if (record.actor !== identity.actor || record.action !== identity.action || record.payloadHash !== identity.payloadHash) {
      throw new WorkerError("IDEMPOTENCY_CONFLICT", "Operation identity is already bound to another request");
    }
    const execution = await deps.execStore.getExecution(record.executionId);
    if (action.media !== 'speak' && request.mode === "response" && execution?.state === "completed" && execution.result) {
      return CoreOutputSchema.parse(JSON.parse(execution.result));
    }
    return { executionId: record.executionId, duplicate: true };
  }
}
