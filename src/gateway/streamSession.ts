import type { ChatEvent, OrchestratorEvent } from "@rareminds-eym/ai-protocol";

export interface StreamTerminal {
  outcome: "completed" | "failed" | "cancelled";
  usage: { inputTokens: number | null; outputTokens: number | null } | null;
}

type StreamEvent = ChatEvent | OrchestratorEvent;

/**
 * Frames agent event iterables as SSE. Exactly one terminal event per
 * stream; cancellation propagates to the generator. Terminal accounting
 * runs via `onTerminal` exactly once. Persona chat events and front-door
 * events share terminal type names, so one framer serves both contracts —
 * each contract's event shapes stay defined in ai-protocol.
 */
export function toSseResponse(
  events: AsyncIterable<StreamEvent>,
  onTerminal: (terminal: StreamTerminal) => void | Promise<void>,
): Response {
  let settled = false;
  // Settlement is awaited, not fire-and-forget: the stream stays open until
  // terminal accounting lands, so a client that reads to close observes
  // fully settled state. Exactly-once via the `settled` flag.
  const settle = (terminal: StreamTerminal): Promise<void> => {
    if (settled) return Promise.resolve();
    settled = true;
    return Promise.resolve(onTerminal(terminal));
  };

  const stream = new ReadableStream<string>({
    async start(controller) {
      const encode = async (event: StreamEvent): Promise<boolean> => {
        controller.enqueue(`data: ${JSON.stringify(event)}\n\n`);
        if (event.type === "completed") {
          await settle({ outcome: "completed", usage: null });
          return true;
        }
        if (event.type === "failed" || event.type === "partial") {
          await settle({ outcome: "failed", usage: null });
          return true;
        }
        return false;
      };
      try {
        for await (const event of events) {
          if (await encode(event)) {
            controller.close();
            return;
          }
        }
        await encode({ type: 'failed', error: { code: 'INTERNAL_ERROR', message: 'Stream ended without a terminal event', requestId: '', retryable: false } });
        controller.close();
      } catch {
        try {
          controller.enqueue(
            `data: ${JSON.stringify({ type: "failed", error: { code: "INTERNAL_ERROR", message: "Stream interrupted", requestId: "", retryable: false } })}\n\n`,
          );
        } catch {
          // Client gone; terminal already recorded below.
        }
        await settle({ outcome: "failed", usage: null });
        controller.close();
      }
    },
    cancel() {
      return settle({ outcome: "cancelled", usage: null });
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
