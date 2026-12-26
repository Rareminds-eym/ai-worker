import { describe, it, expect } from 'vitest';
import { corePlatforms } from '@/core/configuration.js';
import { POLICY } from '@/config/policy.js';
import { MODELS } from '@/config/models.js';
import { resolveCoreAction } from '@/core/registry.js';
import { CoreRequestSchema } from '@rareminds-eym/ai-protocol';

describe('neutral action registration', () => {
  it('uses the shared service secret while retaining distinct platform issuers and actions', () => {
    const secret = 'test-only-shared-service-secret-at-least-32-characters';
    const platforms = corePlatforms(secret);
    expect(platforms.map(platform => platform.id)).toEqual(['skillpassport', 'lte']);
    for (const platform of platforms) {
      expect(platform.assertionSecret).toBe(secret);
      expect(platform.issuer).toBe(platform.id);
    }
    expect(platforms.find(platform => platform.id === 'lte')!.actions.map(action => action.action)).toEqual(['artifact.evaluate']);
    expect(platforms.find(platform => platform.id === 'skillpassport')!.actions.some(action => action.action === 'artifact.evaluate')).toBe(false);
  });
  it('isolates college assessment actions from the user wallet and pins their shared hosted model', () => {
    const actions = corePlatforms('test-only-server-secret-at-least-32-characters')[0]!.actions.filter(a => a.action.startsWith('assessment.college.'));
    expect(actions.map(a => a.action)).toEqual(['assessment.college.questions', 'assessment.college.analysis', 'assessment.college.tracks']);
    for (const action of actions) {
      expect(action.featureKey).toBe('assessment.college');
      expect(action.billingProfile).toBe('platform_funded');
      expect(action.walletProductId).toBeUndefined();
      expect(action.model.models).toEqual([MODELS.instruction_primary]);
      expect(action.requiresGateway).toBe(true);
    }
    expect(actions.find(a => a.action.endsWith('.analysis'))!.model.maxTokens).toBe(32000);
    const middle = corePlatforms('test-only-server-secret-at-least-32-characters')[0]!.actions.find(a => a.action === 'assessment.middle.report')!;
    expect(middle).toMatchObject({ featureKey: 'assessment.middle', billingProfile: 'platform_funded', model: { models: [MODELS.instruction_primary], maxTokens: 8000 } });
    expect(middle.walletProductId).toBeUndefined();
    const platforms = corePlatforms('test-only-server-secret-at-least-32-characters');
    for (const [action, tokens] of [['assessment.college.tracks', 4001], ['career.keywords', 501]] as const) {
      const request = CoreRequestSchema.parse({ contractVersion: 'core/1', executionAssertion: 'pending', requestId: 'r', operationId: 'o', actor: { actorId: 'user', product: 'skillpassport' },
        action, actionVersion: '1', mode: 'response', input: { sessionId: '123e4567-e89b-42d3-a456-426614174000', prompt: { id: `skillpassport.${action}`, version: '1', system: 'Authorized task' }, message: 'Fixture', generation: { maxOutputTokens: tokens } } });
      expect(() => resolveCoreAction(platforms, request)).toThrow('Requested output exceeds registered policy');
    }
  });
  it('keeps every Facilitator text action on Cloudflare-hosted inference', () => {
    const actions = corePlatforms('test-only-server-secret-at-least-32-characters')[0]!.actions
      .filter(action => action.action.startsWith('facilitator.') && !action.media && !action.embedding);
    expect(actions).toHaveLength(9);
    for (const action of actions) expect(action.model.models.every(model => model.startsWith('@cf/'))).toBe(true);
  });
  it('registers all migrated actions with bounded policies and no persona selectors', () => {
    const actions = corePlatforms('test-only-server-secret-at-least-32-characters').flatMap(p => p.actions);
    expect(actions.map(a => a.action)).toContain('artifact.evaluate');
    expect(actions.find(a => a.action === 'career.chat')?.rateLimitPerMinute).toBe(5);
    for (const action of actions) {
      expect(action.action).not.toMatch(/strategist|educator|persona|navigator/i);
      expect(action.tokenBudget).toBeGreaterThanOrEqual(action.model.maxTokens);
      expect(action.model.timeoutMs).toBeGreaterThan(0);
      expect(action.model.models).toEqual(action.embedding ? [MODELS.embedding_primary] : action.media ? [action.media === 'transcribe' ? MODELS.speech_to_text_primary : MODELS.text_to_speech_primary]
        : action.action === 'artifact.evaluate' ? [MODELS.artifact_evaluation]
        : (action.action.startsWith('assessment.') || action.action.startsWith('facilitator.') && action.action !== 'facilitator.suggestions') ? [MODELS.instruction_primary]
        : [MODELS.reasoning_primary, MODELS.reasoning_secondary]);
      expect(action.billingProfile).toBe(action.action === 'career.chat' || action.action.startsWith('facilitator.') ? 'shared_wallet' : 'platform_funded');
    }
  });
  it('preserves cumulative configured caps for two-pass material and four-part video generation', () => {
    expect(POLICY['material.outline'].budgetCapTokens + POLICY['material.final'].budgetCapTokens).toBe(6000);
    expect(['video.summary', 'video.quotes', 'video.quiz', 'video.flashcards'].reduce((total, action) => total + POLICY[action as keyof typeof POLICY].budgetCapTokens, 0)).toBe(16000);
  });
});
