import { WorkerEntrypoint } from "cloudflare:workers";
import { CancelExecutionInputSchema, ExecutionEnvelopeSchema } from "@rareminds-eym/ai-protocol";
import type {
  AiJobAccepted,
  AiResult,
  AptitudeQuestionsOutput,
  CourseQuestionsOutput,
  ExecutionStatus,
  GrowthPlanOutput,
  KeywordsOutput,
  KnowledgeQuestionsOutput,
  ProgramPathsOutput,
  RoleOverviewOutput,
  StreamingAptitudeOutput,
  SummarizeVideoOutput,
  TutorSuggestionsOutput,
} from "@rareminds-eym/ai-protocol";
import { dispatchEducator } from "./gateway/dispatchEducator.js";
import type { DuplicatePointer } from "./gateway/dispatchEducator.js";
import { dispatchOrchestrator } from "./gateway/dispatchOrchestrator.js";
import type { EmbeddingBinding } from "./services/embeddingClient.js";
import type { Env } from "./env.js";
import { dispatchCareerChat } from "./gateway/dispatch.js";
import type { DispatchDeps } from "./gateway/dispatch.js";
import { openRouterTransport } from "./integrations/llm/openRouterAdapter.js";
import { OPENROUTER_API_URL, OPENROUTER_SITE_NAME, OPENROUTER_SITE_URL } from "./config/policy.js";
import { doBudgetStore, doExecutionStore, doRateStore } from "./services/stores.js";
import { verifyAssertion } from "./security/executionAuth.js";
import { cancelExecution, getStatus } from "./gateway/status.js";
import { WorkerError } from "./gateway/errors.js";

function depsFromEnv(env: Env): DispatchDeps {
  const assertSecret = env.AI_ASSERT_SECRET ?? "";
  const openRouterKey = env.OPENROUTER_API_KEY ?? "";
  if (!assertSecret) throw new WorkerError("INTERNAL_ERROR", "Service misconfigured");
  if (!openRouterKey) throw new WorkerError("INTERNAL_ERROR", "Service misconfigured");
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
    transport: openRouterTransport(
      { apiKey: openRouterKey, siteUrl: OPENROUTER_SITE_URL, siteName: OPENROUTER_SITE_NAME },
      OPENROUTER_API_URL,
    ),
    sendUsage,
    traceId: () => crypto.randomUUID(),
  };
}

function statusDeps(env: Env) {
  if (!env.EXECUTION_LEDGER) throw new WorkerError("INTERNAL_ERROR", "Service misconfigured");
  return {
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
export class AiService extends WorkerEntrypoint<Env> {
  careerTalentStrategist(request: unknown): Promise<Response | AiResult<KeywordsOutput> | AiResult<RoleOverviewOutput>> {
    return dispatchCareerChat(depsFromEnv(this.env), request);
  }

  seniorEducator(
    request: unknown,
  ): Promise<
    | AiResult<GrowthPlanOutput>
    | AiResult<ProgramPathsOutput>
    | AiResult<TutorSuggestionsOutput>
    | AiResult<CourseQuestionsOutput>
    | AiResult<AptitudeQuestionsOutput>
    | AiResult<KnowledgeQuestionsOutput>
    | AiResult<StreamingAptitudeOutput>
    | AiResult<SummarizeVideoOutput>
    | AiJobAccepted
    | Response
    | DuplicatePointer
  > {
    const deps = depsFromEnv(this.env);
    return dispatchEducator(
      {
        ...deps,
        internalSecret: this.env.AI_INTERNAL_SECRET ?? "",
        internalBaseUrl: this.env.SKILLPASSPORT_INTERNAL_URL ?? "",
        embedding: this.env.EMBEDDING_SERVICE as EmbeddingBinding | undefined,
        analysisWorkflow: this.env.ANALYSIS_WORKFLOW,
        artifactWorkflow: this.env.ARTIFACT_WORKFLOW,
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
    const deps = depsFromEnv(this.env);
    return dispatchOrchestrator(
      {
        ...deps,
        internalSecret: this.env.AI_INTERNAL_SECRET ?? "",
        internalBaseUrl: this.env.SKILLPASSPORT_INTERNAL_URL ?? "",
        embedding: this.env.EMBEDDING_SERVICE as EmbeddingBinding | undefined,
      },
      request,
    );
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
