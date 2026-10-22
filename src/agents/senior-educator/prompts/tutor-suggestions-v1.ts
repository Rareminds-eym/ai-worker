import { PlatformPromptSchema, type TutorSuggestionsInput } from '@rareminds-eym/ai-protocol';
import type { ChatMessage } from '../../../integrations/llm/client.js';
import { WorkerError } from '../../../gateway/errors.js';

/** Generic question-generation contract. Product lesson instructions come from its backend. */
export function buildTutorSuggestionsMessages(input: TutorSuggestionsInput): ChatMessage[] {
  if (input.prompt) {
    const parsed = PlatformPromptSchema.safeParse(input.prompt);
    if (!parsed.success || parsed.data.id !== 'seniorEducator.suggest') throw new WorkerError('INVALID_INPUT', 'Suggestion prompt is malformed or belongs to another action');
    return [...(parsed.data.system ? [{ role: 'system' as const, content: parsed.data.system }] : []), { role: 'user', content: parsed.data.user }];
  }
  return [{ role: 'user', content: `Generate 3-5 learner questions. Return only a JSON array of strings.\nLesson: ${input.lessonTitle}\nModule: ${input.moduleTitle}\nContent: ${input.lessonContent}` }];
}
