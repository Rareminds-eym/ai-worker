import type { AnalyzeOutput } from "@rareminds-eym/ai-protocol";
import { WorkerError } from "../gateway/errors.js";
import type { Meter, ModelPolicy, ModelTransport } from "../integrations/llm/client.js";
import { hasValidScores, scoreMiddleSchool } from "../domain/middleSchoolScoring.js";
import type { ScoringSection } from "../domain/middleSchoolScoring.js";
import {
  buildAptitudeInsights,
  hasValidCollegeScores,
  scoreCollege,
  scoreStreamMcq,
} from "../domain/collegeScoring.js";
import { runMiddleSchoolNarrative } from "../agents/senior-educator/analyze.js";
import { COLLEGE_SYNTHESIS_POLICY, runCollegeSynthesis } from "../agents/senior-educator/collegeSynthesis.js";
import { runCollegeMatching } from "../matching/collegeClusters.js";
import {
  getAdaptive,
  getAttempt,
  getQuestions,
  getSections,
  getStreamQuestionSets,
  submitAnalysisProposal,
} from "../tools/analysis.js";
import type { EmbeddingBinding } from "../services/embeddingClient.js";
import type { ServiceCredentials } from "../services/skillpassportClient.js";

/**
 * AnalysisWorkflow (process-based, middle + college slices).
 *
 * Blueprint flow: load frozen attempt → score → narrate → validate → apply.
 * Pages keeps attempt lifecycle, persistence, revision checks, and the
 * authoritative score validation on apply.
 *
 * Open contract gaps (dormant slice, recorded — not silent):
 * - Learner/school display names come from `learner_context` when present,
 *   else the source fallbacks ("Learner"/"School").
 * - careerFit clusters are NOT produced here; they arrive with the matching
 *   slice (occupation assessment profiles have no gateway read yet).
 * - Durable Cloudflare Workflow binding + job-identity return arrive with
 *   the activation slice; this class defines the step order + contracts.
 */

export interface AnalysisWorkflowInput {
  attemptId: string;
  gradeLevel: string;
  operationId: string;
}

export interface AnalysisWorkflowDeps {
  creds: ServiceCredentials;
  transport: ModelTransport;
  /** Admission model policy (middle-school chain). College uses its source chain. */
  policy: ModelPolicy;
  meter: Meter;
  /** Embedding binding for RAG matching (college branch requires it). */
  embedding?: EmbeddingBinding;
  fetchFn?: typeof fetch;
  getAttemptFn?: typeof getAttempt;
  getQuestionsFn?: typeof getQuestions;
  getSectionsFn?: typeof getSections;
  getStreamQuestionSetsFn?: typeof getStreamQuestionSets;
  getAdaptiveFn?: typeof getAdaptive;
  runMatchingFn?: typeof runCollegeMatching;
  submitProposalFn?: typeof submitAnalysisProposal;
}

function toScoringSections(rows: Array<{ id: string; name: string; response_scale?: unknown }>): ScoringSection[] {
  return rows
    .filter((r) => typeof r.id === "string" && typeof r.name === "string")
    .map((r) => {
      const raw = Array.isArray(r.response_scale) ? r.response_scale : [];
      const scale = raw
        .filter((s): s is { value: number } => {
          if (!s || typeof s !== "object") return false;
          return typeof (s as { value?: unknown }).value === "number";
        })
        .map((s) => ({ value: s.value }));
      return { id: r.id, name: r.name, response_scale: scale };
    });
}

function learnerContextOf(attempt: { learner_context?: unknown }): {
  programName?: string;
  selectedStream?: string;
  degreeLevel?: string;
} {
  const ctx = (attempt.learner_context ?? {}) as Record<string, unknown>;
  const pick = (key: string): string | undefined =>
    typeof ctx[key] === "string" && (ctx[key] as string) ? (ctx[key] as string) : undefined;
  return { programName: pick("programName"), selectedStream: pick("selectedStream"), degreeLevel: pick("degreeLevel") };
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Adaptive results for an attempt-linked session, mapped to the analyzer's
 * camelCase shape. Null when unlinked, malformed, or resultless —
 * fail-closed, never another session (source parity). The attempt id
 * travels with the call so Pages can verify the session linkage
 * server-side against the owned attempt.
 */
async function loadAdaptive(
  deps: Pick<AnalysisWorkflowDeps, "creds" | "fetchFn" | "getAdaptiveFn">,
  attemptId: string,
  sessionId: string | null,
): Promise<Record<string, unknown> | null> {
  if (!sessionId || !UUID_RE.test(sessionId)) return null;
  const getAdaptiveFn = deps.getAdaptiveFn ?? getAdaptive;
  const fetched = await getAdaptiveFn(deps.creds, { attemptId, sessionId }, deps.fetchFn);
  if (!fetched.results) return null;
  const r = fetched.results as unknown as Record<string, unknown>;
  return {
    questionsAnswered: (fetched.session as { questions_answered?: unknown } | null)?.questions_answered ?? null,
    difficulty: (fetched.session as { current_difficulty?: unknown } | null)?.current_difficulty ?? null,
    aptitudeLevel: r["aptitude_level"] ?? null,
    confidenceTag: r["confidence_tag"] ?? null,
    tier: r["tier"] ?? null,
    totalQuestions: r["total_questions"] ?? null,
    totalCorrect: r["total_correct"] ?? null,
    overallAccuracy: r["overall_accuracy"] ?? null,
    accuracyByDifficulty: r["accuracy_by_difficulty"] ?? null,
    accuracyBySubtag: r["accuracy_by_subtag"] ?? null,
    pathClassification: r["path_classification"] ?? null,
    averageResponseTimeMs: r["average_response_time_ms"] ?? null,
  };
}

export async function runAnalysisWorkflow(
  deps: AnalysisWorkflowDeps,
  input: AnalysisWorkflowInput,
): Promise<AnalyzeOutput> {
  if (input.gradeLevel !== "middle" && input.gradeLevel !== "college") {
    throw new WorkerError("INVALID_INPUT", `Unsupported grade '${input.gradeLevel}' for analyze v1`);
  }
  const getAttemptFn = deps.getAttemptFn ?? getAttempt;
  const getQuestionsFn = deps.getQuestionsFn ?? getQuestions;
  const getSectionsFn = deps.getSectionsFn ?? getSections;
  const getStreamQuestionSetsFn = deps.getStreamQuestionSetsFn ?? getStreamQuestionSets;
  const runMatchingFn = deps.runMatchingFn ?? runCollegeMatching;
  const submitProposalFn = deps.submitProposalFn ?? submitAnalysisProposal;

  // Step 1: load frozen attempt (ownership checked in Pages).
  const attempt = await getAttemptFn(deps.creds, { attemptId: input.attemptId }, deps.fetchFn);
  if (attempt.grade_level !== input.gradeLevel) {
    throw new WorkerError("INVALID_INPUT", "Attempt grade does not match request");
  }
  const allResponses =
    attempt.all_responses && typeof attempt.all_responses === "object"
      ? (attempt.all_responses as Record<string, unknown>)
      : {};
  const responseIds = Object.keys(allResponses);
  if (responseIds.length === 0) {
    throw new WorkerError("INVALID_INPUT", "Attempt has no responses");
  }

  // Step 2: batch-fetch question metadata (bounded to the tool's 500-id cap)
  // plus section names for the grade scoring branches.
  const questions = await getQuestionsFn(deps.creds, { ids: responseIds.slice(0, 500) }, deps.fetchFn);
  if (questions.length === 0) {
    throw new WorkerError("INVALID_INPUT", "Questions not found for attempt responses");
  }
  const sectionIds = [...new Set(questions.map((q) => q.section_id).filter((id): id is string => !!id))];
  const sections = sectionIds.length > 0 ? toScoringSections(await getSectionsFn(deps.creds, { ids: sectionIds }, deps.fetchFn)) : [];

  // Step 2b: adaptive results for the attempt-linked session (both grades).
  const adaptiveData = await loadAdaptive(deps, input.attemptId, attempt.adaptive_aptitude_session_id);

  if (input.gradeLevel === "middle") {
    // Step 3: deterministic scoring (pure domain).
    const scored = scoreMiddleSchool(allResponses, questions, sections);
    if (!hasValidScores(scored.strengthScores, scored.capabilityScores)) {
      throw new WorkerError("INVALID_INPUT", "No valid assessment scores could be computed");
    }

    // Step 4: bounded narrative (model call, validated).
    const reports = await runMiddleSchoolNarrative(deps.transport, deps.policy, deps.meter, {
      growthMap: scored.growthMap,
      learnerGrade: input.gradeLevel,
      adaptiveData: adaptiveData ?? undefined,
    });

    // Step 5: validate + propose (Pages re-validates scores + revision on apply).
    const output: AnalyzeOutput = {
      gradeLevel: "middle",
      capabilityWheel: scored.capabilityScores,
      reports,
    };
    await submitProposalFn(
      deps.creds,
      {
        attemptId: input.attemptId,
        operationId: input.operationId,
        report: output,
        expectedUpdatedAt: typeof attempt.updated_at === "string" ? attempt.updated_at : undefined,
      },
      deps.fetchFn,
    );
    return output;
  }

  // College branch: deterministic 5-signal scoring, then profile synthesis.
  const scored = scoreCollege(allResponses, questions, sections);
  if (!hasValidCollegeScores(scored)) {
    throw new WorkerError("INVALID_INPUT", "No valid assessment scores could be computed");
  }

  // Stream-MCQ scoring over the canonical shared sets (nulls when the
  // attempt has no stream — synthesis runs on section scores).
  const streamSets =
    typeof attempt.stream_id === "string" && attempt.stream_id
      ? await getStreamQuestionSetsFn(deps.creds, { streamId: attempt.stream_id, gradeLevel: "college" }, deps.fetchFn)
      : [];
  const streamMcq = scoreStreamMcq(streamSets, allResponses);
  const effectiveKnowledgeScore = streamMcq.knowledgeScore ?? scored.knowledgePercentage;

  const adaptiveSubtags =
    adaptiveData && typeof adaptiveData["accuracyBySubtag"] === "object" && adaptiveData["accuracyBySubtag"] !== null
      ? (adaptiveData["accuracyBySubtag"] as Record<string, unknown>)
      : undefined;
  const streamByDifficulty = streamMcq.streamAptitudeDetails
    ? (streamMcq.streamAptitudeDetails.byDifficulty as Record<string, { percentage?: unknown; total?: unknown }>)
    : undefined;
  const aptitudeInsights = buildAptitudeInsights(
    adaptiveSubtags,
    streamByDifficulty,
    streamMcq.streamAptitudeScore,
    streamMcq.streamAptitudeDetails?.correctCount,
    streamMcq.streamAptitudeDetails?.totalQuestions,
  );

  const learnerCtx = learnerContextOf(attempt);
  const adaptiveCtx = adaptiveData
    ? {
        overallAccuracy: toScalar(adaptiveData["overallAccuracy"]),
        aptitudeLevel: toScalar(adaptiveData["aptitudeLevel"]),
        confidenceTag:
          typeof adaptiveData["confidenceTag"] === "string"
            ? (adaptiveData["confidenceTag"] as string)
            : null,
        accuracyBySubtag:
          typeof adaptiveData["accuracyBySubtag"] === "object" && adaptiveData["accuracyBySubtag"] !== null
            ? (adaptiveData["accuracyBySubtag"] as Record<string, unknown>)
            : null,
      }
    : undefined;
  const synthesis = await runCollegeSynthesis(deps.transport, COLLEGE_SYNTHESIS_POLICY, deps.meter, {
    student: {
      riasec_scores: scored.riasecPercentages,
      riasec_code: scored.riasecCode,
      big_five_scores: scored.bigFive,
      work_values: scored.values,
      knowledge_score: effectiveKnowledgeScore ?? undefined,
      knowledge_details: streamMcq.knowledgeDetails ?? undefined,
      stream_aptitude_score: streamMcq.streamAptitudeScore ?? undefined,
      stream_aptitude_details: streamMcq.streamAptitudeDetails
        ? { ...streamMcq.streamAptitudeDetails, aptitudeInsights }
        : undefined,
      stream: learnerCtx.programName ?? learnerCtx.selectedStream ?? attempt.stream_id ?? undefined,
      degreeLevel: learnerCtx.degreeLevel,
    },
    context: {
      adaptive: adaptiveCtx,
      aptitudeInsights: aptitudeInsights
        ? {
            strongTopics: aptitudeInsights.strongTopics,
            weakTopics: aptitudeInsights.weakTopics,
            pattern: aptitudeInsights.pattern,
            recommendation: aptitudeInsights.recommendation,
            score: aptitudeInsights.score,
          }
        : null,
    },
  });
  // Matching: RAG retrieval → narration → deterministic finalize.
  // Failure here fails the whole analysis typed with NO partial apply
  // (the source deletes the stored result and 500s — the worker writes
  // nothing until the full output validates).
  const aptitudeOverallPercent = (() => {
    const raw = adaptiveData?.["overallAccuracy"];
    const parsed = typeof raw === "number" ? raw : parseFloat(String(raw ?? ""));
    return Number.isFinite(parsed) ? (parsed as number) : null;
  })();
  const careerFit = await runMatchingFn(
    {
      creds: deps.creds,
      embedding: deps.embedding,
      transport: deps.transport,
      meter: deps.meter,
      fetchFn: deps.fetchFn,
    },
    {
      riasecCode: scored.riasecCode,
      riasecPercentages: scored.riasecPercentages,
      bigFive: scored.bigFive,
      values: scored.values,
      knowledgeScore: effectiveKnowledgeScore,
      knowledgeStrengths: streamMcq.knowledgeDetails?.strongTopics ?? [],
      knowledgeWeaknesses: streamMcq.knowledgeDetails?.weakTopics ?? [],
      streamAptitudeScore: streamMcq.streamAptitudeScore,
      streamAptitudeDetails: streamMcq.streamAptitudeDetails as Record<string, unknown> | null | undefined,
      adaptiveAccuracyBySubtag:
        adaptiveData && typeof adaptiveData["accuracyBySubtag"] === "object" && adaptiveData["accuracyBySubtag"] !== null
          ? (adaptiveData["accuracyBySubtag"] as Record<string, unknown>)
          : undefined,
      aptitudeOverallPercent: aptitudeOverallPercent ?? undefined,
      stream: learnerCtx.programName ?? learnerCtx.selectedStream ?? attempt.stream_id ?? undefined,
      degreeLevel: learnerCtx.degreeLevel,
      profileNarrative: synthesis.profileNarrative,
      adaptiveSummary: adaptiveCtx,
    },
  );
  // Fix: build structured profileSnapshot deterministically from same attempt snapshot + scores used for analysis (checkpointed)
  const completedAt = new Date().toISOString(); // defined analysis-completion timestamp, preserved across retries via checkpoint
  const getTop = (obj: Record<string, number>, n: number): Array<[string, number]> =>
    Object.entries(obj)
      .sort((a, b) => (b[1] as number) - (a[1] as number))
      .slice(0, n) as Array<[string, number]>;
  const riasecEntries = Object.entries(scored.riasecScores);
  const riasecProfile = [...riasecEntries].sort((a, b) => (b[1] as number) - (a[1] as number)).slice(0, 3) as Array<[string, number]>;
  const profileSnapshot = {
    grade_level: attempt.grade_level as string,
    stream_id: (attempt.stream_id as string | null) ?? null,
    started_at: (attempt.started_at as string | null) ?? null,
    completed_at: completedAt,
    riasec_profile: riasecProfile,
    top_big_five: getTop(scored.bigFive as Record<string, number>, 3),
    top_values: getTop(scored.values as Record<string, number>, 3),
    top_employability: getTop(scored.employability as Record<string, number>, 3),
    stream_aptitude_percentage: streamMcq.streamAptitudeScore ?? null,
    knowledge_percentage: effectiveKnowledgeScore ?? null,
  };
  // Preserve validated adaptive linkage — do not re-read before save (revision fidelity, Fix 4)
  const preservedAdaptiveSessionId =
    adaptiveData && typeof attempt.adaptive_aptitude_session_id === "string" && UUID_RE.test(attempt.adaptive_aptitude_session_id)
      ? attempt.adaptive_aptitude_session_id
      : null;
  const output: AnalyzeOutput = {
    gradeLevel: "college",
    scores: {
      riasecScores: scored.riasecScores,
      riasecCode: scored.riasecCode,
      riasecPercentages: scored.riasecPercentages,
      bigFive: scored.bigFive,
      values: scored.values,
      employability: scored.employability,
      aptitudePercentage: scored.aptitudePercentage,
      knowledgePercentage: scored.knowledgePercentage,
      streamAptitudeScore: streamMcq.streamAptitudeScore,
      knowledgeScore: effectiveKnowledgeScore,
    },
    synthesis,
    careerFit,
    adaptiveAptitudeSessionId: preservedAdaptiveSessionId,
    aptitudeScores: adaptiveData ? (adaptiveData as Record<string, unknown>) : null,
    aptitudeOverall: aptitudeOverallPercent,
    streamAptitudeDetails: streamMcq.streamAptitudeDetails
      ? ({ ...streamMcq.streamAptitudeDetails, aptitudeInsights } as unknown as Record<string, unknown>)
      : null,
    knowledgeDetails: streamMcq.knowledgeDetails ? (streamMcq.knowledgeDetails as unknown as Record<string, unknown>) : null,
    profileSnapshot,
  };
  await submitProposalFn(
    deps.creds,
    {
      attemptId: input.attemptId,
      operationId: input.operationId,
      report: output,
      expectedUpdatedAt: typeof attempt.updated_at === "string" ? attempt.updated_at : undefined,
    },
    deps.fetchFn,
  );
  return output;
}

function toScalar(value: unknown): number | string | null {
  return typeof value === "number" || typeof value === "string" ? value : null;
}
