import { afterEach, describe, expect, it, vi } from 'vitest';
import { dispatchOrchestrator } from '../src/gateway/dispatchOrchestrator.js';
import { hashPlatformPrompt, signAssertion } from '../src/security/executionAuth.js';
import { fakeStores, sseTextToEvents } from './fakes.js';
import { WorkerError } from '../src/gateway/errors.js';

const secret = 'course-tutor-orchestrator-secret-min-32';
const courseId = '11111111-1111-4111-8111-111111111111';
afterEach(() => vi.unstubAllGlobals());
async function fixture(mode: 'ready' | 'denied' | 'partial' = 'ready') {
  const stores = fakeStores();
  const reads: any[] = [];
  const messages: any[] = [];
  let calls = 0;
  vi.stubGlobal('fetch', vi.fn(async (_url, request) => {
    reads.push(JSON.parse(request.body));
    if (mode === 'denied') return new Response('', { status: 403 });
    return Response.json({ success: true, data: { evidence: [{ kind: 'course.summary', reference: `course:${courseId}`, text: 'AUTHORIZED COURSE FACTS', source: 'skillpassport:courses', revision: '1', gatheredAt: new Date(1000).toISOString() }], sources: ['skillpassport:courses'], missing: [], absent: [], stale: [], invalid: [], gatheredAt: new Date(1000).toISOString() } });
  }));
  const input = { courseId, conversationId: '22222222-2222-4222-8222-222222222222', message: 'Explain cells', history: [{ role: 'assistant', content: 'Earlier tutor reply' }], course: { courseTitle: 'Biology' }, userRole: 'learner', prompt: { id: 'seniorEducator.tutor-chat', version: '1.0.0', system: 'PRODUCT TUTOR INSTRUCTIONS', user: 'Explain cells' } };
  const assertion = await signAssertion(secret, { issuer: 'skillpassport', audience: 'ai-api', action: 'orchestration.assist', product: 'skillpassport', userId: 'actor', entitlements: ['career_ai'], issuedAt: 900, expiresAt: 60000, promptHash: await hashPlatformPrompt(input) });
  const body = { contractVersion: '1', requestId: 'r', operationId: 'tutor-chat-op', executionAssertion: assertion, actor: { actorId: 'actor', product: 'skillpassport' }, input: { kind: 'task', task: { action: 'seniorEducator.tutor-chat', input } } };
  const transport = { complete: async () => { throw new Error('unexpected planner'); }, stream: async function* (_model: string, supplied: any, policy: any) { calls++; messages.push({ supplied, policy }); yield { text: 'Cells are living units.' }; if (mode === 'partial') throw new WorkerError('DOWNSTREAM_TIMEOUT', 'interrupted'); yield { done: true }; } };
  const deps = { execStore: stores.exec, budgetStore: stores.budget, rateStore: stores.rate, transport, assertSecret: secret, nowMs: () => 1000, newExecutionId: () => 'exec-tutor-chat', traceId: () => 'trace', evidenceEnv: { SKILLPASSPORT_URL: 'http://127.0.0.1:8788', EVIDENCE_SHARED_SECRET: 'evidence-shared-secret-min-32-characters' } };
  return { deps, body, reads, messages, calls: () => calls };
}
describe('orchestrator tutor chat', () => {
  it('gathers authorized course context and preserves history, current message and phase ceiling', async () => {
    const f = await fixture();
    const events = sseTextToEvents(await (await dispatchOrchestrator(f.deps, f.body)).text());
    expect(events.at(-1)).toMatchObject({ type: 'completed', outcome: 'answered' });
    expect(f.reads[0]).toMatchObject({ task: 'senior-educator.tutor-chat', kinds: ['course.summary'], resources: [{ kind: 'course', id: courseId }] });
    expect(JSON.stringify(f.messages)).toContain('AUTHORIZED COURSE FACTS');
    expect(JSON.stringify(f.messages)).toContain('PRODUCT TUTOR INSTRUCTIONS');
    expect(f.messages[0].supplied).toContainEqual({ role: 'assistant', content: 'Earlier tutor reply' });
    expect(f.messages[0].supplied.at(-1)).toEqual({ role: 'user', content: 'Explain cells' });
    expect(f.messages[0].policy.maxTokens).toBeLessThanOrEqual(500);
    expect(f.calls()).toBe(1);
  });
  it('performs no inference when course access is refused', async () => {
    const f = await fixture('denied');
    expect(await (await dispatchOrchestrator(f.deps, f.body)).text()).toContain('FEATURE_ACCESS_DENIED');
    expect(f.calls()).toBe(0);
  });
  it('terminates partial output without starting another model answer', async () => {
    const f = await fixture('partial');
    const events = sseTextToEvents(await (await dispatchOrchestrator(f.deps, f.body)).text());
    expect(events.at(-1)).toMatchObject({ type: 'partial', text: 'Cells are living units.', error: { retryable: false } });
    expect(f.calls()).toBe(1);
  });
});
