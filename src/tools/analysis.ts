import {
  ApplyAnalysisPayloadSchema,
  GetAdaptivePayloadSchema,
  GetAttemptPayloadSchema,
  GetQuestionsPayloadSchema,
  GetSectionsPayloadSchema,
  GetStreamQuestionsPayloadSchema,
  SearchRolesPayloadSchema,
} from "@rareminds-eym/ai-protocol";
import type {
  ApplyAnalysisPayload,
  GetAdaptivePayload,
  GetAttemptPayload,
  GetQuestionsPayload,
  GetSectionsPayload,
  GetStreamQuestionsPayload,
  SearchRolesPayload,
} from "@rareminds-eym/ai-protocol";
import { WorkerError } from "../gateway/errors.js";
import { callInternalAi } from "../services/skillpassportClient.js";
import type { ServiceCredentials } from "../services/skillpassportClient.js";

/**
 * Tool registry: versioned named tools and nothing else. No unrestricted
 * tool execution exists; the coordinator allows only manifest-listed tools.
 */
export const TOOL_VERSIONS = {
  "learner.getAttempt": "1.0.0",
  "assessment.getQuestions": "1.0.0",
  "assessment.getSections": "1.0.0",
  "assessment.getStreamQuestions": "1.0.0",
  "assessment.getAdaptive": "1.0.0",
  "roles.searchRoles": "1.0.0",
  "assessment.submitAnalysisProposal": "1.0.0",
} as const;

export type ToolName = keyof typeof TOOL_VERSIONS;

function requireVersion(tool: ToolName, version: string): void {
  if (TOOL_VERSIONS[tool] !== version) {
    throw new WorkerError("INVALID_INPUT", `Unsupported ${tool} version '${version}'`);
  }
}

export interface AttemptData {
  id: string;
  learner_id: string;
  grade_level: string;
  stream_id: string | null;
  adaptive_aptitude_session_id: string | null;
  all_responses: Record<string, unknown>;
  learner_context?: unknown;
  updated_at?: unknown;
  started_at?: unknown;
}

export async function getAttempt(
  creds: ServiceCredentials,
  input: GetAttemptPayload,
  fetchFn?: typeof fetch,
): Promise<AttemptData> {
  requireVersion("learner.getAttempt", "1.0.0");
  const parsed = GetAttemptPayloadSchema.safeParse(input);
  if (!parsed.success) throw new WorkerError("INVALID_INPUT", "Invalid getAttempt input");
  const data = await callInternalAi<{ attempt: AttemptData }>(creds, "attempt:get", { ...parsed.data }, fetchFn);
  if (!data || typeof data.attempt !== "object" || data.attempt === null) {
    throw new WorkerError("INVALID_MODEL_OUTPUT", "Attempt payload malformed");
  }
  return data.attempt;
}

export interface QuestionData {
  id: string;
  section_id: string | null;
  category_mapping: unknown;
  metadata: unknown;
  question_type: string | null;
  question_text: string | null;
  correct_answer?: unknown;
}

export interface SectionData {
  id: string;
  name: string;
  response_scale?: unknown;
}

export async function getQuestions(
  creds: ServiceCredentials,
  input: GetQuestionsPayload,
  fetchFn?: typeof fetch,
): Promise<QuestionData[]> {
  requireVersion("assessment.getQuestions", "1.0.0");
  const parsed = GetQuestionsPayloadSchema.safeParse(input);
  if (!parsed.success) throw new WorkerError("INVALID_INPUT", "Invalid getQuestions input");
  const data = await callInternalAi<{ questions: QuestionData[] }>(creds, "questions:get", { ...parsed.data }, fetchFn);
  if (!data || !Array.isArray(data.questions)) {
    throw new WorkerError("INVALID_MODEL_OUTPUT", "Questions payload malformed");
  }
  return data.questions;
}

export async function getSections(
  creds: ServiceCredentials,
  input: GetSectionsPayload,
  fetchFn?: typeof fetch,
): Promise<SectionData[]> {
  requireVersion("assessment.getSections", "1.0.0");
  const parsed = GetSectionsPayloadSchema.safeParse(input);
  if (!parsed.success) throw new WorkerError("INVALID_INPUT", "Invalid getSections input");
  const data = await callInternalAi<{ sections: SectionData[] }>(creds, "sections:get", { ...parsed.data }, fetchFn);
  if (!data || !Array.isArray(data.sections)) {
    throw new WorkerError("INVALID_MODEL_OUTPUT", "Sections payload malformed");
  }
  return data.sections;
}

export interface StreamQuestionSet {
  question_type: string;
  questions: unknown;
}

export async function getStreamQuestionSets(
  creds: ServiceCredentials,
  input: GetStreamQuestionsPayload,
  fetchFn?: typeof fetch,
): Promise<StreamQuestionSet[]> {
  requireVersion("assessment.getStreamQuestions", "1.0.0");
  const parsed = GetStreamQuestionsPayloadSchema.safeParse(input);
  if (!parsed.success) throw new WorkerError("INVALID_INPUT", "Invalid getStreamQuestionSets input");
  const data = await callInternalAi<{ sets: StreamQuestionSet[] }>(
    creds,
    "stream-questions:get",
    { ...parsed.data },
    fetchFn,
  );
  if (!data || !Array.isArray(data.sets)) {
    throw new WorkerError("INVALID_MODEL_OUTPUT", "Stream sets payload malformed");
  }
  return data.sets;
}

export interface AdaptiveSession {
  id: string;
  questions_answered: unknown;
  current_difficulty: unknown;
}

export interface AdaptiveResults {
  aptitude_level: unknown;
  confidence_tag: unknown;
  tier: unknown;
  total_questions: unknown;
  total_correct: unknown;
  overall_accuracy: unknown;
  accuracy_by_difficulty: unknown;
  accuracy_by_subtag: unknown;
  path_classification: unknown;
  average_response_time_ms: unknown;
}

export async function getAdaptive(
  creds: ServiceCredentials,
  input: GetAdaptivePayload,
  fetchFn?: typeof fetch,
): Promise<{ session: AdaptiveSession | null; results: AdaptiveResults | null }> {
  requireVersion("assessment.getAdaptive", "1.0.0");
  const parsed = GetAdaptivePayloadSchema.safeParse(input);
  if (!parsed.success) throw new WorkerError("INVALID_INPUT", "Invalid getAdaptive input");
  const data = await callInternalAi<{ session: AdaptiveSession | null; results: AdaptiveResults | null }>(
    creds,
    "adaptive:get",
    { ...parsed.data },
    fetchFn,
  );
  if (!data || !("session" in data) || !("results" in data)) {
    throw new WorkerError("INVALID_MODEL_OUTPUT", "Adaptive payload malformed");
  }
  return { session: data.session, results: data.results };
}

export interface RoleMatch {
  role_id: string;
  role_family_role_id: string;
  role_code: string;
  role_name: string;
  hybrid_score: number;
  riasec_codes?: string[];
  riasec_alignment?: number;
  description?: string;
  degree_gate?: string;
  domain_name?: string;
  direct_degree_mapping?: string;
  aptitude_profile?: Record<string, number> | string;
  big_five_profile?: Record<string, number> | string;
  work_values_profile?: Record<string, number> | string;
}

export async function searchRoles(
  creds: ServiceCredentials,
  input: SearchRolesPayload,
  fetchFn?: typeof fetch,
): Promise<RoleMatch[]> {
  requireVersion("roles.searchRoles", "1.0.0");
  const parsed = SearchRolesPayloadSchema.safeParse(input);
  if (!parsed.success) throw new WorkerError("INVALID_INPUT", "Invalid searchRoles input");
  const data = await callInternalAi<{ roles: RoleMatch[] }>(
    creds,
    "roles:search",
    { ...parsed.data, queryEmbedding: [...parsed.data.queryEmbedding] },
    fetchFn,
  );
  if (!data || !Array.isArray(data.roles)) {
    throw new WorkerError("INVALID_MODEL_OUTPUT", "Roles payload malformed");
  }
  return data.roles;
}

export interface ProposalReceipt {
  attemptId: string;
  applied: boolean;
  duplicate: boolean;
  at: string;
}

export async function submitAnalysisProposal(
  creds: ServiceCredentials,
  input: ApplyAnalysisPayload,
  fetchFn?: typeof fetch,
): Promise<ProposalReceipt> {
  requireVersion("assessment.submitAnalysisProposal", "1.0.0");
  const parsed = ApplyAnalysisPayloadSchema.safeParse(input);
  if (!parsed.success) throw new WorkerError("INVALID_INPUT", "Invalid proposal input");
  const data = await callInternalAi<ProposalReceipt>(creds, "analysis:apply", { ...parsed.data }, fetchFn);
  if (!data || typeof data.attemptId !== "string" || typeof data.applied !== "boolean") {
    throw new WorkerError("INVALID_MODEL_OUTPUT", "Proposal receipt malformed");
  }
  return data;
}
