/**
 * Durable evaluation job contract (blueprint
 * `artifact-evaluation/ArtifactEvaluationWorkflow`). Same rules as the
 * analysis job: plain-JSON params, secrets from env, accepted-plan versions
 * pinned. The full submission input travels in params (bounded by the wire
 * caps); oversized params fail scheduling explicitly, never silently.
 */

import type { GradeSubmissionInput } from "@rareminds-eym/ai-protocol";

export interface EvaluationJobParams {
  executionId: string;
  operationId: string;
  requestId: string;
  traceId: string;
  userId: string;
  input: GradeSubmissionInput;
  /** Agent manifest version pinned at admission. */
  manifestVersion: string;
  /** Planning-attempt usage to fold into terminal settlement. */
  planningUsage: { inputTokens: number | null; outputTokens: number | null };
}

export interface EvaluationJobResult {
  state: "completed" | "failed" | "cancelled";
}
