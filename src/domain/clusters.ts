import type { CareerCluster, CareerFit, RawCluster, SpecificOptions } from "@rareminds-eym/ai-protocol";
import { calculateCollegeMatchScore } from "./matchScoring.js";
import type { MatchStudent } from "./matchScoring.js";

/**
 * Cluster finalize/reconcile domain (pure, no I/O).
 *
 * Port of the deterministic post-LLM steps from SkillPassport
 * `functions/api/assessment/services/core/career-cluster-generator.ts`:
 * id/name repair, dedupe, stream enforcement, demand-override scoring,
 * fit bands by LLM order, specificOptions sanitize + reconcile.
 * Coherence validation is informational only (source parity — clusters are
 * retained even when unconventional).
 */

export interface ScoredOccupation {
  occupation_id: string;
  code: string;
  name: string;
  riasecCodes: string[];
  semanticScore?: number;
  riasecAlignment?: number;
  description?: string;
  degreeGate?: "Mandatory" | "Preferred";
  domainName?: string;
  streamAligned?: boolean;
  aptitudeProfile?: Record<string, number>;
  bigFiveProfile?: Record<string, number>;
  workValuesProfile?: Record<string, number>;
}

const FIT_BANDS = ["High", "Medium", "Explore"] as const;

/**
 * True when the learner's degree/stream appears in an occupation's
 * direct_degree_mapping (substring → acronym → significant-word layers;
 * generic degree words excluded).
 */
export function isStreamAligned(stream: string | undefined, degreeMapping: string | undefined): boolean {
  if (!stream || !degreeMapping) return false;
  const mapping = degreeMapping.toLowerCase();
  const streamLower = stream.toLowerCase().trim();
  if (!streamLower) return false;
  if (mapping.includes(streamLower)) return true;

  const genericWords = new Set([
    "of", "in", "and", "the", "for", "with", "bachelor", "bachelors", "master", "masters",
    "degree", "diploma", "doctorate", "management", "science", "sciences", "arts", "studies",
    "general", "honours", "honors", "applications", "technology",
  ]);
  const words = streamLower.split(/[^a-z]+/).filter((w) => w.length > 0);
  const significantWords = words.filter((w) => w.length >= 3 && !genericWords.has(w));

  const tokensToTry = new Set<string>();
  const stopWords = new Set(["of", "in", "and", "the", "for", "with"]);
  const acronymWords = words.filter((w) => !stopWords.has(w));
  if (acronymWords.length >= 2) tokensToTry.add(acronymWords.map((w) => w[0]).join(""));
  if (streamLower.length <= 8) tokensToTry.add(streamLower.replace(/[^a-z]/g, ""));
  for (const w of significantWords) tokensToTry.add(w);

  for (const token of tokensToTry) {
    if (token.length < 2) continue;
    const escaped = token.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const re =
      token.length <= 3
        ? new RegExp(`(^|[^a-z])${escaped}([^a-z]|$)`, "i")
        : new RegExp(`(^|[^a-z])${escaped}`, "i");
    if (re.test(mapping)) return true;
  }
  return false;
}

/**
 * Cluster coherence check (informational only — never drops clusters).
 * Rejects >2 distinct RIASEC primaries or work-type pairs with zero overlap.
 */
export function validateClusterCoherence(
  occupations: ScoredOccupation[],
  _clusterIndex: number,
  _clusterTitle: string,
): boolean {
  void _clusterIndex;
  void _clusterTitle;
  if (occupations.length < 2) return true;
  const riasecPrimaries = occupations
    .map((o) => (o.riasecCodes?.[0]?.charAt(0) || "").toUpperCase())
    .filter((c) => c.length > 0);
  if (new Set(riasecPrimaries).size > 2) return false;

  const workTypeKeywords: Record<string, RegExp> = {
    ml_ai: /\b(ml|machine learning|ai|artificial intelligence|deep learning|computer vision|neural|model|training)\b/i,
    automation: /\b(automation|test|qa|quality assurance|selenium|testing)\b/i,
    systems: /\b(system|infrastructure|devops|cloud|kubernetes|docker)\b/i,
    data: /\b(data|analytics|bi|business intelligence|data engineering|data science|sql)\b/i,
    frontend: /\b(frontend|web|react|vue|angular|ui|ux|javascript)\b/i,
    backend: /\b(backend|server|api|database|django|spring|java|python)\b/i,
  };
  const roleNames = occupations.map((o) => o.name.toLowerCase());
  const typesPerRole = roleNames.map((name) => {
    const matches = Object.keys(workTypeKeywords).filter((type) =>
      (workTypeKeywords[type] as RegExp).test(name),
    );
    return matches.length > 0 ? matches : ["generic"];
  });
  for (let i = 0; i < typesPerRole.length; i++) {
    for (let j = i + 1; j < typesPerRole.length; j++) {
      const rowI = typesPerRole[i] as string[];
      const rowJ = typesPerRole[j] as string[];
      const hasOverlap = rowI.some((t) => rowJ.includes(t));
      if (!hasOverlap && rowI[0] !== "generic" && rowJ[0] !== "generic") return false;
    }
  }
  return true;
}

/**
 * Sanitize the model's specificOptions into highFit/mediumFit/exploreLater
 * groups of { name, salary? }. Salary is an approximate narrative-only
 * estimate (INR LPA); invalid bands are dropped. Undefined when empty.
 */
export function sanitizeSpecificOptions(raw: unknown): SpecificOptions | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const record = raw as Record<string, unknown>;
  const group = (items: unknown): Array<{ name: string; salary?: { min: number; max: number } }> => {
    if (!Array.isArray(items)) return [];
    const out: Array<{ name: string; salary?: { min: number; max: number } }> = [];
    for (const it of items) {
      const entry = (it ?? {}) as Record<string, unknown>;
      const name = typeof it === "string" ? it : String(entry["name"] || "");
      if (!name) continue;
      const salary = entry["salary"] as { min?: unknown; max?: unknown } | undefined;
      const min = Number(salary?.min);
      const max = Number(salary?.max);
      if (!Number.isNaN(min) && !Number.isNaN(max) && min > 0 && max > 0) {
        out.push({ name, salary: { min, max } });
      } else {
        out.push({ name });
      }
    }
    return out;
  };
  const highFit = group(record["highFit"]);
  const mediumFit = group(record["mediumFit"]);
  const exploreLater = group(record["exploreLater"]);
  if (!highFit.length && !mediumFit.length && !exploreLater.length) return undefined;
  return { highFit, mediumFit, exploreLater };
}

const normName = (s: string): string => s.toLowerCase().replace(/\s+/g, " ").trim();

function rolesNamesMatch(a: string, b: string): boolean {
  const na = normName(a);
  const nb = normName(b);
  return na === nb || na.includes(nb) || nb.includes(na);
}

/**
 * Force specificOptions groups to contain ONLY scored cluster roles
 * (cluster 1→highFit, 2→mediumFit, 3→exploreLater). Phantom LLM entries are
 * dropped; missing scored roles are backfilled reusing the group's median
 * salary band. Each role carries its occupationId for backend queries.
 */
export function reconcileSpecificOptions(
  specificOptions: SpecificOptions | undefined,
  clusters: Array<{ examples: string[] }>,
  scoreById: Map<string, ScoredOccupation>,
): SpecificOptions | undefined {
  if (!specificOptions) return specificOptions;
  const keys = ["highFit", "mediumFit", "exploreLater"] as const;
  const result: SpecificOptions = { ...specificOptions };
  clusters.forEach((cluster, i) => {
    const key = keys[i];
    if (!key) return;
    const clusterRoles = cluster.examples;
    if (clusterRoles.length === 0) return;
    const llmEntries = (specificOptions[key] ?? []) as Array<{
      name: string;
      salary?: { min: number; max: number };
    }>;
    const findId = (name: string): string | undefined => {
      for (const [id, occupation] of scoreById.entries()) {
        if (rolesNamesMatch(name, occupation.name)) return id;
      }
      return undefined;
    };
    const kept = llmEntries
      .filter((e) => clusterRoles.some((r) => rolesNamesMatch(e.name, r)))
      .map((e) => ({ ...e, occupationId: findId(e.name) }));
    const dropped = llmEntries.filter((e) => !clusterRoles.some((r) => rolesNamesMatch(e.name, r)));

    const salaries = kept.map((e) => e.salary).filter((s): s is { min: number; max: number } => !!s);
    const droppedSalaries = dropped.map((e) => e.salary).filter((s): s is { min: number; max: number } => !!s);
    const pool = salaries.length > 0 ? salaries : droppedSalaries;
    const fallbackSalary =
      pool.length > 0
        ? { ...(pool.sort((a, b) => a.min - b.min)[Math.floor(pool.length / 2)] as { min: number; max: number }) }
        : undefined;

    const missing = clusterRoles.filter((r) => !kept.some((e) => rolesNamesMatch(e.name, r)));
    for (const name of missing) {
      kept.push(
        fallbackSalary
          ? { name, salary: { ...fallbackSalary }, occupationId: findId(name) }
          : { name, occupationId: findId(name) },
      );
    }
    result[key] = kept;
  });
  return result;
}

/** Selection-shape gate: 6-9 total ids, 2-3 per cluster (source parity). */
export function validateClusterSelection(clusters: RawCluster[]): boolean {
  const counts: number[] = [];
  const seen = new Set<string>();
  for (const c of clusters) {
    counts.push(c.occupationIds.length);
    for (const id of c.occupationIds) seen.add(id);
  }
  return seen.size >= 6 && seen.size <= 9 && counts.every((n) => n >= 2 && n <= 3);
}

function numVal(obj: Record<string, unknown>, key: string): number | undefined {
  const v = obj[key];
  return typeof v === "number" ? v : undefined;
}

/**
 * Validate one model cluster against candidates (id/name repair, dedup,
 * stream filter for clusters 1-2), score deterministically, return the
 * stored payload. Null when no candidate occupation survives.
 *
 * Scoring: base 6-component score, overridden component-wise by the role's
 * demand profiles with the 0.25/0.20/0.15/0.18/0.12/0.10 weights (distinct
 * from the base scorer's weights — both verbatim, do not unify).
 */
export function finalizeCluster(
  aiCluster: RawCluster,
  scoreById: Map<string, ScoredOccupation>,
  student: MatchStudent,
  clusterIndex = 0,
): CareerCluster | null {
  const requestedIds = aiCluster.occupationIds;
  const requestedNames = aiCluster.occupationNames;
  const findByName = (name: string): ScoredOccupation | undefined => {
    for (const o of scoreById.values()) if (rolesNamesMatch(o.name, name)) return o;
    return undefined;
  };

  const resolved: ScoredOccupation[] = [];
  requestedIds.forEach((id, i) => {
    const byId = scoreById.get(id);
    const statedName = requestedNames[i];
    if (byId && (!statedName || rolesNamesMatch(byId.name, statedName))) {
      resolved.push(byId);
      return;
    }
    if (statedName) {
      const byName = findByName(statedName);
      if (byName) {
        resolved.push(byName);
        return;
      }
    }
    if (byId) resolved.push(byId);
  });

  const seen = new Set<string>();
  let validOccupations = resolved.filter((o) => {
    if (seen.has(o.occupation_id)) return false;
    seen.add(o.occupation_id);
    return true;
  });

  if (clusterIndex < 2) {
    const streamOnly = validOccupations.filter((o) => o.streamAligned !== false);
    if (streamOnly.length >= 2 && streamOnly.length < validOccupations.length) {
      validOccupations = streamOnly;
    }
  }
  if (validOccupations.length === 0) return null;
  validateClusterCoherence(validOccupations, clusterIndex, aiCluster.title);

  const occupationScores = validOccupations
    .map((occ) => {
      try {
        const baseScores = calculateCollegeMatchScore(student, occ.riasecCodes?.[0] || "");
        let finalScore = baseScores.final;
        if (occ.aptitudeProfile || occ.bigFiveProfile || occ.workValuesProfile) {
          const interestFit = baseScores.interestFit || 60;
          let cognitiveFitScore = 50;
          if (occ.aptitudeProfile && student.accuracy_by_subtag) {
            let totalScore = 0;
            let demandCount = 0;
            for (const [ability, score] of Object.entries(student.accuracy_by_subtag)) {
              const studentScore = typeof score === "number" ? score : undefined;
              if (typeof studentScore !== "number" || studentScore < 0) continue;
              const demand = numVal(occ.aptitudeProfile as unknown as Record<string, unknown>, ability.toLowerCase());
              if (demand !== undefined && demand >= 70) {
                totalScore += studentScore;
                demandCount++;
              }
            }
            if (demandCount > 0) cognitiveFitScore = Math.round(totalScore / demandCount);
          }
          const streamAptitudeFit = student.stream_aptitude_score || 50;
          let personalityFitScore = 50;
          if (occ.bigFiveProfile && student.big_five_scores) {
            let totalScore = 0;
            let matchCount = 0;
            for (const [trait, score] of Object.entries(student.big_five_scores)) {
              if (typeof score !== "number") continue;
              const demand = numVal(occ.bigFiveProfile as unknown as Record<string, unknown>, trait.toLowerCase());
              if (demand !== undefined && demand >= 4) {
                totalScore += 100 - Math.abs(score - 3) * 25;
                matchCount++;
              }
            }
            if (matchCount > 0) personalityFitScore = Math.round(totalScore / matchCount);
          }
          const knowledgeFit = baseScores.knowledgeFit || 50;
          let valuesFitScore = 50;
          if (occ.workValuesProfile && student.work_values) {
            const topValues = Object.entries(student.work_values)
              .sort(([, a], [, b]) => (b as number) - (a as number))
              .slice(0, 2);
            let totalScore = 0;
            for (const [value, score] of topValues) {
              if (typeof score !== "number" || score < 0) continue;
              const demand = numVal(occ.workValuesProfile as unknown as Record<string, unknown>, value.toLowerCase());
              if (demand !== undefined && demand >= 4) {
                totalScore += (score / 5) * 100;
              } else {
                totalScore += 30;
              }
            }
            if (topValues.length > 0) valuesFitScore = Math.round(totalScore / topValues.length);
          }
          finalScore = Math.round(
            interestFit * 0.25 +
              cognitiveFitScore * 0.2 +
              streamAptitudeFit * 0.15 +
              personalityFitScore * 0.18 +
              knowledgeFit * 0.12 +
              valuesFitScore * 0.1,
          );
          finalScore = Math.max(0, Math.min(100, finalScore));
        }
        return finalScore;
      } catch {
        return null;
      }
    })
    .filter((score): score is number => score !== null);

  let clusterScore = 0;
  if (occupationScores.length > 0) {
    clusterScore = Math.round(
      Math.max(0, Math.min(100, occupationScores.reduce((sum, s) => sum + s, 0) / occupationScores.length)),
    );
  }

  const str = (v: unknown): string => (typeof v === "string" ? v : "");
  const arr = (v: unknown): string[] =>
    Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  return {
    title: str(aiCluster.title),
    matchScore: Math.max(0, Math.min(100, clusterScore)),
    fit: "Medium",
    derivation: str(aiCluster.derivation),
    description: str(aiCluster.description),
    examples: validOccupations.map((o) => o.name),
    whatYoullDo: str(aiCluster.whatYoullDo),
    whyItFits: str(aiCluster.whyItFits),
    evidence: {
      interest: str(aiCluster.evidence?.interest),
      aptitude: str(aiCluster.evidence?.aptitude),
      personality: str(aiCluster.evidence?.personality),
      values: str(aiCluster.evidence?.values),
    },
    roles: { entry: arr(aiCluster.roles?.entry), mid: arr(aiCluster.roles?.mid) },
    domains: arr(aiCluster.domains),
    futureOutlook: str(aiCluster.futureOutlook),
    occupationIds: validOccupations.map((o) => o.occupation_id),
  };
}

/**
 * Trust the model's cluster ordering (1=High, 2=Medium, 3=Explore) and stamp
 * fit bands by index. Returns null when nothing survives finalize.
 */
export function assembleCareerFit(finalized: CareerCluster[]): Omit<CareerFit, "specificOptions" | "overallSummary"> | null {
  if (finalized.length === 0) return null;
  finalized.forEach((cluster, index) => {
    cluster.fit = FIT_BANDS[index] || "Explore";
  });
  return { clusters: finalized };
}
