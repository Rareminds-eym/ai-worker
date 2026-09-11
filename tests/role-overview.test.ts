import { describe, expect, it } from "vitest";
import {
  ACTION_VERBS,
  ensureActionVerb,
  runRoleOverview,
} from "../src/agents/career-talent-strategist/role-overview.js";
import {
  ROLE_OVERVIEW_SYSTEM,
  buildRoleOverviewPrompt,
} from "../src/agents/career-talent-strategist/prompts/skillpassport/role-overview-v1.js";
import { POLICY } from "../src/config/policy.js";
import { fakeTransport } from "./fakes.js";
import type { Meter } from "../src/integrations/llm/client.js";
import type { RoleOverviewOutput } from "@rareminds-eym/ai-protocol";

const policy = {
  models: ["m1"],
  maxTokens: 4000,
  temperature: 0.7,
  timeoutMs: 5000,
};

const meter = (): Meter => ({
  record: () => undefined,
});

const fallback: RoleOverviewOutput = {
  responsibilities: ["Manage patient care", "Manage records", "Manage teams"],
  demandDescription: "Steady demand for nurses.",
  demandLevel: "High",
  demandPercentage: 75,
  careerProgression: [{ title: "Nurse", yearsExperience: "0-2 yrs" }],
  learningRoadmap: [{ month: "Month 1-2", title: "Basics", description: "Learn", tasks: ["Study"] }],
  recommendedCourses: [
    { title: "C1", description: "d", duration: "4 weeks", level: "Beginner", skills: ["s"] },
  ],
  freeResources: [{ title: "R1", description: "d", type: "Documentation", url: "https://x" }],
  actionItems: [{ title: "Apply", description: "Send applications" }],
  suggestedProjects: [
    { title: "P1", description: "d", difficulty: "Beginner", skills: ["s"], estimatedTime: "1 week" },
  ],
};

const input = { roleName: "Nurse", clusterTitle: "Healthcare", fallback };

describe("role-overview prompt pack", () => {
  it("mirrors the source system prompt and builder", () => {
    expect(ROLE_OVERVIEW_SYSTEM).toBe(
      "You are a career advisor. Return valid JSON only. Make all recommendations specific to the role.",
    );
    const prompt = buildRoleOverviewPrompt("Nurse", "Healthcare");
    expect(prompt).toContain("For a Nurse role in the Healthcare career cluster");
    expect(prompt).toContain("Exactly 3 key job responsibilities");
    expect(prompt).toContain('"demandPercentage": 78');
  });

  it("pins the source model chain, caps and temperature", () => {
    const entry = POLICY["careerTalentStrategist.role-overview"];
    expect(entry?.models).toEqual([
      "openai/gpt-3.5-turbo",
      "openai/gpt-4o-mini",
      "google/gemini-2.0-flash-001",
      "meta-llama/llama-3.2-3b-instruct:free",
    ]);
    expect(entry?.maxOutputTokens).toBe(4000);
    expect(entry?.temperature).toBe(0.7);
  });
});

describe("verb normalization", () => {
  it("keeps verbed responsibilities and prefixes the rest like the source", () => {
    expect(ensureActionVerb("Analyze patient data daily")).toBe("Analyze patient data daily");
    expect(ensureActionVerb("taking vital signs")).toBe("Manage taking vital signs");
    expect(ACTION_VERBS).toHaveLength(25);
  });
});

describe("role-overview runner", () => {
  const full = {
    responsibilities: ["Analyze patient data daily", "taking vital signs", "Manage ward supplies"],
    demandDescription: "Sentence one. Sentence two. Sentence three.",
    demandLevel: "Extreme",
    demandPercentage: "82",
    careerProgression: [
      { title: "Junior", yearsExperience: "0-2 yrs" },
      { title: "Mid", years: "2-5 yrs" },
      { title: "Senior", yearsExperience: "5-8 yrs" },
      { title: "Lead", yearsExperience: "8+ yrs" },
    ],
    learningRoadmap: [
      { month: "M1", title: "T1", description: "D1", tasks: ["a", "b", "c", "d", "e"] },
      { month: "M2", title: "T2", description: "D2", tasks: ["a"] },
      { month: "M3", title: "T3", description: "D3", tasks: ["a"] },
    ],
    recommendedCourses: [
      { title: "C", description: "d", duration: "4 weeks", level: "Expert", skills: ["s1", "s2", "s3", "s4"] },
      { title: "C", description: "d", duration: "4 weeks", level: "Beginner", skills: ["s"] },
      { title: "C", description: "d", duration: "4 weeks", level: "Beginner", skills: ["s"] },
      { title: "C", description: "d", duration: "4 weeks", level: "Beginner", skills: ["s"] },
    ],
    freeResources: [
      { title: "R", description: "d", type: "Video", url: "" },
      { title: "R", description: "d", type: "Tool", url: "https://t" },
      { title: "R", description: "d", type: "Tool", url: "https://t" },
    ],
    actionItems: [{ title: "A", description: "d" }],
    suggestedProjects: [{ title: "P", description: "d", difficulty: "Hard", skills: ["s", "x", "y", "z", "w"], estimatedTime: "" }],
  };

  it("repairs, normalizes and merges sections exactly like the source parser", async () => {
    const transport = fakeTransport([{ text: "```json\n" + JSON.stringify(full) + "\n```" }, { done: true }]);
    const out = await runRoleOverview(transport, policy, meter(), input);
    expect(out.responsibilities).toEqual([
      "Analyze patient data daily",
      "Manage taking vital signs",
      "Manage ward supplies",
    ]);
    expect(out.demandLevel).toBe("High");
    expect(out.demandPercentage).toBe(82);
    // Source joins matched sentences (which retain trailing space) with ' ':
    // parity keeps the quirk, verified against parser.ts sentence logic.
    expect(out.demandDescription).toBe("Sentence one.  Sentence two.");
    expect(out.careerProgression).toEqual([
      { title: "Junior", yearsExperience: "0-2 yrs" },
      { title: "Mid", yearsExperience: "2-5 yrs" },
      { title: "Senior", yearsExperience: "5-8 yrs" },
      { title: "Lead", yearsExperience: "8+ yrs" },
    ]);
    expect(out.learningRoadmap[0]?.tasks).toEqual(["a", "b", "c", "d"]);
    expect(out.recommendedCourses).toHaveLength(4);
    expect(out.recommendedCourses[0]?.level).toBe("Beginner");
    expect(out.recommendedCourses[0]?.skills).toEqual(["s1", "s2", "s3"]);
    expect(out.freeResources[0]).toMatchObject({ type: "Documentation", url: "#" });
    expect(out.actionItems).toEqual(fallback.actionItems);
    expect(out.suggestedProjects).toEqual(fallback.suggestedProjects);
  });

  it("fails typed when JSON is unrecoverable (Pages applies static fallback)", async () => {
    const transport = fakeTransport([{ text: "not json at all {{{" }, { done: true }]);
    await expect(runRoleOverview(transport, policy, meter(), input)).rejects.toMatchObject({
      code: "INVALID_MODEL_OUTPUT",
    });
  });
});
