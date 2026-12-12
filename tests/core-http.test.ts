import { describe, it, expect, vi } from 'vitest';
import { handleCoreHttp } from '@/core/http.js';

describe('core HTTP transport', () => {
  it('passes JSON to the same governed dispatcher', async () => {
    const dispatch = vi.fn(async () => new Response('denied', { status: 401 }));
    const response = await handleCoreHttp(new Request('https://core/v1/ai/execute', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"action":"test"}' }), dispatch);
    expect(dispatch).toHaveBeenCalledWith({ action: 'test' });
    expect(response.status).toBe(401);
  });
  it.each([
    ['text/plain', '{}', 415],
    ['application/json', '{', 400],
    ['application/json', 'x'.repeat(1024 * 1024 + 1), 413],
  ])('rejects invalid or oversized input before dispatch (%s)', async (type, body, status) => {
    const dispatch = vi.fn();
    const response = await handleCoreHttp(new Request('https://core/v1/ai/execute', { method: 'POST', headers: { 'content-type': type }, body }), dispatch);
    expect(response.status).toBe(status);
    expect(dispatch).not.toHaveBeenCalled();
  });
});
