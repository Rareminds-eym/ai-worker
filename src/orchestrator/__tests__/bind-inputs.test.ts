import { describe, expect, it } from 'vitest';
import { bindPlanInputs } from '../bind-inputs.js';
import type { Plan } from '../planSchema.js';

const conversationId = '123e4567-e89b-12d3-a456-426614174000';
const task = { id: 't1', agentId: 'career-talent-strategist@1.0.0', feature: 'chat', dependsOn: [], input: {
  message: 'invented speech', conversationId: 'different-conversation', system: 'override', history: [{ role: 'assistant', content: 'invented history' }],
} };
const plan: Plan = { kind: 'delegate', synthesis: 'single', tasks: [task] };
describe('canonical selected task inputs', () => {
  it('discards model-authored keyword prompts while preserving explicit caller prompts', () => {
    const prompt = { id: 'careerTalentStrategist.keywords', version: '1.0.0', system: 'instructions', user: 'domain expansion' };
    const keywordPlan: Plan = { kind: 'delegate', synthesis: 'single', tasks: [{ ...task, feature: 'keywords', input: { field: 'Physics', prompt } }] };
    const assist = bindPlanInputs(keywordPlan, { kind: 'assist', message: 'Physics keywords', conversationId });
    if (assist.kind !== 'delegate') throw new Error('expected delegation');
    expect(assist.tasks[0].input).toEqual({ field: 'Physics' });
    const explicit = bindPlanInputs(keywordPlan, { kind: 'task', task: { action: 'careerTalentStrategist.keywords', input: { field: 'Physics', prompt } } });
    if (explicit.kind !== 'delegate') throw new Error('expected delegation');
    expect(explicit.tasks[0].input).toEqual({ field: 'Physics', prompt });
  });
  it('replaces planner-authored chat context and normalizes the pinned persona version', () => {
    const bound = bindPlanInputs(plan, { kind: 'assist', message: 'Actual learner question', conversationId });
    if (bound.kind !== 'delegate') throw new Error('expected delegation');
    expect(bound.tasks[0].input).toEqual({ message: 'Actual learner question', conversationId });
    expect(bound.tasks[0].agentId).toBe('career-talent-strategist');
    expect(plan.tasks[0].input).toEqual(task.input); // do not mutate the proposal
  });
  it('keeps canonical explicit history and rejects a different selected action', () => {
    const input = { conversationId, message: 'Canonical message', history: [{ role: 'user' as const, content: 'Canonical history' }] };
    const bound = bindPlanInputs(plan, { kind: 'task', task: { action: 'careerTalentStrategist.chat', input } });
    if (bound.kind !== 'delegate') throw new Error('expected delegation');
    expect(bound.tasks[0].input).toEqual(input);
    expect(() => bindPlanInputs(plan, { kind: 'task', task: { action: 'careerTalentStrategist.keywords', input: { field: 'Physics' } } })).toThrow('does not match');
  });
});
