import { describe, expect, it } from 'vitest';
import { coreBillingRouter } from '@/core/billing-router.js';
import { fakeCredit, fakeStores, fakeTransport } from './fakes.js';
import type { ExecutionDeps } from '@/core/dependencies.js';

describe('core billing policy routing', () => {
  it('preserves platform-funded behavior without touching Career wallets', async () => {
    const stores = fakeStores(), credit = fakeCredit();
    const deps: ExecutionDeps = { execStore: stores.exec, budgetStore: stores.budget, rateStore: stores.rate,
      newExecutionId: () => 'e', nowMs: () => 1,
      credit, transport: fakeTransport([{ text: 'answer', done: true }]) };
    const billing = coreBillingRouter(deps);
    const input = { platform: 'lte', profile: 'platform_funded', userId: 'u', operationId: 'op', executionId: 'e', sessionId: 's', action: 'artifact.evaluate', payloadHash: 'hash' };
    expect(await billing.admit(input)).toMatchObject({ settlement: 'platform-funded' });
    expect(await billing.resume!({ operationRecordId: 'funded:e', settlement: 'platform-funded' })).toMatchObject({ settlement: 'platform-funded' });
    await expect(billing.resume!({ operationRecordId: 'wallet-operation', settlement: 'sso-credit' })).rejects.toMatchObject({ code: 'DEPENDENCY_UNAVAILABLE' });
    await billing.finish('funded:e', 'completed');
    expect(credit.calls.begin).toBe(0); expect(credit.calls.finish).toBe(0);
    await expect(billing.admit({ ...input, profile: 'unconfigured' })).rejects.toMatchObject({ code: 'DEPENDENCY_UNAVAILABLE' });
  });
});
