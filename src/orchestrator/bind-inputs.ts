import { KeywordsInputSchema, type OrchestratorRequestInput, type OrchestratorTask } from '@rareminds-eym/ai-protocol';
import type { Plan } from './planSchema.js';
import { resolveAgentId } from './planValidator.js';
import { WorkerError } from '../gateway/errors.js';

export function explicitTaskRoute(action: OrchestratorTask['action']) {
  switch (action) {
    case 'careerTalentStrategist.chat': return { agentId: 'career-talent-strategist', feature: 'chat' };
    case 'careerTalentStrategist.keywords': return { agentId: 'career-talent-strategist', feature: 'keywords' };
    case 'seniorEducator.suggest': return { agentId: 'senior-educator', feature: 'suggest' };
    case 'seniorEducator.summarize-video': return { agentId: 'senior-educator', feature: 'summarize-video' };
    case 'seniorEducator.generate-material': return { agentId: 'senior-educator', feature: 'generate-material' };
    case 'seniorEducator.tutor-chat': return { agentId: 'senior-educator', feature: 'tutor-chat' };
  }
}

/** After plan validation, bind execution input to the already-parsed caller request. */
export function bindPlanInputs(plan: Plan, input: OrchestratorRequestInput): Plan {
  if (plan.kind !== 'delegate') return plan;
  return { ...plan, tasks: plan.tasks.map(task => {
    const agentId = resolveAgentId(task.agentId);
    if (input.kind === 'task') {
      const expected = explicitTaskRoute(input.task.action);
      if (agentId !== expected.agentId || task.feature !== expected.feature) {
        throw new WorkerError('INVALID_INPUT', 'Selected task does not match the requested action');
      }
      return { ...task, agentId, input: input.task.input };
    }
    if (agentId === 'career-talent-strategist' && task.feature === 'chat') {
      // The planner selects the task, never authors learner speech, history or IDs.
      return { ...task, agentId, input: { conversationId: input.conversationId, message: input.message, ...(input.history ? { history: input.history } : {}) } };
    }
    if (agentId === 'career-talent-strategist' && task.feature === 'keywords') {
      const parsed = KeywordsInputSchema.safeParse(task.input);
      if (!parsed.success) throw new WorkerError('INVALID_INPUT', 'Keyword task input failed validation');
      // A model may extract the field, but cannot supply platform instructions.
      return { ...task, agentId, input: { field: parsed.data.field } };
    }
    return { ...task, agentId };
  }) };
}
