import { describe, expect, it } from "vitest";
import { WorkerError, toHttpStatus } from "../src/gateway/errors.js";
import { validateCareerRequest } from "../src/gateway/validate.js";

const envelope = {
  contractVersion: "1",
  requestId: "r-1",
  operationId: "op-1",
  executionAssertion: "assert",
  actor: { actorId: "u-1", product: "skillpassport" },
} as const;

describe("worker error codes", () => {
  it("maps codes to semantic HTTP statuses", () => {
    expect(toHttpStatus("INVALID_INPUT")).toBe(400);
    expect(toHttpStatus("UNAUTHORIZED")).toBe(401);
    expect(toHttpStatus("FEATURE_ACCESS_DENIED")).toBe(403);
    expect(toHttpStatus("RATE_LIMIT_EXCEEDED")).toBe(429);
    expect(toHttpStatus("IDEMPOTENCY_CONFLICT")).toBe(409);
    expect(toHttpStatus("DOWNSTREAM_TIMEOUT")).toBe(504);
    expect(toHttpStatus("INTERNAL_ERROR")).toBe(500);
  });

  it("serializes to a CODE: prefix and parses back without stacks", () => {
    const err = new WorkerError("BUDGET_EXCEEDED", "cap reached");
    const prefix = err.toPrefix();
    expect(prefix).toBe("BUDGET_EXCEEDED: cap reached");
    expect(prefix).not.toContain("at ");
    const back = WorkerError.fromPrefix(prefix);
    expect(back.code).toBe("BUDGET_EXCEEDED");
    expect(WorkerError.fromPrefix("garbage").code).toBe("INTERNAL_ERROR");
    expect(WorkerError.fromPrefix("MADE_UP: x").code).toBe("INTERNAL_ERROR");
  });
});

describe("career request validation", () => {
  it("accepts a known feature and denies unknown ones pre-spend", () => {
    const ok = validateCareerRequest({
      ...envelope,
      feature: "chat",
      input: { conversationId: "123e4567-e89b-12d3-a456-426614174000", message: "hi" },
    });
    expect(ok.feature).toBe("chat");
    expect(() =>
      validateCareerRequest({ ...envelope, feature: "free-form", input: {} }),
    ).toThrowError(WorkerError);
    try {
      validateCareerRequest({ ...envelope, feature: "free-form", input: {} });
      expect.unreachable();
    } catch (err) {
      expect((err as WorkerError).code).toBe("INVALID_INPUT");
    }
  });
});
