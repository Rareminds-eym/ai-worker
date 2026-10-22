import { describe, expect, it } from 'vitest';
import { requireAppInstructions, requireApprovedAppPromptVersion } from '../platform';

describe('app prompt admission policy', () => {
  const prompt = { id: 'orchestration.assist', version: '1.0.0', system: 'App instructions', user: 'Help' };
  it('checks approved explicit Career versions while keeping frozen legacy turns compatible', () => {
    const input = { kind: 'task', task: { action: 'careerTalentStrategist.chat', input: { system: 'App policy' } } } as any;
    expect(() => requireApprovedAppPromptVersion(input)).not.toThrow();
    expect(() => requireApprovedAppPromptVersion({ ...input, task: { ...input.task, input: { ...input.task.input, systemVersion: '4.0.0' } } })).not.toThrow();
    expect(() => requireApprovedAppPromptVersion({ ...input, task: { ...input.task, input: { ...input.task.input, systemVersion: '5.0.0' } } })).toThrow();
  });
  it('requires matching assisted instructions and a reviewed version', () => {
    const input = { kind: 'assist' as const, message: 'Help', conversationId: 'conversation', prompt };
    expect(() => requireAppInstructions(input)).not.toThrow();
    expect(() => requireApprovedAppPromptVersion(input)).not.toThrow();
    for (const changed of [{ ...prompt, system: '' }, { ...prompt, id: 'other' }, { ...prompt, user: 'Other' }]) {
      expect(() => requireAppInstructions({ ...input, prompt: changed })).toThrow();
    }
    expect(() => requireApprovedAppPromptVersion({ ...input, prompt: { ...prompt, version: '2.0.0' } })).toThrow();
  });
  it.each(['careerTalentStrategist.keywords', 'seniorEducator.suggest', 'seniorEducator.tutor-chat'])('rejects missing/wrong-action/unreviewed prompts for %s', action => {
    const input = { kind: 'task', task: { action, input: { prompt: { ...prompt, id: action } } } } as any;
    expect(() => requireAppInstructions(input)).not.toThrow();
    expect(() => requireApprovedAppPromptVersion(input)).not.toThrow();
    expect(() => requireAppInstructions({ ...input, task: { ...input.task, input: {} } })).toThrow();
    expect(() => requireAppInstructions({ ...input, task: { ...input.task, input: { prompt } } })).toThrow();
    expect(() => requireApprovedAppPromptVersion({ ...input, task: { ...input.task, input: { prompt: { ...prompt, id: action, version: 'unknown' } } } })).toThrow();
  });
});
