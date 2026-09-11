import { RawClusterSchema } from "@rareminds-eym/ai-protocol";
import type { RawCluster } from "@rareminds-eym/ai-protocol";
import { WorkerError } from "../../gateway/errors.js";
import type { Meter, ModelPolicy, ModelTransport } from "../../integrations/llm/client.js";
import { chatWithFallback } from "../../integrations/llm/runner.js";
import { repairJson } from "../../integrations/llm/jsonRepair.js";
import { z } from "zod";
import { buildCollegeClusterPrompt } from "./prompts/clusters/college.js";
import type {
  CollegePromptContext,
  CollegePromptOccupation,
  CollegePromptStudent,
} from "./prompts/clusters/college.js";
import { validateClusterSelection } from "../../domain/clusters.js";

/**
 * Source model chain for cluster narration
 * (`career-cluster-generator.ts` CLUSTER_GENERATION_CONFIG):
 * gpt-4o-mini first, gemini-2.0-flash fallback, 4000 tokens, 0.1.
 */
export const CLUSTER_NARRATIVE_POLICY: ModelPolicy = {
  models: ["openai/gpt-4o-mini", "google/gemini-2.0-flash-001"],
  maxTokens: 4000,
  temperature: 0.1,
  timeoutMs: 120000,
};

export interface ClusterNarrateInput {
  student: CollegePromptStudent;
  occupations: CollegePromptOccupation[];
  context: CollegePromptContext;
}

export interface ClusterNarrative {
  clusters: RawCluster[];
  specificOptions: unknown;
  overallSummary?: string;
}

const NarrativeShapeSchema = z
  .object({
    // Either location may carry the clusters (source parity); emptiness is
    // rejected by selection validation below, not here.
    clusters: z.array(RawClusterSchema).max(8).default([]),
    careerFit: z.object({ clusters: z.array(RawClusterSchema).max(8).default([]) }).strict().optional(),
    specificOptions: z.unknown().optional(),
    overallSummary: z.unknown().optional(),
  })
  .strict();

/**
 * Bounded cluster narrator: prompt assembly, up to 2 model attempts, repair
 * + structural validation. Accepts the model's clusters under `clusters` or
 * `careerFit.clusters` (source parity); specificOptions/overallSummary pass
 * through to the sanitize/reconcile steps. Selection-shape failures
 * (6-9 total, 2-3 each) are typed — the Workflow proposes nothing.
 */
export async function runClusterNarrative(
  transport: ModelTransport,
  policy: ModelPolicy,
  meter: Meter,
  input: ClusterNarrateInput,
): Promise<ClusterNarrative> {
  const { system, user } = buildCollegeClusterPrompt(input.student, input.occupations, input.context);
  const messages = [
    { role: "system" as const, content: system },
    { role: "user" as const, content: user },
  ];
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    const outcome = await chatWithFallback(transport, policy, messages, meter);
    let parsed: z.infer<typeof NarrativeShapeSchema> | null = null;
    try {
      parsed = repairJson(outcome.text, NarrativeShapeSchema);
    } catch {
      continue;
    }
    if (!parsed) continue;
    const clusters = parsed.clusters.length > 0 ? parsed.clusters : (parsed.careerFit?.clusters ?? []);
    if (clusters.length === 0) continue;
    if (!validateClusterSelection(clusters)) continue;
    const overallSummary =
      typeof parsed.overallSummary === "string" && parsed.overallSummary.trim()
        ? parsed.overallSummary.trim()
        : undefined;
    return { clusters, specificOptions: parsed.specificOptions, overallSummary };
  }
  throw new WorkerError("INVALID_MODEL_OUTPUT", "Cluster narrative failed validation");
}
