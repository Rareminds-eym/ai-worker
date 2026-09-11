import { describe, expect, it } from "vitest";
import { z } from "zod";
import { buildRouterPrompt } from "../src/orchestrator/prompts/v1.js";
import { validatePlan } from "../src/orchestrator/planValidator.js";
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
    const dormant = { ...task, feature: "keywords" };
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
