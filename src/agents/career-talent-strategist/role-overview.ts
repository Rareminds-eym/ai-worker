import { z } from "zod";
import { RoleOverviewOutputSchema } from "@rareminds-eym/ai-protocol";
import type { RoleOverviewInput, RoleOverviewOutput } from "@rareminds-eym/ai-protocol";
import { WorkerError } from "../../gateway/errors.js";
import type { Meter, ModelPolicy, ModelTransport } from "../../integrations/llm/client.js";
import { chatWithFallback } from "../../integrations/llm/runner.js";
import { repairJson } from "../../integrations/llm/jsonRepair.js";
import { ROLE_OVERVIEW_SYSTEM, buildRoleOverviewPrompt } from "./prompts/skillpassport/role-overview-v1.js";

/** Verbatim action-verb list from the source parser. */
export const ACTION_VERBS = [
  "Analyze", "Build", "Collaborate", "Create", "Design", "Develop", "Drive",
  "Evaluate", "Execute", "Facilitate", "Guide", "Implement", "Lead", "Manage",
  "Monitor", "Optimize", "Oversee", "Plan", "Research", "Review", "Support",
  "Test", "Train", "Transform", "Write",
];

export function ensureActionVerb(responsibility: string): string {
  const trimmed = responsibility.trim();
  const firstWord = trimmed.split(/\s+/)[0] ?? "";
  const ok = ACTION_VERBS.some(
    (verb) => firstWord.toLowerCase() === verb.toLowerCase() || firstWord.toLowerCase().startsWith(verb.toLowerCase()),
  );
  if (ok) return trimmed;
  return `Manage ${trimmed.charAt(0).toLowerCase()}${trimmed.slice(1)}`;
}

const str = (value: unknown, fallback: string): string =>
  typeof value === "string" && value.length > 0 ? value : fallback;

function truncateSentences(text: string, max: number): string {
  const sentences = text.match(/[^.!?]+[.!?]+/g) ?? [text];
  if (sentences.length <= max) return text;
  return sentences.slice(0, max).join(" ").trim();
}

/**
 * Thin role-overview runner. Mirrors the source parser section-by-section:
 * each section below its minimum is replaced wholesale from the Pages-owned
 * fallback rows supplied in the input — never invented, never stored.
 * Total JSON-repair failure becomes a typed error so the Pages adapter can
 * apply the full static fallback, exactly as the source handler does.
 */
export async function runRoleOverview(
  transport: ModelTransport,
  policy: ModelPolicy,
  meter: Meter,
  input: RoleOverviewInput,
): Promise<RoleOverviewOutput> {
  const roleName = input.roleName.trim();
  const clusterTitle = input.clusterTitle.trim();
  const fb = input.fallback;
  const outcome = await chatWithFallback(
    transport,
    policy,
    [
      { role: "system", content: ROLE_OVERVIEW_SYSTEM },
      { role: "user", content: buildRoleOverviewPrompt(roleName, clusterTitle) },
    ],
    meter,
  );
  let parsed: Record<string, unknown>;
  try {
    // Loose repair first (source uses preferObject): section-level merge
    // below salvages partial output; only unparseable text fails outright.
    parsed = repairJson(outcome.text, z.record(z.string(), z.unknown()));
  } catch (err) {
    if (err instanceof WorkerError) throw err;
    throw new WorkerError("INVALID_MODEL_OUTPUT", "Role overview output failed validation");
  }

  const asArray = (value: unknown): Array<Record<string, unknown>> =>
    Array.isArray(value) ? (value as Array<Record<string, unknown>>) : [];

  let responsibilities = asArray(parsed.responsibilities)
    .slice(0, 3)
    .map((item) => ensureActionVerb(String(item)));
  while (responsibilities.length < 3) {
    const fill = fb.responsibilities[responsibilities.length];
    if (fill === undefined) break;
    responsibilities.push(fill);
  }

  const validLevels = ["Low", "Medium", "High", "Very High"];
  const demandLevel = validLevels.includes(String(parsed.demandLevel)) ? String(parsed.demandLevel) : "High";
  const demandPercentage = Math.min(100, Math.max(0, parseInt(String(parsed.demandPercentage), 10) || 75));
  const demandDescription = truncateSentences(
    typeof parsed.demandDescription === "string" && parsed.demandDescription.length > 0
      ? parsed.demandDescription
      : fb.demandDescription,
    2,
  );

  const mapStage = (s: Record<string, unknown>) => ({
    title: str(s.title, "Role"),
    yearsExperience: str(s.yearsExperience ?? s.years, "0+ yrs"),
  });
  const careerProgression =
    asArray(parsed.careerProgression).length >= 4
      ? asArray(parsed.careerProgression).slice(0, 4).map(mapStage)
      : fb.careerProgression;

  const mapPhase = (p: Record<string, unknown>) => ({
    month: str(p.month, ""),
    title: str(p.title, "Phase"),
    description: str(p.description, ""),
    tasks: asArray(p.tasks).slice(0, 4).map((t) => String(t)),
  });
  const learningRoadmap =
    asArray(parsed.learningRoadmap).length >= 3
      ? asArray(parsed.learningRoadmap).slice(0, 3).map(mapPhase)
      : fb.learningRoadmap;

  const courseLevels = ["Beginner", "Intermediate", "Advanced", "Professional"];
  const mapCourse = (c: Record<string, unknown>) => ({
    title: str(c.title, "Course"),
    description: str(c.description, ""),
    duration: str(c.duration, "4 weeks"),
    level: courseLevels.includes(String(c.level)) ? String(c.level) : "Beginner",
    skills: asArray(c.skills).slice(0, 3).map((s) => String(s)),
  });
  const recommendedCourses =
    asArray(parsed.recommendedCourses).length >= 4
      ? asArray(parsed.recommendedCourses).slice(0, 4).map(mapCourse)
      : fb.recommendedCourses;

  const resourceTypes = ["YouTube", "Documentation", "Certification", "Community", "Tool"];
  const mapResource = (r: Record<string, unknown>) => ({
    title: str(r.title, "Resource"),
    description: str(r.description, ""),
    type: resourceTypes.includes(String(r.type)) ? String(r.type) : "Documentation",
    url: str(r.url, "#"),
  });
  const freeResources =
    asArray(parsed.freeResources).length >= 3
      ? asArray(parsed.freeResources).slice(0, 3).map(mapResource)
      : fb.freeResources;

  const mapAction = (a: Record<string, unknown>) => ({
    title: str(a.title, "Action"),
    description: str(a.description, ""),
  });
  const actionItems =
    asArray(parsed.actionItems).length >= 4
      ? asArray(parsed.actionItems).slice(0, 4).map(mapAction)
      : fb.actionItems;

  const difficulties = ["Beginner", "Intermediate", "Advanced"];
  const mapProject = (p: Record<string, unknown>) => ({
    title: str(p.title, "Project"),
    description: str(p.description, ""),
    difficulty: difficulties.includes(String(p.difficulty)) ? String(p.difficulty) : "Beginner",
    skills: asArray(p.skills).slice(0, 4).map((s) => String(s)),
    estimatedTime: str(p.estimatedTime, "1-2 weeks"),
  });
  const suggestedProjects =
    asArray(parsed.suggestedProjects).length >= 3
      ? asArray(parsed.suggestedProjects).slice(0, 3).map(mapProject)
      : fb.suggestedProjects;

  const merged = {
    responsibilities,
    demandDescription,
    demandLevel,
    demandPercentage,
    careerProgression,
    learningRoadmap,
    recommendedCourses,
    freeResources,
    actionItems,
    suggestedProjects,
  };
  const checked = RoleOverviewOutputSchema.safeParse(merged);
  if (!checked.success) {
    throw new WorkerError("INVALID_MODEL_OUTPUT", "Merged role overview failed validation");
  }
  return checked.data;
}
