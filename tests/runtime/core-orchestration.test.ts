import { createExecutionContext, env } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { CoreRequestSchema, serializeCoreIdentity, CoreControlRequestSchema, serializeCoreControlIdentity } from '@rareminds-eym/ai-protocol';
import worker from '@/index.js';
import { AiService } from '@/entrypoint.js';
import type { Env } from '@/env.js';
import { signAssertion } from '@/security/executionAuth.js';
import { doExecutionStore, doBudgetStore, doRateStore } from '@/services/stores.js';
import { saveGraphRecord, readGraphRecord, GraphPendingError } from '@/core/orchestration.js';
import { corePlatforms } from '@/core/configuration.js';
import { executeCore } from '@/core/execute.js';

async function makeRequest(secret: string) {
    const sessionId = crypto.randomUUID();
    const input = { sessionId, prompt: { id: 'skillpassport.assist.step', version: '1', system: 'Use the authorized learner context' }, message: 'Prepare a learning suggestion' };
    const request = CoreRequestSchema.parse({ contractVersion: 'core/1', requestId: 'r', operationId: crypto.randomUUID(), executionAssertion: 'preparing',
      actor: { actorId: 'actor', product: 'skillpassport', tenantId: 'school-a' }, action: 'orchestration.assist', actionVersion: '1', mode: 'response',
      input: { sessionId, prompt: { id: 'skillpassport.assist.synthesis', version: '1', system: 'Combine the approved results' }, message: 'Help me plan',
        orchestration: { version: 'graph/1', steps: [{ id: 'prepare', action: 'assist.reason', actionVersion: '1', input },
          { id: 'review', action: 'assist.reason', actionVersion: '1', dependsOn: ['prepare'], input }] } } });
    const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(serializeCoreIdentity(request))))].map(v => v.toString(16).padStart(2, '0')).join('');
    const now = Date.now();
    request.executionAssertion = await signAssertion(secret, { issuer: 'skillpassport', audience: 'ai-api', product: 'skillpassport', tenantId: 'school-a', userId: 'actor',
      action: 'intelligentCore.orchestration.assist', entitlements: ['career_ai'], issuedAt: now, expiresAt: now + 60000,
      operationId: request.operationId, sessionId, workerInputHash: hash });
    return { request, now };
}

describe('generic orchestration runtime', () => {
  it('exports only generic execution and control front doors, with no persona methods', () => {
    const methods = Object.getOwnPropertyNames(AiService.prototype);
    expect(methods).toEqual(expect.arrayContaining(['intelligentCore', 'orchestrator', 'getExecutionStatus', 'cancelExecution']));
    expect(methods.filter(name => name !== 'constructor')).toHaveLength(4);
  });

  it('resumes a SQLite checkpoint without reserving the root budget or billing twice', async () => {
    const secret = 'offline-checkpoint-recovery-key-32-characters';
    const { request, now } = await makeRequest(secret);
    const store = doExecutionStore(env.EXECUTION_LEDGER.get(env.EXECUTION_LEDGER.idFromName('graph-recovery')));
    const original = store.putPlan; let interrupted = false, calls = 0, admissions = 0;
    store.putPlan = async (...args) => {
      const saved = await original(...args);
      if (args[0].endsWith('result:prepare') && !interrupted) { interrupted = true; throw new GraphPendingError('Interrupted after durable result'); }
      return saved;
    };
    const transport = { complete: async () => { calls++; return { text: 'Saved answer', usage: { inputTokens: 10, outputTokens: 5 } }; },
      stream: async function* () { yield { text: 'unused' }; } };
    const receipt = { operationRecordId: 'funded:recovery', settlement: 'platform-funded' as const, transport };
    const deps = { execStore: store, budgetStore: doBudgetStore(env.BUDGET_LEDGER.get(env.BUDGET_LEDGER.idFromName('graph-recovery'))),
      rateStore: doRateStore(env.RATE_LIMITER.get(env.RATE_LIMITER.idFromName('graph-recovery'))),
      gatewayId: 'offline-test-gateway', platforms: corePlatforms(secret), nowMs: () => now, newExecutionId: () => crypto.randomUUID(),
      billing: { admit: async () => { admissions++; return receipt; }, resume: async () => receipt, finish: async () => ({ ok: true }) } };
    const pending = await executeCore(deps, request) as { executionId: string; duplicate: boolean };
    expect(pending.duplicate).toBe(true);
    expect(calls).toBe(1);
    expect(await executeCore(deps, request)).toMatchObject({ text: 'Saved answer', executionId: pending.executionId });
    expect(calls).toBe(3); expect(admissions).toBe(1);
    expect(await store.getExecution(pending.executionId)).toMatchObject({ state: 'completed' });
  });
  it('runs signed platform prompts through RPC and replays through HTTP without extra provider calls', async () => {
    const secret = 'offline-orchestration-runtime-key-32-characters';
    const { request, now } = await makeRequest(secret);
    let calls = 0;
    const bindings: Env = { ...env, AI_SERVICE_SECRET: secret,
      AI: { run: async () => { calls++; return { response: 'An approved result', usage: { prompt_tokens: 10, completion_tokens: 5 } }; } } as unknown as Ai };
    const service = new AiService(createExecutionContext(), bindings);
    const response = await service.orchestrator(request);
    expect(response.status, await response.clone().text()).toBe(200);
    const body = await response.json() as { data: { executionId: string; text: string } };
    expect(body.data.text).toBe('An approved result');
    expect(calls).toBe(3);
    const replay = await worker.fetch(new Request('https://core/v1/ai/execute', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(request) }), bindings);
    expect(await replay.json()).toEqual(body);
    expect(calls).toBe(3);
    const store = doExecutionStore(env.EXECUTION_LEDGER.get(env.EXECUTION_LEDGER.idFromName('v1')));
    expect(await store.getExecution(body.data.executionId)).toMatchObject({ state: 'completed', tenantId: 'school-a' });
    expect(await readGraphRecord(store, body.data.executionId, 'result:prepare')).toMatchObject({ output: { text: 'An approved result' } });
    // Controls remain authenticated on the default core path.
    const controls = new AiService(createExecutionContext(), bindings);
    expect(await store.getExecution(body.data.executionId)).toMatchObject({ state: 'completed' });
    const control = CoreControlRequestSchema.parse({ contractVersion: 'core/1', requestId: 'status', operationId: 'status-op',
      executionAssertion: 'preparing', actor: request.actor, action: 'execution.status', input: { executionId: body.data.executionId } });
    const controlHash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(serializeCoreControlIdentity(control))))].map(v => v.toString(16).padStart(2, '0')).join('');
    control.executionAssertion = await signAssertion(secret, { issuer: 'skillpassport', audience: 'ai-api', product: 'skillpassport', tenantId: 'school-a', userId: 'actor',
      action: 'execution.status', entitlements: [], issuedAt: now, expiresAt: now + 60000, operationId: control.operationId, workerInputHash: controlHash });
    expect(await controls.getExecutionStatus(control)).toMatchObject({ ok: true, data: { state: 'completed' } });
    const legacy = await service.orchestrator({ contractVersion: '1', input: { message: 'old request' } });
    expect(legacy.status).toBe(400);
    expect(calls).toBe(3);
  });
  it('serializes runner leases, renews ownership, fences stale runners and preserves immutable checkpoints', async () => {
    const store = doExecutionStore(env.EXECUTION_LEDGER.get(env.EXECUTION_LEDGER.idFromName('graph-leases')));
    await store.createExecution('root', 1, { userId: 'u', product: 'p', action: 'intelligentCore.assist' });
    const winners = await Promise.all(Array.from({ length: 12 }, (_, i) => store.claimGraphLease!('root', `runner-${i}`, 100, 1000)));
    expect(winners.filter(Boolean)).toHaveLength(1);
    const winner = `runner-${winners.findIndex(Boolean)}`;
    expect(await store.claimGraphLease!('root', winner, 200, 1100)).toBe(true);
    expect(await store.claimGraphLease!('root', 'recovery', 1099, 1500)).toBe(false);
    expect(await store.claimGraphLease!('root', 'recovery', 1100, 1500)).toBe(true);
    await store.releaseGraphLease!('root', winner);
    expect(await store.claimGraphLease!('root', 'intruder', 1101, 1500)).toBe(false);
    expect(await saveGraphRecord(store, 'root', 'result:first', { output: 'saved' }, 1101)).toBe(true);
    expect(await saveGraphRecord(store, 'root', 'result:first', { output: 'overwritten' }, 1102)).toBe(false);
    expect(await readGraphRecord(store, 'root', 'result:first')).toEqual({ output: 'saved' });
    await store.transitionTerminal('root', 'cancelled', null, 1200);
    expect(await store.claimGraphLease!('root', 'new-runner', 1600, 2000)).toBe(false);
  });
});
