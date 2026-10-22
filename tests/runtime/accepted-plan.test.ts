import { env } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
describe('accepted plan SQLite retention', () => {
  it('keeps first-writer identity and erases only expired private payloads', async () => {
    const stub = env.EXECUTION_LEDGER.get(env.EXECUTION_LEDGER.idFromName('accepted-plan-retention'));
    const value = JSON.stringify({ kind: 'accepted', inputHash: 'a'.repeat(64), expiresAt: 2000, plan: { kind: 'clarify', question: 'PRIVATE PROMPT' } });
    expect(await stub.putPlan('op', 'exec', '1', 'orchestrator.v2', value, 1000)).toBe(true);
    expect(await stub.putPlan('op', 'other-exec', '1', 'orchestrator.v2', 'overwrite', 1001)).toBe(false);
    await stub.putPlan('legacy', 'exec2', '1', 'other-feature', 'legacy-revision', 1000);
    expect(await stub.expireAcceptedPlans(1999, 25)).toBe(0);
    expect(await stub.expireAcceptedPlans(2000, 25)).toBe(1);
    const expired = await stub.getPlan('op');
    expect(expired?.input_revision).not.toContain('PRIVATE PROMPT');
    expect(JSON.parse(expired!.input_revision)).toEqual({ kind: 'expired', inputHash: 'a'.repeat(64) });
    expect((await stub.getPlan('legacy'))?.input_revision).toBe('legacy-revision');
    expect(await stub.expireAcceptedPlans(3000, 25)).toBe(0);
  });
});
