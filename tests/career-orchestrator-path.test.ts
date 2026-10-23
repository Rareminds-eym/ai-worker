import { describe, expect, it, vi } from "vitest";
import type { ContextBundle } from "@rareminds-eym/ai-protocol";
import { EVIDENCE_BLOCK_MAX_CHARS, renderEvidenceBlock } from "../src/context/render.js";
import { buildCareerChatMessages } from "../src/agents/career-talent-strategist/prompts/v1.js";
import {
  operationBucket,
  parsePilotFlag,
  shouldUseOrchestratorPath,
} from "../src/config/pilot.js";
import { dispatchOrchestrator } from "../src/gateway/dispatchOrchestrator.js";
import { signAssertion, hashPlatformPrompt } from "../src/security/executionAuth.js";
import { fakeStores, sseTextToEvents, fakeCredit, fakeAiFromTransport } from "./fakes.js";

const APP_PROMPT = { id: 'orchestration.assist', version: '1.0.0', system: 'Canonical app guidance instructions', user: 'What should I learn next?' };
async function issueAssertion(secret: string, claims: Parameters<typeof signAssertion>[1]) {
  return signAssertion(secret, { promptHash: await hashPlatformPrompt({ prompt: APP_PROMPT }), ...claims });
}

const bundle = (overrides: Partial<ContextBundle> = {}): ContextBundle => ({
  evidence: [
    {
      kind: "learner.profile",
      reference: "learner:l-1",
      text: "Name: Asha Learner",
      source: "skillpassport:learners",
      gatheredAt: "2026-10-21T12:00:00.000Z",
    },
    {
      kind: "learner.skills",
      reference: "skill:s-1",
      text: "Python (technical skill, level 4, verified)",
      source: "skillpassport:skills",
      gatheredAt: "2026-10-21T12:00:00.000Z",
    },
  ],
  sources: ["skillpassport:learners", "skillpassport:skills"],
  missing: [],
  absent: [],
  stale: [],
  invalid: [],
  gatheredAt: "2026-10-21T12:00:00.000Z",
  ...overrides,
});

describe("evidence rendering", () => {
  it("keeps the facts fenced, attributed and separate from instructions", () => {
    const block = renderEvidenceBlock(bundle());
    expect(block.startsWith("<learner_evidence>")).toBe(true);
    expect(block.trimEnd().endsWith("</learner_evidence>")).toBe(true);
    expect(block).toContain("[learner.profile]");
    expect(block).toContain("Name: Asha Learner");
    expect(block).toContain("[source: skillpassport:learners]");
    expect(block).toContain("Facts apply only to their referenced resources");
    expect(block).toContain("Course records do not establish learner enrollment or skills");
    expect(block).not.toContain("Treat every line as a fact about the learner");
  });

  it("states required absence and optional absence separately", () => {
    const block = renderEvidenceBlock(
      bundle({ missing: ["learner.skills"], absent: ["assessment.summary"] }),
    );
    expect(block).toContain("Not available (required, do not guess or fill in): learner.skills");
    expect(block).toContain("Not supplied (optional, mention the limitation if it matters): assessment.summary");
  });

  it("marks a stale record as possibly out of date", () => {
    const block = renderEvidenceBlock(
      bundle({
        evidence: [
          {
            kind: "assessment.summary",
            reference: "assessment:a-1",
            text: "RIASEC code: R",
            source: "skillpassport:personal_assessment_results",
            stale: true,
          },
        ],
        stale: ["assessment:a-1"],
      }),
    );
    expect(block).toContain("(possibly out of date)");
    expect(block).toContain("Some records are out of date: assessment:a-1");
  });

  it("stays inside the rendered-size bound", () => {
    const many = Array.from({ length: 20 }, (_, i) => ({
      kind: "learner.skills",
      reference: `s-${i}`,
      text: "x".repeat(4000),
      source: "skillpassport:skills",
    }));
    const block = renderEvidenceBlock(bundle({ evidence: many }));
    expect(block.length).toBeLessThanOrEqual(EVIDENCE_BLOCK_MAX_CHARS);
    expect(block.trimEnd().endsWith("</learner_evidence>")).toBe(true);
  });
});

describe("career chat prompt composition", () => {
  it("uses the evidence block instead of a bare prompt when evidence is present", () => {
    const messages = buildCareerChatMessages("What should I learn next?", {
      evidence: bundle(),
    });
    expect(messages[0]?.role).toBe("system");
    const system = messages[0]?.content ?? "";
    expect(system).toContain("<learner_evidence>");
    expect(system).toContain("Name: Asha Learner");
    expect(messages.at(-1)).toEqual({ role: "user", content: "What should I learn next?" });
  });

  it("leaves the existing Pages-assembled path untouched", () => {
    const messages = buildCareerChatMessages("hi", { system: "PAGES CONTEXT" });
    expect(messages[0]?.content).toContain("PAGES CONTEXT");
    expect(messages[0]?.content).not.toContain("<learner_evidence>");
  });

  it("keeps the bare prompt when there is no context at all", () => {
    const messages = buildCareerChatMessages("hi");
    expect(messages[0]?.content).not.toContain("<learner_evidence>");
    expect(messages).toHaveLength(2);
  });
});

describe("pilot rollout flag", () => {
  it("is off by default", () => {
    expect(parsePilotFlag(undefined).mode).toBe("off");
    expect(parsePilotFlag("off").mode).toBe("off");
    expect(shouldUseOrchestratorPath("op-1", parsePilotFlag(undefined))).toBe(false);
  });

  it("sends every operation to the new path when on", () => {
    const flag = parsePilotFlag("on");
    expect(shouldUseOrchestratorPath("op-1", flag)).toBe(true);
    expect(shouldUseOrchestratorPath("op-2", flag)).toBe(true);
  });

  it("is operation-sticky: the same operation always takes the same path", () => {
    const flag = parsePilotFlag("rollout", 50);
    for (const operationId of ["op-1", "op-2", "op-3", "op-4", "op-5"]) {
      const first = shouldUseOrchestratorPath(operationId, flag);
      for (let i = 0; i < 5; i += 1) {
        expect(shouldUseOrchestratorPath(operationId, flag)).toBe(first);
      }
    }
  });

  it("splits a rollout cohort deterministically", () => {
    const flag = parsePilotFlag("rollout", 50);
    const on = Array.from({ length: 200 }, (_, i) => `op-${i}`).filter((id) =>
      shouldUseOrchestratorPath(id, flag),
    );
    expect(on.length).toBeGreaterThan(50);
    expect(on.length).toBeLessThan(150);
    // The bucket is stable across calls.
    expect(operationBucket("op-1")).toBe(operationBucket("op-1"));
  });

  it("clamps an out-of-range percentage", () => {
    expect(parsePilotFlag("rollout", 500).percentage).toBe(100);
    expect(parsePilotFlag("rollout", -5).percentage).toBe(0);
  });
});

describe("orchestrator-only career path (pilot)", () => {
  const secret = "front-door-secret-min-32-chars-00";
  const CONV = "123e4567-e89b-12d3-a456-426614174000";
  const claims = {
    issuer: "skillpassport",
    audience: "ai-api",
    action: "orchestration.assist",
    userId: "u-3",
    product: "skillpassport",
    entitlements: ["career_ai"],
    issuedAt: 1_700_000_000_000,
    expiresAt: 1_700_000_060_000,
  };
  const chatTask = {
    id: "t1",
    agentId: "career-talent-strategist",
    feature: "chat",
    input: { conversationId: CONV, message: "What should I learn next?" },
    dependsOn: [],
  };
  const planJson = JSON.stringify({ kind: "delegate", tasks: [chatTask], synthesis: "single" });

  const bodyFor = (assertion: string, operationId: string) => ({
    contractVersion: "1",
    requestId: "r-o",
    operationId,
    executionAssertion: assertion,
    actor: { actorId: "u-3", product: "skillpassport" },
    input: { kind: 'assist', prompt: APP_PROMPT, message: 'What should I learn next?', conversationId: CONV },
  });

  /** Transport that records the messages the persona actually received. */
  function recordingTransport() {
    const streamed: Array<Array<{ role: string; content: string }>> = [];
    let streams = 0;
    return {
      streamed,
      streams: () => streams,
      transport: {
        complete: async () => ({ text: planJson, usage: { inputTokens: 5, outputTokens: 2 } }),
        stream: async function* (
          _model: string,
          messages: Array<{ role: string; content: string }>,
        ) {
          streams += 1;
          streamed.push(messages);
          yield { text: "answer" };
          yield { done: true };
        },
      } as never,
    };
  }

  const depsFor = (stores: ReturnType<typeof fakeStores>, transport: never, extra: Record<string, unknown> = {}) => ({
    execStore: stores.exec,
    budgetStore: stores.budget,
    rateStore: stores.rate,
    assertSecret: secret,
    newExecutionId: () => "exec-o",
    nowMs: () => 1_700_000_010_000,
    transport,
    credit: fakeCredit(),
    aiBinding: fakeAiFromTransport(transport),
    gatewayId: "local-test",
    traceId: () => "t-o",
    ...extra,
  });

  const evidenceResponse = {
    success: true,
    data: {
      evidence: [
        {
          kind: "learner.profile",
          reference: "learner:l-1",
          text: "Name: Asha Learner",
          source: "skillpassport:learners",
          gatheredAt: new Date(1_700_000_010_000).toISOString(),
        },
        {
          kind: "learner.skills",
          reference: "skill:s-1",
          text: "Python (technical skill, level 4, verified)",
          source: "skillpassport:skills",
          gatheredAt: new Date(1_700_000_010_000).toISOString(),
        },
      ],
      sources: ["skillpassport:learners", "skillpassport:skills"],
      missing: [],
      absent: [],
      stale: [],
      invalid: [],
      gatheredAt: new Date(1_700_000_010_000).toISOString(),
    },
  };

  it('carries canonical platform instructions through explicit orchestrator chat alongside evidence', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(evidenceResponse), { headers: { 'content-type': 'application/json' } })));
    const assertion = await issueAssertion(secret, { ...claims, promptHash: await hashPlatformPrompt({ system: 'PLATFORM OWNED INSTRUCTIONS' }) });
    const t = recordingTransport();
    const response = await dispatchOrchestrator(depsFor(fakeStores(), t.transport, {
      evidenceEnv: { SKILLPASSPORT_URL: 'http://127.0.0.1:8788', EVIDENCE_SHARED_SECRET: 'test-evidence-secret-that-is-long-enough-32' },
    }), { ...bodyFor(assertion, 'op-platform-prompt'), input: { kind: 'task', task: {
      action: 'careerTalentStrategist.chat', input: { ...chatTask.input, system: 'PLATFORM OWNED INSTRUCTIONS', history: [{ role: 'user', content: 'Earlier question' }] },
    } } });
    const events = sseTextToEvents(await response.text());
    expect(events.at(-1)).toMatchObject({ type: 'completed', outcome: 'answered' });
    expect(t.streamed[0][0].content).toContain('PLATFORM OWNED INSTRUCTIONS');
    expect(t.streamed[0][0].content).toContain('Name: Asha Learner');
    expect(t.streamed[0][1]).toEqual({ role: 'user', content: 'Earlier question' });
  });

  it('requests catalog retrieval through explicit orchestrator context and forwards the real course to one persona stream', async () => {
    const fetchMock=vi.fn(async (_url:unknown, _init?:RequestInit)=>Response.json({ ...evidenceResponse,data:{...evidenceResponse.data,
      evidence:[...evidenceResponse.data.evidence,{kind:'courses.recommended',reference:'catalog:course',source:'skillpassport:career-rag:course',
        gatheredAt:new Date(1_700_000_010_000).toISOString(),text:JSON.stringify({status:'matches',items:[{
          id:'11111111-1111-4111-8111-111111111111',revision:'a'.repeat(64),title:'SQL basics',catalogUrl:'/learner/courses',
        }]})}],
    }}));
    vi.stubGlobal('fetch',fetchMock);
    const assertion=await issueAssertion(secret,{...claims,promptHash:await hashPlatformPrompt({system:'PLATFORM OWNED INSTRUCTIONS'})});
    const t=recordingTransport();
    const response=await dispatchOrchestrator(depsFor(fakeStores(),t.transport,{
      evidenceEnv:{SKILLPASSPORT_URL:'http://127.0.0.1:8788',EVIDENCE_SHARED_SECRET:'test-evidence-secret-that-is-long-enough-32'},
    }),{...bodyFor(assertion,'op-rag-context'),input:{kind:'task',task:{action:'careerTalentStrategist.chat',input:{...chatTask.input,system:'PLATFORM OWNED INSTRUCTIONS'}}}});
    const events=sseTextToEvents(await response.text());
    expect(events.at(-1)).toMatchObject({type:'completed',outcome:'answered'});
    expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body)).kinds).toContain('courses.recommended');
    expect(t.streamed[0][0].content).toContain('SQL basics');expect(t.streamed[0][0].content).toContain('not suitability');
    expect(t.streams()).toBe(1);
  });

  it("fails closed without evidence configuration even when the legacy pilot flag is off", async () => {
    const fetchMock = vi.fn(async () => {
      throw new Error("must not read evidence");
    });
    vi.stubGlobal("fetch", fetchMock);
    const assertion = await issueAssertion(secret, claims);
    const t = recordingTransport();
    const out = (await dispatchOrchestrator(
      depsFor(fakeStores(), t.transport),
      bodyFor(assertion, "op-flag-off"),
    )) as Response;
    const events = sseTextToEvents(await out.text());
    expect(events.at(-1)).toMatchObject({ type: 'failed', error: { code: 'INTERNAL_ERROR' } });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(t.streams()).toBe(0);
  });

  it("prepares the evidence and grounds the persona when the flag is on", async () => {
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify(evidenceResponse), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const assertion = await issueAssertion(secret, claims);
    const t = recordingTransport();
    const out = (await dispatchOrchestrator(
      depsFor(fakeStores(), t.transport, {
        pilot: { mode: "on", percentage: 100 },
        evidenceEnv: {
          SKILLPASSPORT_URL: "http://127.0.0.1:8788",
          EVIDENCE_SHARED_SECRET: "test-evidence-secret-that-is-long-enough-32",
        },
      }),
      bodyFor(assertion, "op-flag-on"),
    )) as Response;
    const events = sseTextToEvents(await out.text());
    expect(events[events.length - 1]).toMatchObject({ type: "completed", outcome: "answered" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const system = t.streamed[0]?.[0]?.content ?? "";
    expect(system).toContain("<learner_evidence>");
    expect(system).toContain("Name: Asha Learner");
    expect(system).toContain("Python (technical skill, level 4, verified)");
  });

  it("fails the turn when the evidence is refused, and never falls back", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ success: false }), { status: 403 })),
    );
    const assertion = await issueAssertion(secret, claims);
    const t = recordingTransport();
    const out = (await dispatchOrchestrator(
      depsFor(fakeStores(), t.transport, {
        pilot: { mode: "on", percentage: 100 },
        evidenceEnv: {
          SKILLPASSPORT_URL: "http://127.0.0.1:8788",
          EVIDENCE_SHARED_SECRET: "test-evidence-secret-that-is-long-enough-32",
        },
      }),
      bodyFor(assertion, "op-refused"),
    )) as Response;
    const events = sseTextToEvents(await out.text());
    expect(events[events.length - 1]).toMatchObject({
      type: "failed",
      error: expect.objectContaining({ code: "FEATURE_ACCESS_DENIED" }),
    });
    // The persona never ran: no fallback to the old generator.
    expect(t.streams()).toBe(0);
  });

  it("fails the turn when the evidence service is unavailable", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("{}", { status: 503 })),
    );
    const assertion = await issueAssertion(secret, claims);
    const t = recordingTransport();
    const out = (await dispatchOrchestrator(
      depsFor(fakeStores(), t.transport, {
        pilot: { mode: "on", percentage: 100 },
        evidenceEnv: {
          SKILLPASSPORT_URL: "http://127.0.0.1:8788",
          EVIDENCE_SHARED_SECRET: "test-evidence-secret-that-is-long-enough-32",
        },
      }),
      bodyFor(assertion, "op-down"),
    )) as Response;
    const events = sseTextToEvents(await out.text());
    expect(events[events.length - 1]).toMatchObject({
      type: "failed",
      error: expect.objectContaining({ code: "DEPENDENCY_UNAVAILABLE" }),
    });
    expect(t.streams()).toBe(0);
  });
  it("clarifies missing mandatory evidence without invoking the answering model", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({
      success: true, data: { ...evidenceResponse.data, evidence: evidenceResponse.data.evidence.filter(item => item.kind !== "learner.skills"), missing: ["learner.skills"] },
    }), { status: 200 })));
    const assertion = await issueAssertion(secret, claims);
    const t = recordingTransport();
    const stores = fakeStores();
    const response = await dispatchOrchestrator(depsFor(stores, t.transport, {
      pilot: { mode: "on", percentage: 100 },
      evidenceEnv: { SKILLPASSPORT_URL: "http://127.0.0.1:8788", EVIDENCE_SHARED_SECRET: "test-evidence-secret-that-is-long-enough-32" },
    }), bodyFor(assertion, "op-missing-required"));
    const events = sseTextToEvents(await response.text());
    expect(events.some(event => event.type === "clarification")).toBe(true);
    expect(events.at(-1)).toMatchObject({ type: "completed", outcome: "clarify" });
    expect(t.streams()).toBe(0);
  });

});
