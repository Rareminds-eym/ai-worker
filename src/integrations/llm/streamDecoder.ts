import type { ModelUsage } from "@/integrations/llm/client.js";

export interface DecodedChunk {
  finishReason?: string;
  text?: string;
  done: boolean;
  usage: ModelUsage | null;
}

/**
 * Frames raw SSE bytes into text deltas. Never assumes one network chunk
 * equals one event: buffers partial lines across feed() calls.
 */
export class SseDecoder {
  private buffer = "";
  private done = false;

  feed(bytes: string): DecodedChunk[] {
    if (this.done) return [];
    this.buffer += bytes;
    const out: DecodedChunk[] = [];
    let idx: number;
    while ((idx = this.buffer.indexOf("\n")) >= 0) {
      const line = this.buffer.slice(0, idx).trimEnd();
      this.buffer = this.buffer.slice(idx + 1);
      if (!line.startsWith("data:")) continue;
      const payload = line.slice(5).trim();
      if (payload === "[DONE]") {
        this.done = true;
        out.push({ done: true, usage: null });
        break;
      }
      try {
        const json = JSON.parse(payload) as {
          choices?: Array<{ delta?: { content?: string }; message?: { content?: string }; finish_reason?: string }>;
          usage?: { prompt_tokens?: number; completion_tokens?: number };
        };
        const text = json.choices?.[0]?.delta?.content ?? json.choices?.[0]?.message?.content ?? "";
        const usage =
          json.usage != null
            ? {
                inputTokens: json.usage.prompt_tokens ?? null,
                outputTokens: json.usage.completion_tokens ?? null,
              }
            : null;
        const finishReason = json.choices?.[0]?.finish_reason;
        if (!text && usage == null && !finishReason) continue;
        out.push({ text: text || undefined, done: false, usage, ...(finishReason ? { finishReason } : {}) });
      } catch {
        // Malformed line: skip, keep framing intact.
      }
    }
    return out;
  }

  get finished(): boolean {
    return this.done;
  }
}
