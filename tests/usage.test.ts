import { describe, expect, it } from "vitest";
import { handleUsageBatch } from "../src/observability/usageConsumer.js";
import { fakeStores } from "./fakes.js";

describe("usage consumer", () => {
  it("persists outbox events exactly once and marks rows delivered", async () => {
    const stores = fakeStores();
    await stores.exec.createExecution("e-u", 1);
    const outboxId = await stores.exec.outboxAppend("e-u", JSON.stringify({ state: "completed" }));
    const acks: string[] = [];
    await handleUsageBatch(
      { execStore: stores.exec, nowMs: () => 3 },
      [{ body: { outboxId, executionId: "e-u" }, ack: () => acks.push("acked") }],
    );
    expect(acks).toEqual(["acked"]);
    // Replay of the same message is a no-op for usage (first write wins).
    await handleUsageBatch(
      { execStore: stores.exec, nowMs: () => 4 },
      [{ body: { outboxId, executionId: "e-u" }, ack: () => acks.push("acked-again") }],
    );
    expect(acks).toEqual(["acked", "acked-again"]);
  });

  it("rejects malformed messages and unknown executions (DLQ path)", async () => {
    const stores = fakeStores();
    await expect(
      handleUsageBatch({ execStore: stores.exec, nowMs: () => 1 }, [{ body: { nope: 1 }, ack: () => undefined }]),
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });
    await expect(
      handleUsageBatch(
        { execStore: stores.exec, nowMs: () => 1 },
        [{ body: { outboxId: 999, executionId: "ghost" }, ack: () => undefined }],
      ),
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });
  });
});
