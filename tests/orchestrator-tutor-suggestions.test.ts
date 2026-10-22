import { afterEach, describe, expect, it, vi } from 'vitest';
import { dispatchOrchestrator } from '../src/gateway/dispatchOrchestrator.js';
import { hashPlatformPrompt, signAssertion } from '../src/security/executionAuth.js';
import { fakeStores, sseTextToEvents } from './fakes.js';
import { buildExplicitTaskCatalogue, buildFrontDoorCatalogue } from '../src/orchestrator/catalogue.js';

const secret = 'tutor-orchestrator-test-secret-min-32';
const courseId = '11111111-1111-4111-8111-111111111111';
const lessonId = '22222222-2222-4222-8222-222222222222';
afterEach(() => vi.unstubAllGlobals());
async function fixture(mode: 'ready' | 'denied' | 'missing' = 'ready') {
  const stores = fakeStores();
  let calls = 0;
  const messages: unknown[] = [];
  const reads: any[] = [];
  vi.stubGlobal('fetch', vi.fn(async (_url, request) => {
    reads.push(JSON.parse(request.body));
    if (mode === 'denied') return new Response('', { status: 403 });
    return Response.json({ success: true, data: {
      evidence: mode === 'missing' ? [] : [{ kind: 'course.lesson', reference: `lesson:${lessonId}`, text: 'Verified fractions lesson', source: 'skillpassport:lessons', revision: '1', gatheredAt: new Date(1000).toISOString() }],
      sources: ['skillpassport:lessons'], missing: mode === 'missing' ? ['course.lesson'] : [], absent: [], stale: [], invalid: [], gatheredAt: new Date(1000).toISOString(),
    } });
  }));
  const transport = { complete: async (_model: string, supplied: unknown) => { calls++; messages.push(supplied); return { text: '["What is a fraction?","How do fractions work?","Where are fractions used?"]', usage: null }; }, stream: async function* () { throw new Error('unexpected streaming action'); } };
  const input = { courseId, lessonId, lessonTitle: 'Fractions', moduleTitle: 'Maths', lessonContent: 'Backend lesson facts', prompt: { id: 'seniorEducator.suggest', version: '1.0.0', user: 'PRODUCT QUESTION INSTRUCTIONS' } };
  const assertion = await signAssertion(secret, { issuer: 'skillpassport', audience: 'ai-api', action: 'orchestration.assist', product: 'skillpassport', userId: 'u', entitlements: ['career_ai'], issuedAt: 900, expiresAt: 60000, promptHash: await hashPlatformPrompt(input) });
  const body = { contractVersion: '1', requestId: 'r', operationId: 'tutor-op', executionAssertion: assertion, actor: { product: 'skillpassport', actorId: 'u' }, input: { kind: 'task', task: { action: 'seniorEducator.suggest', input } } };
  const deps = { execStore: stores.exec, budgetStore: stores.budget, rateStore: stores.rate, transport, assertSecret: secret, nowMs: () => 1000, newExecutionId: () => 'tutor-exec', traceId: () => 'trace', evidenceEnv: { SKILLPASSPORT_URL: 'http://127.0.0.1:8788', EVIDENCE_SHARED_SECRET: 'evidence-test-secret-min-32-characters' } };
  return { stores, deps, body, reads, messages, calls: () => calls };
}
describe('explicit tutor suggestions through orchestrator', () => {
  it('is permitted only in the resource-bound explicit catalogue', () => {
    expect(buildExplicitTaskCatalogue('skillpassport').some(entry => entry.agentId === 'senior-educator')).toBe(true);
    expect(buildFrontDoorCatalogue('skillpassport').some(entry => entry.agentId === 'senior-educator')).toBe(false);
    expect(buildExplicitTaskCatalogue('lte')).toEqual([]);
  });
  it('forwards canonical resource ids, prepares evidence, then invokes one bounded persona', async () => {
    const f = await fixture();
    const events = sseTextToEvents(await (await dispatchOrchestrator(f.deps, f.body)).text());
    expect(events).toContainEqual(expect.objectContaining({ type: 'result', result: expect.objectContaining({ kind: 'tutor-suggestions' }) }));
    expect(events.at(-1)).toMatchObject({ type: 'completed', outcome: 'answered' });
    expect(f.reads[0]).toMatchObject({ actorId: 'u', task: 'senior-educator.suggest', kinds: ['course.lesson'], resources: [{ kind: 'course', id: courseId }, { kind: 'lesson', id: lessonId }] });
    expect(JSON.stringify(f.messages)).toContain('PRODUCT QUESTION INSTRUCTIONS');
    expect(JSON.stringify(f.messages)).toContain('Verified fractions lesson');
    expect(f.calls()).toBe(1);
  });
  it.each(['denied', 'missing'] as const)('does not infer on %s evidence', async mode => {
    const f = await fixture(mode);
    const events = sseTextToEvents(await (await dispatchOrchestrator(f.deps, f.body)).text());
    expect(events.some(event => (event as any).type === (mode === 'denied' ? 'failed' : 'clarification'))).toBe(true);
    expect(f.calls()).toBe(0);
  });
  it('rejects changed lesson scope under the same operation before another evidence read', async () => {
    const f = await fixture();
    await (await dispatchOrchestrator(f.deps, f.body)).text();
    const changed = structuredClone(f.body);
    changed.input.task.input.lessonId = '33333333-3333-4333-8333-333333333333';
    await expect(dispatchOrchestrator(f.deps, changed)).rejects.toMatchObject({ code: 'IDEMPOTENCY_CONFLICT' });
    expect(f.reads).toHaveLength(1);
    expect(f.calls()).toBe(1);
  });
});
