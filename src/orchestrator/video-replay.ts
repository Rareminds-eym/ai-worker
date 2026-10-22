import { OrchestratorBoundedResultSchema, utf8Bytes, type OrchestratorBoundedResult } from '@rareminds-eym/ai-protocol';
import { z } from 'zod';
const Receipt = z.object({ kind: z.literal('video-replay-v1'), expiresAt: z.number().int().positive(),
  result: OrchestratorBoundedResultSchema.refine(result => result.kind === 'video-summary') }).strict();
export function encodeVideoReplay(result: OrchestratorBoundedResult, now: number): string {
  const text = JSON.stringify(Receipt.parse({ kind: 'video-replay-v1', expiresAt: now + 86400000, result }));
  if (utf8Bytes(text) > 128000) throw new Error('Video replay exceeds receipt limit');
  return text;
}
export function decodeVideoReplay(text: string | null, now: number): OrchestratorBoundedResult | null {
  if (!text || utf8Bytes(text) > 128000) return null;
  try {
    const receipt = Receipt.parse(JSON.parse(text));
    return receipt.expiresAt > now ? receipt.result : null;
  } catch { return null; }
}
