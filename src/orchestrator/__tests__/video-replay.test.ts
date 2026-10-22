import { describe, expect, it } from 'vitest';
import { decodeVideoReplay, encodeVideoReplay } from '../video-replay';
describe('bounded durable video result receipt', () => {
  it('retains a typed result for one day and rejects expired or malformed receipts', () => {
    const result = { kind: 'video-summary' as const, data: { summary: 'Confirmed', keyPoints: [], chapters: [], topics: [], quotes: [], quiz: [], flashcards: [] } };
    const receipt = encodeVideoReplay(result, 1000);
    expect(decodeVideoReplay(receipt, 1001)).toEqual(result);
    expect(decodeVideoReplay(receipt, 86401000)).toBeNull();
    for (const invalid of [null, 'completed', '{broken', JSON.stringify({ kind: 'video-replay-v1', expiresAt: 9000, result: { kind: 'keywords', data: { keywords: ['bad'] } } })]) {
      expect(decodeVideoReplay(invalid, 1000)).toBeNull();
    }
  });
});
