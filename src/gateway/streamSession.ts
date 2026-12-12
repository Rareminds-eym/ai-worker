import type { ChatEvent } from "@rareminds-eym/ai-protocol";

export interface StreamTerminal {
  outcome: "completed" | "failed" | "cancelled";
  usage: { inputTokens: number | null; outputTokens: number | null } | null;
}

type StreamEvent = ChatEvent;

/** Frames generic execution events as SSE and settles once at the terminal event. */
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
        if (event.type === "failed") {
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
