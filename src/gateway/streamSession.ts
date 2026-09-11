import type { ChatEvent } from "@rareminds-eym/ai-protocol";

export interface StreamTerminal {
  outcome: "completed" | "failed" | "cancelled";
  usage: { inputTokens: number | null; outputTokens: number | null } | null;
}

/**
 * Frames agent event iterables as SSE. Exactly one terminal event per
 * stream; cancellation propagates to the generator. Terminal accounting
 * runs via `onTerminal` exactly once.
 */
export function toSseResponse(
  events: AsyncIterable<ChatEvent>,
  onTerminal: (terminal: StreamTerminal) => void | Promise<void>,
): Response {
  let settled = false;
  const settle = (terminal: StreamTerminal): void => {
    if (settled) return;
    settled = true;
    void Promise.resolve(onTerminal(terminal));
  };

  const stream = new ReadableStream<string>({
    async start(controller) {
      const encode = (event: ChatEvent): void => {
        controller.enqueue(`data: ${JSON.stringify(event)}\n\n`);
        if (event.type === "completed") settle({ outcome: "completed", usage: null });
        if (event.type === "failed") settle({ outcome: "failed", usage: null });
      };
      try {
        for await (const event of events) {
          encode(event);
          if (event.type === "completed" || event.type === "failed") {
            controller.close();
            return;
          }
        }
        controller.close();
      } catch {
        try {
          controller.enqueue(
            `data: ${JSON.stringify({ type: "failed", error: { code: "INTERNAL_ERROR", message: "Stream interrupted", requestId: "", retryable: false } })}\n\n`,
          );
        } catch {
          // Client gone; terminal already recorded below.
        }
        settle({ outcome: "failed", usage: null });
        controller.close();
      }
    },
    cancel() {
      settle({ outcome: "cancelled", usage: null });
    },
  });

  return new Response(stream.pipeThrough(new TextEncoderStream()), {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-store",
      Connection: "keep-alive",
    },
  });
}
