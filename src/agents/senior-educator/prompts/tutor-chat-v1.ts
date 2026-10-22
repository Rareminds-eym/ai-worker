import { PlatformPromptSchema, type PlatformPrompt, type TutorChatHistoryItem, type TutorCourseContext } from '@rareminds-eym/ai-protocol';
import type { ChatMessage } from '../../../integrations/llm/client.js';
import { WorkerError } from '../../../gateway/errors.js';
import { formatTutorCourseContext } from '../course-context.js';
import type { TutorConversationPhase } from '../tutor-policy.js';
export { formatTutorCourseContext } from '../course-context.js';
export { getTutorConversationPhase, getTutorPhaseParameters } from '../tutor-policy.js';

/** Generic tutor identity only. Platform phase wording belongs to its backend. */
export function buildTutorSystemPrompt(course: TutorCourseContext, _phase: TutorConversationPhase, _userRole = 'learner'): string {
  return `You are a course tutor. Explain the supplied material clearly. State when evidence is insufficient.\n\n${formatTutorCourseContext(course)}`;
}
export interface TutorChatMessagesInput {
  course: TutorCourseContext;
  phase: TutorConversationPhase;
  userRole?: string;
  history: TutorChatHistoryItem[];
  message: string;
  prompt?: PlatformPrompt;
}
export function buildTutorChatMessages(input: TutorChatMessagesInput): ChatMessage[] {
  let system = buildTutorSystemPrompt(input.course, input.phase, input.userRole);
  if (input.prompt) {
    const parsed = PlatformPromptSchema.safeParse(input.prompt);
    if (!parsed.success || parsed.data.id !== 'seniorEducator.tutor-chat' || !parsed.data.system || parsed.data.user !== input.message) {
      throw new WorkerError('INVALID_INPUT', 'Tutor prompt is malformed or does not match this action and message');
    }
    system = parsed.data.system;
  }
  return [{ role: 'system', content: system }, ...input.history.slice(-6).map(item => ({ role: item.role, content: item.content })), { role: 'user', content: input.message }];
}
