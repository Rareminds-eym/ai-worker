import { describe, expect, it, vi } from "vitest";
import { executeAnalysisJob } from "../src/workflows/analysis/jobs.js";
import { executeEvaluationJob } from "../src/workflows/artifact-evaluation/jobs.js";
import { scheduleDurableJob, workflowBindingFor } from "../src/services/workflowService.js";
import { readAcceptedPlan } from "../src/services/planStore.js";
import { dispatchEducator } from "../src/gateway/dispatchEducator.js";
import { signAssertion } from "../src/security/executionAuth.js";
import { fakeStores, fakeTransport } from "./fakes.js";
import type { Meter, ModelTransport } from "../src/integrations/llm/client.js";
import type { JobPorts } from "../src/workflows/shared/jobPorts.js";

vi.mock("../src/workflows/analysis.js", () => ({
  runAnalysisWorkflow: vi.fn(),
}));

vi.mock("../src/agents/senior-educator/evaluation.js", () => ({
  runGradeSubmission: vi.fn(),
}));

import { runAnalysisWorkflow } from "../src/workflows/analysis.js";
import { runGradeSubmission } from "../src/agents/senior-educator/evaluation.js";

const meter = (): Meter => ({ record: () => undefined });
const step = { do: async (_name: string, fn: () => Promise<never>) => fn() };

function ports(
  stores: ReturnType<typeof fakeStores>,
  transport: ModelTransport,
): JobPorts {
  return {
    execStore: stores.exec,
    budgetStore: stores.budget,
    transport,
    internalSecret: "internal",
    internalBaseUrl: "https://sp.test",
    embedding: undefined,
    sendUsage: undefined,
    nowMs: () => 1_700_000_010_000,
  };
}

const analysisParams = {
  executionId: "exec-a",
  operationId: "op-a",
  requestId: "r-a",
  traceId: "t-a",
  attemptId: "11111111-1111-4111-8111-111111111111",
  gradeLevel: "middle",
  userId: "u-1",
  manifestVersion: "1.0.0",
  planningUsage: { inputTokens: 10 as number | null, outputTokens: 5 as number | null },
};

const evalParams = {
  executionId: "exec-e",
  operationId: "op-e",
  requestId: "r-e",
  traceId: "t-e",
  userId: "u-9",
  input: {
    artifactId: "art-1",
    artifactType: "final" as const,
    passingScore: 60 as number | null,
    totalScore: 100,
    questions: [],
    answers: [],
    attemptNo: 1,
    evaluationContext: null,
  },
  manifestVersion: "1.0.0",
  planningUsage: { inputTokens: 3 as number | null, outputTokens: 2 as number | null },
};

describe("workflowService", () => {
  it("rejects unknown actions and missing bindings", async () => {
    await expect(
      scheduleDurableJob({}, "bogus.action" as never, "exec-x", {}),
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });
    await expect(
      scheduleDurableJob({}, "assessment.analyze", "exec-x", {}),
    ).rejects.toMatchObject({ code: "INTERNAL_ERROR" });
    expect(() => workflowBindingFor({}, "assessment.analyze")).toThrowError();
  });

  it("schedules under stable ids and reconciles lost acknowledgements", async () => {
    const created: Array<{ id: string; params: unknown }> = [];
    const binding = {
      create: async (options: { id: string; params?: unknown }) => {
        if (created.some((c) => c.id === options.id)) throw new Error("exists");
        created.push({ id: options.id, params: options.params });
        return { id: options.id };
      },
      get: async (id: string) => (created.some((c) => c.id === id) ? { id } : null),
    };
    const first = await scheduleDurableJob(
      { ANALYSIS_WORKFLOW: binding },
      "assessment.analyze",
      "exec-stable",
      { attemptId: "a" },
    );
    expect(first).toMatchObject({ workflowId: "exec-stable", created: true });
    // Lost ack: same id already exists — no second job, same identity back.
    const second = await scheduleDurableJob(
      { ANALYSIS_WORKFLOW: binding },
      "assessment.analyze",
      "exec-stable",
      { attemptId: "a" },
    );
    expect(second).toMatchObject({ workflowId: "exec-stable", created: false });
    expect(created).toHaveLength(1);
  });
});

describe("AnalysisWorkflow execution", () => {
  it("returns cancelled early with zero spend when already terminal", async () => {
    const stores = fakeStores();
    await stores.exec.createExecution("exec-a", 1, { userId: "u-1", product: "skillpassport", action: "x" });
    await stores.exec.transitionTerminal("exec-a", "cancelled", "cancelled", 2);
    let spent = 0;
    const counting = {
      complete: async () => {
        spent += 1;
        throw new Error("must not spend");
      },
      stream: async function* () {},
    } as never;
    const out = await executeAnalysisJob(ports(stores, counting), analysisParams, step as never);
    expect(out).toMatchObject({ state: "cancelled" });
    expect(spent).toBe(0);
    expect(vi.mocked(runAnalysisWorkflow)).not.toHaveBeenCalled();
  });

  it("executes, settles completed and folds planning usage into the outbox", async () => {
    const stores = fakeStores();
    await stores.exec.createExecution("exec-a", 1, { userId: "u-1", product: "skillpassport", action: "x" });
    await stores.budget.reserve("exec-a", 12000, 12000);
    vi.mocked(runAnalysisWorkflow).mockResolvedValueOnce({ gradeLevel: "middle" } as never);
    const out = await executeAnalysisJob(
      ports(stores, fakeTransport([]) as never),
      analysisParams,
      step as never,
    );
    expect(out).toMatchObject({ state: "completed" });
    const rec = await stores.exec.getExecution("exec-a");
    expect(rec?.state).toBe("completed");
    const rows = await stores.exec.listUndelivered(10);
    expect(rows).toHaveLength(1);
    const event = await stores.exec.getOutbox(rows[0]?.id ?? -1);
    const body = JSON.parse(String(event?.event)) as { inputTokens: number; outputTokens: number; attempts: number };
    expect(body.inputTokens).toBe(10);
    expect(body.outputTokens).toBe(5);
    expect(body.attempts).toBeGreaterThanOrEqual(1);
  });

  it("settles failed without throwing when execution fails", async () => {
    const stores = fakeStores();
    await stores.exec.createExecution("exec-a", 1, { userId: "u-1", product: "skillpassport", action: "x" });
    await stores.budget.reserve("exec-a", 12000, 12000);
    vi.mocked(runAnalysisWorkflow).mockRejectedValueOnce(new Error("boom"));
    const out = await executeAnalysisJob(
      ports(stores, fakeTransport([]) as never),
      analysisParams,
      step as never,
    );
    expect(out).toMatchObject({ state: "failed" });
    const rec = await stores.exec.getExecution("exec-a");
    expect(rec?.state).toBe("failed");
  });
});

describe("ArtifactEvaluationWorkflow execution", () => {
  it("settles completed for fallback proposals exactly like the bounded path", async () => {
    const stores = fakeStores();
    await stores.exec.createExecution("exec-e", 1, { userId: "u-9", product: "lte", action: "y" });
    await stores.budget.reserve("exec-e", 48000, 48000);
    vi.mocked(runGradeSubmission).mockResolvedValueOnce({
      decision: "human_review",
      overallScore: 0,
    } as never);
    const out = await executeEvaluationJob(
      ports(stores, fakeTransport([]) as never),
      evalParams,
      step as never,
    );
    expect(out).toMatchObject({ state: "completed" });
    const rec = await stores.exec.getExecution("exec-e");
    expect(rec?.state).toBe("completed");
  });
});

describe("durable dispatch", () => {
  const secret = "durable-secret-min-32-chars-000000";
  const analyzeClaims = {
    issuer: "skillpassport",
    audience: "ai-api",
    action: "seniorEducator.analyze",
    userId: "u-3",
    product: "skillpassport",
    entitlements: ["career_ai"],
    issuedAt: 1_700_000_000_000,
    expiresAt: 1_700_000_060_000,
  };
  const depsFor = (stores: ReturnType<typeof fakeStores>, extra: Record<string, unknown> = {}) => ({
    execStore: stores.exec,
    budgetStore: stores.budget,
    rateStore: stores.rate,
    assertSecret: secret,
    newExecutionId: () => "exec-job",
    nowMs: () => 1_700_000_010_000,
    transport: fakeTransport([
      {
        text: JSON.stringify({
          kind: "delegate",
          tasks: [{ id: "t1", agentId: "senior-educator", feature: "analyze", input: {}, dependsOn: [] }],
          synthesis: "single",
        }),
      },
      { done: true },
    ]) as never,
    traceId: () => "t-job",
    internalSecret: "internal",
    internalBaseUrl: "https://sp.test",
    ...extra,
  });

  it("returns job identity with the recorded plan for analyze", async () => {
    const { educatorManifest } = await import("../src/agents/senior-educator/manifest.js");
    const prev = educatorManifest.features["analyze"].enabled;
    educatorManifest.features["analyze"].enabled = true;
    try {
      const assertion = await signAssertion(secret, analyzeClaims);
      const stores = fakeStores();
      const scheduled: Array<{ id: string; params: unknown }> = [];
      const out = await dispatchEducator(
        depsFor(stores, {
          analysisWorkflow: {
            create: async (options: { id: string; params?: unknown }) => {
              scheduled.push({ id: options.id, params: options.params });
              return { id: options.id };
            },
            get: async () => null,
          },
        }),
        {
          contractVersion: "1",
          requestId: "r-job",
          operationId: "op-job",
          executionAssertion: assertion,
          actor: { actorId: "u-3", product: "skillpassport" },
          feature: "analyze",
          input: {
            attemptId: "11111111-1111-4111-8111-111111111111",
            gradeLevel: "middle",
          },
        },
      );
      expect(out).toMatchObject({
        executionId: "exec-job",
        workflowId: "exec-job",
        state: "queued",
        requestId: "r-job",
        traceId: "t-job",
      });
      expect(scheduled).toHaveLength(1);
      const params = scheduled[0]?.params as Record<string, unknown>;
      expect(params).toMatchObject({
        executionId: "exec-job",
        operationId: "op-job",
        attemptId: "11111111-1111-4111-8111-111111111111",
        gradeLevel: "middle",
        userId: "u-3",
        manifestVersion: educatorManifest.version,
      });
      const plan = await readAcceptedPlan(stores.exec, "op-job");
      expect(plan).toMatchObject({ executionId: "exec-job", feature: "analyze" });
      // Ledger stays running: the Workflow settles, not dispatch.
      expect((await stores.exec.getExecution("exec-job"))?.state).toBe("running");
    } finally {
      educatorManifest.features["analyze"].enabled = prev;
    }
  });

  it("returns job identity for grade-submission without model spend", async () => {
    const { educatorManifest } = await import("../src/agents/senior-educator/manifest.js");
    const prev = educatorManifest.features["grade-submission"].enabled;
    educatorManifest.features["grade-submission"].enabled = true;
    try {
      const assertion = await signAssertion(secret, {
        ...analyzeClaims,
        issuer: "lte",
        action: "seniorEducator.grade-submission",
        userId: "u-9",
        product: "lte",
        entitlements: ["artifact_evaluation"],
      });
      const stores = fakeStores();
      let spent = 0;
      const counting = {
        complete: async () => {
          spent += 1;
          return { text: JSON.stringify({
            kind: "delegate",
            tasks: [{ id: "t1", agentId: "senior-educator", feature: "grade-submission", input: {}, dependsOn: [] }],
            synthesis: "single",
          }), usage: null };
        },
        stream: async function* () {},
      } as never;
      const scheduled: string[] = [];
      const out = await dispatchEducator(
        {
          execStore: stores.exec,
          budgetStore: stores.budget,
          rateStore: stores.rate,
          assertSecret: secret,
          newExecutionId: () => "exec-gj",
          nowMs: () => 1_700_000_010_000,
          transport: counting,
          traceId: () => "t-gj",
          artifactWorkflow: {
            create: async (options: { id: string }) => {
              scheduled.push(options.id);
              return { id: options.id };
            },
            get: async () => null,
          },
        },
        {
          contractVersion: "1",
          requestId: "r-gj",
          operationId: "op-gj",
          executionAssertion: assertion,
          actor: { actorId: "u-9", product: "lte" },
          feature: "grade-submission",
          input: {
            artifactId: "art-1",
            artifactType: "final",
            questions: [],
            answers: [],
            attemptNo: 1,
          },
        },
      );
      expect(out).toMatchObject({ executionId: "exec-gj", workflowId: "exec-gj", state: "queued" });
      // Planning call only: the evaluation model never runs in dispatch.
      expect(spent).toBe(1);
      expect(scheduled).toEqual(["exec-gj"]);
      const plan = await readAcceptedPlan(stores.exec, "op-gj");
      expect(plan).toMatchObject({ feature: "grade-submission" });
    } finally {
      educatorManifest.features["grade-submission"].enabled = prev;
    }
  });
});
