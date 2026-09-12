import type { ChatEvent } from "@rareminds-eym/ai-protocol";
import type { Meter, ModelPolicy, ModelTransport } from "../../integrations/llm/client.js";
import { streamWithFallback } from "../../integrations/llm/runner.js";
import { buildCareerChatMessages } from "./prompts/skillpassport/v1.js";

export interface ChatTurnInput {
  conversationId: string;
  message: string;
  requestId: string;
  executionId: string;
  /** Pages-assembled context (protocol 0.24.0, optional). Absent → bare prompt. */
  system?: string;
  history?: Array<{ role: "user" | "assistant"; content: string }>;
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
): AsyncIterable<ChatEvent> {
  yield { type: "started", requestId: input.requestId, executionId: input.executionId };
  let sequence = 0;
  try {
    for await (const chunk of streamWithFallback(
      transport,
      policy,
      buildCareerChatMessages(input.message, { system: input.system, history: input.history }),
      meter,
    )) {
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
