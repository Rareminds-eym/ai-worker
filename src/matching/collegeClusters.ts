import { CareerFitSchema } from "@rareminds-eym/ai-protocol";
import type { CareerFit, RoleCandidate } from "@rareminds-eym/ai-protocol";
import { WorkerError } from "../gateway/errors.js";
import type { Meter, ModelPolicy, ModelTransport } from "../integrations/llm/client.js";
import { embedText } from "../services/embeddingClient.js";
import type { EmbeddingBinding } from "../services/embeddingClient.js";
import { searchRoles } from "../tools/analysis.js";
import type { ServiceCredentials } from "../services/skillpassportClient.js";
import { buildAssessmentRagContext } from "../domain/ragContext.js";
import {
  assembleCareerFit,
  finalizeCluster,
  isStreamAligned,
  reconcileSpecificOptions,
  sanitizeSpecificOptions,
} from "../domain/clusters.js";
import type { ScoredOccupation } from "../domain/clusters.js";
import type { MatchStudent } from "../domain/matchScoring.js";
import { CLUSTER_NARRATIVE_POLICY, runClusterNarrative } from "../agents/senior-educator/clusterNarrative.js";

/**
 * College RAG matching (retrieval → narration → deterministic finalize).
 *
 * Port of `generateCareerClusters` (college path) from SkillPassport
 * `career-cluster-generator.ts`: hybrid retrieval over 50 candidates,
 * OpenRouter 8-dimension narration, deterministic 6-component scoring with
 * demand-override, fit bands by LLM order, specificOptions reconcile.
 * Deliberate deviations: empty retrieval is DEPENDENCY_UNAVAILABLE (retryable,
 * never a silent skip); cluster failure fails typed with NO partial apply
 * (the source deletes the stored result and 500s — the worker writes nothing
 * until the full output validates).
 */

export const CANDIDATE_POOL_SIZE = 50;

export interface CollegeMatchingInput {
  riasecCode: string;
  riasecPercentages: Record<string, number>;
  bigFive: Record<string, number>;
  values: Record<string, number>;
  knowledgeScore: number | null;
  knowledgeStrengths: string[];
  knowledgeWeaknesses: string[];
  streamAptitudeScore: number | null;
  streamAptitudeDetails?: Record<string, unknown> | null;
  adaptiveAccuracyBySubtag?: Record<string, unknown>;
  aptitudeOverallPercent?: number | null;
  stream?: string;
  degreeLevel?: string;
  profileNarrative?: string;
  adaptiveSummary?: {
    overallAccuracy?: number | string | null;
    aptitudeLevel?: number | string | null;
    confidenceTag?: string | null;
  };
}

export interface CollegeMatchingDeps {
  creds: ServiceCredentials;
  embedding?: EmbeddingBinding;
  transport: ModelTransport;
  policy?: ModelPolicy;
  meter: Meter;
  fetchFn?: typeof fetch;
  searchRolesFn?: typeof searchRoles;
  runNarrativeFn?: typeof runClusterNarrative;
}

function parseProfile(
  value: Record<string, number> | string | undefined,
): Record<string, number> | undefined {
  if (!value) return undefined;
  if (typeof value === "object") return value;
  try {
    const parsed: unknown = JSON.parse(value);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      const out: Record<string, number> = {};
      for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
        if (typeof v === "number") out[k] = v;
      }
      return out;
    }
  } catch {
    // Malformed profile JSON degrades to unprofiled (base scoring).
  }
  return undefined;
}

function toScoredOccupation(row: RoleCandidate, stream: string | undefined): ScoredOccupation | null {
  if (!row.role_family_role_id || !row.role_name) return null;
  const hybrid = Number((row as { hybrid_score?: unknown }).hybrid_score);
  const alignment = Number((row as { riasec_alignment?: unknown }).riasec_alignment);
  return {
    occupation_id: row.role_family_role_id,
    code: row.role_code,
    name: row.role_name,
    riasecCodes: Array.isArray(row.riasec_codes) ? row.riasec_codes : [],
    semanticScore: !Number.isNaN(hybrid) ? Math.round(hybrid * 1000) / 10 : undefined,
    riasecAlignment: !Number.isNaN(alignment) ? Math.round(alignment * 100) : undefined,
    description: row.description || row.role_name,
    degreeGate: row.degree_gate === "Mandatory" ? "Mandatory" : "Preferred",
    domainName: row.domain_name && row.domain_name !== "Unclassified" ? row.domain_name : undefined,
    streamAligned: isStreamAligned(stream, row.direct_degree_mapping),
    aptitudeProfile: parseProfile(row.aptitude_profile),
    bigFiveProfile: parseProfile(row.big_five_profile),
    workValuesProfile: parseProfile(row.work_values_profile),
  };
}

function flattenSubtags(raw: Record<string, unknown> | undefined): Record<string, number> | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (typeof v === "number") out[k] = v;
    else if (v && typeof v === "object" && typeof (v as Record<string, unknown>)["accuracy"] === "number") {
      out[k] = (v as Record<string, unknown>)["accuracy"] as number;
    }
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

export async function runCollegeMatching(
  deps: CollegeMatchingDeps,
  input: CollegeMatchingInput,
): Promise<CareerFit> {
  const riasecCode = (input.riasecCode || "").slice(0, 3);
  if (!riasecCode) {
    throw new WorkerError("INVALID_INPUT", "Cannot match without a RIASEC code");
  }
  if (!deps.embedding) {
    throw new WorkerError("INTERNAL_ERROR", "Embedding service not configured");
  }
  const searchRolesFn = deps.searchRolesFn ?? searchRoles;
  const runNarrativeFn = deps.runNarrativeFn ?? runClusterNarrative;
  const narrativePolicy = deps.policy ?? CLUSTER_NARRATIVE_POLICY;

  const flatSubtags = flattenSubtags(input.adaptiveAccuracyBySubtag);
  const matchStudent: MatchStudent = {
    riasec_scores: input.riasecPercentages,
    strength_scores: [],
    aptitude_overall:
      typeof input.aptitudeOverallPercent === "number" ? input.aptitudeOverallPercent / 100 : undefined,
    accuracy_by_subtag: flatSubtags,
    big_five_scores: input.bigFive,
    work_values: input.values,
    knowledge_score: input.knowledgeScore ?? undefined,
    stream_aptitude_score: input.streamAptitudeScore ?? undefined,
  };

  // Retrieval: RAG text (+ synthesis narrative) → embed → hybrid search. Fix 7: pass complete validated snapshot
  // Preserve units: adaptive overall is percent, stream score is 0..100, missing stays explicit
  const ragStudentSnapshot: Record<string, unknown> = {
    stream: input.stream,
    degreeLevel: input.degreeLevel,
    riasec_code: riasecCode,
    riasec_scores: input.riasecPercentages,
    knowledge_score: input.knowledgeScore ?? undefined,
    knowledge_strengths: input.knowledgeStrengths,
    knowledge_weaknesses: input.knowledgeWeaknesses,
    accuracy_by_subtag: flatSubtags,
    big_five_scores: input.bigFive,
    work_values: input.values,
    aptitude_overall: input.aptitudeOverallPercent !== undefined && input.aptitudeOverallPercent !== null ? (input.aptitudeOverallPercent as number) / 100 : undefined, // convert percent -> ratio for ragContext
    stream_aptitude_score: input.streamAptitudeScore ?? undefined,
    stream_aptitude_details: (input.streamAptitudeDetails as Record<string, unknown> | undefined) ?? (input.streamAptitudeScore !== undefined ? { score: input.streamAptitudeScore } : undefined),
  };
  // Include adaptive overall explicitly when present; interpreter will emit "not assessed" otherwise
  if (input.adaptiveSummary?.overallAccuracy !== undefined) {
    (ragStudentSnapshot as Record<string, unknown>)["adaptiveOverallRaw"] = input.adaptiveSummary.overallAccuracy;
  }
  let ragContext = buildAssessmentRagContext(ragStudentSnapshot as never, { degreeLevel: input.degreeLevel });
  if (input.profileNarrative) {
    ragContext += `\n\nAI PROFILE SYNTHESIS (Domain-Grounded):\n${input.profileNarrative}`;
  }
  const queryVec = await embedText(deps.embedding, ragContext, "RETRIEVAL_QUERY");
  const keywordQuery = [input.stream, ...(input.knowledgeStrengths || [])].filter(Boolean).join(" ");
  const rows = await searchRolesFn(
    deps.creds,
    {
      queryEmbedding: queryVec,
      queryText: keywordQuery,
      riasecCode: /^[RIASEC]{3}$/.test(riasecCode) ? riasecCode : undefined,
      matchCount: CANDIDATE_POOL_SIZE,
      alpha: 0.6,
    },
    deps.fetchFn,
  );
  const candidates = rows
    .map((row) => toScoredOccupation(row as RoleCandidate, input.stream))
    .filter((c): c is ScoredOccupation => c !== null);
  if (candidates.length === 0) {
    throw new WorkerError("DEPENDENCY_UNAVAILABLE", "No occupation candidates retrieved");
  }

  // Narration over the top-50 pool.
  const pool = candidates.slice(0, CANDIDATE_POOL_SIZE);
  const narrative = await runNarrativeFn(deps.transport, narrativePolicy, deps.meter, {
    student: {
      riasec_code: riasecCode,
      riasec_scores: input.riasecPercentages,
      big_five_scores: input.bigFive,
      work_values: input.values,
      knowledge_score: input.knowledgeScore ?? undefined,
      knowledge_strengths: input.knowledgeStrengths,
      knowledge_weaknesses: input.knowledgeWeaknesses,
      stream_aptitude_score: input.streamAptitudeScore ?? undefined,
      accuracy_by_subtag: input.adaptiveAccuracyBySubtag as Record<string, number | { accuracy?: number } | null> | undefined,
      stream: input.stream,
      degreeLevel: input.degreeLevel,
    },
    occupations: pool.map((o) => ({
      occupation_id: o.occupation_id,
      name: o.name,
      riasecCodes: o.riasecCodes,
      degreeGate: o.degreeGate,
      streamAligned: o.streamAligned,
      domainName: o.domainName,
    })),
    context: {
      adaptive: input.adaptiveSummary
        ? {
            overallAccuracy: input.adaptiveSummary.overallAccuracy ?? null,
            aptitudeLevel: input.adaptiveSummary.aptitudeLevel ?? null,
            confidenceTag: input.adaptiveSummary.confidenceTag ?? null,
            accuracyBySubtag: input.adaptiveAccuracyBySubtag ?? null,
          }
        : null,
      profileNarrative: input.profileNarrative,
    },
  });

  // Deterministic finalize + reconcile.
  const scoreById = new Map(pool.map((o) => [o.occupation_id, o]));
  const finalized = narrative.clusters
    .map((c, idx) => finalizeCluster(c, scoreById, matchStudent, idx))
    .filter((c): c is NonNullable<typeof c> => c !== null);
  const assembled = assembleCareerFit(finalized);
  if (!assembled) {
    throw new WorkerError("INVALID_MODEL_OUTPUT", "No valid clusters after scoring");
  }
  const specificOptions = sanitizeSpecificOptions(narrative.specificOptions);
  const reconciled = reconcileSpecificOptions(
    specificOptions,
    assembled.clusters.map((c) => ({ examples: c.examples })),
    scoreById,
  );
  const fit: CareerFit = {
    clusters: assembled.clusters,
    ...(reconciled ? { specificOptions: reconciled } : {}),
    ...(narrative.overallSummary ? { overallSummary: narrative.overallSummary } : {}),
  };
  const checked = CareerFitSchema.safeParse(fit);
  if (!checked.success) {
    throw new WorkerError("INVALID_MODEL_OUTPUT", "Career fit failed schema validation");
  }
  return checked.data;
}
