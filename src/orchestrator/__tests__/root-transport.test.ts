import { describe, expect, it } from 'vitest';
import { rootTransport } from '../root-transport.js';
import type { ModelTransport } from '../../integrations/llm/client.js';
import { cloudflareTransport } from '../../integrations/llm/cloudflareAdapter.js';

describe('root transport admission', () => {
  const messages = [{ role: 'user' as const, content: 'hello' }];
  const policy = { models: ['one'], maxTokens: 50, temperature: 0, timeoutMs: 1000 };
  it('limits hidden provider retries before another physical dispatch', async () => {
    let calls = 0;
    const adapter = cloudflareTransport({ ai: { run: async () => {
      calls++;
      const error = new Error('retryable'); error.name = 'AbortError'; throw error;
    } } });
    const guarded = rootTransport(adapter, { budget: 5000, maxAttempts: 1, deadline: 5000, now: () => 0 });
    await expect(guarded.complete('one', messages, policy)).rejects.toMatchObject({ code: 'BUDGET_EXCEEDED' });
    expect(calls).toBe(1);
  });
  it('shares a conservative budget across planning, persona and failed attempts', async () => {
    let calls = 0;
    const transport: ModelTransport = { complete: async () => { calls++; throw new Error('unavailable'); }, stream: async function* () { calls++; yield { text: 'answer' }; } };
    const guarded = rootTransport(transport, { budget: 300, maxAttempts: 4, deadline: 1000, now: () => 0 });
    await expect(guarded.complete('one', messages, policy)).rejects.toThrow('unavailable');
    await expect(guarded.complete('one', messages, policy)).rejects.toMatchObject({ code: 'BUDGET_EXCEEDED' });
    expect(calls).toBe(1);
  });
  it('bounds attempts and passes only the remaining deadline to the provider', async () => {
    const timeouts: number[] = [];
    const transport: ModelTransport = { complete: async (_model, _messages, passed) => { timeouts.push(passed.timeoutMs); return { text: 'ok', usage: null }; }, stream: async function* () {} };
    let now = 500;
    const guarded = rootTransport(transport, { budget: 5000, maxAttempts: 1, deadline: 700, now: () => now });
    await guarded.complete('one', messages, policy);
    await expect(guarded.complete('two', messages, policy)).rejects.toMatchObject({ code: 'BUDGET_EXCEEDED' });
    now = 701;
    await expect(guarded.complete('two', messages, policy)).rejects.toMatchObject({ code: 'DOWNSTREAM_TIMEOUT' });
    expect(timeouts).toEqual([200]);
  });
  it('counts UTF-8 context bytes and rejects oversize before dispatch', async () => {
    let calls = 0;
    const transport: ModelTransport = { complete: async () => { calls++; return { text: '', usage: null }; }, stream: async function* () {} };
    const guarded = rootTransport(transport, { budget: 200, maxAttempts: 4, deadline: 1000, now: () => 0 });
    await expect(guarded.complete('one', [{ role: 'user', content: '🙂'.repeat(30) }], policy)).rejects.toMatchObject({ code: 'BUDGET_EXCEEDED' });
    expect(calls).toBe(0);
  });
});
