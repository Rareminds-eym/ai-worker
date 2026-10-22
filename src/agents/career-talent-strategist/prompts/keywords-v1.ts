import { PlatformPromptSchema, type PlatformPrompt } from '@rareminds-eym/ai-protocol';
import { WorkerError } from '../../../gateway/errors.js';

/** Generic keyword output contract; product expansion wording is supplied by its backend. */
export const KEYWORDS_SYSTEM = 'Generate relevant domain keywords. Return ONLY a comma-separated list, no explanations.';

export function buildKeywordsMessages(field: string, prompt?: PlatformPrompt): Array<{ role: 'system' | 'user'; content: string }> {
  if (prompt) {
    const parsed = PlatformPromptSchema.safeParse(prompt);
    if (!parsed.success || parsed.data.id !== 'careerTalentStrategist.keywords' || typeof parsed.data.system !== 'string') {
      throw new WorkerError('INVALID_INPUT', 'Keyword prompt is malformed or belongs to another action');
    }
    return [{ role: 'system', content: parsed.data.system }, { role: 'user', content: parsed.data.user }];
  }
  return [{ role: 'system', content: KEYWORDS_SYSTEM }, { role: 'user', content: `Field of Study: "${field.trim()}"` }];
}
