import { describe, expect, it } from 'vitest';
import { knowledgeAudience } from '../audience.js';
import { signAssertion, verifyAssertion, type AssertionClaims } from '../../security/executionAuth.js';

const claims: AssertionClaims = { issuer: 'skillpassport', product: 'skillpassport', audience: 'ai-api', action: 'orchestrator.assist', userId: 'u', entitlements: ['career_ai'], issuedAt: 1000, expiresAt: 61000 };
const secret = 'test-knowledge-assertion-secret-000000';
describe('verified knowledge audience', () => {
  it('uses signed learner role only, not entitlement or product alone', async () => {
    const signed = await signAssertion(secret, { ...claims, roles: ['learner'] });
    const verified = await verifyAssertion(secret, signed, { audience: 'ai-api', nowMs: 2000 });
    expect(knowledgeAudience(verified)).toBe('learner');
    for (const roles of [undefined, [], ['educator'], ['admin'], ['student']]) {
      expect(knowledgeAudience({ ...claims, roles })).toBeNull();
    }
    expect(knowledgeAudience({ ...claims, issuer: 'lte', roles: ['learner'] })).toBeNull();
    expect(knowledgeAudience({ ...claims, product: 'lte', roles: ['learner'] })).toBeNull();
  });
  it('rejects malformed signed roles before audience selection', async () => {
    for (const roles of ['learner', [1], ['Learner'], new Array(17).fill('learner')]) {
      const signed = await signAssertion(secret, { ...claims, roles } as AssertionClaims);
      await expect(verifyAssertion(secret, signed, { audience: 'ai-api', nowMs: 2000 })).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
    }
  });
});
