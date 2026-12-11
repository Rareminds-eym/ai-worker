import { WorkerEntrypoint } from "cloudflare:workers";
import type { AiResult, ExecutionStatus, AiServiceContract } from '@rareminds-eym/ai-protocol';
import type { Env } from "@/env.js";
import type { ExecutionDeps } from "@/core/dependencies.js";
import { modelTransport } from '@/integrations/llm/transport.js';
import { doBudgetStore, doExecutionStore, doRateStore } from "@/services/stores.js";
import { timeboxedSso } from "@/credit/ssoCreditClient.js";
import { cancelExecution, getStatus } from "@/gateway/status.js";
import { WorkerError } from "@/gateway/errors.js";
import { rpcBoundary } from "@/gateway/rpcBoundary.js";
import { executeCore } from "@/core/execute.js";
import { corePlatforms } from "@/core/configuration.js";
import { coreBillingRouter } from "@/core/billing-router.js";
import { walletClient } from '@/credit/wallet-client.js';
import { authorizeCoreControl } from "@/core/control.js";

function depsFromEnv(env: Env): ExecutionDeps {
  if (!env.AI) throw new WorkerError("INTERNAL_ERROR", "Service misconfigured");
  if (!env.EXECUTION_LEDGER || !env.BUDGET_LEDGER || !env.RATE_LIMITER) {
    throw new WorkerError("INTERNAL_ERROR", "Service misconfigured");
  }
  const sendUsage = env.USAGE_QUEUE
    ? async (message: { outboxId: number; executionId: string }): Promise<void> => {
        await env.USAGE_QUEUE?.send(message);
      }
    : undefined;
  const openRouter = { apiKey: env.OPENROUTER_API_KEY };
  return {
    execStore: doExecutionStore(env.EXECUTION_LEDGER.get(env.EXECUTION_LEDGER.idFromName("v1"))),
    budgetStore: doBudgetStore(env.BUDGET_LEDGER.get(env.BUDGET_LEDGER.idFromName("v1"))),
    rateStore: doRateStore(env.RATE_LIMITER.get(env.RATE_LIMITER.idFromName("v1"))),
    newExecutionId: () => crypto.randomUUID(),
    nowMs: () => Date.now(),
    transport: modelTransport(env.AI, env.AI_GATEWAY_ID, openRouter),
    openRouter,
    sendUsage,
    // Legacy settlement/control only; all new user billing uses the shared wallet.
    credit: env.SSO_SERVICE ? timeboxedSso(env.SSO_SERVICE, 15_000) : undefined,
    wallet: walletClient(env.SSO_SERVICE),
    // Raw binding for rebuilding a credit-tracked transport post-admission.
    aiBinding: env.AI,
    gatewayId: env.AI_GATEWAY_ID,
  };
}

function statusDeps(env: Env) {
  if (!env.EXECUTION_LEDGER) throw new WorkerError("INTERNAL_ERROR", "Service misconfigured");
  return {
    cancelCredit: env.SSO_SERVICE ? async (executionId: string, userId: string) => {
      const store = doExecutionStore(env.EXECUTION_LEDGER!.get(env.EXECUTION_LEDGER!.idFromName('v1')));
      const execution = await store.getExecution(executionId);
      const walletReceipt=await store.getPlan(`wallet:${executionId}`);
      if(walletReceipt){
        const {operationRecordId}=JSON.parse(walletReceipt.manifest_version) as {operationRecordId:string};
        let result=await walletClient(env.SSO_SERVICE).finalizeAiCredits({operationRecordId,noDispatch:true});
        if(result.error==='DISPATCHED')result=await walletClient(env.SSO_SERVICE).finalizeAiCredits({operationRecordId});
        if(!result.ok&&result.error!=='PENDING_COST'&&result.error!=='RESERVATION_EXCEEDED')throw new WorkerError('DEPENDENCY_UNAVAILABLE','Credit cancellation pending');
        return;
      }
      if (execution?.action === 'orchestration.assist') return; // Legacy platform-funded roots still drain through controls.
      if (execution?.action.startsWith('intelligentCore.')) {
        const registry = corePlatforms(env.AI_ASSERT_SECRET ?? "", env.AI_CORE_LTE_ASSERT_SECRET);
        const action = registry.find(item => item.id === execution.product)?.actions.find(item => `intelligentCore.${item.action}` === execution.action);
        if (action?.billingProfile === 'platform_funded') return;
      }
      const result = await timeboxedSso(env.SSO_SERVICE!, 15_000).cancelCareerExecution!({userId, executionId});
      if (!result.ok) throw new WorkerError("DEPENDENCY_UNAVAILABLE", "Cancellation could not be confirmed");
    } : undefined,
    execStore: doExecutionStore(env.EXECUTION_LEDGER.get(env.EXECUTION_LEDGER.idFromName("v1"))),
    nowMs: () => Date.now(),
  };
}

async function controlContext(
  env: Env,
  action: "execution.status" | "execution.cancel",
  request: unknown,
): Promise<{ executionId: string; requestId: string; owner: { userId: string; product: string; tenantId?: string } }> {
  return authorizeCoreControl(corePlatforms(env.AI_ASSERT_SECRET ?? "", env.AI_CORE_LTE_ASSERT_SECRET), action, request, Date.now());
}

/** Shared governed dispatch used by the RPC entrypoint. */
export function dispatchIntelligentCore(env: Env, request: unknown): Promise<Response> {
  return rpcBoundary(async () => {
    const deps = depsFromEnv(env);
    const result = await executeCore({
      ...deps,
      platforms: corePlatforms(env.AI_ASSERT_SECRET ?? "", env.AI_CORE_LTE_ASSERT_SECRET),
      billing: coreBillingRouter(deps),
    }, request);
    return result instanceof Response ? result : Response.json({ success: true, data: result });
  });
}

/** Typed RPC surface; request-scoped helpers remain module-local. */
export class AiService extends WorkerEntrypoint<Env> {
  /** Governed platform-prompt entrypoint. */
  intelligentCore(request: unknown): Promise<Response> {
    return dispatchIntelligentCore(this.env, request);
  }

  /** Signed generic graph execution; uses the same admission as intelligentCore. */
  orchestrator(request: unknown): Promise<Response> {
    return rpcBoundary(async () => {
      if (!(request as { input?: { orchestration?: unknown } } | null)?.input?.orchestration) {
        throw new WorkerError("INVALID_INPUT", "Use a signed core/1 orchestration graph");
      }
      return dispatchIntelligentCore(this.env, request);
    });
  }

  async getExecutionStatus(request: unknown): Promise<AiResult<ExecutionStatus>> {
    try {
      const { executionId, requestId, owner } = await controlContext(this.env, "execution.status", request);
      const status = await getStatus(statusDeps(this.env), executionId, owner);
      return { ok: true, data: status, requestId, traceId: requestId };
    } catch (err) {
      if (err instanceof WorkerError) {
        return {
          ok: false,
          error: { code: err.code, message: err.message, requestId: "unknown", retryable: false },
        };
      }
      throw err;
    }
  }

  async cancelExecution(request: unknown): Promise<AiResult<ExecutionStatus>> {
    try {
      const { executionId, requestId, owner } = await controlContext(this.env, "execution.cancel", request);
      const status = await cancelExecution(statusDeps(this.env), executionId, owner);
      return { ok: true, data: status, requestId, traceId: requestId };
    } catch (err) {
      if (err instanceof WorkerError) {
        return {
          ok: false,
          error: { code: err.code, message: err.message, requestId: "unknown", retryable: false },
        };
      }
      throw err;
    }
  }
}

export { ExecutionLedger } from "@/state/ExecutionLedger.js";
export { BudgetLedger } from "@/state/BudgetLedger.js";
export { RateLimiter } from "@/state/RateLimiter.js";
type AssertCoreContract<T extends true> = T;
export type CoreRpcContractCompatibility = AssertCoreContract<AiService extends AiServiceContract ? true : false>;
