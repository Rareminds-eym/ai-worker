/**
 * Middle-school deterministic scoring (pure domain, no I/O).
 *
 * Verbatim logic port of SkillPassport
 * `functions/api/assessment/services/analyzers/analysis-middle-school.ts`
 * steps 3-5: capability-wheel aggregation, growth-map grouping, strength
 * aggregation, learning-preference extraction, reflection collection.
 *
 * Reads (attempt, questions, sections) arrive via scoped tools; writes stay
 * in Pages. The worker computes scores, narrates via the model runner, and
 * proposes the result through `analysis:apply`. Pages validates + applies.
 */

export interface ScoringQuestion {
  id: string;
  section_id: string | null;
  metadata: unknown;
  question_type: string | null;
  question_text: string | null;
}

export interface ScoringSection {
  id: string;
  name: string;
  response_scale?: Array<{ value: number }>;
}

export interface CapabilityScore {
  capability_area: string;
  raw_score: number;
  max_score: number;
  question_count: number;
  percentage: number;
  score_out_of_5: number;
  status: string;
}

export interface StrengthScore {
  dimension: string;
  ratings: number[];
  average: number;
}

export interface GrowthItem {
  label: string;
  capability_area: string | null;
  mission_trigger: string | null;
  score: number;
  max: number;
  percentage: number;
  score_out_of_5: number;
  status: string;
}

export interface GrowthMap {
  interest_worlds: GrowthItem[];
  character_strengths: GrowthItem[];
  self_social: { self_eq: GrowthItem[]; social_sq: GrowthItem[] };
  explorer_map: { explored: GrowthItem[]; to_explore: GrowthItem[] };
  capability_wheel: CapabilityScore[];
  what_i_have: CapabilityScore[];
  what_i_need_next: CapabilityScore[];
  recommended_missions: Array<{ title: string; interest: string; capability_area: string | null }>;
}

/** Status label conversion (evalution.txt section 6/9) — shared across grades. */
export function getCapabilityStatusLabel(score: number): string {
  if (score === 0) return "Not Yet Evidenced";
  if (score < 2.0) return "Starting";
  if (score < 3.0) return "Practicing";
  if (score < 3.8) return "Growing";
  if (score < 4.5) return "Confident";
  return "Ready for Next Level";
}

export function getTopStrengths(strengths: StrengthScore[], n: number): StrengthScore[] {
  return [...strengths].sort((a, b) => b.average - a.average).slice(0, n);
}

interface SectionLookup {
  learningPrefSectionId: string | null;
  scaleMaxById: Map<string, number>;
  nameById: Map<string, string>;
}

function buildSectionLookup(questions: ScoringQuestion[], sections: ScoringSection[]): SectionLookup {
  const scaleMaxById = new Map<string, number>();
  const nameById = new Map<string, string>();
  let learningPrefSectionId: string | null = null;
  for (const section of sections) {
    nameById.set(section.id, section.name);
    if (section.name === "middle_learning_preferences") {
      learningPrefSectionId = section.id;
    }
    const scale = Array.isArray(section.response_scale) ? section.response_scale : [];
    const maxValue =
      scale.length > 0 ? Math.max(...scale.map((s) => s.value)) : 5;
    scaleMaxById.set(section.id, maxValue);
  }
  // Questions whose section is unknown fall back to the 1-5 rating default,
  // mirroring the source analyzer.
  for (const q of questions) {
    if (q.section_id && !scaleMaxById.has(q.section_id)) {
      scaleMaxById.set(q.section_id, 5);
    }
  }
  return { learningPrefSectionId, scaleMaxById, nameById };
}

/**
 * Deterministic middle-school scoring. Returns empty arrays (never throws)
 * when responses cannot be matched — the caller validates non-emptiness and
 * fails typed, mirroring the source's 400 on no valid data.
 */
export function scoreMiddleSchool(
  allResponses: Record<string, unknown>,
  questions: ScoringQuestion[],
  sections: ScoringSection[] = [],
): {
  capabilityScores: CapabilityScore[];
  growthMap: GrowthMap;
  strengthScores: StrengthScore[];
  learningPreferences: Record<string, unknown>;
  reflections: Array<{ question: string; answer: string }>;
} {
  const questionMap = new Map<string, ScoringQuestion>(questions.map((q) => [q.id, q]));
  const lookup = buildSectionLookup(questions, sections);

  const strengthsByDimension = new Map<string, number[]>();
  const capabilityRawByArea = new Map<string, { total: number; max: number; count: number }>();

  for (const [uuid, answer] of Object.entries(allResponses)) {
    const question = questionMap.get(uuid);
    if (!question) continue;
    if (question.metadata && typeof answer === "number") {
      const meta = question.metadata as Record<string, unknown>;
      const strengthType = meta["strength_type"];
      if (typeof strengthType === "string" && strengthType) {
        const list = strengthsByDimension.get(strengthType) ?? [];
        list.push(answer);
        strengthsByDimension.set(strengthType, list);
      }
      const capabilityArea = meta["capability_area"];
      if (typeof capabilityArea === "string" && capabilityArea) {
        const maxValue = question.section_id
          ? (lookup.scaleMaxById.get(question.section_id) ?? 5)
          : 5;
        const entry = capabilityRawByArea.get(capabilityArea) ?? { total: 0, max: 0, count: 0 };
        const numericAnswer: number = answer;
        entry.total += numericAnswer;
        entry.max += maxValue;
        entry.count += 1;
        capabilityRawByArea.set(capabilityArea, entry);
      }
    }
  }

  const capabilityScores: CapabilityScore[] = Array.from(capabilityRawByArea.entries()).map(
    ([capabilityArea, { total, max, count }]) => {
      const percentage = max > 0 ? (total / max) * 100 : 0;
      const scoreOutOf5 = Math.round((percentage / 20) * 100) / 100;
      return {
        capability_area: capabilityArea,
        raw_score: total,
        max_score: max,
        question_count: count,
        percentage: Math.round(percentage * 100) / 100,
        score_out_of_5: scoreOutOf5,
        status: getCapabilityStatusLabel(scoreOutOf5),
      };
    },
  );

  const interestWorlds: GrowthItem[] = [];
  const characterStrengths: GrowthItem[] = [];
  const selfEq: GrowthItem[] = [];
  const socialSq: GrowthItem[] = [];
  const exposureExplored: GrowthItem[] = [];
  const exposureToExplore: GrowthItem[] = [];

  for (const [uuid, answer] of Object.entries(allResponses)) {
    const question = questionMap.get(uuid);
    if (!question || typeof answer !== "number" || !question.metadata) continue;
    const meta = question.metadata as Record<string, unknown>;
    const strengthType = meta["strength_type"];
    if (typeof strengthType !== "string" || !strengthType) continue;
    const sectionName = question.section_id ? (lookup.nameById.get(question.section_id) ?? "") : "";
    const maxValue = question.section_id ? (lookup.scaleMaxById.get(question.section_id) ?? 5) : 5;
    const numericAnswer: number = answer;
    const percentage = maxValue > 0 ? Math.round((numericAnswer / maxValue) * 10000) / 100 : 0;
    const scoreOutOf5 = Math.round((percentage / 20) * 100) / 100;
    const capabilityArea =
      typeof meta["capability_area"] === "string" ? (meta["capability_area"] as string) : null;
    const missionTrigger =
      typeof meta["mission_trigger"] === "string" ? (meta["mission_trigger"] as string) : null;
    const item: GrowthItem = {
      label: strengthType,
      capability_area: capabilityArea,
      mission_trigger: missionTrigger,
      score: numericAnswer,
      max: maxValue,
      percentage,
      score_out_of_5: scoreOutOf5,
      status: getCapabilityStatusLabel(scoreOutOf5),
    };
    switch (sectionName) {
      case "middle_interest_discovery":
        interestWorlds.push(item);
        break;
      case "middle_strengths_character":
        characterStrengths.push(item);
        break;
      case "middle_eq_sq":
        if (capabilityArea === "Social / SQ") socialSq.push(item);
        else selfEq.push(item);
        break;
      case "exposure_index":
        if (numericAnswer >= 3) exposureExplored.push(item);
        else if (numericAnswer <= 2) exposureToExplore.push(item);
        break;
      default:
        break;
    }
  }

  const byScoreDesc = (a: GrowthItem, b: GrowthItem) => b.score - a.score || b.percentage - a.percentage;
  interestWorlds.sort(byScoreDesc);
  characterStrengths.sort(byScoreDesc);
  selfEq.sort(byScoreDesc);
  socialSq.sort(byScoreDesc);
  exposureExplored.sort(byScoreDesc);
  exposureToExplore.sort((a, b) => a.score - b.score);

  const capabilitySorted = [...capabilityScores].sort((a, b) => b.score_out_of_5 - a.score_out_of_5);
  const whatIHave = capabilitySorted.filter((c) => c.score_out_of_5 >= 3.0).slice(0, 4);
  const whatINeedNext = [...capabilityScores]
    .sort((a, b) => a.score_out_of_5 - b.score_out_of_5)
    .filter((c) => c.score_out_of_5 < 3.0)
    .slice(0, 4);

  const recommendedMissions = interestWorlds
    .filter((i) => i.mission_trigger)
    .slice(0, 3)
    .map((i) => ({
      title: i.mission_trigger as string,
      interest: i.label,
      capability_area: i.capability_area,
    }));

  const growthMap: GrowthMap = {
    interest_worlds: interestWorlds,
    character_strengths: characterStrengths,
    self_social: { self_eq: selfEq, social_sq: socialSq },
    explorer_map: { explored: exposureExplored, to_explore: exposureToExplore },
    capability_wheel: capabilityScores,
    what_i_have: whatIHave,
    what_i_need_next: whatINeedNext,
    recommended_missions: recommendedMissions,
  };

  const strengthScores: StrengthScore[] = Array.from(strengthsByDimension.entries()).map(
    ([dimension, ratings]) => ({
      dimension,
      ratings,
      average: Math.round((ratings.reduce((a, b) => a + b, 0) / ratings.length) * 100) / 100,
    }),
  );

  const learningPreferences: Record<string, unknown> = {};
  if (lookup.learningPrefSectionId) {
    for (const [uuid, answer] of Object.entries(allResponses)) {
      const q = questionMap.get(uuid);
      if (q && q.section_id === lookup.learningPrefSectionId) {
        learningPreferences[uuid] = answer;
      }
    }
  }

  const reflections: Array<{ question: string; answer: string }> = [];
  for (const [uuid, answer] of Object.entries(allResponses)) {
    const q = questionMap.get(uuid);
    if (q?.question_type === "text" && typeof answer === "string" && answer.trim()) {
      reflections.push({ question: q.question_text ?? "", answer: answer.trim() });
    }
  }

  return { capabilityScores, growthMap, strengthScores, learningPreferences, reflections };
}

/** Source parity: analysis fails typed when neither strengths nor wheel exist. */
export function hasValidScores(strengthScores: StrengthScore[], capabilityScores: CapabilityScore[]): boolean {
  return strengthScores.length > 0 || capabilityScores.length > 0;
}
