import { test, expect } from 'vitest';
import { embedDocCore } from '@/embedding/handlers/doc.js';
import { WorkerError, type Env } from '@/embedding/types.js';

test('local document conversion fails explicitly without dispatching a provider request', async () => {
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => { calls++; throw new Error('Unexpected provider request'); };
  try {
    const env = {
      OPENROUTER_API_KEY: 'test-only',
      RATE_LIMITER: { limit: async () => ({ success: true }) },
    } as unknown as Env;
    const error = await embedDocCore({ mimeType: 'application/pdf', data: btoa('%PDF-test') }, undefined, env, 'test').catch(error=>error);
    expect(error).toBeInstanceOf(WorkerError);
    expect(error.status).toBe(503);
    expect(error.message).toContain('online development profile');
    expect(calls).toBe(0);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
