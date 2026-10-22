import { z } from 'zod';
import { utf8Bytes } from '@rareminds-eym/ai-protocol';
import { PlanSchema, type Plan } from './planSchema.js';
import { WorkerError } from '../gateway/errors.js';
import type { IExecutionStore } from '../services/stores.js';

const CheckpointSchema = z.object({ kind: z.literal('accepted'), inputHash: z.string().regex(/^[a-f0-9]{64}$/), expiresAt: z.number().int(), plan: PlanSchema }).strict();
/** Uses the existing plan ledger; payload is short-lived and never logged. */
export async function checkpointPlan(store: Pick<IExecutionStore, 'putPlan' | 'getPlan'>, operationId: string, executionId: string, inputHash: string, plan: Plan, now: number): Promise<Plan> {
  const checkpoint = CheckpointSchema.parse({ kind: 'accepted', inputHash, expiresAt: now + 600000, plan });
  const serialized = JSON.stringify(checkpoint);
  if (utf8Bytes(serialized) > 128000) throw new WorkerError('INVALID_INPUT', 'Accepted task exceeds its checkpoint limit');
  try {
    if (await store.putPlan(operationId, executionId, '1', 'orchestrator.v2', serialized, now)) return checkpoint.plan;
    const existing = await store.getPlan(operationId);
    if (!existing || existing.execution_id !== executionId || existing.feature !== 'orchestrator.v2') throw new WorkerError('IDEMPOTENCY_CONFLICT', 'Accepted plan identity differs');
    const parsed = CheckpointSchema.safeParse(JSON.parse(existing.input_revision));
    if (!parsed.success || parsed.data.expiresAt <= now) throw new WorkerError('DEPENDENCY_UNAVAILABLE', 'Accepted plan is unavailable or expired; inference cannot be replayed');
    if (parsed.data.inputHash !== inputHash) throw new WorkerError('IDEMPOTENCY_CONFLICT', 'Accepted plan input differs');
    return parsed.data.plan;
  } catch (error) {
    if (error instanceof WorkerError) throw error;
    throw new WorkerError('DEPENDENCY_UNAVAILABLE', 'Accepted plan could not be persisted');
  }
}
