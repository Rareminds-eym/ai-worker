import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { dispatchCareerChat } from "../../src/gateway/dispatch.js";
import { signAssertion } from "../../src/security/executionAuth.js";
import { cloudflareTransport } from "../../src/integrations/llm/cloudflareAdapter.js";
import { fakeStores } from "../fakes.js";

/**
 * LIVE vertical proof against real Workers AI (GLM/Nemotron). Double-gated:
 * runs ONLY with AI_GOLDEN_LIVE=1 in an authorized environment. Drives the
 * true serving path with real admission, real planning, a real model and real
 * settlement code (in-memory stores; DO race-safety is proven separately,
 * keylessly, by the runtime pool): dispatch → SSE completed → execution
 * completed → usage outbox row.
 *
 * NOTE: the role-overview vertical was dropped here — that manifest entry
 * was removed in the career-chat-only scope (coordinator.test.ts pins the
 * throw), so no live path exists to prove.
 */
const LIVE = (() => {
  try {
    return (globalThis as { process?: { env?: Record<string, string> } }).process?.env?.AI_GOLDEN_LIVE === "1";
  } catch {
    return false;
  }
})();

const transport = () =>
  cloudflareTransport({ ai: env.AI, gatewayId: (env as { AI_GATEWAY_ID?: string }).AI_GATEWAY_ID });

describe.skipIf(!LIVE)("live career dispatch vertical", () => {
  it("serves a contextual turn and settles exactly once", async () => {
    const stores = fakeStores();
    const secret = "live-vertical-secret-min-32-chars!";
    const now = Date.now();
    const assertion = await signAssertion(secret, {
      issuer: "skillpassport",
      audience: "ai-api",
      action: "careerTalentStrategist.chat",
      userId: "u-live",
      product: "skillpassport",
      entitlements: ["career_ai"],
      issuedAt: now,
      expiresAt: now + 60000,
    });
    const res = (await dispatchCareerChat(
      {
        execStore: stores.exec,
        budgetStore: stores.budget,
        rateStore: stores.rate,
        assertSecret: secret,
        newExecutionId: () => "exec-live-vertical",
        nowMs: () => Date.now(),
        transport: transport(),
        traceId: () => "trace-live-vertical",
      },
      {
        contractVersion: "1",
        requestId: "r-live-vertical",
        operationId: "op-live-vertical",
        executionAssertion: assertion,
        actor: { actorId: "u-live", product: "skillpassport" },
        feature: "chat",
        input: {
          conversationId: "123e4567-e89b-12d3-a456-426614174000",
          message: "Say hello in five words.",
          system: "You are helpful. Answer briefly.",
          history: [{ role: "user", content: "prior" }],
        },
      },
    )) as Response;

    expect(res.headers.get("Content-Type")).toContain("text/event-stream");
    const text = await res.text();
    const events = text
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line.startsWith("data: "))
      .map((line) => JSON.parse(line.replace("data: ", "")) as { type: string; text?: string });
    const kinds = events.map((e) => e.type);
    expect(kinds[0]).toBe("started");
    expect(kinds[kinds.length - 1]).toBe("completed");
    expect(
      events
        .filter((e) => e.type === "delta")
        .map((e) => e.text ?? "")
        .join("").trim().length,
    ).toBeGreaterThan(0);

    const rec = await stores.exec.getExecution("exec-live-vertical");
    expect(rec?.state).toBe("completed");
    expect(await stores.exec.listUndelivered(10)).toHaveLength(1);
  }, 180000);

  it("serves keywords through the newly enabled manifest entry", async () => {
    const stores = fakeStores();
    const secret = "live-vertical-secret-min-32-chars!";
    const now = Date.now();
    const assertion = await signAssertion(secret, {
      issuer: "skillpassport",
      audience: "ai-api",
      action: "careerTalentStrategist.keywords",
      userId: "u-live",
      product: "skillpassport",
      entitlements: ["career_ai"],
      issuedAt: now,
      expiresAt: now + 60000,
    });
    const out = (await dispatchCareerChat(
      {
        execStore: stores.exec,
        budgetStore: stores.budget,
        rateStore: stores.rate,
        assertSecret: secret,
        newExecutionId: () => "exec-live-keywords",
        nowMs: () => Date.now(),
        transport: transport(),
        traceId: () => "trace-live-keywords",
      },
      {
        contractVersion: "1",
        requestId: "r-live-keywords",
        operationId: "op-live-keywords",
        executionAssertion: assertion,
        actor: { actorId: "u-live", product: "skillpassport" },
        feature: "keywords",
        input: { field: "Nursing" },
      },
    )) as { ok: boolean; data?: { keywords: string[] } };
    expect(out.ok).toBe(true);
    expect(out.data?.keywords.length).toBeGreaterThan(0);
    const rec = await stores.exec.getExecution("exec-live-keywords");
    expect(rec?.state).toBe("completed");
  }, 180000);
});
