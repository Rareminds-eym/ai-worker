import type { ChatEvent, ContextBundle } from "@rareminds-eym/ai-protocol";
import { WorkerError } from "../../gateway/errors.js";
import type { Meter, ModelPolicy, ModelTransport } from "../../integrations/llm/client.js";
import type { CreditFallbackGate } from "../../integrations/llm/runner.js";
import { streamWithFallback } from "../../integrations/llm/runner.js";
import { buildCareerChatMessages } from "./prompts/v1.js";

export interface ChatTurnInput {
  conversationId: string;
  message: string;
  requestId: string;
  executionId: string;
  /** Pages-assembled context (protocol 0.24.0, optional). Absent → bare prompt. */
  system?: string;
  history?: Array<{ role: "user" | "assistant"; content: string }>;
  /**
   * Evidence prepared by the Context Specialist for this turn. When
   * present, facts are composed separately from canonical platform instructions.
   */
  evidence?: ContextBundle;
}

/**
 * Thin career runner: prompt assembly, one streamed model call, protocol
 * framing. No tools, no delegation, no database in v1.
 */
export async function* runChatTurn(
  transport: ModelTransport,
  policy: ModelPolicy,
  meter: Meter,
  input: ChatTurnInput,
  creditGate?: CreditFallbackGate,
): AsyncIterable<ChatEvent> {
  yield { type: "started", requestId: input.requestId, executionId: input.executionId };
  let sequence = 0;
  try {
    for await (const chunk of streamWithFallback(
      transport,
      policy,
      buildCareerChatMessages(input.message, {
        system: input.system,
        history: input.history,
        ...(input.evidence ? { evidence: input.evidence } : {}),
      }),
      meter,
      creditGate,
    )) {
      if (chunk.text) {
        yield { type: "delta", sequence: sequence++, text: chunk.text };
      }
      if (chunk.done) break;
    }
    yield { type: "completed", executionId: input.executionId, outcome: "answered" };
  } catch (err) {
    // Credit gate denials keep their typed codes (non-retryable); everything
    // else stays a retryable downstream failure as before.
    if (
      err instanceof WorkerError &&
      (err.code === "AI_CREDITS_EXHAUSTED" ||
        err.code === "AI_REQUEST_IN_PROGRESS" ||
        err.code === "AI_CREDITS_PENDING")
    ) {
      yield {
        type: "failed",
        error: {
          code: err.code,
          message: err.message.slice(0, 500),
          requestId: input.requestId,
          retryable: false,
        },
      };
      return;
    }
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
