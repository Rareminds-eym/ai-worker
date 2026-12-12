import { describe, expect, it } from "vitest";
import { WorkerError, toHttpStatus } from "@/gateway/errors.js";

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
