import { describe, expect, it, vi } from 'vitest';
import type { ChatEvent } from '@rareminds-eym/ai-protocol';
import { runAdmittedTask, streamAdmittedTask } from '@/core/admitted-task.js';
import { fakeStores } from '../../../tests/fakes.js';

async function setup() {
  const { exec } = fakeStores();
  await exec.createExecution('e', 1, { userId: 'u', product: 'registered-platform', action: 'task' });
  return { exec, task: { execStore: exec, executionId: 'e', requestId: 'r' } };
}
describe('shared admitted task runner', () => {
  it('runs one known action and rejects a late result after cancellation', async () => {
    const { exec, task } = await setup(); const run = vi.fn(async () => 'result');
    expect(await runAdmittedTask(task, run)).toBe('result');
    expect(run).toHaveBeenCalledTimes(1);
    await expect(runAdmittedTask(task, async () => {
      await exec.transitionTerminal('e', 'cancelled', null, 2); return 'late';
    })).rejects.toMatchObject({ code: 'INVALID_INPUT' });
    await expect(runAdmittedTask(task, run)).rejects.toBeDefined();
    expect(run).toHaveBeenCalledTimes(1);
  });
  it('stops at exactly one terminal event', async () => {
    const { task } = await setup();
    async function* events(): AsyncIterable<ChatEvent> {
      yield { type: 'started', requestId: 'r', executionId: 'e' };
      yield { type: 'completed', executionId: 'e', outcome: 'answered' };
      throw new Error('Must never run beyond terminal');
    }
    const output = [];
    for await (const event of streamAdmittedTask(task, events())) output.push(event);
    expect(output.map(item => item.type)).toEqual(['started', 'completed']);
  });
  it('fails a stream that ends without a terminal event', async () => {
    const { task } = await setup();
    async function* events(): AsyncIterable<ChatEvent> { yield { type: 'delta', sequence: 0, text: 'partial' }; }
    const output = [];
    for await (const event of streamAdmittedTask(task, events())) output.push(event);
    expect(output.map(item => item.type)).toEqual(['delta', 'failed']);
  });
  it('closes its source when cancellation happens during generation', async () => {
    const { exec, task } = await setup(); let closed = false;
    async function* events(): AsyncIterable<ChatEvent> {
      try {
        yield { type: 'started', requestId: 'r', executionId: 'e' };
        await exec.transitionTerminal('e', 'cancelled', null, 2);
        yield { type: 'delta', sequence: 0, text: 'late' };
      } finally { closed = true; }
    }
    const output = [];
    for await (const event of streamAdmittedTask(task, events())) output.push(event);
    expect(output.map(item => item.type)).toEqual(['started', 'failed']);
    expect(closed).toBe(true);
  });
});
