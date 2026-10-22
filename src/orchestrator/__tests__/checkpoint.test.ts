import { describe, expect, it } from 'vitest';
import { checkpointPlan } from '../checkpoint.js';
import { fakeStores } from '../../../tests/fakes.js';
describe('accepted plan checkpoint', () => {
  it('freezes the first accepted plan and rejects changed input or expired replay', async () => {
    const { exec } = fakeStores();
    const plan = { kind: 'clarify' as const, question: 'Which field?' };
    expect(await checkpointPlan(exec, 'op', 'exec', 'a'.repeat(64), plan, 1000)).toEqual(plan);
    expect(await checkpointPlan(exec, 'op', 'exec', 'a'.repeat(64), { kind: 'unsupported', reason: 'new proposal' }, 2000)).toEqual(plan);
    await expect(checkpointPlan(exec, 'op', 'exec', 'b'.repeat(64), plan, 2000)).rejects.toMatchObject({ code: 'IDEMPOTENCY_CONFLICT' });
    await expect(checkpointPlan(exec, 'op', 'exec', 'a'.repeat(64), plan, 601001)).rejects.toMatchObject({ code: 'DEPENDENCY_UNAVAILABLE' });
  });
  it('fails closed when storage is unavailable', async () => {
    const { exec } = fakeStores();
    exec.putPlan = async () => { throw new Error('storage offline'); };
    await expect(checkpointPlan(exec, 'op', 'exec', 'a'.repeat(64), { kind: 'unsupported', reason: 'no action' }, 1000)).rejects.toMatchObject({ code: 'DEPENDENCY_UNAVAILABLE' });
  });
});
