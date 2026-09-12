import { describe, expect, it } from "vitest";
import { openRouterTransport } from "../../src/integrations/llm/openRouterAdapter.js";
import type { Meter } from "../../src/integrations/llm/client.js";
import { OPENROUTER_API_URL, OPENROUTER_SITE_NAME, OPENROUTER_SITE_URL, POLICY } from "../../src/config/policy.js";
import { runMiddleSchoolNarrative } from "../../src/agents/senior-educator/analyze.js";
import { COLLEGE_SYNTHESIS_POLICY, runCollegeSynthesis } from "../../src/agents/senior-educator/collegeSynthesis.js";
import { CLUSTER_NARRATIVE_POLICY, runClusterNarrative } from "../../src/agents/senior-educator/clusterNarrative.js";

/**
 * Analyze live-model goldens (Step-1 campaign extension). Double-gated,
 * synthetic fixtures only (never learner records), structural asserts —
 * runner returns already prove strict schema validity.
 */
const LIVE =
  process.env.AI_GOLDEN_LIVE === "1" && typeof process.env.OPENROUTER_API_KEY === "string";

const transport = () =>
  openRouterTransport(
    {
      apiKey: process.env.OPENROUTER_API_KEY ?? "",
      siteUrl: OPENROUTER_SITE_URL,
      siteName: OPENROUTER_SITE_NAME,
    },
    OPENROUTER_API_URL,
  );

const meter = (): Meter => ({ record: () => undefined });

const analyzePolicy = () => {
  const entry = POLICY["seniorEducator.analyze"];
  if (!entry) throw new Error("Missing analyze policy");
  return { models: entry.models, maxTokens: 8000, temperature: 0.1, timeoutMs: 120000 };
};

describe.skipIf(!LIVE)("analyze slice goldens (live model)", () => {
  it("middle narrator produces a validated report", async () => {
    const out = await runMiddleSchoolNarrative(transport(), analyzePolicy(), meter(), {
      growthMap: {
        interest_worlds: [{ label: "Robots", score: 5 }],
        character_strengths: ["Curiosity"],
        self_social: { self_eq: [], social_sq: [] },
        explorer_map: { explored: [], to_explore: [] },
        capability_wheel: [],
        what_i_have: [],
        what_i_need_next: [],
        recommended_missions: [],
      },
    });
    expect(out.assessmentReport.trim().length).toBeGreaterThan(0);
  }, 180000);

  it("college synthesis produces narrative + employability", async () => {
    const out = await runCollegeSynthesis(transport(), COLLEGE_SYNTHESIS_POLICY, meter(), {
      student: { riasec_scores: { realistic: 90 }, riasec_code: "RIE" },
      context: { adaptive: undefined, aptitudeInsights: null },
    });
    expect(out.profileNarrative.trim().length).toBeGreaterThan(0);
    expect(out.employability).toBeDefined();
  }, 180000);

  it("cluster narrator selects validated clusters", async () => {
    const occupations = [
      "ML Developer",
      "Data Analyst",
      "Cloud Engineer",
      "QA Engineer",
      "Nurse",
      "Teacher",
      "Designer",
      "Accountant",
    ].map((name, i) => ({ occupation_id: `o-${i}`, name, riasecCodes: ["I", "R", "C"].slice(0, (i % 3) + 1) }));
    const out = await runClusterNarrative(transport(), CLUSTER_NARRATIVE_POLICY, meter(), {
      student: { riasec_code: "RIE" },
      occupations,
      context: {},
    });
    expect(out.clusters.length).toBeGreaterThanOrEqual(3);
  }, 180000);
});
