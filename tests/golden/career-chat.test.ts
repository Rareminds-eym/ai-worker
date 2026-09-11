import { describe, expect, it } from "vitest";
import { ChatEventSchema } from "@rareminds-eym/ai-protocol";
import { runChatTurn } from "../../src/agents/career-talent-strategist/index.js";
import { planTurn } from "../../src/orchestrator/index.js";
import { openRouterTransport } from "../../src/integrations/llm/openRouterAdapter.js";
import type { Meter } from "../../src/integrations/llm/client.js";
import { OPENROUTER_API_URL, OPENROUTER_SITE_NAME, OPENROUTER_SITE_URL, POLICY } from "../../src/config/policy.js";

/**
 * Live-model goldens. Double-gated: they run ONLY with an authorized key
 * plus explicit opt-in, so routine CI spends nothing and touches no provider.
 * Set AI_GOLDEN_LIVE=1 with OPENROUTER_API_KEY from an authorized environment.
 *
 * Assertions are structural (valid events, non-empty deltas, terminal
 * outcome, usage object presence) — never model prose.
 */
const LIVE =
  process.env.AI_GOLDEN_LIVE === "1" && typeof process.env.OPENROUTER_API_KEY === "string";

const policy = {
  models: POLICY["careerTalentStrategist.chat"]?.models ?? [],
  maxTokens: 256,
  temperature: 0,
  timeoutMs: 45000,
};

const transport = () =>
  openRouterTransport(
    {
      apiKey: process.env.OPENROUTER_API_KEY ?? "",
      siteUrl: OPENROUTER_SITE_URL,
      siteName: OPENROUTER_SITE_NAME,
    },
    OPENROUTER_API_URL,
  );

const meter = () => {
  const calls: Array<Parameters<Meter["record"]>[0]> = [];
  return {
    calls,
    record: ((a: Parameters<Meter["record"]>[0]) => {
      calls.push(a);
    }) as Meter["record"],
  };
};

const TURNS = [
  { conversationId: "123e4567-e89b-12d3-a456-426614174000", message: "Say hello in five words." },
  {
    conversationId: "123e4567-e89b-12d3-a456-426614174000",
    message: "What is one habit for consistent study?",
  },
];

describe.skipIf(!LIVE)("career chat goldens (live model)", () => {
  for (const [i, turn] of TURNS.entries()) {
    it(`turn ${i + 1} streams valid events to a terminal outcome`, async () => {
      const m = meter();
      const events = [];
      for await (const e of runChatTurn(transport(), policy, m, {
        ...turn,
        requestId: `golden-${i}`,
        executionId: `golden-exec-${i}`,
      })) {
        expect(ChatEventSchema.safeParse(e).success).toBe(true);
        events.push(e);
      }
      const kinds = events.map((e) => (e as { type: string }).type);
      expect(kinds[0]).toBe("started");
      expect(kinds[kinds.length - 1]).toBe("completed");
      const text = events
        .filter((e) => (e as { type: string }).type === "delta")
        .map((e) => (e as { text?: string }).text ?? "")
        .join("");
      expect(text.trim().length).toBeGreaterThan(0);
      expect(m.calls.length).toBeGreaterThan(0);
    }, 90000);
  }

  it("planner returns a parsable single-task plan", async () => {
    const m = meter();
    const plan = await planTurn(transport(), policy, m, {
      message: TURNS[0]?.message ?? "hi",
      conversationId: TURNS[0]?.conversationId ?? "",
      remainingTokens: 4000,
    });
    expect(["delegate", "clarify", "unsupported"]).toContain(plan.kind);
  }, 90000);

  it("keywords returns a non-empty typed list", async () => {
    const { runKeywords } = await import("../../src/agents/career-talent-strategist/keywords.js");
    const m = meter();
    const out = await runKeywords(transport(), { ...policy, maxTokens: 500, temperature: 0.3 }, m, {
      field: "Nursing",
    });
    expect(out.keywords.length).toBeGreaterThan(0);
    expect(m.calls.length).toBeGreaterThan(0);
  }, 90000);

  it("role-overview returns a fully populated report", async () => {
    const { runRoleOverview } = await import("../../src/agents/career-talent-strategist/role-overview.js");
    const m = meter();
    const out = await runRoleOverview(
      transport(),
      { ...policy, maxTokens: 4000, temperature: 0.7 },
      m,
      {
        roleName: "Nurse",
        clusterTitle: "Healthcare",
        fallback: {
          responsibilities: ["Manage care", "Manage records", "Manage teams"],
          demandDescription: "Steady demand.",
          demandLevel: "High",
          demandPercentage: 75,
          careerProgression: [{ title: "Nurse", yearsExperience: "0-2 yrs" }],
          learningRoadmap: [{ month: "Month 1-2", title: "Basics", description: "Learn", tasks: ["Study"] }],
          recommendedCourses: [{ title: "C", description: "d", duration: "4 weeks", level: "Beginner", skills: ["s"] }],
          freeResources: [{ title: "R", description: "d", type: "Documentation", url: "https://x" }],
          actionItems: [{ title: "Apply", description: "Send applications" }],
          suggestedProjects: [{ title: "P", description: "d", difficulty: "Beginner", skills: ["s"], estimatedTime: "1 week" }],
        },
      },
    );
    expect(out.responsibilities.length).toBe(3);
    expect(out.demandPercentage).toBeGreaterThanOrEqual(0);
    expect(m.calls.length).toBeGreaterThan(0);
  }, 120000);
});
