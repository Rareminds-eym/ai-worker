import { describe, expect, it, vi } from 'vitest';
import { CoreRequestSchema, serializeCoreIdentity } from '@rareminds-eym/ai-protocol';
import type { CoreRequest } from '@rareminds-eym/ai-protocol';
import { executeCore } from '@/core/execute.js';
import type { CoreDeps } from '@/core/execute.js';
import { readGraphRecord, validateCoreGraph, GraphPendingError } from '@/core/orchestration.js';
import { signAssertion } from '@/security/executionAuth.js';
import { fakeStores } from '../../../tests/fakes.js';
import type { CorePlatform } from '@/core/registry.js';

const secret = 'generic-graph-offline-secret-32-characters';
const now = 1700000000000;
const sessionId = '123e4567-e89b-12d3-a456-426614174000';
function platform(id = 'platform-a'): CorePlatform {
  const common = { version: '1', mode: 'response' as const, featureKey: 'guide', billingProfile: 'platform_funded',
    promptVersion: '1', tokenBudget: 48000, rateLimitPerMinute: 30,
    model: { models: ['fake'], maxTokens: 100, temperature: 0.1, timeoutMs: 1000 } };
  return { id, issuer: id, assertionSecret: secret, actions: [
    { ...common, action: 'assist', promptId: 'synthesis', orchestration: { allowedActions: ['reason'], maxSteps: 4, maxDurationMs: 120000, maxStepOutputChars: 1000 } },
    { ...common, action: 'reason', promptId: 'step' },
  ] };
}
function request(id = 'platform-a'): CoreRequest {
  const input = { sessionId, prompt: { id: 'step', version: '1', system: 'Platform step instructions' }, message: 'Prepare guidance' };
  return CoreRequestSchema.parse({ contractVersion: 'core/1', requestId: 'r', operationId: 'graph-op', executionAssertion: 'pending',
    actor: { actorId: 'u', product: id }, action: 'assist', actionVersion: '1', mode: 'response',
    input: { sessionId, prompt: { id: 'synthesis', version: '1', system: 'Combine approved task results' }, message: 'Help',
      orchestration: { version: 'graph/1', steps: [ { id: 'second', action: 'reason', actionVersion: '1', dependsOn: ['first'], input },
        { id: 'first', action: 'reason', actionVersion: '1', dependsOn: [], input } ] } } });
}
async function sign(r: CoreRequest) {
  const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(serializeCoreIdentity(r))))].map(v => v.toString(16).padStart(2, '0')).join('');
  r.executionAssertion = await signAssertion(secret, { issuer: r.actor.product, audience: 'ai-api', action: `intelligentCore.${r.action}`,
    userId: r.actor.actorId, product: r.actor.product, issuedAt: now, expiresAt: now + 60000, entitlements: ['guide'],
    operationId: r.operationId, sessionId, workerInputHash: hash });
  return r;
}
function setup() {
  const stores = fakeStores();
  const transport = { complete: vi.fn(async (..._args: unknown[]) => ({ text: 'Useful result', usage: { inputTokens: 10, outputTokens: 5 } })),
    stream: async function* () { yield { text: 'unused' }; } };
  const receipt = { operationRecordId: 'funded:e', settlement: 'platform-funded' as const, transport };
  const deps: CoreDeps = { execStore: stores.exec, budgetStore: stores.budget, rateStore: stores.rate,
    platforms: [platform(), platform('platform-b')], nowMs: () => now, newExecutionId: () => crypto.randomUUID(),
    billing: { admit: vi.fn(async () => receipt), resume: vi.fn(async () => receipt), finish: vi.fn(async () => ({ ok: true })) } };
  return { stores, deps, transport };
}

describe('generic graph execution', () => {
  it('sorts dependencies, synthesizes and admits one root; completed retries replay', async () => {
    const { deps, transport } = setup(); const r = await sign(request());
    const first = await executeCore(deps, r);
    expect(first).toMatchObject({ text: 'Useful result' });
    expect(transport.complete).toHaveBeenCalledTimes(3);
    expect(JSON.stringify(transport.complete.mock.calls[1])).toContain('first');
    expect(deps.billing.admit).toHaveBeenCalledTimes(1);
    expect(await executeCore(deps, r)).toEqual(first);
    expect(transport.complete).toHaveBeenCalledTimes(3);
    expect(deps.billing.finish).not.toHaveBeenCalled();
  });
  it('uses the same engine for independent platforms', async () => {
    const { deps, transport } = setup();
    await executeCore(deps, await sign(request()));
    await executeCore(deps, await sign(request('platform-b')));
    expect(deps.billing.admit).toHaveBeenCalledTimes(2);
    expect(transport.complete).toHaveBeenCalledTimes(6);
  });
  it('admits only one graph runner for concurrent signed retries', async () => {
    const { deps, transport } = setup(); const r = await sign(request());
    const results = await Promise.all(Array.from({ length: 8 }, () => executeCore(deps, r)));
    expect(results.some(result => 'text' in result)).toBe(true);
    expect(transport.complete).toHaveBeenCalledTimes(3);
    expect(deps.billing.admit).toHaveBeenCalledTimes(1);
  });
  it.each(['cycle', 'unknown-dependency', 'duplicate-id', 'missing-feature', 'billing', 'recursive', 'budget', 'stream', 'stale-context', 'wrong-session'])(
    'denies %s before billing or inference', async kind => {
      const { deps, transport } = setup(); const r = request(); const steps = r.input.orchestration!.steps;
      if (kind === 'cycle') steps[1]!.dependsOn = ['second'];
      if (kind === 'unknown-dependency') steps[0]!.dependsOn = ['invented'];
      if (kind === 'duplicate-id') steps[0]!.id = 'first';
      if (kind === 'missing-feature') deps.platforms[0]!.actions[1]!.featureKey = 'private';
      if (kind === 'billing') deps.platforms[0]!.actions[1]!.billingProfile = 'career_ai';
      if (kind === 'recursive') { steps[0]!.action = 'assist'; steps[0]!.input.prompt.id = 'synthesis'; }
      if (kind === 'budget') deps.platforms[0]!.actions[0]!.tokenBudget = 101;
      if (kind === 'stream') r.mode = 'stream';
      if (kind === 'wrong-session') steps[0]!.input.sessionId = crypto.randomUUID();
      if (kind === 'stale-context') steps[0]!.input.evidence = [{ source: 'app', resourceId: 'r', revision: '1', fetchedAt: 1, expiresAt: 2, content: 'old' }];
      await expect(executeCore(deps, await sign(r))).rejects.toBeDefined();
      expect(deps.billing.admit).not.toHaveBeenCalled(); expect(transport.complete).not.toHaveBeenCalled();
    });
  it('binds every step prompt in the signed identity', async () => {
    const { deps } = setup(); const r = await sign(request());
    r.input.orchestration!.steps[0]!.input.prompt.system = 'tampered';
    await expect(executeCore(deps, r)).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
  });
  it('uses per-step rate limits and exposes each provider attempt in its checkpoint', async () => {
    const { deps, stores, transport } = setup();
    deps.platforms[0]!.actions[1]!.rateLimitPerMinute = 1;
    await expect(executeCore(deps, await sign(request()))).rejects.toMatchObject({ code: 'RATE_LIMIT_EXCEEDED' });
    expect(transport.complete).toHaveBeenCalledTimes(1);
    const pending = await executeCore(deps, await sign(request())) as { executionId: string };
    expect(await readGraphRecord(stores.exec, pending.executionId, 'result:first')).toMatchObject({ invocations: [{ model: 'fake', inputTokens: 10 }] });
    expect((transport.complete.mock.calls[0]![2] as { transportAttempts: number }).transportAttempts).toBe(1);
  });
  it('does not resume work under a changed pinned model policy', async () => {
    const { deps, stores, transport } = setup(); const r = await sign(request());
    const original = stores.exec.putPlan;
    stores.exec.putPlan = async (...args) => {
      const saved = await original(...args);
      if (args[0].endsWith('result:first')) throw new GraphPendingError('interrupted');
      return saved;
    };
    const pending = await executeCore(deps, r) as { executionId: string };
    stores.exec.putPlan = original;
    deps.platforms[0]!.actions[1]!.model = { ...deps.platforms[0]!.actions[1]!.model, models: ['different-model'] };
    expect(await executeCore(deps, r)).toMatchObject({ duplicate: true, executionId: pending.executionId });
    expect(transport.complete).toHaveBeenCalledTimes(1);
    expect(deps.billing.resume).not.toHaveBeenCalled();
  });
  it('keeps uncertain dispatched work pending without another inference or charge', async () => {
    const { deps, stores, transport } = setup(); const r = await sign(request());
    const putPlan = stores.exec.putPlan;
    stores.exec.putPlan = async (...args) => {
      if (args[0].endsWith('result:first')) throw new GraphPendingError('Lost acknowledgement');
      return putPlan(...args);
    };
    const pending = await executeCore(deps, r) as { executionId: string; duplicate: true };
    stores.exec.putPlan = putPlan;
    expect(pending.duplicate).toBe(true);
    expect(await executeCore(deps, r)).toMatchObject({ duplicate: true, executionId: pending.executionId });
    expect(transport.complete).toHaveBeenCalledTimes(1);
    expect(deps.billing.admit).toHaveBeenCalledTimes(1);
    expect((await stores.exec.getExecution(pending.executionId))?.state).toBe('running');
  });
  it('resumes saved work without repeating a completed step or billing admission', async () => {
    const { deps, stores, transport } = setup(); const r = await sign(request());
    const putPlan = stores.exec.putPlan; let crash = true;
    stores.exec.putPlan = async (...args) => {
      const saved = await putPlan(...args);
      if (args[0].endsWith('result:first') && crash) { crash = false; throw new GraphPendingError('Stopped after checkpoint'); }
      return saved;
    };
    const pending = await executeCore(deps, r) as { executionId: string };
    expect(await executeCore(deps, r)).toMatchObject({ executionId: pending.executionId, text: 'Useful result' });
    expect(transport.complete).toHaveBeenCalledTimes(3);
    expect(deps.billing.admit).toHaveBeenCalledTimes(1);
    expect(deps.billing.resume).toHaveBeenCalledTimes(1);
    const outbox = await stores.exec.listUndelivered(10);
    expect(JSON.parse((await stores.exec.getOutbox(outbox[0]!.id))!.event)).toMatchObject({ attempts: 3, inputTokens: 30, outputTokens: 15 });
  });
  it('preserves partial results after failure and stops downstream work', async () => {
    const { deps, stores, transport } = setup(); const r = await sign(request());
    transport.complete.mockResolvedValueOnce({ text: 'First result', usage: { inputTokens: 10, outputTokens: 5 } }).mockRejectedValueOnce(new Error('provider failed'));
    await expect(executeCore(deps, r)).rejects.toThrow('provider failed');
    expect(transport.complete).toHaveBeenCalledTimes(2);
    const duplicate = await executeCore(deps, r) as { executionId: string };
    const record = await stores.exec.getExecution(duplicate.executionId);
    expect(record?.state).toBe('failed'); expect(record?.result).toContain('First result');
  });
  it('stops downstream work when cancellation wins during a step', async () => {
    const { deps, stores, transport } = setup(); let id = ''; deps.newExecutionId = () => id = crypto.randomUUID();
    transport.complete.mockImplementationOnce(async () => {
      await stores.exec.transitionTerminal(id, 'cancelled', null, now);
      return { text: 'Late result', usage: { inputTokens: 10, outputTokens: 5 } };
    });
    await expect(executeCore(deps, await sign(request()))).rejects.toBeDefined();
    expect(transport.complete).toHaveBeenCalledTimes(1);
    expect((await stores.exec.getExecution(id))?.state).toBe('cancelled');
    expect(await readGraphRecord(stores.exec, id, 'result:first')).toBeDefined();
  });
  it('preserves a late step result but stops once the original deadline has passed', async () => {
    const { deps, stores, transport } = setup(); let clock = now, id = '';
    deps.nowMs = () => clock; deps.newExecutionId = () => id = crypto.randomUUID();
    transport.complete.mockImplementationOnce(async () => {
      clock += 121000;
      return { text: 'Late evidence', usage: { inputTokens: 10, outputTokens: 5 } };
    });
    await expect(executeCore(deps, await sign(request()))).rejects.toMatchObject({ code: 'DOWNSTREAM_TIMEOUT' });
    expect(transport.complete).toHaveBeenCalledTimes(1);
    expect(await readGraphRecord(stores.exec, id, 'result:first')).toMatchObject({ output: { text: 'Late evidence' } });
  });
  it('rejects missing allowlists and oversized output', async () => {
    const { deps, transport } = setup(); const r = request();
    deps.platforms[0]!.actions[0]!.orchestration!.allowedActions = [];
    expect(() => validateCoreGraph(deps.platforms, r, deps.platforms[0]!.actions[0]!, ['guide'], now)).toThrow();
    deps.platforms[0]!.actions[0]!.orchestration!.allowedActions = ['reason'];
    transport.complete.mockResolvedValueOnce({ text: 'x'.repeat(1001), usage: { inputTokens: 10, outputTokens: 5 } });
    await expect(executeCore(deps, await sign(r))).rejects.toMatchObject({ code: 'INVALID_MODEL_OUTPUT' });
  });
});
