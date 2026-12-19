import { MODELS } from '@/config/models.js';
import { POLICY, modelPolicy } from "@/config/policy.js";
import type { CorePlatform } from "@/core/registry.js";
import { z } from "zod";
import { ArtifactEvaluationOutputSchema } from "@rareminds-eym/ai-protocol";
import { EmbeddingOutputSchema } from '@/core/embedding.js';

const SKILLPASSPORT_PRODUCT_ID = '912d5049-e195-46e9-a319-49e3502bf7e7';

/** Explicit initial registration; new platforms supply their own policies/adapters. */
export function corePlatforms(secret: string, lteSecret = ""): CorePlatform[] {
  const policy = POLICY["career.chat"]!;
  const actions: CorePlatform['actions'][number][] = [];
  {
    const value = POLICY['assessment.middle.report'];
    actions.push({ action: 'assessment.middle.report', version: '1', mode: 'response', featureKey: 'assessment.middle',
      promptId: 'skillpassport.assessment.middle.report', promptVersion: '1', billingProfile: 'platform_funded',
      maxInputChars: 200000, tokenBudget: value.budgetCapTokens, rateLimitPerMinute: value.rateLimitPerMin, model: modelPolicy(value) });
  }
  for (const key of ['assessment.college.questions', 'assessment.college.analysis', 'assessment.college.tracks'] as const) {
    const value = POLICY[key];
    actions.push({ action: key, version: '1', mode: 'response', featureKey: 'assessment.college',
      promptId: `skillpassport.${key}`, promptVersion: '1', billingProfile: 'platform_funded',
      maxInputChars: 200000, tokenBudget: value.budgetCapTokens, rateLimitPerMinute: value.rateLimitPerMin,
      model: modelPolicy(value) });
  }
  actions.push({action:'facilitator.voice_embedding',embedding:true,version:'1',mode:'response',featureKey:'career_ai',
    promptId:'skillpassport.facilitator.voice_embedding',promptVersion:'1',billingProfile:'shared_wallet',walletProductId:SKILLPASSPORT_PRODUCT_ID,
    maxInputChars:9000,tokenBudget:4096,rateLimitPerMinute:10,
    model:{models:[MODELS.embedding_primary],maxTokens:1,temperature:0,timeoutMs:30000},
    output:{id:'embedding/1',parse:value=>EmbeddingOutputSchema.parse(value)},
  });
  actions.push({
    action: "career.chat", version: "1", mode: "stream", featureKey: "career_ai",
    promptId: "skillpassport.career", promptVersion: "1", billingProfile: "shared_wallet", walletProductId: SKILLPASSPORT_PRODUCT_ID,
    maxInputChars: 116000,
    tokenBudget: policy.budgetCapTokens, rateLimitPerMinute: policy.rateLimitPerMin,
    model: { models: policy.models, maxTokens: policy.maxOutputTokens, temperature: policy.temperature, timeoutMs: policy.timeoutMs },
  });
  {
    const model = POLICY['facilitator.suggestions']!;
    actions.push({ action: 'facilitator.suggestions', version: '1', mode: 'response', featureKey: 'career_ai',
      promptId: 'skillpassport.facilitator.suggestions', promptVersion: '1', billingProfile: 'shared_wallet', walletProductId: SKILLPASSPORT_PRODUCT_ID,
      tokenBudget: model.budgetCapTokens, rateLimitPerMinute: model.rateLimitPerMin,
      model: { models: model.models, maxTokens: model.maxOutputTokens, temperature: model.temperature, timeoutMs: model.timeoutMs },
      output: { id: 'suggestions/1', parse: value => z.array(z.string().trim().min(1).max(2000)).min(3).max(5).parse(value) },
    });
  }
  {
    const model = POLICY['core.orchestration']!;
    const shared = { version: '1', mode: 'response' as const, featureKey: 'career_ai',
      promptVersion: '1', billingProfile: 'platform_funded', tokenBudget: model.budgetCapTokens,
      rateLimitPerMinute: model.rateLimitPerMin,
      model: { models: model.models, maxTokens: model.maxOutputTokens, temperature: model.temperature, timeoutMs: model.timeoutMs },
    };
    actions.push({ ...shared, action: 'assist.reason', promptId: 'skillpassport.assist.step', maxInputChars: 8000 });
    actions.push({ ...shared, action: 'orchestration.assist', promptId: 'skillpassport.assist.synthesis', maxInputChars: 8000,
      orchestration: { allowedActions: ['assist.reason'], maxSteps: 2, maxDurationMs: 240000, maxStepOutputChars: 640 },
    });
  }
  for (const key of ['career.keywords', 'tutor.chat.opening', 'tutor.chat.exploring', 'tutor.chat.deep_dive',
    'material.generate.opening', 'material.generate.exploring', 'material.generate.deep_dive', 'material.outline', 'material.final',
    'video.summary', 'video.quotes', 'video.quiz', 'video.flashcards'] as const) {
    const value = POLICY[key];
    actions.push({ action: key, version: '1', mode: key.startsWith('tutor.') || key.startsWith('material.') && key !== 'material.outline' ? 'stream' : 'response',
      featureKey: 'career_ai', promptId: `skillpassport.${key}`, promptVersion: '1', billingProfile: 'platform_funded',
      maxInputChars: 200000, tokenBudget: value.budgetCapTokens, rateLimitPerMinute: value.rateLimitPerMin, model: modelPolicy(value) });
  }
  for (const key of ['facilitator.chat', 'facilitator.voice_chat', 'facilitator.select_mode', 'facilitator.compress_evidence',
    'facilitator.worksheet', 'facilitator.lesson_plan', 'facilitator.material_outline', 'facilitator.title'] as const) {
    const value = POLICY[key];
    actions.push({ action: key, version: '1', mode: ['facilitator.chat', 'facilitator.voice_chat', 'facilitator.worksheet', 'facilitator.lesson_plan'].includes(key) ? 'stream' : 'response',
      featureKey: 'career_ai', promptId: `skillpassport.${key}`, promptVersion: '1', billingProfile: 'shared_wallet', walletProductId: SKILLPASSPORT_PRODUCT_ID,
      maxInputChars: 200000, tokenBudget: value.budgetCapTokens, rateLimitPerMinute: value.rateLimitPerMin, model: modelPolicy(value) });
  }
  for (const kind of ['transcribe', 'speak'] as const) {
    actions.push({ action: `facilitator.${kind}`, media: kind, version: '1', mode: 'response', featureKey: 'career_ai',
      promptId: `skillpassport.facilitator.${kind}`, promptVersion: '1', billingProfile: 'shared_wallet', walletProductId: SKILLPASSPORT_PRODUCT_ID,
      maxInputChars: 1000, tokenBudget: 1, rateLimitPerMinute: 10,
      model: { models: [kind === 'transcribe' ? MODELS.speech_to_text_primary : MODELS.text_to_speech_primary], maxTokens: 1, temperature: 0, timeoutMs: 60000 } });
  }
  const evaluation = POLICY['artifact.evaluate'];
  const platforms: CorePlatform[] = [{ id: "skillpassport", issuer: "skillpassport", assertionSecret: secret, actions }];
  platforms.push({ id: 'lte', issuer: 'lte', assertionSecret: lteSecret, actions: [{
    action: 'artifact.evaluate', version: '1', mode: 'response', featureKey: 'artifact.evaluate',
    promptId: 'lte.artifact.evaluation', promptVersion: '1', billingProfile: 'platform_funded',
    tokenBudget: evaluation.budgetCapTokens, rateLimitPerMinute: evaluation.rateLimitPerMin, maxInputChars: 174000,
    model: modelPolicy(evaluation),
    output: { id: 'artifact-evaluation/1', parse: value => ArtifactEvaluationOutputSchema.parse(value) },
  }] });
  for (const platform of platforms) {
    for (const action of platform.actions) {
      if (['platform_funded','shared_wallet'].includes(action.billingProfile)) {
        action.requiresGateway = action.model.models.some(model => model.startsWith('@cf/'));
      }
    }
  }
  return platforms;
}
