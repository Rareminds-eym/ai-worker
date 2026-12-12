import { env } from 'cloudflare:test';
import { expect, it, vi } from 'vitest';
import worker from '@/index.js';
import { doExecutionStore } from '@/services/stores.js';
import type { Env } from '@/env.js';

it('retries failed evidence lookups without losing the row or blocking another message', async () => {
  const store = doExecutionStore(env.EXECUTION_LEDGER.get(env.EXECUTION_LEDGER.idFromName('v1')));
  const executionId = crypto.randomUUID();
  const bad = await store.outboxAppend(executionId, JSON.stringify({ kind: 'wallet-invocation',
    invocationId: crypto.randomUUID(), model: 'model', operationRecordId: crypto.randomUUID(), logCandidate: 'log' }));
  const good = await store.outboxAppend(executionId, JSON.stringify({ kind: 'platform-invocation', stage: 'prepared' }));
  const first = { body: { outboxId: bad, executionId }, ack: vi.fn(), retry: vi.fn() };
  const second = { body: { outboxId: good, executionId }, ack: vi.fn(), retry: vi.fn() };
  const warning = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  try {
    await worker.queue({ messages: [first, second] } as never, {
      EXECUTION_LEDGER: env.EXECUTION_LEDGER,
      AI_GATEWAY_ID: 'gateway', AI: { run: async () => { throw new Error('No inference allowed'); },
        gateway: () => ({ getLog: async () => { throw new Error('Lookup unavailable'); } }) },
    } as unknown as Env);
    expect(first.retry).toHaveBeenCalledWith({ delaySeconds: 30 });
    expect(first.ack).not.toHaveBeenCalled();
    expect(second.ack).toHaveBeenCalledOnce();
    expect((await store.getOutbox(bad))?.delivered).toBe(0);
    expect((await store.getOutbox(good))?.delivered).toBe(1);
  } finally { warning.mockRestore(); }
});
