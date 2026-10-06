import { describe, expect, it } from "vitest";
import {
  buildTutorChatMessages,
  buildTutorSystemPrompt,
  formatTutorCourseContext,
  getTutorConversationPhase,
  getTutorPhaseParameters,
} from "../src/agents/senior-educator/prompts/skillpassport/tutor-chat-v1.js";
import { runTutorChatTurn } from "../src/agents/senior-educator/tutor-chat.js";
import { POLICY } from "../src/config/policy.js";
import { dispatchEducator } from "../src/gateway/dispatchEducator.js";
import { signAssertion } from "../src/security/executionAuth.js";
import { fakeStores, fakeTransport, sseTextToEvents } from "./fakes.js";
import type { Meter, ModelPolicy } from "../src/integrations/llm/client.js";
import type { TutorCourseContext } from "@rareminds-eym/ai-protocol";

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

  it("builds the learner prompt with phase instructions and role defaulting", () => {
    const system = buildTutorSystemPrompt(course, "opening", "learner");
    expect(system).toContain('tutor for learners studying "Biology 101"');
    expect(system).toContain("FIRST MESSAGE BEHAVIOR");
    expect(buildTutorSystemPrompt(course, "exploring", "mystery-role")).toContain("EARLY CONVERSATION");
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
