import { describe, expect, it } from "vitest";
import { runGrowthPlan } from "../src/agents/senior-educator/growth-plan.js";
import { runProgramPaths } from "../src/agents/senior-educator/program-paths.js";
import { buildGrowthPlanPrompt } from "../src/agents/senior-educator/prompts/skillpassport/growth-plan-v1.js";
import {
  buildProgramPathsMessages,
  buildProgramPathsPrompt,
} from "../src/agents/senior-educator/prompts/skillpassport/program-paths-v1.js";
import { POLICY } from "../src/config/policy.js";
import { getFeaturePolicy } from "../src/agents/senior-educator/manifest.js";
import { admitEducator } from "../src/gateway/admission.js";
import { signAssertion } from "../src/security/executionAuth.js";
import { WorkerError } from "../src/gateway/errors.js";
import { fakeStores, fakeTransport } from "./fakes.js";
import type { Meter } from "../src/integrations/llm/client.js";
import type { ProgramPathsInput } from "@rareminds-eym/ai-protocol";

const SECRET = "educator-secret-min-32-chars-0000";
const meter = (): Meter => ({
  record: () => undefined,
});

const growthPolicy = {
  models: ["m1"],
  maxTokens: 1024,
  temperature: 0.7,
  timeoutMs: 5000,
};

const programPolicy = {
  models: ["m1"],
  maxTokens: 2000,
  temperature: 0.7,
  timeoutMs: 5000,
};

const programInput: ProgramPathsInput = {
  programName: "BSc Nursing",
  programCategory: "Healthcare",
  programStream: "Science",
  learnerProfile: {
    riasecScores: { R: 80, I: 70, A: 60, S: 50, E: 40, C: 30 },
    aptitudeScores: { numerical: 75, verbal: 40 },
    topSkills: ["Care"],
    interests: [],
    projects: [{ title: "Clinic app" }],
    experiences: [],
  },
};

describe("educator manifest", () => {
  it("keeps growth-plan, program-paths, analyze, suggest and tutor-chat dormant", () => {
    for (const f of ["growth-plan", "program-paths", "analyze", "suggest", "tutor-chat"]) {
      try {
        getFeaturePolicy(f);
        expect.unreachable(`feature ${f} should be dormant`);
      } catch (err) {
        expect((err as WorkerError).code).toBe("FEATURE_ACCESS_DENIED");
      }
    }
    expect(() => getFeaturePolicy("nope")).toThrowError(WorkerError);
  });

  it("pins source model policy per feature", () => {
    expect(POLICY["seniorEducator.growth-plan"]).toMatchObject({
      models: ["openai/gpt-4o-mini"],
      maxOutputTokens: 1024,
      temperature: 0.7,
    });
    expect(POLICY["seniorEducator.program-paths"]?.models).toEqual([
      "openai/gpt-3.5-turbo",
      "openai/gpt-4o-mini",
      "google/gemini-2.0-flash-001",
      "meta-llama/llama-3.2-3b-instruct:free",
    ]);
    expect(POLICY["seniorEducator.program-paths"]).toMatchObject({ maxOutputTokens: 2000, temperature: 0.7 });
  });
});

describe("growth-plan prompt pack", () => {
  it("mirrors the source template and interpolates inputs", () => {
    const messages = buildGrowthPlanPrompt({ roleName: "Nurse", capabilities: ["Care", "Records"], learnerRiasec: {} });
    expect(messages).toHaveLength(1);
    expect(messages[0]?.content).toContain('learn for "Nurse"');
    expect(messages[0]?.content).toContain("- Care\n- Records");
    expect(messages[0]?.content).toContain("like explaining to a 12 year old");
    expect(messages[0]?.content).toContain('"timeline"');
  });
});

describe("program-paths prompt pack", () => {
  it("mirrors top-3 RIASEC join and conditional lines", () => {
    const prompt = buildProgramPathsPrompt(programInput);
    expect(prompt).toContain("R: 80, I: 70, A: 60");
    expect(prompt).toContain("numerical: 75%");
    expect(prompt).not.toContain("Not assessed");
    expect(prompt).toContain("Top Skills: Care");
    expect(prompt).toContain("Projects: Clinic app");
    expect(prompt).not.toContain("Interests:");
    expect(prompt).toContain("Return ONLY a valid JSON array");
    const messages = buildProgramPathsMessages(programInput);
    expect(messages[0]?.role).toBe("system");
    expect(messages[0]?.content).toContain("expert career counselor");
  });
});

describe("growth-plan runner", () => {
  it("repairs and validates bounded output", async () => {
    const body = JSON.stringify({
      strengths: [{ title: "Caring", reason: "You help people" }],
      growthAreas: [],
      immediateActions: [{ title: "Read" }],
      timeline: [{ month: "Month 1-2", capability: "Basics" }],
    });
    const out = await runGrowthPlan(fakeTransport([{ text: "```json\n" + body + "\n```" }, { done: true }]), growthPolicy, meter(), {
      roleName: "Nurse",
      capabilities: ["Care"],
      learnerRiasec: {},
    });
    expect(out.strengths).toHaveLength(1);
    expect(out.timeline[0]?.month).toBe("Month 1-2");
  });

  it("fails typed on garbage", async () => {
    await expect(
      runGrowthPlan(fakeTransport([{ text: "nope {{{" }, { done: true }]), growthPolicy, meter(), {
        roleName: "Nurse",
        capabilities: ["Care"],
        learnerRiasec: {},
      }),
    ).rejects.toMatchObject({ code: "INVALID_MODEL_OUTPUT" });
  });
});

describe("program-paths runner", () => {
  it("normalizes entries with source defaults", async () => {
    const body = JSON.stringify([
      { role: "Nurse", salary: { min: 50000, max: 90000 }, matchScore: 88, whyItFits: "Fits.", requiredSkills: ["Care"], growthPotential: "Good." },
      { salary: {} },
    ]);
    const out = await runProgramPaths(fakeTransport([{ text: body }, { done: true }]), programPolicy, meter(), programInput);
    expect(out.careerPaths).toHaveLength(2);
    expect(out.careerPaths[1]).toMatchObject({
      role: "Unknown Role",
      salary: { min: 40000, max: 80000 },
      matchScore: 70,
      growthPotential: "Good growth potential in this field.",
    });
  });

  it("fails typed when no array exists", async () => {
    await expect(
      runProgramPaths(fakeTransport([{ text: '{"a":1}' }, { done: true }]), programPolicy, meter(), programInput),
    ).rejects.toMatchObject({ code: "INVALID_MODEL_OUTPUT" });
  });
});

describe("educator admission", () => {
  const claims = {
    issuer: "skillpassport",
    audience: "ai-api",
    action: "seniorEducator.growth-plan",
    userId: "u-3",
    product: "skillpassport",
    entitlements: ["career_ai"],
    issuedAt: 1_700_000_000_000,
    expiresAt: 1_700_000_060_000,
  };
  const body = (assertion: string, extra: Record<string, unknown> = {}) => ({
    contractVersion: "1",
    requestId: "r-e",
    operationId: "op-e",
    executionAssertion: assertion,
    actor: { actorId: "u-3", product: "skillpassport" },
    feature: "growth-plan",
    input: { roleName: "Nurse", capabilities: ["Care"], learnerRiasec: {} },
    ...extra,
  });
  const deps = (stores: ReturnType<typeof fakeStores>) => ({
    execStore: stores.exec,
    budgetStore: stores.budget,
    rateStore: stores.rate,
    assertSecret: SECRET,
    newExecutionId: () => "exec-e",
    nowMs: () => 1_700_000_010_000,
  });

  it("denies dormant educator features pre-spend", async () => {
    const assertion = await signAssertion(SECRET, claims);
    await expect(admitEducator(deps(fakeStores()), body(assertion))).rejects.toMatchObject({
      code: "FEATURE_ACCESS_DENIED",
    });
  });

  it("denies unknown educator features and wrong assertion actions", async () => {
    const assertion = await signAssertion(SECRET, claims);
    await expect(
      admitEducator(deps(fakeStores()), { ...body(assertion), feature: "free-form", input: {} }),
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });
    const wrong = await signAssertion(SECRET, { ...claims, action: "careerTalentStrategist.chat" });
    await expect(admitEducator(deps(fakeStores()), body(wrong))).rejects.toMatchObject({
      code: "UNAUTHORIZED",
    });
  });
});
