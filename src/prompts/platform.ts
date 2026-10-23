import { PlatformPromptSchema, PlatformPromptTemplateSchema, utf8Bytes, type PlatformPrompt, type PlatformPromptTemplate } from '@rareminds-eym/ai-protocol';
import type { ChatMessage } from '../integrations/llm/client.js';
import { WorkerError } from '../gateway/errors.js';
import type { OrchestratorRequestInput } from '@rareminds-eym/ai-protocol';

/** Reviewed wire prompt versions. Content is authored and signed by the app. */
export function requireApprovedAppPromptVersion(input: OrchestratorRequestInput): void {
  if (input.kind === 'task' && input.task.action === 'careerTalentStrategist.chat') {
    const version = input.task.input.systemVersion;
    // Unversioned frozen turns remain compatible; their content stays signed.
    if (version !== undefined && !['4.0.0','4.1.0'].includes(version)) throw new WorkerError('INVALID_INPUT', 'The Career app prompt version is not enabled');
    return;
  }
  if (input.kind === 'task' && input.task.action === 'seniorEducator.summarize-video') {
    if (Object.values(input.task.input.prompts).some(prompt => prompt && prompt.version !== '1.0.0')) throw new WorkerError('INVALID_INPUT', 'The video app prompt version is not enabled');
    return;
  }
  if (input.kind === 'task' && input.task.action === 'seniorEducator.generate-material') {
    if (Object.values(input.task.input.prompts).some(prompt => prompt && prompt.version !== '1.0.0')) throw new WorkerError('INVALID_INPUT', 'The material app prompt version is not enabled');
    return;
  }
  const prompt = input.kind === 'assist' ? input.prompt :
    'prompt' in input.task.input ? input.task.input.prompt : undefined;
  if (prompt && prompt.version !== '1.0.0') {
    throw new WorkerError('INVALID_INPUT', 'The app prompt version is not enabled');
  }
}

/** Product instructions are mandatory before orchestrator model work. */
export function requireAppInstructions(input: OrchestratorRequestInput): void {
  if (input.kind === 'assist') {
    if (!input.prompt?.system?.trim() || input.prompt.id !== 'orchestration.assist' || input.prompt.user !== input.message) {
      throw new WorkerError('INVALID_INPUT', 'A canonical app prompt is required for this assisted turn');
    }
    return;
  }
  const { action, input: task } = input.task;
  if (action === 'careerTalentStrategist.chat') {
    if (!task.system?.trim()) throw new WorkerError('INVALID_INPUT', 'App instructions are required for Career chat');
    return;
  }
  if (action === 'seniorEducator.summarize-video') {
    const pack = task.prompts;
    for (const key of ['summary', 'quotes'] as const) {
      if (pack[key].id !== `${action}.${key}` || !pack[key].system?.trim() || !pack[key].user.trim()) throw new WorkerError('INVALID_INPUT', 'Canonical video app prompts are required');
    }
    if ((task.enableQuiz && pack.quiz?.id !== `${action}.quiz`) || (task.enableFlashcards && pack.flashcards?.id !== `${action}.flashcards`)) throw new WorkerError('INVALID_INPUT', 'Canonical optional video templates are required');
    return;
  }
  if (action === 'seniorEducator.generate-material') {
    const pack = task.prompts;
    if (task.lessonPlanConfig?.useTwoPass) {
      if (pack.outline?.id !== `${action}.outline` || pack.final?.id !== `${action}.final` || !pack.outline.user.trim()) throw new WorkerError('INVALID_INPUT', 'Canonical material prompts are required');
    } else if (pack.single?.id !== action || !pack.single.system?.trim() || pack.single.user !== task.message) {
      throw new WorkerError('INVALID_INPUT', 'Canonical material prompt is required');
    }
    return;
  }
  const prompt = task.prompt;
  if (!prompt || prompt.id !== action || !prompt.user.trim() ||
      (action !== 'seniorEducator.suggest' && !prompt.system?.trim())) {
    throw new WorkerError('INVALID_INPUT', 'A canonical app prompt is required for the selected action');
  }
}

export function platformMessages(prompt: PlatformPrompt, expectedId: string): ChatMessage[] {
  const parsed = PlatformPromptSchema.safeParse(prompt);
  if (!parsed.success || parsed.data.id !== expectedId) throw new WorkerError('INVALID_INPUT', 'Platform prompt does not match the selected task');
  return [...(parsed.data.system ? [{ role: 'system' as const, content: parsed.data.system }] : []), { role: 'user', content: parsed.data.user }];
}

/** Insert approved data slots only; model output is not recursively evaluated. */
export function renderPlatformTemplate(template: PlatformPromptTemplate, expectedId: string, slots: Partial<Record<'outline' | 'summary' | 'keyPoints' | 'topics', string>>): ChatMessage[] {
  const parsed = PlatformPromptTemplateSchema.safeParse(template);
  if (!parsed.success || parsed.data.id !== expectedId) throw new WorkerError('INVALID_INPUT', 'Platform template does not match the selected task');
  const user = parsed.data.parts.map(part => {
    if ('text' in part) return part.text;
    if (slots[part.slot] === undefined) throw new WorkerError('INVALID_INPUT', 'Required prompt result is unavailable');
    return slots[part.slot]!;
  }).join('');
  if (user.length > 64000 || utf8Bytes(user) > 128000) throw new WorkerError('INVALID_INPUT', 'Rendered platform template exceeds its limit');
  return [...(parsed.data.system ? [{ role: 'system' as const, content: parsed.data.system }] : []), { role: 'user', content: user }];
}
