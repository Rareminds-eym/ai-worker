import { describe, expect, it } from "vitest";
import { CoreRequestSchema, serializeCoreIdentity } from "@rareminds-eym/ai-protocol";
import type { CoreRequest } from "@rareminds-eym/ai-protocol";
import { executeCore } from "@/core/execute.js";
import { signAssertion } from "@/security/executionAuth.js";
import { fakeStores, fakeTransport } from "./fakes.js";
import type { CorePlatform } from "@/core/registry.js";
import { WorkerError } from '@/gateway/errors.js';

const secret = "test-intelligent-core-secret-32-characters";
const now = 1700000000000;
const platform = (id: string): CorePlatform => ({ id, issuer: id, assertionSecret: `${secret}-${id}`, actions: [{
  action: "guidance", version: "1", mode: "response", featureKey: "guidance", promptId: "platform-guidance", promptVersion: "1",
  model: { models: ["model"], maxTokens: 50, temperature: 0.3, timeoutMs: 5000 }, tokenBudget: 1000, rateLimitPerMinute: 20, billingProfile: "test-approved-policy",
}] });
async function signed(id = "platform-a", changes: Partial<CoreRequest> = {}) {
  const request = CoreRequestSchema.parse({ contractVersion: "core/1", requestId: "r", operationId: "op", executionAssertion: "pending",
    actor: { actorId: "user", product: id }, action: "guidance", actionVersion: "1", mode: "response",
    input: { sessionId: "123e4567-e89b-12d3-a456-426614174000", prompt: { id: "platform-guidance", version: "1", system: "Platform business instructions" }, message: "hello" }, ...changes });
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(serializeCoreIdentity(request)));
  request.executionAssertion = await signAssertion(`${secret}-${id}`, { issuer: id, audience: "ai-api", action: "intelligentCore.guidance", userId: "user", product: id,
    tenantId: request.actor.tenantId, entitlements: ["guidance"], issuedAt: now, expiresAt: now + 60000,
    operationId: request.operationId, sessionId: request.input.sessionId,
    workerInputHash: [...new Uint8Array(digest)].map(value => value.toString(16).padStart(2, "0")).join("") });
  return request;
}
function setup() {
  const stores = fakeStores(); let admissions = 0, finishes = 0, executions = 0;
  const transport = fakeTransport([{ text: "A useful answer", done: true }]);
  const deps = { execStore: stores.exec, budgetStore: stores.budget, rateStore: stores.rate,
    nowMs: () => now, newExecutionId: () => `exec-${++executions}`, platforms: [platform("platform-a"), platform("platform-b")],
    billing: { admit: async () => { admissions++; return { operationRecordId: "oprec", transport, settlement: "sso-credit" as const }; }, finish: async () => { finishes++; return { ok: true }; } } };
  return { deps, stores, counts: () => ({ admissions, finishes }) };
}
describe("Intelligent Core execution", () => {
  it('preserves a safe Gateway rejection and finalizes the failed stream once', async () => {
    const { deps, counts, stores } = setup();
    deps.platforms[0]!.actions[0]!.mode = 'stream';
    deps.billing.admit = async () => ({ operationRecordId: 'oprec', settlement: 'sso-credit' as const,
      transport: { complete: async () => ({ text: '', usage: null }), stream: async function* () {
        throw new WorkerError('INVALID_MODEL_OUTPUT', 'OpenRouter rejected the request (401)');
      } } });
    const response = await executeCore(deps, await signed('platform-a', { mode: 'stream' }));
    const text = await (response as Response).text();
    expect(text).toContain('OpenRouter rejected the request (401)');
    expect(text).not.toContain('"type":"completed"');
    expect(await stores.exec.getExecution('exec-1')).toMatchObject({ state: 'failed' });
    expect(counts().finishes).toBe(1);
  });
  it('rejects the sixth new request before billing while allowing saved replays', async () => {
    const { deps, counts } = setup();
    deps.platforms[0]!.actions[0]!.rateLimitPerMinute = 5;
    const first = await signed('platform-a', { operationId: 'rate-0' });
    await executeCore(deps, first);
    for (let i = 1; i < 5; i++) {
      await executeCore(deps, await signed('platform-a', { operationId: `rate-${i}` }));
    }
    await expect(executeCore(deps, await signed('platform-a', { operationId: 'rate-5' })))
      .rejects.toMatchObject({ code: 'RATE_LIMIT_EXCEEDED' });
    expect(counts().admissions).toBe(5);
    expect(await executeCore(deps, first)).toMatchObject({ text: 'A useful answer' });
    expect(counts().admissions).toBe(5);
  });
  it('cannot use one platform signing key to impersonate another', async () => {
    const { deps, counts } = setup(); const request = await signed('platform-a');
    request.actor.product = 'platform-b';
    await expect(executeCore(deps, request)).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
    expect(counts().admissions).toBe(0);
  });
  it("reuses one core for distinct platforms, preserving operation isolation", async () => {
    const { deps, counts } = setup();
    expect(await executeCore(deps, await signed())).toMatchObject({ text: "A useful answer" });
    expect(await executeCore(deps, await signed("platform-b"))).toMatchObject({ text: "A useful answer" });
    expect(counts().admissions).toBe(2);
  });
  it("replays a saved response without inference or billing readmission", async () => {
    const { deps, counts } = setup(); const request = await signed();
    const first = await executeCore(deps, request);
    expect(await executeCore(deps, request)).toEqual(first);
    expect(counts().admissions).toBe(1);
  });
  it("rejects a changed prompt, mode, tenant or action version after signing", async () => {
    for (const mutate of [
      (r: CoreRequest) => { r.input.prompt.system = "Forged prompt"; },
      (r: CoreRequest) => { r.actor.tenantId = "other-tenant"; },
      (r: CoreRequest) => { r.actionVersion = "2"; },
    ]) {
      const { deps, counts } = setup(); const request = await signed(); mutate(request);
      await expect(executeCore(deps, request)).rejects.toBeDefined(); expect(counts().admissions).toBe(0);
    }
  });
  it("denies unregistered platforms before billing", async () => {
    const { deps, counts } = setup();
    await expect(executeCore(deps, await signed("unregistered"))).rejects.toMatchObject({ code: "FEATURE_ACCESS_DENIED" });
    expect(counts().admissions).toBe(0);
  });
  it("rejects a signed conflicting payload under an existing operation id", async () => {
    const { deps } = setup(); await executeCore(deps, await signed());
    const altered = await signed(); altered.input.message = "different";
    const request = await signed("platform-a", { input: altered.input });
    await expect(executeCore(deps, request)).rejects.toMatchObject({ code: "IDEMPOTENCY_CONFLICT" });
  });
  it("streams platform instructions and finalizes after the terminal event", async () => {
    const { deps, counts } = setup(); deps.platforms[0]!.actions[0]!.mode = "stream";
    const response = await executeCore(deps, await signed("platform-a", { mode: "stream" }));
    expect(response).toBeInstanceOf(Response);
    expect(await (response as Response).text()).toContain('"type":"completed"');
    expect(counts().finishes).toBe(1);
  });
  it("releases known-unsent admission when budget reservation fails", async () => {
    const { deps, stores } = setup(); const states: string[] = [];
    stores.budget.reserve = async () => false;
    deps.billing.finish = async (_id?: string, state?: string) => { states.push(state!); return { ok: true }; };
    await expect(executeCore(deps, await signed())).rejects.toMatchObject({ code: "BUDGET_EXCEEDED" });
    expect(states).toContain("failed_no_dispatch");
  });
});
