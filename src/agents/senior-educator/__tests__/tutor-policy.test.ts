import { describe, expect, it } from 'vitest';
import { getTutorConversationPhase, getTutorPhaseParameters } from '../tutor-policy.js';
describe('worker tutor spend policy', () => {
  it('retains phase boundary and maximum output policy independently of product wording', () => {
    expect([0, 1, 4, 5, 12].map(getTutorConversationPhase)).toEqual(['opening', 'exploring', 'exploring', 'deep_dive', 'deep_dive']);
    expect(getTutorPhaseParameters('opening')).toMatchObject({ maxTokens: 150, temperature: 0.8 });
    expect(getTutorPhaseParameters('deep_dive')).toMatchObject({ maxTokens: 500, temperature: 0.6 });
    getTutorPhaseParameters('opening').maxTokens = 99999;
    expect(getTutorPhaseParameters('opening').maxTokens).toBe(150);
  });
});
