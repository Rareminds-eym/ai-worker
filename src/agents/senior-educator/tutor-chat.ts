import type { ContextBundle, ChatEvent, TutorChatHistoryItem, TutorCourseContext, PlatformPrompt } from "@rareminds-eym/ai-protocol";
import { renderEvidenceBlock } from '../../context/render.js';
import type { Meter, ModelPolicy, ModelTransport } from "../../integrations/llm/client.js";
import { streamWithFallback } from "../../integrations/llm/runner.js";
import { WorkerError } from "../../gateway/errors.js";
import {
  buildTutorChatMessages,
  getTutorConversationPhase,
  getTutorPhaseParameters,
} from "./prompts/tutor-chat-v1.js";

export interface TutorChatTurnInput {
  conversationId: string;
  message: string;
  history: TutorChatHistoryItem[];
  course: TutorCourseContext;
  userRole: string;
  requestId: string;
  executionId: string;
  prompt?: PlatformPrompt;
  evidence?: ContextBundle;
}

/**
 * Thin tutor runner: role gate, phase resolution, prompt assembly, one
* streamed model call, protocol framing. GLM default with Nemotron fallback;
* phase parameters override tokens/temperature
 * within the admission ceiling. No tools, no delegation, no database.
 * Pages owns history persistence, role resolution, generation limits and the
 * legacy token/done/error adapter mapping at cutover.
 */
export async function* runTutorChatTurn(
  transport: ModelTransport,
  policy: ModelPolicy,
  meter: Meter,
  input: TutorChatTurnInput,
): AsyncIterable<ChatEvent> {
  if (input.userRole.toLowerCase().includes("educator")) {
    throw new WorkerError("INVALID_INPUT", "Tutor chat is not available for educator roles");
  }
  const phase = getTutorConversationPhase(input.history.length);
  const phaseParams = getTutorPhaseParameters(phase);
  const turnPolicy: ModelPolicy = {
    ...policy,
    maxTokens: Math.min(policy.maxTokens, phaseParams.maxTokens),
    temperature: phaseParams.temperature,
  };
  const messages = buildTutorChatMessages({
    course: input.course,
    phase,
    userRole: input.userRole,
    history: input.history,
    message: input.message,
    ...(input.prompt ? { prompt: input.prompt } : {}),
  });
  if (input.evidence) messages.splice(Math.max(0, messages.length - 1), 0, { role: 'user', content: renderEvidenceBlock(input.evidence) });
  yield { type: "started", requestId: input.requestId, executionId: input.executionId };
  let sequence = 0;
  try {
    for await (const chunk of streamWithFallback(transport, turnPolicy, messages, meter)) {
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
