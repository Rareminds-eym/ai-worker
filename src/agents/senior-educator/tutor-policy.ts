/** Worker-enforced conversation spend policy; product prose cannot change it. */
export type TutorConversationPhase = 'opening' | 'exploring' | 'deep_dive';
export function getTutorConversationPhase(messageCount: number): TutorConversationPhase {
  if (messageCount === 0) return 'opening';
  return messageCount <= 4 ? 'exploring' : 'deep_dive';
}
export function getTutorPhaseParameters(phase: TutorConversationPhase) {
  const parameters = {
    opening: { maxTokens: 150, temperature: 0.8, verbosity: 'low' },
    exploring: { maxTokens: 300, temperature: 0.7, verbosity: 'medium' },
    deep_dive: { maxTokens: 500, temperature: 0.6, verbosity: 'high' },
  };
  return parameters[phase];
}
