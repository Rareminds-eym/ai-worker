/**
 * Growth-plan prompt pack (SkillPassport v1). Verbatim mirror of the prompt
 * template in `generate-strengths-growth-plan.ts` (simple-language rules,
 * capability list, good/bad examples, JSON shape), with role name,
 * capabilities and RIASEC interpolated. Cache reads/writes stay in Pages.
 */
export function buildGrowthPlanPrompt(args: {
  roleName: string;
  capabilities: string[];
  learnerRiasec: Record<string, number>;
}): Array<{ role: "system" | "user"; content: string }> {
  void args.learnerRiasec;
  return [
    {
      role: "user",
      content:
        `You help students understand what they need to learn for "${args.roleName}".\n` +
        `Write in VERY SIMPLE language - like explaining to a 12 year old.\n` +
        `NO technical jargon. NO complex words.\n\n` +
        `**Skills they need to learn:**\n` +
        `${args.capabilities.map((name) => `- ${name}`).join("\n")}\n\n` +
        `RULES:\n` +
        `1. Use SIMPLE words only (no technical terms)\n` +
        `2. Each item = 1 short sentence (under 15 words)\n` +
        `3. Strengths = what they're already good at\n` +
        `4. Growth areas = what they need to learn\n` +
        `5. Actions = simple things to do this week\n` +
        `6. Timeline = when to learn each skill\n\n` +
        `Example GOOD answers:\n` +
        `- "You are good at solving problems" (simple!)\n` +
        `- "Learn how to clean data" (simple!)\n` +
        `- "Read a tutorial online" (simple!)\n\n` +
        `Example BAD answers (don't do this):\n` +
        `- "Evaluate statistical experiments" (too technical)\n` +
        `- "Construct leakage-safe predictive feature datasets" (too technical)\n\n` +
        `Generate JSON ONLY:\n` +
        `{\n` +
        `  "strengths": [\n` +
        `    {"title": "Simple skill they know", "reason": "why in simple words"}\n` +
        `  ],\n` +
        `  "growthAreas": [\n` +
        `    {"title": "Simple skill to learn", "reason": "why in simple words"}\n` +
        `  ],\n` +
        `  "immediateActions": [\n` +
        `    {"title": "simple action 1"},\n` +
        `    {"title": "simple action 2"},\n` +
        `    {"title": "simple action 3"}\n` +
        `  ],\n` +
        `  "timeline": [\n` +
        `    {"month": "Month 1-2", "capability": "First simple skill"},\n` +
        `    {"month": "Month 3-4", "capability": "Second simple skill"},\n` +
        `    {"month": "Month 5-6", "capability": "Third simple skill"}\n` +
        `  ]\n` +
        `}`,
    },
  ];
}
