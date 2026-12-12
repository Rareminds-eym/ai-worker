import type { ChatEvent } from '@rareminds-eym/ai-protocol';
import type { IExecutionStore } from '@/services/stores.js';
import { WorkerError } from '@/gateway/errors.js';

/** Internal only: the caller has already verified scope and admitted this root. */
export interface AdmittedTask {
  execStore: IExecutionStore;
  executionId: string;
  requestId: string;
}
async function assertRunning(task: AdmittedTask): Promise<void> {
  if ((await task.execStore.getExecution(task.executionId))?.state !== 'running') {
    throw new WorkerError('INVALID_INPUT', 'Execution is no longer running');
  }
}

/** Deterministic single-action execution; no persona selection or second admission. */
export async function runAdmittedTask<T>(task: AdmittedTask, run: () => Promise<T>): Promise<T> {
  await assertRunning(task);
  const result = await run();
  await assertRunning(task);
  return result;
}

/** Guard each stream boundary and fail closed if a runner omits its terminal event. */
export async function* streamAdmittedTask(task: AdmittedTask, events: AsyncIterable<ChatEvent>): AsyncIterable<ChatEvent> {
  try {
    await assertRunning(task);
    for await (const event of events) {
      await assertRunning(task);
      yield event;
      if (event.type === 'completed' || event.type === 'failed') return;
    }
    throw new WorkerError('DEPENDENCY_UNAVAILABLE', 'Generation ended without a terminal result');
  } catch (error) {
    yield { type: 'failed', error: { code: error instanceof WorkerError ? error.code : 'DEPENDENCY_UNAVAILABLE',
      message: 'AI execution interrupted; check execution status before retrying', requestId: task.requestId, retryable: false } };
  }
}
