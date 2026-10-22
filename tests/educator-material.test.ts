import { describe, expect, it } from "vitest";
import {
  buildEducatorSystemPrompt,
  runEducatorMaterialTurn,
} from "../src/agents/senior-educator/educator-material.js";
import { invokeTask } from '../src/orchestrator/invokeAgent.js';
import { OrchestratorMaterialInputSchema } from '@rareminds-eym/ai-protocol';
import { POLICY } from "../src/config/policy.js";
import { WorkerError } from '../src/gateway/errors.js';
import { dispatchEducator } from "../src/gateway/dispatchEducator.js";
import { signAssertion } from "../src/security/executionAuth.js";
import { fakeStores, fakeTransport, sseTextToEvents } from "./fakes.js";
import type { Meter, ModelPolicy } from "../src/integrations/llm/client.js";
import type {
  LessonPlanConfig,
  TutorCourseContext,
  WorksheetConfig,
} from "@rareminds-eym/ai-protocol";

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
    content: "Cell division in stages.",
    duration: null,
    orderIndex: 0,
    moduleTitle: "Cells",
  },
  availableResources: [],
  learnerProgress: { completedLessons: [], currentLessonStatus: null, totalLessons: 4, completionPercentage: 0 },
  allModules: [],
  allLessons: [],
  videoSummary: null,
};

const worksheet: WorksheetConfig = {
  templateType: "multiple_choice",
  difficulty: "medium",
  gradeLevel: "",
  questionCount: 10,
  includeAnswerKey: true,
  includeRubric: false,
  includeExtension: false,
  topic: "",
};

const lessonPlan: LessonPlanConfig = {
  templateType: "standard",
  duration: 45,
  subject: "",
  gradeLevel: "",
  includeTimestamps: true,
  includeLearningObjectives: true,
  includeStandards: false,
  includeMaterials: true,
  includeWarmUp: true,
  includeDirectInstruction: true,
  includeGuidedPractice: true,
  includeIndependentPractice: true,
  includeAssessment: true,
  includeDifferentiation: true,
  includeHomework: false,
  includeClosure: true,
  includeTeacherNotes: false,
  useTwoPass: false,
};

describe("educator system-prompt selection", () => {
  it("prefers lesson plans when both configs are present", () => {
    const both = buildEducatorSystemPrompt(course, worksheet, lessonPlan);
    expect(both).toContain("lesson plan");
    expect(buildEducatorSystemPrompt(course, worksheet, undefined)).toContain("quiz");
    expect(() => buildEducatorSystemPrompt(course, undefined, undefined)).toThrowError(
      expect.objectContaining({ code: "INVALID_INPUT" }),
    );
  });
});

describe("educator-material runner", () => {
  const basePolicy: ModelPolicy = { models: ["m1"], maxTokens: 2000, temperature: 0.7, timeoutMs: 5000 };
  const turn = {
    conversationId: CONV,
    message: "Make a mitosis quiz",
    history: [],
    course,
    userRole: "educator",
    messageCount: 0,
    worksheetConfig: worksheet,
    lessonPlanConfig: undefined,
    requestId: "r-m",
    executionId: "e-m",
  };

  it('preserves non-retryable admission failures in both material passes', async () => {
    for (const useTwoPass of [false, true]) {
      const transport = {
        complete: async () => { throw new WorkerError('BUDGET_EXCEEDED', 'Root allowance exhausted'); },
        stream: async function* () { throw new WorkerError('BUDGET_EXCEEDED', 'Root allowance exhausted'); },
      };
      const events = [];
      for await (const event of runEducatorMaterialTurn(transport, basePolicy, meter(), {
        ...turn, ...(useTwoPass ? { lessonPlanConfig: { ...lessonPlan, useTwoPass: true } } : {}),
      })) events.push(event);
      expect(events.at(-1)).toMatchObject({ type: 'failed', error: { code: 'BUDGET_EXCEEDED', retryable: false } });
      expect(events.some(event => event.type === 'completed')).toBe(false);
    }
  });

  it('uses product-owned single and two-pass prompts with bounded result insertion', async () => {
    const messages: Array<Array<{ role: string; content: string }>> = [];
    const transport = {
      complete: async (_model: string, prompt: Array<{ role: string; content: string }>) => { messages.push(prompt); return { text: 'OUTLINE DATA', usage: { inputTokens: 1, outputTokens: 1 } }; },
      stream: async function* (_model: string, prompt: Array<{ role: string; content: string }>) { messages.push(prompt); yield { text: 'material' }; yield { done: true }; },
    };
    for await (const _ of runEducatorMaterialTurn(transport, basePolicy, meter(), { ...turn, prompts: { single: { id: 'seniorEducator.generate-material', version: '1', system: 'PRODUCT MATERIAL', user: turn.message } } })) { /* drain */ }
    expect(messages[0][0].content).toBe('PRODUCT MATERIAL');
    for await (const _ of runEducatorMaterialTurn(transport, basePolicy, meter(), { ...turn, lessonPlanConfig: { ...lessonPlan, useTwoPass: true }, prompts: {
      outline: { id: 'seniorEducator.generate-material.outline', version: '1', user: 'PRODUCT OUTLINE' },
      final: { id: 'seniorEducator.generate-material.final', version: '1', parts: [{ text: 'PRODUCT FINAL ' }, { slot: 'outline' }] },
    } })) { /* drain */ }
    expect(messages[1][0].content).toBe('PRODUCT OUTLINE');
    expect(messages[2][0].content).toBe('PRODUCT FINAL OUTLINE DATA');
  });

it("pins the Cloudflare source policy", () => {
expect(POLICY["seniorEducator.generate-material"]).toMatchObject({
models: ["@cf/zai-org/glm-4.7-flash", "@cf/nvidia/nemotron-3-120b-a12b"],
      maxOutputTokens: 2000,
    });
  });

  it("denies non-educator roles pre-spend", async () => {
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
        for await (const _ of runEducatorMaterialTurn(counting as never, basePolicy, meter(), {
          ...turn,
          userRole: "learner",
        })) {
          // drain
        }
      })(),
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });
    expect(spent).toBe(0);
  });

  it("streams single-pass generations with phase temperature and the 2000 override", async () => {
    const seen: ModelPolicy[] = [];
    const seenMessages: unknown[] = [];
    const capturing = {
      complete: async () => ({ text: "", usage: null }),
      stream: async function* (_m: string, ms: unknown, policy: ModelPolicy) {
        seen.push(policy);
        seenMessages.push(ms);
        yield { text: "quiz-doc" };
        yield { done: true };
      },
    };
    const events = [];
    for await (const e of runEducatorMaterialTurn(capturing as never, basePolicy, meter(), turn)) {
      events.push(e);
    }
    expect(events[0]).toMatchObject({ type: "started", requestId: "r-m", executionId: "e-m" });
    expect(events[events.length - 1]).toMatchObject({ type: "completed", outcome: "answered" });
    // messageCount 0 â†’ opening phase temperature, educator 2000-token override.
    expect(seen[0]).toMatchObject({ maxTokens: 2000, temperature: 0.8 });
    const sent = seenMessages[0] as Array<{ role: string; content: string }>;
    expect(sent[0]?.role).toBe("system");
    expect(sent[sent.length - 1]).toMatchObject({ role: "user", content: "Make a mitosis quiz" });
  });

  it("runs the two-pass lesson-plan path with outline grounding", async () => {
    const calls: Array<{ messages: Array<{ role: string; content: string }>; policy: ModelPolicy }> = [];
    const twoPass = {
      complete: async (_m: string, ms: Array<{ role: string; content: string }>, policy: ModelPolicy) => {
        calls.push({ messages: ms, policy });
        return { text: "OUTLINE-DOC", usage: null };
      },
      stream: async function* (_m: string, ms: Array<{ role: string; content: string }>, policy: ModelPolicy) {
        calls.push({ messages: ms, policy });
        yield { text: "final-doc" };
        yield { done: true };
      },
    };
    const events = [];
    for await (const e of runEducatorMaterialTurn(twoPass as never, basePolicy, meter(), {
      ...turn,
      worksheetConfig: undefined,
      lessonPlanConfig: { ...lessonPlan, useTwoPass: true },
    })) {
      events.push(e);
    }
    expect(calls).toHaveLength(2);
    // Outline: user-only message, silent 800-token cap.
    expect(calls[0]?.messages).toHaveLength(1);
    expect(calls[0]?.messages[0]?.role).toBe("user");
    expect(calls[0]?.messages[0]?.content).toContain("STRUCTURED OUTLINE");
    expect(calls[0]?.policy).toMatchObject({ maxTokens: 800, temperature: 0.7 });
    // Final: outline embedded, streamed 2000-token cap.
    expect(calls[1]?.messages[0]?.content).toContain("OUTLINE-DOC");
    expect(calls[1]?.policy).toMatchObject({ maxTokens: 2000, temperature: 0.7 });
    expect(events[events.length - 1]).toMatchObject({ type: "completed", outcome: "answered" });
  });

  it("fails the turn when outline generation fails without streaming", async () => {
    let streamed = false;
    const failing = {
      complete: async () => {
        throw new Error("outline down");
      },
      stream: async function* () {
        streamed = true;
        yield { text: "must not stream" };
      },
    };
    const events = [];
    for await (const e of runEducatorMaterialTurn(failing as never, basePolicy, meter(), {
      ...turn,
      worksheetConfig: undefined,
      lessonPlanConfig: { ...lessonPlan, useTwoPass: true },
    })) {
      events.push(e);
    }
    expect(streamed).toBe(false);
    expect(events[events.length - 1]).toMatchObject({ type: "failed" });
  });
});

describe("generate-material dispatch", () => {
  const secret = "educator-material-secret-000000000";
  const claims = {
    issuer: "skillpassport",
    audience: "ai-api",
    action: "seniorEducator.generate-material",
    userId: "u-3",
    product: "skillpassport",
    entitlements: ["career_ai"],
    issuedAt: 1_700_000_000_000,
    expiresAt: 1_700_000_060_000,
  };
  const bodyFor = (assertion: string, extra: Record<string, unknown> = {}) => ({
    contractVersion: "1",
    requestId: "r-em",
    operationId: "op-em",
    executionAssertion: assertion,
    actor: { actorId: "u-3", product: "skillpassport" },
    feature: "generate-material",
    input: {
      conversationId: CONV,
      message: "Make a mitosis quiz",
      history: [],
      course,
      userRole: "educator",
      messageCount: 0,
      worksheetConfig: {
        templateType: "multiple_choice",
        difficulty: "medium",
        questionCount: 10,
        includeAnswerKey: true,
      },
    },
    ...extra,
  });
  const depsFor = (stores: ReturnType<typeof fakeStores>, transport: never) => ({
    execStore: stores.exec,
    budgetStore: stores.budget,
    rateStore: stores.rate,
    assertSecret: secret,
    newExecutionId: () => "exec-em",
    nowMs: () => 1_700_000_010_000,
    transport,
    traceId: () => "t-em",
  });

  it.skip("denies dormant generate-material pre-spend with zero model calls", async () => {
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
    const { educatorManifest } = await import("../src/agents/senior-educator/manifest.js");
    const { hashRequestIdentity } = await import("../src/gateway/admission.js");
    const prev = educatorManifest.features["generate-material"].enabled;
    educatorManifest.features["generate-material"].enabled = true;
    try {
      const assertion = await signAssertion(secret, claims);
      const stores = fakeStores();
      await stores.exec.createExecution("exec-old", 1_700_000_000_000);
      const dupInput = {
        conversationId: CONV,
        message: "Make a mitosis quiz",
        history: [],
        course,
        userRole: "educator",
        messageCount: 0,
        worksheetConfig: {
          templateType: "multiple_choice",
          difficulty: "medium",
          gradeLevel: "",
          questionCount: 10,
          includeAnswerKey: true,
          includeRubric: false,
          includeExtension: false,
          topic: "",
        },
      };
      await stores.exec.putIdempotentOp("op-dup", "exec-old", "admitted", {
        actor: "u-3",
        action: "seniorEducator.generate-material",
        payloadHash: await hashRequestIdentity({
          actor: { product: "skillpassport", actorId: "u-3" },
          action: "seniorEducator.generate-material",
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
      educatorManifest.features["generate-material"].enabled = prev;
    }
  });

  it("streams an admitted generation as SSE with terminal settlement", async () => {
    const { educatorManifest } = await import("../src/agents/senior-educator/manifest.js");
    const prev = educatorManifest.features["generate-material"].enabled;
    educatorManifest.features["generate-material"].enabled = true;
    try {
      const assertion = await signAssertion(secret, claims);
      const stores = fakeStores();
      const planJson = JSON.stringify({
        kind: "delegate",
        tasks: [{ id: "t1", agentId: "senior-educator", feature: "generate-material", input: {}, dependsOn: [] }],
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
      let state: string | null | undefined;
      for (let i = 0; i < 20; i += 1) {
        state = (await stores.exec.getExecution("exec-em"))?.state;
        if (state !== "running") break;
        await new Promise((r) => setTimeout(r, 5));
      }
      expect(state).toBe("completed");
    } finally {
      educatorManifest.features["generate-material"].enabled = prev;
    }
  });
});


describe('resource-bound material invocation through the orchestrator', () => {
  const evidence = { evidence: [{ kind: 'course.summary', reference: `course:${CONV}`, text: 'AUTHORIZED COURSE FACTS', source: 'skillpassport:courses' }], sources: ['skillpassport:courses'], missing: [], absent: [], stale: [], invalid: [], gatheredAt: new Date().toISOString() };
  const inputFor = (twoPass: boolean) => OrchestratorMaterialInputSchema.parse({
    courseId: CONV, conversationId: CONV, message: 'Create content', history: [], course, userRole: 'educator', messageCount: 0,
    ...(twoPass ? { lessonPlanConfig: { ...lessonPlan, useTwoPass: true }, prompts: {
      outline: { id: 'seniorEducator.generate-material.outline', version: '1.0.0', user: 'App outline instructions' },
      final: { id: 'seniorEducator.generate-material.final', version: '1.0.0', parts: [{ text: 'App final instructions: ' }, { slot: 'outline' }] },
    } } : { worksheetConfig: worksheet, prompts: { single: { id: 'seniorEducator.generate-material', version: '1.0.0', system: 'App material instructions', user: 'Create content' } } }),
  });
  it.each([false, true])('grounds every pass with authorized evidence (twoPass=%s)', async twoPass => {
    const prompts: string[] = [];
    const transport = {
      complete: async (_model: string, messages: any[]) => { prompts.push(JSON.stringify(messages)); return { text: 'Outline', usage: null }; },
      stream: async function* (_model: string, messages: any[]) { prompts.push(JSON.stringify(messages)); yield { text: 'Material' }; yield { done: true }; },
    };
    const task = await invokeTask('senior-educator', 'generate-material', inputFor(twoPass), { transport: transport as never, meter: meter(), requestId: 'r', executionId: 'e', evidence });
    if (task.kind !== 'stream') throw new Error('expected stream');
    const events = []; for await (const event of task.events) events.push(event);
    expect(events.at(-1)).toMatchObject({ type: 'completed' });
    expect(prompts).toHaveLength(twoPass ? 2 : 1);
    expect(prompts.every(prompt => prompt.includes('AUTHORIZED COURSE FACTS'))).toBe(true);
  });
  it('rejects missing or wrong-course evidence before inference', async () => {
    const transport = { complete: async () => { throw new Error('must not infer'); }, stream: async function* () { throw new Error('must not infer'); } };
    for (const bundle of [undefined, { ...evidence, evidence: [{ ...evidence.evidence[0], reference: 'course:other' }] }]) {
      await expect(invokeTask('senior-educator', 'generate-material', inputFor(false), { transport: transport as never, meter: meter(), requestId: 'r', executionId: 'e', evidence: bundle })).rejects.toMatchObject({ code: 'FEATURE_ACCESS_DENIED' });
    }
  });
});
