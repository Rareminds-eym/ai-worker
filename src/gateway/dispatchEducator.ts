import type {
  AiResult,
  SummarizeVideoOutput,
  TutorSuggestionsOutput,
} from "@rareminds-eym/ai-protocol";
import { runEducatorMaterialTurn } from "../agents/senior-educator/educator-material.js";
import { runSummarizeVideo } from "../agents/senior-educator/summarize-video.js";
import { runTutorChatTurn } from "../agents/senior-educator/tutor-chat.js";
import { runTutorSuggestions } from "../agents/senior-educator/tutor-suggestions.js";
import { toSseResponse } from "./streamSession.js";
import { POLICY } from "../config/policy.js";
import type { Meter, ModelPolicy } from "../integrations/llm/client.js";
import { planTurn } from "../orchestrator/index.js";
import { EDUCATOR_ELIGIBLE } from "../orchestrator/prompts/v1.js";
import { validatePlan } from "../orchestrator/planValidator.js";
import { admitEducator } from "./admission.js";
import type { AdmissionDeps } from "./admission.js";
import { createMeter, finalizeExecution } from "./finalizeExecution.js";
import type { FinalizeDeps } from "./finalizeExecution.js";
import { WorkerError } from "./errors.js";

export interface DuplicatePointer {
  duplicate: true;
  executionId: string;
  requestId: string;
}

export interface EducatorDispatchDeps extends AdmissionDeps, FinalizeDeps {
  transport: import("../integrations/llm/client.js").ModelTransport;
  traceId: () => string;
  /** Existing embedding worker binding (RAG retrieval for matching). */
  embedding?: import("../services/embeddingClient.js").EmbeddingBinding;
}

type EducatorFeature = "suggest" | "tutor-chat" | "summarize-video" | "generate-material";

function policyFor(action: `seniorEducator.${EducatorFeature}`): ModelPolicy {
  const policy = POLICY[action];
  if (!policy) throw new WorkerError("INTERNAL_ERROR", `Missing policy for ${action}`);
  return {
    models: policy.models,
    maxTokens: policy.maxOutputTokens,
    temperature: policy.temperature,
    timeoutMs: policy.timeoutMs,
  };
}

async function runFeature(
  feature: "suggest",
  deps: EducatorDispatchDeps,
  admission: { executionId: string; requestId: string; budgetCapTokens: number },
  traceId: string,
  meter: ReturnType<typeof createMeter>,
  modelMeter: Meter,
  input: Record<string, unknown>,
): Promise<AiResult<TutorSuggestionsOutput>>;
async function runFeature(
  feature: "summarize-video",
  deps: EducatorDispatchDeps,
  admission: { executionId: string; requestId: string; budgetCapTokens: number },
  traceId: string,
  meter: ReturnType<typeof createMeter>,
  modelMeter: Meter,
  input: Record<string, unknown>,
): Promise<AiResult<SummarizeVideoOutput>>;
async function runFeature(
  feature: EducatorFeature,
  deps: EducatorDispatchDeps,
  admission: { executionId: string; requestId: string; budgetCapTokens: number },
  traceId: string,
  meter: ReturnType<typeof createMeter>,
  modelMeter: Meter,
  input: Record<string, unknown>,
): Promise<AiResult<TutorSuggestionsOutput> | AiResult<SummarizeVideoOutput>> {
  const policy = policyFor(`seniorEducator.${feature}`);
  const fail = async (err: unknown): Promise<never> => {
    await finalizeExecution(deps, admission.executionId, {
      state: "failed",
      usage: meter,
      requestId: admission.requestId,
      traceId,
    });
    throw err;
  };
  // Deterministic routing: message explicitly names the required
  // agentId + feature so the LLM does not guess between tasks.
  const planMessage =
    feature === "suggest"
      ? `You must delegate to senior-educator@1.0.0 feature suggest. Suggest questions for lesson: ${typeof input.lessonTitle === "string" ? input.lessonTitle : "the lesson"}`
      : "You must delegate to senior-educator@1.0.0 feature summarize-video. Summarize the video transcript.";
  // Planning must be deterministic — use low temperature and small cap.
  const plannerPolicy: typeof policy = { ...policy, temperature: 0.1, maxTokens: Math.min(policy.maxTokens, 1000) };
  let plan;
  let lastPlanError: unknown = null;
  // No synthetic fallback per project rule: retry the real planner once
  // before failing. This handles transient model flakes without masking.
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      plan = await planTurn(
        deps.transport,
        plannerPolicy,
        modelMeter,
        {
          message: planMessage + (attempt === 1 ? " — previous attempt returned wrong feature, correct it" : ""),
          conversationId: "00000000-0000-0000-0000-000000000000",
          remainingTokens: admission.budgetCapTokens,
        },
        EDUCATOR_ELIGIBLE,
      );
    } catch (err) {
      lastPlanError = err;
      // Advanceable errors inside planTurn already exhausted model fallback;
      // retry the whole turn once.
      if (attempt === 0) continue;
      return fail(err);
    }
    try {
      validatePlan(plan, { maxHops: 1, eligible: EDUCATOR_ELIGIBLE });
    } catch (err) {
      lastPlanError = err;
      if (attempt === 0) continue;
      return fail(err);
    }
    if (plan.kind !== "delegate" || plan.tasks.length !== 1 || plan.tasks[0]?.feature !== feature) {
      lastPlanError = new WorkerError("INVALID_MODEL_OUTPUT", `Planner did not produce the educator task (got ${plan.kind === "delegate" ? plan.tasks[0]?.feature ?? "no-feature" : plan.kind})`);
      // Log full plan for diagnostics (no PII beyond feature)
      console.error(JSON.stringify({ level: "error", kind: "planner-feature-mismatch", expected: feature, got: plan, attempt, requestId: admission.requestId, executionId: admission.executionId }));
      if (attempt === 0) continue;
      return fail(lastPlanError);
    }
    break;
  }
  if (!plan) {
    return fail(lastPlanError ?? new WorkerError("INVALID_MODEL_OUTPUT", "Planner did not produce the educator task"));
  }
  try {
    if (feature === "suggest") {
      const data = await runTutorSuggestions(
        deps.transport,
        policy,
        modelMeter,
        input as unknown as { lessonTitle: string; moduleTitle: string; lessonContent: string },
      );
      await finalizeExecution(deps, admission.executionId, {
        state: "completed",
        usage: meter,
        requestId: admission.requestId,
        traceId,
      });
      return { ok: true, data, requestId: admission.requestId, traceId };
    }
    if (feature === "summarize-video") {
      const data = await runSummarizeVideo(
        deps.transport,
        policy,
        modelMeter,
        input as unknown as import("@rareminds-eym/ai-protocol").SummarizeVideoInput,
      );
      await finalizeExecution(deps, admission.executionId, {
        state: "completed",
        usage: meter,
        requestId: admission.requestId,
        traceId,
      });
      return { ok: true, data, requestId: admission.requestId, traceId };
    }
    throw new WorkerError("INVALID_INPUT", `Educator feature not supported: ${feature}`);
  } catch (err) {
    return fail(err);
  }
}

/**
 * Learner tutor-chat pipeline: admit -> plan (single validated task) ->
 * stream answer -> settle at terminal event. Duplicates return the prior
 * execution id without spending; Pages re-polls status for the actual
 * result. Dormant until the manifest enables it.
 */
async function dispatchTutorChat(
  deps: EducatorDispatchDeps,
  admission: {
    executionId: string;
    requestId: string;
    budgetCapTokens: number;
  },
  traceId: string,
  meter: ReturnType<typeof createMeter>,
  modelMeter: Meter,
  input: {
    conversationId: string;
    message: string;
    history: Array<{ role: "user" | "assistant"; content: string }>;
    course: import("@rareminds-eym/ai-protocol").TutorCourseContext;
    userRole: string;
    prompt?: import('@rareminds-eym/ai-protocol').PlatformPrompt;
  },
): Promise<Response> {
  const policy = policyFor("seniorEducator.tutor-chat");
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
    plan = await planTurn(
      deps.transport,
      policy,
      modelMeter,
      {
        message: input.message,
        conversationId: input.conversationId,
        remainingTokens: admission.budgetCapTokens,
      },
      EDUCATOR_ELIGIBLE,
    );
  } catch (err) {
    return fail(err);
  }
  try {
    validatePlan(plan, { maxHops: 1, eligible: EDUCATOR_ELIGIBLE });
  } catch (err) {
    return fail(err);
  }
  if (plan.kind !== "delegate" || plan.tasks.length !== 1 || plan.tasks[0]?.feature !== "tutor-chat") {
    return fail(new WorkerError("INVALID_MODEL_OUTPUT", "Planner did not produce the tutor-chat task"));
  }
  const events = runTutorChatTurn(deps.transport, policy, modelMeter, {
    conversationId: input.conversationId,
    message: input.message,
    history: input.history,
    course: input.course,
    userRole: input.userRole,
    ...(input.prompt ? { prompt: input.prompt } : {}),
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
}

/**
 * Educator material-generation pipeline: admit -> plan (single validated
 * task) -> stream document -> settle at terminal event. Duplicates return
 * the prior execution id without spending; Pages re-polls status for the
 * actual result. Dormant until the manifest enables it.
 */
async function dispatchEducatorMaterial(
  deps: EducatorDispatchDeps,
  admission: {
    executionId: string;
    requestId: string;
    budgetCapTokens: number;
  },
  traceId: string,
  meter: ReturnType<typeof createMeter>,
  modelMeter: Meter,
  input: {
    conversationId: string;
    message: string;
    history: Array<{ role: "user" | "assistant"; content: string }>;
    course: import("@rareminds-eym/ai-protocol").TutorCourseContext;
    userRole: string;
    messageCount: number;
    worksheetConfig?: import("@rareminds-eym/ai-protocol").WorksheetConfig;
    lessonPlanConfig?: import("@rareminds-eym/ai-protocol").LessonPlanConfig;
    prompts?: import('@rareminds-eym/ai-protocol').EducatorMaterialInput['prompts'];
  },
): Promise<Response> {
  const policy = policyFor("seniorEducator.generate-material");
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
    plan = await planTurn(
      deps.transport,
      policy,
      modelMeter,
      {
        message: input.message,
        conversationId: input.conversationId,
        remainingTokens: admission.budgetCapTokens,
      },
      EDUCATOR_ELIGIBLE,
    );
  } catch (err) {
    return fail(err);
  }
  try {
    validatePlan(plan, { maxHops: 1, eligible: EDUCATOR_ELIGIBLE });
  } catch (err) {
    return fail(err);
  }
  if (plan.kind !== "delegate" || plan.tasks.length !== 1 || plan.tasks[0]?.feature !== "generate-material") {
    return fail(new WorkerError("INVALID_MODEL_OUTPUT", "Planner did not produce the generate-material task"));
  }
  const events = runEducatorMaterialTurn(deps.transport, policy, modelMeter, {
    conversationId: input.conversationId,
    message: input.message,
    history: input.history,
    course: input.course,
    userRole: input.userRole,
    messageCount: input.messageCount,
    worksheetConfig: input.worksheetConfig,
    lessonPlanConfig: input.lessonPlanConfig,
    prompts: input.prompts,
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
}

/**
 * Bounded educator pipeline: admit -> plan (single validated task) ->
 * typed JSON result (or stream for tutor-chat). Dormant until manifests
 * enable features — admission denies first, so these paths only run
 * post-cutover.
 */
export async function dispatchEducator(
  deps: EducatorDispatchDeps,
  body: unknown,
): Promise<
  | AiResult<TutorSuggestionsOutput>
  | AiResult<SummarizeVideoOutput>
  | Response
  | DuplicatePointer
> {
  const admission = await admitEducator(deps, body);
  const traceId = deps.traceId();
  const meter = createMeter();
  const modelMeter: Meter = {
    record: (a) => meter.record({ inputTokens: a.inputTokens, outputTokens: a.outputTokens }),
  };

  if (admission.duplicate) {
    // No new spend and no new usage event: the original execution already
    // finalized. Pages re-polls status for the actual result.
    if ((body as { feature: string }).feature === "tutor-chat") {
      return Response.json(
        { success: true, data: { duplicate: true, executionId: admission.executionId }, error: null, requestId: admission.requestId },
        { headers: { "Cache-Control": "no-store" } },
      );
    }
    if ((body as { feature: string }).feature === "generate-material") {
      return Response.json(
        { success: true, data: { duplicate: true, executionId: admission.executionId }, error: null, requestId: admission.requestId },
        { headers: { "Cache-Control": "no-store" } },
      );
    }
    return { duplicate: true, executionId: admission.executionId, requestId: admission.requestId };
  }

  const request = body as { feature: EducatorFeature; input: Record<string, unknown> };
  if (request.feature === "suggest") {
    return runFeature("suggest", deps, admission, traceId, meter, modelMeter, request.input);
  }
  if (request.feature === "summarize-video") {
    return runFeature("summarize-video", deps, admission, traceId, meter, modelMeter, request.input);
  }
  if (request.feature === "tutor-chat") {
    const chatInput = request.input as {
      conversationId: string;
      message: string;
      history?: Array<{ role: "user" | "assistant"; content: string }>;
      course: import("@rareminds-eym/ai-protocol").TutorCourseContext;
      userRole?: string;
      prompt?: import('@rareminds-eym/ai-protocol').PlatformPrompt;
    };
    return dispatchTutorChat(deps, admission, traceId, meter, modelMeter, {
      conversationId: chatInput.conversationId,
      message: chatInput.message,
      history: Array.isArray(chatInput.history) ? chatInput.history : [],
      course: chatInput.course,
      userRole: typeof chatInput.userRole === "string" ? chatInput.userRole : "learner",
      ...(chatInput.prompt ? { prompt: chatInput.prompt } : {}),
    });
  }
  if (request.feature === "generate-material") {
    const materialInput = request.input as {
      conversationId: string;
      message: string;
      history?: Array<{ role: "user" | "assistant"; content: string }>;
      course: import("@rareminds-eym/ai-protocol").TutorCourseContext;
      userRole?: string;
      messageCount?: number;
      worksheetConfig?: import("@rareminds-eym/ai-protocol").WorksheetConfig;
      lessonPlanConfig?: import("@rareminds-eym/ai-protocol").LessonPlanConfig;
      prompts?: import('@rareminds-eym/ai-protocol').EducatorMaterialInput['prompts'];
    };
    return dispatchEducatorMaterial(deps, admission, traceId, meter, modelMeter, {
      conversationId: materialInput.conversationId,
      message: materialInput.message,
      history: Array.isArray(materialInput.history) ? materialInput.history : [],
      course: materialInput.course,
      userRole: typeof materialInput.userRole === "string" ? materialInput.userRole : "educator",
      messageCount: typeof materialInput.messageCount === "number" ? materialInput.messageCount : 0,
      worksheetConfig: materialInput.worksheetConfig,
      lessonPlanConfig: materialInput.lessonPlanConfig,
      prompts: materialInput.prompts,
    });
  }
  throw new WorkerError("INVALID_INPUT", "Educator feature required");
}
