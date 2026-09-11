import type {
  AiResult,
  AnalyzeOutput,
  AptitudeQuestionsOutput,
  CourseQuestionsOutput,
  GradeSubmissionOutput,
  GrowthPlanOutput,
  KnowledgeQuestionsOutput,
  ProgramPathsOutput,
  StreamingAptitudeOutput,
  SummarizeVideoOutput,
  TutorSuggestionsOutput,
} from "@rareminds-eym/ai-protocol";
import { runAptitudeQuestions } from "../agents/senior-educator/aptitude-questions.js";
import { runCourseQuestions } from "../agents/senior-educator/course-questions.js";
import { runGradeSubmission } from "../agents/senior-educator/evaluation.js";
import { runKnowledgeQuestions } from "../agents/senior-educator/knowledge-questions.js";
import { runStreamingAptitude } from "../agents/senior-educator/streaming-aptitude.js";
import { runSummarizeVideo } from "../agents/senior-educator/summarize-video.js";
import { runGrowthPlan } from "../agents/senior-educator/growth-plan.js";
import { runProgramPaths } from "../agents/senior-educator/program-paths.js";
import { runTutorChatTurn } from "../agents/senior-educator/tutor-chat.js";
import { runTutorSuggestions } from "../agents/senior-educator/tutor-suggestions.js";
import { toSseResponse } from "./streamSession.js";
import { POLICY } from "../config/policy.js";
import type { Meter, ModelPolicy } from "../integrations/llm/client.js";
import { planTurn } from "../orchestrator/index.js";
import { EDUCATOR_ELIGIBLE } from "../orchestrator/prompts/v1.js";
import { validatePlan } from "../orchestrator/planValidator.js";
import { runAnalysisWorkflow } from "../workflows/analysis.js";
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
  /** Worker-to-Pages internal credentials (AI_INTERNAL_SECRET + app base URL). */
  internalSecret?: string;
  internalBaseUrl?: string;
  /** Existing embedding worker binding (RAG retrieval for matching). */
  embedding?: import("../services/embeddingClient.js").EmbeddingBinding;
}

type EducatorFeature = "growth-plan" | "program-paths" | "analyze" | "suggest" | "tutor-chat" | "generate-course" | "generate-aptitude" | "generate-knowledge" | "generate-aptitude-stream" | "summarize-video" | "grade-submission";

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
  feature: "growth-plan",
  deps: EducatorDispatchDeps,
  admission: { executionId: string; requestId: string; budgetCapTokens: number },
  traceId: string,
  meter: ReturnType<typeof createMeter>,
  modelMeter: Meter,
  input: Record<string, unknown>,
): Promise<AiResult<GrowthPlanOutput>>;
async function runFeature(
  feature: "program-paths",
  deps: EducatorDispatchDeps,
  admission: { executionId: string; requestId: string; budgetCapTokens: number },
  traceId: string,
  meter: ReturnType<typeof createMeter>,
  modelMeter: Meter,
  input: Record<string, unknown>,
): Promise<AiResult<ProgramPathsOutput>>;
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
  feature: "generate-course",
  deps: EducatorDispatchDeps,
  admission: { executionId: string; requestId: string; budgetCapTokens: number },
  traceId: string,
  meter: ReturnType<typeof createMeter>,
  modelMeter: Meter,
  input: Record<string, unknown>,
): Promise<AiResult<CourseQuestionsOutput>>;
async function runFeature(
  feature: "generate-aptitude",
  deps: EducatorDispatchDeps,
  admission: { executionId: string; requestId: string; budgetCapTokens: number },
  traceId: string,
  meter: ReturnType<typeof createMeter>,
  modelMeter: Meter,
  input: Record<string, unknown>,
): Promise<AiResult<AptitudeQuestionsOutput>>;
async function runFeature(
  feature: "generate-knowledge",
  deps: EducatorDispatchDeps,
  admission: { executionId: string; requestId: string; budgetCapTokens: number },
  traceId: string,
  meter: ReturnType<typeof createMeter>,
  modelMeter: Meter,
  input: Record<string, unknown>,
): Promise<AiResult<KnowledgeQuestionsOutput>>;
async function runFeature(
  feature: "generate-aptitude-stream",
  deps: EducatorDispatchDeps,
  admission: { executionId: string; requestId: string; budgetCapTokens: number },
  traceId: string,
  meter: ReturnType<typeof createMeter>,
  modelMeter: Meter,
  input: Record<string, unknown>,
): Promise<AiResult<StreamingAptitudeOutput>>;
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
  feature: "grade-submission",
  deps: EducatorDispatchDeps,
  admission: { executionId: string; requestId: string; budgetCapTokens: number },
  traceId: string,
  meter: ReturnType<typeof createMeter>,
  modelMeter: Meter,
  input: Record<string, unknown>,
): Promise<AiResult<GradeSubmissionOutput>>;
async function runFeature(
  feature: EducatorFeature,
  deps: EducatorDispatchDeps,
  admission: { executionId: string; requestId: string; budgetCapTokens: number },
  traceId: string,
  meter: ReturnType<typeof createMeter>,
  modelMeter: Meter,
  input: Record<string, unknown>,
): Promise<AiResult<GrowthPlanOutput> | AiResult<ProgramPathsOutput> | AiResult<TutorSuggestionsOutput> | AiResult<CourseQuestionsOutput> | AiResult<AptitudeQuestionsOutput> | AiResult<KnowledgeQuestionsOutput> | AiResult<StreamingAptitudeOutput> | AiResult<SummarizeVideoOutput> | AiResult<GradeSubmissionOutput>> {
  const policy = policyFor(`seniorEducator.${feature as "growth-plan" | "program-paths" | "suggest" | "generate-course" | "generate-aptitude" | "generate-knowledge" | "generate-aptitude-stream" | "summarize-video" | "grade-submission"}`);
  const fail = async (err: unknown): Promise<never> => {
    await finalizeExecution(deps, admission.executionId, {
      state: "failed",
      usage: meter,
      requestId: admission.requestId,
      traceId,
    });
    throw err;
  };
  const planMessage =
    feature === "growth-plan"
      ? `Build a growth plan for: ${typeof input.roleName === "string" ? input.roleName : "the role"}`
      : feature === "suggest"
        ? `Suggest questions for lesson: ${typeof input.lessonTitle === "string" ? input.lessonTitle : "the lesson"}`
        : feature === "generate-course"
          ? `Generate course questions for: ${typeof input.courseName === "string" ? input.courseName : "the course"}`
          : feature === "generate-aptitude"
            ? `Generate aptitude questions for stream: ${typeof input.streamId === "string" ? input.streamId : "the stream"}`
            : feature === "generate-knowledge"
              ? `Generate knowledge questions for: ${typeof input.streamName === "string" ? input.streamName : "the stream"}`
              : feature === "generate-aptitude-stream"
                ? `Stream aptitude questions for stream: ${typeof input.streamId === "string" ? input.streamId : "the stream"}`
                : feature === "summarize-video"
                  ? "Summarize the video transcript."
                  : feature === "grade-submission"
                    ? `Grade artifact submission for: ${typeof input.artifactId === "string" ? input.artifactId : "the artifact"}`
                    : "Generate program career paths.";
  let plan;
  try {
    plan = await planTurn(
      deps.transport,
      policy,
      modelMeter,
      {
        message: planMessage,
        conversationId: "00000000-0000-0000-0000-000000000000",
        remainingTokens: admission.budgetCapTokens,
      },
      EDUCATOR_ELIGIBLE,
    );
  } catch (err) {
    return fail(err);
  }
  try {
    validatePlan(plan, { maxHops: 1 });
  } catch (err) {
    return fail(err);
  }
  if (plan.kind !== "delegate" || plan.tasks.length !== 1) {
    return fail(new WorkerError("INVALID_MODEL_OUTPUT", "Planner did not produce the educator task"));
  }
  try {
    if (feature === "growth-plan") {
      const data = await runGrowthPlan(
        deps.transport,
        policy,
        modelMeter,
        input as unknown as { roleName: string; capabilities: string[]; learnerRiasec: Record<string, number> },
      );
      await finalizeExecution(deps, admission.executionId, {
        state: "completed",
        usage: meter,
        requestId: admission.requestId,
        traceId,
      });
      return { ok: true, data, requestId: admission.requestId, traceId };
    }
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
    if (feature === "generate-course") {
      const data = await runCourseQuestions(
        deps.transport,
        policy,
        modelMeter,
        input as unknown as import("@rareminds-eym/ai-protocol").CourseQuestionsInput,
      );
      await finalizeExecution(deps, admission.executionId, {
        state: "completed",
        usage: meter,
        requestId: admission.requestId,
        traceId,
      });
      return { ok: true, data, requestId: admission.requestId, traceId };
    }
    if (feature === "generate-aptitude") {
      const data = await runAptitudeQuestions(
        deps.transport,
        policy,
        modelMeter,
        input as unknown as import("@rareminds-eym/ai-protocol").AptitudeQuestionsInput,
      );
      await finalizeExecution(deps, admission.executionId, {
        state: "completed",
        usage: meter,
        requestId: admission.requestId,
        traceId,
      });
      return { ok: true, data, requestId: admission.requestId, traceId };
    }
    if (feature === "generate-knowledge") {
      const data = await runKnowledgeQuestions(
        deps.transport,
        policy,
        modelMeter,
        input as unknown as import("@rareminds-eym/ai-protocol").KnowledgeQuestionsInput,
      );
      await finalizeExecution(deps, admission.executionId, {
        state: "completed",
        usage: meter,
        requestId: admission.requestId,
        traceId,
      });
      return { ok: true, data, requestId: admission.requestId, traceId };
    }
    if (feature === "generate-aptitude-stream") {
      const data = await runStreamingAptitude(
        deps.transport,
        policy,
        modelMeter,
        input as unknown as import("@rareminds-eym/ai-protocol").StreamingAptitudeInput,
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
    if (feature === "grade-submission") {
      const data = await runGradeSubmission(
        deps.transport,
        policy,
        modelMeter,
        input as unknown as import("@rareminds-eym/ai-protocol").GradeSubmissionInput,
      );
      await finalizeExecution(deps, admission.executionId, {
        state: "completed",
        usage: meter,
        requestId: admission.requestId,
        traceId,
      });
      return { ok: true, data, requestId: admission.requestId, traceId };
    }
    const data = await runProgramPaths(
      deps.transport,
      policy,
      modelMeter,
      input as unknown as Parameters<typeof runProgramPaths>[3],
    );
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

async function runAnalyze(
  deps: EducatorDispatchDeps,
  admission: {
    executionId: string;
    requestId: string;
    operationId: string;
    budgetCapTokens: number;
    claims: { userId: string };
  },
  traceId: string,
  meter: ReturnType<typeof createMeter>,
  modelMeter: Meter,
  input: Record<string, unknown>,
): Promise<AiResult<AnalyzeOutput>> {
  const policy = policyFor("seniorEducator.analyze");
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
        message: `Analyze assessment attempt ${typeof input.attemptId === "string" ? input.attemptId : ""}`,
        conversationId: "00000000-0000-0000-0000-000000000000",
        remainingTokens: admission.budgetCapTokens,
      },
      EDUCATOR_ELIGIBLE,
    );
  } catch (err) {
    return fail(err);
  }
  try {
    validatePlan(plan, { maxHops: 1 });
  } catch (err) {
    return fail(err);
  }
  if (plan.kind !== "delegate" || plan.tasks.length !== 1 || plan.tasks[0]?.feature !== "analyze") {
    return fail(new WorkerError("INVALID_MODEL_OUTPUT", "Planner did not produce the analyze task"));
  }
  if (!deps.internalSecret || !deps.internalBaseUrl) {
    return fail(new WorkerError("INTERNAL_ERROR", "Service misconfigured"));
  }
  try {
    const data = await runAnalysisWorkflow(
      {
        creds: {
          secret: deps.internalSecret,
          baseUrl: deps.internalBaseUrl,
          userId: admission.claims.userId,
        },
        transport: deps.transport,
        policy,
        meter: modelMeter,
        embedding: deps.embedding,
      },
      {
        attemptId: input["attemptId"] as string,
        gradeLevel: input["gradeLevel"] as string,
        operationId: admission.operationId,
      },
    );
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
    validatePlan(plan, { maxHops: 1 });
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
    return { duplicate: true, executionId: admission.executionId, requestId: admission.requestId };
  }

  const request = body as { feature: EducatorFeature; input: Record<string, unknown> };
  const featureInput = {
    roleName: typeof request.input.roleName === "string" ? request.input.roleName : "",
    ...request.input,
  };
  if (request.feature === "growth-plan") {
    return runFeature("growth-plan", deps, admission, traceId, meter, modelMeter, featureInput);
  }
  if (request.feature === "program-paths") {
    return runFeature("program-paths", deps, admission, traceId, meter, modelMeter, featureInput);
  }
  if (request.feature === "suggest") {
    return runFeature("suggest", deps, admission, traceId, meter, modelMeter, request.input);
  }
  if (request.feature === "generate-course") {
    return runFeature("generate-course", deps, admission, traceId, meter, modelMeter, request.input);
  }
  if (request.feature === "generate-aptitude") {
    return runFeature("generate-aptitude", deps, admission, traceId, meter, modelMeter, request.input);
  }
  if (request.feature === "generate-knowledge") {
    return runFeature("generate-knowledge", deps, admission, traceId, meter, modelMeter, request.input);
  }
  if (request.feature === "generate-aptitude-stream") {
    return runFeature("generate-aptitude-stream", deps, admission, traceId, meter, modelMeter, request.input);
  }
  if (request.feature === "summarize-video") {
    return runFeature("summarize-video", deps, admission, traceId, meter, modelMeter, request.input);
  }
  if (request.feature === "grade-submission") {
    return runFeature("grade-submission", deps, admission, traceId, meter, modelMeter, request.input);
  }
  if (request.feature === "analyze") {
    return runAnalyze(deps, admission, traceId, meter, modelMeter, request.input);
  }
  if (request.feature === "tutor-chat") {
    const chatInput = request.input as {
      conversationId: string;
      message: string;
      history?: Array<{ role: "user" | "assistant"; content: string }>;
      course: import("@rareminds-eym/ai-protocol").TutorCourseContext;
      userRole?: string;
    };
    return dispatchTutorChat(deps, admission, traceId, meter, modelMeter, {
      conversationId: chatInput.conversationId,
      message: chatInput.message,
      history: Array.isArray(chatInput.history) ? chatInput.history : [],
      course: chatInput.course,
      userRole: typeof chatInput.userRole === "string" ? chatInput.userRole : "learner",
    });
  }
  throw new WorkerError("INVALID_INPUT", "Educator feature required");
}
