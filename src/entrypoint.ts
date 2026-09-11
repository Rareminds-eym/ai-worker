import { WorkerEntrypoint } from "cloudflare:workers";
import { CancelExecutionInputSchema, ExecutionEnvelopeSchema } from "@rareminds-eym/ai-protocol";
import type {
  AiResult,
  AnalyzeOutput,
  AptitudeQuestionsOutput,
  CourseQuestionsOutput,
  ExecutionStatus,
  GrowthPlanOutput,
  GradeSubmissionOutput,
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

/**
 * Typed RPC surface. Methods arrive with their vertical slice
 * (manifest + tools + tests); unimplemented actions stay denied.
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
    | AiResult<AnalyzeOutput>
    | AiResult<TutorSuggestionsOutput>
    | AiResult<CourseQuestionsOutput>
    | AiResult<AptitudeQuestionsOutput>
    | AiResult<KnowledgeQuestionsOutput>
    | AiResult<StreamingAptitudeOutput>
    | AiResult<SummarizeVideoOutput>
    | AiResult<GradeSubmissionOutput>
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
      },
      request,
    );
  }

  private async controlContext(
    action: "execution.status" | "execution.cancel",
    request: unknown,
  ): Promise<{ executionId: string; requestId: string }> {
    const secret = this.env.AI_ASSERT_SECRET ?? "";
    if (!secret || !this.env.EXECUTION_LEDGER) {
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
    return { executionId: parsed.data.input.executionId, requestId: parsed.data.requestId };
  }

  private statusDeps() {
    if (!this.env.EXECUTION_LEDGER) throw new WorkerError("INTERNAL_ERROR", "Service misconfigured");
    return {
      execStore: doExecutionStore(this.env.EXECUTION_LEDGER.get(this.env.EXECUTION_LEDGER.idFromName("v1"))),
      nowMs: () => Date.now(),
    };
  }

  async getExecutionStatus(request: unknown): Promise<AiResult<ExecutionStatus>> {
    try {
      const { executionId, requestId } = await this.controlContext("execution.status", request);
      const status = await getStatus(this.statusDeps(), executionId);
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
      const { executionId, requestId } = await this.controlContext("execution.cancel", request);
      const status = await cancelExecution(this.statusDeps(), executionId);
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
