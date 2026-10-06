import { describe, expect, it } from "vitest";
import { buildFrontDoorCatalogue } from "../src/orchestrator/catalogue.js";
import { invokeTask } from "../src/orchestrator/invokeAgent.js";
import { isFrontDoorEnabled } from "../src/orchestrator/manifest.js";
import { POLICY } from "../src/config/policy.js";
import { frontDoorFeatureKey } from "../src/config/features.js";
import { dispatchOrchestrator } from "../src/gateway/dispatchOrchestrator.js";
import { signAssertion } from "../src/security/executionAuth.js";
import { fakeStores, sseTextToEvents } from "./fakes.js";
import type { Meter, ModelTransport } from "../src/integrations/llm/client.js";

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
    input: { message: "Hello?", conversationId: CONV },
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
    traceId: () => "t-o",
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
    const assertion = await signAssertion(secret, claimsFor());
    const c = counting();
    await expect(dispatchOrchestrator(depsFor(fakeStores(), c.transport), bodyFor(assertion))).rejects.toMatchObject({
      code: "FEATURE_ACCESS_DENIED",
    });
    expect(c.spent()).toBe(0);
  });

  it("rejects unknown products and mismatched assertion actions", async () => {
    // Forged product claim fails the issuer binding before the allowlist.
    const badProduct = await signAssertion(secret, claimsFor({ product: "nope" }));
    const c = counting();
    await expect(
      dispatchOrchestrator(
        depsFor(fakeStores(), c.transport),
        bodyFor(badProduct, { actor: { actorId: "u-3", product: "nope" } }),
      ),
    ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    const badAction = await signAssertion(secret, claimsFor({ action: "seniorEducator.chat" }));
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
    input: { message: "Hello?", conversationId: CONV },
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
    traceId: () => "t-o",
  });

  async function withDoor<T>(fn: () => Promise<T>): Promise<T> {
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
      const assertion = await signAssertion(secret, claims);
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
      orchestratorManifest.enabled = prevDoor;
      (careerManifest.features.chat as { enabled: boolean }).enabled = prevChat;
      (careerManifest.features.keywords as { enabled: boolean }).enabled = prevKeywords;
    }
  });

  it("maps clarify and unsupported plans to their door events", async () => {
    await withDoor(async () => {
      const assertion = await signAssertion(secret, claims);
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
      const assertion = await signAssertion(secret, claims);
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
      const assertion = await signAssertion(secret, claims);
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
      const assertion = await signAssertion(secret, claims);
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

  it("returns a single keywords task as one JSON delta", async () => {
    await withDoor(async () => {
      const assertion = await signAssertion(secret, claims);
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
      expect(deltas).toHaveLength(1);
      expect(JSON.parse(deltas[0]?.text ?? "{}")).toMatchObject({ keywords: ["alpha", "beta", "gamma"] });
      expect(events[events.length - 1]).toMatchObject({ type: "completed", outcome: "answered" });
      expect(await settledState(stores, "exec-kw")).toBe("completed");
    });
  });

  it("returns duplicates as a pointer without spending", async () => {
    await withDoor(async () => {
      const { hashRequestIdentity } = await import("../src/gateway/admission.js");
      const assertion = await signAssertion(secret, claims);
      const stores = fakeStores();
      await stores.exec.createExecution("exec-old", 1_700_000_000_000);
      const dupInput = { message: "Hello?", conversationId: CONV };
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
