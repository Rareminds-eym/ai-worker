import { describe, it, expect } from 'vitest';
import { corePlatforms } from '@/core/configuration.js';
import { POLICY } from '@/config/policy.js';
import { MODELS } from '@/config/models.js';

describe('neutral action registration', () => {
  it('keeps every Facilitator text action on Cloudflare-hosted inference', () => {
    const actions = corePlatforms('test-only-server-secret-at-least-32-characters')[0]!.actions
      .filter(action => action.action.startsWith('facilitator.') && !action.media && !action.embedding);
    expect(actions).toHaveLength(9);
    for (const action of actions) expect(action.model.models.every(model => model.startsWith('@cf/'))).toBe(true);
  });
  it('registers all migrated actions with bounded policies and no persona selectors', () => {
    const actions = corePlatforms('test-only-server-secret-at-least-32-characters', 'another-test-only-server-secret-32-characters').flatMap(p => p.actions);
    expect(actions.map(a => a.action)).toContain('artifact.evaluate');
    expect(actions.find(a => a.action === 'career.chat')?.rateLimitPerMinute).toBe(5);
    for (const action of actions) {
      expect(action.action).not.toMatch(/strategist|educator|persona|navigator/i);
      expect(action.tokenBudget).toBeGreaterThanOrEqual(action.model.maxTokens);
      expect(action.model.timeoutMs).toBeGreaterThan(0);
      expect(action.model.models).toEqual(action.embedding ? [MODELS.embedding_primary] : action.media ? [action.media === 'transcribe' ? MODELS.speech_to_text_primary : MODELS.text_to_speech_primary]
        : action.action.startsWith('facilitator.') && action.action !== 'facilitator.suggestions' ? [MODELS.instruction_primary]
        : [MODELS.reasoning_primary, MODELS.reasoning_secondary]);
      expect(action.billingProfile).toBe(action.action === 'career.chat' || action.action.startsWith('facilitator.') ? 'shared_wallet' : 'platform_funded');
    }
  });
  it('preserves cumulative configured caps for two-pass material and four-part video generation', () => {
    expect(POLICY['material.outline'].budgetCapTokens + POLICY['material.final'].budgetCapTokens).toBe(6000);
    expect(['video.summary', 'video.quotes', 'video.quiz', 'video.flashcards'].reduce((total, action) => total + POLICY[action as keyof typeof POLICY].budgetCapTokens, 0)).toBe(16000);
  });
});
