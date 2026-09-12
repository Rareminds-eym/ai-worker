import type { AiResult, CareerRequest, KeywordsOutput, RoleOverviewOutput } from "@rareminds-eym/ai-protocol";
import { runChatTurn } from "../agents/career-talent-strategist/index.js";
import { runKeywords } from "../agents/career-talent-strategist/keywords.js";
import { runRoleOverview } from "../agents/career-talent-strategist/role-overview.js";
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

export interface DispatchDeps extends AdmissionDeps, FinalizeDeps {
  transport: ModelTransport;
  traceId: () => string;
}

function policyFor(
  action: "careerTalentStrategist.chat" | "careerTalentStrategist.keywords" | "careerTalentStrategist.role-overview",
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
function catalogueFor(feature: "keywords" | "role-overview"): RouterCatalogueEntry[] {
  const useWhen =
    feature === "keywords"
      ? "domain keyword generation for a field of study"
      : "comprehensive role overview generation for a named role";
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
 * Bounded role-overview pipeline: same admission/planning discipline,
 * single validated task, merged typed result. Dormant until the manifest
 * enables it. Static fallback stays in Pages: on typed failure the adapter
 * applies `getFallbackRoleOverview`, exactly as the source handler does.
 */
async function dispatchRoleOverview(
  deps: DispatchDeps,
  admission: {
    executionId: string;
    requestId: string;
    budgetCapTokens: number;
  },
  traceId: string,
  meter: ReturnType<typeof createMeter>,
  modelMeter: Meter,
  input: { roleName: string; clusterTitle: string; fallback: RoleOverviewOutput },
): Promise<AiResult<RoleOverviewOutput>> {
  const policy = policyFor("careerTalentStrategist.role-overview");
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
      message: `Describe the ${input.roleName} role in the ${input.clusterTitle} cluster.`,
      conversationId: "00000000-0000-0000-0000-000000000000",
      remainingTokens: admission.budgetCapTokens,
    }, catalogueFor("role-overview"));
  } catch (err) {
    return fail(err);
  }
  try {
    validatePlan(plan, { maxHops: 1, eligible: catalogueFor("role-overview") });
  } catch (err) {
    return fail(err);
  }
  if (plan.kind !== "delegate" || plan.tasks.length !== 1 || plan.tasks[0]?.feature !== "role-overview") {
    return fail(new WorkerError("INVALID_MODEL_OUTPUT", "Planner did not produce the role-overview task"));
  }
  try {
    const data = await runRoleOverview(deps.transport, policy, modelMeter, {
      roleName: input.roleName,
      clusterTitle: input.clusterTitle,
      fallback: input.fallback,
    });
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
): Promise<Response | AiResult<KeywordsOutput> | AiResult<RoleOverviewOutput>> {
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

  const request = body as CareerRequest;
  if (typeof request.input !== "object" || request.input === null) {
    throw new WorkerError("INVALID_INPUT", "Feature input required");
  }
  if (request.feature === "keywords") {
    return dispatchKeywords(deps, admission, traceId, meter, modelMeter, request.input as { field: string });
  }
  if (request.feature === "role-overview") {
    return dispatchRoleOverview(deps, admission, traceId, meter, modelMeter, {
      roleName: request.input.roleName,
      clusterTitle: request.input.clusterTitle,
      fallback: request.input.fallback,
    });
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
      return await planTurn(deps.transport, policy, modelMeter, {
        message: chatInput.message,
        conversationId: chatInput.conversationId,
        remainingTokens: admission.budgetCapTokens,
      });
    } catch (err) {
      await finalizeExecution(deps, admission.executionId, {
        state: "failed",
        usage: meter,
        requestId: admission.requestId,
        traceId,
      });
      throw err;
    }
  })();

  if (plan.kind !== "delegate") {
    await finalizeExecution(deps, admission.executionId, {
      state: "failed",
      usage: meter,
      requestId: admission.requestId,
      traceId,
    });
    throw new WorkerError("INVALID_MODEL_OUTPUT", `Planner returned '${plan.kind}' for a chat turn`);
  }
  if (plan.tasks.length !== 1 || plan.tasks[0]?.feature !== "chat") {
    await finalizeExecution(deps, admission.executionId, {
      state: "failed",
      usage: meter,
      requestId: admission.requestId,
      traceId,
    });
    throw new WorkerError("INVALID_MODEL_OUTPUT", "Planner did not produce the chat task");
  }

  const outcome = await executePlan(
    plan,
    {
      runChat: async (task, input) => {
        void task;
        const events = runChatTurn(deps.transport, policy, modelMeter, {
          conversationId: input.conversationId,
          message: input.message,
          system: input.system,
          history: input.history,
          requestId: admission.requestId,
          executionId: admission.executionId,
        });
        return toSseResponse(events, async (terminal) => {
          await finalizeExecution(deps, admission.executionId, {
            state: terminal.outcome === "completed" ? "completed" : "failed",
            usage: meter,
            requestId: admission.requestId,
            traceId,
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
    });
    throw new WorkerError("INTERNAL_ERROR", "Planner did not produce a chat stream");
  }
  return outcome.response;
}
