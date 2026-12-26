import type { ModelPolicy } from '@/integrations/llm/client.js';
import { MODELS } from '@/config/models.js';

/** Trusted action limits. Product prompts and workflow decisions stay in platform backends. */
export interface ActionPolicy {
  models: string[]; maxOutputTokens: number; temperature: number; timeoutMs: number;
  budgetCapTokens: number; rateLimitPerMin: number;
  responseFormat?: 'json_object';
}
function policy(tokens: number, budget: number, temperature: number, rate = 30, timeout = 60000): ActionPolicy {
  return { models: [MODELS.reasoning_primary, MODELS.reasoning_secondary], maxOutputTokens: tokens, budgetCapTokens: budget, temperature, rateLimitPerMin: rate, timeoutMs: timeout };
}
function instruction(tokens: number, budget: number, temperature: number, rate = 30, timeout = 60000): ActionPolicy {
  return { ...policy(tokens, budget, temperature, rate, timeout), models: [MODELS.instruction_primary] };
}
export const POLICY = {
  'assessment.middle.report': instruction(8000, 128000, 0.1, 10, 120000),
  'assessment.college.questions': instruction(8192, 64000, 0.7, 10, 120000),
  'assessment.college.analysis': instruction(32000, 128000, 0.1, 5, 120000),
  'assessment.college.tracks': instruction(4000, 64000, 0.1, 10, 120000),
  'facilitator.chat': instruction(2400, 24000, 0.7),
  // Keep below the platform's 120s generation deadline, including remote
  // binding setup and time to the first streamed byte.
  'facilitator.voice_chat': instruction(1600, 16000, 0.7, 30, 90000),
  'facilitator.select_mode': instruction(100, 8000, 0, 30, 15000),
  'facilitator.compress_evidence': instruction(2200, 48000, 0, 30, 120000),
  'facilitator.worksheet': instruction(8000, 48000, 0.7, 10, 120000),
  'facilitator.lesson_plan': instruction(5000, 48000, 0.7, 10, 120000),
  'facilitator.material_outline': instruction(800, 32000, 0.7, 10, 120000),
  'facilitator.title': instruction(60, 8000, 0.5),
  'career.chat': policy(500, 4000, 0.7, 5),
  'career.keywords': policy(500, 2000, 0.3, 60),
  'facilitator.suggestions': policy(500, 3000, 0.7),
  'tutor.chat.opening': policy(150, 4000, 0.8, 60),
  'tutor.chat.exploring': policy(300, 4000, 0.7, 60),
  'tutor.chat.deep_dive': policy(500, 4000, 0.6, 60),
  'material.generate.opening': policy(2000, 6000, 0.8, 30, 300000),
  'material.generate.exploring': policy(2000, 6000, 0.7, 30, 300000),
  'material.generate.deep_dive': policy(2000, 6000, 0.6, 30, 300000),
  'material.outline': policy(800, 2000, 0.7, 30, 300000),
  'material.final': policy(2000, 4000, 0.7, 30, 300000),
  'video.summary': policy(4000, 6000, 0.3, 30, 300000),
  'video.quotes': policy(2000, 3000, 0.3, 30, 300000),
  'video.quiz': policy(3000, 3500, 0.3, 30, 300000),
  'video.flashcards': policy(3000, 3500, 0.3, 30, 300000),
  'artifact.evaluate': { ...policy(4096, 64000, 0.2, 10, 30000), models: [MODELS.artifact_evaluation], responseFormat: 'json_object' },
  'core.orchestration': policy(1000, 48000, 0.3),
} satisfies Record<string, ActionPolicy>;
export function modelPolicy(value: ActionPolicy): ModelPolicy {
  return { models: value.models, maxTokens: value.maxOutputTokens, temperature: value.temperature, timeoutMs: value.timeoutMs,
    ...(value.responseFormat ? { responseFormat: value.responseFormat } : {}) };
}
