import { describe, expect, it } from 'vitest';
import { platformMessages, renderPlatformTemplate } from '../platform';

describe('platform prompt rendering', () => {
  it('validates action identity and renders optional system instructions', () => {
    const prompt = { id: 'action', version: '1.0.0', system: 'App policy', user: 'Question' };
    expect(platformMessages(prompt, 'action')).toEqual([{ role: 'system', content: 'App policy' }, { role: 'user', content: 'Question' }]);
    expect(platformMessages({ ...prompt, system: undefined }, 'action')).toEqual([{ role: 'user', content: 'Question' }]);
    expect(() => platformMessages(prompt, 'wrong')).toThrow();
  });
  it('renders only supplied slots without recursively evaluating result data', () => {
    const template = { id: 'action', version: '1.0.0', parts: [{ text: 'Outline: ' }, { slot: 'outline' as const }] };
    expect(renderPlatformTemplate(template, 'action', { outline: '{{summary}}' })).toEqual([{ role: 'user', content: 'Outline: {{summary}}' }]);
    expect(() => renderPlatformTemplate(template, 'action', {})).toThrow();
    expect(() => renderPlatformTemplate(template, 'wrong', { outline: 'text' })).toThrow();
    expect(() => renderPlatformTemplate(template, 'action', { outline: 'x'.repeat(64001) })).toThrow();
  });
});
