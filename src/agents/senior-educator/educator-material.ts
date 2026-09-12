import type {
  ChatEvent,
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
} from "./prompts/skillpassport/tutor-chat-v1.js";
import { buildWorksheetPrompt } from "./prompts/skillpassport/worksheet-prompts-v1.js";
import { buildLessonPlanPrompt } from "./prompts/skillpassport/lesson-plan-prompts-v1.js";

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
  if (lessonPlanConfig) return buildLessonPlanPrompt(lessonPlanConfig, course);
  if (worksheetConfig) return buildWorksheetPrompt(worksheetConfig, course);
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
        code: "DOWNSTREAM_TIMEOUT",
        message: err instanceof Error ? err.message.slice(0, 500) : "Generation failed",
        requestId: input.requestId,
        retryable: true,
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
 * Single model (gpt-4o-mini, source parity). Educator gating, the 2-use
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
  const phase = getTutorConversationPhase(input.messageCount);
  const phaseParams = getTutorPhaseParameters(phase);
  if (isTwoPassLessonPlan(input.lessonPlanConfig)) {
    const config = input.lessonPlanConfig as LessonPlanConfig;
    const outlinePolicy: ModelPolicy = { ...policy, maxTokens: 800, temperature: 0.7 };
    let outline: string;
    try {
      const outcome = await chatWithFallback(
        transport,
        outlinePolicy,
        [{ role: "user", content: buildLessonPlanPrompt(config, input.course, true) }],
        meter,
      );
      outline = outcome.text;
    } catch (err) {
      yield { type: "started", requestId: input.requestId, executionId: input.executionId };
      yield {
        type: "failed",
        error: {
          code: "DOWNSTREAM_TIMEOUT",
          message: err instanceof Error ? err.message.slice(0, 500) : "Outline generation failed",
          requestId: input.requestId,
          retryable: true,
        },
      };
      return;
    }
    const finalPolicy: ModelPolicy = { ...policy, maxTokens: 2000, temperature: 0.7 };
    yield* streamMessages(
      transport,
      finalPolicy,
      meter,
      [{ role: "user", content: buildLessonPlanPrompt(config, input.course, true, outline) }],
      input,
    );
    return;
  }
  const singlePolicy: ModelPolicy = { ...policy, maxTokens: 2000, temperature: phaseParams.temperature };
  const messages: ChatMessage[] = [
    {
      role: "system",
      content: buildEducatorSystemPrompt(input.course, input.worksheetConfig, input.lessonPlanConfig),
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
  };
}
