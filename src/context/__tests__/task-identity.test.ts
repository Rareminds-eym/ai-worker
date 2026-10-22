import { describe, expect, it } from 'vitest';
import { hashContextTask } from '../task-identity.js';

describe('complete context task identity', () => {
  const task = { id: 't1', agentId: 'career-talent-strategist', feature: 'chat', input: { message: 'hi', history: ['old'], resources: [{ kind: 'learner', id: 'a' }] }, dependsOn: [] };
  it('is stable across object key ordering', async () => {
    expect(await hashContextTask('turn', task)).toBe(await hashContextTask('turn', { ...task, input: { resources: task.input.resources, history: ['old'], message: 'hi' } }));
  });
  it('changes with history, resources, task, feature and turn', async () => {
    const original = await hashContextTask('turn', task);
    for (const changed of [
      { ...task, input: { ...task.input, history: ['new'] } },
      { ...task, input: { ...task.input, resources: [{ kind: 'learner', id: 'b' }] } },
      { ...task, id: 't2' }, { ...task, feature: 'keywords' },
      { ...task, input: { field: 'engineering' } },
    ]) expect(await hashContextTask('turn', changed)).not.toBe(original);
    expect(await hashContextTask('other', task)).not.toBe(original);
  });
  it('preserves array order and primitive types', async () => {
    expect(await hashContextTask('t', [1, '1'])).not.toBe(await hashContextTask('t', ['1', 1]));
  });
  it('rejects non-JSON, cyclic, accessor and oversized inputs', async () => {
    const cycle: unknown[] = []; cycle.push(cycle);
    const accessor = Object.defineProperty({}, 'secret', { enumerable: true, get() { throw new Error('must not run'); } });
    for (const invalid of [undefined, NaN, Infinity, 1n, new Date(), cycle, accessor, '界'.repeat(43000), new Array(10001).fill(0)]) {
      await expect(hashContextTask('t', invalid)).rejects.toThrow(/Task identity/);
    }
  });
});
