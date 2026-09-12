import { WorkflowEntrypoint } from "cloudflare:workers";
import type { WorkflowEvent, WorkflowStep } from "cloudflare:workers";
import type { Env } from "../../env.js";
import { portsFromEnv } from "../shared/jobPorts.js";
import { executeEvaluationJob } from "./jobs.js";
import type { EvaluationJobParams, EvaluationJobResult } from "./schema.js";

/**
 * Durable LTE artifact evaluation (blueprint
 * `artifact-evaluation/ArtifactEvaluationWorkflow`). Thin runtime adapter
 * over `executeEvaluationJob`, which carries the tested logic.
 */
export class ArtifactEvaluationWorkflow extends WorkflowEntrypoint<Env, EvaluationJobParams> {
  async run(event: Readonly<WorkflowEvent<EvaluationJobParams>>, step: WorkflowStep): Promise<EvaluationJobResult> {
    return executeEvaluationJob(portsFromEnv(this.env), event.payload, step);
  }
}
