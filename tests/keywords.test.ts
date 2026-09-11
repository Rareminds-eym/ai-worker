import { describe, expect, it } from "vitest";
import { runKeywords } from "../src/agents/career-talent-strategist/keywords.js";
import {
  KEYWORDS_SYSTEM,
  buildKeywordsMessages,
} from "../src/agents/career-talent-strategist/prompts/skillpassport/keywords-v1.js";
import { POLICY } from "../src/config/policy.js";
import { fakeTransport } from "./fakes.js";
import type { Meter } from "../src/integrations/llm/client.js";

const policy = {
  models: ["m1"],
  maxTokens: 500,
  temperature: 0.3,
  timeoutMs: 5000,
};

const meter = (): Meter => ({
  record: () => undefined,
});

describe("keywords prompt pack", () => {
  it("mirrors the source handler contract", () => {
    expect(KEYWORDS_SYSTEM).toContain("comma-separated");
    expect(KEYWORDS_SYSTEM).toContain("no explanations");
    const messages = buildKeywordsMessages("  Nursing  ");
    expect(messages[1]?.content).toContain('Field of Study: "Nursing"');
    expect(messages[1]?.content).toContain("Certifications and qualifications");
  });

  it("pins the source policy (single primary model, 500 tokens, 0.3)", () => {
    const entry = POLICY["careerTalentStrategist.keywords"];
    expect(entry?.models).toEqual(["openai/gpt-3.5-turbo"]);
    expect(entry?.maxOutputTokens).toBe(500);
    expect(entry?.temperature).toBe(0.3);
  });
});

describe("keywords runner", () => {
  it("parses comma text into a typed list and preserves digit-led terms", async () => {
    const transport = fakeTransport([{ text: "Anatomy, 3D printing\nPharmacology" }, { done: true }]);
    const out = await runKeywords(transport, policy, meter(), { field: "Nursing" });
    expect(out.keywords).toEqual(["Anatomy", "3D printing", "Pharmacology"]);
  });

  it("strips list markers and fails typed on empty output", async () => {
    const transport = fakeTransport([{ text: "- Anatomy\n1. Pharmacology" }, { done: true }]);
    const out = await runKeywords(transport, policy, meter(), { field: "Nursing" });
    expect(out.keywords).toEqual(["Anatomy", "Pharmacology"]);
    const empty = fakeTransport([{ text: "   \n  " }, { done: true }]);
    await expect(runKeywords(empty, policy, meter(), { field: "Nursing" })).rejects.toMatchObject({
      code: "INVALID_MODEL_OUTPUT",
    });
  });
});
