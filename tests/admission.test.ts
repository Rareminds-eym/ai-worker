import { describe, expect, it } from "vitest";
import { admitCareerChat } from "../src/gateway/admission.js";
import { finalizeExecution } from "../src/gateway/finalizeExecution.js";
import { signAssertion } from "../src/security/executionAuth.js";
import { WorkerError } from "../src/gateway/errors.js";
import { fakeCredit, fakeStores } from "./fakes.js";

const SECRET = "admission-secret-min-32-chars-00!";
const BASE_CLAIMS = {
  issuer: "skillpassport",
  audience: "ai-api",
  action: "careerTalentStrategist.chat",
  userId: "u-9",
  product: "skillpassport",
  entitlements: ["career_ai"],
  issuedAt: 1_700_000_000_000,
  expiresAt: 1_700_000_060_000,
};

function body(assertion: string, overrides: Record<string, unknown> = {}) {
  return {
    contractVersion: "1",
    requestId: "r-adm",
    operationId: "op-adm",
    executionAssertion: assertion,
    actor: { actorId: "u-9", product: "skillpassport" },
    feature: "chat",
    input: { conversationId: "123e4567-e89b-12d3-a456-426614174000", message: "hello" },
    ...overrides,
  };
}

const deps = (stores: ReturnType<typeof fakeStores>, credit = fakeCredit()) => ({
  execStore: stores.exec,
  budgetStore: stores.budget,
  rateStore: stores.rate,
  assertSecret: SECRET,
  newExecutionId: (() => {
    let n = 0;
    return () => `exec-${(n += 1)}`;
  })(),
  nowMs: () => 1_700_000_010_000,
  credit,
});

describe("admission", () => {
  it("admits a valid call and reserves budget", async () => {
    const assertion = await signAssertion(SECRET, BASE_CLAIMS);
    const admission = await admitCareerChat(deps(fakeStores()), body(assertion));
    expect(admission.duplicate).toBe(false);
    expect(admission.executionId).toBe("exec-1");
    expect(admission.budgetCapTokens).toBe(4000);
  });

  it("denies tampered assertions, wrong actions and missing entitlements", async () => {
    const good = await signAssertion(SECRET, BASE_CLAIMS);
    const tampered = good.slice(0, -2) + (good.endsWith("AA") ? "BB" : "AA");
    await expect(admitCareerChat(deps(fakeStores()), body(tampered))).rejects.toMatchObject({
      code: "UNAUTHORIZED",
    });
    const wrongAction = await signAssertion(SECRET, { ...BASE_CLAIMS, action: "other.thing" });
    await expect(admitCareerChat(deps(fakeStores()), body(wrongAction))).rejects.toMatchObject({
      code: "UNAUTHORIZED",
    });
    const noEnt = await signAssertion(SECRET, { ...BASE_CLAIMS, entitlements: [] });
    await expect(admitCareerChat(deps(fakeStores()), body(noEnt))).rejects.toMatchObject({
      code: "FEATURE_ACCESS_DENIED",
    });
  });

  it("denies unknown features and returns duplicates without new spend", async () => {    const assertion = await signAssertion(SECRET, BASE_CLAIMS);
    await expect(
      admitCareerChat(deps(fakeStores()), body(assertion, { feature: "free-form", input: {} })),
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });

    const stores = fakeStores();
    const d = deps(stores);
    const first = await admitCareerChat(d, body(assertion));
    expect(first.duplicate).toBe(false);
    const second = await admitCareerChat(deps(stores), body(assertion));
    expect(second.duplicate).toBe(true);
    expect(second.executionId).toBe(first.executionId);
  });

  it("denies the removed role-overview feature as unknown", async () => {
    const assertion = await signAssertion(SECRET, { ...BASE_CLAIMS, action: "careerTalentStrategist.role-overview" });
    await expect(
      admitCareerChat(
        deps(fakeStores()),
        body(assertion, { feature: "role-overview", input: { roleName: "Nurse", clusterTitle: "Care" } }),
      ),
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });
  });

  it("rejects reused operation ids with changed requests", async () => {
    const assertion = await signAssertion(SECRET, BASE_CLAIMS);
    const stores = fakeStores();
    const d = deps(stores);
    const first = await admitCareerChat(d, body(assertion));
    expect(first.duplicate).toBe(false);
    // Same operation, different message: conflict, never the old execution.
    await expect(
      admitCareerChat(
        deps(stores),
        body(assertion, {
          input: { conversationId: "123e4567-e89b-12d3-a456-426614174000", message: "different" },
        }),
      ),
    ).rejects.toMatchObject({ code: "IDEMPOTENCY_CONFLICT" });
    // Same operation, different actor: conflict (no cross-user collisions).
    const otherAssertion = await signAssertion(SECRET, { ...BASE_CLAIMS, userId: "u-other" });
    await expect(
      admitCareerChat(
        deps(stores),
        body(otherAssertion, { actor: { actorId: "u-other", product: "skillpassport" } }),
      ),
    ).rejects.toMatchObject({ code: "IDEMPOTENCY_CONFLICT" });
    // Identical retry still deduplicates.
    const retry = await admitCareerChat(deps(stores), body(assertion));
    expect(retry.duplicate).toBe(true);
    expect(retry.executionId).toBe(first.executionId);
  });

  it("binds executions to their owner and enforces the issuer allowlist", async () => {
    const assertion = await signAssertion(SECRET, BASE_CLAIMS);
    const stores = fakeStores();
    const admission = await admitCareerChat(deps(stores), body(assertion));
    const rec = await stores.exec.getExecution(admission.executionId);
    expect(rec).toMatchObject({
      userId: "u-9",
      product: "skillpassport",
      action: "careerTalentStrategist.chat",
    });
    const badIssuer = await signAssertion(SECRET, { ...BASE_CLAIMS, issuer: "mallory" });
    await expect(admitCareerChat(deps(fakeStores()), body(badIssuer))).rejects.toMatchObject({
      code: "UNAUTHORIZED",
    });
  });

  it("finalizes settlement, terminal state and outbox exactly once per call", async () => {
    const stores = fakeStores();
    const execId = "exec-9";
    await stores.exec.createExecution(execId, 1);
    await stores.budget.reserve(execId, 100, 100);
    await finalizeExecution(
      { execStore: stores.exec, budgetStore: stores.budget, nowMs: () => 2 },
      execId,
      {
        state: "completed",
        usage: { inputTokens: 30, outputTokens: 12, attempts: 1 },
        requestId: "r-9",
        traceId: "t-9",
      },
    );
    const rec = await stores.exec.getExecution(execId);
    expect(rec?.state).toBe("completed");
  });

  it("ignores repeat finalization without a second outbox row", async () => {
    const stores = fakeStores();
    const execId = "exec-repeat";
    await stores.exec.createExecution(execId, 1);
    await stores.budget.reserve(execId, 100, 100);
    const deps = { execStore: stores.exec, budgetStore: stores.budget, nowMs: () => 2 };
    const outcome = {
      state: "completed" as const,
      usage: { inputTokens: 10, outputTokens: 5, attempts: 1 },
      requestId: "r-r",
      traceId: "t-r",
    };
    expect(await finalizeExecution(deps, execId, outcome)).toBe(true);
    expect(await finalizeExecution(deps, execId, outcome)).toBe(false);
    expect(await stores.exec.listUndelivered(100)).toHaveLength(1);
  });

  it("rate-limits a single caller after the policy allowance", async () => {
    const assertion = await signAssertion(SECRET, BASE_CLAIMS);
    const stores = fakeStores();
    const d = deps(stores);
    for (let i = 0; i < 60; i++) {
      const admitted = await admitCareerChat(
        d,
        body(assertion, { operationId: `op-rate-${i}`, requestId: `r-rate-${i}` }),
      );
      expect(admitted.duplicate).toBe(false);
    }
    await expect(
      admitCareerChat(d, body(assertion, { operationId: "op-rate-60", requestId: "r-rate-60" })),
    ).rejects.toMatchObject({ code: "RATE_LIMIT_EXCEEDED" });
  });

  it("surfaces worker errors with codes", () => {
    expect(new WorkerError("INVALID_INPUT", "x").code).toBe("INVALID_INPUT");
  });
});

describe("credit gate", () => {
  const CONV = "123e4567-e89b-12d3-a456-426614174000";

  it("fails closed without a credit binding", async () => {
    const assertion = await signAssertion(SECRET, BASE_CLAIMS);
    const d = { ...deps(fakeStores()), credit: undefined };
    await expect(admitCareerChat(d, body(assertion))).rejects.toMatchObject({
      code: "DEPENDENCY_UNAVAILABLE",
    });
  });

  it("denies exhausted turns with typed error and terminal execution", async () => {
    const credit = fakeCredit({
      beginCareerOperation: async () => ({ ok: false, error: "EXHAUSTED", spent_credits: "30", granted_credits: "30" }),
    });
    const stores = fakeStores();
    await expect(admitCareerChat(deps(stores, credit), body(await signAssertion(SECRET, BASE_CLAIMS)))).rejects.toMatchObject({
      code: "AI_CREDITS_EXHAUSTED",
    });
    const rec = await stores.exec.getExecution("exec-1");
    expect(rec?.state).toBe("failed");
  });

  it("maps busy and unreachable wallet states", async () => {
    const busy = fakeCredit({ beginCareerOperation: async () => ({ ok: false, error: "IN_PROGRESS", active_operation_id: "op-old" }) });
    await expect(admitCareerChat(deps(fakeStores(), busy), body(await signAssertion(SECRET, BASE_CLAIMS)))).rejects.toMatchObject({
      code: "AI_REQUEST_IN_PROGRESS",
    });
    const down = fakeCredit({ beginCareerOperation: async () => { throw new Error("socket hang up"); } });
    await expect(admitCareerChat(deps(fakeStores(), down), body(await signAssertion(SECRET, BASE_CLAIMS)))).rejects.toMatchObject({
      code: "DEPENDENCY_UNAVAILABLE",
    });
  });

  it("enforces assertion turn binding when present, ignores when absent", async () => {
    const bound = await signAssertion(SECRET, {
      ...BASE_CLAIMS, sessionId: CONV, operationId: "op-adm", workerInputHash: "a".repeat(64),
    });
    // Absent input hash vs bound claim: deny.
    await expect(admitCareerChat(deps(fakeStores()), body(bound))).rejects.toMatchObject({
      code: "INVALID_INPUT",
    });
    // Wrong session: deny.
    const wrongSession = await signAssertion(SECRET, { ...BASE_CLAIMS, sessionId: "00000000-0000-0000-0000-000000000000" });
    await expect(admitCareerChat(deps(fakeStores()), body(wrongSession))).rejects.toMatchObject({
      code: "UNAUTHORIZED",
    });
    // Matching binding: admit with credit context.
    const stores = fakeStores();
    const admission = await admitCareerChat(
      deps(stores),
      body(bound, { input: { conversationId: CONV, message: "hello", workerInputHash: "a".repeat(64) } }),
    );
    expect(admission.duplicate).toBe(false);
    expect(admission.credit).toMatchObject({ accountId: "acct-1", operationRecordId: "oprec-1", sessionId: CONV });
  });

  it("replays call begin for duplicate roots without new inference state", async () => {
    const credit = fakeCredit();
    const stores = fakeStores();
    const d = deps(stores, credit);
    const assertion = await signAssertion(SECRET, BASE_CLAIMS);
    const first = await admitCareerChat(d, body(assertion));
    const second = await admitCareerChat(deps(stores, credit), body(assertion));
    expect(second.duplicate).toBe(true);
    expect(second.executionId).toBe(first.executionId);
    expect(credit.calls.begin).toBe(2);
  });
});
