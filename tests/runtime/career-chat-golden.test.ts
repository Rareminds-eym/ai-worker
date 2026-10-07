import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { ChatEventSchema } from "@rareminds-eym/ai-protocol";
import { runChatTurn } from "../../src/agents/career-talent-strategist/index.js";
import { planTurn } from "../../src/orchestrator/index.js";
import { cloudflareTransport } from "../../src/integrations/llm/cloudflareAdapter.js";
import type { Meter } from "../../src/integrations/llm/client.js";
import { POLICY } from "../../src/config/policy.js";

/**
 * Live-model goldens against real Workers AI (GLM/Nemotron) + Gateway.
 * Double-gated: they run ONLY with explicit opt-in, so routine runs
 * (node AND workers) spend nothing and touch no provider.
 * Set AI_GOLDEN_LIVE=1 in an authorized environment to enable.
 *
 * Assertions are structural (valid events, non-empty deltas, terminal
 * outcome, usage object presence) — never model prose.
 *
 * Run golden files ONE AT A TIME (per-file invocation). Parallel files
 * exceed free-tier concurrency and produce false-red rate-limit failures.
 */
const LIVE = (() => {
  try {
    if ((env as { AI_GOLDEN_LIVE?: string }).AI_GOLDEN_LIVE === "1") return true;
    return (globalThis as { process?: { env?: Record<string, string> } }).process?.env?.AI_GOLDEN_LIVE === "1";
  } catch {
    return false;
  }
})();

const policy = {
  models: POLICY["careerTalentStrategist.chat"]?.models ?? [],
  maxTokens: 256,
  temperature: 0,
  timeoutMs: 45000,
};

const transport = () =>
  cloudflareTransport({ ai: env.AI, gatewayId: (env as { AI_GATEWAY_ID?: string }).AI_GATEWAY_ID });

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
  // The provider occasionally stalls mid-stream (PARTIAL → failed/retryable).
  // Callers (Pages/UI) retry once on retryable failures, so goldens mirror
  // that: one retry on non-completion, then the assertions must hold. Two
  // consecutive stalls fail the test as a real regression.
  async function runTurnWithOneRetry(turn: (typeof TURNS)[number], i: number) {
    let events: unknown[] = [];
    for (let attempt = 1; attempt <= 2; attempt++) {
      const m = meter();
      events = [];
      for await (const e of runChatTurn(transport(), policy, m, {
        ...turn,
        requestId: `golden-${i}-a${attempt}`,
        executionId: `golden-exec-${i}-a${attempt}`,
      })) {
        events.push(e);
      }
      const kinds = events.map((e) => (e as { type: string }).type);
      if (kinds[kinds.length - 1] === "completed") return events;
    }
    return events;
  }

  for (const [i, turn] of TURNS.entries()) {
    it(`turn ${i + 1} streams valid events to a terminal outcome`, async () => {
      const events = await runTurnWithOneRetry(turn, i);
      for (const e of events) {
        expect(ChatEventSchema.safeParse(e).success).toBe(true);
      }
      const kinds = events.map((e) => (e as { type: string }).type);
      expect(kinds[0]).toBe("started");
      expect(kinds[kinds.length - 1]).toBe("completed");
      const text = events
        .filter((e) => (e as { type: string }).type === "delta")
        .map((e) => (e as { text?: string }).text ?? "")
        .join("");
      expect(text.trim().length).toBeGreaterThan(0);
    }, 180000);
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
});
