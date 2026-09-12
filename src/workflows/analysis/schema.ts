/**
 * Durable analysis job contract (blueprint `analysis/AnalysisWorkflow`).
 * Params are plain JSON (Rpc-serializable): the worker re-derives secrets
 * from env inside steps, never from params. Accepted-plan identity travels
 * as manifest/prompt versions + resource revision, so a retry reuses the
 * accepted plan instead of silently selecting newly deployed versions.
 */

export interface AnalysisJobParams {
  executionId: string;
  operationId: string;
  requestId: string;
  traceId: string;
  attemptId: string;
  gradeLevel: string;
  userId: string;
  /** Agent manifest version pinned at admission. */
  manifestVersion: string;
  /** Planning-attempt usage to fold into terminal settlement. */
  planningUsage: { inputTokens: number | null; outputTokens: number | null };
}

export interface AnalysisJobResult {
  state: "completed" | "failed" | "cancelled";
}
