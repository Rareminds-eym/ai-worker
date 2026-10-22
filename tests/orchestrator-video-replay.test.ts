import { afterEach, describe, expect, it, vi } from 'vitest';
import { dispatchOrchestrator } from '../src/gateway/dispatchOrchestrator';
import { hashPlatformPrompt, signAssertion } from '../src/security/executionAuth';
import { serializeCanonicalInput, OrchestratorVideoInputSchema } from '@rareminds-eym/ai-protocol';
import { sha256Hex } from '../src/adapters/signing';
import { fakeStores, sseTextToEvents } from './fakes';
const id = '11111111-1111-4111-8111-111111111111';
afterEach(() => vi.unstubAllGlobals());
async function fixture() {
  const stores = fakeStores();
  const secret = 'video-replay-secret-at-least-32-characters';
  const input = OrchestratorVideoInputSchema.parse({ jobId: id, transcript: 'Source', segments: [], enableQuiz: false, enableFlashcards: false, prompts: {
    summary: { id: 'seniorEducator.summarize-video.summary', version: '1.0.0', system: 'App summary policy', user: 'Source' },
    quotes: { id: 'seniorEducator.summarize-video.quotes', version: '1.0.0', system: 'App quotes policy', user: 'Source' },
  } });
  let denied = false;
  const read = vi.fn(async () => denied ? new Response('', { status: 403 }) : Response.json({ success: true, data: {
    evidence: [{ kind: 'video.source', reference: `video-job:${id}`, text: 'Authorized source', source: 'skillpassport:ai_video_jobs', revision: await sha256Hex(serializeCanonicalInput(input)), gatheredAt: new Date(1000).toISOString() }],
    sources: ['skillpassport:ai_video_jobs'], missing: [], absent: [], stale: [], invalid: [], gatheredAt: new Date(1000).toISOString(),
  } }));
  vi.stubGlobal('fetch', read);
  const complete = vi.fn(async (_model, messages) => ({ text: JSON.stringify(JSON.stringify(messages).includes('App summary policy') ? { summary: 'Confirmed summary' } : { quotes: [] }), usage: null }));
  const assertion = await signAssertion(secret, { issuer: 'skillpassport', audience: 'ai-api', action: 'orchestration.assist', product: 'skillpassport', userId: 'owner', entitlements: ['career_ai'], issuedAt: 900, expiresAt: 60000, promptHash: await hashPlatformPrompt({ prompts: input.prompts }) });
  const body = { contractVersion: '1', requestId: 'r', operationId: id, executionAssertion: assertion, actor: { actorId: 'owner', product: 'skillpassport' }, input: { kind: 'task', task: { action: 'seniorEducator.summarize-video', input } } };
  const deps = { execStore: stores.exec, budgetStore: stores.budget, rateStore: stores.rate, transport: { complete, stream: async function* () {} }, assertSecret: secret, nowMs: () => 1000, newExecutionId: () => 'video-exec', traceId: () => 'trace', evidenceEnv: { SKILLPASSPORT_URL: 'http://127.0.0.1:8788', EVIDENCE_SHARED_SECRET: 'evidence-test-secret-at-least-32-characters' } };
  return { body, deps, stores, complete, read, deny: () => { denied = true; } };
}
describe('confirmed video result recovery', () => {
  it('persists completed output and replays it without new inference or settlement', async () => {
    const f = await fixture();
    const initial = sseTextToEvents(await (await dispatchOrchestrator(f.deps, f.body)).text());
    expect(initial.at(-1)).toMatchObject({ type: 'completed' });
    expect((await f.stores.exec.getExecution('video-exec'))?.result).toContain('video-replay-v1');
    const replay = sseTextToEvents(await (await dispatchOrchestrator(f.deps, { ...f.body, replayOnly: true })).text());
    expect(replay[0]).toMatchObject({ type: 'result', result: { kind: 'video-summary', data: { summary: 'Confirmed summary' } } });
    expect(f.complete).toHaveBeenCalledTimes(2);
    expect(f.read).toHaveBeenCalledTimes(2);
    f.deny();
    await expect(dispatchOrchestrator(f.deps, { ...f.body, replayOnly: true })).rejects.toMatchObject({ code: 'FEATURE_ACCESS_DENIED' });
    expect(f.complete).toHaveBeenCalledTimes(2);
  });
  it('cannot create a root or start inference from a recovery-only request', async () => {
    const f = await fixture();
    await expect(dispatchOrchestrator(f.deps, { ...f.body, replayOnly: true })).rejects.toMatchObject({ code: 'AI_REQUEST_IN_PROGRESS' });
    expect(await f.stores.exec.getExecution('video-exec')).toBeNull();
    expect(f.complete).not.toHaveBeenCalled();
    expect(f.read).not.toHaveBeenCalled();
  });
});
