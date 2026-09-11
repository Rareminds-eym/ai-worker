import type { ProgramPathsInput } from "@rareminds-eym/ai-protocol";

/**
 * Program-paths prompt pack (SkillPassport v1). Verbatim mirror of
 * `buildCareerPathPrompt` in `program-career-paths.ts`: top-3 RIASEC join,
 * conditional aptitude/skills/interests/projects/experiences lines, the
 * 5-path requirements, field specs and the worked JSON example.
 */
export const PROGRAM_PATHS_SYSTEM =
  "You are an expert career counselor with deep knowledge of various industries and career paths.";

export function buildProgramPathsPrompt(input: ProgramPathsInput): string {
  const { programName, programCategory, programStream, learnerProfile } = input;
  const { riasecScores, aptitudeScores, topSkills, interests, projects, experiences } = learnerProfile;

  const riasecEntries = Object.entries(riasecScores).sort((a, b) => b[1] - a[1]);
  const topRiasec = riasecEntries
    .slice(0, 3)
    .map(([type, score]) => `${type}: ${score}`)
    .join(", ");

  // Source-mirror conditional lines: each occupies its own template line, so
  // an absent field leaves a blank line (never collapses the layout).
  const aptitudeLine = aptitudeScores
    ? `- Aptitude Strengths: ${
        Object.entries(aptitudeScores)
          .filter((entry): entry is [string, number] => typeof entry[1] === "number" && entry[1] > 60)
          .map(([k, v]) => `${k}: ${v}%`)
          .join(", ") || "Not assessed"
      }`
    : "";
  const skillsLine = topSkills && topSkills.length > 0 ? `- Top Skills: ${topSkills.join(", ")}` : "";
  const interestsLine = interests && interests.length > 0 ? `- Interests: ${interests.join(", ")}` : "";
  const projectsLine =
    projects && projects.length > 0 ? `- Projects: ${projects.map((p) => p.title).join(", ")}` : "";
  const experiencesLine =
    experiences && experiences.length > 0 ? `- Experience: ${experiences.map((e) => e.role).join(", ")}` : "";

  return (
    `You are a career counselor helping a learner understand career opportunities for their degree program.\n\n` +
    `Program Details:\n` +
    `- Program: ${programName}\n` +
    `- Category: ${programCategory}\n` +
    `- Stream: ${programStream}\n\n` +
    `Learner Profile:\n` +
    `- RIASEC Personality (top 3): ${topRiasec}\n` +
    `${aptitudeLine}\n` +
    `${skillsLine}\n` +
    `${interestsLine}\n` +
    `${projectsLine}\n` +
    `${experiencesLine}\n` +
    `\nGenerate 5-8 career paths that:\n` +
    `1. Are realistic for graduates of ${programName}\n` +
    `2. Match the learner's RIASEC personality profile\n` +
    `3. Consider their aptitude strengths and interests\n` +
    `4. Include both traditional and emerging roles\n` +
    `5. Cover a range of salary levels\n\n` +
    `For each career path, provide:\n` +
    `- role: Job title\n` +
    `- salary: {min: number, max: number} in USD per year\n` +
    `- matchScore: 1-100 based on learner profile fit\n` +
    `- whyItFits: 2-3 sentences explaining why this role suits the learner\n` +
    `- requiredSkills: Array of 3-5 key skills needed\n` +
    `- growthPotential: 1-2 sentences about career growth\n\n` +
    `Return ONLY a valid JSON array of career paths. No markdown, no explanation.\n\n` +
    `Example format:\n` +
    `[\n` +
    `  {\n` +
    `    "role": "Data Scientist",\n` +
    `    "salary": {"min": 80000, "max": 150000},\n` +
    `    "matchScore": 92,\n` +
    `    "whyItFits": "Your strong analytical skills and interest in problem-solving align perfectly with data science. The role combines technical expertise with business impact.",\n` +
    `    "requiredSkills": ["Python", "Machine Learning", "Statistics", "SQL", "Data Visualization"],\n` +
    `    "growthPotential": "High demand field with opportunities to advance to Senior Data Scientist, ML Engineer, or Chief Data Officer roles."\n` +
    `  }\n` +
    `]`
  );
}

export function buildProgramPathsMessages(
  input: ProgramPathsInput,
): Array<{ role: "system" | "user"; content: string }> {
  return [
    { role: "system", content: PROGRAM_PATHS_SYSTEM },
    { role: "user", content: buildProgramPathsPrompt(input) },
  ];
}
