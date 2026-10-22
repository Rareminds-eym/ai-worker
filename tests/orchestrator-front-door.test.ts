import { describe, expect, it, vi } from "vitest";
import { buildFrontDoorCatalogue } from "../src/orchestrator/catalogue.js";
import { invokeTask } from "../src/orchestrator/invokeAgent.js";
import { isFrontDoorEnabled } from "../src/orchestrator/manifest.js";
import { POLICY } from "../src/config/policy.js";
import { frontDoorFeatureKey } from "../src/config/features.js";
import { dispatchOrchestrator } from "../src/gateway/dispatchOrchestrator.js";
import { signAssertion, hashPlatformPrompt } from "../src/security/executionAuth.js";
import { fakeStores, sseTextToEvents, fakeCredit, fakeAiFromTransport } from "./fakes.js";
import type { Meter, ModelTransport } from "../src/integrations/llm/client.js";

const APP_PROMPT = { id: 'orchestration.assist', version: '1.0.0', system: 'Canonical app guidance instructions', user: 'Hello?' };
async function issueAssertion(secret: string, claims: Parameters<typeof signAssertion>[1]) {
  return signAssertion(secret, { promptHash: await hashPlatformPrompt({ prompt: APP_PROMPT }), ...claims });
}

const meter = (): Meter => ({ record: () => undefined });
const CONV = "123e4567-e89b-12d3-a456-426614174000";

const planJson = (tasks: Array<Record<string, unknown>>) =>
  JSON.stringify({ kind: "delegate", tasks, synthesis: "single" });

const chatTask = {
  id: "t1",
  agentId: "career-talent-strategist",
  feature: "chat",
  input: { conversationId: CONV, message: "Hello" },
  dependsOn: [],
};

function sequencedTransport(steps: Array<string | Error>): ModelTransport & { calls: () => number } {
  let calls = 0;
  return {
    calls: () => calls,
    complete: async () => {
      const step = steps[Math.min(calls, steps.length - 1)];
      calls += 1;
      if (step instanceof Error) throw step;
      return { text: step ?? "", usage: { inputTokens: 10, outputTokens: 5 } };
    },
    stream: async function* () {
      yield { text: "door-answer" };
      yield { done: true };
    },
  };
}

describe("front-door static policy", () => {
  it("ships enabled after cutover with planning policy and per-product keys", () => {
    expect(isFrontDoorEnabled()).toBe(true);
    expect(POLICY["orchestrator.assist"]).toMatchObject({
      models: ["@cf/zai-org/glm-4.7-flash", "@cf/nvidia/nemotron-3-120b-a12b"],
      maxOutputTokens: 1000,
      temperature: 0.3,
    });
    expect(frontDoorFeatureKey("skillpassport")).toBe("career_ai");
    expect(frontDoorFeatureKey("lte")).toBe("artifact_evaluation");
    expect(frontDoorFeatureKey("unknown")).toBeNull();
  });

  it("advertises only enabled door-executable tasks", async () => {
    // Committed file state: career chat + keywords enabled, everything else dormant.
    expect(buildFrontDoorCatalogue("skillpassport")).toEqual([
      {
        agentId: "career-talent-strategist",
        version: "1.0.0",
        useWhen: "open-ended help-box turns routable to career chat or keyword tasks",
        features: ["chat", "keywords"],
      },
    ]);
    expect(buildFrontDoorCatalogue("lte")).toEqual([]);
    expect(buildFrontDoorCatalogue("nope")).toEqual([]);
    // Fully dormant catalogue: empty.
    const { careerManifest } = await import("../src/agents/career-talent-strategist/manifest.js");
    const prev = {
      chat: (careerManifest.features.chat as { enabled: boolean }).enabled,
      keywords: (careerManifest.features.keywords as { enabled: boolean }).enabled,
    };
    (careerManifest.features.chat as { enabled: boolean }).enabled = false;
    (careerManifest.features.keywords as { enabled: boolean }).enabled = false;
    try {
      expect(buildFrontDoorCatalogue("skillpassport")).toEqual([]);
    } finally {
      (careerManifest.features.chat as { enabled: boolean }).enabled = prev.chat;
      (careerManifest.features.keywords as { enabled: boolean }).enabled = prev.keywords;
    }
  });
});

describe("front-door admission", () => {
  const secret = "front-door-secret-min-32-chars-00";
  const claimsFor = (extra: Record<string, unknown> = {}) => ({
    issuer: "skillpassport",
    audience: "ai-api",
    action: "orchestration.assist",
    userId: "u-3",
    product: "skillpassport",
    entitlements: ["career_ai"],
    issuedAt: 1_700_000_000_000,
    expiresAt: 1_700_000_060_000,
    ...extra,
  });
  const bodyFor = (assertion: string, extra: Record<string, unknown> = {}) => ({
    contractVersion: "1",
    requestId: "r-o",
    operationId: "op-o",
    executionAssertion: assertion,
    actor: { actorId: "u-3", product: "skillpassport" },
    input: { kind: 'assist', prompt: APP_PROMPT, message: 'Hello?', conversationId: CONV },
    ...extra,
  });
  const depsFor = (stores: ReturnType<typeof fakeStores>, transport: never) => ({
    execStore: stores.exec,
    budgetStore: stores.budget,
    rateStore: stores.rate,
    assertSecret: secret,
    newExecutionId: () => "exec-o",
    nowMs: () => 1_700_000_010_000,
    transport,
    credit: fakeCredit(),
    aiBinding: fakeAiFromTransport(transport),
    gatewayId: "local-test",
    traceId: () => "t-o",
    evidenceEnv: { SKILLPASSPORT_URL: 'http://127.0.0.1:8788', EVIDENCE_SHARED_SECRET: 'test-evidence-secret-that-is-long-enough-32' },
  });
  const counting = () => {
    let spent = 0;
    return {
      spent: () => spent,
      transport: {
        complete: async () => {
          spent += 1;
          throw new Error("must not spend");
        },
        stream: async function* () {
          spent += 1;
          throw new Error("must not spend");
        },
      } as never,
    };
  };

  it.skip("denies the dormant door pre-spend with zero model calls (now enabled, retargeted)", async () => {
    const assertion = await issueAssertion(secret, claimsFor());
    const c = counting();
    await expect(dispatchOrchestrator(depsFor(fakeStores(), c.transport), bodyFor(assertion))).rejects.toMatchObject({
      code: "FEATURE_ACCESS_DENIED",
    });
    expect(c.spent()).toBe(0);
  });

  it("rejects unknown products and mismatched assertion actions", async () => {
    // Forged product claim fails the issuer binding before the allowlist.
    const badProduct = await issueAssertion(secret, claimsFor({ product: "nope" }));
    const c = counting();
    await expect(
      dispatchOrchestrator(
        depsFor(fakeStores(), c.transport),
        bodyFor(badProduct, { actor: { actorId: "u-3", product: "nope" } }),
      ),
    ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    const badAction = await issueAssertion(secret, claimsFor({ action: "seniorEducator.chat" }));
    await expect(dispatchOrchestrator(depsFor(fakeStores(), c.transport), bodyFor(badAction))).rejects.toMatchObject({
      code: "UNAUTHORIZED",
    });
    expect(c.spent()).toBe(0);
  });
});

describe("front-door routing goldens", () => {
  const secret = "front-door-secret-min-32-chars-00";
  const claims = {
    issuer: "skillpassport",
    audience: "ai-api",
    action: "orchestration.assist",
    userId: "u-3",
    product: "skillpassport",
    entitlements: ["career_ai"],
    issuedAt: 1_700_000_000_000,
    expiresAt: 1_700_000_060_000,
  };
  const bodyFor = (assertion: string, extra: Record<string, unknown> = {}) => ({
    contractVersion: "1",
    requestId: "r-o",
    operationId: "op-o",
    executionAssertion: assertion,
    actor: { actorId: "u-3", product: "skillpassport" },
    input: { kind: 'assist', prompt: APP_PROMPT, message: 'Hello?', conversationId: CONV },
    ...extra,
  });
  const depsFor = (stores: ReturnType<typeof fakeStores>, transport: never, op = "exec-o") => ({
    execStore: stores.exec,
    budgetStore: stores.budget,
    rateStore: stores.rate,
    assertSecret: secret,
    newExecutionId: () => op,
    nowMs: () => 1_700_000_010_000,
    transport,
    credit: fakeCredit(),
    aiBinding: fakeAiFromTransport(transport),
    gatewayId: "local-test",
    traceId: () => "t-o",
    evidenceEnv: { SKILLPASSPORT_URL: 'http://127.0.0.1:8788', EVIDENCE_SHARED_SECRET: 'test-evidence-secret-that-is-long-enough-32' },
  });

  async function withDoor<T>(fn: () => Promise<T>): Promise<T> {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ success: true, data: {
      evidence: ['learner.profile', 'learner.skills'].map(kind => ({ kind, reference: kind, text: 'Authorized facts', source: 'skillpassport:test', gatheredAt: new Date(1_700_000_010_000).toISOString() })),
      sources: ['skillpassport:test'], missing: [], absent: [], stale: [], invalid: [], gatheredAt: new Date(1_700_000_010_000).toISOString(),
    } })));
    const { orchestratorManifest } = await import("../src/orchestrator/manifest.js");
    const { careerManifest } = await import("../src/agents/career-talent-strategist/manifest.js");
    const prevDoor = orchestratorManifest.enabled;
    const prevChat = careerManifest.features.chat.enabled;
    const prevKeywords = careerManifest.features.keywords.enabled;
    orchestratorManifest.enabled = true;
    (careerManifest.features.chat as { enabled: boolean }).enabled = true;
    (careerManifest.features.keywords as { enabled: boolean }).enabled = true;
    try {
      return await fn();
    } finally {
      vi.unstubAllGlobals();
      orchestratorManifest.enabled = prevDoor;
      (careerManifest.features.chat as { enabled: boolean }).enabled = prevChat;
      (careerManifest.features.keywords as { enabled: boolean }).enabled = prevKeywords;
    }
  }

  async function settledState(stores: ReturnType<typeof fakeStores>, id: string): Promise<string | null | undefined> {
    let state: string | null | undefined;
    for (let i = 0; i < 20; i += 1) {
      state = (await stores.exec.getExecution(id))?.state;
      if (state !== "running") break;
      await new Promise((r) => setTimeout(r, 5));
    }
    return state;
  }

  it("answers unsupported with zero model spend when the catalogue is empty", async () => {
    const { orchestratorManifest } = await import("../src/orchestrator/manifest.js");
    const { careerManifest } = await import("../src/agents/career-talent-strategist/manifest.js");
    const prevDoor = orchestratorManifest.enabled;
    const prevChat = (careerManifest.features.chat as { enabled: boolean }).enabled;
    const prevKeywords = (careerManifest.features.keywords as { enabled: boolean }).enabled;
    orchestratorManifest.enabled = true;
    (careerManifest.features.chat as { enabled: boolean }).enabled = false;
    (careerManifest.features.keywords as { enabled: boolean }).enabled = false;
    try {
      const assertion = await issueAssertion(secret, claims);
      const stores = fakeStores();
      let planned = 0;
      const transport = {
        complete: async () => {
          planned += 1;
          throw new Error("must not plan");
        },
        stream: async function* () {},
      } as never;
      const out = (await dispatchOrchestrator(
        depsFor(stores, transport),
        bodyFor(assertion, { operationId: "op-empty" }),
      )) as Response;
      expect(out).toBeInstanceOf(Response);
      const events = sseTextToEvents(await out.text());
      expect(events[0]).toMatchObject({ type: "started" });
      expect(events[1]).toMatchObject({ type: "unsupported" });
      expect(events[events.length - 1]).toMatchObject({ type: "completed", outcome: "unsupported" });
      expect(planned).toBe(0);
      expect(await settledState(stores, "exec-o")).toBe("completed");
    } finally {
      vi.unstubAllGlobals();
      orchestratorManifest.enabled = prevDoor;
      (careerManifest.features.chat as { enabled: boolean }).enabled = prevChat;
      (careerManifest.features.keywords as { enabled: boolean }).enabled = prevKeywords;
    }
  });

  it("maps clarify and unsupported plans to their door events", async () => {
    await withDoor(async () => {
      const assertion = await issueAssertion(secret, claims);
      const clarify = sequencedTransport([JSON.stringify({ kind: "clarify", question: "Which subject?" })]);
      const outC = (await dispatchOrchestrator(
        depsFor(fakeStores(), clarify as never),
        bodyFor(assertion, { operationId: "op-clarify" }),
      )) as Response;
      const eventsC = sseTextToEvents(await outC.text());
      expect(eventsC[1]).toMatchObject({ type: "clarification", question: "Which subject?" });
      expect(eventsC[eventsC.length - 1]).toMatchObject({ type: "completed", outcome: "clarify" });

      const unsupported = sequencedTransport([JSON.stringify({ kind: "unsupported", reason: "Out of scope." })]);
      const outU = (await dispatchOrchestrator(
        depsFor(fakeStores(), unsupported as never),
        bodyFor(assertion, { operationId: "op-unsupported" }),
      )) as Response;
      const eventsU = sseTextToEvents(await outU.text());
      expect(eventsU[1]).toMatchObject({ type: "unsupported", reason: "Out of scope." });
      expect(eventsU[eventsU.length - 1]).toMatchObject({ type: "completed", outcome: "unsupported" });
    });
  });

  it("fails closed on denied and wrong-persona plans without fabricating answers", async () => {
    await withDoor(async () => {
      const assertion = await issueAssertion(secret, claims);
      // Known agent, unknown-to-it feature: validatePlan denies with the denial code.
      const denied = sequencedTransport([
        planJson([{ id: "t1", agentId: "career-talent-strategist", feature: "analyze", input: {}, dependsOn: [] }]),
      ]);
      const outD = (await dispatchOrchestrator(
        depsFor(fakeStores(), denied as never),
        bodyFor(assertion, { operationId: "op-denied" }),
      )) as Response;
      const eventsD = sseTextToEvents(await outD.text());
      expect(eventsD[eventsD.length - 1]).toMatchObject({
        type: "failed",
        error: expect.objectContaining({ code: "FEATURE_ACCESS_DENIED" }),
      });

      // Invented agent: planTurn rejects before anything runs.
      const invented = sequencedTransport([
        planJson([{ id: "t1", agentId: "ghost-agent", feature: "chat", input: {}, dependsOn: [] }]),
      ]);
      const outI = (await dispatchOrchestrator(
        depsFor(fakeStores(), invented as never),
        bodyFor(assertion, { operationId: "op-invented" }),
      )) as Response;
      const eventsI = sseTextToEvents(await outI.text());
      expect(eventsI[eventsI.length - 1]).toMatchObject({ type: "failed" });
    });
  });

  it("fails multi-task plans on the hop budget, never as partial composites", async () => {
    await withDoor(async () => {
      const assertion = await issueAssertion(secret, claims);
      const multi = sequencedTransport([planJson([chatTask, { ...chatTask, id: "t2" }])]);
      const out = (await dispatchOrchestrator(
        depsFor(fakeStores(), multi as never),
        bodyFor(assertion, { operationId: "op-multi" }),
      )) as Response;
      const events = sseTextToEvents(await out.text());
      expect(events[events.length - 1]).toMatchObject({
        type: "failed",
        error: expect.objectContaining({ code: "BUDGET_EXCEEDED" }),
      });
    });
  });

  it("forwards a single chat task stream with door framing and settlement", async () => {
    await withDoor(async () => {
      const assertion = await issueAssertion(secret, claims);
      const stores = fakeStores();
      const transport = sequencedTransport([planJson([chatTask])]);
      const out = (await dispatchOrchestrator(
        depsFor(stores, transport as never, "exec-chat"),
        bodyFor(assertion, { operationId: "op-chat" }),
      )) as Response;
      const events = sseTextToEvents(await out.text());
      expect(events[0]).toMatchObject({ type: "started" });
      expect(events.filter((e) => (e as { type: string }).type === "delta")).toHaveLength(1);
      expect(events[events.length - 1]).toMatchObject({ type: "completed", outcome: "answered" });
      expect(await settledState(stores, "exec-chat")).toBe("completed");
    });
  });

  it('routes a tagged explicit keywords task deterministically and emits a typed result', async () => {
    await withDoor(async () => {
      const prompt = { id: 'careerTalentStrategist.keywords', version: '1.0.0', system: 'Expand domain keywords', user: 'Physics' };
      const assertion = await issueAssertion(secret, { ...claims, promptHash: await hashPlatformPrompt({ prompt }) });
      const transport = sequencedTransport(['alpha, beta, gamma']);
      const result = await dispatchOrchestrator(depsFor(fakeStores(), transport as never), bodyFor(assertion, {
        input: { kind: 'task', task: { action: 'careerTalentStrategist.keywords', input: { field: 'Physics', prompt } } },
      }));
      const events = sseTextToEvents(await result.text());
      expect(transport.calls()).toBe(1); // keyword generation only; no routing model call
      expect(events).toContainEqual({ type: 'result', result: { kind: 'keywords', data: { keywords: ['alpha', 'beta', 'gamma'] } } });
      expect(events.some((event: any) => event.type === 'delta')).toBe(false);
      expect(events.at(-1)).toMatchObject({ type: 'completed', outcome: 'answered' });
    });
  });

  it('binds prompt content and version to the operation identity', async () => {
    await withDoor(async () => {
      const stores = fakeStores();
      const transport = sequencedTransport(['alpha, beta']);
      const prompt = { id: 'careerTalentStrategist.keywords', version: '1.0.0', system: 'product instructions', user: 'Physics expansion' };
      const assertion = await issueAssertion(secret, { ...claims, promptHash: await hashPlatformPrompt({ prompt }) });
      const body = bodyFor(assertion, { input: { kind: 'task', task: { action: 'careerTalentStrategist.keywords', input: { field: 'Physics', prompt } } } });
      await (await dispatchOrchestrator(depsFor(stores, transport as never), body)).text();
      for (const changed of [{ ...prompt, version: '2.0.0' }, { ...prompt, system: 'different instructions' }]) {
        const executionAssertion = await issueAssertion(secret, { ...claims, promptHash: await hashPlatformPrompt({ prompt: changed }) });
        await expect(dispatchOrchestrator(depsFor(stores, transport as never), { ...body, executionAssertion, input: { kind: 'task', task: { action: 'careerTalentStrategist.keywords', input: { field: 'Physics', prompt: changed } } } })).rejects.toMatchObject({ code: 'IDEMPOTENCY_CONFLICT' });
      }
      expect(transport.calls()).toBe(1);
    });
  });

  it('rejects legacy requests without app instructions before credit or inference', async () => {
    await withDoor(async () => {
      const assertion = await signAssertion(secret, claims);
      const credit = fakeCredit();
      const transport = sequencedTransport([]);
      const deps = { ...depsFor(fakeStores(), transport as never), credit };
      await expect(dispatchOrchestrator(deps, bodyFor(assertion, {
        input: { message: 'Hello?', conversationId: CONV },
      }))).rejects.toMatchObject({ code: 'INVALID_INPUT' });
      expect(transport.calls()).toBe(0);
      expect(credit.calls.begin).toBe(0);
      expect(credit.calls.register).toBe(0);
    });
  });


  it('rejects unapproved prompt versions before creating a paid operation', async () => {
    await withDoor(async () => {
      const prompt = { ...APP_PROMPT, version: 'unapproved' };
      const assertion = await issueAssertion(secret, { ...claims, promptHash: await hashPlatformPrompt({ prompt }) });
      const credit = fakeCredit();
      const transport = sequencedTransport([]);
      await expect(dispatchOrchestrator({ ...depsFor(fakeStores(), transport as never), credit }, bodyFor(assertion, {
        input: { kind: 'assist', message: 'Hello?', conversationId: CONV, prompt },
      }))).rejects.toMatchObject({ code: 'INVALID_INPUT' });
      expect(credit.calls.begin).toBe(0);
      expect(transport.calls()).toBe(0);
    });
  });

  it('executes an explicit material task through evidence with no planning call or Career charge', async () => {
    await withDoor(async () => {
      const prompts = { single: { id: 'seniorEducator.generate-material', version: '1.0.0', system: 'APP MATERIAL POLICY', user: 'Create content' } };
      const assertion = await issueAssertion(secret, { ...claims, promptHash: await hashPlatformPrompt({ prompts }) });
      vi.stubGlobal('fetch', vi.fn(async () => Response.json({ success: true, data: {
        evidence: [{ kind: 'course.summary', reference: `course:${CONV}`, text: 'AUTHORIZED COURSE FACTS', source: 'skillpassport:courses', gatheredAt: new Date(1_700_000_000_000).toISOString() }],
        sources: ['skillpassport:courses'], missing: [], absent: [], stale: [], invalid: [], gatheredAt: new Date(1_700_000_000_000).toISOString(),
      } })));
      const credit = fakeCredit();
      let streamed = 0;
      const transport: ModelTransport = {
        complete: async () => { throw new Error('explicit tasks must not plan'); },
        stream: async function* (_model, messages) {
          streamed++;
          expect(JSON.stringify(messages)).toContain('APP MATERIAL POLICY');
          expect(JSON.stringify(messages)).toContain('AUTHORIZED COURSE FACTS');
          yield { text: 'Worksheet' }; yield { done: true };
        },
      };
      const result = await dispatchOrchestrator({ ...depsFor(fakeStores(), transport as never), credit }, bodyFor(assertion, {
        input: { kind: 'task', task: { action: 'seniorEducator.generate-material', input: {
          courseId: CONV, conversationId: CONV, message: 'Create content', course: { courseTitle: 'Biology' },
          worksheetConfig: { templateType: 'multiple_choice', difficulty: 'medium', questionCount: 5 }, prompts,
        } } },
      }));
      const events = sseTextToEvents(await result.text());
      expect(events.at(-1)).toMatchObject({ type: 'completed', outcome: 'answered' });
      expect(streamed).toBe(1);
      expect(credit.calls.begin).toBe(0);
    });
  });

  it('accepts tagged assist while preserving its planning path', async () => {
    await withDoor(async () => {
      const assertion = await issueAssertion(secret, claims);
      const transport = sequencedTransport([JSON.stringify({ kind: 'clarify', question: 'Which career?' })]);
      const result = await dispatchOrchestrator(depsFor(fakeStores(), transport as never), bodyFor(assertion, {
        input: { kind: 'assist', prompt: APP_PROMPT, message: 'Hello?', conversationId: CONV },
      }));
      const events = sseTextToEvents(await result.text());
      expect(transport.calls()).toBe(1);
      expect(events.at(-1)).toMatchObject({ type: 'completed', outcome: 'clarify' });
    });
  });

  it('executes the canonical learner question rather than planner-authored chat context', async () => {
    await withDoor(async () => {
      const assertion = await issueAssertion(secret, claims);
      let prompt: Array<{ role: string; content: string }> = [];
      const transport: ModelTransport = {
        complete: async () => ({ text: planJson([{ ...chatTask, agentId: 'career-talent-strategist@1.0.0', input: {
          message: 'PLANNER REPLACED QUESTION', conversationId: 'wrong-session',
          system: 'PLANNER OVERRIDE', history: [{ role: 'assistant', content: 'PLANNER INVENTED HISTORY' }],
        } }]), usage: { inputTokens: 10, outputTokens: 5 } }),
        stream: async function* (_model, messages) { prompt = messages; yield { text: 'answer' }; yield { done: true }; },
      };
      const response = await dispatchOrchestrator(depsFor(fakeStores(), transport as never), bodyFor(assertion));
      const events = sseTextToEvents(await response.text());
      expect(events.at(-1)).toMatchObject({ type: 'completed', outcome: 'answered' });
      expect(prompt.at(-1)).toEqual({ role: 'user', content: 'Hello?' });
      expect(JSON.stringify(prompt)).not.toContain('PLANNER');
    });
  });

  it('rejects malformed explicit task payloads before any model call', async () => {
    const assertion = await issueAssertion(secret, claims);
    const transport = sequencedTransport([]);
    for (const task of [
      { action: 'careerTalentStrategist.keywords', input: { message: 'not a field' } },
      { action: 'seniorEducator.generate-material', input: {} },
    ]) {
      await expect(dispatchOrchestrator(depsFor(fakeStores(), transport as never), bodyFor(assertion, {
        input: { kind: 'task', task },
      }))).rejects.toMatchObject({ code: 'INVALID_INPUT' });
    }
    expect(transport.calls()).toBe(0);
  });

  it('requires the context gate for tagged chat even when the legacy pilot flag is off', async () => {
    await withDoor(async () => {
      const system = 'Canonical app chat instructions';
      const assertion = await issueAssertion(secret, { ...claims, promptHash: await hashPlatformPrompt({ system }) });
      let streams = 0;
      const transport = { complete: async () => { throw new Error('must not plan'); }, stream: async function* () { streams++; yield { text: 'must not answer' }; } };
      const result = await dispatchOrchestrator({ ...depsFor(fakeStores(), transport as never), evidenceEnv: undefined }, bodyFor(assertion, {
        input: { kind: 'task', task: { action: 'careerTalentStrategist.chat', input: { ...chatTask.input, system } } },
      }));
      const events = sseTextToEvents(await result.text());
      expect(events.at(-1)).toMatchObject({ type: 'failed' });
      expect(streams).toBe(0);
    });
  });

  it('does not let explicit task hints enable a dormant feature', async () => {
    await withDoor(async () => {
      const { careerManifest } = await import('../src/agents/career-talent-strategist/manifest.js');
      (careerManifest.features.keywords as { enabled: boolean }).enabled = false;
      const prompt = { id: 'careerTalentStrategist.keywords', version: '1.0.0', system: 'Canonical app instructions', user: 'Physics expansion' };
      const assertion = await issueAssertion(secret, { ...claims, promptHash: await hashPlatformPrompt({ prompt }) });
      const transport = sequencedTransport([]);
      const result = await dispatchOrchestrator(depsFor(fakeStores(), transport as never), bodyFor(assertion, {
        input: { kind: 'task', task: { action: 'careerTalentStrategist.keywords', input: { field: 'Physics', prompt } } },
      }));
      const events = sseTextToEvents(await result.text());
      expect(events.at(-1)).toMatchObject({ type: 'failed', error: { code: 'FEATURE_ACCESS_DENIED' } });
      expect(transport.calls()).toBe(0);
    });
  });

  it("returns planned keywords as a typed result for tagged assist", async () => {
    await withDoor(async () => {
      const assertion = await issueAssertion(secret, claims);
      const stores = fakeStores();
      const keywordsTask = {
        id: "t1",
        agentId: "career-talent-strategist",
        feature: "keywords",
        input: { field: "Physics" },
        dependsOn: [],
      };
      const transport = sequencedTransport([planJson([keywordsTask]), "alpha, beta, gamma"]);
      const out = (await dispatchOrchestrator(
        depsFor(stores, transport as never, "exec-kw"),
        bodyFor(assertion, { operationId: "op-kw" }),
      )) as Response;
      const events = sseTextToEvents(await out.text());
      const deltas = events.filter((e) => (e as { type: string }).type === "delta") as Array<{ text: string }>;
      expect(deltas).toHaveLength(0);
      expect(events).toContainEqual({ type: "result", result: { kind: "keywords", data: { keywords: ["alpha", "beta", "gamma"] } } });
      expect(events[events.length - 1]).toMatchObject({ type: "completed", outcome: "answered" });
      expect(await settledState(stores, "exec-kw")).toBe("completed");
    });
  });

  it("returns duplicates as a pointer without spending", async () => {
    await withDoor(async () => {
      const { hashRequestIdentity } = await import("../src/gateway/admission.js");
      const assertion = await issueAssertion(secret, claims);
      const stores = fakeStores();
      await stores.exec.createExecution("exec-old", 1_700_000_000_000);
      const dupInput = { kind: "assist", prompt: APP_PROMPT, message: "Hello?", conversationId: CONV };
      await stores.exec.putIdempotentOp("op-dup", "exec-old", "admitted", {
        actor: "u-3",
        action: "orchestration.assist",
        payloadHash: await hashRequestIdentity({
          actor: { product: "skillpassport", actorId: "u-3" },
          action: "orchestration.assist",
          input: dupInput,
        }),
      });
      let spent = 0;
      const counting = {
        complete: async () => {
          spent += 1;
          throw new Error("must not spend");
        },
        stream: async function* () {
          spent += 1;
          throw new Error("must not spend");
        },
      } as never;
      const out = await dispatchOrchestrator(depsFor(stores, counting, "exec-new"), bodyFor(assertion, { operationId: "op-dup" }));
      expect(out).toBeInstanceOf(Response);
      const json = (await (out as Response).json()) as { data: { duplicate: boolean; executionId: string } };
      expect(json.data).toMatchObject({ duplicate: true, executionId: "exec-old" });
      expect(spent).toBe(0);
    });
  });
});

describe("invokeTask boundaries", () => {
  it("rejects non-catalogue tasks without spending", async () => {
    let spent = 0;
    const counting = {
      complete: async () => {
        spent += 1;
        throw new Error("must not spend");
      },
      stream: async function* () {
        spent += 1;
        throw new Error("must not spend");
      },
    } as never;
    await expect(
      invokeTask("senior-educator", "analyze", {}, {
        transport: counting,
        meter: meter(),
        requestId: "r-x",
        executionId: "e-x",
      }),
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });
    await expect(
      invokeTask("career-talent-strategist", "chat", { message: "hi" }, {
        transport: counting,
        meter: meter(),
        requestId: "r-x",
        executionId: "e-x",
      }),
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });
    expect(spent).toBe(0);
  });
});
