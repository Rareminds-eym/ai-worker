import { describe, expect, it } from "vitest";
import { embedText } from "../src/services/embeddingClient.js";
import { buildMiddleSchoolClusterPrompt } from "../src/agents/senior-educator/prompts/clusters/middle-school.js";
import {
  buildAssessmentRagContext,
  compareAptitudeProfiles,
  compareBigFiveProfiles,
  compareWorkValues,
} from "../src/domain/ragContext.js";

describe("embedding client", () => {
  const good = { embedText: async () => ({ embedding: new Array(1536).fill(0.02) }) };
  it("accepts valid 1536-dim vectors", async () => {
    const vec = await embedText(good, "A sufficiently long piece of learner context text here.", "RETRIEVAL_QUERY");
    expect(vec).toHaveLength(1536);
  });

  it("denies missing bindings, short text and malformed vectors", async () => {
    await expect(embedText(undefined, "long enough text here yes", "RETRIEVAL_QUERY")).rejects.toMatchObject({
      code: "INTERNAL_ERROR",
    });
    await expect(embedText(good, "short", "RETRIEVAL_QUERY")).rejects.toMatchObject({ code: "INVALID_INPUT" });
    const wrong = { embedText: async () => ({ embedding: new Array(768).fill(0.01) }) };
    await expect(embedText(wrong, "long enough text here yes indeed", "RETRIEVAL_QUERY")).rejects.toMatchObject({
      code: "INVALID_MODEL_OUTPUT",
    });
    const nan = {
      embedText: async () => ({ embedding: Array.from({ length: 1536 }, (_, i) => (i === 0 ? NaN : 0.01)) }),
    };
    await expect(embedText(nan, "long enough text here yes indeed", "RETRIEVAL_QUERY")).rejects.toMatchObject({
      code: "INVALID_MODEL_OUTPUT",
    });
  });
});

describe("middle-school cluster prompt (verbatim port)", () => {
  const student = {
    riasec_code: "IEC",
    riasec_scores: { I: 90, E: 70, C: 60 },
    strength_scores: [{ dimension: "Curiosity", average: 4.5 }],
    learning_preferences: { q1: "hands-on projects" },
  };
  const occupations = [{ occupation_id: "occ-1", name: "Engineer", riasecCodes: ["I", "R"] }];
  const context = {
    adaptive: { overallAccuracy: 82, aptitudeLevel: "High", confidenceTag: "Steady", accuracyBySubtag: { logic: 80 } },
    reflections: [{ question: "Why?", answer: "I like building things" }],
  };

  it("builds the constrained narrative prompt with cited evidence", () => {
    const prompt = buildMiddleSchoolClusterPrompt(student, occupations, context);
    expect(prompt.system).toContain("occupations and their ranking are ALREADY");
    expect(prompt.system).toContain("Do NOT output any match scores");
    expect(prompt.user).toContain("RIASEC code: IEC");
    expect(prompt.user).toContain("id=occ-1 | Engineer | RIASEC: I/R");
    expect(prompt.user).toContain("Curiosity (4.5/5)");
    expect(prompt.user).toContain("hands-on projects");
    expect(prompt.user).toContain("overall accuracy 82%");
    expect(prompt.user).toContain("I like building things");
  });

  it("degrades missing context to explicit placeholders, never blanks", () => {
    const prompt = buildMiddleSchoolClusterPrompt({}, [], undefined);
    expect(prompt.user).toContain("Not available");
    expect(prompt.user).toContain("None");
  });
});

describe("RAG context builder (verbatim port)", () => {
  it("leads with RIASEC and filters generic knowledge topics", () => {
    const text = buildAssessmentRagContext(
      {
        stream: "science",
        degreeLevel: "middle",
        riasec_code: "IEC",
        riasec_scores: { I: 90, E: 70, C: 60 },
        knowledge_score: 80,
        knowledge_strengths: ["abbreviation lists", "Robotics"],
        knowledge_weaknesses: [],
      },
      { degreeLevel: "middle" },
    );
    const riasecIdx = text.indexOf("RIASEC");
    expect(riasecIdx).toBeGreaterThanOrEqual(0);
    expect(text.indexOf("DOMAIN EXPERTISE")).toBeGreaterThan(riasecIdx);
    expect(text).toContain("Robotics");
    expect(text).not.toContain("abbreviation lists");
  });

  it("always emits the header and compares profiles deterministically", () => {
    expect(buildAssessmentRagContext({})).toContain("LEARNER CAREER PROFILE");
    expect(compareAptitudeProfiles(undefined, { a: 1 })).toBe("");
    expect(
      compareAptitudeProfiles(
        { accuracyBySubtag: { a: { accuracy: 90 }, b: { accuracy: 90 }, c: { accuracy: 90 } } },
        { a: 50, b: 50, c: 50 },
      ),
    ).toContain("Significant skill gaps");
    expect(
      compareAptitudeProfiles({ accuracyBySubtag: { a: { accuracy: 90 } } }, { a: 85 }),
    ).toContain("align well");
    expect(compareBigFiveProfiles({ O: 4 }, { O: 4 })).toBe(100);
    expect(compareBigFiveProfiles(undefined, { O: 4 })).toBe(0);
    expect(compareWorkValues({ a: 3 }, { a: 3 })).toBe(100);
    expect(compareWorkValues({ a: 1 }, undefined)).toBe(0);
  });
});
