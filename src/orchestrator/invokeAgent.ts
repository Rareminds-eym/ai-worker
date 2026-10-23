import {
  CareerChatInputSchema,
  OrchestratorMaterialInputSchema,
  OrchestratorVideoInputSchema,
  serializeCanonicalInput,
  KeywordsInputSchema,
  OrchestratorTutorSuggestionsInputSchema,
  OrchestratorTutorChatInputSchema,
} from "@rareminds-eym/ai-protocol";
import type {
  ChatEvent,
  ContextBundle,
  KeywordsOutput,
  TutorSuggestionsOutput,
  SummarizeVideoOutput,
} from "@rareminds-eym/ai-protocol";
import { runChatTurn } from "../agents/career-talent-strategist/index.js";
import { runKeywords } from "../agents/career-talent-strategist/keywords.js";
import { runSummarizeVideo } from '../agents/senior-educator/summarize-video.js';
import { sha256Hex } from '../adapters/signing.js';
import { runEducatorMaterialTurn, toEducatorMaterialInput } from '../agents/senior-educator/educator-material.js';
import { runTutorSuggestions } from '../agents/senior-educator/tutor-suggestions.js';
import { runTutorChatTurn } from '../agents/senior-educator/tutor-chat.js';
import { POLICY, CAREER_OUTPUT_LIMITS } from "../config/policy.js";
import { WorkerError } from "../gateway/errors.js";
import type { Meter, ModelPolicy, ModelTransport } from "../integrations/llm/client.js";
import type { CreditFallbackGate } from '../integrations/llm/runner.js';

export interface InvokeTaskCtx {
  transport: ModelTransport;
  meter: Meter;
  requestId: string;
  executionId: string;
  /**
   * Prepared evidence for the selected task. Present on the
   * orchestrator-only path; absent leaves the persona on its bare prompt.
   */
  evidence?: ContextBundle;
  /** Already-parsed canonical platform instructions, never planner-authored text. */
  platformInstructions?: string;
  creditGate?: CreditFallbackGate;
}

export type InvokedTask =
  | { kind: "stream"; events: AsyncIterable<ChatEvent> }
  | { kind: "bounded"; resultKind: 'keywords'; data: KeywordsOutput }
  | { kind: 'bounded'; resultKind: 'tutor-suggestions'; data: TutorSuggestionsOutput }
  | { kind: 'bounded'; resultKind: 'video-summary'; data: SummarizeVideoOutput };

function taskPolicy(action: "careerTalentStrategist.chat" | "careerTalentStrategist.keywords" | 'seniorEducator.suggest' | 'seniorEducator.tutor-chat' | 'seniorEducator.generate-material' | 'seniorEducator.summarize-video'): ModelPolicy {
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
 * Validated single-task invocation for the front door (blueprint
 * `invokeAgent`): planner-proposed task input is re-validated against the
 * feature's protocol schema before anything runs — model-invented shapes
 * never reach a runner. Only door-catalogue tasks are executable; anything
 * else is an explicit boundary error the door maps to `unsupported`.
 */
export async function invokeTask(
  agentId: string,
  feature: string,
  taskInput: unknown,
  ctx: InvokeTaskCtx,
): Promise<InvokedTask> {
  if (agentId === 'senior-educator' && feature === 'summarize-video') {
    const parsed = OrchestratorVideoInputSchema.safeParse(taskInput);
    if (!parsed.success) throw new WorkerError('INVALID_INPUT', 'Video task input failed validation');
    const source = ctx.evidence?.evidence.find(item => item.kind === 'video.source' && item.reference === `video-job:${parsed.data.jobId}`);
    if (!source || ctx.evidence!.missing.length || source.revision !== await sha256Hex(serializeCanonicalInput(parsed.data))) throw new WorkerError('FEATURE_ACCESS_DENIED', 'Matching authorized frozen video source is required');
    const data = await runSummarizeVideo(ctx.transport, taskPolicy('seniorEducator.summarize-video'), ctx.meter, parsed.data);
    return { kind: 'bounded', resultKind: 'video-summary', data };
  }
  if (agentId === 'senior-educator' && feature === 'generate-material') {
    const parsed = OrchestratorMaterialInputSchema.safeParse(taskInput);
    if (!parsed.success) throw new WorkerError('INVALID_INPUT', 'Material task input failed validation');
    if (!ctx.evidence || ctx.evidence.missing.length || !ctx.evidence.evidence.some(item => item.kind === 'course.summary' && item.reference === `course:${parsed.data.courseId}`)) throw new WorkerError('FEATURE_ACCESS_DENIED', 'Authorized authoring course evidence is required');
    return { kind: 'stream', events: runEducatorMaterialTurn(ctx.transport, taskPolicy('seniorEducator.generate-material'), ctx.meter, {
      ...toEducatorMaterialInput(parsed.data), userRole: 'educator', evidence: ctx.evidence,
      requestId: ctx.requestId, executionId: ctx.executionId,
    }) };
  }
  if (agentId === 'senior-educator' && feature === 'tutor-chat') {
    const parsed = OrchestratorTutorChatInputSchema.safeParse(taskInput);
    if (!parsed.success || parsed.data.prompt.id !== 'seniorEducator.tutor-chat' || parsed.data.prompt.user !== parsed.data.message) throw new WorkerError('INVALID_INPUT', 'Tutor task input failed validation');
    if (!ctx.evidence || ctx.evidence.missing.length || !ctx.evidence.evidence.some(item => item.kind === 'course.summary' && item.reference === `course:${parsed.data.courseId}`)) throw new WorkerError('FEATURE_ACCESS_DENIED', 'Authorized course evidence is required');
    const { courseId: _courseId, lessonId: _lessonId, ...input } = parsed.data;
    return { kind: 'stream', events: runTutorChatTurn(ctx.transport, taskPolicy('seniorEducator.tutor-chat'), ctx.meter, { ...input, requestId: ctx.requestId, executionId: ctx.executionId, evidence: ctx.evidence }) };
  }
  if (agentId === 'senior-educator' && feature === 'suggest') {
    const parsed = OrchestratorTutorSuggestionsInputSchema.safeParse(taskInput);
    if (!parsed.success || parsed.data.prompt.id !== 'seniorEducator.suggest') throw new WorkerError('INVALID_INPUT', 'Suggestion task input failed validation');
    if (!ctx.evidence || ctx.evidence.missing.length || !ctx.evidence.evidence.some(item => item.kind === 'course.lesson' && item.reference === `lesson:${parsed.data.lessonId}`)) throw new WorkerError('FEATURE_ACCESS_DENIED', 'Authorized lesson evidence is required');
    const { courseId: _courseId, lessonId: _lessonId, ...input } = parsed.data;
    const data = await runTutorSuggestions(ctx.transport, taskPolicy('seniorEducator.suggest'), ctx.meter, input, ctx.evidence);
    return { kind: 'bounded', resultKind: 'tutor-suggestions', data };
  }
  if (agentId === "career-talent-strategist" && feature === "chat") {
    const parsed = CareerChatInputSchema.safeParse(taskInput);
    if (!parsed.success) {
      throw new WorkerError("INVALID_INPUT", "Chat task input failed validation");
    }
    const policy={...taskPolicy('careerTalentStrategist.chat'),maxTokens:CAREER_OUTPUT_LIMITS[parsed.data.responseProfile??'concise']};
    const events = runChatTurn(ctx.transport, policy, ctx.meter, {
      conversationId: parsed.data.conversationId,
      message: parsed.data.message,
      requestId: ctx.requestId,
      executionId: ctx.executionId,
      ...(parsed.data.history ? { history: parsed.data.history } : {}),
      ...(ctx.platformInstructions ? { system: ctx.platformInstructions } : {}),
      ...(ctx.evidence ? { evidence: ctx.evidence } : {}),
    }, ctx.creditGate);
    return { kind: "stream", events };
  }
  if (agentId === "career-talent-strategist" && feature === "keywords") {
    const parsed = KeywordsInputSchema.safeParse(taskInput);
    if (!parsed.success) {
      throw new WorkerError("INVALID_INPUT", "Keywords task input failed validation");
    }
    const data = await runKeywords(
      ctx.transport,
      taskPolicy("careerTalentStrategist.keywords"),
      ctx.meter,
      ctx.platformInstructions && !parsed.data.prompt ? { ...parsed.data, prompt: { id: 'careerTalentStrategist.keywords', version: 'assist-1', system: ctx.platformInstructions, user: `Field of Study: "${parsed.data.field}"` } } : parsed.data,
      ctx.creditGate,
    );
    return { kind: "bounded", resultKind: 'keywords', data };
  }
  throw new WorkerError(
    "INVALID_INPUT",
    `Task '${agentId}.${feature}' is not executable on this entry path`,
  );
}
