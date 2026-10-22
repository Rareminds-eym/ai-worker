import { describe, expect, it } from 'vitest';
import { lookupKnowledge, resolveKnowledgeLink } from '../src/knowledge/lookup.js';
const now = Date.parse('2026-10-21T12:00:00.000Z');
describe('reviewed product knowledge lookup', () => {
  it('returns source-verified relative learner routes and pinned content identity', () => {
    const result = lookupKnowledge('skillpassport', 'learner', 'Where are my courses?', now);
    expect(result.kind).toBe('ready');
    expect(result.hash).toMatch(/^[a-f0-9]{64}$/);
    expect(resolveKnowledgeLink(result, 'learning')).toBe('/learner/my-learning');
  });
  it('bounds relevance, entry count and payload size', () => {
    const result = lookupKnowledge('skillpassport', 'learner', 'courses learning assignments class career guidance', now);
    expect(result.entries.length).toBeLessThanOrEqual(3);
    expect(new TextEncoder().encode(result.payload).byteLength).toBeLessThanOrEqual(6000);
  });
  it('respects a smaller remaining byte budget and rejects invalid budgets', () => {
    for (const budget of [1, 100, 1000, 6000, 100000]) {
      const result = lookupKnowledge('skillpassport', 'learner', 'courses learning assignments class career guidance', now, budget);
      expect(new TextEncoder().encode(result.payload).byteLength).toBeLessThanOrEqual(Math.min(budget, 6000));
    }
    for (const budget of [0, -1, NaN, Infinity, 1.5]) {
      expect(lookupKnowledge('skillpassport', 'learner', 'courses', now, budget).kind).toBe('missing');
    }
  });
  it.each([['lte','learner'],['unknown','learner'],['skillpassport','educator']])('isolates product/audience %s/%s', (product, audience) => {
    expect(lookupKnowledge(product,audience,'courses',now).entries).toEqual([]);
  });
  it('does not fabricate stale/missing facts or links', () => {
    const stale = lookupKnowledge('skillpassport','learner','courses',now + 8*86400000);
    expect(stale.kind).toBe('stale'); expect(stale.entries).toEqual([]);
    expect(resolveKnowledgeLink(stale,'learning')).toBeNull();
    expect(resolveKnowledgeLink(lookupKnowledge('skillpassport','learner','courses',now),'made-up')).toBeNull();
    expect(lookupKnowledge('skillpassport','learner','unrelatedzz',now).kind).toBe('missing');
  });
});
