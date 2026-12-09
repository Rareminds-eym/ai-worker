import { env } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { CoreRequestSchema, serializeCoreIdentity } from '@rareminds-eym/ai-protocol';
import { executeCore } from '@/core/execute.js';
import { doBudgetStore, doExecutionStore, doRateStore } from '@/services/stores.js';
import { signAssertion } from '@/security/executionAuth.js';
import { getStatus } from '@/gateway/status.js';

describe('Intelligent Core with real Durable Object storage', () => {
  it('serializes duplicate inference and preserves tenant ownership', async () => {
    const secret = 'offline-runtime-secret-at-least-32-characters';
    const now = Date.now();
    const store = doExecutionStore(env.EXECUTION_LEDGER.get(env.EXECUTION_LEDGER.idFromName('core-integration')));
    const request = CoreRequestSchema.parse({ contractVersion: 'core/1', requestId: 'r', operationId: 'op', executionAssertion: 'preparing',
      actor: { actorId: 'u', product: 'independent-platform', tenantId: 'tenant-a' }, action: 'guidance', actionVersion: '1', mode: 'response',
      input: { sessionId: '123e4567-e89b-12d3-a456-426614174000', prompt: { id: 'guidance', version: '1', system: 'Platform-owned instructions' }, message: 'Hello' } });
    const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(serializeCoreIdentity(request))))].map(v => v.toString(16).padStart(2, '0')).join('');
    request.executionAssertion = await signAssertion(secret, { issuer: 'independent-platform', audience: 'ai-api', product: 'independent-platform', userId: 'u', tenantId: 'tenant-a',
      action: 'intelligentCore.guidance', entitlements: ['guidance'], issuedAt: now, expiresAt: now + 60000, sessionId: request.input.sessionId, operationId: 'op', workerInputHash: hash });
    let calls = 0;
    const transport = {
      complete: async () => { calls++; return { text: 'A useful answer', usage: { inputTokens: 10, outputTokens: 5 } }; },
      stream: async function* () { yield { text: 'unused', done: true }; },
    };
    const deps = { execStore: store, budgetStore: doBudgetStore(env.BUDGET_LEDGER.get(env.BUDGET_LEDGER.idFromName('core-integration'))),
      rateStore: doRateStore(env.RATE_LIMITER.get(env.RATE_LIMITER.idFromName('core-integration'))), nowMs: () => now, newExecutionId: () => crypto.randomUUID(),
      platforms: [{ id: 'independent-platform', issuer: 'independent-platform', assertionSecret: secret, actions: [{ action: 'guidance', version: '1', mode: 'response' as const,
        featureKey: 'guidance', promptId: 'guidance', promptVersion: '1', billingProfile: 'platform_funded', rateLimitPerMinute: 20, tokenBudget: 1000,
        model: { models: ['fake'], maxTokens: 50, temperature: 0.2, timeoutMs: 1000 } }] }],
      billing: { admit: async () => ({ settlement: 'platform-funded' as const, operationRecordId: 'funded', transport }), finish: async () => ({ ok: true }) } };
    const results = await Promise.all(Array.from({ length: 8 }, () => executeCore(deps, request)));
    expect(calls).toBe(1);
    const answer = results.find(result => 'text' in result);
    expect(answer).toBeDefined();
    const executionId = (answer as { executionId: string }).executionId;
    expect(await store.getExecution(executionId)).toMatchObject({ tenantId: 'tenant-a', state: 'completed' });
    await expect(getStatus({ execStore: store, nowMs: () => now }, executionId, { userId: 'u', product: 'independent-platform', tenantId: 'tenant-b' })).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
    expect(await executeCore(deps, request)).toEqual(answer);
    expect(calls).toBe(1);
  });
});
