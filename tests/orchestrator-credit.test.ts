import { describe, expect, it } from 'vitest';
import { dispatchOrchestrator } from '../src/gateway/dispatchOrchestrator.js';
import { signAssertion, hashPlatformPrompt } from '../src/security/executionAuth.js';
import { fakeAiFromTransport, fakeCredit, fakeStores } from './fakes.js';
import type { ModelTransport } from '../src/integrations/llm/client.js';

const APP_PROMPT = { id: 'orchestration.assist', version: '1.0.0', system: 'Canonical app guidance instructions', user: 'Physics keywords' };
async function issueAssertion(secret: string, claims: Parameters<typeof signAssertion>[1]) {
  return signAssertion(secret, { promptHash: await hashPlatformPrompt({ prompt: APP_PROMPT }), ...claims });
}

const secret = 'root-credit-test-secret-more-than-32';
async function fixture() {
  const stores = fakeStores();
  let calls = 0;
  const transport: ModelTransport = {
    complete: async () => {
      calls++;
      return { text: JSON.stringify({ kind: 'delegate', synthesis: 'single', tasks: [{ id: 't1', agentId: 'career-talent-strategist', feature: 'keywords', input: { field: 'Physics' }, dependsOn: [] }] }), usage: null };
    },
    stream: async function* () { calls++; yield { text: 'unused' }; yield { done: true }; },
  };
  const credit = fakeCredit();
  const binding = fakeAiFromTransport(transport);
  const deps = { execStore: stores.exec, budgetStore: stores.budget, rateStore: stores.rate,
    credit, aiBinding: binding, gatewayId: 'local-test', transport,
    assertSecret: secret, nowMs: () => 1000, newExecutionId: () => 'exec-root', traceId: () => 'trace-root' };
  const assertion = await issueAssertion(secret, { issuer: 'skillpassport', audience: 'ai-api', action: 'orchestration.assist', userId: 'u-root', product: 'skillpassport', entitlements: ['career_ai'], issuedAt: 900, expiresAt: 60000 });
  const body = { contractVersion: '1', requestId: 'request-root', operationId: 'operation-root', executionAssertion: assertion,
    actor: { actorId: 'u-root', product: 'skillpassport' }, input: { kind: 'assist', prompt: APP_PROMPT, message: 'Physics keywords', conversationId: '123e4567-e89b-12d3-a456-426614174000' } };
  return { stores, credit, deps, body, calls: () => calls };
}

describe('orchestrator root credits', () => {
  it('recovers a lost begin acknowledgement without running a model', async () => {
    const f = await fixture();
    let begins = 0;
    let finishes = 0;
    f.deps.credit = fakeCredit({
      beginCareerOperation: async () => {
        begins++;
        if (begins === 1) throw new Error('acknowledgement lost');
        return { ok: true, duplicate: true, account_id: 'acct-1', operation_record_id: 'oprec-1', policy_id: 'pol-1' };
      },
      finishCareerOperation: async () => { finishes++; return { ok: true }; },
    });
    await expect(dispatchOrchestrator(f.deps, f.body)).rejects.toMatchObject({ code: 'DEPENDENCY_UNAVAILABLE' });
    const replay = await dispatchOrchestrator(f.deps, f.body);
    expect(await replay.text()).toContain('"duplicate":true');
    expect(begins).toBe(2);
    expect(finishes).toBe(1);
    expect(f.calls()).toBe(0);
  });
  it('denies exhausted wallets before planning and leaves a failed root', async () => {
    const f = await fixture();
    f.deps.credit = fakeCredit({ beginCareerOperation: async () => ({ ok: false, error: 'EXHAUSTED' }) });
    await expect(dispatchOrchestrator(f.deps, f.body)).rejects.toMatchObject({ code: 'AI_CREDITS_EXHAUSTED' });
    expect(f.calls()).toBe(0);
    expect(await f.stores.exec.getExecution('exec-root')).toMatchObject({ state: 'failed' });
  });
  it('registers planner and selected task under one operation, then deduplicates', async () => {
    const f = await fixture();
    const text = await (await dispatchOrchestrator(f.deps, f.body)).text();
    expect(text).toContain('"type":"completed"');
    expect(f.credit.calls.begin).toBe(1);
    expect(f.credit.calls.register).toBe(2);
    expect(f.credit.calls.settle).toBeGreaterThanOrEqual(1);
    expect(f.credit.calls.finish).toBe(1);
    await (await dispatchOrchestrator(f.deps, f.body)).text();
    expect(f.credit.calls.begin).toBe(1);
    expect(f.credit.calls.register).toBe(2);
  });
  it('does not dispatch the selected task when planner cost evidence is unavailable', async () => {
    const f = await fixture();
    f.deps.aiBinding = { ...f.deps.aiBinding, gateway: undefined };
    const text = await (await dispatchOrchestrator(f.deps, f.body)).text();
    expect(text).toContain('AI_CREDITS_PENDING');
    expect(f.calls()).toBe(1);
    expect(f.credit.calls.register).toBe(1);
    expect(f.credit.calls.finish).toBe(1);
  });
});
