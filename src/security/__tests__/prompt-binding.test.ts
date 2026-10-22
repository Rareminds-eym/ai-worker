import { describe, expect, it } from 'vitest';
import { hashPlatformPrompt, verifyPlatformPromptBinding, type AssertionClaims } from '../executionAuth.js';
const claims: AssertionClaims = { issuer: 'skillpassport', product: 'skillpassport', audience: 'ai-api', action: 'orchestration.assist', userId: 'u', entitlements: [], issuedAt: 1, expiresAt: 2 };
describe('signed platform instructions', () => {
  it('binds content/version with deterministic ordering and denies unsigned versioned payloads', async () => {
    const prompt = { id: 'action', version: '1', system: 'PRODUCT', user: 'question' };
    const promptHash = await hashPlatformPrompt({ prompt });
    expect(promptHash).toBe(await hashPlatformPrompt({ prompt: { user: 'question', system: 'PRODUCT', version: '1', id: 'action' } }));
    await expect(verifyPlatformPromptBinding({ ...claims, promptHash }, { prompt })).resolves.toBeUndefined();
    await expect(verifyPlatformPromptBinding(claims, { prompt })).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
    await expect(verifyPlatformPromptBinding({ ...claims, promptHash }, { prompt: { ...prompt, version: '2' } })).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
    await expect(verifyPlatformPromptBinding({ ...claims, promptHash }, {})).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
  });
});
