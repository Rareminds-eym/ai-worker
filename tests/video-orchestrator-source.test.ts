import { describe, expect, it, vi } from 'vitest';
import { OrchestratorVideoInputSchema, serializeCanonicalInput } from '@rareminds-eym/ai-protocol';
import { invokeTask } from '../src/orchestrator/invokeAgent';
import { sha256Hex } from '../src/adapters/signing';

const jobId = '11111111-1111-4111-8111-111111111111';
const input = () => OrchestratorVideoInputSchema.parse({ jobId, transcript: 'Source transcript', segments: [], enableQuiz: false, enableFlashcards: false, prompts: {
  summary: { id: 'seniorEducator.summarize-video.summary', version: '1.0.0', system: 'App summary policy', user: 'Source transcript' },
  quotes: { id: 'seniorEducator.summarize-video.quotes', version: '1.0.0', system: 'App quotes policy', user: 'No segments' },
} });
const context = (complete: any, evidence?: any) => ({ transport: { complete, stream: async function* () { throw new Error('bounded action must not stream tokens'); } }, meter: { record() {} }, requestId: 'r', executionId: 'e', evidence });
async function proof() {
  return { evidence: [{ kind: 'video.source', reference: `video-job:${jobId}`, text: 'Authorized source', source: 'skillpassport:ai_video_jobs', revision: await sha256Hex(serializeCanonicalInput(input())) }], sources: ['skillpassport:ai_video_jobs'], missing: [], absent: [], stale: [], invalid: [], gatheredAt: new Date().toISOString() };
}
describe('orchestrator video source proof', () => {
  it('uses the frozen app pack only after matching resource and input hash', async () => {
    const complete = vi.fn(async (_model, messages) => {
      const content = JSON.stringify(messages);
      expect(content).toMatch(/App (summary|quotes) policy/);
      return { text: JSON.stringify(content.includes('App summary policy')
        ? { summary: 'Summary', keyPoints: [], chapters: [], topics: [] }
        : { quotes: [] }), usage: null };
    });
    const result = await invokeTask('senior-educator', 'summarize-video', input(), context(complete, await proof()) as never);
    expect(result).toMatchObject({ kind: 'bounded', resultKind: 'video-summary', data: { summary: 'Summary' } });
    // Quotes remain a separate app-authored pass even when quiz/flashcards are disabled.
    expect(complete).toHaveBeenCalledTimes(2);
  });
  it('does not infer after missing, foreign, or changed-source proof', async () => {
    const complete = vi.fn();
    const source = await proof();
    for (const evidence of [undefined, { ...source, evidence: [{ ...source.evidence[0], reference: 'video-job:other' }] }, { ...source, evidence: [{ ...source.evidence[0], revision: '0'.repeat(64) }] }]) {
      await expect(invokeTask('senior-educator', 'summarize-video', input(), context(complete, evidence) as never)).rejects.toMatchObject({ code: 'FEATURE_ACCESS_DENIED' });
    }
    await expect(invokeTask('senior-educator', 'summarize-video', { ...input(), transcript: 'Changed source' }, context(complete, source) as never)).rejects.toMatchObject({ code: 'FEATURE_ACCESS_DENIED' });
    expect(complete).not.toHaveBeenCalled();
  });
});
