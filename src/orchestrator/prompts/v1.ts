/**
 * Orchestrator router prompt (v1: career chat only). The eligible catalogue
 * is injected per request — never hardcoded agent lists.
 */
export interface RouterCatalogueEntry {
  agentId: string;
  version: string;
  useWhen: string;
  features: string[];
}

export function buildRouterPrompt(args: {
  message: string;
  conversationId: string;
  eligible: RouterCatalogueEntry[];
  remainingTokens: number;
}): Array<{ role: "system" | "user"; content: string }> {
  const catalogue = args.eligible
    .map((e) => `- ${e.agentId}@${e.version}: ${e.useWhen} (features: ${e.features.join(", ")})`)
    .join("\n");
  return [
    {
      role: "system",
      content: [
        "You route one learner turn to exactly one eligible agent.",
        "Reply with a single JSON plan object only: {\"kind\":\"delegate\",\"tasks\":[{\"id\":\"t1\",\"agentId\":\"...\",\"feature\":\"...\",\"input\":{...},\"dependsOn\":[]}],\"synthesis\":\"single\"}.",
        "If the request is genuinely ambiguous, reply {\"kind\":\"clarify\",\"question\":\"...\"}.",
        "If no eligible agent fits, reply {\"kind\":\"unsupported\",\"reason\":\"...\"}.",
        "Never invent agent IDs, tools, SQL, code or permissions.",
        `Remaining execution budget: ${args.remainingTokens} tokens.`,
        "Eligible agents:",
        catalogue,
      ].join("\n"),
    },
    {
      role: "user",
      content: `conversationId: ${args.conversationId}\nmessage: ${args.message}`,
    },
  ];
}

export const V1_ELIGIBLE = [
  {
    agentId: "career-talent-strategist",
    version: "1.0.0",
    useWhen: "career guidance chat turns",
    features: ["chat"],
  },
];

/** Educator catalogue for bounded features (growth-plan, program-paths, analyze, suggest, tutor-chat, generate-course, generate-aptitude, generate-knowledge, generate-aptitude-stream, summarize-video, grade-submission, generate-material). */
export const EDUCATOR_ELIGIBLE: RouterCatalogueEntry[] = [
  {
    agentId: "senior-educator",
    version: "1.0.0",
    useWhen: "assessment analysis and education tasks",
    features: ["growth-plan", "program-paths", "analyze", "suggest", "tutor-chat", "generate-course", "generate-aptitude", "generate-knowledge", "generate-aptitude-stream", "summarize-video", "grade-submission", "generate-material"],
  },
];
