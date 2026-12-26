import { expect, it, vi } from "vitest";
import { CoreRequestSchema } from "@rareminds-eym/ai-protocol";
import { callArtifactEvaluationWorker } from "../../lte/functions/lib/ai-engine/worker/client";
import { executeCore } from "@/core/execute.js";
import { corePlatforms } from "@/core/configuration.js";
import { coreBillingRouter } from "@/core/billing-router.js";
import { rpcBoundary } from "@/gateway/rpcBoundary.js";
import { fakeStores, fakeTransport } from "./fakes.js";
import type { WorkersAiBinding } from "@/integrations/llm/cloudflareAdapter.js";

const secret = "test-lte-service-secret-with-at-least-32-characters";
const fixture = {
  overallScore: 100, confidence: 90, decision: "pass",
  stage1SubmissionCheck: { isAssessable: true, notes: "Evidence is readable" },
  stage2CriticalFailures: { hasFailure: false, failuresFound: [] },
  rubricRows: ["Completeness", "Accuracy", "Evidence use", "Judgement", "Next action"].map(label => ({
    label, score: 3, maxScore: 3, level: "Strongly demonstrated", evidence: "Learner evidence", tone: "success",
  })), feedback: "Meets the rubric", singleImprovementPoint: "Continue practicing",
};
const input = { actorId: "learner", submissionId: "11111111-1111-4111-8111-111111111111", attemptNo: 1,
  messages: [{ role: "system" as const, content: "LTE rubric instructions" }, { role: "user" as const, content: "Learner evidence" }] };

function setup() {
  const stores = fakeStores();
  const transport = fakeTransport([{ text: JSON.stringify(fixture) }]);
  const complete = vi.spyOn(transport, "complete");
  const infra = { execStore: stores.exec, budgetStore: stores.budget, rateStore: stores.rate,
    transport, nowMs: () => Date.now(), newExecutionId: () => crypto.randomUUID() };
  const deps = { ...infra, platforms: corePlatforms(secret), billing: coreBillingRouter(infra) };
  const binding = { intelligentCore: async (request: unknown) => {
    const result = await rpcBoundary(() => executeCore(deps, request));
    return result instanceof Response ? result : Response.json({ success: true, data: result });
  } };
  return { deps, complete, binding };
}

it("accepts the real LTE signer, pins Gemini, and replays a completed submission without a second inference", async () => {
  const { complete, binding } = setup();
  const env = { AI_SERVICE_SECRET: secret, AI_SERVICE: binding };
  const first = await callArtifactEvaluationWorker(env, input);
  expect(JSON.parse(first)).toEqual(fixture);
  expect(await callArtifactEvaluationWorker(env, input)).toBe(first);
  expect(complete).toHaveBeenCalledTimes(1);
  expect(complete.mock.calls[0]![0]).toBe("google/gemini-2.5-flash");
  expect(complete.mock.calls[0]![2]).toMatchObject({ maxTokens: 4096, temperature: 0.2, timeoutMs: 30000 });
  await expect(callArtifactEvaluationWorker(env, { ...input, messages: [...input.messages.slice(0, 1), { role: "user", content: "Changed submission" }] })).rejects.toMatchObject({ code: "IDEMPOTENCY_CONFLICT" });
  expect(complete).toHaveBeenCalledTimes(1);
});

it("rejects a tampered input and wrong signing secret before model dispatch", async () => {
  const { complete, deps } = setup();
  const altered = { intelligentCore: async (raw: unknown) => {
    const request = CoreRequestSchema.parse(raw);
    request.input.message = "Tampered";
    const result = await rpcBoundary(() => executeCore(deps, request));
    return result instanceof Response ? result : Response.json({ data: result });
  } };
  await expect(callArtifactEvaluationWorker({ AI_SERVICE_SECRET: secret, AI_SERVICE: altered }, input)).rejects.toMatchObject({ code: "UNAUTHORIZED" });
  const { binding } = setup();
  await expect(callArtifactEvaluationWorker({ AI_SERVICE_SECRET: "incorrect-secret-at-least-32-characters", AI_SERVICE: binding }, input)).rejects.toMatchObject({ code: "UNAUTHORIZED" });
  expect(complete).not.toHaveBeenCalled();
});

it("rejects an older worker action revision before running a different model", async () => {
  const { complete, deps } = setup();
  const older = { ...deps, platforms: deps.platforms.map(platform => ({ ...platform,
    actions: platform.actions.map(action => action.action === "artifact.evaluate" ? { ...action, version: "1" } : action),
  })) };
  const binding = { intelligentCore: async (request: unknown) => {
    const result = await rpcBoundary(() => executeCore(older, request));
    return result instanceof Response ? result : Response.json({ data: result });
  } };
  await expect(callArtifactEvaluationWorker({ AI_SERVICE_SECRET: secret, AI_SERVICE: binding }, input)).rejects.toMatchObject({ code: "FEATURE_ACCESS_DENIED" });
  expect(complete).not.toHaveBeenCalled();
});

it("routes the signed LTE call through OpenRouter and records its generation identity without calling Cloudflare", async () => {
  const stores = fakeStores();
  const outboxAppend = vi.spyOn(stores.exec, "outboxAppend");
  const nativeRun = vi.fn(async () => { throw new Error("Cloudflare must not run for LTE"); });
  const fetcher = vi.fn(async () => Response.json({ id: "gen-lte-fixture",
    choices: [{ message: { content: JSON.stringify(fixture) }, finish_reason: "stop" }],
    usage: { prompt_tokens: 20, completion_tokens: 100 } }));
  const infra = { execStore: stores.exec, budgetStore: stores.budget, rateStore: stores.rate,
    transport: fakeTransport([]), nowMs: () => Date.now(), newExecutionId: () => "lte-execution",
    aiBinding: { run: nativeRun } as unknown as WorkersAiBinding,
    openRouter: { apiKey: "synthetic-openrouter-key", fetcher: fetcher as typeof fetch } };
  const binding = { intelligentCore: async (request: unknown) => {
    const result = await executeCore({ ...infra, platforms: corePlatforms(secret), billing: coreBillingRouter(infra) }, request);
    return Response.json({ success: true, data: result });
  } };
  expect(JSON.parse(await callArtifactEvaluationWorker({ AI_SERVICE_SECRET: secret, AI_SERVICE: binding }, input))).toEqual(fixture);
  expect(fetcher).toHaveBeenCalledTimes(1);
  const [url, options] = fetcher.mock.calls[0] as unknown as [string, RequestInit];
  expect(url).toBe("https://openrouter.ai/api/v1/chat/completions");
  expect(JSON.parse(options.body as string).model).toBe("google/gemini-2.5-flash");
  expect(JSON.parse(options.body as string).response_format).toEqual({ type: "json_object" });
  expect(nativeRun).not.toHaveBeenCalled();
  const outcome = outboxAppend.mock.calls.map(([, event]) => JSON.parse(event)).find(event => event.stage === "outcome");
  expect(outcome).toMatchObject({ platform: "lte", action: "intelligentCore.artifact.evaluate",
    provider: "openrouter", providerRequestId: "gen-lte-fixture", ok: true, funding: "platform" });
});
