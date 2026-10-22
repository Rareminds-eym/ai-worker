import type {
  ChatEvent,
  ContextBundle,
  EducatorMaterialInput,
  LessonPlanConfig,
  TutorChatHistoryItem,
  TutorCourseContext,
  WorksheetConfig,
} from "@rareminds-eym/ai-protocol";
import type { ChatMessage, Meter, ModelPolicy, ModelTransport } from "../../integrations/llm/client.js";
import { chatWithFallback, streamWithFallback } from "../../integrations/llm/runner.js";
import { WorkerError } from "../../gateway/errors.js";
import {
  getTutorConversationPhase,
  getTutorPhaseParameters,
} from "./tutor-policy.js";
import { renderEvidenceBlock } from '../../context/render.js';
import { platformMessages, renderPlatformTemplate } from '../../prompts/platform.js';

export interface EducatorMaterialTurnInput {
  conversationId: string;
  message: string;
  history: TutorChatHistoryItem[];
  course: TutorCourseContext;
  userRole: string;
  messageCount: number;
  worksheetConfig?: WorksheetConfig;
  lessonPlanConfig?: LessonPlanConfig;
  requestId: string;
  executionId: string;
  evidence?: ContextBundle;
  prompts?: EducatorMaterialInput['prompts'];
}

/**
 * Educator system-prompt selection, mirroring `buildSystemPrompt` in
 * SkillPassport `functions/api/ai-tutor/utils/course-context.ts`:
 * lesson-plan config wins when both are present; at least one is required
 * (enforced by the protocol schema before this runs).
 */
export function buildEducatorSystemPrompt(
  course: TutorCourseContext,
  worksheetConfig?: WorksheetConfig,
  lessonPlanConfig?: LessonPlanConfig,
): string {
  if (lessonPlanConfig) return `Create a lesson plan using the supplied course facts and configuration.\n${JSON.stringify({ course, lessonPlanConfig })}`;
  if (worksheetConfig) return `Create a quiz or worksheet using the supplied course facts and configuration.\n${JSON.stringify({ course, worksheetConfig })}`;
  throw new WorkerError("INVALID_INPUT", "Educator generation requires a worksheet or lesson-plan config");
}

function isTwoPassLessonPlan(config?: LessonPlanConfig): boolean {
  return config?.useTwoPass === true;
}

async function* streamMessages(
  transport: ModelTransport,
  policy: ModelPolicy,
  meter: Meter,
  messages: ChatMessage[],
  input: EducatorMaterialTurnInput,
): AsyncIterable<ChatEvent> {
  yield { type: "started", requestId: input.requestId, executionId: input.executionId };
  let sequence = 0;
  try {
    for await (const chunk of streamWithFallback(transport, policy, messages, meter)) {
      if (chunk.text) {
        yield { type: "delta", sequence: sequence++, text: chunk.text };
      }
      if (chunk.done) break;
    }
    yield { type: "completed", executionId: input.executionId, outcome: "answered" };
  } catch (err) {
    yield {
      type: "failed",
      error: {
        code: err instanceof WorkerError ? err.code : 'DOWNSTREAM_TIMEOUT',
        message: err instanceof Error ? err.message.slice(0, 500) : "Generation failed",
        requestId: input.requestId,
        retryable: !(err instanceof WorkerError) || err.code === 'DOWNSTREAM_TIMEOUT' || err.code === 'DEPENDENCY_UNAVAILABLE',
      },
    };
  }
}

/**
 * Educator material generation turn: educator-only role gate, phase-derived
 * temperature from the full persisted message count, then either a
 * single-pass streamed generation (worksheet or lesson plan, 2000-token
 * educator override) or the two-pass lesson-plan path (silent 800-token
 * outline, then the streamed 2000-token final grounded on that outline).
 * Single model (GLM, source parity). Educator gating, the 2-use
 * limit, persistence, title generation and the legacy SSE adapter stay in
 * Pages.
 */
export async function* runEducatorMaterialTurn(
  transport: ModelTransport,
  policy: ModelPolicy,
  meter: Meter,
  input: EducatorMaterialTurnInput,
): AsyncIterable<ChatEvent> {
  if (!input.userRole.toLowerCase().includes("educator")) {
    throw new WorkerError("INVALID_INPUT", "Material generation is only available for educator roles");
  }
  if (input.evidence) {
    const base = transport;
    const evidence = { role: 'user' as const, content: renderEvidenceBlock(input.evidence) };
    const grounded = (messages: ChatMessage[]) => [...messages.slice(0, -1), evidence, ...messages.slice(-1)];
    transport = {
      complete: (model, messages, options) => base.complete(model, grounded(messages), options),
      stream: (model, messages, options) => base.stream(model, grounded(messages), options),
    };
  }
  const phase = getTutorConversationPhase(input.messageCount);
  const phaseParams = getTutorPhaseParameters(phase);
  if (isTwoPassLessonPlan(input.lessonPlanConfig)) {
    const outlinePolicy: ModelPolicy = { ...policy, maxTokens: Math.min(policy.maxTokens, 800), temperature: 0.7 };
    if (input.prompts && (!input.prompts.outline || !input.prompts.final)) throw new WorkerError('INVALID_INPUT', 'Two-pass material prompts are incomplete');
    if (input.prompts?.final) renderPlatformTemplate(input.prompts.final, 'seniorEducator.generate-material.final', { outline: '' });
    let outline: string;
    try {
      const outcome = await chatWithFallback(
        transport,
        outlinePolicy,
        input.prompts?.outline ? platformMessages(input.prompts.outline, 'seniorEducator.generate-material.outline') : [{ role: 'user', content: `Create a STRUCTURED OUTLINE from these course facts: ${JSON.stringify(input.course)}` }],
        meter,
      );
      outline = outcome.text;
    } catch (err) {
      yield { type: "started", requestId: input.requestId, executionId: input.executionId };
      yield {
        type: "failed",
        error: {
          code: err instanceof WorkerError ? err.code : 'DOWNSTREAM_TIMEOUT',
          message: err instanceof Error ? err.message.slice(0, 500) : "Outline generation failed",
          requestId: input.requestId,
          retryable: !(err instanceof WorkerError) || err.code === 'DOWNSTREAM_TIMEOUT' || err.code === 'DEPENDENCY_UNAVAILABLE',
        },
      };
      return;
    }
    const finalPolicy: ModelPolicy = { ...policy, maxTokens: Math.min(policy.maxTokens, 2000), temperature: 0.7 };
    yield* streamMessages(
      transport,
      finalPolicy,
      meter,
      input.prompts?.final ? renderPlatformTemplate(input.prompts.final, 'seniorEducator.generate-material.final', { outline }) : [{ role: 'user', content: `Create the final lesson plan grounded in this outline:\n${outline}\nCourse facts: ${JSON.stringify(input.course)}` }],
      input,
    );
    return;
  }
  const singlePolicy: ModelPolicy = { ...policy, maxTokens: Math.min(policy.maxTokens, 2000), temperature: phaseParams.temperature };
  if (input.prompts && !input.prompts.single) throw new WorkerError('INVALID_INPUT', 'Single-pass material prompt is missing');
  const supplied = input.prompts?.single ? platformMessages(input.prompts.single, 'seniorEducator.generate-material') : null;
  if (input.prompts?.single && input.prompts.single.user !== input.message) throw new WorkerError('INVALID_INPUT', 'Material prompt message does not match');
  const messages: ChatMessage[] = [
    {
      role: "system",
      content: supplied?.find(item => item.role === 'system')?.content ?? buildEducatorSystemPrompt(input.course, input.worksheetConfig, input.lessonPlanConfig),
    },
    ...input.history.slice(-6).map((m) => ({ role: m.role, content: m.content }) as ChatMessage),
    { role: "user", content: input.message } as ChatMessage,
  ];
  yield* streamMessages(transport, singlePolicy, meter, messages, input);
}

export function toEducatorMaterialInput(input: EducatorMaterialInput): Omit<EducatorMaterialTurnInput, "requestId" | "executionId"> {
  return {
    conversationId: input.conversationId,
    message: input.message,
    history: input.history,
    course: input.course,
    userRole: input.userRole,
    messageCount: input.messageCount,
    worksheetConfig: input.worksheetConfig,
    lessonPlanConfig: input.lessonPlanConfig,
    prompts: input.prompts,
  };
}
