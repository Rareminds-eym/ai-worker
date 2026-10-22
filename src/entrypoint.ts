import { WorkerEntrypoint } from "cloudflare:workers";
import { CancelExecutionInputSchema, ExecutionEnvelopeSchema } from "@rareminds-eym/ai-protocol";
import type {
  AiResult,
  AiServiceContract,
  ExecutionStatus,
  KeywordsOutput,
  SummarizeVideoOutput,
  TutorSuggestionsOutput,
} from "@rareminds-eym/ai-protocol";
import { dispatchEducator } from "./gateway/dispatchEducator.js";
import type { DuplicatePointer } from "./gateway/dispatchEducator.js";
import { dispatchOrchestrator } from "./gateway/dispatchOrchestrator.js";
import type { OrchestratorDispatchDeps } from "./gateway/dispatchOrchestrator.js";
import { parsePilotFlag } from "./config/pilot.js";
import type { EmbeddingBinding } from "./services/embeddingClient.js";
import type { Env } from "./env.js";
import { dispatchCareerChat } from "./gateway/dispatch.js";
import type { DispatchDeps } from "./gateway/dispatch.js";
import { cloudflareTransport } from "./integrations/llm/cloudflareAdapter.js";
import { doBudgetStore, doExecutionStore, doRateStore } from "./services/stores.js";
import { timeboxedSso } from "./credit/ssoCreditClient.js";
import { verifyAssertion } from "./security/executionAuth.js";
import { cancelExecution, getStatus } from "./gateway/status.js";
import { WorkerError } from "./gateway/errors.js";
import { careerRpc } from "./gateway/careerRpc.js";

type ServiceDeps = DispatchDeps & OrchestratorDispatchDeps;

function depsFromEnv(env: Env): ServiceDeps {
  const assertSecret = env.AI_ASSERT_SECRET ?? "";
  if (!assertSecret) throw new WorkerError("INTERNAL_ERROR", "Service misconfigured");
  if (!env.AI) throw new WorkerError("INTERNAL_ERROR", "Service misconfigured");
  if (!env.EXECUTION_LEDGER || !env.BUDGET_LEDGER || !env.RATE_LIMITER) {
    throw new WorkerError("INTERNAL_ERROR", "Service misconfigured");
  }
  const sendUsage = env.USAGE_QUEUE
    ? async (message: { outboxId: number; executionId: string }): Promise<void> => {
        await env.USAGE_QUEUE?.send(message);
      }
    : undefined;
  return {
    execStore: doExecutionStore(env.EXECUTION_LEDGER.get(env.EXECUTION_LEDGER.idFromName("v1"))),
    budgetStore: doBudgetStore(env.BUDGET_LEDGER.get(env.BUDGET_LEDGER.idFromName("v1"))),
    rateStore: doRateStore(env.RATE_LIMITER.get(env.RATE_LIMITER.idFromName("v1"))),
    assertSecret,
    newExecutionId: () => crypto.randomUUID(),
    nowMs: () => Date.now(),
    transport: cloudflareTransport({ ai: env.AI, gatewayId: env.AI_GATEWAY_ID }),
    sendUsage,
    traceId: () => crypto.randomUUID(),
    // SSO wallet is optional at wiring time; chat admission fails closed
    // without it (DEPENDENCY_UNAVAILABLE), other features never touch it.
    // Timeboxed: a wedged binding must deny fast, never hang the request.
    credit: env.SSO_SERVICE ? timeboxedSso(env.SSO_SERVICE, 15_000) : undefined,
    // Raw binding for rebuilding a credit-tracked transport post-admission.
    aiBinding: env.AI,
    gatewayId: env.AI_GATEWAY_ID,
    // Default-off: absent config parses to mode "off", so wiring the flag
    // here changes no behaviour until a deployment opts in.
    pilot: parsePilotFlag(
      env.ORCHESTRATOR_PILOT,
      Number.parseInt(env.ORCHESTRATOR_PILOT_PERCENT ?? "", 10) || 0,
    ),
    // The evidence destination and secret are configuration, never request
    // input. Supplying them here is what turns the pilot gate on; the gate
    // still fails closed when the flag is off.
    evidenceEnv: {
      SKILLPASSPORT_URL: env.SKILLPASSPORT_URL,
      EVIDENCE_SHARED_SECRET: env.EVIDENCE_SHARED_SECRET,
    },
  };
}

function statusDeps(env: Env) {
  if (!env.EXECUTION_LEDGER) throw new WorkerError("INTERNAL_ERROR", "Service misconfigured");
  return {
    cancelCredit: env.SSO_SERVICE ? async (executionId: string, userId: string) => {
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
): Promise<{ executionId: string; requestId: string; owner: { userId: string; product: string } }> {
  const secret = env.AI_ASSERT_SECRET ?? "";
  if (!secret || !env.EXECUTION_LEDGER) {
    throw new WorkerError("INTERNAL_ERROR", "Service misconfigured");
  }
  const parsed = ExecutionEnvelopeSchema.extend({
    input: CancelExecutionInputSchema,
  }).safeParse(request);
  if (!parsed.success) {
    throw new WorkerError("INVALID_INPUT", "Invalid status request");
  }
  const claims = await verifyAssertion(secret, parsed.data.executionAssertion, {
    audience: "ai-api",
  });
  if (claims.action !== action) {
    throw new WorkerError("UNAUTHORIZED", "Assertion action does not match request");
  }
  if (claims.issuer !== claims.product || (claims.issuer !== "skillpassport" && claims.issuer !== "lte")) {
    throw new WorkerError("UNAUTHORIZED", "Assertion issuer is not authorized for this product");
  }
  return {
    executionId: parsed.data.input.executionId,
    requestId: parsed.data.requestId,
    owner: { userId: claims.userId, product: claims.product },
  };
}

/**
 * Typed RPC surface. Only these methods are RPC-visible; all helpers
 * (request deps, status deps, control context) are module-local functions
 * above — never class members that would stay callable at runtime.
 */
export class AiService extends WorkerEntrypoint<Env>
  implements Pick<AiServiceContract, 'orchestrator' | 'getExecutionStatus' | 'cancelExecution'> {
  careerTalentStrategist(request: unknown): Promise<Response | AiResult<KeywordsOutput>> {
    return careerRpc(async () => dispatchCareerChat(depsFromEnv(this.env), request));
  }

  seniorEducator(
    request: unknown,
  ): Promise<
    | AiResult<TutorSuggestionsOutput>
    | AiResult<SummarizeVideoOutput>
    | Response
    | DuplicatePointer
  > {
    const deps = depsFromEnv(this.env);
    return dispatchEducator(
      {
        ...deps,
        embedding: this.env.EMBEDDING_SERVICE as EmbeddingBinding | undefined,
      },
      request,
    );
  }

  /**
   * Open-ended front door. Same admission/finalization discipline as the
   * persona methods; the door plans over its catalogue and streams the
   * versioned door contract. Dormant until its manifest enables it.
   */
  orchestrator(request: unknown): Promise<Response> {
    return careerRpc(async () => {
      const deps = depsFromEnv(this.env);
      return dispatchOrchestrator(
      {
        ...deps,
        embedding: this.env.EMBEDDING_SERVICE as EmbeddingBinding | undefined,
      },
      request,
      );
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

export { ExecutionLedger } from "./state/ExecutionLedger.js";
export { BudgetLedger } from "./state/BudgetLedger.js";
export { RateLimiter } from "./state/RateLimiter.js";
