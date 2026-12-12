import {describe, it, expect} from 'vitest';
import {rpcBoundary} from '@/gateway/rpcBoundary.js';
import {WorkerError} from '@/gateway/errors.js';

describe('Career RPC denial serialization', () => {
  it.each(['AI_REQUEST_IN_PROGRESS', 'AI_CREDITS_PENDING', 'AI_CREDITS_EXHAUSTED'] as const)('returns %s without throwing across RPC', async code => {
    const response = await rpcBoundary(async () => {throw new WorkerError(code, 'expected denial');});
    expect(response.status).toBe(429);
    expect(await response.json()).toMatchObject({success: false, error: {code}});
  });
  it('preserves successful response streams', async () => {
    const response = new Response('data: done\n\n', {headers: {'Content-Type':'text/event-stream'}});
    expect(await rpcBoundary(async () => response)).toBe(response);
  });
});
