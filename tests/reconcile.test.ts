import { describe, expect, it } from "vitest";
import { reconcile } from "../src/services/reconciliation.js";
import { fakeStores } from "./fakes.js";

describe("reconciler", () => {
  it("redelivers undelivered outbox rows without duplicating usage", async () => {
    const stores = fakeStores();
    await stores.exec.createExecution("e-r", 100);
    const id = await stores.exec.outboxAppend("e-r", JSON.stringify({ state: "completed" }));
    const sent: Array<{ outboxId: number; executionId: string }> = [];
    const alerts: unknown[] = [];
    const report = await reconcile(
      {
        execStore: stores.exec,
        sendUsage: async (m) => {
          sent.push(m);
        },
        nowMs: () => 200,
        onAlert: (a) => alerts.push(a),
      },
      { batchLimit: 10, stuckAfterMs: 60000 },
    );
    expect(sent).toEqual([{ outboxId: id, executionId: "e-r" }]);
    expect(report.redelivered).toBe(1);
    expect(report.stuck).toEqual([]);
    expect(alerts).toEqual([]);
  });

  it("alerts stuck executions without mutating them", async () => {
    const stores = fakeStores();
    await stores.exec.createExecution("e-old", 100);
    await stores.exec.createExecution("e-fresh", 9000);
    const alerts: Array<{ kind: string; detail: string }> = [];
    const report = await reconcile(
      {
        execStore: stores.exec,
        sendUsage: async () => undefined,
        nowMs: () => 10000,
        onAlert: (a) => alerts.push(a),
      },
      { batchLimit: 10, stuckAfterMs: 5000 },
    );
    expect(report.stuck.map((s) => s.executionId)).toEqual(["e-old"]);
    expect(alerts.map((a) => a.kind)).toEqual(["stuck-execution"]);
    const rec = await stores.exec.getExecution("e-old");
    expect(rec?.state).toBe("running");
  });

  it("records send failures as alerts and continues the batch", async () => {
    const stores = fakeStores();
    await stores.exec.createExecution("e-f", 100);
    await stores.exec.outboxAppend("e-f", "{}");
    const alerts: Array<{ kind: string }> = [];
    const report = await reconcile(
      {
        execStore: stores.exec,
        sendUsage: async () => {
          throw new Error("queue down");
        },
        nowMs: () => 200,
        onAlert: (a) => alerts.push(a as { kind: string }),
      },
      { batchLimit: 10, stuckAfterMs: 60000 },
    );
    expect(report.redelivered).toBe(0);
    expect(alerts.map((a) => a.kind)).toEqual(["usage-resend-failed"]);
  });
});
