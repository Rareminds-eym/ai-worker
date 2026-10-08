import { describe, expect, it } from "vitest";
import { signAssertion, verifyAssertion } from "../src/security/executionAuth.js";
import { WorkerError } from "../src/gateway/errors.js";

const SECRET = "test-secret-min-32-chars-long-000";
const OTHER = "other-secret-min-32-chars-long-00";

const base = {
  issuer: "skillpassport",
  audience: "ai-api",
  action: "careerTalentStrategist.chat",
  userId: "u-1",
  product: "skillpassport",
  entitlements: ["career_ai"],
  issuedAt: 1_700_000_000_000,
  expiresAt: 1_700_000_060_000,
};

describe("execution assertions", () => {
  it("round-trips a valid assertion", async () => {
    const token = await signAssertion(SECRET, base);
    const claims = await verifyAssertion(SECRET, token, { audience: "ai-api", nowMs: 1_700_000_010_000 });
    expect(claims.userId).toBe("u-1");
    expect(claims.entitlements).toEqual(["career_ai"]);
  });

  it("round-trips credit binding claims and rejects malformed ones", async () => {
    const bound = {
      ...base,
      sessionId: "123e4567-e89b-12d3-a456-426614174000",
      operationId: "turn-1",
      workerInputHash: "a".repeat(64),
    };
    const token = await signAssertion(SECRET, bound);
    const claims = await verifyAssertion(SECRET, token, { audience: "ai-api", nowMs: 1_700_000_010_000 });
    expect(claims.sessionId).toBe(bound.sessionId);
    expect(claims.operationId).toBe("turn-1");
    expect(claims.workerInputHash).toBe("a".repeat(64));
    const badHash = await signAssertion(SECRET, { ...bound, workerInputHash: "xyz" });
    await expect(
      verifyAssertion(SECRET, badHash, { audience: "ai-api", nowMs: 1_700_000_010_000 }),
    ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
  });

  it("denies tampered payloads, wrong secrets, audiences and expiries", async () => {
    const token = await signAssertion(SECRET, base);
    const tampered = token.slice(0, -2) + (token.endsWith("AA") ? "BB" : "AA");
    await expect(verifyAssertion(OTHER, token, { audience: "ai-api", nowMs: 1_700_000_010_000 })).rejects.toMatchObject({
      code: "UNAUTHORIZED",
    });
    await expect(verifyAssertion(SECRET, tampered, { audience: "ai-api", nowMs: 1_700_000_010_000 })).rejects.toMatchObject({
      code: "UNAUTHORIZED",
    });
    await expect(verifyAssertion(SECRET, token, { audience: "lte-api", nowMs: 1_700_000_010_000 })).rejects.toMatchObject({
      code: "UNAUTHORIZED",
    });
    await expect(verifyAssertion(SECRET, token, { audience: "ai-api", nowMs: 1_700_000_091_000 })).rejects.toMatchObject({
      code: "UNAUTHORIZED",
    });
    await expect(verifyAssertion(SECRET, "not-a-token", { audience: "ai-api" })).rejects.toBeInstanceOf(WorkerError);
  });
});
