import { describe, expect, it } from "vitest";
import { z } from "zod";
import { buildRouterPrompt } from "../src/orchestrator/prompts/v1.js";
import { planTurn } from "../src/orchestrator/index.js";
import { resolveAgentId, validatePlan } from "../src/orchestrator/planValidator.js";
import { WorkerError } from "../src/gateway/errors.js";
import { repairJson } from "../src/integrations/llm/jsonRepair.js";
import { PlanSchema } from "../src/orchestrator/planSchema.js";

describe("plan validation", () => {
  const task = {
    id: "t1",
    agentId: "career-talent-strategist",
    feature: "chat",
    input: {},
    dependsOn: [],
  };
  it("accepts a well-formed single-task plan", () => {
    expect(() => validatePlan({ kind: "delegate", tasks: [task], synthesis: "single" }, { maxHops: 2 })).not.toThrow();
  });

  it("denies unknown agents, dormant features, bad deps and hop overruns", () => {
    const badAgent = { ...task, agentId: "ghost" };
    expect(() => validatePlan({ kind: "delegate", tasks: [badAgent], synthesis: "single" }, { maxHops: 2 })).toThrowError(WorkerError);
    const dormant = { agentId: "growth-support-advisor", id: "t1", feature: "mentor", input: {}, dependsOn: [] };
    try {
      validatePlan({ kind: "delegate", tasks: [dormant], synthesis: "single" }, { maxHops: 2 });
      expect.unreachable();
    } catch (err) {
      expect((err as WorkerError).code).toBe("FEATURE_ACCESS_DENIED");
    }
    const selfDep = { ...task, dependsOn: ["t1"] };
    expect(() =>
      validatePlan({ kind: "delegate", tasks: [selfDep], synthesis: "single" }, { maxHops: 2 }),
    ).toThrowError(WorkerError);
    const missing = { ...task, dependsOn: ["t9"] };
    expect(() =>
      validatePlan({ kind: "delegate", tasks: [missing], synthesis: "single" }, { maxHops: 2 }),
    ).toThrowError(WorkerError);
    expect(() =>
      validatePlan(
        { kind: "delegate", tasks: [task, { ...task, id: "t2" }], synthesis: "single" },
        { maxHops: 1 },
      ),
    ).toThrowError(WorkerError);
  });

  it("passes clarify/unsupported through without agent checks", () => {
    expect(() => validatePlan({ kind: "clarify", question: "which stream?" }, { maxHops: 1 })).not.toThrow();
    expect(() => validatePlan({ kind: "unsupported", reason: "x" }, { maxHops: 1 })).not.toThrow();
  });

  it("enforces the admitted catalogue pair, not just agent identity", () => {    const eligible = [{ agentId: "career-talent-strategist", version: "1.0.0", useWhen: "chat", features: ["chat"] }];
    expect(() =>
      validatePlan({ kind: "delegate", tasks: [task], synthesis: "single" }, { maxHops: 2, eligible }),
    ).not.toThrow();
    // Enabled in the manifest but outside the admitted catalogue: denied.
    const narrow = [{ agentId: "career-talent-strategist", version: "1.0.0", useWhen: "kw", features: ["keywords"] }];
    try {
      validatePlan({ kind: "delegate", tasks: [task], synthesis: "single" }, { maxHops: 2, eligible: narrow });
      expect.unreachable();
    } catch (err) {
      expect((err as WorkerError).code).toBe("INVALID_INPUT");
    }
    // Without a catalogue the legacy manifest-only check still applies.
    expect(() =>
      validatePlan({ kind: "delegate", tasks: [task], synthesis: "single" }, { maxHops: 2 }),
    ).not.toThrow();
  });
});

describe("router prompt", () => {
  it("injects the eligible catalogue and no invented agents", () => {
    const messages = buildRouterPrompt({
      message: "hi",
      conversationId: "123e4567-e89b-12d3-a456-426614174000",
      eligible: [{ agentId: "career-talent-strategist", version: "1.0.0", useWhen: "chat", features: ["chat"] }],
      remainingTokens: 100,
    });
    const system = messages[0].content;
    expect(system).toContain("career-talent-strategist@1.0.0");
    expect(system).not.toContain("ghost");
  });
});

describe("json repair", () => {
  const schema = z.object({ a: z.number() }).strict();
  it("strips fences and extracts objects", () => {
    expect(repairJson('```json\n{"a": 1}\n```', schema)).toEqual({ a: 1 });
    expect(repairJson('noise {"a": 2} tail', schema)).toEqual({ a: 2 });
  });

  it("fails typed on garbage and schema mismatch", () => {
    expect(() => repairJson("no json here", schema)).toThrowError(WorkerError);
    expect(() => repairJson('{"a": "x"}', schema)).toThrowError(WorkerError);
    try {
      repairJson("no json", schema);
      expect.unreachable();
    } catch (err) {
      expect((err as WorkerError).code).toBe("INVALID_MODEL_OUTPUT");
    }
  });

  it("parses a planner-style plan", () => {
    const plan = repairJson(
      '{"kind":"delegate","tasks":[{"id":"t1","agentId":"career-talent-strategist","feature":"chat","input":{},"dependsOn":[]}],"synthesis":"single"}',
      PlanSchema,
    );
    expect(plan.kind).toBe("delegate");
  });
});

describe("versioned agent ids (live-fire: model echoes the prompt's id@version form)", () => {
  const versioned = {
    id: "t1",
    agentId: "career-talent-strategist@1.0.0",
    feature: "chat",
    input: {},
    dependsOn: [],
  };
  const eligible = [{ agentId: "career-talent-strategist", version: "1.0.0", useWhen: "chat", features: ["chat"] }];

  it("resolveAgentId accepts bare and pinned-versioned ids", () => {
    expect(resolveAgentId("career-talent-strategist")).toBe("career-talent-strategist");
    expect(resolveAgentId("career-talent-strategist@1.0.0")).toBe("career-talent-strategist");
  });

  it("resolveAgentId rejects unknown bases and wrong versions", () => {
    for (const raw of ["ghost", "ghost@1.0.0", "career-talent-strategist@9.9.9", "career-talent-strategist@", "@1.0.0"]) {
      try {
        resolveAgentId(raw);
        expect.unreachable(raw);
      } catch (err) {
        expect((err as WorkerError).code).toBe("INVALID_INPUT");
      }
    }
  });

  it("validatePlan admits the versioned id against manifest + catalogue", () => {
    expect(() =>
      validatePlan({ kind: "delegate", tasks: [versioned], synthesis: "single" }, { maxHops: 2, eligible }),
    ).not.toThrow();
    // Dormant features stay denied even in versioned form (growth feature still dormant).
    const dormant = { id: "t1", agentId: "growth-support-advisor@1.0.0", feature: "mentor", input: {}, dependsOn: [] };
    try {
      validatePlan({ kind: "delegate", tasks: [dormant], synthesis: "single" }, { maxHops: 2 });
      expect.unreachable();
    } catch (err) {
      expect((err as WorkerError).code).toBe("FEATURE_ACCESS_DENIED");
    }
  });

  it("planTurn resolves the versioned id from a stubbed model (golden repro)", async () => {
    const transport = {
      complete: async () => ({
        text: JSON.stringify({ kind: "delegate", tasks: [versioned], synthesis: "single" }),
        usage: null,
      }),
      stream: async function* () {},
    };
    const meter = { calls: [], record() {} };
    const plan = await planTurn(
      transport,
      { models: ["m"], maxTokens: 100, temperature: 0, timeoutMs: 1000 },
      meter as never,
      { message: "hi", conversationId: "123e4567-e89b-12d3-a456-426614174000", remainingTokens: 4000 },
      eligible,
    );
    expect(plan.kind).toBe("delegate");
  });

  it("planTurn still denies invented agents with or without versions", async () => {
    for (const agentId of ["ghost", "ghost@1.0.0"]) {
      const transport = {
        complete: async () => ({
          text: JSON.stringify({
            kind: "delegate",
            tasks: [{ id: "t1", agentId, feature: "chat", input: {}, dependsOn: [] }],
            synthesis: "single",
          }),
          usage: null,
        }),
        stream: async function* () {},
      };
      const meter = { calls: [], record() {} };
      await expect(
        planTurn(
          transport,
          { models: ["m"], maxTokens: 100, temperature: 0, timeoutMs: 1000 },
          meter as never,
          { message: "hi", conversationId: "123e4567-e89b-12d3-a456-426614174000", remainingTokens: 4000 },
          eligible,
        ),
      ).rejects.toThrowError(WorkerError);
    }
  });
});
