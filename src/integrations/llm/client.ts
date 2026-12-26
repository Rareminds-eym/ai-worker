export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface ModelPolicy {
  models: string[];
  maxTokens: number;
  temperature: number;
  timeoutMs: number;
  /** Server-selected JSON response mode for compatible external providers. */
  responseFormat?: 'json_object';
  /** Explicit transport attempts; graph execution uses one so all retries stay visible. */
  transportAttempts?: number;
  /**
   * Model-internal thinking. Default false: all current actions are
   * instruction/JSON tasks where thinking burns the completion budget
   * (provider counts reasoning inside max_completion_tokens) and leaves
   * content null. Enable per-action only with evaluation evidence.
   */
  thinking?: boolean;
}

export interface ModelUsage {
  inputTokens: number | null;
  outputTokens: number | null;
}

export interface StreamChunk {
  text?: string;
  done?: boolean;
  usage?: ModelUsage | null;
}

/** Provider transport. Implemented by adapters; faked in tests. */
export interface ModelTransport {
  complete(model: string, messages: ChatMessage[], policy: ModelPolicy): Promise<{ text: string; usage: ModelUsage | null }>;
  stream(model: string, messages: ChatMessage[], policy: ModelPolicy): AsyncIterable<StreamChunk>;
}

export interface Meter {
  record(attempt: {
    kind: "model";
    label: string;
    inputTokens: number | null;
    outputTokens: number | null;
    latencyMs: number;
    model: string | null;
  }): void;
}
