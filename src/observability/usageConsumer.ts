import { WorkerError } from "../gateway/errors.js";
import type { IExecutionStore } from "../services/stores.js";

export interface UsageMessage {
  outboxId: number;
  executionId: string;
}

export interface ConsumerDeps {
  execStore: IExecutionStore;
  nowMs: () => number;
}

function parseMessage(raw: unknown): UsageMessage {
  const msg = raw as Partial<UsageMessage>;
  if (!msg || typeof msg.outboxId !== "number" || typeof msg.executionId !== "string" || !msg.executionId) {
    throw new WorkerError("INVALID_INPUT", "Malformed usage message");
  }
  return { outboxId: msg.outboxId, executionId: msg.executionId };
}

/**
 * Queue consumer: persist the outbox event exactly once per execution, then
 * mark the outbox row delivered. Throws on unexpected failures so the
 * message retries into the DLQ; malformed messages also throw (poison after
 * max retries lands in DLQ for inspection, never silently dropped).
 */
export async function handleUsageBatch(
  deps: ConsumerDeps,
  messages: Array<{ body: unknown; ack: () => void }>,
): Promise<void> {
  for (const message of messages) {
    const parsed = parseMessage(message.body);
    const row = await deps.execStore.getOutbox(parsed.outboxId);
    if (!row || row.execution_id !== parsed.executionId) {
      throw new WorkerError("INVALID_INPUT", "Usage message references unknown outbox row");
    }
    await deps.execStore.recordUsage(parsed.executionId, row.event, deps.nowMs());
    await deps.execStore.markDelivered(parsed.outboxId);
    message.ack();
  }
}
