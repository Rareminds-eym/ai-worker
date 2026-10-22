import { describe, expect, it } from "vitest";
import { ChatEventSchema } from "@rareminds-eym/ai-protocol";
import { runChatTurn } from "../src/agents/career-talent-strategist/index.js";
import { toSseResponse } from "../src/gateway/streamSession.js";
import { POLICY } from "../src/config/policy.js";
import { fakeTransport, sseTextToEvents } from "./fakes.js";

describe('terminal stream accounting', () => {
  it('settles an unexpected iterator EOF as failure', async () => {
    const settled: string[] = [];
    const response = toSseResponse((async function* () { yield { type: 'delta' as const, sequence: 0, text: 'partial' }; })(), terminal => { settled.push(terminal.outcome); });
    expect(await response.text()).toContain('Stream ended without a terminal event');
    expect(settled).toEqual(['failed']);
  });
  it('settles an explicit partial event once as failure', async () => {
    const settled: string[] = [];
    const response = toSseResponse((async function* () {
      yield { type: 'partial' as const, executionId: 'exec', text: 'partial', error: { code: 'PARTIAL_MODEL_OUTPUT', message: 'interrupted', requestId: 'r', retryable: false } };
    })(), terminal => { settled.push(terminal.outcome); });
    expect(await response.text()).toContain('"type":"partial"');
    expect(settled).toEqual(['failed']);
  });
});

const policy = {
  models: ["test-model"],
  maxTokens: 100,
  temperature: 0,
  timeoutMs: 5000,
};

const input = {
  conversationId: "123e4567-e89b-12d3-a456-426614174000",
  message: "hi",
  requestId: "r-stream",
  executionId: "e-stream",
};

describe("career chat streaming", () => {
  it("emits started, ordered deltas and one completed event", async () => {
    const transport = fakeTransport([{ text: "Hel" }, { text: "lo" }, { done: true }]);
    const terminals: string[] = [];
    const res = toSseResponse(runChatTurn(transport, policy, { record: () => undefined }, input), async (t) => {
      terminals.push(t.outcome);
    });
    expect(res.headers.get("Content-Type")).toContain("text/event-stream");
    const text = await res.text();
    const events = sseTextToEvents(text);
    expect(events.length).toBe(4);
    for (const e of events) {
      expect(ChatEventSchema.safeParse(e).success).toBe(true);
    }
    const deltas = events.filter((e) => (e as { type: string }).type === "delta") as Array<{ sequence: number; text: string }>;
    expect(deltas.map((d) => d.sequence)).toEqual([0, 1]);
    expect(deltas.map((d) => d.text).join("")).toBe("Hello");
    expect(terminals).toEqual(["completed"]);
  });

  it("emits a single failed event when the provider fails", async () => {
    const transport = fakeTransport(new Error("boom"));
    const terminals: string[] = [];
    const res = toSseResponse(runChatTurn(transport, policy, { record: () => undefined }, input), async (t) => {
      terminals.push(t.outcome);
    });
    const events = sseTextToEvents(await res.text());
    const failed = events.filter((e) => (e as { type: string }).type === "failed");
    expect(failed).toHaveLength(1);
    expect(terminals).toEqual(["failed"]);
  });

  it("pins the chat budget in policy", () => {
    expect(POLICY["careerTalentStrategist.chat"]?.budgetCapTokens).toBe(4000);
    expect(POLICY["careerTalentStrategist.chat"]?.featureKey).toBe("career_ai");
  });

  it("sends Pages-assembled context to the model when provided", async () => {
    let seen: unknown;
    const transport = {
      complete: async () => ({ text: "", usage: null }),
      stream: async function* (_model: string, messages: unknown) {
        seen = messages;
        yield { text: "ok", usage: null };
        yield { done: true };
      },
    };
    const events = [];
    for await (const e of runChatTurn(transport, policy, { record: () => undefined }, {
      ...input,
      system: "Pages system",
      history: [{ role: "assistant", content: "prior" }],
      message: "hi",
    })) {
      events.push(e);
    }
    expect(seen).toEqual([
      { role: "system", content: expect.stringContaining("Pages system") },
      { role: "assistant", content: "prior" },
      { role: "user", content: "hi" },
    ]);
    expect(events[events.length - 1]).toMatchObject({ type: "completed" });
  });
});
