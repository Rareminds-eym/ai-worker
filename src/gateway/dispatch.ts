import type { AiResult, CareerRequest, KeywordsOutput } from "@rareminds-eym/ai-protocol";
import { runChatTurn } from "../agents/career-talent-strategist/index.js";
import { runKeywords } from "../agents/career-talent-strategist/keywords.js";
import { POLICY } from "../config/policy.js";
import type { Meter, ModelPolicy, ModelTransport } from "../integrations/llm/client.js";
import { planTurn } from "../orchestrator/index.js";
import { validatePlan } from "../orchestrator/planValidator.js";
import type { RouterCatalogueEntry } from "../orchestrator/prompts/v1.js";
import { CAREER_AGENT_ID, CAREER_AGENT_VERSION } from "../agents/career-talent-strategist/manifest.js";
import { executePlan } from "../coordinator/scheduler.js";
import { admitCareerChat } from "./admission.js";
import type { AdmissionDeps } from "./admission.js";
import { createMeter, finalizeExecution } from "./finalizeExecution.js";
import type { FinalizeDeps } from "./finalizeExecution.js";
import { toSseResponse } from "./streamSession.js";
import { WorkerError } from "./errors.js";
import { cloudflareTransport } from "../integrations/llm/cloudflareAdapter.js";
import type { WorkersAiBinding } from "../integrations/llm/cloudflareAdapter.js";
import type { CreditFallbackGate } from "../integrations/llm/runner.js";
import { createCreditRecorder } from "../credit/invocationRecorder.js";

export interface DispatchDeps extends AdmissionDeps, FinalizeDeps {
  transport: ModelTransport;
  traceId: () => string;
  /**
   * Raw Workers AI binding for rebuilding a credit-tracked transport after
   * admission. Required when a chat admission carries credit context.
   */
  aiBinding?: WorkersAiBinding;
  gatewayId?: string;
}

function policyFor(
  action: "careerTalentStrategist.chat" | "careerTalentStrategist.keywords",
): ModelPolicy {
  const policy = POLICY[action];
  if (!policy) throw new WorkerError("INTERNAL_ERROR", `Missing policy for ${action}`);
  return {
    models: policy.models,
    maxTokens: policy.maxOutputTokens,
    temperature: policy.temperature,
    timeoutMs: policy.timeoutMs,
  };
}

/**
 * Feature-specific planning catalogues. Each bounded pipeline plans
 * against a catalogue containing ONLY its own feature: planning the
 * keywords path against the chat-only V1_ELIGIBLE can only produce a
 * chat task, which dispatch then (correctly) rejects — a guaranteed
 * live failure with zero model-fault involved.
 */
function catalogueFor(feature: "keywords"): RouterCatalogueEntry[] {
  const useWhen = "domain keyword generation for a field of study";
  return [{ agentId: CAREER_AGENT_ID, version: CAREER_AGENT_VERSION, useWhen, features: [feature] }];
}

/**
 * Bounded keywords pipeline: same admission/planning discipline as chat,
 * single validated task, typed JSON result. Dormant until the manifest
 * enables it — admission denies first, so this path only runs post-cutover.
 */
async function dispatchKeywords(
  deps: DispatchDeps,
  admission: {
    executionId: string;
    requestId: string;
    budgetCapTokens: number;
  },
  traceId: string,
  meter: ReturnType<typeof createMeter>,
  modelMeter: Meter,
  input: { field: string },
): Promise<AiResult<KeywordsOutput>> {
  const policy = policyFor("careerTalentStrategist.keywords");
  const fail = async (err: unknown): Promise<never> => {
    await finalizeExecution(deps, admission.executionId, {
      state: "failed",
      usage: meter,
      requestId: admission.requestId,
      traceId,
    });
    throw err;
  };
  let plan;
  try {
    plan = await planTurn(deps.transport, policy, modelMeter, {
      message: `Generate domain keywords for: ${input.field}`,
      conversationId: "00000000-0000-0000-0000-000000000000",
      remainingTokens: admission.budgetCapTokens,
    }, catalogueFor("keywords"));
  } catch (err) {
    return fail(err);
  }
  try {
    validatePlan(plan, { maxHops: 1, eligible: catalogueFor("keywords") });
  } catch (err) {
    return fail(err);
  }
  if (plan.kind !== "delegate" || plan.tasks.length !== 1 || plan.tasks[0]?.feature !== "keywords") {
    return fail(new WorkerError("INVALID_MODEL_OUTPUT", "Planner did not produce the keywords task"));
  }
  try {
    const data = await runKeywords(deps.transport, policy, modelMeter, { field: input.field });
    await finalizeExecution(deps, admission.executionId, {
      state: "completed",
      usage: meter,
      requestId: admission.requestId,
      traceId,
    });
    return { ok: true, data, requestId: admission.requestId, traceId };
  } catch (err) {
    return fail(err);
  }
}

/**
 * Career chat pipeline: admit -> plan (single career task) -> stream answer
 * -> settle at terminal event. Duplicates return the prior execution id
 * without spending; Pages re-polls status for the actual result.
 */
export async function dispatchCareerChat(
  deps: DispatchDeps,
  body: unknown,
): Promise<Response | AiResult<KeywordsOutput>> {
  const admission = await admitCareerChat(deps, body);
  const traceId = deps.traceId();
  const meter = createMeter();
  const modelMeter: Meter = {
    record: (a) => meter.record({ inputTokens: a.inputTokens, outputTokens: a.outputTokens }),
  };

  if (admission.duplicate) {
    // No new spend and no new usage event: the original execution already
    // finalized. Pages re-polls status for the actual result.
    return Response.json(
      { success: true, data: { duplicate: true, executionId: admission.executionId }, error: null, requestId: admission.requestId },
      { headers: { "Cache-Control": "no-store" } },
    );
  }

  // Credit-tracked transport: every model attempt under this turn (plan +
  // answer, all models, all retries) registers a durable invocation before
  // dispatch. Non-credit paths keep the shared transport untouched.
  let transport = deps.transport;
  let creditGate: CreditFallbackGate | undefined;
  if (admission.credit) {
    if (!deps.aiBinding) {
      throw new WorkerError("INTERNAL_ERROR", "AI binding not wired for credit tracking");
    }
    // NB: deps.credit is the SSO wallet binding; admission.credit is the
    // admitted operation context. Both are required here by construction.
    const wallet = deps.credit;
    if (!wallet) {
      throw new WorkerError("INTERNAL_ERROR", "Credit binding missing for admitted credit turn");
    }
    const recorder = createCreditRecorder(
      {
        accountId: admission.credit.accountId,
        operationRecordId: admission.credit.operationRecordId,
        policyId: admission.credit.policyId,
        sessionId: admission.credit.sessionId,
        operationId: admission.operationId,
        executionId: admission.executionId,
      },
      {
          store: deps.execStore,
          sendUsage: deps.sendUsage,
        sso: wallet,
        nowMs: Date.now,
        newInvocationId: () => crypto.randomUUID(),
        ai: deps.aiBinding,
        gatewayId: deps.gatewayId,
      },
    );
    creditGate = recorder;
    // SSO finish for the operation. Attempted at worker-execution terminal;
    // PENDING_COST defers to consumer-side settlement. deps is per-request,
    // so attaching here is race-free.
    deps.creditFinisher = {
      finish: (operationRecordId, state) =>
        wallet.finishCareerOperation({ operationRecordId, state }),
    };
    transport = cloudflareTransport({
      ai: deps.aiBinding,
      gatewayId: deps.gatewayId,
      credit: {
        recorder,
        newInvocationId: () => crypto.randomUUID(),
        executionId: admission.executionId,
        operationId: admission.operationId,
        sessionId: admission.credit.sessionId,
      },
    });
  }

  const request = body as CareerRequest;
  if (typeof request.input !== "object" || request.input === null) {
    throw new WorkerError("INVALID_INPUT", "Feature input required");
  }
  if (request.feature === "keywords") {
    return dispatchKeywords(deps, admission, traceId, meter, modelMeter, request.input as { field: string });
  }
  if (request.feature !== "chat") {
    throw new WorkerError("INVALID_INPUT", "Chat input required");
  }
  const chatInput = request.input as {
    conversationId: string;
    message: string;
    system?: string;
    history?: Array<{ role: "user" | "assistant"; content: string }>;
  };
  const policy = policyFor("careerTalentStrategist.chat");

  const plan = await (async () => {
    try {
      return await planTurn(transport, policy, modelMeter, {
        message: chatInput.message,
        conversationId: chatInput.conversationId,
        remainingTokens: admission.budgetCapTokens,
      }, undefined, creditGate);
    } catch (err) {
      await finalizeExecution(deps, admission.executionId, {
        state: "failed",
        usage: meter,
        requestId: admission.requestId,
        traceId,
        // SSO credit finish (no-op when the turn is not credit-gated).
        creditOperationRecordId: admission.credit?.operationRecordId,
      });
      throw err;
    }
  })();

  if (plan.kind !== "delegate") {
    console.error(JSON.stringify({
      level: "error", kind: "planner-shape", executionId: admission.executionId,
      planKind: plan.kind,
    }));
    await finalizeExecution(deps, admission.executionId, {
      state: "failed",
      usage: meter,
      requestId: admission.requestId,
      traceId,
      creditOperationRecordId: admission.credit?.operationRecordId,
    });
    throw new WorkerError("INVALID_MODEL_OUTPUT", `Planner returned '${plan.kind}' for a chat turn`);
  }  if (plan.tasks.length !== 1 || plan.tasks[0]?.feature !== "chat") {
    console.error(JSON.stringify({
      level: "error", kind: "planner-shape", executionId: admission.executionId,
      planKind: plan.kind,
      taskCount: plan.tasks.length,
      taskFeatures: plan.tasks.map((t) => t.feature),
      taskAgents: plan.tasks.map((t) => t.agentId),
    }));
    await finalizeExecution(deps, admission.executionId, {
      state: "failed",
      usage: meter,
      requestId: admission.requestId,
      traceId,
      creditOperationRecordId: admission.credit?.operationRecordId,
    });
    throw new WorkerError("INVALID_MODEL_OUTPUT", "Planner did not produce the chat task");
  }

  const outcome = await executePlan(
    plan,
    {
      runChat: async (task, input) => {
        void task;
        const events = runChatTurn(transport, policy, modelMeter, {
          conversationId: input.conversationId,
          message: input.message,
          system: input.system,
          history: input.history,
          requestId: admission.requestId,
          executionId: admission.executionId,
        }, creditGate);
        return toSseResponse(events, async (terminal) => {
          await finalizeExecution(deps, admission.executionId, {
            state: terminal.outcome === "completed" ? "completed" : terminal.outcome === "cancelled" ? "cancelled" : "failed",
            usage: meter,
            requestId: admission.requestId,
            traceId,
            creditOperationRecordId: admission.credit?.operationRecordId,
          });
        });
      },
    },
    modelMeter,
    {
      conversationId: chatInput.conversationId,
      message: chatInput.message,
      system: chatInput.system,
      history: chatInput.history,
    },
    1,
  );

  if (outcome.kind !== "stream") {
    await finalizeExecution(deps, admission.executionId, {
      state: "failed",
      usage: meter,
      requestId: admission.requestId,
      traceId,
      creditOperationRecordId: admission.credit?.operationRecordId,
    });
    throw new WorkerError("INTERNAL_ERROR", "Planner did not produce a chat stream");
  }
  return outcome.response;
}
