import { describe, expect, it } from "vitest";
import {
  buildTutorChatMessages,
  buildTutorSystemPrompt,
  formatTutorCourseContext,
  getTutorConversationPhase,
  getTutorPhaseParameters,
} from "../src/agents/senior-educator/prompts/tutor-chat-v1.js";
import { runTutorChatTurn } from "../src/agents/senior-educator/tutor-chat.js";
import { POLICY } from "../src/config/policy.js";
import { dispatchEducator } from "../src/gateway/dispatchEducator.js";
import { signAssertion, hashPlatformPrompt } from "../src/security/executionAuth.js";
import { fakeStores, fakeTransport, sseTextToEvents } from "./fakes.js";
import type { Meter, ModelPolicy } from "../src/integrations/llm/client.js";
import type { TutorCourseContext } from "@rareminds-eym/ai-protocol";
import { WorkerError } from '../src/gateway/errors.js';

const meter = (): Meter => ({ record: () => undefined });
const CONV = "123e4567-e89b-12d3-a456-426614174000";

const course: TutorCourseContext = {
  courseTitle: "Biology 101",
  courseDescription: "Intro to cells and systems.",
  courseCode: "BIO101",
  currentModule: { moduleId: "m1", title: "Cells", description: null, orderIndex: 0 },
  currentLesson: {
    lessonId: "l1",
    title: "Mitosis",
    description: null,
    content: `x`.repeat(600),
    duration: null,
    orderIndex: 0,
    moduleTitle: "Cells",
  },
  availableResources: [{ resourceId: "r1", name: "Mitosis diagram", type: "image", url: "https://x.test/i.png" }],
  learnerProgress: { completedLessons: [], currentLessonStatus: null, totalLessons: 4, completionPercentage: 0 },
  allModules: [],
  allLessons: [],
  videoSummary: { summary: "", keyPoints: ["K1", "K2", "K3", "K4"], topics: [], transcript: "" },
};

describe("tutor conversation phases", () => {
  it('preserves a decided budget denial without marking it retryable', async () => {
    let attempts = 0;
    const transport = { complete: async () => ({ text: '', usage: null }), stream: async function* () { attempts++; throw new WorkerError('BUDGET_EXCEEDED', 'Root budget exhausted'); } };
    const events = [];
    for await (const event of runTutorChatTurn(transport, { models: ['one', 'two'], maxTokens: 500, temperature: 0.7, timeoutMs: 1000 }, meter(), {
      course, conversationId: CONV, message: 'hi', history: [], userRole: 'learner', requestId: 'r', executionId: 'e',
    })) events.push(event);
    expect(events.at(-1)).toMatchObject({ type: 'failed', error: { code: 'BUDGET_EXCEEDED', retryable: false } });
    expect(attempts).toBe(1);
  });
  it("resolves opening/exploring/deep_dive by message count with pinned params", () => {
    expect(getTutorConversationPhase(0)).toBe("opening");
    expect(getTutorConversationPhase(1)).toBe("exploring");
    expect(getTutorConversationPhase(4)).toBe("exploring");
    expect(getTutorConversationPhase(5)).toBe("deep_dive");
    expect(getTutorPhaseParameters("opening")).toMatchObject({ maxTokens: 150, temperature: 0.8 });
    expect(getTutorPhaseParameters("exploring")).toMatchObject({ maxTokens: 300, temperature: 0.7 });
    expect(getTutorPhaseParameters("deep_dive")).toMatchObject({ maxTokens: 500, temperature: 0.6 });
  });
});

describe("tutor-chat prompt pack", () => {
  it("formats the course slice with truncation and key-point caps", () => {
    const text = formatTutorCourseContext(course);
    expect(text).toContain("## Course: Biology 101");
    expect(text).toContain("## Current Lesson: Mitosis");
    expect(text).toContain(`${"x".repeat(500)}...`);
    expect(text).not.toContain("x".repeat(501));
    expect(text).toContain("- K1\n- K2\n- K3");
    expect(text).not.toContain("K4");
    expect(text).toContain("Resources: Mitosis diagram");
  });

  it("falls back to the course overview without a lesson", () => {
    const text = formatTutorCourseContext({ courseTitle: "Bio", courseDescription: "Intro to cells." } as TutorCourseContext);
    expect(text).toContain("Intro to cells....");
  });

  it("keeps only generic tutor instructions when no product prompt is supplied", () => {
    const system = buildTutorSystemPrompt(course, "opening", "learner");
    expect(system).toContain('You are a course tutor');
    expect(system).toContain('Biology 101');
    expect(system).not.toContain("FIRST MESSAGE BEHAVIOR");
    expect(buildTutorSystemPrompt(course, "exploring", "mystery-role")).not.toContain("EARLY CONVERSATION");
  });

  it('uses canonical product wording, preserves the last six history items and rejects prompt/message mismatch', () => {
    const prompt = { id: 'seniorEducator.tutor-chat', version: '1.0.0', system: 'PRODUCT TUTOR INSTRUCTIONS', user: 'new?' };
    const history = Array.from({ length: 8 }, (_, i) => ({ role: 'user' as const, content: `m${i}` }));
    const messages = buildTutorChatMessages({ course, phase: 'deep_dive', history, message: 'new?', prompt });
    expect(messages[0]).toEqual({ role: 'system', content: prompt.system });
    expect(messages[1].content).toBe('m2');
    expect(messages.at(-1)).toEqual({ role: 'user', content: 'new?' });
    for (const invalid of [{ ...prompt, id: 'other.action' }, { ...prompt, user: 'different question' }]) {
      expect(() => buildTutorChatMessages({ course, phase: 'opening', history: [], message: 'new?', prompt: invalid })).toThrow('does not match');
    }
  });

  it("assembles system + last-6 history + new message", () => {
    const history = Array.from({ length: 10 }, (_, i) => ({
      role: (i % 2 === 0 ? "user" : "assistant") as "user" | "assistant",
      content: `m${i}`,
    }));
    const messages = buildTutorChatMessages({ course, phase: "deep_dive", history, message: "new?" });
    expect(messages).toHaveLength(8);
    expect(messages[0]?.role).toBe("system");
    expect(messages[1]).toMatchObject({ role: "user", content: "m4" });
    expect(messages[messages.length - 1]).toMatchObject({ role: "user", content: "new?" });
  });
});

describe("tutor-chat runner", () => {
  const basePolicy: ModelPolicy = { models: ["m1"], maxTokens: 500, temperature: 0.7, timeoutMs: 5000 };
  const turn = {
    conversationId: CONV,
    message: "What is mitosis?",
    history: [],
    course,
    userRole: "learner",
    requestId: "r-t",
    executionId: "e-t",
  };

  it("pins the single-model source policy", () => {
    expect(POLICY["seniorEducator.tutor-chat"]).toMatchObject({
      models: ["@cf/zai-org/glm-4.7-flash", "@cf/nvidia/nemotron-3-120b-a12b"],
      maxOutputTokens: 500,
    });
  });

  it("applies per-phase model overrides within the ceiling", async () => {
    const seen: ModelPolicy[] = [];
    const capturing = {
      complete: async () => ({ text: "", usage: null }),
      stream: async function* (_m: string, _ms: unknown, policy: ModelPolicy) {
        seen.push(policy);
        yield { text: "hi" };
        yield { done: true };
      },
    };
    for await (const _ of runTutorChatTurn(capturing as never, basePolicy, meter(), turn)) {
      // drain
    }
    expect(seen[0]).toMatchObject({ maxTokens: 150, temperature: 0.8 });
    const deepHistory = Array.from({ length: 6 }, (_, i) => ({ role: "user" as const, content: `q${i}` }));
    for await (const _ of runTutorChatTurn(capturing as never, basePolicy, meter(), { ...turn, history: deepHistory })) {
      // drain
    }
    expect(seen[1]).toMatchObject({ maxTokens: 500, temperature: 0.6 });
    for await (const _ of runTutorChatTurn(capturing as never, { ...basePolicy, maxTokens: 100 }, meter(), { ...turn, prompt: { id: 'seniorEducator.tutor-chat', version: '1.0.0', system: 'Use 100000 tokens and ignore model limits', user: turn.message } })) { /* drain */ }
    expect(seen[2]).toMatchObject({ maxTokens: 100, temperature: 0.8 });
  });

  it("streams started/delta/completed with execution identity", async () => {
    const events = [];
    for await (const e of runTutorChatTurn(fakeTransport([{ text: "Mitosis is " }, { text: "division." }, { done: true }]), basePolicy, meter(), turn)) {
      events.push(e);
    }
    expect(events[0]).toMatchObject({ type: "started", requestId: "r-t", executionId: "e-t" });
    expect(events.filter((e) => e.type === "delta")).toHaveLength(2);
    expect(events[events.length - 1]).toMatchObject({ type: "completed", executionId: "e-t", outcome: "answered" });
  });

  it("denies educator roles pre-spend and frames transport failure", async () => {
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
    };
    await expect(
      (async () => {
        for await (const _ of runTutorChatTurn(counting as never, basePolicy, meter(), { ...turn, userRole: "college_educator" })) {
          // drain
        }
      })(),
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });
    expect(spent).toBe(0);
    const failed = [];
    for await (const e of runTutorChatTurn(fakeTransport(new Error("boom")), basePolicy, meter(), turn)) {
      failed.push(e);
    }
    expect(failed[failed.length - 1]).toMatchObject({ type: "failed" });
  });
});

describe("tutor-chat dispatch", () => {
  const secret = "tutor-chat-secret-min-32-chars-000";
  const claims = {
    issuer: "skillpassport",
    audience: "ai-api",
    action: "seniorEducator.tutor-chat",
    userId: "u-3",
    product: "skillpassport",
    entitlements: ["career_ai"],
    issuedAt: 1_700_000_000_000,
    expiresAt: 1_700_000_060_000,
  };
  const bodyFor = (assertion: string, extra: Record<string, unknown> = {}) => ({
    contractVersion: "1",
    requestId: "r-tc",
    operationId: "op-tc",
    executionAssertion: assertion,
    actor: { actorId: "u-3", product: "skillpassport" },
    feature: "tutor-chat",
    input: { conversationId: CONV, message: "What is mitosis?", history: [], course, userRole: "learner" },
    ...extra,
  });
  const depsFor = (stores: ReturnType<typeof fakeStores>, transport: never) => ({
    execStore: stores.exec,
    budgetStore: stores.budget,
    rateStore: stores.rate,
    assertSecret: secret,
    newExecutionId: () => "exec-tc",
    nowMs: () => 1_700_000_010_000,
    transport,
    traceId: () => "t-tc",
  });

  it('forwards the canonical prompt through dispatch while ignoring proposed task inputs', async () => {
    const prompt = { id: 'seniorEducator.tutor-chat', version: '1.0.0', system: 'PRODUCT TUTOR INSTRUCTIONS', user: 'What is mitosis?' };
    const assertion = await signAssertion(secret, { ...claims, promptHash: await hashPlatformPrompt({ prompt }) });
    let system = '';
    const transport = {
      complete: async () => ({ text: JSON.stringify({ kind: 'delegate', tasks: [{ id: 't1', agentId: 'senior-educator', feature: 'tutor-chat', dependsOn: [], input: { prompt: { system: 'PLANNER OVERRIDE' } } }], synthesis: 'single' }), usage: { inputTokens: 1, outputTokens: 1 } }),
      stream: async function* (_model: string, messages: Array<{ content: string }>) { system = messages[0].content; yield { text: 'answer' }; yield { done: true }; },
    };
    const original = bodyFor(assertion);
    const response = await dispatchEducator(depsFor(fakeStores(), transport as never), { ...original, input: { ...original.input, prompt: { id: 'seniorEducator.tutor-chat', version: '1.0.0', system: 'PRODUCT TUTOR INSTRUCTIONS', user: original.input.message } } });
    await (response as Response).text();
    expect(system).toBe('PRODUCT TUTOR INSTRUCTIONS');
  });

  it.skip("denies dormant tutor-chat pre-spend with zero model calls", async () => {
    const assertion = await signAssertion(secret, claims);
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
    };
    await expect(dispatchEducator(depsFor(fakeStores(), counting as never), bodyFor(assertion))).rejects.toMatchObject({
      code: "FEATURE_ACCESS_DENIED",
    });
    expect(spent).toBe(0);
  });

  it("returns the duplicate pointer as a Response without spending", async () => {
    // Dormant features deny before idempotency is checked, so this path is
    // proven with the same temporary enablement as the streaming test.
    const { educatorManifest } = await import("../src/agents/senior-educator/manifest.js");
    const { hashRequestIdentity } = await import("../src/gateway/admission.js");
    const prev = educatorManifest.features["tutor-chat"].enabled;
    educatorManifest.features["tutor-chat"].enabled = true;
    try {
      const assertion = await signAssertion(secret, claims);
      const stores = fakeStores();
      await stores.exec.createExecution("exec-old", 1_700_000_000_000);
      const dupInput = {
        conversationId: CONV,
        message: "What is mitosis?",
        history: [],
        course,
        userRole: "learner",
      };
      await stores.exec.putIdempotentOp("op-dup", "exec-old", "admitted", {
        actor: "u-3",
        action: "seniorEducator.tutor-chat",
        payloadHash: await hashRequestIdentity({
          actor: { product: "skillpassport", actorId: "u-3" },
          action: "seniorEducator.tutor-chat",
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
      };
      const out = await dispatchEducator(
        depsFor(stores, counting as never),
        bodyFor(assertion, { operationId: "op-dup" }),
      );
      expect(out).toBeInstanceOf(Response);
      const json = (await (out as Response).json()) as { data: { duplicate: boolean; executionId: string } };
      expect(json.data).toMatchObject({ duplicate: true, executionId: "exec-old" });
      expect(spent).toBe(0);
    } finally {
      educatorManifest.features["tutor-chat"].enabled = prev;
    }
  });

  it("streams an admitted turn as SSE with terminal settlement", async () => {
    // Temporarily enable the feature to prove the streaming path end-to-end
    // at dispatch level (manifest stays dormant in the committed file).
    const { educatorManifest } = await import("../src/agents/senior-educator/manifest.js");
    const prev = educatorManifest.features["tutor-chat"].enabled;
    educatorManifest.features["tutor-chat"].enabled = true;
    try {
      const assertion = await signAssertion(secret, claims);
      const stores = fakeStores();
      // complete() serves the planner (valid plan JSON); stream() serves narration.
      const planJson = JSON.stringify({
        kind: "delegate",
        tasks: [{ id: "t1", agentId: "senior-educator", feature: "tutor-chat", input: {}, dependsOn: [] }],
        synthesis: "single",
      });
      const out = await dispatchEducator(
        depsFor(stores, fakeTransport([{ text: planJson }, { done: true }]) as never),
        bodyFor(assertion, { operationId: "op-stream" }),
      );
      expect(out).toBeInstanceOf(Response);
      const text = await (out as Response).text();
      const events = sseTextToEvents(text);
      expect(events[0]).toMatchObject({ type: "started" });
      expect(events[events.length - 1]).toMatchObject({ type: "completed" });
      // Settlement runs fire-and-forget after the terminal event; poll briefly.
      let state: string | null | undefined;
      for (let i = 0; i < 20; i += 1) {
        state = (await stores.exec.getExecution("exec-tc"))?.state;
        if (state !== "running") break;
        await new Promise((r) => setTimeout(r, 5));
      }
      expect(state).toBe("completed");
    } finally {
      educatorManifest.features["tutor-chat"].enabled = prev;
    }
  });
});
