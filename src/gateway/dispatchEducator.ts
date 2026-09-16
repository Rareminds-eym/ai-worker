import type {
  AiJobAccepted,
  AiResult,
  AptitudeQuestionsOutput,
  CourseQuestionsOutput,
  GrowthPlanOutput,
  KnowledgeQuestionsOutput,
  ProgramPathsOutput,
  StreamingAptitudeOutput,
  SummarizeVideoOutput,
  TutorSuggestionsOutput,
} from "@rareminds-eym/ai-protocol";
import { GradeSubmissionInputSchema } from "@rareminds-eym/ai-protocol";
import { runAptitudeQuestions } from "../agents/senior-educator/aptitude-questions.js";
import { runCourseQuestions } from "../agents/senior-educator/course-questions.js";
import { runEducatorMaterialTurn } from "../agents/senior-educator/educator-material.js";
import { educatorManifest } from "../agents/senior-educator/manifest.js";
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
import { recordAcceptedPlan } from "../services/planStore.js";
import { scheduleDurableJob } from "../services/workflowService.js";
import type { WorkflowBinding } from "../services/workflowService.js";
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
  /** Durable Workflow bindings (dormant features never schedule). */
  analysisWorkflow?: WorkflowBinding;
  artifactWorkflow?: WorkflowBinding;
}

type EducatorFeature = "growth-plan" | "program-paths" | "analyze" | "suggest" | "tutor-chat" | "generate-course" | "generate-aptitude" | "generate-knowledge" | "generate-aptitude-stream" | "summarize-video" | "grade-submission" | "generate-material";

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
  feature: EducatorFeature,
  deps: EducatorDispatchDeps,
  admission: { executionId: string; requestId: string; budgetCapTokens: number },
  traceId: string,
  meter: ReturnType<typeof createMeter>,
  modelMeter: Meter,
  input: Record<string, unknown>,
): Promise<AiResult<GrowthPlanOutput> | AiResult<ProgramPathsOutput> | AiResult<TutorSuggestionsOutput> | AiResult<CourseQuestionsOutput> | AiResult<AptitudeQuestionsOutput> | AiResult<KnowledgeQuestionsOutput> | AiResult<StreamingAptitudeOutput> | AiResult<SummarizeVideoOutput>> {
  const policy = policyFor(`seniorEducator.${feature as "growth-plan" | "program-paths" | "suggest" | "generate-course" | "generate-aptitude" | "generate-knowledge" | "generate-aptitude-stream" | "summarize-video"}`);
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
  // agentId + feature so the LLM does not guess between
  // generate-aptitude / generate-knowledge / generate-course.
  const planMessage =
    feature === "growth-plan"
      ? `You must delegate to senior-educator@1.0.0 feature growth-plan. Build a growth plan for role: ${typeof input.roleName === "string" ? input.roleName : "the role"}`
      : feature === "suggest"
        ? `You must delegate to senior-educator@1.0.0 feature suggest. Suggest questions for lesson: ${typeof input.lessonTitle === "string" ? input.lessonTitle : "the lesson"}`
        : feature === "generate-course"
          ? `You must delegate to senior-educator@1.0.0 feature generate-course. Generate course questions for course: ${typeof input.courseName === "string" ? input.courseName : "the course"} (level ${typeof (input as { level?: unknown }).level === "string" ? (input as { level: string }).level : "unknown"})`
          : feature === "generate-aptitude"
            ? `You must delegate to senior-educator@1.0.0 feature generate-aptitude. Input streamId=${typeof input.streamId === "string" ? input.streamId : "the stream"} gradeLevel=${typeof (input as { gradeLevel?: unknown }).gradeLevel === "string" ? (input as { gradeLevel: string }).gradeLevel : ""} — return exactly one task with feature generate-aptitude`
            : feature === "generate-knowledge"
              ? `You must delegate to senior-educator@1.0.0 feature generate-knowledge. Input streamId=${typeof (input as { streamId?: unknown }).streamId === "string" ? (input as { streamId: string }).streamId : "unknown"} streamName=${typeof input.streamName === "string" ? input.streamName : "the stream"} gradeLevel=${typeof (input as { gradeLevel?: unknown }).gradeLevel === "string" ? (input as { gradeLevel: string }).gradeLevel : ""} — return exactly one task with feature generate-knowledge`
              : feature === "generate-aptitude-stream"
                ? `You must delegate to senior-educator@1.0.0 feature generate-aptitude-stream. Stream aptitude questions for streamId=${typeof input.streamId === "string" ? input.streamId : "the stream"}`
                : feature === "summarize-video"
                  ? "You must delegate to senior-educator@1.0.0 feature summarize-video. Summarize the video transcript."
                  : `You must delegate to senior-educator@1.0.0 feature ${feature}. Generate program career paths.`;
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
): Promise<AiJobAccepted> {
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
    validatePlan(plan, { maxHops: 1, eligible: EDUCATOR_ELIGIBLE });
  } catch (err) {
    return fail(err);
  }
  if (plan.kind !== "delegate" || plan.tasks.length !== 1 || plan.tasks[0]?.feature !== "analyze") {
    return fail(new WorkerError("INVALID_MODEL_OUTPUT", "Planner did not produce the analyze task"));
  }
  // Durable path: persist the accepted plan, then schedule. No model work
  // runs here; the Workflow settles terminal state. Not finalized on this
  // path — finalization belongs to stream completion, failure, or Workflow
  // terminal state.
  try {
    await recordAcceptedPlan(deps.execStore, admission.operationId, {
      executionId: admission.executionId,
      manifestVersion: educatorManifest.version,
      feature: "analyze",
      inputRevision: `${typeof input.attemptId === "string" ? input.attemptId : ""}:${typeof input.gradeLevel === "string" ? input.gradeLevel : ""}`,
    }, deps.nowMs());
    const scheduled = await scheduleDurableJob(
      { ANALYSIS_WORKFLOW: deps.analysisWorkflow, ARTIFACT_WORKFLOW: deps.artifactWorkflow },
      "assessment.analyze",
      admission.executionId,
      {
        executionId: admission.executionId,
        operationId: admission.operationId,
        requestId: admission.requestId,
        traceId,
        attemptId: input["attemptId"] as string,
        gradeLevel: input["gradeLevel"] as string,
        userId: admission.claims.userId,
        manifestVersion: educatorManifest.version,
        planningUsage: { inputTokens: meter.inputTokens, outputTokens: meter.outputTokens },
      },
    );
    return {
      executionId: admission.executionId,
      workflowId: scheduled.workflowId,
      state: "queued",
      requestId: admission.requestId,
      traceId,
    };
  } catch (err) {
    return fail(err);
  }
}

/**
 * LTE grade-submission pipeline: admit -> plan (single validated task) ->
 * durable schedule. Returns job identity; the ArtifactEvaluationWorkflow
 * settles terminal state. Dormant until the manifest enables it.
 */
async function runGradeSubmissionJob(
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
): Promise<AiJobAccepted> {
  const policy = policyFor("seniorEducator.grade-submission");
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
        message: `Grade artifact submission ${typeof input.artifactId === "string" ? input.artifactId : ""}`,
        conversationId: "00000000-0000-0000-0000-000000000000",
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
  if (plan.kind !== "delegate" || plan.tasks.length !== 1 || plan.tasks[0]?.feature !== "grade-submission") {
    return fail(new WorkerError("INVALID_MODEL_OUTPUT", "Planner did not produce the grade-submission task"));
  }
  const parsed = GradeSubmissionInputSchema.safeParse(input);
  if (!parsed.success) {
    return fail(new WorkerError("INVALID_INPUT", "Invalid grade-submission input"));
  }
  try {
    await recordAcceptedPlan(deps.execStore, admission.operationId, {
      executionId: admission.executionId,
      manifestVersion: educatorManifest.version,
      feature: "grade-submission",
      inputRevision: parsed.data.artifactId,
    }, deps.nowMs());
    const scheduled = await scheduleDurableJob(
      { ANALYSIS_WORKFLOW: deps.analysisWorkflow, ARTIFACT_WORKFLOW: deps.artifactWorkflow },
      "artifact.evaluate",
      admission.executionId,
      {
        executionId: admission.executionId,
        operationId: admission.operationId,
        requestId: admission.requestId,
        traceId,
        userId: admission.claims.userId,
        input: parsed.data,
        manifestVersion: educatorManifest.version,
        planningUsage: { inputTokens: meter.inputTokens, outputTokens: meter.outputTokens },
      },
    );
    return {
      executionId: admission.executionId,
      workflowId: scheduled.workflowId,
      state: "queued",
      requestId: admission.requestId,
      traceId,
    };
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
    return runGradeSubmissionJob(deps, admission, traceId, meter, modelMeter, request.input);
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
    });
  }
  throw new WorkerError("INVALID_INPUT", "Educator feature required");
}
