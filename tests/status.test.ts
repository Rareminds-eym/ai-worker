import { describe, expect, it } from "vitest";
import { cancelExecution, getStatus } from "../src/gateway/status.js";
import { WorkerError } from "../src/gateway/errors.js";
import { fakeStores } from "./fakes.js";

const deps = (stores: ReturnType<typeof fakeStores>) => ({
  execStore: stores.exec,
  nowMs: () => 7,
});

const OWNER = { userId: "u-1", product: "skillpassport" };
const STRANGER = { userId: "u-9", product: "skillpassport" };

describe("execution status", () => {
  it('does not expose private video replay output through generic status or cancel', async () => {
    const stores = fakeStores();
    await stores.exec.createExecution('video', 1, { ...OWNER, action: 'orchestration.assist' });
    await stores.exec.setTerminal('video', 'completed', JSON.stringify({ kind: 'video-replay-v1', result: 'private output' }), 2);
    expect((await getStatus(deps(stores), 'video', OWNER)).result).toBeNull();
    expect((await cancelExecution(deps(stores), 'video', OWNER)).result).toBeNull();
  });
  it("reads owned running executions and denies unknown ones", async () => {
    const stores = fakeStores();
    await stores.exec.createExecution("e-1", 1, { ...OWNER, action: "careerTalentStrategist.chat" });
    const status = await getStatus(deps(stores), "e-1", OWNER);
    expect(status).toMatchObject({ executionId: "e-1", state: "running" });
    await expect(getStatus(deps(stores), "missing", OWNER)).rejects.toMatchObject({ code: "INVALID_INPUT" });
    await expect(getStatus(deps(stores), "")).rejects.toBeInstanceOf(WorkerError);
  });

  it("denies cross-owner reads without probing existence", async () => {
    const stores = fakeStores();
    await stores.exec.createExecution("e-1", 1, { ...OWNER, action: "careerTalentStrategist.chat" });
    await expect(getStatus(deps(stores), "e-1", STRANGER)).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    await expect(getStatus(deps(stores), "e-1", { userId: "u-1", product: "lte" })).rejects.toMatchObject({
      code: "UNAUTHORIZED",
    });
  });
});

describe("cancel execution", () => {
  it("retries wallet cancellation after a lost acknowledgement without cancelling another user", async () => {
    const stores = fakeStores();
    await stores.exec.createExecution("cancel-credit", 1, {...OWNER, action: "careerTalentStrategist.chat"});
    let calls = 0;
    const creditDeps = {...deps(stores), cancelCredit: async (executionId: string, userId: string) => {
      expect(executionId).toBe("cancel-credit"); expect(userId).toBe(OWNER.userId);
      if (++calls === 1) throw new Error("lost acknowledgement");
    }};
    await expect(cancelExecution(creditDeps, "cancel-credit", STRANGER)).rejects.toMatchObject({code: "UNAUTHORIZED"});
    expect(calls).toBe(0);
    await expect(cancelExecution(creditDeps, "cancel-credit", OWNER)).rejects.toThrow("lost acknowledgement");
    expect((await cancelExecution(creditDeps, "cancel-credit", OWNER)).state).toBe("cancelled");
    expect(calls).toBe(2);
    expect(await stores.exec.listUndelivered(10)).toHaveLength(1);
  });

  it("cancels owned running executions and leaves terminal ones untouched", async () => {
    const stores = fakeStores();
    await stores.exec.createExecution("e-run", 1, { ...OWNER, action: "careerTalentStrategist.chat" });
    const cancelled = await cancelExecution(deps(stores), "e-run", OWNER);
    expect(cancelled.state).toBe("cancelled");
    const again = await cancelExecution(deps(stores), "e-run", OWNER);
    expect(again.state).toBe("cancelled");
    await expect(cancelExecution(deps(stores), "missing", OWNER)).rejects.toMatchObject({
      code: "INVALID_INPUT",
    });
  });

  it("denies cross-owner cancellation", async () => {
    const stores = fakeStores();
    await stores.exec.createExecution("e-run", 1, { ...OWNER, action: "careerTalentStrategist.chat" });
    await expect(cancelExecution(deps(stores), "e-run", STRANGER)).rejects.toMatchObject({
      code: "UNAUTHORIZED",
    });
    // Still running: the denied cancel changed nothing.
    const status = await getStatus(deps(stores), "e-run", OWNER);
    expect(status.state).toBe("running");
  });

  it("lets cancellation win over a late completion", async () => {
    const { finalizeExecution } = await import("../src/gateway/finalizeExecution.js");
    const stores = fakeStores();
    await stores.exec.createExecution("e-race", 1, { ...OWNER, action: "careerTalentStrategist.chat" });
    await stores.budget.reserve("e-race", 100, 100);
    await cancelExecution(deps(stores), "e-race", OWNER);
    await finalizeExecution(
      { execStore: stores.exec, budgetStore: stores.budget, nowMs: () => 3 },
      "e-race",
      { state: "completed", usage: { inputTokens: 5, outputTokens: 5, attempts: 1 }, requestId: "r", traceId: "t" },
    );
    const status = await getStatus(deps(stores), "e-race", OWNER);
    expect(status.state).toBe("cancelled");
    // Exactly one outbox row (the cancel); the late completion appended none.
    expect(await stores.exec.listUndelivered(100)).toHaveLength(1);
  });
});
