import { describe, expect, it } from "vitest";
import { ChatEventSchema } from "@rareminds-eym/ai-protocol";
import { runChatTurn } from "../src/agents/career-talent-strategist/index.js";
import { toSseResponse } from "../src/gateway/streamSession.js";
import { POLICY } from "../src/config/policy.js";
import { fakeTransport, sseTextToEvents } from "./fakes.js";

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
});
