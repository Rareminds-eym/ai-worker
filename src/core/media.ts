import type { CoreRequest } from '@rareminds-eym/ai-protocol';
import type { CoreAction } from '@/core/registry.js';
import type { ExecutionDeps } from '@/core/dependencies.js';
import { createAttemptTrace } from '@/observability/attemptTrace.js';
import { prepareOpenRouterMedia, readOpenRouterMedia, type MediaResult } from '@/integrations/llm/openrouterMedia.js';
import { WorkerError } from '@/gateway/errors.js';
import type { CreditAttemptRecorder } from '@/credit/invocationRecorder.js';

/** Bounded direct OpenRouter audio with the registered billing recorder. Never retries uncertain dispatch. */
export async function executeMedia(deps: Pick<ExecutionDeps, 'openRouter' | 'gatewayId' | 'execStore' | 'sendUsage' | 'nowMs'>,
  request: CoreRequest, action: CoreAction, executionId: string, billedRecorder?: CreditAttemptRecorder): Promise<MediaResult> {
  if (!request.input.media || !action.media) throw new WorkerError('DEPENDENCY_UNAVAILABLE', 'Speech service unavailable');
  const media = request.input.media;
  const model = action.model.models[0]!;
  const invocationId = crypto.randomUUID();
  const endpoint = prepareOpenRouterMedia({ ...deps.openRouter }, media, model, {
    service: 'ai-worker', invocation_id: invocationId, execution_id: executionId, operation_id: request.operationId,
    platform: request.actor.product, action: action.action, session_id: request.input.sessionId,
  });
  if (action.billingProfile === 'shared_wallet' && !billedRecorder) throw new WorkerError('DEPENDENCY_UNAVAILABLE','Billed speech recorder unavailable');
  const recorder = billedRecorder ?? createAttemptTrace(deps.execStore, { executionId, operationId: request.operationId,
    sessionId: request.input.sessionId, platform: request.actor.product, action: action.action,
    ...(media.kind === 'speak' ? { inputCharacters: media.text.length } : { inputBytes: Math.floor(media.audio.length * 3 / 4) - (media.audio.endsWith('==') ? 2 : media.audio.endsWith('=') ? 1 : 0) }) }, deps.nowMs, deps.sendUsage);
  await recorder.registerInvocation(invocationId, model);
  await recorder.recordDispatch(invocationId, model);
  const start = deps.nowMs();
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const logCandidate: string | null = null;
  let providerRequestId: string | undefined;
  const work = async () => {
    const response = await (deps.openRouter?.fetcher ?? fetch)(endpoint.url, {
      method: 'POST', redirect: 'manual', headers: endpoint.headers, body: endpoint.body, signal: controller.signal,
    });
    const generationId = response.headers.get('X-Generation-Id');
    if (generationId && /^[a-zA-Z0-9_-]{1,200}$/.test(generationId)) providerRequestId = generationId;
    if (!response.ok) {
      await response.body?.cancel();
      throw new WorkerError('DEPENDENCY_UNAVAILABLE', `OpenRouter audio rejected the request (${response.status}); reconcile before retrying`);
    }
    return readOpenRouterMedia(response, media.kind, executionId);
  };
  try {
    const result = await Promise.race([work(), new Promise<never>((_, reject) => {
      timer = setTimeout(() => { controller.abort(); reject(new WorkerError('DOWNSTREAM_TIMEOUT', 'Speech deadline exceeded; reconcile before retrying')); }, action.model.timeoutMs);
    })]);
    await recorder.recordOutcome({ invocationId, model, provider: 'openrouter', providerRequestId, mediaKind: media.kind, dispatched: true, ok: true,
      inputTokens: result.usage?.inputTokens ?? null, outputTokens: result.usage?.outputTokens ?? null,
      ...(result.usage ? { providerUsage: { source: 'openrouter-response' as const, totalTokens: result.usage.totalTokens,
        audioSeconds: result.usage.audioSeconds, reportedCostUsd: result.usage.reportedCostUsd } } : {}),
      latencyMs: deps.nowMs() - start, logCandidate, errorKind: null });
    return result;
  } catch (error) {
    await recorder.recordOutcome({ invocationId, model, provider: 'openrouter', providerRequestId, mediaKind: media.kind, dispatched: true, ok: false,
      inputTokens: null, outputTokens: null, latencyMs: deps.nowMs() - start, logCandidate,
      errorKind: controller.signal.aborted ? 'timeout' : 'media-failure' });
    console.error(JSON.stringify({ event: 'core.media_failed', executionId, action: action.action, model,
      code: error instanceof WorkerError ? error.code : 'DEPENDENCY_UNAVAILABLE',
      reason: error instanceof WorkerError && /^OpenRouter audio rejected the request \([1-5]\d{2}\); reconcile before retrying$/.test(error.message)
        ? error.message : controller.signal.aborted ? 'Speech deadline exceeded' : 'Speech conversion failed',
      logId: logCandidate }));
    if (error instanceof WorkerError) throw error;
    throw new WorkerError('DEPENDENCY_UNAVAILABLE', 'OpenRouter audio failed; reconcile before retrying');
  } finally { if (timer !== undefined) clearTimeout(timer); controller.abort(); }
}
