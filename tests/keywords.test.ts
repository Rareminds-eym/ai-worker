import { describe, expect, it } from "vitest";
import { runKeywords } from "../src/agents/career-talent-strategist/keywords.js";
import {
  KEYWORDS_SYSTEM,
  buildKeywordsMessages,
} from "../src/agents/career-talent-strategist/prompts/keywords-v1.js";
import { POLICY } from "../src/config/policy.js";
import { dispatchCareerChat } from "../src/gateway/dispatch.js";
import { signAssertion } from "../src/security/executionAuth.js";
import { fakeStores, fakeTransport } from "./fakes.js";
import type { Meter, ModelTransport } from "../src/integrations/llm/client.js";

const policy = {
  models: ["m1"],
  maxTokens: 500,
  temperature: 0.3,
  timeoutMs: 5000,
};

const meter = (): Meter => ({
  record: () => undefined,
});

describe("keywords prompt pack", () => {
  it("keeps only generic keyword formatting without product expansion wording", () => {
    expect(KEYWORDS_SYSTEM).toContain("comma-separated");
    expect(KEYWORDS_SYSTEM).toContain("no explanations");
    const messages = buildKeywordsMessages("  Nursing  ");
    expect(messages[1]?.content).toContain('Field of Study: "Nursing"');
    expect(messages[1]?.content).not.toContain("Certifications and qualifications");
  });

  it('uses a bounded product-owned prompt and refuses another action before model spend', async () => {
    const prompt = { id: 'careerTalentStrategist.keywords', version: '1.0.0', system: 'PRODUCT SYSTEM', user: 'PRODUCT FIELD EXPANSION' };
    let received: unknown;
    let calls = 0;
    const transport: ModelTransport = {
      complete: async (_model, messages) => { calls++; received = messages; return { text: 'alpha, beta', usage: { inputTokens: 2, outputTokens: 2 } }; },
      stream: async function* () {},
    };
    expect(await runKeywords(transport, policy, meter(), { field: 'Physics', prompt })).toEqual({ keywords: ['alpha', 'beta'] });
    expect(received).toEqual([{ role: 'system', content: 'PRODUCT SYSTEM' }, { role: 'user', content: 'PRODUCT FIELD EXPANSION' }]);
    await expect(runKeywords(transport, policy, meter(), { field: 'Physics', prompt: { ...prompt, id: 'other.action' } })).rejects.toMatchObject({ code: 'INVALID_INPUT' });
    await expect(runKeywords(transport, policy, meter(), { field: 'Physics', prompt: { ...prompt, system: 'x'.repeat(12001) } })).rejects.toMatchObject({ code: 'INVALID_INPUT' });
    expect(calls).toBe(1);
  });

it("pins the source policy (GLM/Nemotron chain, 500 tokens, 0.3)", () => {
const entry = POLICY["careerTalentStrategist.keywords"];
expect(entry?.models).toEqual(["@cf/zai-org/glm-4.7-flash", "@cf/nvidia/nemotron-3-120b-a12b"]);
    expect(entry?.maxOutputTokens).toBe(500);
    expect(entry?.temperature).toBe(0.3);
  });
});

describe("keywords runner", () => {
  it("parses comma text into a typed list and preserves digit-led terms", async () => {
    const transport = fakeTransport([{ text: "Anatomy, 3D printing\nPharmacology" }, { done: true }]);
    const out = await runKeywords(transport, policy, meter(), { field: "Nursing" });
    expect(out.keywords).toEqual(["Anatomy", "3D printing", "Pharmacology"]);
  });

  it("strips list markers and fails typed on empty output", async () => {
    const transport = fakeTransport([{ text: "- Anatomy\n1. Pharmacology" }, { done: true }]);
    const out = await runKeywords(transport, policy, meter(), { field: "Nursing" });
    expect(out.keywords).toEqual(["Anatomy", "Pharmacology"]);
    const empty = fakeTransport([{ text: "   \n  " }, { done: true }]);
    await expect(runKeywords(empty, policy, meter(), { field: "Nursing" })).rejects.toMatchObject({
      code: "INVALID_MODEL_OUTPUT",
    });
  });
});

describe("keywords dispatch", () => {
  const secret = "keywords-secret-min-32-chars-0000";
  const claims = {
    issuer: "skillpassport",
    audience: "ai-api",
    action: "careerTalentStrategist.keywords",
    userId: "u-kw",
    product: "skillpassport",
    entitlements: ["career_ai"],
    issuedAt: 1_700_000_000_000,
    expiresAt: 1_700_000_060_000,
  };
  const planJson = (feature: string) =>
    JSON.stringify({
      kind: "delegate",
      tasks: [{ id: "t1", agentId: "career-talent-strategist", feature, input: {}, dependsOn: [] }],
      synthesis: "single",
    });
  const sequenced = (steps: string[]): ModelTransport => {
    let n = 0;
    return {
      complete: async () => {
        const text = steps[Math.min(n, steps.length - 1)] ?? "";
        n += 1;
        return { text, usage: { inputTokens: 10, outputTokens: 5 } };
      },
      stream: async function* () {},
    };
  };
  const depsFor = (stores: ReturnType<typeof fakeStores>, transport: ModelTransport, op: string) => ({
    execStore: stores.exec,
    budgetStore: stores.budget,
    rateStore: stores.rate,
    assertSecret: secret,
    newExecutionId: () => `exec-${op}`,
    nowMs: () => 1_700_000_010_000,
    transport,
    traceId: () => `t-${op}`,
  });
  const bodyFor = (assertion: string, op: string) => ({
    contractVersion: "1",
    requestId: `r-${op}`,
    operationId: `op-${op}`,
    executionAssertion: assertion,
    actor: { actorId: "u-kw", product: "skillpassport" },
    feature: "keywords",
    input: { field: "Nursing" },
  });

  it("plans against the keywords catalogue and settles completed", async () => {
    const assertion = await signAssertion(secret, claims);
    const stores = fakeStores();
    const out = (await dispatchCareerChat(
      depsFor(stores, sequenced([planJson("keywords"), "Anatomy, Pharmacology"]), "kw-ok"),
      bodyFor(assertion, "kw-ok"),
    )) as { ok: boolean; data?: { keywords: string[] } };
    expect(out.ok).toBe(true);
    expect(out.data?.keywords).toEqual(["Anatomy", "Pharmacology"]);
    expect((await stores.exec.getExecution("exec-kw-ok"))?.state).toBe("completed");
  });

  it("rejects a chat-task plan on the keywords path (catalogue mismatch)", async () => {
    const assertion = await signAssertion(secret, claims);
    const stores = fakeStores();
    // Denied at plan validation (INVALID_INPUT), before any runner sees it.
    await expect(
      dispatchCareerChat(
        depsFor(stores, sequenced([planJson("chat"), "Anatomy"]), "kw-mismatch"),
        bodyFor(assertion, "kw-mismatch"),
      ),
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });
    expect((await stores.exec.getExecution("exec-kw-mismatch"))?.state).toBe("failed");
  });
});
