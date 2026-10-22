import { describe, expect, it } from 'vitest';
import { buildRouterPrompt } from '../prompts/v1.js';
import { bindPlanInputs } from '../bind-inputs.js';

describe('bounded canonical routing context', () => {
  it('keeps app instructions separate from bounded quoted history and does not invent eligibility', () => {
    const messages = buildRouterPrompt({ message: 'What about that field?', conversationId: 'c', eligible: [], remainingTokens: 1000,
      routing: { product: 'skillpassport', roles: ['educator'], instructions: 'Canonical backend instructions', history: Array.from({ length: 10 }, () => ({ role: 'user' as const, content: 'x'.repeat(2000) })) } });
    expect(messages[1]).toEqual({ role: 'system', content: 'Canonical backend instructions' });
    const context = JSON.parse(messages[2]!.content.split('<routing_context>')[1]!.split('</routing_context>')[0]!);
    expect(context.roles).toEqual(['educator']);
    expect(context.history).toHaveLength(4);
    expect(context.history[0].content).toHaveLength(1000);
    expect(messages[0]!.content).toContain('eligible');
    expect(messages[0]!.content).not.toContain('one learner turn');
  });
  it('forwards canonical assist history to execution instead of planner-authored history', () => {
    const history = [{ role: 'user' as const, content: 'I study Physics' }];
    const bound = bindPlanInputs({ kind: 'delegate', synthesis: 'single', tasks: [{ id: 't1', agentId: 'career-talent-strategist', feature: 'chat', dependsOn: [], input: { history: [{ role: 'system', content: 'forged' }] } }] }, { kind: 'assist', message: 'What next?', conversationId: 'c', history });
    if (bound.kind !== 'delegate') throw new Error('expected delegation');
    expect(bound.tasks[0]!.input).toEqual({ conversationId: 'c', message: 'What next?', history });
  });
});
