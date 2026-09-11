/**
 * Deterministic match scoring (pure domain, no I/O).
 *
 * Port of the cluster-scoring functions from SkillPassport
 * `functions/api/assessment/services/core/scoring-service.ts`:
 * full-code Interest Fit, Capability/Cognitive Fit, learning-preference and
 * Big Five Personality Fits, Knowledge/Values/Stream-Aptitude Fits, and the
 * college 6-component `calculateCollegeMatchScore`. Only the functions the
 * cluster pipeline calls are ported (the `*FromDemand` variants are unused
 * by clustering — they stay in Pages).
 */

/** Minimal learner shape the scorers read (mirrors StudentProfile fields). */
export interface MatchStudent {
  riasec_scores: Record<string, number>;
  strength_scores: Array<{ dimension: string; average: number; ratings: number[] }>;
  aptitude_overall?: number;
  accuracy_by_subtag?: Record<string, number>;
  learning_preferences?: Record<string, unknown>;
  big_five_scores?: Record<string, number>;
  work_values?: Record<string, number>;
  knowledge_score?: number;
  stream_aptitude_score?: number;
}

export interface CollegeMatchScores {
  interestFit: number;
  cognitiveFit: number;
  streamAptitudeFit: number;
  personalityFit: number;
  knowledgeFit: number;
  valuesFit: number;
  final: number;
}

/**
 * Full-code Interest Fit (no C-Index). Scores the interest profile against an
 * occupation's full RIASEC code using Holland hexagon distance.
 * Credit: 0→1.0, 1→0.75, 2→0.40, 3→0.05.
 */
export function calculateInterestFitFullCode(
  studentRIASEC: Record<string, number>,
  jobCode: string,
): number {
  const pos: Record<string, number> = { r: 0, i: 1, a: 2, s: 3, e: 4, c: 5 };
  const credit: Record<number, number> = { 0: 1.0, 1: 0.75, 2: 0.4, 3: 0.05 };

  const scoreByLetter: Record<string, number> = {};
  let topLetter = "";
  let topScore = -1;
  for (const [code, score] of Object.entries(studentRIASEC)) {
    const letter = code[0].toLowerCase();
    scoreByLetter[letter] = score;
    if (score > topScore) {
      topScore = score;
      topLetter = letter;
    }
  }
  if (!topLetter || pos[topLetter] === undefined) return 50;

  const letters = (jobCode || "")
    .toLowerCase()
    .split("")
    .filter((l) => pos[l] !== undefined)
    .slice(0, 3);
  if (letters.length === 0) return 50;

  let weighted = 0;
  let max = 0;
  for (const letter of letters) {
    const direct = Math.abs((pos[topLetter] as number) - (pos[letter] as number));
    const distance = Math.min(direct, 6 - direct);
    const c = credit[distance] ?? 0.05;
    weighted += (scoreByLetter[letter] ?? 0) * c;
    max += 100 * c;
  }
  if (max === 0) return 50;
  return Math.max(0, Math.min(100, (weighted / max) * 100));
}

/**
 * Calculate Capability Fit using character strengths + cognitive fit.
 * Formula: (Character Strength × 0.6) + (Cognitive Fit × 0.4).
 * Empty strengths fall back to Cognitive Fit alone (college has no
 * character-strengths section) rather than a flat neutral 50.
 */
export function calculateCapabilityFit(
  strengthScores: Array<{ dimension: string; average: number; ratings: number[] }>,
  aptitudeOverall?: number,
  accuracyBySubtag?: Record<string, number>,
  jobRIASEC?: string,
): number {
  let cognitivePercent = (aptitudeOverall || 0.5) * 100;
  if (accuracyBySubtag && jobRIASEC && Object.keys(accuracyBySubtag).length > 0) {
    cognitivePercent = calculateCognitiveProfileFit(accuracyBySubtag, jobRIASEC);
  }
  if (!strengthScores || strengthScores.length === 0) {
    return Math.max(0, Math.min(100, cognitivePercent));
  }
  const characterStrengthPercent =
    strengthScores.reduce((sum, s) => sum + (s.average / 5) * 100, 0) / strengthScores.length;
  const combined = characterStrengthPercent * 0.6 + cognitivePercent * 0.4;
  return Math.max(0, Math.min(100, combined));
}

/**
 * Cognitive Fit from the job's cognitive demands vs adaptive-aptitude
 * subtag accuracies. Requirement keywords MUST be adaptive-subtag taxonomy
 * (verbal/logical/spatial/numerical/data/pattern) — O*NET ability names
 * never match and would silently score as unmeasured.
 */
function calculateCognitiveProfileFit(
  accuracyBySubtag: Record<string, number>,
  jobRIASEC: string,
): number {
  const cognitiveRequirements: Record<string, Record<string, number>> = {
    r: { spatial: 0.5, numerical: 0.3, pattern: 0.2 },
    i: { logical: 0.35, numerical: 0.25, data: 0.25, pattern: 0.15 },
    a: { spatial: 0.4, verbal: 0.35, pattern: 0.25 },
    s: { verbal: 0.6, logical: 0.2, data: 0.2 },
    e: { verbal: 0.4, numerical: 0.3, data: 0.3 },
    c: { numerical: 0.4, data: 0.35, pattern: 0.25 },
  };
  const jobCode = jobRIASEC[0].toLowerCase();
  const requirements = cognitiveRequirements[jobCode];
  if (!requirements || Object.keys(requirements).length === 0) return 50;

  let totalWeightedFit = 0;
  let totalWeight = 0;
  for (const [requirement, weight] of Object.entries(requirements)) {
    let bestMatch: number | undefined;
    for (const [subtag, score] of Object.entries(accuracyBySubtag)) {
      if (subtag.toLowerCase().includes(requirement.toLowerCase())) {
        bestMatch = Math.max(bestMatch ?? 0, score);
      }
    }
    if (bestMatch == null) continue;
    totalWeightedFit += bestMatch * weight;
    totalWeight += weight;
  }
  if (totalWeight === 0) return 50;
  return Math.max(0, Math.min(100, totalWeightedFit / totalWeight));
}

/**
 * Personality Fit from learning-preferences diversity.
 * Base 60% + 10% per unique preference (max 30%).
 */
export function calculatePersonalityFit(learningPreferences?: Record<string, unknown>): number {
  if (!learningPreferences || Object.keys(learningPreferences).length === 0) return 50;
  const diversityBonus = Math.min(Object.keys(learningPreferences).length * 10, 30);
  return Math.max(50, Math.min(100, 60 + diversityBonus));
}

/**
 * Personality Fit from Big Five. Maps the role's primary RIASEC letter to
 * rewarded traits, scores 1-5 traits as 0-100 against those weights.
 */
export function calculateBigFivePersonalityFit(
  bigFive?: Record<string, number>,
  jobRIASEC?: string,
): number {
  if (!bigFive || Object.keys(bigFive).length === 0) return 50;
  const s: Record<string, number> = {};
  for (const [k, v] of Object.entries(bigFive)) s[k[0].toLowerCase()] = ((v - 1) / 4) * 100;
  const req: Record<string, Record<string, number>> = {
    r: { c: 0.4, e: 0.2, o: 0.2, a: 0.2 },
    i: { o: 0.4, c: 0.3, e: 0.15, a: 0.15 },
    a: { o: 0.5, e: 0.3, a: 0.2 },
    s: { a: 0.4, e: 0.3, o: 0.15, c: 0.15 },
    e: { e: 0.4, c: 0.3, a: 0.15, o: 0.15 },
    c: { c: 0.5, a: 0.25, o: 0.1, e: 0.15 },
  };
  const w = req[(jobRIASEC?.[0] || "i").toLowerCase()] || req["i"];
  let fit = 0;
  let tot = 0;
  for (const [dim, weight] of Object.entries(w as Record<string, number>)) {
    fit += (s[dim] ?? 50) * (weight as number);
    tot += weight as number;
  }
  return tot ? Math.max(0, Math.min(100, fit / tot)) : 50;
}

/** Knowledge Fit — the scored domain-knowledge percentage (0-100). */
export function calculateKnowledgeFit(knowledgeScore?: number): number {
  if (knowledgeScore == null) return 50;
  return Math.max(0, Math.min(100, knowledgeScore));
}

/**
 * Values Fit — aligns the top-3 work values to the reward profile of the
 * role's primary RIASEC letter.
 */
export function calculateValuesFit(
  workValues?: Record<string, number>,
  jobRIASEC?: string,
): number {
  if (!workValues || Object.keys(workValues).length === 0) return 50;
  const weights: Record<string, Record<string, number>> = {
    r: { Security: 0.25, Financial: 0.25, Autonomy: 0.2, Impact: 0.15, Leadership: 0.15 },
    i: { Autonomy: 0.3, Impact: 0.25, Achievement: 0.25, Creativity: 0.1, Financial: 0.1 },
    a: { Creativity: 0.35, Impact: 0.25, Autonomy: 0.2, Achievement: 0.1, Financial: 0.1 },
    s: { Impact: 0.4, Security: 0.25, Autonomy: 0.15, Achievement: 0.1, Financial: 0.1 },
    e: { Financial: 0.3, Leadership: 0.3, Status: 0.25, Impact: 0.1, Autonomy: 0.05 },
    c: { Security: 0.35, Financial: 0.3, Autonomy: 0.15, Achievement: 0.1, Impact: 0.1 },
  };
  const w = weights[(jobRIASEC?.[0] || "i").toLowerCase()] || weights["i"];
  const top = Object.entries(workValues)
    .sort(([, a], [, b]) => b - a)
    .slice(0, 3);
  let score = 0;
  for (const [value, raw] of top) score += (((raw - 1) / 4) * 100) * ((w as Record<string, number>)[value] || 0.1);
  return Math.max(0, Math.min(100, score));
}

/** Stream Aptitude Fit — stream-specific MCQ percentage (0-100). */
export function calculateStreamAptitudeFit(streamAptitudeScore?: number): number {
  if (streamAptitudeScore == null) return 50;
  return Math.max(0, Math.min(100, streamAptitudeScore));
}

/**
 * College 6-component match score.
 * final = IF×0.35 + CF×0.20 + SAF×0.12 + PF×0.15 + KF×0.10 + VF×0.08.
 * NOTE: the cluster demand-override in clusters.ts uses DIFFERENT weights
 * (0.25/0.20/0.15/0.18/0.12/0.10) — both verbatim from source, do not unify.
 */
export function calculateCollegeMatchScore(student: MatchStudent, jobRIASEC: string): CollegeMatchScores {
  const interestFit = calculateInterestFitFullCode(student.riasec_scores, jobRIASEC);
  const cognitiveFit = calculateCapabilityFit(
    student.strength_scores,
    student.aptitude_overall,
    student.accuracy_by_subtag,
    jobRIASEC,
  );
  const streamAptitudeFit = calculateStreamAptitudeFit(student.stream_aptitude_score);
  const personalityFit = calculateBigFivePersonalityFit(student.big_five_scores, jobRIASEC);
  const knowledgeFit = calculateKnowledgeFit(student.knowledge_score);
  const valuesFit = calculateValuesFit(student.work_values, jobRIASEC);

  const final = Math.round(
    interestFit * 0.35 +
      cognitiveFit * 0.2 +
      streamAptitudeFit * 0.12 +
      personalityFit * 0.15 +
      knowledgeFit * 0.1 +
      valuesFit * 0.08,
  );
  const clamp = (v: number): number => Math.round(Math.max(0, Math.min(100, v)));
  return {
    interestFit: clamp(interestFit),
    cognitiveFit: clamp(cognitiveFit),
    streamAptitudeFit: clamp(streamAptitudeFit),
    personalityFit: clamp(personalityFit),
    knowledgeFit: clamp(knowledgeFit),
    valuesFit: clamp(valuesFit),
    final: Math.max(0, Math.min(100, final)),
  };
}
