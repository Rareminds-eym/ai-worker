import { env } from 'cloudflare:test';
import { describe, expect, it, vi } from 'vitest';
import { CoreRequestSchema, serializeCoreIdentity } from '@rareminds-eym/ai-protocol';
import { corePlatforms } from '@/core/configuration.js';
import { executeCore } from '@/core/execute.js';
import { coreBillingRouter } from '@/core/billing-router.js';
import { doBudgetStore, doExecutionStore, doRateStore } from '@/services/stores.js';
import { signAssertion } from '@/security/executionAuth.js';
import { modelTransport } from '@/integrations/llm/transport.js';
import { MODELS } from '@/config/models.js';

describe('college execution with real Durable Object storage', () => {
  it.each(['questions', 'analysis', 'tracks', 'middle.report'])('executes and replays %s with hosted GLM and platform-funded tracing', async kind => {
    const secret = 'offline-college-runtime-secret-at-least-32-characters'; const now = Date.now();
    const action = kind === 'middle.report' ? 'assessment.middle.report' : `assessment.college.${kind}`;
    const request = CoreRequestSchema.parse({ contractVersion: 'core/1', requestId: `college-${kind}`, operationId: `college-${kind}`, executionAssertion: 'pending',
      actor: { actorId: 'owner', product: 'skillpassport' }, action, actionVersion: '1', mode: 'response', input: {
        sessionId: crypto.randomUUID(), prompt: { id: `skillpassport.${action}`, version: '1', system: 'Use authorized assessment evidence.' }, message: 'Offline fixture',
        generation: { maxOutputTokens: kind === 'analysis' ? 32000 : kind === 'middle.report' ? 8000 : 2500 },
      } });
    const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(serializeCoreIdentity(request))))].map(v => v.toString(16).padStart(2, '0')).join('');
    request.executionAssertion = await signAssertion(secret, { issuer: 'skillpassport', audience: 'ai-api', product: 'skillpassport', userId: 'owner',
      action: `intelligentCore.${action}`, operationId: request.operationId, sessionId: request.input.sessionId, workerInputHash: hash,
      entitlements: [kind === 'middle.report' ? 'assessment.middle' : 'assessment.college'], issuedAt: now, expiresAt: now + 60000 });
    const store = doExecutionStore(env.EXECUTION_LEDGER.get(env.EXECUTION_LEDGER.idFromName(`college-${kind}`)));
    const run = vi.fn(async (model: string) => { expect(model).toBe(MODELS.instruction_primary); return { response: '{"fixture":"college"}', usage: { prompt_tokens: 10, completion_tokens: 5 } }; });
    const aiBinding = { run, aiGatewayLogId: 'offline-college-log' };
    const infrastructure = { execStore: store, budgetStore: doBudgetStore(env.BUDGET_LEDGER.get(env.BUDGET_LEDGER.idFromName(`college-${kind}`))),
      rateStore: doRateStore(env.RATE_LIMITER.get(env.RATE_LIMITER.idFromName(`college-${kind}`))),
      aiBinding, gatewayId: 'offline-gateway', transport: modelTransport(aiBinding, 'offline-gateway'), nowMs: () => now, newExecutionId: () => crypto.randomUUID(), sendUsage: async () => undefined };
    const deps = { ...infrastructure, platforms: corePlatforms(secret), billing: coreBillingRouter(infrastructure) };
    if (kind === 'middle.report') {
      const approvedAssertion = request.executionAssertion;
      request.executionAssertion = await signAssertion(secret, { issuer: 'skillpassport', audience: 'ai-api', product: 'skillpassport', userId: 'owner',
        action: `intelligentCore.${action}`, operationId: request.operationId, sessionId: request.input.sessionId, workerInputHash: hash,
        entitlements: ['career_ai'], issuedAt: now, expiresAt: now + 60000 });
      await expect(executeCore(deps, request)).rejects.toMatchObject({ code: 'FEATURE_ACCESS_DENIED' });
      expect(run).not.toHaveBeenCalled();
      request.executionAssertion = approvedAssertion;
    }
    const first = await executeCore(deps, request);
    expect(first).toMatchObject({ text: '{"fixture":"college"}' });
    expect(await executeCore(deps, request)).toEqual(first); expect(run).toHaveBeenCalledTimes(1);
    const events = await Promise.all((await store.listUndelivered(30)).map(async row => JSON.parse((await store.getOutbox(row.id))!.event)));
    expect(events.some(event => event.kind === 'platform-invocation' && event.action === `intelligentCore.${action}` && event.funding === 'platform')).toBe(true);
  });
});
