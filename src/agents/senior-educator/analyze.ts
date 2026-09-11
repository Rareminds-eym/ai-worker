import { MiddleSchoolReportsSchema } from "@rareminds-eym/ai-protocol";
import type { MiddleSchoolReports } from "@rareminds-eym/ai-protocol";
import { WorkerError } from "../../gateway/errors.js";
import type { Meter, ModelPolicy, ModelTransport } from "../../integrations/llm/client.js";
import { chatWithFallback } from "../../integrations/llm/runner.js";
import { repairJson } from "../../integrations/llm/jsonRepair.js";
import { buildMiddleSchoolReportPrompt } from "./prompts/reports/middle-school.js";
import type { GrowthMap } from "../../domain/middleSchoolScoring.js";

export interface AnalyzeNarrateInput {
  growthMap: GrowthMap;
  learnerName?: string;
  learnerGrade?: string;
  schoolName?: string;
  adaptiveData?: Record<string, unknown>;
}

const REQUIRED_CAPABILITIES = [
  "Self / EQ",
  "Social / SQ",
  "Thinking & Problem Solving",
  "Communication",
  "Digital & AI Literacy",
  "Execution & Independence",
  "Exposure & Career Awareness",
  "Portfolio & Evidence",
] as const;

function isValidCapabilityInsights(insights: unknown): boolean {
  if (!insights || typeof insights !== "object") return false;
  const record = insights as Record<string, { insight?: unknown; next_step?: unknown }>;
  return REQUIRED_CAPABILITIES.every((cap) => {
    const insight = record[cap];
    return insight && typeof insight.insight === "string" && typeof insight.next_step === "string";
  });
}

function isValidCharacterStrengths(strengths: unknown): boolean {
  return (
    Array.isArray(strengths) &&
    strengths.length > 0 &&
    strengths.every(
      (s: { label?: unknown; description?: unknown; tag?: unknown }) =>
        s.label && typeof s.description === "string" && typeof s.tag === "string",
    )
  );
}

function isValidMissions(missions: unknown): boolean {
  return (
    Array.isArray(missions) &&
    missions.length > 0 &&
    missions.every(
      (m: Record<string, unknown>) =>
        typeof m["priority"] === "number" &&
        m["mission_name"] &&
        m["capability_target"] &&
        m["why_recommended"] &&
        m["difficulty"] &&
        m["estimated_duration_days"],
    )
  );
}

function isValidInterestWorlds(worlds: unknown): boolean {
  return (
    Array.isArray(worlds) &&
    worlds.length > 0 &&
    worlds.every((w: Record<string, unknown>) => w["worldName"] && w["evidenceSummary"])
  );
}

function isValidExplorerInsights(insights: unknown, explorerMap?: GrowthMap["explorer_map"]): boolean {
  const validIcons = ["briefcase", "hammer", "palette", "users", "leaf", "laptop", "heart", "lightbulb"];
  const validateWorld = (w: Record<string, unknown>): boolean =>
    typeof w["worldName"] === "string" &&
    typeof w["icon"] === "string" &&
    validIcons.includes(w["icon"] as string) &&
    typeof w["whyThisWorld"] === "string" &&
    typeof w["evidenceFromGrowth"] === "string" &&
    typeof w["whatItMeans"] === "string" &&
    typeof w["nextStep"] === "string";
  if (!insights || typeof insights !== "object") return false;
  const rec = insights as { exploredWorlds?: unknown; toExploreWorlds?: unknown };
  if (!Array.isArray(rec.exploredWorlds) || !Array.isArray(rec.toExploreWorlds)) return false;
  if (rec.exploredWorlds.length === 0) return false;
  if (!rec.exploredWorlds.every((w) => validateWorld(w as Record<string, unknown>))) return false;
  if (!rec.toExploreWorlds.every((w) => validateWorld(w as Record<string, unknown>))) return false;
  if (explorerMap) {
    const insightNames = new Set(
      [...rec.exploredWorlds, ...rec.toExploreWorlds].map((w) =>
        String((w as Record<string, unknown>)["worldName"] ?? "")
          .trim()
          .toLowerCase(),
      ),
    );
    const requiredLabels = [...(explorerMap.explored ?? []), ...(explorerMap.to_explore ?? [])].map((w) =>
      String(w.label).trim().toLowerCase(),
    );
    if (requiredLabels.some((label) => !insightNames.has(label))) return false;
  }
  return true;
}

function isValidThinkingStyles(styles: unknown): boolean {
  const validIcons = ["BrainCircuit", "Lightbulb", "Sparkles", "BarChart3"];
  return (
    Array.isArray(styles) &&
    styles.length === 4 &&
    styles.every(
      (s: Record<string, unknown>) =>
        typeof s["title"] === "string" &&
        typeof s["description"] === "string" &&
        typeof s["icon"] === "string" &&
        validIcons.includes(s["icon"] as string),
    )
  );
}

function isValidWhatIHaveNeed(items: unknown): boolean {
  return (
    Array.isArray(items) &&
    items.length >= 2 &&
    items.length <= 3 &&
    items.every(
      (item: Record<string, unknown>) =>
        typeof item["capability_area"] === "string" && typeof item["score_out_of_5"] === "number",
    )
  );
}

/** Exported for the Workflow validate step and unit tests. */
export function validateMiddleSchoolReports(
  parsed: MiddleSchoolReports,
  explorerMap?: GrowthMap["explorer_map"],
): boolean {
  return (
    isValidCharacterStrengths(parsed.character_strengths_descriptions) &&
    isValidCapabilityInsights(parsed.capability_insights) &&
    !!parsed.assessmentReport &&
    typeof parsed.assessmentReport === "string" &&
    isValidMissions(parsed.mission_recommendations) &&
    isValidInterestWorlds(parsed.my_interest_worlds) &&
    isValidExplorerInsights(parsed.explorer_insights, explorerMap) &&
    isValidThinkingStyles(parsed.thinking_styles) &&
    (!parsed.what_i_have || isValidWhatIHaveNeed(parsed.what_i_have)) &&
    (!parsed.what_i_need || isValidWhatIHaveNeed(parsed.what_i_need))
  );
}

/**
 * Bounded middle-school narrator: prompt assembly, up to 2 model attempts,
 * repair + strict validation. Mirrors `generateMiddleSchoolReports` semantics
 * (null on missing key becomes typed failure here — the worker never
 * silently skips narration; Pages decides fallback).
 *
 * Display names default to the source's fallbacks ("Learner"/"School");
 * cutover supplies real names via an extended attempt payload or a new
 * internal action — recorded as an open contract gap, not a silent default.
 */
export async function runMiddleSchoolNarrative(
  transport: ModelTransport,
  policy: ModelPolicy,
  meter: Meter,
  input: AnalyzeNarrateInput,
): Promise<MiddleSchoolReports> {
  const { system, user } = buildMiddleSchoolReportPrompt({
    growth_map: {
      interest_worlds: input.growthMap.interest_worlds,
      character_strengths: input.growthMap.character_strengths,
      self_social: input.growthMap.self_social,
      explorer_map: {
        explored: input.growthMap.explorer_map.explored.map((w) => ({
          label: w.label,
          exploration_level: w.score,
        })),
        to_explore: input.growthMap.explorer_map.to_explore.map((w) => ({
          label: w.label,
          exploration_level: w.score,
        })),
      },
      capability_wheel: input.growthMap.capability_wheel,
      what_i_have: input.growthMap.what_i_have,
      what_i_need_next: input.growthMap.what_i_need_next,
    },
    learner_name: input.learnerName ?? "Learner",
    learner_grade: input.learnerGrade ?? "middle",
    school_name: input.schoolName ?? "School",
    aptitude_scores: input.adaptiveData as never,
  });
  const messages = [
    { role: "system" as const, content: system },
    { role: "user" as const, content: user },
  ];
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    const outcome = await chatWithFallback(transport, policy, messages, meter);
    let parsed: MiddleSchoolReports | null = null;
    try {
      parsed = repairJson(outcome.text, MiddleSchoolReportsSchema);
    } catch {
      continue;
    }
    if (parsed && validateMiddleSchoolReports(parsed, input.growthMap.explorer_map)) {
      return parsed;
    }
  }
  throw new WorkerError("INVALID_MODEL_OUTPUT", "Middle-school narrative failed validation");
}
