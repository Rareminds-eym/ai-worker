import { describe, expect, it } from "vitest";
import { dispatchCareerChat } from "../../src/gateway/dispatch.js";
import { signAssertion } from "../../src/security/executionAuth.js";
import { openRouterTransport } from "../../src/integrations/llm/openRouterAdapter.js";
import { OPENROUTER_API_URL, OPENROUTER_SITE_NAME, OPENROUTER_SITE_URL } from "../../src/config/policy.js";
import { fakeStores } from "../fakes.js";

/**
 * LIVE vertical proof (Step-1 campaign extension). Double-gated like the
 * other goldens: runs ONLY with AI_GOLDEN_LIVE=1 plus an authorized
 * OPENROUTER_API_KEY. Drives the true serving path with real admission,
 * real planning, a real model and real settlement code (in-memory stores;
 * DO race-safety is proven separately, keylessly, by the runtime pool):
 * dispatch → SSE completed → execution completed → usage outbox row.
 */
const LIVE =
  process.env.AI_GOLDEN_LIVE === "1" && typeof process.env.OPENROUTER_API_KEY === "string";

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
    const transport = openRouterTransport(
      {
        apiKey: process.env.OPENROUTER_API_KEY ?? "",
        siteUrl: OPENROUTER_SITE_URL,
        siteName: OPENROUTER_SITE_NAME,
      },
      OPENROUTER_API_URL,
    );
    const res = (await dispatchCareerChat(
      {
        execStore: stores.exec,
        budgetStore: stores.budget,
        rateStore: stores.rate,
        assertSecret: secret,
        newExecutionId: () => "exec-live-vertical",
        nowMs: () => Date.now(),
        transport,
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
    const transport = openRouterTransport(
      {
        apiKey: process.env.OPENROUTER_API_KEY ?? "",
        siteUrl: OPENROUTER_SITE_URL,
        siteName: OPENROUTER_SITE_NAME,
      },
      OPENROUTER_API_URL,
    );
    const out = (await dispatchCareerChat(
      {
        execStore: stores.exec,
        budgetStore: stores.budget,
        rateStore: stores.rate,
        assertSecret: secret,
        newExecutionId: () => "exec-live-keywords",
        nowMs: () => Date.now(),
        transport,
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

  it("serves role-overview through the newly enabled manifest entry", async () => {
    const stores = fakeStores();
    const secret = "live-vertical-secret-min-32-chars!";
    const now = Date.now();
    const assertion = await signAssertion(secret, {
      issuer: "skillpassport",
      audience: "ai-api",
      action: "careerTalentStrategist.role-overview",
      userId: "u-live",
      product: "skillpassport",
      entitlements: ["career_ai"],
      issuedAt: now,
      expiresAt: now + 60000,
    });
    const transport = openRouterTransport(
      {
        apiKey: process.env.OPENROUTER_API_KEY ?? "",
        siteUrl: OPENROUTER_SITE_URL,
        siteName: OPENROUTER_SITE_NAME,
      },
      OPENROUTER_API_URL,
    );
    const fallback = {
      responsibilities: ["Manage care", "Manage records", "Manage teams"],
      demandDescription: "Steady demand.",
      demandLevel: "High",
      demandPercentage: 75,
      careerProgression: [{ title: "Nurse", yearsExperience: "0-2 yrs" }],
      learningRoadmap: [{ month: "Month 1-2", title: "Basics", description: "Learn", tasks: ["Study"] }],
      recommendedCourses: [{ title: "C", description: "d", duration: "4 weeks", level: "Beginner", skills: ["s"] }],
      freeResources: [{ title: "R", description: "d", type: "Documentation", url: "https://x" }],
      actionItems: [{ title: "Apply", description: "Send applications" }],
      suggestedProjects: [{ title: "P", description: "d", difficulty: "Beginner", skills: ["s"], estimatedTime: "1 week" }],
    };
    const out = (await dispatchCareerChat(
      {
        execStore: stores.exec,
        budgetStore: stores.budget,
        rateStore: stores.rate,
        assertSecret: secret,
        newExecutionId: () => "exec-live-role",
        nowMs: () => Date.now(),
        transport,
        traceId: () => "trace-live-role",
      },
      {
        contractVersion: "1",
        requestId: "r-live-role",
        operationId: "op-live-role",
        executionAssertion: assertion,
        actor: { actorId: "u-live", product: "skillpassport" },
        feature: "role-overview",
        input: { roleName: "Nurse", clusterTitle: "Healthcare", fallback },
      },
    )) as { ok: boolean; data?: { responsibilities: string[] } };
    expect(out.ok).toBe(true);
    expect(out.data?.responsibilities.length).toBeGreaterThan(0);
    const rec = await stores.exec.getExecution("exec-live-role");
    expect(rec?.state).toBe("completed");
  }, 180000);
});
