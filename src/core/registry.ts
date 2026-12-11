import type { CoreRequest } from "@rareminds-eym/ai-protocol";
import type { ModelPolicy } from "@/integrations/llm/client.js";
import { WorkerError } from "@/gateway/errors.js";

export interface CoreAction {
  embedding?: boolean;
  requiresGateway?: boolean;
  media?: 'transcribe' | 'speak';
  action: string;
  version: string;
  mode: "response" | "stream";
  featureKey: string;
  promptId: string;
  promptVersion: string;
  model: ModelPolicy;
  tokenBudget: number;
  rateLimitPerMinute: number;
  billingProfile: string;
  walletProductId?: string;
  maxInputChars?: number;
  orchestration?: {
    allowedActions: readonly string[];
    maxSteps: number;
    maxDurationMs: number;
    maxStepOutputChars: number;
  };
  output?: { id: string; parse(value: unknown): unknown };
}
export interface CorePlatform {
  id: string;
  issuer: string;
  assertionSecret: string;
  actions: readonly CoreAction[];
}

/** Trusted code configuration, never a caller- or model-provided catalogue. */
export function resolveCoreAction(platforms: readonly CorePlatform[], request: CoreRequest) {
  const platform = platforms.find(item => item.id === request.actor.product);
  const action = platform?.actions.find(item => item.action === request.action && item.version === request.actionVersion);
  if (!platform || !action || platform.assertionSecret.length < 32) {
    throw new WorkerError("FEATURE_ACCESS_DENIED", "Platform or action is not registered");
  }
  if (action.mode !== request.mode || action.promptId !== request.input.prompt.id || action.promptVersion !== request.input.prompt.version
      || action.output?.id !== request.input.outputSchemaId) {
    throw new WorkerError("INVALID_INPUT", "Request does not match the registered action contract");
  }
  if (action.media !== request.input.media?.kind || (action.media && (request.input.orchestration || action.mode !== 'response' || !['platform_funded','shared_wallet'].includes(action.billingProfile)))) {
    throw new WorkerError('INVALID_INPUT', 'Media input does not match action policy');
  }
  if (action.embedding && (request.mode !== 'response' || request.input.media || request.input.orchestration
      || request.input.history.length || request.input.evidence.length || request.input.generation || request.input.message.length > 8000)) {
    throw new WorkerError('INVALID_INPUT','Embedding input does not match action policy');
  }
  if (request.input.generation?.maxOutputTokens && request.input.generation.maxOutputTokens > action.model.maxTokens) {
    throw new WorkerError('INVALID_INPUT', 'Requested output exceeds registered policy');
  }
  const inputChars = request.input.prompt.system.length + request.input.message.length
    + request.input.history.reduce((sum, item) => sum + item.content.length, 0)
    + request.input.evidence.reduce((sum, item) => sum + item.content.length, 0);
  if (inputChars > (action.maxInputChars ?? 24000)) throw new WorkerError("INVALID_INPUT", "Input exceeds action policy size limit");
  if (Boolean(action.orchestration) !== Boolean(request.input.orchestration)) {
    throw new WorkerError("INVALID_INPUT", "Action graph contract does not match registration");
  }
  if (!action.billingProfile || !action.model.models.length || action.model.maxTokens <= 0
      || action.tokenBudget < action.model.maxTokens || action.rateLimitPerMinute <= 0 || action.model.timeoutMs <= 0) {
    throw new WorkerError("DEPENDENCY_UNAVAILABLE", "Action policy is incomplete");
  }
  return { platform, action };
}
