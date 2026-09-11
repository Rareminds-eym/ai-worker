import { GradeSubmissionOutputSchema } from "@rareminds-eym/ai-protocol";
import type {
  GradeSubmissionAnswer,
  GradeSubmissionInput,
  GradeSubmissionOutput,
  LteDecision,
  RubricRow,
} from "@rareminds-eym/ai-protocol";
import { z } from "zod";
import type { Meter, ModelPolicy, ModelTransport } from "../../integrations/llm/client.js";
import { chatWithFallback } from "../../integrations/llm/runner.js";
import {
  buildEvaluationMessages,
  buildEvaluationUserContent,
  MAX_PROMPT_CHARS,
  MIN_AI_CONFIDENCE,
} from "./prompts/lte/evaluation-v1.js";

/**
 * LTE evaluation runner (`grade-submission`).
 *
 * Verbatim port of the reasoning path in LTE
 * `functions/lib/artifact-evaluator/artifact-evaluator.ts`
 * (`evaluateArtifactSubmissionCore`) plus its deterministic helpers from
 * `response-schema.ts`. Persistence (`processAndSaveArtifactEvaluation`),
 * extraction, R2, metrics and submission lifecycle stay in LTE.
 */

export const LTE_CRITERIA_LABELS = [
  "Completeness",
  "Accuracy",
  "Evidence use",
  "Judgement",
  "Next action",
] as const;

const LTE_LEVELS = [
  "Not demonstrated",
  "Partially demonstrated",
  "Demonstrated",
  "Strongly demonstrated",
] as const;

/** Strict model-response schema (LTE `AI_RESPONSE_SCHEMA`, Part 5). Provider format — lives here, not in protocol. */
const EvaluationModelResponseSchema = z.object({
  overallScore: z.number().min(0).max(100),
  confidence: z.number().min(0).max(100),
  decision: z.enum(["pass", "revise_and_resubmit", "human_review"]),
  stage1SubmissionCheck: z.object({ isAssessable: z.boolean(), notes: z.string() }),
  stage2CriticalFailures: z.object({ hasFailure: z.boolean(), failuresFound: z.array(z.string()) }),
  rubricRows: z
    .array(
      z.object({
        label: z.enum(LTE_CRITERIA_LABELS),
        score: z.number().int().min(0).max(3),
        maxScore: z.literal(3),
        level: z.enum(LTE_LEVELS),
        evidence: z.string(),
        tone: z.enum(["success", "warning", "error"]),
        feedback: z.string().optional(),
      }),
    )
    .length(5)
    .refine((rows) => new Set(rows.map((r) => r.label)).size === 5, {
      message: "rubric rows must cover all five criteria exactly once",
    }),
  feedback: z.string(),
  singleImprovementPoint: z.string(),
});

type ParsedEvaluationResponse = z.infer<typeof EvaluationModelResponseSchema>;

export function normalizeForEvidenceMatching(text: string): string {
  return text
    .toLowerCase()
    .replace(/[“”«»]/g, '"')
    .replace(/[‘’`´]/g, "'")
    .replace(/[–—]/g, "-")
    .replace(/…/g, "...")
    .replace(/\s+/g, " ")
    .trim();
}

const BANNED_EVIDENCE = new Set(["", "e", "n/a", "na", "none"]);

/**
 * Verbatim evidence verification (Part 4): every quote must appear verbatim
 * in the submission and must not be template-only. Unverifiable rows are
 * blanked, zeroed and flagged.
 */
export function validateRubricEvidence(
  rows: ParsedEvaluationResponse["rubricRows"],
  answers: GradeSubmissionAnswer[],
): { rows: RubricRow[]; failed: boolean } {
  const haystacks = answers.flatMap((a) => [
    normalizeForEvidenceMatching(a.textResponse ?? ""),
    normalizeForEvidenceMatching(a.fileContentSnippet ?? ""),
  ]);
  const templateTexts = answers
    .map((a) => normalizeForEvidenceMatching(a.templateContent ?? ""))
    .filter((t) => t.length > 0);
  let failed = false;
  const validated = rows.map((row) => {
    const evidence = row.evidence ?? "";
    const normalized = normalizeForEvidenceMatching(evidence);
    const isBanned = BANNED_EVIDENCE.has(normalized);
    const isVerbatim = !isBanned && haystacks.some((h) => h.includes(normalized));
    const isTemplateOnly =
      isVerbatim && templateTexts.length > 0 && templateTexts.some((t) => t.includes(normalized));
    if (!isVerbatim || isTemplateOnly) {
      failed = true;
      return { ...row, evidence: "", score: 0, evidenceValid: false } as RubricRow;
    }
    return { ...row, evidenceValid: true } as RubricRow;
  });
  return { rows: validated, failed };
}

/** Deterministic tone from score; model tone is discarded. */
export function deriveTone(score: number): "success" | "warning" | "error" {
  if (score === 0) return "error";
  if (score === 1) return "warning";
  return "success";
}

/** Model arithmetic is never trusted; the caller overwrites with this. */
export function recomputeOverallScore(rows: Array<{ score: number }>): number {
  const sum = rows.reduce((acc, row) => acc + row.score, 0);
  return Math.round((sum / 15) * 100);
}

/** Backend is the source of truth for the decision (spec order, later rules win). */
export function enforceValidatedDecision(params: {
  llmDecision: LteDecision;
  confidence: number;
  evidenceFailed: boolean;
  hasCriticalFailure: boolean;
  hasSubparCriterion: boolean;
  isAssessable: boolean;
}): LteDecision {
  let decision = params.llmDecision;
  if (params.hasSubparCriterion) decision = "revise_and_resubmit";
  if (params.hasCriticalFailure) decision = "revise_and_resubmit";
  if (params.confidence < MIN_AI_CONFIDENCE) decision = "human_review";
  if (!params.isAssessable) decision = "human_review";
  if (params.evidenceFailed) decision = "revise_and_resubmit";
  return decision;
}

export function calculateArtifactXp(isPass: boolean, isPractice: boolean, attemptNo: number): number {
  if (!isPass) return 1;
  if (isPractice) return 2;
  return attemptNo === 1 ? 20 : attemptNo === 2 ? 15 : 10;
}

export function computeEventType(
  decision: LteDecision,
  artifactType: "practice" | "final",
  attemptNo: number,
): string | null {
  if (decision === "human_review") return null;
  if (artifactType === "practice") {
    return decision === "pass" ? "practice_artifact_accepted" : "practice_artifact_failed";
  }
  return decision === "pass" ? `final_artifact_accepted_${Math.min(3, attemptNo)}` : "final_artifact_failed";
}

export interface SubmissionCheck {
  isAssessable: boolean;
  notes: string;
}

/** Deterministic assessability gate: unreadable file answers route to human review. */
export function checkArtifactAssessability(input: GradeSubmissionInput): SubmissionCheck {
  const fileQuestions = input.questions.filter((q) => q.responseType === "file");
  if (fileQuestions.length === 0) {
    return { isAssessable: true, notes: "No file-based questions in this submission." };
  }
  const unreadable: string[] = [];
  for (const question of fileQuestions) {
    const answer = input.answers.find((a) => a.questionId === question.id);
    const snippet = answer?.fileContentSnippet?.trim() ?? "";
    if (!snippet) {
      unreadable.push(answer?.fileName || `(missing file for question "${question.title}")`);
    }
  }
  if (unreadable.length > 0) {
    return {
      isAssessable: false,
      notes: `Unable to extract readable content from: ${unreadable.join(", ")}. File content is required for assessment.`,
    };
  }
  return {
    isAssessable: true,
    notes: "All submitted files were successfully read and are available for assessment.",
  };
}

function extractionCharCounts(input: GradeSubmissionInput): Record<string, number> {
  return Object.fromEntries(input.answers.map((a) => [a.questionId, a.fileContentSnippet?.length ?? 0]));
}

/**
 * Deterministic fallback evaluator. P0-1: a fallback evaluation must NEVER
 * award XP or pass — always human_review with score 0 and XP 0.
 */
export function generateFallbackEvaluation(input: GradeSubmissionInput): GradeSubmissionOutput {
  const passingThreshold = input.passingScore ?? 60;
  const questionCount = Math.max(1, input.questions.length);
  const validAnswers = input.answers.filter(
    (a) =>
      (a.textResponse && a.textResponse.trim().length >= 10) ||
      (a.urlResponse && a.urlResponse.trim().length >= 5) ||
      (a.fileName && a.fileContentSnippet && a.fileContentSnippet.trim().length >= 10),
  );
  const isComplete = validAnswers.length >= questionCount;
  const stage1Check: SubmissionCheck = {
    isAssessable: isComplete,
    notes: isComplete
      ? "Submission check passed: All required artifact sections present and readable."
      : "Submission check failed: One or more required prompt responses are missing or too brief.",
  };
  const stage2Failures = { hasFailure: false, failuresFound: [] as string[] };
  const rubricRows: RubricRow[] = LTE_CRITERIA_LABELS.map((label) => ({
    label,
    score: 0,
    maxScore: 3 as const,
    level: "Not demonstrated" as const,
    evidence: "Not evaluated by AI; awaiting manual review.",
    evidenceValid: false,
    tone: "warning" as const,
    feedback: `Manual review required for ${label.toLowerCase()}.`,
  }));
  return {
    overallScore: 0,
    passingScore: passingThreshold,
    confidence: 0,
    decision: "human_review",
    stage1SubmissionCheck: stage1Check,
    stage2CriticalFailures: stage2Failures,
    rubricRows,
    feedback: "AI evaluation is unavailable; a human reviewer must evaluate this submission.",
    singleImprovementPoint: "Wait for a human reviewer to evaluate this artifact.",
    calculatedXp: 0,
    modelUsed: "fallback-rules-engine",
    provider: "fallback",
    requiresManualReview: true,
    evaluationSource: "fallback",
    eventType: null,
    debugTelemetry: {
      provider: "fallback",
      latencyMs: null,
      modelUsed: "fallback-rules-engine",
      calculatedXp: 0,
      confidence: 0,
      validatedDecision: "human_review",
      wasDecisionOverridden: false,
      extractionCharCounts: extractionCharCounts(input),
      promptCharCount: null,
      stage1Check,
      stage2Failures,
    },
  };
}

export function generateUnassessableResult(
  input: GradeSubmissionInput,
  submissionCheck: SubmissionCheck,
): GradeSubmissionOutput {
  const fallback = generateFallbackEvaluation(input);
  const rubricRows: RubricRow[] = LTE_CRITERIA_LABELS.map((label) => ({
    label,
    score: 0,
    maxScore: 3 as const,
    level: "Not demonstrated" as const,
    evidence: "Artifact file content could not be read.",
    evidenceValid: false,
    tone: "error" as const,
    feedback: `Cannot score ${label.toLowerCase()} because the artifact file content was unreadable.`,
  }));
  return {
    ...fallback,
    stage1SubmissionCheck: submissionCheck,
    rubricRows,
    feedback: "The submitted file(s) could not be read or parsed. A human reviewer must evaluate this submission.",
    singleImprovementPoint: "Re-upload the artifact in a readable format (XLSX, XLS, CSV, PDF, DOCX, TXT, MD).",
    modelUsed: "file-extraction-gate",
    debugTelemetry: {
      ...fallback.debugTelemetry,
      modelUsed: "file-extraction-gate",
      stage1Check: submissionCheck,
    },
  };
}

/**
 * Bounded evaluation runner: assessability gate (no spend) → single model
 * call → strict parse → deterministic validation → validated proposal. Any
 * transport/parse failure falls through to the deterministic fallback —
 * this runner never throws for evaluation failures (source parity). Only
 * invalid input (rejected at admission) is a typed error.
 */
export async function runGradeSubmission(
  transport: ModelTransport,
  policy: ModelPolicy,
  meter: Meter,
  input: GradeSubmissionInput,
): Promise<GradeSubmissionOutput> {
  const passingScore = input.passingScore ?? 60;
  const submissionCheck = checkArtifactAssessability(input);
  if (!submissionCheck.isAssessable) {
    return generateUnassessableResult(input, submissionCheck);
  }
  const promptContent = buildEvaluationUserContent(
    {
      questions: input.questions,
      answers: input.answers,
      evaluationContext: input.evaluationContext,
      artifactType: input.artifactType,
      passingScore,
      attemptNo: input.attemptNo,
    },
    passingScore,
  );
  const finalPrompt =
    promptContent.length > MAX_PROMPT_CHARS
      ? buildEvaluationUserContent(
          {
            questions: input.questions,
            answers: input.answers,
            evaluationContext: input.evaluationContext,
            artifactType: input.artifactType,
            passingScore,
            attemptNo: input.attemptNo,
          },
          passingScore,
          MAX_PROMPT_CHARS,
        )
      : promptContent;
  const modelToUse = policy.models[0] ?? "google/gemini-2.5-flash";
  const startedAt = Date.now();
  let rawContent: string;
  try {
    const outcome = await chatWithFallback(transport, policy, buildEvaluationMessages(finalPrompt), meter);
    rawContent = outcome.text;
  } catch {
    return generateFallbackEvaluation(input);
  }
  const latencyMs = Date.now() - startedAt;
  let parsed: ParsedEvaluationResponse;
  try {
    const cleaned = rawContent.replace(/```(json)?/g, "").trim();
    parsed = EvaluationModelResponseSchema.parse(JSON.parse(cleaned));
  } catch {
    return generateFallbackEvaluation(input);
  }
  const fallback = generateFallbackEvaluation(input);
  const { rows: evidenceCheckedRows, failed: evidenceFailed } = validateRubricEvidence(
    parsed.rubricRows,
    input.answers,
  );
  const rubricRows = evidenceCheckedRows.map((row) => ({ ...row, tone: deriveTone(row.score) }));
  const overallScore = recomputeOverallScore(rubricRows);
  const hasCriticalFailure =
    Boolean(parsed.stage2CriticalFailures.hasFailure) ||
    (parsed.stage2CriticalFailures.failuresFound && parsed.stage2CriticalFailures.failuresFound.length > 0);
  const hasSubparCriterion = rubricRows.some((r) => r.score < 2);
  const validatedDecision = enforceValidatedDecision({
    llmDecision: parsed.decision,
    confidence: parsed.confidence,
    evidenceFailed,
    hasCriticalFailure,
    hasSubparCriterion,
    isAssessable: parsed.stage1SubmissionCheck.isAssessable,
  });
  const wasDecisionOverridden = validatedDecision !== parsed.decision;
  const isPass = validatedDecision === "pass";
  const isPractice = input.artifactType === "practice";
  const calculatedXp =
    validatedDecision === "human_review" ? 0 : calculateArtifactXp(isPass, isPractice, input.attemptNo);
  const feedback = wasDecisionOverridden
    ? validatedDecision === "human_review"
      ? "AI evaluation was routed for human review; a reviewer will assess this submission."
      : "Revise and resubmit required."
    : parsed.feedback ||
      (isPass ? "Pass: All essential criteria demonstrated." : "Revise and resubmit required.");
  const checked = GradeSubmissionOutputSchema.safeParse({
    overallScore,
    passingScore,
    confidence: parsed.confidence,
    decision: validatedDecision,
    stage1SubmissionCheck: parsed.stage1SubmissionCheck,
    stage2CriticalFailures: parsed.stage2CriticalFailures,
    rubricRows,
    feedback,
    singleImprovementPoint: parsed.singleImprovementPoint || fallback.singleImprovementPoint,
    calculatedXp,
    modelUsed: modelToUse,
    provider: "openrouter",
    requiresManualReview: false,
    evaluationSource: "ai",
    eventType: computeEventType(validatedDecision, input.artifactType, input.attemptNo),
    debugTelemetry: {
      provider: "openrouter",
      latencyMs,
      modelUsed: modelToUse,
      calculatedXp,
      confidence: parsed.confidence,
      validatedDecision,
      wasDecisionOverridden,
      extractionCharCounts: extractionCharCounts(input),
      promptCharCount: promptContent.length,
      stage1Check: parsed.stage1SubmissionCheck,
      stage2Failures: parsed.stage2CriticalFailures,
    },
  });
  if (!checked.success) {
    // Defensive: constructed from validated parts, so unreachable — but a
    // proposal must never cross the wire unvalidated. Degrade, never throw.
    return generateFallbackEvaluation(input);
  }
  return checked.data;
}
