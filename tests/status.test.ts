import { describe, expect, it } from "vitest";
import { cancelExecution, getStatus } from "../src/gateway/status.js";
import { WorkerError } from "../src/gateway/errors.js";
import { fakeStores } from "./fakes.js";

const deps = (stores: ReturnType<typeof fakeStores>) => ({
  execStore: stores.exec,
  nowMs: () => 7,
});

describe("execution status", () => {
  it("reads running executions and denies unknown ones", async () => {
    const stores = fakeStores();
    await stores.exec.createExecution("e-1", 1);
    const status = await getStatus(deps(stores), "e-1");
    expect(status).toMatchObject({ executionId: "e-1", state: "running" });
    await expect(getStatus(deps(stores), "missing")).rejects.toMatchObject({ code: "INVALID_INPUT" });
    await expect(getStatus(deps(stores), "")).rejects.toBeInstanceOf(WorkerError);
  });
});

describe("cancel execution", () => {
  it("cancels running executions and leaves terminal ones untouched", async () => {
    const stores = fakeStores();
    await stores.exec.createExecution("e-run", 1);
    const cancelled = await cancelExecution(deps(stores), "e-run");
    expect(cancelled.state).toBe("cancelled");
    const again = await cancelExecution(deps(stores), "e-run");
    expect(again.state).toBe("cancelled");
    await expect(cancelExecution(deps(stores), "missing")).rejects.toMatchObject({
      code: "INVALID_INPUT",
    });
  });
});
