import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import type { Meter } from "../../src/integrations/llm/client.js";
import { cloudflareTransport } from "../../src/integrations/llm/cloudflareAdapter.js";
import { POLICY } from "../../src/config/policy.js";
import { runTutorSuggestions } from "../../src/agents/senior-educator/tutor-suggestions.js";
import { runSummarizeVideo } from "../../src/agents/senior-educator/summarize-video.js";

/**
 * Extended live-model goldens against real Workers AI (GLM/Nemotron).
 * Same double gate as the career harness: run ONLY with AI_GOLDEN_LIVE=1
 * in an authorized environment. Small synthetic fixtures, structural
 * assertions only — a successful runner return already proves strict
 * schema validity, so asserts check discriminant fields, never prose.
 */
const LIVE = (() => {
  try {
    if ((env as { AI_GOLDEN_LIVE?: string }).AI_GOLDEN_LIVE === "1") return true;
    return (globalThis as { process?: { env?: Record<string, string> } }).process?.env?.AI_GOLDEN_LIVE === "1";
  } catch {
    return false;
  }
})();

const transport = () =>
  cloudflareTransport({ ai: env.AI, gatewayId: (env as { AI_GATEWAY_ID?: string }).AI_GATEWAY_ID });

const meter = (): Meter => ({ record: () => undefined });

const live = (key: string) => {
  const entry = POLICY[key];
  if (!entry) throw new Error(`Missing policy for ${key}`);
  return { models: entry.models, maxTokens: entry.maxOutputTokens, temperature: entry.temperature, timeoutMs: 60000 };
};

describe.skipIf(!LIVE)("extended slice goldens (live model)", () => {
  it("tutor-suggest returns 3-5 questions", async () => {
    const out = await runTutorSuggestions(transport(), live("seniorEducator.suggest"), meter(), {
      lessonTitle: "Fractions",
      moduleTitle: "Arithmetic",
      lessonContent: "A fraction is a part of a whole.",
    });
    expect(out.questions.length).toBeGreaterThanOrEqual(3);
    expect(out.questions.length).toBeLessThanOrEqual(5);
  }, 120000);

  it("summarize-video returns summary, chapters and flagged outputs", async () => {
    const out = await runSummarizeVideo(transport(), live("seniorEducator.summarize-video"), meter(), {
      transcript: "Photosynthesis converts light to energy. ".repeat(20),
      segments: [
        { start: 0, text: "Welcome to photosynthesis." },
        { start: 125.5, text: "Chlorophyll captures light." },
        { start: 300, text: "Glucose is produced." },
      ],
      enableQuiz: true,
      enableFlashcards: true,
    });
    expect(out.summary.trim().length).toBeGreaterThan(0);
    expect(Array.isArray(out.chapters)).toBe(true);
    expect(Array.isArray(out.quotes)).toBe(true);
  }, 180000);
});
