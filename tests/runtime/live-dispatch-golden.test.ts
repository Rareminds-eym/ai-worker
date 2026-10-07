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
    if ((env as { AI_GOLDEN_LIVE?: string }).AI_GOLDEN_LIVE === "1") return true;
    return (globalThis as { process?: { env?: Record<string, string> } }).process?.env?.AI_GOLDEN_LIVE === "1";
  } catch {
    return false;
  }
})();

const transport = () =>
  cloudflareTransport({ ai: env.AI, gatewayId: (env as { AI_GATEWAY_ID?: string }).AI_GATEWAY_ID });

describe.skipIf(!LIVE)("live career dispatch vertical", () => {
  // Same stall discipline as the career goldens: the local pool + free tier
  // occasionally drop a live call. One retry on non-success, then assert.
  async function dispatchOnce(body: Record<string, unknown>, execId: string, feature: string) {
    const stores = fakeStores();
    const secret = "live-vertical-secret-min-32-chars!";
    const now = Date.now();
    const assertion = await signAssertion(secret, {
      issuer: "skillpassport",
      audience: "ai-api",
      action: `careerTalentStrategist.${feature}`,
      userId: "u-live",
      product: "skillpassport",
      entitlements: ["career_ai"],
      issuedAt: now,
      expiresAt: now + 60000,
    });
    return {
      stores,
      out: await dispatchCareerChat(
        {
          execStore: stores.exec,
          budgetStore: stores.budget,
          rateStore: stores.rate,
          assertSecret: secret,
          newExecutionId: () => execId,
          nowMs: () => Date.now(),
          transport: transport(),
          traceId: () => `trace-${execId}`,
        },
        {
          contractVersion: "1",
          requestId: `r-${execId}`,
          operationId: `op-${execId}`,
          executionAssertion: assertion,
          actor: { actorId: "u-live", product: "skillpassport" },
          feature,
          input: body,
        } as never,
      ),
    };
  }

  it("serves a contextual turn and settles exactly once", async () => {
    const body = {
      conversationId: "123e4567-e89b-12d3-a456-426614174000",
      message: "Say hello in five words.",
      system: "You are helpful. Answer briefly.",
      history: [{ role: "user", content: "prior" }],
    };
    let lastText = "";
    let lastStores: ReturnType<typeof fakeStores> | null = null;
    let lastExecId = "";
    for (let attempt = 1; attempt <= 2; attempt++) {
      lastExecId = `exec-live-vertical-a${attempt}`;
      const { stores, out } = await dispatchOnce(body, lastExecId, "chat");
      lastStores = stores;
      const res = out as Response;
      expect(res.headers.get("Content-Type")).toContain("text/event-stream");
      lastText = await res.text();
      const kinds = lastText
        .split("\n")
        .map((line) => line.trim())
        .filter((line) => line.startsWith("data: "))
        .map((line) => (JSON.parse(line.replace("data: ", "")) as { type: string }).type);
      if (kinds[kinds.length - 1] === "completed") break;
    }
    const events = lastText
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

    const rec = await lastStores?.exec.getExecution(lastExecId);
    expect(rec?.state).toBe("completed");
    expect(await lastStores?.exec.listUndelivered(10)).toHaveLength(1);
  }, 180000);

  it("serves keywords through the newly enabled manifest entry", async () => {
    let out: { ok: boolean; data?: { keywords: string[] } } | null = null;
    let stores: ReturnType<typeof fakeStores> | null = null;
    let execId = "";
    for (let attempt = 1; attempt <= 2; attempt++) {
      execId = `exec-live-keywords-a${attempt}`;
      const r = await dispatchOnce({ field: "Nursing" }, execId, "keywords");
      stores = r.stores;
      out = r.out as { ok: boolean; data?: { keywords: string[] } };
      if (out.ok && (out.data?.keywords.length ?? 0) > 0) break;
    }
    expect(out?.ok).toBe(true);
    expect(out?.data?.keywords.length).toBeGreaterThan(0);
    const rec = await stores?.exec.getExecution(execId);
    expect(rec?.state).toBe("completed");
  }, 180000);
});
