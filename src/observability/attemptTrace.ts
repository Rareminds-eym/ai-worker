import type { CreditAttemptRecorder, CreditInvocationOutcome } from '@/credit/invocationRecorder.js';
import type { IExecutionStore } from '@/services/stores.js';

export interface AttemptTraceContext {
  inputBytes?: number; inputCharacters?: number;
  platform: string; action: string; executionId: string; operationId: string; sessionId: string;
}
/** Content-free durable lifecycle. This recorder never grants or debits a wallet. */
export function createAttemptTrace(store: IExecutionStore, context: AttemptTraceContext,
  nowMs: () => number, sendUsage?: (message: { outboxId: number; executionId: string }) => Promise<void>): CreditAttemptRecorder {
  async function record(stage: string, fields: Record<string, unknown>) {
    const outboxId = await store.outboxAppend(context.executionId, JSON.stringify({ kind: 'platform-invocation',
      ...context, stage, ...fields, recordedAt: nowMs(), funding: 'platform' }));
    await sendUsage?.({ outboxId, executionId: context.executionId }).catch(() => undefined);
  }
  return {
    authorizeRetry: async () => undefined,
    registerInvocation: (invocationId, model) => record('prepared', { invocationId, model }),
    recordDispatch: (invocationId, model) => record('dispatched', { invocationId, model }),
    recordOutcome: (outcome: CreditInvocationOutcome) => record('outcome', { ...outcome }),
  };
}
