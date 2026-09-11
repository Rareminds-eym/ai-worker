/**
 * College deterministic scoring (pure domain, no I/O).
 *
 * Verbatim logic port of SkillPassport
 * `functions/api/assessment/services/analyzers/analysis-college.ts`
 * scoring steps (RIASEC/BigFive/values/employability+SJT/section
 * aptitude-knowledge aggregation, RIASEC percentages/code, aptitude
 * insights) plus `flattenAccuracyBySubtag`.
 *
 * Reads (attempt, questions, sections) arrive via scoped tools; writes stay
 * in Pages. Stream-MCQ scoring (`career_assessment_ai_questions`) and
 * adaptive results have no gateway read yet — the Workflow passes nulls and
 * the synthesis runs on available scores. Unused import note: the source
 * imports `createLTEClient` but never calls it — no LTE dependency exists.
 */

export interface CollegeScoringQuestion {
  id: string;
  section_id: string | null;
  category_mapping: unknown;
  metadata: unknown;
  question_type: string | null;
  correct_answer?: unknown;
}

export interface CollegeScoringSection {
  id: string;
  name: string;
}

export interface CollegeAptitudeInsights {
  score: number | null;
  strongTopics: string[];
  weakTopics: string[];
  pattern: string;
  recommendation: string;
  correctCount?: number;
  totalQuestions?: number;
}

const RIASEC_LETTER_MAP: Record<string, string> = {
  R: "realistic",
  I: "investigative",
  A: "artistic",
  S: "social",
  E: "enterprising",
  C: "conventional",
};

const BIGFIVE_LETTER_MAP: Record<string, string> = {
  O: "openness",
  C: "conscientiousness",
  E: "extraversion",
  A: "agreeableness",
  N: "neuroticism",
};

const RIASEC_KEYS = ["realistic", "investigative", "artistic", "social", "enterprising", "conventional"];

/** Holland hexagon order for deterministic tie-breaking (source parity). */
const HOLLAND_HEXAGON = ["E", "I", "A", "S", "C", "R"];

function zeroRiasec(): Record<string, number> {
  return { realistic: 0, investigative: 0, artistic: 0, social: 0, enterprising: 0, conventional: 0 };
}

export function getTopCategories(scores: Record<string, number>): string[] {
  return Object.entries(scores)
    .sort(([keyA, scoreA], [keyB, scoreB]) => {
      if (scoreA !== scoreB) return scoreB - scoreA;
      return HOLLAND_HEXAGON.indexOf(keyA[0].toUpperCase()) - HOLLAND_HEXAGON.indexOf(keyB[0].toUpperCase());
    })
    .slice(0, 3)
    .map(([key]) => key[0].toUpperCase());
}

/**
 * Flatten adaptive `accuracy_by_subtag` ({ subtag: { accuracy } }) into
 * { subtag: number } (0-100) for the scoring service.
 */
export function flattenAccuracyBySubtag(
  raw: Record<string, unknown> | null | undefined,
): Record<string, number> | undefined {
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

function mean2(ratings: number[]): number {
  return Math.round((ratings.reduce((a, b) => a + b, 0) / ratings.length) * 100) / 100;
}

export interface CollegeScoreResult {
  riasecScores: Record<string, number>;
  riasecCode: string;
  riasecPercentages: Record<string, number>;
  bigFive: Record<string, number>;
  values: Record<string, number>;
  employability: Record<string, number>;
  aptitudePercentage: number | null;
  knowledgePercentage: number | null;
}

/**
 * Deterministic college scoring. Section names arrive via `sections:get`;
 * without them every branch is skipped and validity fails typed downstream
 * (never silent zeros — empty means INVALID_INPUT, mirroring the source 400).
 */
export function scoreCollege(
  allResponses: Record<string, unknown>,
  questions: CollegeScoringQuestion[],
  sections: CollegeScoringSection[] = [],
): CollegeScoreResult {
  const questionMap = new Map<string, CollegeScoringQuestion>(questions.map((q) => [q.id, q]));
  const sectionById = new Map<string, string>(sections.map((s) => [s.id, s.name]));

  const riasecScores = zeroRiasec();
  const riasecCounts = zeroRiasec();
  const bigFiveScores: Record<string, number[]> = {
    openness: [],
    conscientiousness: [],
    extraversion: [],
    agreeableness: [],
    neuroticism: [],
  };
  const valuesScores: Record<string, number[]> = {};
  const employabilityScores: Record<string, number[]> = {};
  let sjtCredits = 0;
  let sjtCount = 0;
  let aptitudeCorrect = 0;
  let aptitudeTotal = 0;
  let knowledgeCorrect = 0;
  let knowledgeTotal = 0;

  for (const [uuid, answer] of Object.entries(allResponses)) {
    const question = questionMap.get(uuid);
    if (!question) continue;
    const sectionName = question.section_id ? sectionById.get(question.section_id) : undefined;

    if (
      sectionName === "riasec" &&
      question.category_mapping &&
      typeof question.category_mapping === "object"
    ) {
      const mapping = question.category_mapping as Record<string, unknown>;
      if (typeof mapping["type"] === "string" && typeof answer === "number") {
        const key = RIASEC_LETTER_MAP[mapping["type"] as string];
        if (key) {
          riasecScores[key] += answer;
          riasecCounts[key] += 1;
        }
      } else {
        const answerArray = Array.isArray(answer) ? answer : [answer];
        for (const selectedOption of answerArray) {
          if (selectedOption && typeof selectedOption === "string") {
            const letter = (mapping as Record<string, string>)[selectedOption];
            if (letter && RIASEC_LETTER_MAP[letter]) {
              riasecScores[RIASEC_LETTER_MAP[letter] as string] += 1;
            }
          }
        }
      }
    }

    if (sectionName === "bigfive" && typeof answer === "number" && question.category_mapping) {
      const letter = (question.category_mapping as Record<string, unknown>)?.["type"];
      const dimension = typeof letter === "string" ? BIGFIVE_LETTER_MAP[letter] : undefined;
      if (dimension && bigFiveScores[dimension]) {
        bigFiveScores[dimension].push(answer);
      }
    }

    if (sectionName === "values" && question.metadata && typeof answer === "number") {
      const metadata = question.metadata as Record<string, unknown>;
      const valueType = metadata["value_type"] ?? metadata["work_value"];
      if (typeof valueType === "string" && valueType) {
        if (!valuesScores[valueType]) valuesScores[valueType] = [];
        (valuesScores[valueType] as number[]).push(answer);
      }
    }

    if (sectionName === "employability" && typeof answer === "number") {
      const mapping = (question.category_mapping ?? {}) as Record<string, unknown>;
      const meta = (question.metadata ?? {}) as Record<string, unknown>;
      const skillType = mapping["type"] ?? meta["skill_type"];
      if (typeof skillType === "string" && skillType) {
        if (!employabilityScores[skillType]) employabilityScores[skillType] = [];
        (employabilityScores[skillType] as number[]).push(answer);
      }
    }

    if (
      sectionName === "employability" &&
      question.question_type === "sjt" &&
      answer &&
      typeof answer === "object" &&
      !Array.isArray(answer)
    ) {
      const mapping = (question.category_mapping ?? {}) as Record<string, unknown>;
      const sjtAnswer = answer as { best?: unknown; worst?: unknown };
      const best = typeof mapping["best"] === "string" ? (mapping["best"] as string).trim() : undefined;
      const worst = typeof mapping["worst"] === "string" ? (mapping["worst"] as string).trim() : undefined;
      let credit = 0;
      if (best && typeof sjtAnswer.best === "string" && sjtAnswer.best.trim() === best) credit += 0.5;
      if (worst && typeof sjtAnswer.worst === "string" && sjtAnswer.worst.trim() === worst) credit += 0.5;
      sjtCredits += credit;
      sjtCount += 1;
    }

    if (sectionName === "aptitude" && question.correct_answer != null && answer != null) {
      aptitudeTotal++;
      if (String(answer).trim() === String(question.correct_answer).trim()) aptitudeCorrect++;
    }

    if (sectionName === "knowledge" && question.correct_answer != null && answer != null) {
      knowledgeTotal++;
      if (String(answer).trim() === String(question.correct_answer).trim()) knowledgeCorrect++;
    }
  }

  const bigFive: Record<string, number> = {};
  for (const [dimension, ratings] of Object.entries(bigFiveScores)) {
    if (ratings.length > 0) bigFive[dimension] = mean2(ratings);
  }

  const values: Record<string, number> = {};
  for (const [valueType, ratings] of Object.entries(valuesScores)) {
    if (ratings.length > 0) values[valueType] = mean2(ratings);
  }

  const employability: Record<string, number> = {};
  for (const [skillType, ratings] of Object.entries(employabilityScores)) {
    if (ratings.length > 0) {
      const avg = ratings.reduce((a, b) => a + b, 0) / ratings.length;
      employability[skillType] = Math.round((avg / 5) * 100);
    }
  }
  if (sjtCount > 0) {
    employability["SJT"] = Math.round((sjtCredits / sjtCount) * 100);
  }

  const aptitudePercentage = aptitudeTotal > 0 ? Math.round((aptitudeCorrect / aptitudeTotal) * 100) : null;
  const knowledgePercentage =
    knowledgeTotal > 0 ? Math.round((knowledgeCorrect / knowledgeTotal) * 100) : null;

  const topCategories = getTopCategories(riasecScores);
  const riasecCode = topCategories.map((c) => c[0]).join("");

  const riasecPercentages: Record<string, number> = {};
  for (const key of RIASEC_KEYS) {
    const count = riasecCounts[key] as number;
    riasecPercentages[key] = count > 0 ? Math.round(((riasecScores[key] as number) / (count * 5)) * 100) : 0;
  }

  return {
    riasecScores,
    riasecCode,
    riasecPercentages,
    bigFive,
    values,
    employability,
    aptitudePercentage,
    knowledgePercentage,
  };
}

export interface StreamQuestionSet {
  question_type: string;
  questions: unknown;
}

export interface StreamMcqScores {
  streamAptitudeScore: number | null;
  streamAptitudeDetails: {
    score: number | null;
    correctCount: number;
    totalQuestions: number;
    byDifficulty: Record<string, { correct: number; total: number; percentage: number }>;
  } | null;
  knowledgeScore: number | null;
  knowledgeDetails: {
    score: number | null;
    correctCount: number;
    totalQuestions: number;
    byTopic: Record<string, { correct: number; total: number; percentage: number }>;
    strongTopics: string[];
    weakTopics: string[];
    recommendation: string;
  } | null;
}

/**
 * Score the AI-generated stream MCQ answers (aptitude + knowledge).
 * Pure port of the source `scoreStreamMcq`: sets arrive via the
 * `stream-questions:get` tool (canonical shared rows, never learner rows).
 * The stored answer is usually full option text while `correct_answer` is a
 * letter — both resolve to the full option before comparing.
 */
export function scoreStreamMcq(
  sets: StreamQuestionSet[],
  allResponses: Record<string, unknown>,
): StreamMcqScores {
  const toFullOption = (v: unknown, options: unknown): string => {
    const s = String(v ?? "").trim();
    const opts: string[] = Array.isArray(options) ? options.map((o) => String(o).trim()) : [];
    const exact = opts.find((o) => o.toLowerCase() === s.toLowerCase());
    if (exact) return exact.toLowerCase();
    const m = s.match(/^([A-Za-z])(?:[.).:\s]|$)/);
    if (m && opts.length > 0) {
      const letter = m[1] as string;
      const opt = opts.find((o) => new RegExp(`^${letter}[.).:\\s]`, "i").test(o));
      if (opt) return opt.toLowerCase();
    }
    return s.toLowerCase();
  };

  const apt = { correct: 0, total: 0, byDiff: {} as Record<string, { correct: number; total: number }> };
  const know = { correct: 0, total: 0, byTopic: {} as Record<string, { correct: number; total: number }> };

  for (const row of sets) {
    let qs: unknown = row.questions;
    if (typeof qs === "string") {
      try {
        qs = JSON.parse(qs) as unknown;
      } catch {
        qs = [];
      }
    }
    if (!Array.isArray(qs)) continue;
    for (const q of qs) {
      const question = (q ?? {}) as Record<string, unknown>;
      const qid = question["id"] ?? question["uuid"];
      if (qid == null || typeof qid !== "string" || !(qid in allResponses)) continue;
      const isCorrect =
        toFullOption(allResponses[qid], question["options"]) ===
        toFullOption(question["correct_answer"], question["options"]);
      if (row.question_type === "aptitude") {
        apt.total++;
        if (isCorrect) apt.correct++;
        const d = String(question["difficulty"] ?? "unknown").toLowerCase();
        if (!apt.byDiff[d]) apt.byDiff[d] = { correct: 0, total: 0 };
        (apt.byDiff[d] as { correct: number; total: number }).total++;
        if (isCorrect) (apt.byDiff[d] as { correct: number; total: number }).correct++;
      } else if (row.question_type === "knowledge") {
        know.total++;
        if (isCorrect) know.correct++;
        const topic = String(question["skill_tag"] ?? question["category"] ?? "General");
        if (!know.byTopic[topic]) know.byTopic[topic] = { correct: 0, total: 0 };
        (know.byTopic[topic] as { correct: number; total: number }).total++;
        if (isCorrect) (know.byTopic[topic] as { correct: number; total: number }).correct++;
      }
    }
  }

  const pct = (c: number, t: number): number => (t > 0 ? Math.round((c / t) * 100) : 0);
  const streamAptitudeScore = apt.total > 0 ? pct(apt.correct, apt.total) : null;
  const streamAptitudeDetails =
    apt.total > 0
      ? {
          score: streamAptitudeScore,
          correctCount: apt.correct,
          totalQuestions: apt.total,
          byDifficulty: Object.fromEntries(
            Object.entries(apt.byDiff).map(([k, v]) => [
              k,
              { correct: v.correct, total: v.total, percentage: pct(v.correct, v.total) },
            ]),
          ),
        }
      : null;

  const knowledgeScore = know.total > 0 ? pct(know.correct, know.total) : null;
  const byTopic = Object.fromEntries(
    Object.entries(know.byTopic).map(([k, v]) => [
      k,
      { correct: v.correct, total: v.total, percentage: pct(v.correct, v.total) },
    ]),
  );
  const strongTopics = Object.entries(byTopic)
    .filter(([, v]) => v.percentage >= 100)
    .map(([k]) => k);
  const weakTopics = Object.entries(byTopic)
    .filter(([, v]) => v.percentage < 50)
    .map(([k]) => k);
  const knowledgeDetails =
    know.total > 0
      ? {
          score: knowledgeScore,
          correctCount: know.correct,
          totalQuestions: know.total,
          byTopic,
          strongTopics,
          weakTopics,
          recommendation:
            weakTopics.length > 0
              ? `Strengthen these areas: ${weakTopics.join(", ")}.`
              : "Solid domain knowledge across the assessed topics.",
        }
      : null;

  return { streamAptitudeScore, streamAptitudeDetails, knowledgeScore, knowledgeDetails };
}

/** Source parity: at least one of RIASEC/BigFive/values/employability must exist. */
export function hasValidCollegeScores(result: CollegeScoreResult): boolean {
  const hasRiasec = Object.values(result.riasecScores).some((score) => score > 0);
  return (
    hasRiasec ||
    Object.keys(result.bigFive).length > 0 ||
    Object.keys(result.values).length > 0 ||
    Object.keys(result.employability).length > 0
  );
}

/**
 * Aptitude insights from adaptive subtag accuracies + stream difficulty
 * breakdown (pure port of the source IIFE). Returns null when neither
 * signal exists — the synthesis prompt degrades to 'n/a' fields.
 */
export function buildAptitudeInsights(
  adaptiveSubtags: Record<string, unknown> | undefined,
  streamByDifficulty: Record<string, { percentage?: unknown; total?: unknown }> | undefined,
  streamScore: number | null,
  correctCount?: number,
  totalQuestions?: number,
): CollegeAptitudeInsights | null {
  if (!adaptiveSubtags && !streamByDifficulty) return null;
  const strongTopics: string[] = [];
  const weakTopics: string[] = [];

  if (adaptiveSubtags && typeof adaptiveSubtags === "object") {
    for (const [key, value] of Object.entries(adaptiveSubtags)) {
      const record = (typeof value === "object" && value ? value : {}) as Record<string, unknown>;
      const acc = typeof record["accuracy"] === "number" ? (record["accuracy"] as number) : 0;
      const total = typeof record["total"] === "number" ? (record["total"] as number) : 0;
      if (total > 0) {
        const label = key.replace(/_/g, " ");
        if (acc >= 65) strongTopics.push(label);
        else if (acc < 45) weakTopics.push(label);
      }
    }
  }

  let pattern = "Consistent performance across difficulty levels";
  if (streamByDifficulty && typeof streamByDifficulty === "object") {
    const diffStrong: string[] = [];
    const diffWeak: string[] = [];
    for (const [diff, data] of Object.entries(streamByDifficulty)) {
      const pct = typeof data?.percentage === "number" ? (data.percentage as number) : 0;
      const total = typeof data?.total === "number" ? (data.total as number) : 0;
      if (total > 0) {
        if (pct >= 65) diffStrong.push(diff);
        else if (pct < 55) diffWeak.push(diff);
      }
    }
    if (diffStrong.length > 0 && diffWeak.length > 0) {
      pattern = `Performs better on ${diffStrong.join(" and ")} difficulty, struggles with ${diffWeak.join(" and ")} difficulty`;
    } else if (diffWeak.length > 0) {
      pattern = `Struggles most with ${diffWeak.join(" and ")} difficulty questions`;
    }
  }

  let recommendation = "Balanced aptitude profile. Focus on consistent practice to improve all areas.";
  if (weakTopics.length > 0) {
    recommendation = `Strengthen these cognitive areas: ${weakTopics.join(", ")}.`;
  } else if (strongTopics.length > 0) {
    recommendation = `Strong performance in ${strongTopics.join(", ")}. Continue building on these strengths.`;
  }

  if (strongTopics.length === 0 && weakTopics.length === 0) return null;
  return { score: streamScore, strongTopics, weakTopics, pattern, recommendation, correctCount, totalQuestions };
}
